/**
 * The keeper ledger (keeper customization, Sep 26 2026): per-player facts the
 * cost rule needs. One entry per rostered player: how he arrived, the round at
 * the league's last draft, how many seasons he has been kept, and the round
 * frozen at the cut for the coming draft.
 *
 * Where it lives: Once hosted_keeper_ledger exists, in that table: one row per stint
 * (league, team, player), kept with active = false when the player leaves, so a
 * Copies league's teams each have their own entry and "Most Seasons in All"
 * survives a drop and re-add. The first read or write of a league with no rows
 * copies its jsonb entries in (loadLedgerBook); the jsonb is never written again
 * for that league. Every reader and writer below goes through the book, so the
 * callers see one entry per rostered player either way.
 *
 * Writers: the draft fill (populateRostersFromDraft), the cut (applyKeeperCuts),
 * the importers, and the commissioner override. Readers never trust an entry
 * blindly: keeperCost.factsFor drops an entry when the roster row says the
 * player left and came back on waivers. Leagues that drafted before the ledger
 * existed fall back to their last completed draft's selections.
 *
 * Only type imports from draftEngine here: draftEngine imports this module.
 */
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { notSeededDraft } from "./leagueScope";
import { clockNow } from "../lib/clock";
import { hostedLeagues, hostedDrafts, hostedDraftSelections } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { hostedDraftsV2, hostedDraftSelectionsV2, AUCTION_PROBE_COLUMN } from "../../shared/models/hostedDraftsV2";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { tableExists, columnExists } from "./schemaProbe";
import { players } from "../../shared/models/players";
import { leaguePlayerValues } from "./playerValues";
import { fieldAt, isObj, spreadOf } from "@shared/hosted/jsonRead";
import type { HostedDb } from "./core/db";
import { factsFor, entryCurrent, keeperCostFor, keptAfterKeep, keeperRaise, keeperRaiseParts, lastPriceFor, seasonSalaryOf, pickupLedgerPrice, hasKeeperRaise, hasEscalator, rankFinishes, resolveKeeperSettings, playerCostKind, playerCostView, DEFAULT_ROUNDS, type KeeperFacts, type KeeperCost, type LedgerEntry, type KeeperSettings, type LastPriceSource, type PlayerFinish, type KeeperRaiseParts, type PlayerCostView } from "@shared/hosted/keeperCost";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { seasonSalaryStays, noCapPickupSalary } from "@shared/hosted/keeperSalaryCap";
import { contractYearsFor } from "./contracts";
import { resolveCopies } from "@shared/hosted/playerPool";
import { overrideEntry, type LedgerOverride } from "@shared/hosted/keeperRecords";
import { activeRowFor, holdersOf, ledgerOfRows, newestRowFor, normalizeLedgerEntry, orphanedRows, pastKeptTotal, type Holders, type LedgerRow } from "@shared/hosted/keeperLedgerRows";
import { activeLedgerRowExists, deleteLeagueLedgerRows, insertCopiedLedgerRow, insertLedgerRow, leaveLedgerRows, ledgerTableOn, selectLedgerRows, updateLedgerRow } from "./keeperLedgerStore";
import { leagueById, leagueSettingsOf, lockLeague } from "./rows";

export type Ledger = Record<string, LedgerEntry>;

export type LeagueRow = typeof hostedLeagues.$inferSelect;
export type RosterRow = typeof hostedRosters.$inferSelect;

/** The league fields the ledger reads; a hosted_leagues row is one. */
export interface LedgerLeague { id: string; seasonYear?: number | null; settings?: unknown }
/** The league fields the keeper costs and prices read beside the ledger's; a hosted_leagues row is one. */
export interface KeeperLeague extends LedgerLeague { kind?: string | null; leagueType?: string | null; state?: string | null }

/** The jsonb ledger on a league's settings (the store until migration 0134; a sandbox copy carries one). */
export function readLedger(settings: unknown): Ledger {
  const l = fieldAt(settings, "keeperLedger");
  return isObj(l) ? (l as Ledger) : {};
}

/** A roster row as the book reads it: whose copy, and since when (keeperCost.entryCurrent). */
interface HeldRow { playerId: string; franchiseId: string; acquiredVia: string | null; acquiredAt: string | Date | null }

/**
 * One league's ledger, wherever it is kept. `table` false: the jsonb `ledger`, as before 0134. `table` true: the
 * table's rows (active and past), who holds each player now, and the roster rows, for the writers.
 */
export interface LedgerBook {
  table: boolean;
  ledger: Ledger;
  rows: LedgerRow[];
  holders: Holders;
  rosters: HeldRow[];
  /** A Copies league: each team's copy keeps its own seasons in all. */
  perCopy: boolean;
}

/**
 * The league's ledger. With the table, a league that has no rows yet has its jsonb entries copied in first, one row
 * per team holding the player (one team-less row when nobody does); a league with rows is never copied again.
 * `league` needs id, seasonYear and settings (the jsonb to copy).
 */
export async function loadLedgerBook(db: HostedDb, league: LedgerLeague, nowMs = clockNow()): Promise<LedgerBook> {
  const perCopy = resolveCopies(league?.settings) > 1;
  if (!(await ledgerTableOn(db))) return { table: false, ledger: readLedger(league?.settings), rows: [], holders: new Map(), rosters: [], perCopy };
  const held: Pick<RosterRow, "playerId" | "franchiseId" | "acquiredVia" | "acquiredAt">[] = await db.select({ playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId, acquiredVia: hostedRosters.acquiredVia, acquiredAt: hostedRosters.acquiredAt })
    .from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const rosters: HeldRow[] = held.map((r) => ({ playerId: String(r.playerId), franchiseId: String(r.franchiseId), acquiredVia: r.acquiredVia ?? null, acquiredAt: r.acquiredAt ?? null }));
  const holders = holdersOf(rosters);
  let rows = await selectLedgerRows(db, league.id);
  const legacy = Object.entries(readLedger(league?.settings));
  if (!rows.length && legacy.length) {
    const nowIso = new Date(nowMs).toISOString();
    for (const [pid, raw] of legacy) {
      const entry = normalizeLedgerEntry(raw, Number(league.seasonYear), nowIso);
      const teams = Array.from(holders.get(pid) ?? []);
      for (const fid of teams.length ? teams : [null]) await insertCopiedLedgerRow(db, league.id, fid, pid, entry, nowMs);
    }
    rows = await selectLedgerRows(db, league.id);
  }
  return { table: true, ledger: {}, rows, holders, rosters, perCopy };
}

/** The entry a rostered copy reads (the jsonb entry by player id, or his active row). */
export function bookEntryFor(book: LedgerBook, r: { playerId: string; franchiseId?: string | null }): LedgerEntry | null {
  const pid = String(r.playerId);
  if (!book.table) return book.ledger[pid] ?? null;
  return activeRowFor(book.rows, pid, r.franchiseId ?? null, book.holders)?.entry ?? null;
}

/** Facts for one roster row from the book: with the table, a new stint starts from the seasons kept in all before it. */
function bookFacts(book: LedgerBook, r: RosterLike, fallbackRound: number | null): KeeperFacts {
  const entry = bookEntryFor(book, r);
  const facts = factsFor(entry, r, fallbackRound);
  if (book.table && !entryCurrent(entry, r)) facts.keptTotal = Math.max(facts.keptTotal, pastKeptTotal(book.rows, String(r.playerId), r.franchiseId ?? null, book.perCopy));
  return facts;
}

/** The active entries by player id, the jsonb ledger's shape: what a sandbox copy of the league starts from. */
export async function ledgerSnapshot(db: HostedDb, league: LedgerLeague): Promise<Ledger> {
  const book = await loadLedgerBook(db, league);
  return book.table ? ledgerOfRows(book.rows) : book.ledger;
}

/**
 * Put a saved ledger back (Undo Keeper Cut: the entries ledgerSnapshot saved before the cut). Without the table, the
 * jsonb is rewritten, as patchLedger(tx, id, () => saved) did. With the table: `rowsRestored` when the caller has
 * already restored hosted_keeper_ledger's rows from the same backup (exact, history included); otherwise (a backup
 * taken before migration 0134) the saved entries become the jsonb and the league's rows go, so the next read copies
 * them in.
 */
export async function restoreLedger(tx: HostedDb, league: { id: string }, saved: Ledger, opts: { rowsRestored?: boolean } = {}, nowMs = clockNow()): Promise<void> {
  const table = await ledgerTableOn(tx);
  if (table && opts.rowsRestored) return;
  await patchLedger(tx, league.id, () => ({ ...(saved ?? {}) }), nowMs);
  if (table) await deleteLeagueLedgerRows(tx, league.id);
}

/**
 * Write one copy's entry in the table. The active row the copy reads is rewritten (moved to this team), unless
 * `newStint`: then that row is closed and a new one opened (the player left and came back, or was drafted afresh).
 */
async function putRow(tx: HostedDb, league: { id: string }, book: LedgerBook, playerId: string, franchiseId: string | null, entry: LedgerEntry, newStint: boolean, nowMs: number): Promise<void> {
  const row = activeRowFor(book.rows, playerId, franchiseId, book.holders);
  if (row && !newStint) {
    const fid = franchiseId ?? row.franchiseId;
    await updateLedgerRow(tx, row.id, fid, entry, nowMs);
    row.entry = entry; row.franchiseId = fid;
    return;
  }
  if (row) { await leaveLedgerRows(tx, [row.id], nowMs); row.active = false; row.leftAt = new Date(nowMs).toISOString(); }
  const id = await insertLedgerRow(tx, league.id, franchiseId, playerId, entry, nowMs);
  book.rows.push({ id, franchiseId, playerId, entry, active: true, leftAt: null });
}

/** Close the active rows no rostered copy reads, plus any `extra` says, keeping their facts as history. */
async function leaveRows(tx: HostedDb, book: LedgerBook, extra: (r: LedgerRow) => boolean, nowMs: number): Promise<void> {
  const orphaned = new Set(orphanedRows(book.rows, book.holders));
  const ids = book.rows.filter((r) => r.active && (orphaned.has(r.id) || extra(r))).map((r) => r.id);
  await leaveLedgerRows(tx, ids, nowMs);
  const gone = new Set(ids);
  for (const r of book.rows) if (gone.has(r.id)) { r.active = false; r.leftAt = new Date(nowMs).toISOString(); }
}

/** The teams whose copy of a player a write names: the one given, else every team holding him, else none (team-less). */
function teamsFor(book: LedgerBook, playerId: string, franchiseId?: string | null): (string | null)[] {
  if (franchiseId) return [franchiseId];
  const held = Array.from(book.holders.get(playerId) ?? []);
  return held.length ? held : [null];
}
const rosterRowOf = (book: LedgerBook, playerId: string, franchiseId: string | null) => book.rosters.find((r) => r.playerId === playerId && (franchiseId == null || r.franchiseId === franchiseId)) ?? null;

/** Rounds in the coming draft, for the undrafted rule: the scheduled draft's rounds, else settings.draft.rounds, else 23. */
export function draftRoundsFor(league: { settings?: unknown } | null | undefined, draft?: { rounds?: number | null } | null): number {
  const r = Number(draft?.rounds ?? fieldAt(league, "settings", "draft", "rounds"));
  return Number.isInteger(r) && r > 0 ? r : DEFAULT_ROUNDS;
}

/**
 * Rounds in the league's coming startup draft: the scheduled or running one's rounds, else
 * settings.draft.rounds, else 23. The cut and the declare check price pick costs with it, so a round-26 keeper in a
 * 28-round draft costs round 26, not 23.
 */
export async function comingDraftRounds(db: HostedDb, league: LedgerLeague): Promise<number> {
  const [d]: { rounds: number }[] = await db.select({ rounds: hostedDrafts.rounds }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, league.id), eq(hostedDrafts.type, "startup"), inArray(hostedDrafts.status, ["scheduled", "active", "paused"])))
    .orderBy(desc(hostedDrafts.createdAt)).limit(1);
  return draftRoundsFor(league, d ?? null);
}

/** Round per player at the league's most recent completed startup or rookie draft (the fallback when the ledger is empty). */
export async function lastDraftRounds(db: HostedDb, leagueId: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const [last]: { id: string }[] = await db.select({ id: hostedDrafts.id }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, leagueId), eq(hostedDrafts.status, "complete"), inArray(hostedDrafts.type, ["startup", "rookie"]), notSeededDraft(hostedDrafts.poolFilter)))
    .orderBy(desc(hostedDrafts.completedAt)).limit(1);
  if (!last) return out;
  const rows: Pick<typeof hostedDraftSelections.$inferSelect, "playerId" | "round">[] = await db.select({ playerId: hostedDraftSelections.playerId, round: hostedDraftSelections.round }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, last.id));
  for (const r of rows) out.set(String(r.playerId), Number(r.round));
  return out;
}

/** `slot`: his roster spot, when the caller read it; a Minors spot is what keepers.minorsExempt tests (keeperCost.factsFor). */
export interface RosterLike { playerId: string; franchiseId?: string; acquiredVia?: string | null; acquiredAt?: string | Date | null; slot?: string | null }

/** Facts for every roster row given, ledger first, last draft second. */
export async function keeperFactsFor(db: HostedDb, league: LedgerLeague, rosters: RosterLike[], book?: LedgerBook): Promise<Map<string, KeeperFacts>> {
  const b = book ?? await loadLedgerBook(db, league);
  const rules = resolveKeeperSettings(league.settings);
  const needFallback = rules.cost.model === "draft_round" && rosters.some((r) => !bookEntryFor(b, r));
  const fallback = needFallback ? await lastDraftRounds(db, league.id) : new Map<string, number>();
  const out = new Map<string, KeeperFacts>();
  for (const r of rosters) out.set(r.playerId, bookFacts(b, r, fallback.get(r.playerId) ?? null));
  return out;
}

/** Facts plus this year's and next year's cost for every roster row. */
export async function keeperCostsFor(db: HostedDb, league: LedgerLeague, rosters: RosterLike[], draft?: { rounds?: number | null } | null): Promise<Map<string, { facts: KeeperFacts; cost: KeeperCost; nextCost: KeeperCost }>> {
  const rules = resolveKeeperSettings(league.settings);
  // Only a pick cost reads the rounds; with no draft given, the league's coming draft says how many.
  const rounds = draft === undefined && rules.cost.model === "draft_round" ? await comingDraftRounds(db, league) : draftRoundsFor(league, draft);
  const facts = await keeperFactsFor(db, league, rosters);
  const out = new Map<string, { facts: KeeperFacts; cost: KeeperCost; nextCost: KeeperCost }>();
  for (const [pid, f] of facts) out.set(pid, { facts: f, cost: keeperCostFor(f, rules, { rounds }), nextCost: keeperCostFor(f, rules, { rounds, keptAgain: true }) });
  return out;
}

/** Positions per player, for the pitcher and hitter caps and the escalator's position ranks. Empty when the players table is not there (tests). */
export async function positionsFor(db: HostedDb, ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!ids.length || !(await tableExists(db, "players"))) return out;
  for (let i = 0; i < ids.length; i += 500) {
    const rows: Pick<typeof players.$inferSelect, "id" | "positions">[] = await db.select({ id: players.id, positions: players.positions }).from(players).where(inArray(players.id, ids.slice(i, i + 500)));
    for (const r of rows) out.set(String(r.id), Array.isArray(r.positions) ? r.positions.map(String) : []);
  }
  return out;
}

/**
 * The season whose finish prices this year's keeps: the season just played once the
 * league has rolled into the next one (setup, predraft, drafting), else the season in progress, which makes the keeper
 * desk an "if the season ended today" preview until rollover.
 */
export function finishSeasonOf(league: { seasonYear?: number | null; state?: string | null }): number {
  const y = Number(league.seasonYear);
  return ["setup", "predraft", "drafting"].includes(String(league.state)) ? y - 1 : y;
}

/**
 * Where each player finished in this league's scoring for the escalator season: $ Earned from the league's own
 * Player Values (categories or point weights), ranked across every valued player and at his first position. Empty
 * when the league has no escalator or the season has no stats; the escalator then adds nothing.
 */
export async function finishesFor(db: HostedDb, league: KeeperLeague, rules: KeeperSettings = resolveKeeperSettings(league.settings), opts: { always?: boolean } = {}): Promise<Map<string, PlayerFinish>> {
  // `always`: the Keeper Preview shows finishes while the commissioner edits tiers the saved settings may not have yet.
  if (!opts.always && !hasEscalator(rules)) return new Map();
  const values = await leaguePlayerValues(league, finishSeasonOf(league));
  if (!values.size) return new Map();
  const list = Array.from(values, ([playerId, v]) => ({ playerId, earned: Number(v.dollars), kind: v.kind }));
  const positions = rules.escalator.rankBy === "position" ? await positionsFor(db, list.map((v) => v.playerId)) : new Map<string, string[]>();
  return rankFinishes(list, positions);
}

export interface KeeperPrice {
  /** What he was last bought at (or his contract salary under the contract basis). */
  base: number;
  /** What keeping him costs this year: base plus the keeper raise, or the price frozen at the cut. */
  price: number;
  /** What he would cost kept again next year. */
  next: number;
  source: LastPriceSource | "contract" | "locked";
  /** How this year's price was reached (base raise, finish tier, market, limit), when it was computed here and not frozen. */
  parts?: KeeperRaiseParts;
  /** Where he finished in the escalator season, when the league has an escalator and he has stats. */
  finish?: PlayerFinish;
}

/** Most recent winning auction bid per player in this league (completed auction drafts, newest first). */
async function lastAuctionBids(db: HostedDb, leagueId: string, ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!ids.length || !(await columnExists(db, "hosted_drafts", AUCTION_PROBE_COLUMN))) return out;
  const rows: { playerId: string; bid: typeof hostedDraftSelectionsV2.$inferSelect.bid }[] = await db.select({ playerId: hostedDraftSelectionsV2.playerId, bid: hostedDraftSelectionsV2.bid, completedAt: hostedDraftsV2.completedAt })
    .from(hostedDraftSelectionsV2).innerJoin(hostedDraftsV2, eq(hostedDraftsV2.id, hostedDraftSelectionsV2.draftId))
    .where(and(eq(hostedDraftsV2.leagueId, leagueId), eq(hostedDraftsV2.format, "auction"), eq(hostedDraftsV2.status, "complete"), isNotNull(hostedDraftSelectionsV2.bid), inArray(hostedDraftSelectionsV2.playerId, ids)))
    .orderBy(desc(hostedDraftsV2.completedAt));
  for (const r of rows) if (!out.has(String(r.playerId))) out.set(String(r.playerId), Number(r.bid));
  return out;
}

/** The bid on the most recent won waiver claim per player in this league. */
async function lastPickupBids(db: HostedDb, leagueId: string, ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!ids.length || !(await tableExists(db, "hosted_waiver_claims"))) return out;
  const rows: Pick<typeof hostedWaiverClaims.$inferSelect, "playerId" | "bid">[] = await db.select({ playerId: hostedWaiverClaims.playerId, bid: hostedWaiverClaims.bid }).from(hostedWaiverClaims)
    .where(and(eq(hostedWaiverClaims.leagueId, leagueId), eq(hostedWaiverClaims.status, "won"), inArray(hostedWaiverClaims.playerId, ids)))
    .orderBy(desc(hostedWaiverClaims.resolvedAt), desc(hostedWaiverClaims.createdAt));
  for (const r of rows) if (!out.has(String(r.playerId))) out.set(String(r.playerId), Number(r.bid));
  return out;
}

/**
 * Keeper price per roster row, for auction keepers and the keeper desk.
 * priceBasis "last_price": the price frozen at this season's cut when there is
 * one, else the last price paid (ledger, last auction bid, pickup bid, minimum)
 * plus the keeper raise. priceBasis "contract": the contract salary, raised
 * unless this season's cut already raised it; players without a contract get no price.
 */
export async function keeperPricesFor(db: HostedDb, league: KeeperLeague, rosters: RosterLike[]): Promise<Map<string, KeeperPrice>> {
  const rules = resolveKeeperSettings(league.settings);
  const out = new Map<string, KeeperPrice>();
  if (!rosters.length) return out;
  const book = await loadLedgerBook(db, league);
  const ids = rosters.map((r) => String(r.playerId));
  const facts = await keeperFactsFor(db, league, rosters, book);
  const cutDone = Number(fieldAt(league.settings, "keepers", "cutSeason")) === Number(league.seasonYear);
  const finishes = await finishesFor(db, league, rules);
  if (rules.priceBasis === "contract") {
    const contracts: SalaryRow[] = await db.select({ playerId: hostedContracts.playerId, salary: hostedContracts.salary }).from(hostedContracts)
      .where(and(eq(hostedContracts.leagueId, league.id), inArray(hostedContracts.playerId, ids)));
    for (const c of contracts) {
      const f: Pick<KeeperFacts, "kept" | "minors"> = facts.get(String(c.playerId)) ?? { kept: 0 };
      const salary = Number(c.salary);
      const finish = finishes.get(String(c.playerId));
      const parts = cutDone || !(hasKeeperRaise(rules) || hasEscalator(rules)) ? null : keeperRaiseParts(salary, f, rules, finish);
      const price = parts ? parts.price : salary;
      out.set(String(c.playerId), { base: salary, price, next: keeperRaise(price, { kept: f.kept + (cutDone ? 0 : 1), minors: f.minors }, rules), source: "contract", ...(parts ? { parts } : {}), ...(finish ? { finish } : {}) });
    }
    return out;
  }
  const [auction, pickups] = await Promise.all([lastAuctionBids(db, league.id, ids), lastPickupBids(db, league.id, ids)]);
  for (const r of rosters) {
    const pid = String(r.playerId);
    const entry = bookEntryFor(book, r);
    const current = entryCurrent(entry, r);
    const f = facts.get(pid) ?? { via: "unknown" as const, round: null, kept: 0, keptTotal: 0, lockedRound: null };
    const finish = finishes.get(pid);
    if (current && entry?.lockedPrice != null && Number.isFinite(Number(entry.lockedPrice))) {
      const price = Number(entry.lockedPrice);
      out.set(pid, { base: Number(entry.price ?? price), price, next: keeperRaise(price, { kept: f.kept, minors: f.minors }, rules), source: "locked", ...(finish ? { finish } : {}) });
      continue;
    }
    const last = lastPriceFor({ ledgerPrice: current ? entry?.price : null, auctionBid: auction.get(pid), pickupBid: pickups.get(pid), pickup: f.via === "pickup" }, rules);
    const parts = keeperRaiseParts(last.price, f, rules, finish);
    out.set(pid, { base: last.price, price: parts.price, next: keeperRaise(parts.price, { kept: f.kept + 1, minors: f.minors }, rules), source: last.source, parts, ...(finish ? { finish } : {}) });
  }
  return out;
}

/** What one rostered player costs in his league, every piece the team views show (playerCostsFor). */
export interface PlayerCost {
  facts: KeeperFacts;
  /** What keeping him costs at this year's cut, and next year's if kept again (keeperCostsFor). */
  cost: KeeperCost;
  nextCost: KeeperCost;
  /** His keeper price (keeperPricesFor), when the league prices him. */
  price: KeeperPrice | null;
  /** This season's salary: his contract row when the team salary cap is on, else the last price paid; null without one. */
  salary: number | null;
  /** Seasons in a row he has been kept. */
  kept: number;
  /** What the player lists print (keeperCost.playerCostView); null where keeping him costs nothing to show. */
  view: PlayerCostView | null;
}

/**
 * The one read of what each player costs in a league: the keeper cost now and next year, the keeper price, this season's salary and
 * seasons kept, and the words the views print. It lives with the ledger because every piece is the ledger's facts
 * priced by keeperCostsFor and keeperPricesFor. Empty when keeping costs nothing here (keeperCost.playerCostKind),
 * unless `always` (the keeper desk prices any league with a keeper count).
 */
export async function playerCostsFor(db: HostedDb, league: KeeperLeague & { seasonYear: number }, rosters: RosterLike[], opts: { always?: boolean } = {}): Promise<Map<string, PlayerCost>> {
  const kind = playerCostKind(league);
  const out = new Map<string, PlayerCost>();
  if (!rosters.length || (!kind && !opts.always)) return out;
  const rules = resolveKeeperSettings(league.settings);
  const cap = hostedCapConfig(league.settings);
  const [costs, prices] = await Promise.all([keeperCostsFor(db, league, rosters), keeperPricesFor(db, league, rosters)]);
  // A cap league's salary is its contract row. Under the contract basis keeperPricesFor has read it already.
  const contractSalary = cap && rules.priceBasis !== "contract" ? await contractSalaries(db, league.id, rosters.map((r) => String(r.playerId))) : null;
  // A contract league: each player's years left on his deal ride beside his salary.
  const deals = await contractYearsFor(db, league, rosters.map((r) => String(r.playerId)));
  for (const r of rosters) {
    const pid = String(r.playerId);
    const c = costs.get(pid);
    if (!c) continue;
    const price = prices.get(pid) ?? null;
    // After the cut a last-price keeper's price is frozen for the coming auction: that is what he costs this season.
    const salary = contractSalary ? contractSalary.get(pid) ?? null : cap ? (price?.source === "contract" ? price.base : null) : price ? (price.source === "locked" ? price.price : price.base) : null;
    const kept = c.facts.kept;
    out.set(pid, { ...c, price, salary, kept, view: kind ? playerCostView(kind, { salary, price: price?.price ?? null, kept, cost: c.cost, yearsLeft: deals.get(pid)?.left ?? null }, cap?.config.capUnit ?? "$") : null });
  }
  return out;
}

/**
 * The Players list's salary cell for rostered players: the owner's salary, in a league whose players
 * cost a salary. A player held as copies by several teams has several salaries, so he shows none.
 */
export async function ownerSalaryCells(db: HostedDb, league: KeeperLeague & { seasonYear: number }, rosters: RosterLike[], playerIds: string[]): Promise<Map<string, string>> {
  if (playerCostKind(league) !== "salary") return new Map();
  const want = new Set(playerIds);
  const held = new Map<string, number>();
  for (const r of rosters) held.set(String(r.playerId), (held.get(String(r.playerId)) ?? 0) + 1);
  const costs = await playerCostsFor(db, league, rosters.filter((r) => want.has(String(r.playerId)) && held.get(String(r.playerId)) === 1));
  return new Map(Array.from(costs, ([pid, c]) => [pid, c.view?.cell ?? null] as const).filter((e): e is readonly [string, string] => e[1] != null));
}

type SalaryRow = Pick<typeof hostedContracts.$inferSelect, "playerId" | "salary">;

/** This season's salary per player from hosted_contracts (a cap league whose keeper prices are not the contract). */
async function contractSalaries(db: HostedDb, leagueId: string, ids: string[]): Promise<Map<string, number>> {
  const rows: SalaryRow[] = ids.length ? await db.select({ playerId: hostedContracts.playerId, salary: hostedContracts.salary }).from(hostedContracts)
    .where(and(eq(hostedContracts.leagueId, leagueId), inArray(hostedContracts.playerId, ids))) : [];
  return new Map(rows.map((c) => [String(c.playerId), Number(c.salary)] as [string, number]));
}

/**
 * Row-locked read-modify-write of settings.keeperLedger (the jsonb store, before migration 0134). Returns the new
 * ledger. The writers below call it only while the table does not exist; with the table, writeLedger writes rows.
 */
export async function patchLedger(tx: HostedDb, leagueId: string, mutate: (ledger: Ledger, settings: Record<string, unknown>) => Ledger, nowMs = clockNow()): Promise<Ledger> {
  const league = await lockLeague(tx, leagueId);
  if (!league) throw new Error("league not found");
  const settings = { ...spreadOf(league.settings) };
  const next = mutate({ ...readLedger(settings) }, settings);
  settings.keeperLedger = next;
  await tx.update(hostedLeagues).set({ settings, updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, leagueId));
  return next;
}

/** What a write may know beyond the copy's own entry: the seasons kept in all before this stint (0 without the table). */
interface WriteContext { pastTotal: number; roster: HeldRow | null }

/** One player's new entry from what his copy has now; null leaves it as it is. */
interface LedgerWrite {
  playerId: string;
  /** The copy: one team's. Without it, every team holding him (a one-copy league has one). */
  franchiseId?: string | null;
  next: (prev: LedgerEntry | null, ctx: WriteContext) => LedgerEntry | null;
  /** True: the copy's current row closes and a new stint opens (table only; the jsonb has one entry per player). */
  newStint?: (prev: LedgerEntry | null, ctx: WriteContext) => boolean;
}

/**
 * The one ledger writer. jsonb: the entries by player id, players `leave` names dropped first. Table: each copy's
 * row rewritten (or a new stint opened), then the active rows nobody reads any more, and those `leave` names, closed
 * with their facts kept. Returns the entries written.
 */
async function writeLedger(tx: HostedDb, leagueId: string, writes: LedgerWrite[], opts: { leave?: (playerId: string) => boolean }, nowMs: number): Promise<LedgerEntry[]> {
  const written: LedgerEntry[] = [];
  if (!(await ledgerTableOn(tx))) {
    await patchLedger(tx, leagueId, (ledger) => {
      if (opts.leave) for (const id of Object.keys(ledger)) if (opts.leave(id)) delete ledger[id];
      for (const w of writes) {
        const n = w.next(ledger[w.playerId] ?? null, { pastTotal: 0, roster: null });
        if (n) { ledger[w.playerId] = n; written.push(n); }
      }
      return ledger;
    }, nowMs);
    return written;
  }
  // The league row is locked, so ledger writers in one league take turns (and its first copy happens once).
  const league = await lockLeague(tx, leagueId);
  if (!league) throw new Error("league not found");
  const book = await loadLedgerBook(tx, league, nowMs);
  for (const w of writes) {
    for (const fid of teamsFor(book, w.playerId, w.franchiseId)) {
      const prev = activeRowFor(book.rows, w.playerId, fid, book.holders)?.entry ?? null;
      const ctx: WriteContext = { pastTotal: pastKeptTotal(book.rows, w.playerId, fid, book.perCopy), roster: rosterRowOf(book, w.playerId, fid) };
      const n = w.next(prev, ctx);
      if (!n) continue;
      await putRow(tx, league, book, w.playerId, fid, n, !!prev && !!w.newStint?.(prev, ctx), nowMs);
      written.push(n);
    }
  }
  await leaveRows(tx, book, (r) => !!opts.leave?.(r.playerId), nowMs);
  return written;
}

/** A pickup or re-add since the copy's row was written: that row is a past stint (keeperCost.entryCurrent). */
const staleFor = (prev: LedgerEntry | null, ctx: WriteContext) => !!prev && !!ctx.roster && !entryCurrent(prev, ctx.roster);

/**
 * The draft fill: every selection gets an entry. A keeper slot carries its
 * seasons-kept counters and his basis round forward (the cut already added this
 * season; the cost escalates in a straight line from the round he was drafted
 * in, so the slot he filled never becomes the next basis); a drafted player
 * starts a new stint at zero in a row (with the table, his seasons in all carry
 * from his past stints).
 */
export async function recordDraftLedger(tx: HostedDb, league: LedgerLeague, selections: { playerId: string; round: number; madeBy?: string | null; bid?: string | number | null; franchiseId?: string | null }[], nowMs = clockNow()) {
  if (!selections.length) return;
  const at = new Date(nowMs).toISOString();
  const season = Number(league.seasonYear);
  await writeLedger(tx, league.id, selections.map((s) => {
    const keeper = s.madeBy === "keeper";
    return {
      playerId: s.playerId, franchiseId: s.franchiseId ?? null,
      next: (prev, ctx) => ({
        via: keeper ? "keeper" : "draft", round: keeper && prev ? prev.round : Number(s.round), season,
        kept: keeper ? Math.max(0, Number(prev?.kept) || 0) : 0, keptTotal: keeper ? Math.max(0, Number(prev?.keptTotal) || 0) : ctx.pastTotal,
        lockedRound: null, at, source: "draft",
        // Auction: the winning bid (or the keeper price the lot was seeded at) is the price the next keep raises from.
        price: s.bid != null && Number.isFinite(Number(s.bid)) ? Number(s.bid) : null,
      }),
      newStint: () => !keeper,
    } satisfies LedgerWrite;
  }), {}, nowMs);
}

/**
 * Salary Stays All Season (keeperSalaryCap.seasonSalaryStays): the salary the player had earlier this season, read from
 * his newest ledger entry (keeperCost.seasonSalaryOf), or null: the rule is off, nobody held him this season, or it is a
 * Copies league (each team's copy has its own salary). Read before a pickup writes his new stint.
 */
export async function seasonSalaryFor(tx: HostedDb, league: LedgerLeague, playerId: string): Promise<number | null> {
  if (!seasonSalaryStays(league.settings) || resolveCopies(league.settings) > 1) return null;
  // The league row as stored: the jsonb ledger, or the one a league's first read copies into the table.
  const lg = await leagueById(tx, league.id);
  if (!lg) return null;
  const book = await loadLedgerBook(tx, lg);
  const entry = book.table ? newestRowFor(book.rows, playerId)?.entry ?? null : book.ledger[playerId] ?? null;
  return seasonSalaryOf(entry, Number(league.seasonYear));
}

/**
 * A pickup: a waiver claim, a free-agent add, or the commissioner adding a free agent. The
 * player was dropped and picked up, so his old owner's entry stops counting and he starts a new stint as a pickup
 * (with the table, his seasons in all carry). Without this the old entry stayed on the books, and once a trade or a
 * commissioner move rewrote the roster row the next team inherited the old round, seasons kept and price. Called after
 * the roster row is written. Nothing is written when the player has no entry, or while another team still holds a
 * copy of him (Copies leagues: that team's entry stays its own).
 *
 * Salary Stays All Season: every pickup writes his entry, priced at the salary he takes this season
 * (keeperCost.pickupLedgerPrice: `salary`, what a cap league signed him for, else the salary he carried, else the pickup
 * salary for `bid`), so his keeper price next season raises from that salary and a later team that picks him up this
 * season takes it too. His seasons kept in a row still start again at 0, as with the rule off.
 */
export async function recordPickupLedger(tx: HostedDb, league: LedgerLeague, pick: { franchiseId: string; playerId: string; via: "waiver" | "fa"; bid?: number | null; salary?: number | null }, nowMs = clockNow()): Promise<void> {
  const holders: Pick<RosterRow, "franchiseId">[] = await tx.select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, pick.playerId)));
  if (holders.some((r) => String(r.franchiseId) !== String(pick.franchiseId))) return;
  const stays = seasonSalaryStays(league.settings) && resolveCopies(league.settings) <= 1;
  let price: number | null = null;
  if (stays) {
    const signed = pick.salary != null && Number.isFinite(Number(pick.salary)) ? Number(pick.salary) : null;
    const bid = pick.bid != null && Number.isFinite(Number(pick.bid)) ? Number(pick.bid) : null;
    price = pickupLedgerPrice({ signed, carried: signed == null ? await seasonSalaryFor(tx, league, pick.playerId) : null, flat: noCapPickupSalary(league.settings), bid }, resolveKeeperSettings(league.settings));
  } else if (await ledgerTableOn(tx)) {
    if (!(await activeLedgerRowExists(tx, league.id, pick.playerId))) return;
  } else {
    const lg = await leagueSettingsOf(tx, league.id);
    if (!readLedger(lg?.settings)[pick.playerId]) return;
  }
  const at = new Date(nowMs).toISOString();
  await writeLedger(tx, league.id, [{
    playerId: pick.playerId, franchiseId: pick.franchiseId,
    next: (prev, ctx) => prev || stays ? { via: pick.via, round: null, season: Number(league.seasonYear), kept: 0, keptTotal: ctx.pastTotal, lockedRound: null, at, source: "pickup", price } : null,
    newStint: () => true,
  }], {}, nowMs);
}

/**
 * Salary Stays All Season in a league with a team cap: the drop ends his contract (rosterEngine.releasePlayer),
 * so the salary it paid stays on his ledger entry as this season's, for the next team that picks him up this season
 * (seasonSalaryFor). Nothing with the rule off. Keeps his entry's other facts; an entry is made when he had none.
 */
export async function recordReleaseSalary(tx: HostedDb, league: LedgerLeague, drop: { franchiseId: string; playerId: string; salary: number }, nowMs = clockNow()): Promise<void> {
  if (!seasonSalaryStays(league.settings) || resolveCopies(league.settings) > 1 || !Number.isFinite(Number(drop.salary))) return;
  const season = Number(league.seasonYear);
  const at = new Date(nowMs).toISOString();
  await writeLedger(tx, league.id, [{
    playerId: drop.playerId, franchiseId: drop.franchiseId,
    next: (prev, ctx) => ({ ...(prev ?? { via: "fa", round: null, kept: 0, keptTotal: ctx.pastTotal, lockedRound: null, at, source: "pickup" }), season, price: Number(drop.salary), lockedPrice: null }),
    newStint: () => false,
  }], {}, nowMs);
}

/**
 * The cut: kept players add a season and freeze their cost round for the coming
 * draft; players no longer kept lose their entry (with the table: their rows
 * close and keep their seasons). `kept` carries the facts the cut priced with.
 */
export async function lockLedger(tx: HostedDb, league: LedgerLeague, kept: { playerId: string; facts: KeeperFacts; cost: KeeperCost; price?: { base: number; price: number } | null }[], rosteredIds: string[], nowMs = clockNow()) {
  const at = new Date(nowMs).toISOString();
  const season = Number(league.seasonYear);
  const rostered = new Set(rosteredIds);
  const seen = new Set<string>();
  const once = kept.filter((k) => !seen.has(k.playerId) && seen.add(k.playerId));
  const rules = resolveKeeperSettings(league.settings);
  await writeLedger(tx, league.id, once.map((k) => ({
    playerId: k.playerId,
    // The facts already dropped a stale entry (a player who left and came back on waivers), so they name the truth.
    next: (prev) => ({
      via: k.facts.via === "pickup" ? "waiver" : k.facts.via === "keeper" ? "keeper" : prev?.via ?? "draft",
      round: k.facts.round, season: k.facts.via === "pickup" ? season : prev?.season ?? season,
      // An exempt Minors keeper's keep adds no season (keptAfterKeep), so his clock starts once he is kept from the active roster.
      ...keptAfterKeep(k.facts, rules),
      lockedRound: k.cost.kind === "round" ? k.cost.round : null, at, source: "lock",
      // priceBasis last_price: the last price paid and the keeper price frozen for the coming auction.
      ...(k.price ? { price: k.price.base, lockedPrice: k.price.price } : prev?.price != null ? { price: prev.price } : {}),
    }),
    newStint: staleFor,
  })), { leave: (id) => !rostered.has(id) }, nowMs);
}

/**
 * Rollover: the frozen cost rounds clear, players who left the league go (with the table: their rows close and keep
 * their seasons), seasons kept carry, and a keeper price frozen at the cut that no auction used becomes the price the
 * next keep raises from. Returns the jsonb ledger the rolled-over settings carry: the rolled ledger before migration
 * 0134; with the table, the settings' jsonb as it was (the table holds the ledger).
 */
export async function rollLedgerForward(tx: HostedDb, league: LedgerLeague, settings: unknown, staying: ReadonlySet<unknown>, nowMs = clockNow()): Promise<Ledger | undefined> {
  const roll = (e: LedgerEntry): LedgerEntry => ({ ...e, lockedRound: null, ...(e.lockedPrice != null ? { price: e.lockedPrice, lockedPrice: null } : {}) });
  if (!(await ledgerTableOn(tx))) return Object.fromEntries(Object.entries(readLedger(settings)).filter(([id]) => staying.has(id)).map(([id, e]) => [id, roll(e)]));
  const book = await loadLedgerBook(tx, { ...league, settings }, nowMs);
  await leaveRows(tx, book, (r) => !staying.has(r.playerId), nowMs);
  for (const r of book.rows) {
    if (!r.active || (r.entry.lockedRound == null && r.entry.lockedPrice == null)) continue;
    const next = roll(r.entry);
    await updateLedgerRow(tx, r.id, r.franchiseId, next, nowMs);
    r.entry = next;
  }
  return fieldAt(settings, "keeperLedger") as Ledger | undefined;
}

/**
 * Undo of a draft pick (rosterEngine.unfillDraftPick): the entry this season's draft wrote for that team's player
 * goes (with the table, the row closes).
 */
export async function forgetDraftEntry(tx: HostedDb, league: { id: string; seasonYear: number }, pick: { franchiseId: string; playerId: string }, nowMs = clockNow()): Promise<void> {
  const drafted = (e: LedgerEntry | null | undefined) => !!e && e.via === "draft" && Number(e.season) === Number(league.seasonYear);
  if (!(await ledgerTableOn(tx))) {
    await patchLedger(tx, league.id, (ledger) => {
      if (drafted(ledger[pick.playerId])) delete ledger[pick.playerId];
      return ledger;
    }, nowMs);
    return;
  }
  const lg = await lockLeague(tx, league.id);
  if (!lg) return;
  const book = await loadLedgerBook(tx, lg, nowMs);
  const row = activeRowFor(book.rows, pick.playerId, pick.franchiseId, book.holders);
  if (row && drafted(row.entry)) await leaveLedgerRows(tx, [row.id], nowMs);
}

/**
 * One player an import names. `round` or `kept` undefined: the entry keeps what it has (a sheet without that column).
 * `clear`: the import has nothing for him, so the row is written only over an entry that holds a round (one an earlier
 * import read from an older season's draft, or from this one before his pickup was known), which cannot stay on him.
 */
export interface LedgerSeedRow { playerId: string; round?: number | null; kept?: number; /** Seasons kept in all, where the import knows it (else the entry keeps its own, or `kept`). */ keptTotal?: number; /** The history settles his seasons kept (KeeperSeedRow.keptSettled): no floor holds an older count. */ keptSettled?: boolean; via?: LedgerEntry["via"]; price?: number | null; franchiseId?: string | null; clear?: boolean }

/**
 * Import seeds: write entries for players the host or the sheet told us about (round, seasons kept, and the price
 * paid where one came over). A price already on the entry stays when the import names none. Existing commissioner
 * entries win over a host's history; `overwriteCommissioner` (the commissioner's own sheet) writes over them.
 *
 * `fromHistory` (a host's past season, seedKeeperLedgerFromHistory): the seed writes only where there is no entry or an
 * earlier import's, and never over an entry of a later season. What was recorded here since (a draft, the keeper cut and
 * its frozen rounds, a pickup, the commissioner's sheet for the coming season) stays when the import runs again.
 */
export async function seedLedger(tx: HostedDb, leagueId: string, season: number, rows: LedgerSeedRow[], nowMs = clockNow(), opts: { overwriteCommissioner?: boolean; fromHistory?: boolean } = {}) {
  return (await seedLedgerEntries(tx, leagueId, season, rows, nowMs, opts)).length;
}

/** seedLedger, returning the entries it wrote. */
export async function seedLedgerEntries(tx: HostedDb, leagueId: string, season: number, rows: LedgerSeedRow[], nowMs: number, opts: { overwriteCommissioner?: boolean; fromHistory?: boolean; neverLowerKept?: boolean }): Promise<LedgerEntry[]> {
  if (!rows.length) return [];
  const at = new Date(nowMs).toISOString();
  return writeLedger(tx, leagueId, rows.map((r) => ({
    playerId: r.playerId, franchiseId: r.franchiseId ?? null,
    next: (prev) => {
      if (prev?.source === "commissioner" && !opts.overwriteCommissioner) return null;
      if (opts.fromHistory && prev && (prev.source !== "import" || Number(prev.season) > season)) return null;
      // A clear row is written over an entry that holds a round, or one that holds a count the history now settles at 0.
      if (r.clear && prev?.round == null && !(r.keptSettled && Number(prev?.kept) > 0)) return null;
      const round = r.round !== undefined ? r.round : prev?.round ?? null;
      // F13: a second read of the same season does not lower the seasons kept the first one found while this read could
      // not settle them (a draft read since lost, or moves since unreadable). A settled read is taken as it is, so a
      // later import with the full history can correct a count that came out too high.
      const floor = opts.neverLowerKept && !r.keptSettled && prev && Number(prev.season) === season ? prev : null;
      const kept = Math.max(r.kept !== undefined ? Math.max(0, r.kept | 0) : Math.max(0, Number(prev?.kept) || 0), Number(floor?.kept) || 0);
      const keptTotal = Math.max(r.keptTotal !== undefined ? Math.max(kept, r.keptTotal | 0) : r.kept !== undefined ? kept : Math.max(kept, Number(prev?.keptTotal) || 0), Number(floor?.keptTotal) || 0);
      const price = r.price != null && Number.isFinite(Number(r.price)) ? Number(r.price) : prev?.price ?? null;
      const via = r.via ?? (r.round !== undefined ? (round != null ? "draft" : "import") : prev?.via ?? "import");
      return { via, round, season, kept, keptTotal, lockedRound: null, at, source: "import", ...(price != null ? { price } : {}) };
    },
  })), {}, nowMs);
}

/**
 * Commissioner override for one rostered player: the round, the seasons kept and, where given, the price
 * (keeperRecords.overrideEntry decides which price field it sets). The rest of the entry, the price included, stays
 *. `franchiseId` names the copy in a Copies league.
 */
export async function writeLedgerOverride(tx: HostedDb, league: LedgerLeague, playerId: string, patch: LedgerOverride & { franchiseId?: string | null }, nowMs = clockNow()): Promise<LedgerEntry> {
  const at = new Date(nowMs).toISOString();
  const [out] = await writeLedger(tx, league.id, [{ playerId, franchiseId: patch.franchiseId ?? null, next: (prev) => overrideEntry(prev, patch, Number(league.seasonYear), at) }], {}, nowMs);
  return out;
}

/** Seasons in a row each player has been kept (the keeper ledger, while he has stayed on a roster), for "Kept N Seasons". */
export async function keptSeasonsFor(db: HostedDb, league: LedgerLeague, playerIds: string[]): Promise<Record<string, number>> {
  if (!playerIds.length) return {};
  const rosters: RosterRow[] = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), inArray(hostedRosters.playerId, playerIds)));
  const facts = await keeperFactsFor(db, league, rosters);
  return Object.fromEntries(Array.from(facts, ([pid, f]) => [pid, f.kept]));
}
