/**
 * The player card (hardening plan 4.1): one player as this league sees him. The season line
 * and the last 7 and 14 days in the league's categories, a game log from the scoring events,
 * the league's news for him, IL status, who owns him here, how many FanRanked leagues roster
 * him, his Player Values rank, and his contract when the league runs a cap.
 */
import { playerOverrideFor, playerOverrideNote, positionOverrideOf } from "@shared/hosted/commishOverrides";
import { resolveWaiverSettings, dropNoteDays } from "../../../shared/hosted/waivers";
import { and, eq, sql } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { hostedLeagues, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { players } from "../../../shared/models/players";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { etDate, shiftIsoDay } from "@shared/hosted/etTime";
import { clubLabel } from "@shared/baseball/playerLevels";
import type { HostedDb } from "../core/db";
import { seasonWithValueLines } from "../frankValues";
import { gameFor, dynastyPoolSeason } from "./dynastyShell";
import { valueLineCat, valueLinePoints } from "./dynastyUniverse";
import { unstatedOnAll } from "./rangeLines";
import { partnerOf, twoWayRule } from "../twoWay";
import { valuesFor } from "../playerValues";
import { playerDailyTotals } from "./roundTotals";
import { gameFloorTotals } from "../scoring/ledger";
import { floorRead } from "@shared/hosted/scoringExtras";
import { leagueNews } from "../newsFeed";
import { rosterStatusFor } from "../rosterStatus";
import { reserveCapacity } from "@shared/hosted/reserveSpots";
import { loadContracts } from "../contracts";
import { activeRosterCount, ceilingFor } from "./dynastyMoves";
import { isPointsFormat, knownCategoryValue, scoringContext, sumStatLines, type ScoringContext, type StatLine } from "@shared/hosted/scoringFormats";
import { hitterLedgerLine, pitcherLedgerLine, unstatedKeys, type LineRole } from "@shared/hosted/ledgerLines";
import { resolveCopies, holdState } from "@shared/hosted/playerPool";
import { keptSeasonsFor } from "../keeperLedger";
import { bestBallLeagueOn, BEST_BALL_MOVES_CLOSED } from "@shared/hosted/bestBallLeague";
import type { LineupViewer } from "@shared/hosted/lineupVisibility";
import { seatMask } from "../lineupVisibility";
import { ofSport } from "../leagueScope";
import { notDemo } from "../demoLeagues";
import { notTestLeagueSql } from "../testLeague";

export interface CardLine { cats: Record<string, number | null>; points: number }

/**
 * One card window from a player's value lines (pure, tested). Each category reads
 * the line for its side of the ball (a pitcher line never answers a hitter key);
 * points score the lines the way the season engine scores the ledger, a two-way
 * player's hitter and pitcher lines summed.
 */
export function cardLineFrom(
  hit: { stats: Record<string, any> } | null, pitch: { stats: Record<string, any> } | null,
  cats: string[], weights: Record<string, number>, ctx?: ScoringContext | null,
): CardLine | null {
  if (!hit && !pitch) return null;
  const hs: Record<string, any> = hit?.stats ?? {}, ps: Record<string, any> = pitch?.stats ?? {};
  let box: StatLine | null = null;
  const ledger = () => (box ??= sumStatLines([...(hit ? [hitterLedgerLine(hs)] : []), ...(pitch ? [pitcherLedgerLine(ps)] : [])]));
  // What neither of his lines states (a two-way player's batting line states what his pitching line does not).
  const unknown = unstatedOnAll([...(hit ? [unstatedKeys(hs, "H")] : []), ...(pitch ? [unstatedKeys(ps, "P")] : [])]);
  const out: Record<string, number | null> = {};
  for (const c of [...cats, ...Object.keys(weights).filter((k) => !cats.includes(k))]) {
    // Custom categories (settings.scoring.customCats) evaluate the league's formula over his lines together in ledger
    // keys, the same way the profile's range rows and the per-game cells do.
    if (ctx?.custom.has(c)) { out[c] = knownCategoryValue(c, ledger(), unknown, ctx); continue; }
    // Any other category reads the line for its side of the ball (a pitcher line never answers a hitter key): a key
    // the line names as it is, a derived one (K%, NSVH, BB/9, BAA; Dec 9 2026: those read "-") from the scoring owner.
    const h = hit ? valueLineCat(hs, c, "H", ctx) : null;
    out[c] = h ?? (pitch ? valueLineCat(ps, c, "P", ctx) : null);
  }
  const games = [hit ? hs : null, pitch ? ps : null].filter((x): x is Record<string, any> => !!x).map((x) => Number(x.games ?? x.g ?? x.gp ?? x.G)).filter(Number.isFinite);
  if (games.length) out.G = Math.max(...games);
  // The card's band leads with H/AB or IP the way the roster rows do, whatever the league scores.
  const num = (v: unknown): number | null => { const x = Number(v); return v == null || !Number.isFinite(x) ? null : x; };
  if (hit) { out.H = num(hs.hits); out.AB = num(hs.ab); }
  if (pitch) out.IP = num(ps.ip);
  const lines: { stats: Record<string, any>; role: LineRole }[] = [];
  if (hit) lines.push({ stats: hs, role: "H" });
  if (pitch) lines.push({ stats: ps, role: "P" });
  return { cats: out, points: valueLinePoints(lines, weights, ctx) };
}

async function lineFor(db: HostedDb, league: any, cats: string[], weights: Record<string, number>, playerId: string, window: string, today: string): Promise<CardLine | null> {
  const { season, lines } = await seasonWithValueLines(league.seasonYear, "actuals", window).catch(() => ({ season: 0, lines: null as any }));
  if (!lines) return null;
  // Under the "one" two-way rule the roster id is the hitter record and his pitching line sits on the twin.
  const partner = partnerOf(playerId, twoWayRule(league.settings));
  const hit = (lines.hitters ?? []).find((x: any) => x.playerId === playerId) ?? null;
  const pitch = (lines.pitchers ?? []).find((x: any) => x.playerId === playerId || (partner != null && x.playerId === partner)) ?? null;
  const card = cardLineFrom(hit, pitch, cats, weights, scoringContext(league.settings));
  // The league's per-game floor: his MLB line cannot see a single game, so what the floor added comes from the ledger.
  const read = floorRead(league.settings);
  if (card && read) {
    const from = window === "season" ? `${season}-01-01` : shiftIsoDay(today, 1 - Number(window));
    const lifted = await gameFloorTotals(db, from, today, read, { playerIds: [playerId, ...(partner != null ? [partner] : [])] });
    const lift = Array.from(lifted.values()).reduce((a, b) => a + b, 0);
    if (lift) card.points = Math.round((card.points + lift) * 10) / 10;
  }
  return card;
}

/** Hide Rosters Until the Deadline: the card says who owns a player; the seat waits for its lock. */
async function shownOwners<T extends { franchiseId: string; slot: string | null }>(db: HostedDb, league: any, viewer: LineupViewer, playerId: string, owners: T[], owner: T | null, nowMs: number): Promise<{ owner: T | null; owners: T[] }> {
  const seatOf = await seatMask(db, league, viewer, owners.map((o) => ({ franchiseId: o.franchiseId, playerId })), { nowMs });
  const shown = (o: T): T => ({ ...o, slot: seatOf(o.franchiseId, playerId, o.slot) });
  return { owner: owner ? shown(owner) : null, owners: owners.map(shown) };
}

export async function playerCard(db: HostedDb, league: any, playerId: string, viewerFranchiseId: string | null, nowMs = clockNow(), viewer: LineupViewer = { franchiseIds: viewerFranchiseId ? [viewerFranchiseId] : [], isCommissioner: false }) {
  // Only columns every database has: the injury detail columns belong to the football sync and are not in the baseline.
  // level and affiliation (0137) say where a player no MLB club holds plays; both are in the test database's slim players table (testDb.ts).
  const [p] = await (db as any).select({ id: players.id, name: players.name, team: players.team, positions: players.positions, level: players.level, affiliation: players.affiliation })
    .from(players).where(eq(players.id, playerId));
  if (!p) return null;
  const overrideOn = playerOverrideFor(league.settings, p.id);
  const game = gameFor(league);
  const cats: string[] = (game.categories ?? []).map((c: string) => String(c).toUpperCase());
  const weights: Record<string, number> = game.weights ?? {};
  const pointsLeague = isPointsFormat(league.settings?.scoring?.format);
  const today = etDate(nowMs);

  // Copies of each player: every team that rosters him. `owner` is the viewer's own copy when
  // the viewer has him, else the first team to roster him, so one-copy callers read exactly what they did.
  const held: any[] = await (db as any).select({ franchiseId: hostedRosters.franchiseId, slot: hostedRosters.slot, name: hostedFranchises.name })
    .from(hostedRosters).leftJoin(hostedFranchises, eq(hostedFranchises.id, hostedRosters.franchiseId))
    .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, playerId)))
    .orderBy(hostedRosters.acquiredAt);
  const owners = held.map((o) => ({ franchiseId: String(o.franchiseId), franchiseName: o.name ?? "A team", slot: o.slot ?? "bench" }));
  const owner = owners.find((o) => o.franchiseId === viewerFranchiseId) ?? owners[0] ?? null;
  const copies = resolveCopies(league.settings);
  // WAIV-5: a best ball league is draft and hold, so the card offers no Add, Drop or Park.
  const draftAndHold = bestBallLeagueOn(league.settings);
  const canAdd = !draftAndHold && holdState(owners.map((o) => o.franchiseId), viewerFranchiseId, copies) === "open";

  const [season, last7, last14, statsSeason, values, il, daily, news, rostered, active] = await Promise.all([
    lineFor(db, league, cats, weights, playerId, "season", today),
    lineFor(db, league, cats, weights, playerId, "7", today),
    lineFor(db, league, cats, weights, playerId, "14", today),
    dynastyPoolSeason(league).catch(() => league.seasonYear),
    valuesFor(league, [playerId]).catch(() => ({} as Record<string, any>)),
    rosterStatusFor(db, league, [{ playerId, slot: owner?.slot ?? "bench" }], { write: false }).catch(() => new Map()),
    playerDailyTotals(db, [playerId], shiftIsoDay(today, -21), today).catch(() => new Map()),
    leagueNews(db, league, { days: 30, nowMs }).catch(() => [] as any[]),
    (db as any).select({ n: sql<string>`count(distinct ${hostedRosters.leagueId})` }).from(hostedRosters).innerJoin(hostedLeagues, eq(hostedLeagues.id, hostedRosters.leagueId)).where(and(eq(hostedRosters.playerId, playerId), eq(hostedLeagues.state, "in_season"), ofSport("baseball"), notDemo(), notTestLeagueSql(hostedLeagues.settings))).then((r: any[]) => Number(r[0]?.n ?? 0)).catch(() => 0),
    (db as any).select({ n: sql<string>`count(*)` }).from(hostedLeagues).where(and(eq(hostedLeagues.state, "in_season"), ofSport("baseball"), notDemo(), notTestLeagueSql(hostedLeagues.settings))).then((r: any[]) => Number(r[0]?.n ?? 0)).catch(() => 0),
  ]);
  const dayMap: Map<string, { line: Record<string, number> }> = (daily as Map<string, Map<string, { line: Record<string, number> }>>).get(playerId) ?? new Map();
  const log = Array.from(dayMap.entries()).map(([date, d]) => ({ date, line: d.line })).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);
  const s: any = il.get(playerId);
  // His salary this season and seasons kept (keeper engine, Oct 8 2026: "Salary $52 · Kept 1 Season").
  let contract: { salary: number; kept: number } | null = null;
  if (owner && hostedCapConfig(league.settings)) {
    const terms = (await loadContracts(db, league.id, owner.franchiseId).catch(() => [])).find((c: any) => c.playerId === playerId);
    if (terms) contract = { salary: Number(terms.salary), kept: (await keptSeasonsFor(db, league, [playerId]).catch(() => ({} as Record<string, number>)))[playerId] ?? 0 };
  }
  // postDropDays: the drop sheet says whether a dropped player goes on waivers (dropOutcome, Oct 10 2026).
  let myRoster: { count: number; max: number; postDropDays: number | null } | null = null;
  if (viewerFranchiseId) {
    const [count, max] = await Promise.all([activeRosterCount(db, league.id, viewerFranchiseId).catch(() => 0), ceilingFor(db, league, viewerFranchiseId, nowMs).catch(() => 0)]);
    myRoster = { count, max, postDropDays: dropNoteDays(resolveWaiverSettings(league.settings, league.kind)) };
  }
  return {
    player: { id: p.id, name: p.name, team: p.team, club: clubLabel(p), positions: positionOverrideOf(league.settings, p.id) ?? p.positions ?? [], injuryStatus: s?.ilDesc ?? null },
    // Who the commissioner changed says so on his card, with the positions he earned beside the ones he plays here.
    override: overrideOn ? { note: playerOverrideNote(overrideOn), earned: p.positions ?? [] } : null,
    cats, pointsLeague, statsSeason,
    // Custom categories (#2230): the client evaluates per-game cells with the league's formulas.
    scoring: cardScoring(league.settings),
    season, last7, last14, log,
    news: playerNews(news, playerId),
    il: s ? { onIl: !!s.onIl, ilDesc: s.ilDesc ?? null, ilOk: !!s.ilOk, il60Ok: !!s.il60Ok && reserveCapacity(league.settings, "IL60") > 0, minorsOk: !!s.minorsOk, injuryTag: s.injuryTag ?? null } : null,
    ...(await shownOwners(db, league, viewer, playerId, owners, owner, nowMs)),
    copies,
    canAdd,
    movesClosed: draftAndHold ? BEST_BALL_MOVES_CLOSED : null,
    rosteredPct: active > 0 ? Math.min(100, Math.round((100 * rostered) / active)) : null,
    values: values[playerId] ?? null,
    contract,
    myRoster,
  };
}

/** The league's scoring as the card sends it: custom categories (#2230) so the client evaluates per-game cells with the
 *  league's formulas, and the categories where lower is better. */
export function cardScoring(settings: any): { customCats: unknown[]; lowerIsBetter: string[] | undefined } {
  return { customCats: Array.isArray(settings?.scoring?.customCats) ? settings.scoring.customCats : [], lowerIsBetter: Array.isArray(settings?.scoring?.lowerIsBetter) ? settings.scoring.lowerIsBetter : undefined };
}

/** His items from a news read (a league's or a roster's), the newest ten. */
export function playerNews(news: unknown, playerId: string): any[] {
  return ((Array.isArray(news) ? news : (news as any)?.items ?? []) as any[]).filter((n) => n.playerId === playerId).slice(0, 10);
}
