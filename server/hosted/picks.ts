/**
 * Draft picks as assets (dynasty build plan 2.4). Future picks exist as
 * rows in hosted_draft_picks (one per season, round and original team) so
 * trades can move them; the commissioner generates them for the seasons
 * ahead, and cash owed between teams is read off executed trades.
 */
import { and, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { hostedDraftPicks, hostedFranchises, hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedTrades } from "../../shared/models/hostedTransactions";
import { hostedDraftPicksV2 } from "../../shared/models/hostedDraftPicksV2";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { columnExists, tableExists } from "./schemaProbe";
import { franchiseForDraftPick, orderDrawWaits, roundsProblem } from "@shared/hosted/draftMath";
import { hostOrderOf, seasonOrder } from "@shared/hosted/pickBoard";
import { leagueSettingsOf, requireLeague, teamIdsOf } from "./rows";

/** Migration 0078 on: picks carry slot numbers, conditions and swap rights. */
export const picksV2On = (db: HostedDb) => columnExists(db, "hosted_draft_picks", "slot_no");

/** "2027 1.03" once the slot is known, "2027 R1" before. */
export function pickLabel(p: { season: number; round: number; slotNo?: number | null }): string {
  return p.slotNo != null ? `${p.season} ${p.round}.${String(p.slotNo).padStart(2, "0")}` : `${p.season} R${p.round}`;
}

/**
 * Write every pick's slot number for a draft whose order is set (trade engine
 * plan 1.3): round by round, the snake order says which original team owns
 * which slot. A startup draft's rows come from ensureStartupPicks. No-op before 0078.
 */
export async function writeSlotNumbers(tx: HostedDb, draft: { leagueId: string; type: string; rounds: number; draftOrder: string[]; thirdRoundReversal?: boolean | null; poolFilter?: unknown }, season: number): Promise<number> {
  // A supplemental or MiLB draft's order is its own: the season's pick rows take their slots from the rookie draft (DR6).
  if (draft.type === "supplemental" || draft.type === "reserve") return 0;
  if (!(await picksV2On(tx))) return 0;
  const order = draft.draftOrder as string[];
  if (!order?.length) return 0;
  const slots: { round: number; original: string; slot: number }[] = [];
  for (let round = 1; round <= Number(draft.rounds); round++) {
    for (let slot = 1; slot <= order.length; slot++) {
      slots.push({ round, original: franchiseForDraftPick((round - 1) * order.length + slot, draft), slot });
    }
  }
  // One statement for the whole board: a 12-team, 25-round draft is 300 picks.
  const rows = await tx.update(hostedDraftPicksV2).set({ slotNo: sql`s.slot` })
    .from(sql`jsonb_to_recordset(${JSON.stringify(slots)}::jsonb) as s(round int, original uuid, slot int)`)
    .where(and(eq(hostedDraftPicksV2.leagueId, draft.leagueId), eq(hostedDraftPicksV2.season, season), sql`${hostedDraftPicksV2.round} = s.round`, sql`${hostedDraftPicksV2.originalFranchiseId} = s.original`))
    .returning({ id: hostedDraftPicksV2.id });
  return rows.length;
}

/**
 * Take the slot numbers off a season's picks. A draft whose random order waits for a full league (draftMath orderDrawWaits)
 * carries the seat order on its row, so a slot written from it names a pick no team holds yet. With none written,
 * every screen that reads a pick says "2027 Round 1" until the draw (draftOrder.ts applyOrder writes them). Same
 * drafts as writeSlotNumbers: a supplemental or MiLB draft never touches the season's rows. A pick already made keeps
 * its slot, the record of where it went. The rows cleared.
 */
export async function clearSlotNumbers(tx: HostedDb, draft: { leagueId: string; type: string }, season: number): Promise<number> {
  if (draft.type === "supplemental" || draft.type === "reserve") return 0;
  if (!(await picksV2On(tx))) return 0;
  const rows = await tx.update(hostedDraftPicksV2).set({ slotNo: null })
    .where(and(eq(hostedDraftPicksV2.leagueId, draft.leagueId), eq(hostedDraftPicksV2.season, season), isNotNull(hostedDraftPicksV2.slotNo), isNull(hostedDraftPicksV2.usedByDraftId)))
    .returning({ id: hostedDraftPicksV2.id });
  return rows.length;
}

/**
 * The slot numbers a scheduled draft's picks carry after its setup, a settings change or a seat swap: the order's,
 * or none while its random order still waits for the draw (clearSlotNumbers). The start and every order that is set
 * write them outright (writeSlotNumbers): by then the order on the row is the one the teams pick in.
 */
export async function refreshSlotNumbers(tx: HostedDb, draft: { leagueId: string; type: string; status?: string | null; rounds: number; draftOrder: string[]; thirdRoundReversal?: boolean | null; poolFilter?: unknown }, season: number): Promise<number> {
  return orderDrawWaits(draft) ? (await clearSlotNumbers(tx, draft, season), 0) : writeSlotNumbers(tx, draft, season);
}

/**
 * The season's draft order when it is already set: every team's round 1 pick carries a slot number (the pick board's
 * "set" order, pickBoard.seasonOrder). An import that brought the old host's own order writes them (fantraxFullImport),
 * and so does a draft whose order was set. Null while any team's slot is open, and before migration 0078.
 */
export async function seasonSlotOrder(db: HostedDb, leagueId: string, season: number, franchiseIds: readonly string[]): Promise<string[] | null> {
  if (!(await picksV2On(db))) return null;
  const { order, source } = seasonOrder(await loadPicks(db, leagueId), season, { ranked: [], source: "draft_position" }, [...franchiseIds]);
  return source === "set" && order.length === franchiseIds.length && order.every((id) => franchiseIds.includes(id)) ? order : null;
}

/**
 * Does the order a league's old host sent for this season still stand (DS13, Dec 4 2026)? Null for a league that did
 * not come over with one (pickBoard.hostOrderOf reads settings.fantraxOpenDraft). True while the season's set order is
 * still the host's, and while no order is set at all (open seats clear the slots, and a draft then falls back to the
 * teams' draft positions, the host's order). False once a random draw, a shuffle, a lottery or a hand-set order moved
 * the slots: the Schedule form then stops saying the order came over from the host.
 */
export async function hostOrderStands(db: HostedDb, league: { id: string; seasonYear: number; settings?: unknown }, franchises: readonly { id: string; draftPosition?: number | null }[]): Promise<boolean | null> {
  const season = Number(league.seasonYear);
  const seats = [...franchises].sort((a, b) => Number(a.draftPosition) - Number(b.draftPosition)).map((f) => f.id);
  if (!hostOrderOf(league.settings, season, seats, franchises)) return null;
  const set = await seasonSlotOrder(db, league.id, season, seats);
  return set == null || hostOrderOf(league.settings, season, set, franchises) != null;
}

/** Create every team's picks for the given seasons and rounds. Idempotent. */
export async function generatePicks(db: HostedDb, leagueId: string, seasonsAsked: number[], rounds: number, actorUserId: string) {
  // Each season once: with the year range below, a request asks for at most 81 seasons' rows, however long its list.
  const seasons = Array.from(new Set(seasonsAsked));
  if (!seasons.length || seasons.some((s) => !Number.isInteger(s) || s < 2020 || s > 2100)) throw err("bad_request", "seasons must be years");
  const rp = roundsProblem(rounds);
  if (rp) throw err("bad_request", rp);
  const franchises = await teamIdsOf(db, leagueId);
  if (!franchises.length) throw err("not_found", "league has no teams");
  const rows: (typeof hostedDraftPicks.$inferInsert)[] = [];
  for (const season of seasons) for (let round = 1; round <= rounds; round++) for (const f of franchises) {
    rows.push({ leagueId, season, round, originalFranchiseId: f.id, currentFranchiseId: f.id });
  }
  let created = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const inserted = await db.insert(hostedDraftPicks).values(rows.slice(i, i + 200)).onConflictDoNothing().returning({ id: hostedDraftPicks.id });
    created += inserted.length;
  }
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "picks_generated", payload: { seasons, rounds, created } });
  return { created, total: rows.length };
}

/**
 * A startup draft's picks as assets: when the draft is scheduled, one row per round
 * and franchise for the league's season, so a startup pick can be traded and the on-clock team
 * follows the trade. Idempotent; a league whose startup draft already ran is never touched because
 * this only runs for a draft being scheduled. Slot numbers follow the order the draft was made with, and wait for
 * the draw when its random order does (refreshSlotNumbers).
 */
export async function ensureStartupPicks(db: HostedDb, draft: { id: string; leagueId: string; type: string; status: string; rounds: number; draftOrder: string[]; thirdRoundReversal?: boolean | null; poolFilter?: unknown }, seasonYear: number, actorUserId: string): Promise<{ created: number; total: number }> {
  if (draft.type !== "startup" || draft.status !== "scheduled") return { created: 0, total: 0 };
  const out = await generatePicks(db, draft.leagueId, [seasonYear], Number(draft.rounds), actorUserId);
  await refreshSlotNumbers(db, draft, seasonYear);
  return out;
}

/** What a draft that would leave out a traded pick says (DS3): the startup cut, a rookie cut and a new draft alike. */
export const tradedRoundCutMessage = (round: number) => `A round ${round} pick was traded, so that round cannot be cut. Undo the trade first.`;
export const tradedRoundShortMessage = (round: number) => `A round ${round} pick of this season was traded, so the draft needs at least ${round} rounds. Add rounds or undo the trade first.`;

/**
 * DS3: the lowest round past `rounds` (and no later than `upTo`, when given) that holds a traded pick row of the
 * season no draft has used yet, or null. A startup or rookie draft that stops before that round would leave the pick
 * out: its owner would get nothing and nobody would be told. Null before the pick rows table exists.
 */
export async function tradedRoundLeftOut(db: HostedDb, leagueId: string, season: number, rounds: number, upTo?: number): Promise<number | null> {
  if (!(await tableExists(db, "hosted_draft_picks"))) return null;
  const rows: { round: number; originalFranchiseId: string; currentFranchiseId: string }[] = await db
    .select({ round: hostedDraftPicks.round, originalFranchiseId: hostedDraftPicks.originalFranchiseId, currentFranchiseId: hostedDraftPicks.currentFranchiseId }).from(hostedDraftPicks)
    .where(and(eq(hostedDraftPicks.leagueId, leagueId), eq(hostedDraftPicks.season, season), gt(hostedDraftPicks.round, rounds), isNull(hostedDraftPicks.usedByDraftId)));
  const traded = rows.filter((p) => p.currentFranchiseId !== p.originalFranchiseId && (upTo == null || Number(p.round) <= upTo)).map((p) => Number(p.round));
  return traded.length ? Math.min(...traded) : null;
}

/**
 * The highest round of the season's unused pick rows (DS3), or null when it has none: the rookie draft form starts there,
 * so the draft covers every pick row the league made for it (Rookie Draft Rounds when the picks were made).
 */
export async function seasonPickRounds(db: HostedDb, leagueId: string, season: number): Promise<number | null> {
  if (!(await tableExists(db, "hosted_draft_picks"))) return null;
  const rows: { round: number }[] = await db.select({ round: hostedDraftPicks.round }).from(hostedDraftPicks)
    .where(and(eq(hostedDraftPicks.leagueId, leagueId), eq(hostedDraftPicks.season, season), isNull(hostedDraftPicks.usedByDraftId)));
  return rows.length ? Math.max(...rows.map((r) => Number(r.round))) : null;
}

export interface PickView { id: string; season: number; round: number; originalFranchiseId: string; currentFranchiseId: string; used: boolean; label: string; slotNo: number | null; conditions: any[]; swapRights: any[]; protectedTop: number | null; provenance: { fromFranchiseId: string; toFranchiseId: string; tradeId?: string; at: string; reversal?: boolean }[] }

/** Every pick row, through the V2 shape when 0078 is applied. */
export async function loadPicks(db: HostedDb, leagueId: string): Promise<any[]> {
  if (await picksV2On(db)) return db.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.leagueId, leagueId));
  const rows = await db.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.leagueId, leagueId));
  return rows.map((p) => ({ ...p, slotNo: null, conditions: [], swapRights: [], protectedTop: null }));
}

/** Every unused pick in a league, labeled "2027 1.03 (from Team)" or "2027 R1 (from Team)" before the order is set. */
export async function listPicks(db: HostedDb, leagueId: string): Promise<PickView[]> {
  const [picks, franchises] = await Promise.all([
    loadPicks(db, leagueId),
    db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)),
  ]);
  const fname = new Map<string, string>(franchises.map((f) => [f.id, f.name]));
  return picks
    .map((p) => ({
      id: p.id, season: p.season, round: p.round, originalFranchiseId: p.originalFranchiseId, currentFranchiseId: p.currentFranchiseId, used: !!p.usedByDraftId,
      slotNo: p.slotNo ?? null, conditions: p.conditions ?? [], swapRights: p.swapRights ?? [], protectedTop: p.protectedTop ?? null, provenance: (p.provenance as any[]) ?? [],
      label: `${pickLabel(p)}${p.originalFranchiseId !== p.currentFranchiseId ? ` (from ${fname.get(p.originalFranchiseId) ?? "a team"})` : ""}`,
    }))
    .sort((a: PickView, b: PickView) => a.season - b.season || a.round - b.round || a.label.localeCompare(b.label));
}

export interface CashLine { tradeId: string; index: number; from: string; to: string; amount: number; at: string; settled: boolean; back: boolean }

/** Cash owed between teams from executed trades; settled ones are flagged in settings.cashSettled. */
export async function cashLedger(db: HostedDb, leagueId: string): Promise<CashLine[]> {
  const league = await leagueSettingsOf(db, leagueId);
  const settled: Record<string, boolean> = (league as { settings?: { cashSettled?: Record<string, boolean> } | null } | undefined)?.settings?.cashSettled ?? {};
  const trades = await db.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, leagueId), inArray(hostedTrades.status, ["executed", "reversed"])));
  const out: CashLine[] = [];
  for (const t of trades) {
    const assets: any[] = (t.payload as any)?.assets ?? [];
    assets.forEach((a, i) => {
      if (a.kind !== "cash") return;
      const key = `${t.id}:${i}`;
      const at = new Date(t.executedAt ?? t.updatedAt).toISOString();
      if (t.status === "reversed") {
        // Reversed before anyone paid: nothing is owed. Paid already: the money comes back.
        if (!settled[key]) return;
        out.push({ tradeId: t.id, index: i, from: a.to, to: a.from, amount: Number(a.amount), at, settled: !!settled[`${key}:back`], back: true });
        return;
      }
      out.push({ tradeId: t.id, index: i, from: a.from, to: a.to, amount: Number(a.amount), at, settled: !!settled[key], back: false });
    });
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
}

/** Commissioner marks a cash line paid (or unpaid). */
export async function settleCash(db: HostedDb, leagueId: string, tradeId: string, index: number, settled: boolean, actorUserId: string, back = false) {
  const league = await requireLeague(db, leagueId);
  const key = `${tradeId}:${index}${back ? ":back" : ""}`;
  const settings = { ...(league.settings ?? {}), cashSettled: { ...((league.settings as any)?.cashSettled ?? {}), [key]: settled } };
  await db.update(hostedLeagues).set({ settings }).where(eq(hostedLeagues.id, leagueId));
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "cash_settled", payload: { tradeId, index, settled } });
  return { ok: true };
}
