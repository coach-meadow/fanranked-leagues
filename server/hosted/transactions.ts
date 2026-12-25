/**
 * Transaction ledger (dynasty build plan 1.4): every roster move in a
 * hosted league lands in hosted_transactions with the shared state machine
 * from shared/hosted/transactions.ts. The engines keep their own working
 * tables (hosted_waiver_claims, hosted_trades); this module records what
 * they did, holds trade reviews (votes, windows), and reverses executed
 * roster moves. Every write is a no-op until migration 0063 is applied
 * (server/hosted/schemaProbe.ts), so nothing here can break a league.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedTransactions, hostedFaabLedger, type TradeAsset } from "../../shared/models/hostedTransactions";
import { hostedFaabLedgerV2 } from "../../shared/models/hostedFaabLedgerV2";
import { hostedRosters, hostedContracts, hostedCapLedger } from "../../shared/models/hostedRosters";
import { hostedLeagueAudit, hostedLeagues, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { players } from "../../shared/models/players";
import { hostedDraftPicksV2 } from "../../shared/models/hostedDraftPicksV2";
import { hostedContractsV2, CONTRACT_V2_PROBE_COLUMN } from "../../shared/models/hostedContractsV2";
import { inArray } from "drizzle-orm";
import { canTransition, type TxKind, type TxStatus, type ReviewState, type RosterMovePayload } from "@shared/hosted/transactions";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { tableExists, columnExists } from "./schemaProbe";
import { recordAcquire, recordRelease } from "./rosterHistory";
import { restoreClearedPenalty } from "./deadCapPickup";
import { resolveCopies, holdState } from "@shared/hosted/playerPool";
import { CLAIM_CANCELLED, othersClaimsView, resolveWaiverSettings, bidLimitOf, waiverPaidOf, type OthersClaims } from "@shared/hosted/waivers";
import { amountAssetText, involvedIn } from "@shared/hosted/trades";
import { clubLabel } from "@shared/baseball/playerLevels";
import { draftHoldersOf } from "./draftHolds";
import { playerAge } from "./rosterStatus";
import { etDate } from "./scoring/statSync";
import { leagueSettingsOf, playerNameRows } from "./rows";

/** Copies of each player: whether a team may take a player back: a copy free and not his already. With one copy, nobody holds him. */
async function canHoldIn(tx: HostedDb, leagueId: string, franchiseId: string, playerId: string): Promise<boolean> {
  const lg = await leagueSettingsOf(tx, leagueId);
  const owners: string[] = (await tx.select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.playerId, playerId)))).map((r) => String(r.franchiseId));
  // PD1: a team that picked him in a draft still running holds him too.
  for (const fid of await draftHoldersOf(tx, leagueId, playerId)) if (!owners.includes(fid)) owners.push(fid);
  return holdState(owners, franchiseId, resolveCopies(lg?.settings)) === "open";
}

const TABLE = "hosted_transactions";

export function ledgerOn(db: HostedDb): Promise<boolean> {
  return tableExists(db, TABLE);
}

/** Player names for a payload, best effort. */
export interface PlayerRow { id: string; name: string | null; team: string | null; positions: string[] | null; /** Only with `club: true`, and only on a player no MLB club holds: where he plays (clubLabel). */ club?: string; /** Only with `age: true` (the Cap Sheet's rows, Dec 3 2026): his age, null when unknown. */ age?: number | null }

/**
 * Name, club and positions by player id, for rows that carry ids (trades, waivers, a draft room).
 * `club: true` (the website draft room's detail, Nov 20 2026) also reads level and affiliation, and a college, high
 * school or overseas player's row says where he plays (`club`, clubLabel), the way the draft pool's rows do
 * (draftPoolRows.ts). `age: true` (the Cap Sheet) adds each player's age. Every other row, and every caller that does not
 * ask, gets the four fields as before.
 */
export async function playerRowsFor(db: HostedDb, ids: string[], opts?: { club?: boolean; age?: boolean }): Promise<Record<string, PlayerRow>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return {};
  // Typed as always read, so the select takes it; a row has an age only when asked, as PlayerRow says.
  const age = (opts?.age ? { age: players.age } : {}) as { age: typeof players.age };
  if (opts?.club) {
    const withLevel: (PlayerRow & { level: string | null; affiliation: string | null })[] = await db
      .select({ id: players.id, name: players.name, team: players.team, positions: players.positions, level: players.level, affiliation: players.affiliation, ...age })
      .from(players)
      .where(inArray(players.id, unique));
    return Object.fromEntries(withLevel.map(({ level, affiliation, ...r }) => {
      const club = clubLabel({ level, affiliation, team: r.team });
      return [r.id, club ? { ...r, club } : r];
    }));
  }
  const rows: PlayerRow[] = await db
    .select({ id: players.id, name: players.name, team: players.team, positions: players.positions, ...age })
    .from(players)
    .where(inArray(players.id, unique));
  return Object.fromEntries(rows.map((r) => [r.id, r]));
}

export async function playerNamesFor(db: HostedDb, ids: (string | null | undefined)[]): Promise<Record<string, string>> {
  const list = Array.from(new Set(ids.filter((x): x is string => !!x)));
  if (!list.length) return {};
  // Probe first: a failed statement inside a transaction would poison it.
  if (!(await tableExists(db, "players"))) return {};
  try {
    const rows = await playerNameRows(db, list);
    return Object.fromEntries(rows.map((r) => [r.id, r.name]));
  } catch {
    return {}; // names are a convenience; a missing players table (tests) never blocks a move
  }
}

/**
 * The label of each asset in a deal: "Juan Soto", "2028 R2 pick", "$5 FAAB". playerNamesFor maps an id to its name
 * as a string (T8: this used to read `.name` off that string, so every chat line and Discord card said "a player").
 */
export async function assetLabeller(tx: HostedDb, assets: TradeAsset[]): Promise<(a: TradeAsset) => string> {
  const names = await playerNamesFor(tx, assets.map((a) => a.playerId));
  const pickIds = assets.filter((a) => (a.kind === "pick" || a.kind === "swap") && a.pickId).map((a) => a.pickId!);
  const picks = pickIds.length ? await tx.select().from(hostedDraftPicks).where(inArray(hostedDraftPicks.id, pickIds)) : [];
  const pickById = new Map<string, any>(picks.map((p) => [p.id, p]));
  const pick = (id?: string) => { const p = id ? pickById.get(id) : null; return p ? `${p.season} R${p.round} pick` : "a pick"; };
  return (a) => {
    if (a.kind === "player") return names[a.playerId ?? ""] ?? "a player";
    if (a.kind === "drop") return `${names[a.playerId ?? ""] ?? "a player"} (dropped)`;
    if (a.kind === "pick") return pick(a.pickId);
    if (a.kind === "swap") return `swap rights on ${pick(a.pickId)}`;
    return amountAssetText(a);
  };
}

/**
 * What the Recent Moves cards show beside a name: each player's
 * positions and MLB team, and each traded pick's season, round and original owner. Best
 * effort like the names: a missing table leaves the maps empty and the cards show names only.
 */
export async function ledgerLookups(db: HostedDb, rows: any[], nowMs = clockNow()): Promise<{ players: Record<string, { positions: string[]; team: string; age?: number | null }>; picks: Record<string, { season: number; round: number; originalFranchiseId: string }> }> {
  const pids = new Set<string>(), pickIds = new Set<string>();
  for (const r of rows) {
    const p = r.payload ?? {};
    for (const id of [p.add, p.drop, p.playerId, p.dropPlayerId]) if (typeof id === "string" && id) pids.add(id);
    for (const a of Array.isArray(p.assets) ? p.assets : []) {
      if (a?.playerId) pids.add(String(a.playerId));
      if (a?.pickId) pickIds.add(String(a.pickId));
    }
  }
  const out = { players: {} as Record<string, { positions: string[]; team: string; age?: number | null }>, picks: {} as Record<string, { season: number; round: number; originalFranchiseId: string }> };
  try {
    if (pids.size && (await tableExists(db, "players"))) {
      // Hosted phones: each player's age in whole years too, for the one player row ("SS · Age 23").
      const ps = await db.select({ id: players.id, team: players.team, positions: players.positions, age: players.age, birthDate: players.birthDate }).from(players).where(inArray(players.id, Array.from(pids)));
      const today = etDate(nowMs);
      for (const r of ps) out.players[r.id] = { positions: r.positions ?? [], team: r.team ?? "", age: playerAge(r, today) };
    }
    if (pickIds.size && (await tableExists(db, "hosted_draft_picks"))) {
      const ks = await db.select({ id: hostedDraftPicksV2.id, season: hostedDraftPicksV2.season, round: hostedDraftPicksV2.round, originalFranchiseId: hostedDraftPicksV2.originalFranchiseId }).from(hostedDraftPicksV2).where(inArray(hostedDraftPicksV2.id, Array.from(pickIds)));
      for (const k of ks) out.picks[k.id] = { season: Number(k.season), round: Number(k.round), originalFranchiseId: String(k.originalFranchiseId) };
    }
  } catch { /* the cards fall back to names */ }
  return out;
}

export interface RecordInput {
  leagueId: string;
  kind: TxKind;
  status?: TxStatus;
  franchiseId?: string | null;
  actorUserId?: string | null;
  payload: Record<string, unknown>;
  review?: Partial<ReviewState> | null;
  ref?: Record<string, unknown>;
  nowMs?: number;
}

/** Insert a ledger row. Returns null when the table is not there yet. */
export async function recordTransaction(tx: HostedDb, input: RecordInput) {
  if (!(await tableExists(tx, TABLE))) return null;
  const now = new Date(input.nowMs ?? clockNow());
  const status = input.status ?? "executed";
  const [row] = await tx.insert(hostedTransactions).values({
    leagueId: input.leagueId, kind: input.kind, status,
    franchiseId: input.franchiseId ?? null, actorUserId: input.actorUserId ?? null,
    payload: input.payload, review: input.review ?? {}, ref: input.ref ?? {},
    executedAt: status === "executed" ? now : null, createdAt: now, updatedAt: now,
  }).returning();
  return row ?? null;
}

/**
 * The ref lookup per key, with the JSON key as a literal. Migration 0063
 * indexes (ref->>'tradeId') and (ref->>'claimId'); a bound key (ref->>$1)
 * never matches those expressions, so every lookup scanned the ledger.
 * Whitelist only: the key never comes from caller input as SQL text.
 */
const REF_EXPR = {
  tradeId: sql`${hostedTransactions.ref}->>'tradeId'`,
  claimId: sql`${hostedTransactions.ref}->>'claimId'`,
} as const;

/** WHERE clause matching a ledger row by its engine id. Exported for tests. */
export function refMatch(key: "tradeId" | "claimId", value: string) {
  const expr = REF_EXPR[key];
  if (!expr) throw new Error(`Unknown transaction ref key: ${String(key)}`);
  return sql`${expr} = ${value}`;
}

/** Find the ledger row for a trade or claim by its engine id. */
export async function findByRef(db: HostedDb, key: "tradeId" | "claimId", value: string) {
  if (!(await tableExists(db, TABLE))) return null;
  const [row] = await db.select().from(hostedTransactions).where(refMatch(key, value));
  return row ?? null;
}

/**
 * Move a ledger row to a new status, honoring the state machine. Rows that
 * predate the ledger (no row for the ref) are created at the new status so
 * the list stays complete.
 */
export async function transitionByRef(
  tx: HostedDb,
  key: "tradeId" | "claimId",
  value: string,
  status: TxStatus,
  patch: { review?: Partial<ReviewState>; actorUserId?: string | null; payload?: Record<string, unknown>; fallback?: Omit<RecordInput, "status" | "ref"> } = {},
  nowMs = clockNow(),
) {
  if (!(await tableExists(tx, TABLE))) return null;
  const row = await findByRef(tx, key, value);
  if (!row) {
    if (!patch.fallback) return null;
    return recordTransaction(tx, { ...patch.fallback, status, ref: { [key]: value }, review: patch.review ?? null, nowMs });
  }
  if (row.status === status) return row;
  if (!canTransition(row.status as TxStatus, status)) throw err("bad_state", `transaction is ${row.status}, cannot become ${status}`);
  const now = new Date(nowMs);
  const [next] = await tx.update(hostedTransactions).set({
    status,
    review: patch.review ? { ...(row.review as any), ...patch.review } : row.review,
    payload: patch.payload ? { ...(row.payload as any), ...patch.payload } : row.payload,
    actorUserId: patch.actorUserId ?? row.actorUserId,
    executedAt: status === "executed" ? now : row.executedAt,
    reversedAt: status === "reversed" ? now : row.reversedAt,
    updatedAt: now,
  }).where(eq(hostedTransactions.id, row.id)).returning();
  return next ?? null;
}

/** Merge fields into a ledger row's payload without moving its status (an edited pending claim, Oct 10 2026). */
export async function updatePayloadByRef(tx: HostedDb, key: "tradeId" | "claimId", value: string, payload: Record<string, unknown>, nowMs = clockNow()) {
  if (!(await tableExists(tx, TABLE))) return null;
  const row = await findByRef(tx, key, value);
  if (!row) return null;
  const [next] = await tx.update(hostedTransactions).set({ payload: { ...(row.payload as any), ...payload }, updatedAt: new Date(nowMs) }).where(eq(hostedTransactions.id, row.id)).returning();
  return next ?? null;
}

export async function getTransaction(db: HostedDb, id: string) {
  if (!(await tableExists(db, TABLE))) return null;
  const [row] = await db.select().from(hostedTransactions).where(eq(hostedTransactions.id, id));
  return row ?? null;
}

/**
 * The ledger rows a viewer may see. A waiver claim waits as `proposed` until the
 * waiver run, and until then it (player, drop and bid) belongs to the claiming
 * team alone: blind bids stay blind. Pending Claims Visible To
 * opens it through `othersClaims` (claimsViewFor); a manager reading another
 * team's claim gets it with the bid blanked. A claim cancelled before the run
 * never reached it, so it stays the team's alone in every league.
 * A trade offer follows shared tradeVisibleTo (T14): until every team accepts it
 * belongs to its teams and the commissioner. Its ledger row is `proposed` while
 * open and `rejected` or `expired` when it closes unaccepted; a vetoed trade and
 * an accepted trade that could not go through were public and stay so.
 */
/**
 * A trade both teams never accepted: still open, declined, withdrawn, countered or lapsed. A vetoed trade and one
 * that could not go through were accepted first, so they are not this. The moves list never shows these; the offer lives on the trade page.
 */
export function isUnacceptedOffer(r: { kind: string; status: string; review?: unknown }): boolean {
  const reason = String((r.review as any)?.reason ?? "");
  return r.kind === "trade" && (r.status === "proposed" || (r.status === "rejected" && !reason.startsWith("vetoed")) || (r.status === "expired" && !reason.startsWith("could not go through")));
}

/** The ledger rows that name a player: a claim or add of him, a drop of him, or a trade that moves him. The player
 *  card's reads (fun/playerProfile.ts's moves, playerMoves.ts's Moves tab) both select on it. */
export function ledgerNamesPlayer(playerId: string) {
  return sql`(${hostedTransactions.payload}->>'playerId' = ${playerId} or ${hostedTransactions.payload}->>'dropPlayerId' = ${playerId} or ${hostedTransactions.payload}->>'add' = ${playerId} or ${hostedTransactions.payload}->>'drop' = ${playerId} or ${hostedTransactions.payload}->'assets' @> ${JSON.stringify([{ playerId }])}::jsonb)`;
}

export function visibleTransactions<T extends { kind: string; status: string; franchiseId?: string | null; review?: unknown; payload?: unknown }>(rows: T[], viewerFranchiseIds: string[], opts: { isCommissioner?: boolean; othersClaims?: OthersClaims } = {}): T[] {
  const others = opts.othersClaims ?? "hidden";
  const pendingClaim = (r: T) => r.kind === "waiver" && r.status === "proposed";
  const cancelledClaim = (r: T) => r.kind === "waiver" && r.status === "rejected" && (r.review as any)?.reason === CLAIM_CANCELLED;
  const mine = (r: T) => r.franchiseId != null && viewerFranchiseIds.includes(r.franchiseId);
  const inOffer = (r: T) => involvedIn(((r.payload as any)?.assets ?? []) as { from: string; to: string }[]).some((f) => viewerFranchiseIds.includes(f));
  return rows.filter((r) => {
    if (pendingClaim(r)) return mine(r) || others !== "hidden";
    if (cancelledClaim(r)) return mine(r);
    if (isUnacceptedOffer(r)) return !!opts.isCommissioner || inOffer(r);
    return true;
  }).map((r) => (pendingClaim(r) && !mine(r) && others !== "full" ? { ...r, payload: { ...(r.payload as object), bid: null } } : r));
}

/** What this viewer may read of other teams' pending claims in this league (shared othersClaimsView). */
export function claimsViewFor(league: { settings: any; kind?: string | null }, viewer: { isCommissioner: boolean; franchiseIds: readonly string[] }): OthersClaims {
  return othersClaimsView(resolveWaiverSettings(league.settings, league.kind), viewer);
}

/**
 * Whether a team's day view may show its pending moves (claims waiting on the run, queued next-day moves): the
 * same rule as proposed waiver rows above, so the teams the viewer runs, and any team
 * once the league's Pending Claims Visible To lets this viewer read them. The day view names no bids.
 */
export function pendingMovesVisible(franchiseId: string, viewerFranchiseIds: readonly string[], others: OthersClaims = "hidden"): boolean {
  return viewerFranchiseIds.includes(franchiseId) || others !== "hidden";
}

export async function listTransactions(db: HostedDb, leagueId: string, opts: { limit?: number; status?: TxStatus[] } = {}) {
  if (!(await tableExists(db, TABLE))) return [] as any[];
  const where = opts.status?.length
    ? and(eq(hostedTransactions.leagueId, leagueId), inArray(hostedTransactions.status, opts.status))
    : eq(hostedTransactions.leagueId, leagueId);
  return db.select().from(hostedTransactions).where(where).orderBy(desc(hostedTransactions.createdAt)).limit(opts.limit ?? 100);
}

/**
 * What each won claim paid, by claim id, from its ledger row (waiverPaidOf): the price under Winning Bid Pays, in FAAB or
 * cap room. A claim whose row does not say (or has no row) is left out.
 */
export async function waiverPaidByClaim(db: HostedDb, leagueId: string, claimIds: readonly string[]): Promise<Record<string, number>> {
  if (!claimIds.length || !(await tableExists(db, TABLE))) return {};
  const rows = await db.select({ ref: hostedTransactions.ref, payload: hostedTransactions.payload }).from(hostedTransactions)
    .where(and(eq(hostedTransactions.leagueId, leagueId), eq(hostedTransactions.kind, "waiver"), inArray(REF_EXPR.claimId, [...claimIds]))) as { ref: { claimId?: unknown } | null; payload: Readonly<Record<string, unknown>> | null }[];
  const out: Record<string, number> = {};
  for (const r of rows) {
    const paid = waiverPaidOf(r.payload);
    if (r.ref?.claimId && paid != null) out[String(r.ref.claimId)] = paid;
  }
  return out;
}

type EndedContract = NonNullable<RosterMovePayload["contract"]>;

/**
 * Undo of a pickup in a cap league: the contract the add signed for this team ends
 * with it, so it is not left on the books (where it would also block every later signing of him).
 */
async function removeSignedContract(tx: HostedDb, leagueId: string, franchiseId: string, playerId: string): Promise<boolean> {
  if (!(await tableExists(tx, "hosted_contracts"))) return false;
  const gone = await tx.delete(hostedContracts).where(and(eq(hostedContracts.leagueId, leagueId), eq(hostedContracts.franchiseId, franchiseId), eq(hostedContracts.playerId, playerId))).returning({ id: hostedContracts.id });
  return gone.length > 0;
}

/**
 * Hardening plan 3.3: the contract a release ended comes back on the team, and the dead money that release booked
 * comes off. Shared by every reversal that puts a dropped player back (a drop, a waiver award, a trade's drop).
 */
async function restoreEndedContract(tx: HostedDb, leagueId: string, franchiseId: string, playerId: string, contract: EndedContract, season?: number | null): Promise<boolean> {
  if (!(await tableExists(tx, "hosted_contracts"))) return false;
  await tx.delete(hostedContracts).where(and(eq(hostedContracts.leagueId, leagueId), eq(hostedContracts.playerId, playerId)));
  await tx.insert(hostedContracts).values({ leagueId, franchiseId, playerId, salary: String(contract.salary), years: Number(contract.years), startSeason: Number(contract.startSeason), escalatorPct: String(contract.escalatorPct ?? 0) });
  // A contract league's in-season pickup comes back as one (it cuts free), not as a standard deal; retained shares come back too.
  if ((contract.contractType || contract.retained?.length || contract.escalator) && (await columnExists(tx, "hosted_contracts", CONTRACT_V2_PROBE_COLUMN))) {
    await tx.update(hostedContractsV2).set({ ...(contract.contractType ? { contractType: contract.contractType } : {}), ...(contract.retained?.length ? { retained: contract.retained as any } : {}), ...(contract.escalator ? { escalator: contract.escalator as any } : {}) }).where(and(eq(hostedContractsV2.leagueId, leagueId), eq(hostedContractsV2.playerId, playerId)));
  }
  if (await tableExists(tx, "hosted_cap_ledger")) {
    // The former teams' retained shares the cut booked (CO11) come off with the cutting team's penalty.
    if (contract.retained?.length) {
      await tx.delete(hostedCapLedger).where(and(
        eq(hostedCapLedger.leagueId, leagueId), eq(hostedCapLedger.entryType, "dead_cap"),
        sql`${hostedCapLedger.ref}->>'playerId' = ${playerId}`, sql`${hostedCapLedger.ref}->>'retained' = 'true'`, sql`${hostedCapLedger.ref}->>'cutBy' = ${franchiseId}`,
        ...(season != null ? [sql`(${hostedCapLedger.ref}->>'cutSeason')::int = ${season}`] : []),
      ));
    }
    await tx.delete(hostedCapLedger).where(and(
      eq(hostedCapLedger.leagueId, leagueId), eq(hostedCapLedger.franchiseId, franchiseId), eq(hostedCapLedger.entryType, "dead_cap"),
      sql`${hostedCapLedger.ref}->>'playerId' = ${playerId}`,
      ...(season != null ? [sql`(${hostedCapLedger.ref}->>'cutSeason')::int = ${season}`] : []),
    ));
  }
  return true;
}

/**
 * A trade's drop comes undone with its trade: the drop ran through dropPlayer, whose
 * ledger row kept the contract it ended, so that contract comes back and its dead money comes off. The drop row is
 * marked reversed with the trade. Inside the trade reversal's transaction; false when there is nothing to restore.
 */
export async function restoreTradeDrop(tx: HostedDb, leagueId: string, franchiseId: string, playerId: string, actorUserId: string, nowMs = clockNow()): Promise<boolean> {
  if (!(await tableExists(tx, TABLE))) return false;
  const [row] = await tx.select().from(hostedTransactions).where(and(
    eq(hostedTransactions.leagueId, leagueId), eq(hostedTransactions.kind, "drop"), eq(hostedTransactions.status, "executed"), eq(hostedTransactions.franchiseId, franchiseId),
    sql`${hostedTransactions.payload}->>'drop' = ${playerId}`,
  )).orderBy(desc(hostedTransactions.createdAt)).limit(1);
  if (!row) return false;
  const p = row.payload as RosterMovePayload;
  const restored = p.contract ? await restoreEndedContract(tx, leagueId, franchiseId, playerId, p.contract, p.season) : false;
  await tx.update(hostedTransactions).set({ status: "reversed", reversedAt: new Date(nowMs), updatedAt: new Date(nowMs), review: { ...((row.review as any) ?? {}), resolvedBy: actorUserId, reason: "reversed with its trade" } }).where(eq(hostedTransactions.id, row.id));
  return restored;
}

/** Hold the row for this reversal: a second reversal of the same move waits here, then finds it already reversed. */
async function lockExecuted(tx: HostedDb, txId: string): Promise<void> {
  const [cur] = await tx.select({ status: hostedTransactions.status }).from(hostedTransactions).where(eq(hostedTransactions.id, txId)).for("update");
  if (cur?.status !== "executed") throw err("bad_state", `transaction is ${cur?.status ?? "gone"}`);
}

/**
 * Reverse an executed add / drop / add-drop / commissioner edit: the added
 * player leaves the roster if he is still there, the dropped player comes
 * back if nobody else picked him up. Trades reverse in transactionEngine
 * (reverseTrade) because they touch picks, FAAB and cap ledgers too.
 */
export async function reverseRosterMove(db: HostedDb, txId: string, actorUserId: string, nowMs = clockNow()) {
  const row = await getTransaction(db, txId);
  if (!row) throw err("not_found", "transaction not found");
  if (!["add", "drop", "add_drop", "commissioner"].includes(row.kind)) throw err("invalid", "Use the trade reversal for trades");
  if (row.status !== "executed") throw err("bad_state", `transaction is ${row.status}`);
  const p = row.payload as RosterMovePayload;
  const notes: string[] = [];
  await db.transaction(async (tx) => {
    await lockExecuted(tx, row.id);
    // Copies of each player: this team's own copy is the one the move touched.
    if (p.add) {
      const [cur] = await tx.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, row.leagueId), eq(hostedRosters.franchiseId, p.franchiseId), eq(hostedRosters.playerId, p.add)));
      if (cur) {
        await tx.delete(hostedRosters).where(eq(hostedRosters.id, cur.id));
        await recordRelease(tx, { leagueId: row.leagueId, playerId: p.add, nowMs });
        notes.push(`removed ${p.names?.[p.add] ?? p.add}`);
        if (await removeSignedContract(tx, row.leagueId, p.franchiseId, p.add)) notes.push("his contract ended");
        if (await restoreClearedPenalty(tx, row.leagueId, p.franchiseId, p.add)) notes.push("cut penalty back on the cutting team");
      } else notes.push(`${p.names?.[p.add] ?? p.add} already moved on`);
    }
    if (p.drop) {
      if (await canHoldIn(tx, row.leagueId, p.franchiseId, p.drop)) {
        await tx.insert(hostedRosters).values({ leagueId: row.leagueId, franchiseId: p.franchiseId, playerId: p.drop, slot: p.slot ?? "bench", acquiredVia: "reversal", acquiredAt: new Date(nowMs) });
        await recordAcquire(tx, { leagueId: row.leagueId, franchiseId: p.franchiseId, playerId: p.drop, via: "reversal", nowMs });
        notes.push(`restored ${p.names?.[p.drop] ?? p.drop}`);
        // Hardening plan 3.3: the contract comes back and the dead money it left goes away.
        if (p.contract && (await restoreEndedContract(tx, row.leagueId, p.franchiseId, p.drop, p.contract, p.season))) notes.push("contract restored");
      } else notes.push(`${p.names?.[p.drop] ?? p.drop} is on another roster now`);
    }
    await tx.update(hostedTransactions).set({ status: "reversed", reversedAt: new Date(nowMs), updatedAt: new Date(nowMs), review: { ...(row.review as any), resolvedBy: actorUserId, reason: notes.join("; ") } }).where(eq(hostedTransactions.id, row.id));
    await tx.insert(hostedLeagueAudit).values({
      leagueId: row.leagueId, actorUserId, action: "transaction_reversed",
      payload: { transactionId: row.id, kind: row.kind, franchiseId: p.franchiseId, add: p.add ?? null, drop: p.drop ?? null, names: p.names ?? {}, notes },
      createdAt: new Date(nowMs),
    });
  });
  return { status: "reversed", notes };
}

/**
 * Undo a waiver award (hardening plan 3.1). The claimed player goes back to the pool if he is
 * still on that roster, the dropped player comes back if nobody else has him, and a FAAB bid
 * is refunded through the ledger, so the remaining budget adds up again.
 */
export async function reverseWaiverAward(db: HostedDb, txId: string, actorUserId: string, nowMs = clockNow()) {
  const row = await getTransaction(db, txId);
  if (!row) throw err("not_found", "transaction not found");
  if (row.kind !== "waiver") throw err("invalid", "Only a waiver award reverses here");
  if (row.status !== "executed") throw err("bad_state", `transaction is ${row.status}`);
  // Older rows have none of the three.
  const p = row.payload as { franchiseId: string; playerId?: string | null; dropPlayerId?: string | null; bid?: number | string | null; names?: Record<string, string>; dropContract?: EndedContract | null; season?: number | null; faabCharged?: number | null };
  const ids = [p.playerId, p.dropPlayerId].filter(Boolean) as string[];
  const names: Record<string, string> = { ...(p.names ?? {}) };
  if (ids.length) {
    for (const r of await playerNameRows(db, ids)) names[r.id] = names[r.id] ?? r.name;
  }
  const nm = (id: string) => names[id] ?? id;
  const notes: string[] = [];
  await db.transaction(async (tx) => {
    await lockExecuted(tx, row.id);
    if (p.playerId) {
      const [cur] = await tx.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, row.leagueId), eq(hostedRosters.franchiseId, p.franchiseId), eq(hostedRosters.playerId, p.playerId)));
      if (cur) {
        await tx.delete(hostedRosters).where(eq(hostedRosters.id, cur.id));
        await recordRelease(tx, { leagueId: row.leagueId, playerId: p.playerId, nowMs });
        notes.push(`removed ${nm(p.playerId)}`);
        if (await removeSignedContract(tx, row.leagueId, p.franchiseId, p.playerId)) notes.push("his contract ended");
        if (await restoreClearedPenalty(tx, row.leagueId, p.franchiseId, p.playerId)) notes.push("cut penalty back on the cutting team");
      } else notes.push(`${nm(p.playerId)} already moved on`);
    }
    if (p.dropPlayerId) {
      if (await canHoldIn(tx, row.leagueId, p.franchiseId, p.dropPlayerId)) {
        await tx.insert(hostedRosters).values({ leagueId: row.leagueId, franchiseId: p.franchiseId, playerId: p.dropPlayerId, slot: "bench", acquiredVia: "reversal", acquiredAt: new Date(nowMs) });
        await recordAcquire(tx, { leagueId: row.leagueId, franchiseId: p.franchiseId, playerId: p.dropPlayerId, via: "reversal", nowMs });
        notes.push(`restored ${nm(p.dropPlayerId)}`);
        if (p.dropContract && (await restoreEndedContract(tx, row.leagueId, p.franchiseId, p.dropPlayerId, p.dropContract, p.season))) notes.push("contract restored");
      } else notes.push(`${nm(p.dropPlayerId)} is on another roster now`);
    }
    // Only what the award charged comes back: a contract league's bid is his salary, never FAAB.
    const [lgBid] = p.faabCharged == null ? await tx.select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, row.leagueId)) : [null];
    const bid = p.faabCharged != null ? Number(p.faabCharged) : bidLimitOf(lgBid?.settings) === "cap_room" ? 0 : Number(p.bid ?? 0);
    if (bid > 0) {
      // Trade engine plan 1.1: refunds land in the season of the award once the ledger carries seasons.
      if (await columnExists(tx, "hosted_faab_ledger", "season")) {
        const [lg] = await tx.select({ seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, row.leagueId));
        await tx.insert(hostedFaabLedgerV2).values({ leagueId: row.leagueId, franchiseId: p.franchiseId, amount: String(bid), entryType: "bid_refund", ref: { transactionId: row.id, playerId: p.playerId ?? null, reversal: true }, season: (p as any).season ?? lg?.seasonYear ?? null });
      } else await tx.insert(hostedFaabLedger).values({ leagueId: row.leagueId, franchiseId: p.franchiseId, amount: String(bid), entryType: "bid_refund", ref: { transactionId: row.id, playerId: p.playerId ?? null, reversal: true } });
      notes.push(`refunded ${bid} FAAB`);
    }
    await tx.update(hostedTransactions).set({ status: "reversed", reversedAt: new Date(nowMs), updatedAt: new Date(nowMs), review: { ...((row.review as any) ?? {}), resolvedBy: actorUserId, reason: notes.join("; ") } }).where(eq(hostedTransactions.id, row.id));
    await tx.insert(hostedLeagueAudit).values({
      leagueId: row.leagueId, actorUserId, action: "transaction_reversed",
      payload: { transactionId: row.id, kind: row.kind, franchiseId: p.franchiseId, add: p.playerId ?? null, drop: p.dropPlayerId ?? null, bid, names, notes },
      createdAt: new Date(nowMs),
    });
  });
  return { status: "reversed", notes };
}
