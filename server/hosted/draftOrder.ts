/**
 * Draft order tools (dynasty build plan 4.2): set the order by hand, shuffle
 * it, reverse the standings, or run a lottery on a scheduled draft; and the board's shape before the start: rounds, snake or linear, and the
 * third-round reversal. Every
 * change lands in the event log as `order_set` with how it was made, so the
 * room can show the odds and the draws.
 */
import crypto from "node:crypto";
import { desc, and, eq, gt, inArray, ne } from "drizzle-orm";
import { hostedDrafts, hostedDraftEvents, hostedDraftPicks, hostedDraftSelections, hostedFranchises, hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedDraftsV2 } from "../../shared/models/hostedDraftsV2";
import { auctionOn } from "./auctionEngine";
import { auctionBudgetProblem, AUCTION_BUDGET_MAX } from "@shared/hosted/auction";
import { fmtMoney } from "@shared/hosted/money";
import { followStartupOrder, saveDraftOptions, roomStartupDrafts } from "./draftOptions";
import { postSystemMessage } from "./fun/onboarding";
import { AUTOPILOT_MISSES_MAX, AUTOPILOT_MISSES_MIN, DRAFT_STARTING_MESSAGE, clampRoundClocks, draftStarting, isOfflineDraft, autopilotChoiceOf, autopilotOptionsFor, draftOptionsOf, orderDrawWaits, orderKindOf, parseAutopilotChoice, reversalRoundOf, roundsProblem, storedReversal, validateDraftOptions, THIRD_ROUND, type DraftMode, type DraftOrderKind } from "@shared/hosted/draftMath";
import { isSeasonKind } from "@shared/hosted/funRules";
import { tierChosen } from "@shared/hosted/playoffDraftTiers";
import { poolFillProblem, resolveCopies, POOL_LOCKED_BY_DRAFT, type PoolSettings } from "@shared/hosted/playerPool";
import { resolveDraftPool, type PoolFilter } from "./pool";
import { keeperRoundsProblemFor, lockDraftRow, nextEventSeq } from "./draftEngine";
import { DraftEngineError, err } from "./core/errors";
import type { HostedDb } from "./core/db";
import { h2hStandings, nothingScoredYet, seasonStandings, seasonStandingsRows, type SeasonStandingsResult } from "./seasonEngine";
import { cachedSeasonStandings } from "./seasonReadCache";
import { lotteryChatLines, lotteryOrder, reverseStandingsOrder, orderProblem, validateLottery, type LotteryConfig, type LotteryResult } from "@shared/hosted/lottery";
import { ensureStartupPicks, refreshSlotNumbers, tradedRoundCutMessage, tradedRoundLeftOut, writeSlotNumbers } from "./picks";
import { resolveSlotConditions } from "./pickConditions";
import { hostedSeasonArchive, SEASON_ARCHIVE_TABLE } from "../../shared/models/hostedSeasonArchive";
import { tableExists } from "./schemaProbe";
import { orderBasis, type OrderBasis, type RankSource } from "@shared/hosted/pickBoard";
import { bracketDraftOrder, bracketResultsOf, draftOrderBasisOf, type BracketResults, type DraftOrderBasis } from "@shared/hosted/draftOrderBasis";
import { guillotineOn, guillotineCuts, guillotineOrder } from "../../shared/hosted/guillotine";
import { houseTeamsLast, isPublicRoom, type RoomDraftOptions } from "../../shared/hosted/publicRooms";
import { isH2h, startupSetupOf, type StartupSetup } from "@shared/hosted/setup";
import type { StandingRow } from "@shared/hosted/standings";
import { DRAFT_SETTINGS_LOCKED } from "@shared/hosted/draftSettingsSheet";
import { secondDraftRoomWarning } from "./secondDraftRoom";
import { draftById, leagueById, requireLeague, teamNamesOf } from "./rows";
import { bracketPlacesWithPodium, podiumOverrideFor, rankedWithPodium } from "@shared/hosted/commishOverrides";

async function appendEvent(tx: HostedDb, draftId: string, type: string, payload: unknown) {
  const seq = await nextEventSeq(tx, draftId);
  await tx.insert(hostedDraftEvents).values({ draftId, seq, type, payload });
}

/**
 * Last season's final standings from the archive, best first, when every current team is in them (the off-season order
 * before anything scores). A commissioner's podium decision for that season puts its top three first (LC-04).
 */
export async function lastSeasonRanked(db: HostedDb, leagueId: string, franchiseIds: string[], settings: unknown): Promise<string[] | null> {
  if (!(await tableExists(db, SEASON_ARCHIVE_TABLE))) return null;
  const rows = await db.select({ season: hostedSeasonArchive.season, standings: hostedSeasonArchive.standings }).from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, leagueId)).orderBy(desc(hostedSeasonArchive.season)).limit(1);
  const standings: any[] = Array.isArray(rows[0]?.standings) ? rows[0].standings : [];
  const played = standings.filter((r) => r?.franchiseId && franchiseIds.includes(String(r.franchiseId))).sort((a, b) => Number(a.rank ?? 0) - Number(b.rank ?? 0)).map((r) => String(r.franchiseId));
  // A team that was not in last season's league (an expansion seat, an orphan refilled) picks after the ranked ones.
  if (played.length === 0 || played.length < franchiseIds.length - 2) return null;
  const ranked = rankedWithPodium(played, podiumOverrideFor(settings, Number(rows[0].season)));
  for (const id of franchiseIds) if (!ranked.includes(id)) ranked.push(id);
  return ranked;
}

/** Last season's archived awards (the newest archive row) with its season, or null. */
async function lastSeasonAwards(db: HostedDb, leagueId: string): Promise<{ season: number; awards: Record<string, unknown> } | null> {
  if (!(await tableExists(db, SEASON_ARCHIVE_TABLE))) return null;
  const rows = await db.select({ season: hostedSeasonArchive.season, awards: hostedSeasonArchive.awards }).from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, leagueId)).orderBy(desc(hostedSeasonArchive.season)).limit(1);
  const awards = rows[0]?.awards;
  return awards && typeof awards === "object" ? { season: Number(rows[0].season), awards: awards as Record<string, unknown> } : null;
}

/**
 * The bracket results the coming draft is ordered by (Rookie and MiLB Draft Order, draftOrderBasis.ts), read from the
 * same season as the ranking (`source`, rankedFranchiseIds): this season's playoff settings once anything has scored,
 * last season's archived awards before (after the rollover), none from draft positions.
 */
export async function bracketResultsFor(db: HostedDb, league: { id: string; settings?: any }, source: RankSource): Promise<BracketResults | null> {
  if (source === "standings") return bracketResultsOf(league.settings?.playoffs);
  if (source === "last_season") {
    const last = await lastSeasonAwards(db, league.id);
    return last ? bracketPlacesWithPodium(bracketResultsOf(last.awards), podiumOverrideFor(league.settings, last.season)) : null;
  }
  return null;
}

/** A coming draft's order by a draft order basis, pick 1 first: how it was made (the order log's method), from which season, and whether the brackets were asked for and had no final results. */
export interface BasisOrder { order: string[]; source: RankSource; method: "standings" | "brackets"; fellBack: boolean }

/**
 * The coming draft's order over `teamIds` by `basis` (the league's Rookie and MiLB Draft Order unless given): reverse
 * standings, or the non-playoff bracket's places and then the playoff finish (bracketDraftOrder). The brackets with no
 * final results fall back to reverse standings, and `fellBack` says so for the order's note. A team the ranking leaves
 * out picks after the ranked ones in reverse standings, as the Reverse Standings tool orders it.
 */
export async function basisDraftOrder(db: HostedDb, league: { id: string; settings?: any }, teamIds: readonly string[], opts: { basis?: DraftOrderBasis } = {}): Promise<BasisOrder> {
  const { ranked, source } = await rankedFranchiseIds(db, league.id, { league });
  const here = new Set(teamIds);
  const reverse = [...reverseStandingsOrder(ranked).filter((id) => here.has(id)), ...teamIds.filter((id) => !ranked.includes(id))];
  if ((opts.basis ?? draftOrderBasisOf(league.settings)) !== "brackets") return { order: reverse, source, method: "standings", fellBack: false };
  const results = await bracketResultsFor(db, league, source);
  const order = results ? bracketDraftOrder(teamIds, results) : null;
  return order ? { order, source, method: "brackets", fellBack: false } : { order: reverse, source, method: "standings", fellBack: true };
}

/**
 * The ranking a projected draft order reads (the pick board, pick values, the Front Office), with the basis that turns it
 * into an order. A league ordering its yearly drafts from the brackets, once they have final results, gets that order
 * turned over (pickBoard.projectedOrder turns it back) and the "brackets" basis for the board's note; before then the
 * reverse standings its draft falls back to. Every other league: `ranked` as given and its Projected Draft Order.
 */
export async function projectedDraftRanking(db: HostedDb, league: { id: string; settings?: any }, ranked: { ranked: string[]; source: RankSource }): Promise<{ ranked: string[]; source: RankSource; basis: OrderBasis }> {
  if (draftOrderBasisOf(league.settings) !== "brackets") return { ...ranked, basis: orderBasis(league.settings) };
  const results = await bracketResultsFor(db, league, ranked.source).catch(() => null);
  const order = results ? bracketDraftOrder(ranked.ranked, results) : null;
  return order ? { ranked: [...order].reverse(), source: ranked.source, basis: "brackets" } : { ...ranked, basis: "worst_first" };
}

/** This season's standings as the ranking reads them: an h2h league's records, or the season standings. */
export type StandingsBasis = { format: "h2h"; rows: StandingRow[] } | { format: "season"; standings: SeasonStandingsResult };

/**
 * This season's standings as the ranking reads them. Throws as the engines do. `opts.final`: read them as the final
 * standings (SeasonReadOptions). `opts.shared`: a screen's read, answered from the copy the Standings page keeps
 * (cachedSeasonStandings). Never `shared` inside a transaction or where the order is written down (a draft, a rollover).
 */
export async function standingsBasis(db: HostedDb, league: { id: string; seasonYear: number | string; settings?: any; visibility?: string | null }, opts: { final?: boolean; shared?: boolean } = {}): Promise<StandingsBasis> {
  if (isH2h((league.settings as any)?.scoring?.format ?? "roto_5x5")) return { format: "h2h", rows: await h2hStandings(db, league.id) };
  if (opts.shared && !opts.final) return { format: "season", standings: await cachedSeasonStandings(db, { ...league, seasonYear: Number(league.seasonYear) }) };
  return { format: "season", standings: await seasonStandings(db, league.id, `${league.seasonYear}-01-01`, `${league.seasonYear}-12-31`, opts.final ? { final: true } : {}) };
}

/** A guillotine league with cuts ranks by survival: the teams still alive, then the cut teams, the latest cut first. Null otherwise. */
export function guillotineRanked(settings: unknown, fallback: string[]): string[] | null {
  return guillotineOn(settings) && guillotineCuts(settings).length > 0 ? guillotineOrder(settings, fallback) : null;
}

/**
 * Pure: the teams best first from this season's standings, or null when nothing has scored (the caller falls back to
 * last season, then draft position). Guillotine first; a null basis is unscored. A public room's house teams can't
 * win (Best Ball 40 plan E7), so they rank after every member's team, whatever they scored: the champion, the places,
 * the prizes and the season archive all read this order. `drafts`: the room's startup drafts, which keep a copy of
 * its house teams (roomStartupDrafts).
 */
export function rankFromStandings(settings: unknown, fallback: string[], basis: StandingsBasis | null, drafts: readonly RoomDraftOptions[] = []): string[] | null {
  const guillotine = guillotineRanked(settings, fallback);
  if (guillotine) return guillotine;
  const ranked = standingsOrder(basis);
  return ranked && houseTeamsLast(settings, ranked, drafts);
}

/** The teams best first by the standings alone, or null when nothing has scored. */
function standingsOrder(basis: StandingsBasis | null): string[] | null {
  if (basis === null) return null;
  if (basis.format === "h2h") return basis.rows.some((r) => r.w + r.l + r.t > 0) ? basis.rows.map((r) => r.franchiseId) : null;
  const s = basis.standings as any;
  // Points leagues return rows; roto returns { categories, totals }.
  const rows = seasonStandingsRows(s);
  const score = (r: { points?: unknown }) => Number(r.points ?? 0);
  // Roto still hands out points on an unscored league (ties and voided rate stats), so look at the stat values themselves.
  const lines: any[] = Array.isArray(s.standings) ? rows : Object.values(s.standings?.categories ?? {}).flat();
  const scored = Array.isArray(s.standings) ? rows.some((r) => score(r) !== 0) : lines.some((l) => l.value != null && Number(l.value) !== 0);
  if (!rows.length || !scored) return null;
  return [...rows].sort((a, b) => score(b) - score(a)).map((r) => r.franchiseId);
}

/**
 * The league's teams best first from this season's standings; last season's final standings before anything scores;
 * draft-position order when there is neither. `league` saves the league read; `basis` hands in standings the caller
 * already computed (null: unavailable, so unscored), so one request computes them once. `shared`: a screen's read
 * (standingsBasis).
 *
 * While nothing can have scored (nothingScoredYet) the standings are not computed at all: a roto league's
 * took seconds to add up to nothing, twice on every keeper Front Office load, which is where an offseason league spends
 * its time. The answer is the one the empty standings gave: last season's order, else draft position.
 */
export async function rankedFranchiseIds(db: HostedDb, leagueId: string, opts: { league?: any; basis?: StandingsBasis | null; shared?: boolean } = {}): Promise<{ ranked: string[]; source: RankSource }> {
  const league = opts.league ?? (await leagueById(db, leagueId));
  if (!league) throw err("not_found", "league not found");
  const franchises = await db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)).orderBy(hostedFranchises.draftPosition);
  const fallback = franchises.map((f) => f.id);
  const unscored = async (): Promise<{ ranked: string[]; source: RankSource }> => {
    const last = await lastSeasonRanked(db, leagueId, fallback, league.settings).catch(() => null);
    return last ? { ranked: last, source: "last_season" } : { ranked: fallback, source: "draft_position" };
  };
  // A guillotine league ranks by survival without computing standings.
  const guillotine = guillotineRanked(league.settings, fallback);
  if (guillotine) return { ranked: guillotine, source: "standings" };
  const basis = opts.basis !== undefined ? opts.basis
    : (await nothingScoredYet(db, league).catch(() => false)) ? null
    : await standingsBasis(db, league, { shared: opts.shared }).catch(() => null);
  const drafts = await roomStartupDrafts(db, league);
  let ranked: string[] | null = null;
  try { ranked = rankFromStandings(league.settings, fallback, basis, drafts); } catch { ranked = null; }
  return ranked ? { ranked, source: "standings" } : unscored();
}

/** A hosted_drafts row with its jsonb draft order as the pick writers take it. */
type DraftRow = Omit<typeof hostedDrafts.$inferSelect, "draftOrder"> & { draftOrder: string[] };
export type OrderMethod = "manual" | "random" | "standings" | "lottery" | "brackets";
export interface OrderLog { method: OrderMethod; order: string[]; by: string; at: string; source?: string; lottery?: LotteryResult & { config: LotteryConfig }; /** A lottery: which draw on this draft, 1 for the first (DR12). */ draw?: number; /** "brackets": the order was asked for from the brackets, which had no final results, so it is reverse standings. */ fallback?: "brackets" }

/** The order log for an order made by a draft order basis (basisDraftOrder). */
const basisLog = (b: Pick<BasisOrder, "method" | "source" | "fellBack">, order: string[], by: string, nowMs: number): OrderLog =>
  ({ method: b.method, order, by, at: new Date(nowMs).toISOString(), source: b.source, ...(b.fellBack ? { fallback: "brackets" as const } : {}) });

/**
 * Trade engine plan 1.3: the picks of this draft learn their slot numbers from the order just set on it. Protected
 * picks and swap rights (plan 6.2) wait for the start (settleSlotConditionsAtStart, DR7), so a lottery, shuffle or
 * hand-set order after the automatic one is the order they settle on.
 */
async function slotsFromSetOrder(tx: HostedDb, draft: any) {
  const [lg] = await tx.select({ seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, draft.leagueId));
  if (!lg) return;
  await writeSlotNumbers(tx, draft, Number(lg.seasonYear));
}

/**
 * When a scheduled draft starts (launchDraft, DR7): its picks take their slot numbers from the order it starts with,
 * then protected picks and swap rights settle on those slots, once. A draft with no pick rows settles nothing.
 */
export async function settleSlotConditionsAtStart(db: HostedDb, draftId: string, actorUserId: string, nowMs: number): Promise<{ resolved: number; swapped: number }> {
  return db.transaction(async (tx) => {
    await lockDraftRow(tx, draftId);
    const [draft] = (await tx.select().from(hostedDrafts).where(eq(hostedDrafts.id, draftId))) as DraftRow[];
    if (!draft || draft.status !== "scheduled") return { resolved: 0, swapped: 0 };
    const [lg] = await tx.select({ seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, draft.leagueId));
    if (!lg) return { resolved: 0, swapped: 0 };
    if (!(await writeSlotNumbers(tx, draft, Number(lg.seasonYear)))) return { resolved: 0, swapped: 0 };
    return resolveSlotConditions(tx, draft.leagueId, Number(lg.seasonYear), actorUserId, nowMs);
  });
}

async function applyOrder(tx: HostedDb, draft: any, order: string[], log: OrderLog, nowMs: number) {
  // Any order set, the commissioner's or the waiting draw's, ends the wait for a full league (orderDrawPending).
  if (draftOptionsOf(draft).orderDrawPending) await saveDraftOptions(tx, draft.id, { orderDrawPending: undefined });
  // DS9: only a draft still scheduled takes a new order, so a start that committed first keeps the order it started on.
  const written = await tx.update(hostedDrafts).set({ draftOrder: order, updatedAt: new Date(nowMs) }).where(and(eq(hostedDrafts.id, draft.id), eq(hostedDrafts.status, "scheduled"))).returning({ id: hostedDrafts.id });
  if (!written.length) throw err("bad_state", ORDER_LOCKED);
  await slotsFromSetOrder(tx, { ...draft, draftOrder: order });
  await appendEvent(tx, draft.id, "order_set", log);
  // SW1: the MiLB draft made with this startup draft keeps picking in its seats, and says how its order was set.
  for (const id of await followStartupOrder(tx, draft, (draft.draftOrder as string[]) ?? [], order, nowMs)) await appendEvent(tx, id, "order_set", log);
  await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId: log.by, action: "draft_order_set", payload: { draftId: draft.id, method: log.method, order } });
  return { order, log };
}

const ORDER_LOCKED = "the order is locked once the draft starts";

/**
 * The draft an order tool changes, locked first (DS9: a start that commits between the read and the write would
 * otherwise get its order rewritten), still scheduled and not in the middle of its start (DS12: protected picks and
 * swap rights have already settled on the order it starts with).
 */
async function loadScheduled(tx: HostedDb, draftId: string, nowMs: number) {
  await lockDraftRow(tx, draftId);
  const draft = await draftById(tx, draftId);
  if (!draft) throw err("not_found", "draft not found");
  if (draft.status !== "scheduled") throw err("bad_state", ORDER_LOCKED);
  if (draftStarting(draft, nowMs)) throw err("bad_state", DRAFT_STARTING_MESSAGE);
  return draft;
}

/**
 * Mark a scheduled draft as starting (DS12), under its row lock, before prepareDraftStart's first step: from here to the
 * start itself the order tools, the lottery and Draft Settings refuse it (draftStarting). False when the draft is not
 * scheduled.
 */
export async function markDraftStarting(db: HostedDb, draftId: string, nowMs: number): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockDraftRow(tx, draftId);
    const [draft] = await tx.select({ status: hostedDrafts.status }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
    if (draft?.status !== "scheduled") return false;
    await saveDraftOptions(tx, draftId, { startingAt: nowMs });
    return true;
  });
}

/** A start that failed (the draft is still scheduled) lifts its mark, so the commissioner can change the order again. */
export async function clearDraftStarting(db: HostedDb, draftId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockDraftRow(tx, draftId);
    const draft = await draftById(tx, draftId);
    if (draft?.status === "scheduled" && draftOptionsOf(draft).startingAt != null) await saveDraftOptions(tx, draftId, { startingAt: undefined });
  });
}

/** Commissioner hand-sets the round-one order (or the nomination order in an auction). */
export async function setDraftOrder(db: HostedDb, draftId: string, order: any, actorUserId: string, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadScheduled(tx, draftId, nowMs);
    const problem = orderProblem(order, draft.draftOrder as string[]);
    if (problem) throw err("bad_order", problem);
    return applyOrder(tx, draft, order, { method: "manual", order, by: actorUserId, at: new Date(nowMs).toISOString() }, nowMs);
  });
}

/** The teams in a fresh random order (Fisher-Yates on crypto.randomInt): the commissioner's Shuffle, a new draft's
 *  random order, and the draw that waited for a full league. */
export function shuffledOrder(ids: readonly string[]): string[] {
  const order = [...ids];
  for (let i = order.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
  return order;
}

export async function randomizeDraftOrder(db: HostedDb, draftId: string, actorUserId: string, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadScheduled(tx, draftId, nowMs);
    const order = shuffledOrder(draft.draftOrder as string[]);
    return applyOrder(tx, draft, order, { method: "random", order, by: actorUserId, at: new Date(nowMs).toISOString() }, nowMs);
  });
}

/**
 * The random order that waited for a full league: drawn once, when the last team
 * is claimed ("full") or when the draft starts with teams still open ("start"). Locked on the draft row, so two
 * managers claiming the last seats at once draw it once. Null when nothing was waiting.
 */
export async function drawPendingOrder(db: HostedDb, draftId: string, nowMs: number, when: "full" | "start"): Promise<{ order: string[] } | null> {
  return db.transaction(async (tx) => {
    await lockDraftRow(tx, draftId);
    const draft = (await draftById(tx, draftId))!;
    if (!orderDrawWaits(draft)) return null;
    // An offline draft set up before DS2 can still carry a waiting draw. Its first entered pick starts it, and the
    // commissioner entered that pick for the team the board showed, so the start keeps the seat order and ends the wait.
    if (when === "start" && isOfflineDraft(draft)) {
      await saveDraftOptions(tx, draft.id, { orderDrawPending: undefined });
      return null;
    }
    const order = shuffledOrder(draft.draftOrder as string[]);
    await applyOrder(tx, draft, order, { method: "random", order, by: "system", at: new Date(nowMs).toISOString(), source: when }, nowMs);
    return { order };
  });
}

/** After a seat is taken: once no team in the league is open, every draft whose random order waited is drawn, and the
 *  league chat says so. The number of drafts drawn. */
export async function drawOrdersWhenFull(db: HostedDb, franchiseId: string, nowMs: number): Promise<number> {
  const d = db;
  const [f] = await d.select({ leagueId: hostedFranchises.leagueId }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
  if (!f) return 0;
  const teams = await d.select({ userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, f.leagueId));
  if (teams.some((t: { userId: string | null }) => !t.userId)) return 0;
  const waiting = (await d.select({ id: hostedDrafts.id, poolFilter: hostedDrafts.poolFilter }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, f.leagueId), eq(hostedDrafts.status, "scheduled"))))
    .filter((r: { poolFilter: unknown }) => draftOptionsOf(r).orderDrawPending);
  let drawn = 0;
  for (const r of waiting) if (await drawPendingOrder(db, r.id, nowMs, "full")) drawn++;
  if (drawn) await postSystemMessage(db, f.leagueId, `Every team is claimed, so the draft order is drawn. See it in the draft room.`).catch(() => {});
  return drawn;
}

/** Worst team picks first. */
export async function standingsDraftOrder(db: HostedDb, draftId: string, actorUserId: string, nowMs: number) {
  const [d] = await db.select({ leagueId: hostedDrafts.leagueId }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
  if (!d) throw err("not_found", "draft not found");
  const { ranked, source } = await rankedFranchiseIds(db, d.leagueId);
  return db.transaction(async (tx) => {
    const draft = await loadScheduled(tx, draftId, nowMs);
    const inDraft = new Set(draft.draftOrder as string[]);
    const order = [...reverseStandingsOrder(ranked).filter((id) => inDraft.has(id)), ...(draft.draftOrder as string[]).filter((id) => !ranked.includes(id))];
    return applyOrder(tx, draft, order, { method: "standings", order, by: actorUserId, at: new Date(nowMs).toISOString(), source }, nowMs);
  });
}

/**
 * The draft order from the brackets, set by hand: the teams that missed the playoffs by their places in the
 * winners-advance toilet bowl, the winner first, then the playoff teams in reverse finish (draftOrderBasis.ts), whatever
 * the league's Rookie and MiLB Draft Order. With no final bracket results it falls back to reverse standings, and the
 * room says so.
 */
export async function bracketsDraftOrder(db: HostedDb, draftId: string, actorUserId: string, nowMs: number) {
  const [d] = await db.select({ leagueId: hostedDrafts.leagueId, draftOrder: hostedDrafts.draftOrder }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
  if (!d) throw err("not_found", "draft not found");
  const league = await requireLeague(db, d.leagueId);
  const b = await basisDraftOrder(db, league, (d.draftOrder as string[]) ?? [], { basis: "brackets" });
  return db.transaction(async (tx) => {
    const draft = await loadScheduled(tx, draftId, nowMs);
    const inDraft = new Set(draft.draftOrder as string[]);
    const order = [...b.order.filter((id) => inDraft.has(id)), ...(draft.draftOrder as string[]).filter((id) => !b.order.includes(id))];
    return applyOrder(tx, draft, order, basisLog(b, order, actorUserId, nowMs), nowMs);
  });
}

/**
 * A new draft's automatic order, recorded the way the order tools record it: the picks learn their slot numbers, and the room says how the order was made and from which
 * standings. `basis`: an order made by Rookie and MiLB Draft Order (basisDraftOrder) says which and whether it fell back;
 * without it, reverse standings as the Reverse Standings tool records it.
 */
export async function recordStandingsOrder(db: HostedDb, draft: { id: string; leagueId: string }, order: string[], source: RankSource, actorUserId: string, nowMs: number, basis?: Pick<BasisOrder, "method" | "fellBack">) {
  return db.transaction(async (tx) => {
    const row = await loadScheduled(tx, draft.id, nowMs);
    return applyOrder(tx, row, order, basisLog({ method: basis?.method ?? "standings", source, fellBack: basis?.fellBack ?? false }, order, actorUserId, nowMs), nowMs);
  });
}

/**
 * Weighted lottery over the worst N teams; the seed is stored so the draw can be replayed. The commissioner may draw
 * again before the start, and every draw, the first and each re-draw, posts its order to league chat with its number
 *, so the league sees each draw and not only the last. Posted here, so the website, the apps and
 * anything else that draws the lottery all post it.
 */
export async function lotteryDraftOrder(db: HostedDb, draftId: string, cfg: any, actorUserId: string, nowMs: number, seed?: number) {
  const [d] = await db.select({ leagueId: hostedDrafts.leagueId, draftOrder: hostedDrafts.draftOrder }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
  if (!d) throw err("not_found", "draft not found");
  const teams = (d.draftOrder as string[]).length;
  const problem = validateLottery(cfg, teams);
  if (problem) throw err("bad_lottery", problem);
  const config: LotteryConfig = { teams: Number(cfg.teams), style: cfg.style ?? "nba", drawn: Number(cfg.drawn ?? Math.min(3, Number(cfg.teams))) };
  const { ranked, source } = await rankedFranchiseIds(db, d.leagueId);
  const out = await db.transaction(async (tx) => {
    const draft = await loadScheduled(tx, draftId, nowMs); // locks the row: two draws at once still get draw numbers one apart
    const inDraft = new Set(draft.draftOrder as string[]);
    const base = [...ranked.filter((id) => inDraft.has(id)), ...(draft.draftOrder as string[]).filter((id) => !ranked.includes(id))];
    const result = lotteryOrder(base, config, seed ?? crypto.randomInt(0, 2 ** 31 - 1));
    const draw = (await lotteryDrawsSoFar(tx, draftId)) + 1;
    return applyOrder(tx, draft, result.order, { method: "lottery", order: result.order, by: actorUserId, at: new Date(nowMs).toISOString(), source, lottery: { ...result, config }, draw }, nowMs);
  });
  await postLotteryDraw(db, d.leagueId, out.log.draw ?? 1, out.order);
  return out;
}

/** How many lottery draws this draft's event log holds. */
async function lotteryDrawsSoFar(tx: HostedDb, draftId: string): Promise<number> {
  const rows = await tx.select({ payload: hostedDraftEvents.payload }).from(hostedDraftEvents)
    .where(and(eq(hostedDraftEvents.draftId, draftId), eq(hostedDraftEvents.type, "order_set")));
  return rows.filter((r: { payload: unknown }) => (r.payload as OrderLog | null)?.method === "lottery").length;
}

/** The league chat lines for a lottery draw, with the team names the league shows. A chat failure does not undo the draw. */
async function postLotteryDraw(db: HostedDb, leagueId: string, draw: number, order: readonly string[]): Promise<void> {
  try {
    const rows = await teamNamesOf(db, leagueId);
    const name = new Map<string, string>(rows.map((r: { id: string; name: string }) => [r.id, r.name]));
    for (const line of lotteryChatLines(draw, order.map((id) => name.get(id) ?? "Team"))) await postSystemMessage(db, leagueId, line);
  } catch (e: any) {
    console.warn("[draft-order] lottery chat line failed (non-fatal):", e?.message ?? e);
  }
}

/** How the current order was made, for the room. */
export async function orderLog(db: HostedDb, draftId: string): Promise<OrderLog | null> {
  const [row] = await db.select({ payload: hostedDraftEvents.payload }).from(hostedDraftEvents)
    .where(and(eq(hostedDraftEvents.draftId, draftId), eq(hostedDraftEvents.type, "order_set"))).orderBy(desc(hostedDraftEvents.seq)).limit(1);
  return (row?.payload as OrderLog) ?? null;
}

/**
 * A season-long draft from a restricted player pool (AL only, NL only, custom clubs) must have a player for every
 * pick: the pool-fill problem for `filter` at teams x rounds, or null. A pool of 0 means the board could
 * not be read (an ingest gap, a test database), so the check is skipped with a note rather than blocking on it.
 */
export async function restrictedPoolFillProblem(db: HostedDb, filter: PoolFilter, at: { leagueId: string; teams: number; rounds: number; copies: number }): Promise<string | null> {
  const { size } = await resolveDraftPool(filter, { db });
  if (size === 0) {
    console.warn("[draftSetup] pool size unknown, pool-fill check skipped", { leagueId: at.leagueId });
    return null;
  }
  return poolFillProblem({ players: size, teams: at.teams, rounds: at.rounds, copies: at.copies });
}

/** A scheduled draft's pool filter on the league's new clubs, as draftsOnNewPool plans it and writeDraftPools writes it. */
export interface DraftPoolChange { id: string; poolFilter: Partial<PoolFilter> }

/**A League Settings save that changes the player pool's clubs. Every draft of the league
 * that has not started (a startup, rookie, MiLB or supplemental draft, with or without a start time) takes the new
 * pool; every other key of its filter stays (kind, options, two-way rule, copies, the minors lists, which the draft's
 * start rebuilds on the new pool: refreshMinorsPools). Returns the refusal while a draft is starting, running or paused,
 * or a startup draft's pool-fill problem when the new clubs cannot fill its rounds (as scheduling checks it, W124);
 * else the changes, written by writeDraftPools in the same transaction. A Playoff Draft or Long Ball pool (custom) is
 * the league's field, rebuilt at its own start (refreshPlayoffDraftPool), so it is left alone.
 */
export async function draftsOnNewPool(db: HostedDb, league: { id: string; settings: any }, pool: PoolSettings, nowMs: number): Promise<DraftPoolChange[] | string> {
  const rows: (typeof hostedDrafts.$inferSelect)[] = await db.select().from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, league.id), inArray(hostedDrafts.status, ["scheduled", "active", "paused"])));
  if (rows.some((r) => r.status !== "scheduled" || draftStarting(r, nowMs))) return POOL_LOCKED_BY_DRAFT;
  const out: DraftPoolChange[] = [];
  for (const r of rows) {
    const pf: Partial<PoolFilter> = r.poolFilter && typeof r.poolFilter === "object" ? r.poolFilter as Partial<PoolFilter> : { kind: "universe" };
    if (pf.kind === "custom") continue;
    const { pool: _was, ...rest } = pf;
    const poolFilter: Partial<PoolFilter> = pool.mode === "all" ? rest : { ...rest, pool };
    if (r.type === "startup" && poolFilter.pool) {
      const teams = Array.isArray(r.draftOrder) ? r.draftOrder.length : 0;
      const short = await restrictedPoolFillProblem(db, poolFilter as PoolFilter, { leagueId: league.id, teams, rounds: Number(r.rounds), copies: Number(poolFilter.copies) || resolveCopies(league.settings) });
      if (short) return short;
    }
    out.push({ id: r.id, poolFilter });
  }
  return out;
}

/** Write draftsOnNewPool's changes; a draft that started since refuses the whole save (the caller's transaction rolls back). */
export async function writeDraftPools(db: HostedDb, changes: DraftPoolChange[], at: Date): Promise<void> {
  for (const c of changes) {
    const done = await db.update(hostedDrafts).set({ poolFilter: c.poolFilter, updatedAt: at })
      .where(and(eq(hostedDrafts.id, c.id), eq(hostedDrafts.status, "scheduled"))).returning({ id: hostedDrafts.id });
    if (!done.length) throw new DraftEngineError("invalid_settings", POOL_LOCKED_BY_DRAFT);
  }
}

// ── Draft settings before the start ─────────────────────────

/** A guard on a startup draft's setup exactly as it would be saved (the Grand Prize draft warning); throwing stops the save. */
export type DraftSetupCheck = (tx: HostedDb, league: any, next: StartupSetup, nowMs: number) => Promise<void>;

export interface DraftSetupPatch { /** An auction's budget per team, whole dollars. */ budget?: unknown; rounds?: unknown; order?: unknown; thirdRoundReversal?: unknown; /** A round number, or null or 0 for none. Wins over thirdRoundReversal. */ reversalRound?: unknown; skipOnExpiry?: unknown; equalRosters?: unknown; /** Auto-Draft After Missed Picks: "standard", "never" or a count. */ autopilot?: unknown; /** Pick at Once for Managers Not in the Room. */ pickForAbsent?: unknown }

/**
 * The commissioner changes the board's shape on a draft that has not started: the number of rounds (roster
 * spots in an auction), an auction's budget per team, and for a snake draft whether the order flips each round (snake or linear) and the
 * reversal round, whether a missed clock skips the pick, whether rosters finish equal, how many missed picks in a row put
 * a team on auto-draft and whether a live draft picks at once for a team with nobody in the room. A startup draft's pick rows follow the rounds: new rounds get their rows, and a cut
 * round's rows go unless one was traded (then the cut is refused so no traded pick disappears).
 * `opts.check`: a guard run inside the transaction on the league row and the startup draft's setup exactly as it would
 * be saved, before the write; throwing stops the save (the Grand Prize draft warning, grandPrize/ruleChange.ts).
 */
export async function updateDraftSetup(db: HostedDb, draftId: string, patch: DraftSetupPatch, actorUserId: string, nowMs: number, opts: { check?: DraftSetupCheck } = {}) {
  const out = await db.transaction(async (tx) => {
    await lockDraftRow(tx, draftId);
    const draft = await draftById(tx, draftId);
    if (!draft) throw err("not_found", "draft not found");
    if (draft.status !== "scheduled") throw err("bad_state", DRAFT_SETTINGS_LOCKED.started);
    if (draftStarting(draft, nowMs)) throw err("bad_state", DRAFT_STARTING_MESSAGE);
    const [picked] = await tx.select({ id: hostedDraftSelections.id }).from(hostedDraftSelections).where(and(eq(hostedDraftSelections.draftId, draftId), ne(hostedDraftSelections.madeBy, "keeper"))).limit(1);
    if (picked) throw err("bad_state", DRAFT_SETTINGS_LOCKED.picked);
    const league = await requireLeague(tx, draft.leagueId);
    const v2 = (await auctionOn(tx)) ? (await tx.select({ format: hostedDraftsV2.format, auction: hostedDraftsV2.auction }).from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draftId)))[0] : undefined;
    const auction = v2?.format === "auction";
    const fun = !isSeasonKind(league.kind);

    const rounds = patch.rounds == null || patch.rounds === "" ? Number(draft.rounds) : Number(patch.rounds);
    // An auction's budget: left out, it stays as stored.
    const books = auction ? (v2?.auction as { budget?: unknown; minBid?: unknown } | null) : null;
    const asked = patch.budget == null || patch.budget === "" ? null : Number(patch.budget);
    if (asked != null && !auction) throw err("bad_request", "Only an auction draft has a budget.");
    const budget = asked ?? Number(books?.budget);
    const budgetChanged = asked != null && asked !== Number(books?.budget);
    if (budgetChanged && !(Number.isInteger(budget) && budget >= 1 && budget <= AUCTION_BUDGET_MAX)) throw err("bad_request", `Auction Budget must be a whole number of dollars from $1 to ${fmtMoney(AUCTION_BUDGET_MAX)}.`);
    // An auction's spots must stay payable at the minimum bid, as at scheduling: a new budget or new rounds.
    if ((budgetChanged || rounds !== Number(draft.rounds)) && books && Number.isFinite(budget) && Number.isFinite(Number(books.minBid))) {
      const bp = auctionBudgetProblem(budget, Number(books.minBid), rounds);
      if (bp) throw err("bad_request", bp);
    }
    if (rounds !== Number(draft.rounds)) {
      const rp = roundsProblem(rounds);
      if (rp) throw err("bad_request", rp);
      // How Teams Are Built: a Playoff Draft that picked a tier drafts exactly its roster.
      if (league.kind === "playoff_draft" && draft.type !== "supplemental" && tierChosen((league.settings as any)?.game)) throw err("bad_request", "Rounds come from How Teams Are Built in league settings.");
      const fixed: unknown = (draft.poolFilter as any)?.kind === "custom" ? (draft.poolFilter as any)?.playerIds : null;
      const teams = ((draft.draftOrder as string[]) ?? []).length;
      const short = league.kind === "playoff_draft" && Array.isArray(fixed) ? poolFillProblem({ players: fixed.length, teams, rounds, kind: "playoff_draft" }) : null;
      if (short) throw err("bad_request", short);
      // PD7: a cut below Keepers per Team leaves a team no pick for each keeper (keepers take snake picks). A draft already
      // short of it may still be raised.
      const keeperRounds = draft.type === "startup" && !fun && !auction && rounds < Number(draft.rounds) ? await keeperRoundsProblemFor(tx, league, rounds, "snake") : null;
      if (keeperRounds) throw err("bad_request", keeperRounds);
      // More rounds from a restricted player pool must still find a player for every pick.
      const pf = draft.poolFilter as PoolFilter | null;
      if (rounds > Number(draft.rounds) && draft.type === "startup" && !fun && pf?.pool) {
        const short = await restrictedPoolFillProblem(tx, pf, { leagueId: draft.leagueId, teams, rounds, copies: pf.copies ?? resolveCopies(league.settings) });
        if (short) throw err("bad_request", short);
      }
    }
    const order: DraftOrderKind = patch.order === "linear" ? "linear" : patch.order === "snake" ? "snake" : orderKindOf(draft);
    const reversal = patch.reversalRound !== undefined ? (Number(patch.reversalRound) > 0 ? Number(patch.reversalRound) : null)
      : patch.thirdRoundReversal == null ? reversalRoundOf(draft) : patch.thirdRoundReversal === true ? THIRD_ROUND : null;
    const { thirdRoundReversal: trr, reversalRound } = storedReversal(reversal);
    if ((order !== orderKindOf(draft) || reversal !== reversalRoundOf(draft)) && (auction || fun)) throw err("bad_request", fun ? "This league drafts in a snake order." : "An auction has a nomination order, not a snake or linear one.");
    const skipOnExpiry = (patch.skipOnExpiry == null ? draftOptionsOf(draft).skipOnExpiry === true : patch.skipOnExpiry === true) || undefined;
    if (!!skipOnExpiry !== !!draftOptionsOf(draft).skipOnExpiry && (auction || fun || isPublicRoom(league.settings))) throw err("bad_request", "Skipped picks are for dynasty, keeper and redraft leagues' startup and rookie drafts.");
    const equalRosters = (patch.equalRosters == null ? draftOptionsOf(draft).equalRosters === true : patch.equalRosters === true) || undefined;
    if (!!equalRosters !== !!draftOptionsOf(draft).equalRosters && (auction || fun || isPublicRoom(league.settings))) throw err("bad_request", "Equal Roster Size After the Draft is for dynasty, keeper and redraft leagues' startup drafts.");
    // Auto-Draft After Missed Picks and Pick at Once for Managers Not in the Room. A choice left as it
    // is keeps its stored keys untouched, so a count a room or a football draft set is never rewritten by another save.
    const autopilot = patch.autopilot == null || patch.autopilot === "" ? autopilotChoiceOf(draft) : parseAutopilotChoice(patch.autopilot);
    if (autopilot == null) throw err("bad_request", `Auto-Draft After Missed Picks is Standard, Never or a number from ${AUTOPILOT_MISSES_MIN} to ${AUTOPILOT_MISSES_MAX}.`);
    const autopilotChanged = autopilot !== autopilotChoiceOf(draft);
    const pickForAbsent = (patch.pickForAbsent == null ? draftOptionsOf(draft).pickForAbsent === true : patch.pickForAbsent === true) || undefined;
    const pickForAbsentChanged = !!pickForAbsent !== !!draftOptionsOf(draft).pickForAbsent;
    if ((autopilotChanged || pickForAbsentChanged) && (auction || fun || isPublicRoom(league.settings))) throw err("bad_request", "Auto-draft settings are for dynasty, keeper and redraft leagues' snake and linear drafts.");
    const away = { ...(autopilotChanged ? autopilotOptionsFor(autopilot) : {}), pickForAbsent };
    // DS11: Clock by Round ends before the last round, so a cut below it brings its early rounds in (clampRoundClocks)
    // rather than refusing the cut: nothing else can edit the round clock before the start.
    const storedClocks = draftOptionsOf(draft).roundClocks ?? [];
    const roundClocks = clampRoundClocks(storedClocks, rounds);
    const clocksChanged = JSON.stringify(roundClocks) !== JSON.stringify(storedClocks);
    const clocks = clocksChanged ? { roundClocks: roundClocks.length ? roundClocks : undefined } : {};
    const problems = validateDraftOptions({ ...draftOptionsOf(draft), order, reversalRound, skipOnExpiry, equalRosters, ...away, ...clocks }, { rounds, mode: draft.mode as DraftMode, thirdRoundReversal: trr, type: draft.type });
    if (problems.length) throw err("bad_request", problems.join("; "));

    const changed = { budget: budgetChanged, rounds: rounds !== Number(draft.rounds), order: order !== orderKindOf(draft), thirdRoundReversal: reversal !== reversalRoundOf(draft), skipOnExpiry: !!skipOnExpiry !== !!draftOptionsOf(draft).skipOnExpiry, equalRosters: !!equalRosters !== !!draftOptionsOf(draft).equalRosters, autopilot: autopilotChanged, pickForAbsent: pickForAbsentChanged };
    if (!changed.budget && !changed.rounds && !changed.order && !changed.thirdRoundReversal && !changed.skipOnExpiry && !changed.equalRosters && !changed.autopilot && !changed.pickForAbsent) return { draft, changed };
    if (opts.check && draft.type === "startup") {
      const next = startupSetupOf({ format: auction ? "auction" : "snake", mode: draft.mode, rounds, thirdRoundReversal: trr, poolFilter: { ...(draft.poolFilter as any), options: { ...draftOptionsOf(draft), order: order === "linear" ? "linear" : undefined, reversalRound, skipOnExpiry, equalRosters, ...away } } });
      if (next) await opts.check(tx, league, next, nowMs);
    }

    // A startup draft's pick rows (ensureStartupPicks) cover rounds 1..rounds of the league's season.
    const startupRows = draft.type === "startup" && !auction && !fun && (await tableExists(tx, "hosted_draft_picks"));
    if (startupRows && rounds < Number(draft.rounds)) {
      const cut = (await tx.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, draft.leagueId), eq(hostedDraftPicks.season, Number(league.seasonYear)), gt(hostedDraftPicks.round, rounds))))
        .filter((p) => Number(p.round) <= Number(draft.rounds));
      const traded = cut.filter((p) => p.currentFranchiseId !== p.originalFranchiseId);
      if (traded.length) throw err("pick_traded", tradedRoundCutMessage(Math.min(...traded.map((p) => Number(p.round)))));
      const gone = cut.filter((p) => !p.usedByDraftId).map((p) => p.id);
      if (gone.length) await tx.delete(hostedDraftPicks).where(inArray(hostedDraftPicks.id, gone));
    }
    // DS3: a rookie draft's rounds cover the season's pick rows the same way: a cut that leaves out a traded row is
    // refused. Its rows are the league's future picks, so a cut leaves the untraded ones where they are.
    if (draft.type === "rookie" && !auction && !fun && rounds < Number(draft.rounds)) {
      const left = await tradedRoundLeftOut(tx, draft.leagueId, Number(league.seasonYear), rounds, Number(draft.rounds));
      if (left != null) throw err("pick_traded", tradedRoundCutMessage(left));
    }
    await tx.update(hostedDrafts).set({ rounds, thirdRoundReversal: trr, updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draftId));
    if (budgetChanged) await tx.update(hostedDraftsV2).set({ auction: { ...(books ?? {}), budget } as any, updatedAt: new Date(nowMs) }).where(eq(hostedDraftsV2.id, draftId));
    if (changed.order || changed.thirdRoundReversal || changed.skipOnExpiry || changed.equalRosters || changed.autopilot || changed.pickForAbsent || clocksChanged) await saveDraftOptions(tx, draftId, { order: order === "linear" ? "linear" : undefined, reversalRound, skipOnExpiry, equalRosters, ...away, ...clocks });
    const [fresh] = (await tx.select().from(hostedDrafts).where(eq(hostedDrafts.id, draftId))) as DraftRow[];
    if (startupRows && rounds > Number(draft.rounds)) await ensureStartupPicks(tx, fresh, Number(league.seasonYear), actorUserId);
    // Picks (plan 1.3) follow the order under the new settings; while a random order waits for its draw they carry
    // no slot (picks.ts refreshSlotNumbers).
    else if (!fun) await refreshSlotNumbers(tx, fresh, Number(league.seasonYear));
    await appendEvent(tx, draftId, "settings_changed", { by: actorUserId, ...(budgetChanged ? { budget } : {}), rounds, order, thirdRoundReversal: trr, reversalRound: reversal, skipOnExpiry: !!skipOnExpiry, equalRosters: !!equalRosters, autopilot, pickForAbsent: !!pickForAbsent, changed });
    await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId, action: "draft_settings_changed", payload: { draftId, from: { ...(budgetChanged ? { budget: Number(books?.budget) } : {}), rounds: draft.rounds, order: orderKindOf(draft), reversalRound: reversalRoundOf(draft), skipOnExpiry: !!draftOptionsOf(draft).skipOnExpiry, equalRosters: !!draftOptionsOf(draft).equalRosters, autopilot: autopilotChoiceOf(draft), pickForAbsent: !!draftOptionsOf(draft).pickForAbsent }, to: { ...(budgetChanged ? { budget } : {}), rounds, order, reversalRound: reversal, skipOnExpiry: !!skipOnExpiry, equalRosters: !!equalRosters, autopilot, pickForAbsent: !!pickForAbsent } } });
    return { draft: fresh, changed };
  });
  if (out.changed.rounds) await postSystemMessage(db, out.draft.leagueId, `The commissioner set the draft to ${out.draft.rounds} ${out.draft.rounds === 1 ? "round" : "rounds"}.`).catch(() => {});
  if (out.changed.budget) await postSystemMessage(db, out.draft.leagueId, `The commissioner set the auction budget to ${fmtMoney(Number(patch.budget))} a team.`).catch(() => {});
  // PD5: new rounds on a rookie or MiLB draft that some teams lack the open spots for are saved; the commissioner hears the numbers.
  const roomWarning = out.changed.rounds ? await secondDraftRoomWarning(db, out.draft, nowMs) : null;
  return { ...out, roomWarning };
}
