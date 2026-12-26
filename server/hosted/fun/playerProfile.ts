/**
 * The player profile: everything a manager
 * wants when he taps a name inside a league, on top of the player card. Stats by range with the
 * league's value and rank on each span and a rest-of-season projection, the player's MLB game
 * log for the last 30 days, his value over the season (the nightly snapshots) and rolling 7, 15
 * and 30 game values priced against the season pool, the week ahead with each probable, his
 * hitting splits, tonight's batting slot, and every league move that named him with the value
 * he carried that day.
 */
import { decimalAge } from "@shared/baseball/playerAge";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { asOfStatsThrough, clockNow } from "../../lib/clock";
import { createBoundedCache } from "../../cache";
import { players } from "../../../shared/models/players";
import { hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedRosterHistory } from "../../../shared/models/hostedRosters";
import { hostedPlayerValues } from "../../../shared/models/hostedPlayerValues";
import { hostedTransactions } from "../../../shared/models/hostedTransactions";
import { visibleTransactions, isUnacceptedOffer, ledgerNamesPlayer } from "../transactions";
import type { OthersClaims } from "@shared/hosted/waivers";
import { mlbLineups } from "../../../shared/models/projectionsV3";
import { scoringContext, type ScoringContext, type StatLine } from "@shared/hosted/scoringFormats";
import { etDate, shiftIsoDay } from "@shared/hosted/etTime";
import type { HostedDb } from "../core/db";
import { tableExists } from "../schemaProbe";
import { valuate, H2H_RATE_NOISE_WEIGHT, type StatLine as ValLine, calendarShare, paceToFullSeason, scaleCounts } from "../frankPricing";
import { getValueLines, getRangeValueLines, seasonWithValueLines, getLeagueProjectionSet } from "../frankValues";
import { configFor, priceLines, leaguePlayerValues, leagueProjectedValues, rosterDepth, type FrankLeaguePricing, type PlayerValue } from "../playerValues";
import { leagueFrankPricing } from "../leagueFrank";
import { playerCardFrankSeason } from "../cardValue";
import { getMlbSeasonSpan } from "../../lib/mlbOpeningDay";
import { playerCard } from "./playerCard";
import { rangeLinesFor } from "./rangeLines";
import { catStats, hitterLedgerLine, pitcherLedgerLine, unstatedKeys } from "@shared/hosted/ledgerLines";
import { isRateCategory } from "@shared/hosted/rules";
import { playerDailyTotals } from "./roundTotals";
import { gamesBetween, gamesOn } from "./daySchedule";
import { teamIdFor, abbrevFor } from "./mlbTeams";
import { getGameLog, type GameLogRow } from "../../lib/playerGameLog";
import { gameFactsFor, type GameFacts } from "../../lib/mlbSeasonGames";
import { getHitterSplits } from "../../lib/hitterSplits";
import { VAL_KEY } from "./dynastyShell";
import { draftCardFacts, pickLabel, type DraftCardFacts } from "./draftCardFacts";
import type { LineupViewer } from "@shared/hosted/lineupVisibility";
import { cachedHandedness, type HandednessMap } from "../../jobs/ingestHandedness";
import { playerBio } from "../../baseball/playerBio";

const PITCHER_POS = new Set(["SP", "RP", "P"]);
export const isPitcherOnly = (positions: string[]) => positions.length > 0 && positions.every((p) => PITCHER_POS.has(String(p).toUpperCase()));

// ── Range pricing: one priced pool per league and span, an hour at a time ──────────────────────
const RANGE_TTL = 60 * 60 * 1000;
// Each entry is a whole priced pool, so the bound is small.
const rangeCache = createBoundedCache<{ at: number; map: Map<string, PlayerValue> }>({ name: "hosted-profile-range-pools", maxEntries: 200 });
async function pricedPool(league: any, span: string, from: string, to: string): Promise<Map<string, PlayerValue>> {
  const key = `${league.id}|${span}|${from}|${to}|${JSON.stringify(league.settings?.scoring ?? null)}`;
  const hit = rangeCache.get(key);
  if (hit && Date.now() - hit.at < RANGE_TTL) return hit.map;
  const season = Number(league.seasonYear);
  const lines = span === "season" ? (await seasonWithValueLines(season, "display")).lines
    : span === "ros" ? await getValueLines(season, "ros")
    : await getRangeValueLines(season, from, to, { gate: { pa: 0, ip: 0 } });
  const fmt = String(league.settings?.scoring?.format ?? league.settings?.game?.format ?? "");
  const map = priceLines(lines, configFor(league), { h2h: fmt.startsWith("h2h") });
  rangeCache.set(key, { at: Date.now(), map }, RANGE_TTL);
  return map;
}

export interface RangeRow { key: string; label: string; g: number | null; box: StatLine; stats: Record<string, number | null>; value: number | null; rank: number | null; projected?: boolean; perGame?: boolean; /** The season a full-season projection is for (the off-season's next-season row). */ season?: number }

/** The rate columns every range row carries beside the league's categories (the app's card names them). */
export const HIT_COLS = ["AVG", "OBP", "SLG", "OPS"];
export const PIT_COLS = ["ERA", "WHIP", "K9"];
export function rowStats(pitcher: boolean, box: StatLine, cats: string[], rates: Record<string, number>, sctx?: ScoringContext | null, unknown?: readonly string[]): Record<string, number | null> {
  const keys = Array.from(new Set([...(pitcher ? PIT_COLS : HIT_COLS), ...cats]));
  // Custom categories (#2230) evaluate their formula through the league's scoring context; a category reading a stat
  // his line does not state (a projection's blown saves or walks allowed) is blank, never a false zero (catStats).
  return catStats(keys, box, rates, sctx ?? null, unknown);
}

/**
 * One game's line (or several games' summed, gameLogSum) in the league's columns: the ledger box and the row's stats,
 * a stat the line does not state blank. The card's game log and the app's season game log both read it.
 */
export function gameLogLine(stats: Record<string, number>, pitcher: boolean, cats: string[], sctx?: ScoringContext | null) {
  const box = pitcher ? pitcherLedgerLine(stats) : hitterLedgerLine(stats);
  return { box, stats: rowStats(pitcher, box, cats, {}, sctx, unstatedKeys(stats, pitcher ? "P" : "H")) };
}

/** How long the card waits on a season's starters it has not read yet before answering without them. */
const STARTERS_WAIT_MS = 1_500;

function perGameRow(season: RangeRow | null, pitcher: boolean, sctx?: ScoringContext | null): RangeRow | null {
  if (!season || !season.g) return null;
  const g = season.g;
  const box: StatLine = {};
  for (const [k, v] of Object.entries(season.box)) box[k] = Math.round((v / g) * 100) / 100;
  const stats: Record<string, number | null> = {};
  // A rate never divides by games: the rate columns and every rate category read blank here.
  for (const k of Object.keys(season.stats)) stats[k] = (pitcher ? PIT_COLS : HIT_COLS).includes(k) || isRateCategory(k, sctx) ? null : (season.stats[k] != null ? Math.round((season.stats[k]! / g) * 100) / 100 : null);
  return { key: "pergame", label: "Per Game", g: null, box, stats, value: null, rank: null, perGame: true };
}

// ── Rolling value: the player's own game log, each window paced to a season and priced in the pool ──
const TREND_TTL = 10 * 60 * 1000;
/** The rolling windows the trend draws, in games. */
export const TREND_WINDOWS = [7, 15, 30] as const;
/** One game of a season's trend: the value and rank of each window ending on it, and of the season to date (`vs`, `rs`). */
export type TrendRow = { date: string; v7: number | null; v15: number | null; v30: number | null; vs: number | null; r7: number | null; r15: number | null; r30: number | null; rs: number | null };
/** Playing time before a season-to-date point is drawn (the windows' own floor): a cameo cannot mint a star. */
const TO_DATE_FLOOR = { pa: 25, ip: 8 };
const trendCache = createBoundedCache<{ at: number; rows: TrendRow[]; tiers: any }>({ name: "hosted-profile-trends", maxEntries: 5_000 });
/** Games `start` to `end` of a game log summed, in the log's own keys. */
function sumGames(rows: GameLogRow[], start: number, end: number): Record<string, number> {
  const sum: Record<string, number> = {};
  for (let i = start; i <= end; i++) for (const [k, v] of Object.entries(rows[i].stats)) sum[k] = (sum[k] ?? 0) + v;
  return sum;
}
function windowLine(rows: GameLogRow[], end: number, size: number, pitcher: boolean): Record<string, number> {
  const sum = sumGames(rows, Math.max(0, end - size + 1), end);
  if (pitcher) {
    const ip = sum.ip ?? 0;
    sum.era = ip ? ((sum.er ?? 0) / ip) * 9 : 0; sum.whip = ip ? ((sum.bb ?? 0) + (sum.h ?? 0)) / ip : 0; sum.svhld = (sum.saves ?? 0) + (sum.holds ?? 0);
  } else {
    const ab = sum.ab ?? 0, pa = sum.pa ?? 0, hits = sum.hits ?? 0, bb = sum.bb ?? 0, hbp = sum.hbp ?? 0, tb = sum.tb ?? 0;
    sum.avg = ab ? hits / ab : 0; sum.obp = pa ? (hits + bb + hbp) / pa : 0; sum.slg = ab ? tb / ab : 0; sum.ops = sum.obp + sum.slg; sum.nsb = (sum.sb ?? 0) - (sum.cs ?? 0);
    sum.woba = pa ? (0.69 * bb + 0.72 * hbp + 0.89 * (hits - (sum.doubles ?? 0) - (sum.triples ?? 0) - (sum.hr ?? 0)) + 1.27 * (sum.doubles ?? 0) + 1.62 * (sum.triples ?? 0) + 2.1 * (sum.hr ?? 0)) / pa : 0;
  }
  return sum;
}
export type TierCuts = { kind: "H" | "P"; star: { rank: number; dollars: number }; starter: { rank: number; dollars: number }; bench: { rank: number; dollars: number }; poolSize: number };
/**
 * The value chart's tiers, cut where this league's roster slots fall: a star is one of the best three a team, a
 * starter fills a lineup spot, the bench runs to the league's real roster depth, not the pricing depth. `dollarsDesc` is one priced pool's dollars for his side, best first; each cut reads its dollars off it.
 * The rolling windows and the career view (playerCareer.ts) both draw on these.
 */
export function tierCuts(league: any, teams: number, dollarsDesc: readonly number[], pitcher: boolean): TierCuts {
  const slots: Record<string, number> = league.settings?.roster?.slots ?? league.settings?.game?.rosterSlots ?? {};
  const count = (keys: string[]) => keys.reduce((n, k) => n + Number(slots[k] ?? 0), 0);
  const start = pitcher ? (count(["SP", "RP", "P"]) || 6) : (count(["C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "LF", "CF", "RF", "OF", "UTIL", "DH"]) || 9);
  const depth = rosterDepth(league);
  const roster = pitcher ? depth.pitchers : depth.hitters;
  const at = (rank: number) => dollarsDesc[Math.min(dollarsDesc.length, Math.max(1, rank)) - 1] ?? 0;
  return { kind: pitcher ? "P" : "H", star: { rank: teams * 3, dollars: at(teams * 3) }, starter: { rank: teams * start, dollars: at(teams * start) }, bench: { rank: teams * roster, dollars: at(teams * roster) }, poolSize: dollarsDesc.length };
}
/**
 * One season of a player's value in a league's money, game by game: the last 7, 15 and 30 games each read as a full
 * season, and the season to date. `season` is the league's own or any season he played; every line is priced against
 * that season's own pool under this league's settings, so a 2024 window sits among the 2024 players.
 *
 * Season to date: his line through each game on its calendar pace (scaleCounts by 1 / calendarShare of the season's
 * `span`), priced against the season's finished pool. So the line reads "on pace for" all year and ends on the
 * season as he played it, the dollars Player Values and the Career view give that year. Without a span it is left out.
 */
export async function seasonTrend(
  league: any, playerId: string, season: number, log: GameLogRow[], pitcher: boolean, positions: string[], span: { start: string; end: string } | null,
): Promise<{ rows: TrendRow[]; tiers: TierCuts | null }> {
  const key = `${league.id}|${playerId}|${season}|${log.length}|${log[log.length - 1]?.date ?? ""}`;
  const hit = trendCache.get(key);
  if (hit && Date.now() - hit.at < TREND_TTL) return { rows: hit.rows, tiers: hit.tiers };
  if (log.length === 0) return { rows: [], tiers: null };
  // The league's own pricing basis (the same one behind Player Values), so the windows, the tiers and the
  // season value in the header all sit on one dollar scale. Another season reads that season's lines.
  const lines = season === Number(league.seasonYear) ? (await seasonWithValueLines(season)).lines : await getValueLines(season, "actuals");
  const type = pitcher ? "pitcher" : "hitter";
  const synthetic: ValLine[] = [];
  const toDate: ValLine[] = [];
  for (let i = 0; i < log.length; i++) {
    for (const size of TREND_WINDOWS) {
      if (i + 1 < Math.min(size, 5)) continue;
      synthetic.push({ playerId: `~${size}~${i}`, positions, stats: windowLine(log, i, size, pitcher) });
    }
    if (!span) continue;
    const sofar = windowLine(log, i, i + 1, pitcher);
    if (pitcher ? (sofar.ip ?? 0) < TO_DATE_FLOOR.ip : (sofar.pa ?? 0) < TO_DATE_FLOOR.pa) continue;
    toDate.push(scaleCounts({ playerId: `~s~${i}`, positions, stats: sofar }, type, 1 / calendarShare(log[i].date, span.start, span.end)));
  }
  // Each window reads as a full season of that stretch: counting stats scale to 650 PA or 180 / 65 IP. A short
  // window still needs a few games (25 PA, 8 IP) so one big night cannot mint a star; the full-season floors
  // (100 PA, 30 / 15 IP) would read a hot two weeks as a part-timer.
  const paced: ValLine[] = [...paceToFullSeason(synthetic, type, { floor: { hitter: TO_DATE_FLOOR.pa, starter: TO_DATE_FLOOR.ip, reliever: TO_DATE_FLOOR.ip } }), ...toDate];
  const pool = pitcher ? { hitters: lines.hitters, pitchers: [...lines.pitchers, ...paced] } : { hitters: [...lines.hitters, ...paced], pitchers: lines.pitchers };
  const fmt = String(league.settings?.scoring?.format ?? league.settings?.game?.format ?? "");
  // Two passes with the same options priceLines uses for earned value. The first prices the real pool alone,
  // so every player keeps the dollars Player Values gives him. The second adds the windows as outsiders (they
  // never join the pool's mean, spread or cut) only to read their z-score value; each window then lands on the
  // real pool's own value-to-dollar line (a dollar at the last rostered slot, linear above and below it).
  const cfg = configFor(league);
  const priceOpts = { priceOutsiders: true, allowNegative: true, dollarTenths: true, rateWeight: fmt.startsWith("h2h") ? H2H_RATE_NOISE_WEIGHT : 0.5 };
  const real = valuate(lines.hitters, lines.pitchers, cfg, priceOpts);
  const withWindows = valuate(pool.hitters, pool.pitchers, cfg, { ...priceOpts, poolEligible: (l: ValLine) => !String(l.playerId).startsWith("~") });
  const kind: "H" | "P" = pitcher ? "P" : "H";
  const side = (pitcher ? real.pitchers : real.hitters).slice().sort((a, b) => b.value - a.value);
  const rostered = Math.round(cfg.teams * (pitcher ? cfg.rosterPitchers : cfg.rosterHitters));
  const repValue = side[Math.min(side.length, rostered) - 1]?.value ?? 0;
  const top = side[0];
  const slope = top && top.value > repValue ? (top.dollars - 1) / (top.value - repValue) : 0;
  const toDollars = (v: number) => Math.round((1 + (v - repValue) * slope) * 10) / 10;
  const priced = new Map<string, { dollars: number; kind: "H" | "P" }>();
  for (const r of side) priced.set(r.playerId, { dollars: r.dollars, kind });
  for (const r of [...withWindows.hitters, ...withWindows.pitchers]) if (String(r.playerId).startsWith("~")) priced.set(r.playerId, { dollars: toDollars(r.value), kind });
  // Rank a window against the REAL pool of his kind (the windows are not competition): 1 + the players
  // worth more than it.
  const realDollars = side.map((r) => r.dollars).sort((a, b) => b - a);
  // A window below everyone reads as the last rank in the pool, not one past it.
  const rankOf = (v: number | null) => { if (v == null) return null; let lo = 0, hi = realDollars.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (realDollars[mid] > v) lo = mid + 1; else hi = mid; } return Math.min(realDollars.length, lo + 1); };
  const at = (tag: string, i: number) => priced.get(`~${tag}~${i}`)?.dollars ?? null;
  const rows: TrendRow[] = log.map((g, i) => {
    const v7 = at("7", i), v15 = at("15", i), v30 = at("30", i), vs = at("s", i);
    return { date: g.date, v7, v15, v30, vs, r7: rankOf(v7), r15: rankOf(v15), r30: rankOf(v30), rs: rankOf(vs) };
  });
  // The tiers, cut where this league's roster slots fall, priced from the SAME pool the windows sit in.
  const tiers = tierCuts(league, cfg.teams, realDollars, pitcher);
  trendCache.set(key, { at: Date.now(), rows, tiers }, TREND_TTL);
  return { rows, tiers };
}

/** One rolling window ending on his last game: its size and the games in it, its line, and its value and rank. */
export interface RollingWindow { size: (typeof TREND_WINDOWS)[number]; games: number; box: StatLine; stats: Record<string, number | null>; value: number | null; rank: number | null }

/**
 * His last 7, 15 and 30 games as lines (the app's card): each TREND_WINDOWS window ending on his last game, its line
 * summed off the game log the trend reads (in the card's columns, as a Recent Games row reads one game), with the value
 * and rank the trend gives that window on that game (`rows`, seasonTrend's, one per game of `log`). A window starts
 * where the trend's line does, once he has played min(size, 5) games; before that it is left out.
 */
export function rollingWindows(log: GameLogRow[], rows: readonly TrendRow[], pitcher: boolean, cats: string[], sctx: ScoringContext | null): RollingWindow[] {
  const end = log.length - 1;
  const last = rows.length === log.length ? rows[end] : undefined;
  return TREND_WINDOWS.flatMap((size) => {
    if (end + 1 < Math.min(size, 5)) return [];
    const start = Math.max(0, end - size + 1);
    const raw = sumGames(log, start, end);
    const box = pitcher ? pitcherLedgerLine(raw) : hitterLedgerLine(raw);
    const value = last?.[`v${size}`] ?? null;
    const rank = last?.[`r${size}`] ?? null;
    return [{ size, games: end - start + 1, box, stats: rowStats(pitcher, box, cats, {}, sctx, unstatedKeys(raw, pitcher ? "P" : "H")), value, rank }];
  });
}

/**
 * The other side's probable starter as the card's week ahead names him: his id, the hand he throws with (the stored
 * handedness map; null where it has none) and his ERA and WHIP this season off the season's value lines (the season
 * row's own figures; null before he has thrown an inning).
 */
function probableFacts(id: string, hands: HandednessMap, mlbam: string, seasonLines: { hitters: ValLine[]; pitchers: ValLine[] }, sctx: ScoringContext | null) {
  const r = rangeLinesFor([id], { hitters: [], pitchers: seasonLines.pitchers });
  const box = r.lines.get(id);
  const t = hands[mlbam]?.t;
  const stats = box && Number(box.OUTS) > 0 ? rowStats(true, box, [], r.rates.get(id) ?? {}, sctx, r.unknown.get(id)) : null;
  const fin = (v: number | null | undefined) => (v != null && Number.isFinite(v) ? v : null);
  return { probableId: id, probableHand: t === "L" || t === "R" ? t : null, probableEra: fin(stats?.ERA), probableWhip: fin(stats?.WHIP) };
}

const KIND_WORDS: Record<string, string> = { add: "Added", drop: "Dropped", add_drop: "Added", waiver: "Claimed off waivers", trade: "Traded", commissioner: "Moved by the commissioner" };

/**
 * The profile's league-generic half: what he did and does in MLB, priced in this league's settings. His player row's
 * facts, the ranges (7, 14 and 30 days and the season from his MLB line, per game, the rest-of-season projection; each
 * priced in the league's pool), his MLB game log for the last 30 days, the rolling value windows with the league's
 * tiers, the week ahead for his club, his hitting splits, tonight's batting slot and his rank at his position. It reads
 * only what any league shape carries for pricing (configFor, gameFor: id, settings, seasonYear, teamCount), so a hosted
 * league and a synced league's board league (shared/leagues/syncLeagueLookPlayers.ts syncBoardLeague) both pass.
 * `todayLine` is the league ledger's line for him today: a hosted league's (the Today row, with no games when there is
 * no line); null for a league that keeps no ledger, which has no Today row at all.
 * `frankPricing` is the league's Frank pricing (leagueFrankPricing for a hosted league, syncFrankPricing for a synced
 * one), asked for only once the season is over: the next-season row then takes its value and rank from the Value tab's
 * own read (cardValue.ts playerCardFrankSeason), so the Stats and Value tabs never say two figures for one season.
 * Without it, or where the pricing is unavailable or fails, the row keeps leagueProjectedValues' dollars.
 */
export async function profileLines(db: HostedDb, league: any, playerId: string, cats: string[], nowMs: number, todayLine: Promise<StatLine | null> | null, frankPricing?: (() => Promise<FrankLeaguePricing>) | null) {
  const [row] = await (db as any).select({ id: players.id, name: players.name, team: players.team, positions: players.positions, age: players.age, birthDate: players.birthDate, mlbamId: players.mlbamId, imageUrl: players.imageUrl, injuryStatus: players.injuryStatus, injuryBodyPart: players.injuryBodyPart }).from(players).where(eq(players.id, playerId));
  const positions: string[] = (row?.positions ?? []).map((p: string) => String(p).toUpperCase());
  const pitcher = isPitcherOnly(positions);
  const mlbam = row?.mlbamId != null ? Number(row.mlbamId) : null;
  // His height, weight, bats and throws, read beside everything below.
  const bioRead = playerBio(mlbam);
  const season = Number(league.seasonYear);
  const today = etDate(nowMs);
  const sctx = scoringContext(league.settings);
  const teamId = teamIdFor(row?.team ?? "");

  // Ranges: today from the league ledger; 7, 14, 30 and the season from the player's MLB line; the projection. A demo
  // league's clock (server/lib/clock.ts) ends the MLB lines at its last counted day, never a later 2026 day.
  const statsEnd = asOfStatsThrough() ?? today;
  const spans: { key: string; label: string; from: string }[] = [
    { key: "7", label: "Last 7", from: shiftIsoDay(statsEnd, -6) }, { key: "14", label: "Last 14", from: shiftIsoDay(statsEnd, -13) }, { key: "30", label: "Last 30", from: shiftIsoDay(statsEnd, -29) },
  ];
  const [ledgerToday, rangeLines, seasonLines, projSet, seasonValues] = await Promise.all([
    todayLine ?? Promise.resolve(null),
    Promise.all(spans.map((s) => getRangeValueLines(season, s.from, statsEnd, { gate: { pa: 0, ip: 0 } }).catch(() => ({ hitters: [], pitchers: [] })))),
    seasonWithValueLines(season, "display").then((r) => r.lines).catch(() => ({ hitters: [], pitchers: [] })),
    // Which projection the row reads (the league pages' one owner): the rest of the season in season, next season's
    // full line once the season is over and Frank's next-season set is written.
    getLeagueProjectionSet(),
    leaguePlayerValues(league).catch(() => new Map<string, PlayerValue>()),
  ]);
  const ranges: RangeRow[] = [];
  if (todayLine) {
    if (ledgerToday) ranges.push({ key: "today", label: "Today", g: 1, box: ledgerToday, stats: rowStats(pitcher, ledgerToday, cats, {}, sctx), value: null, rank: null });
    else ranges.push({ key: "today", label: "Today", g: 0, box: {}, stats: {}, value: null, rank: null });
  }
  /** His row off one set of lines, valued in `priced`; null when the set has no line for him. */
  const lineRow = (key: string, label: string, lines: { hitters: ValLine[]; pitchers: ValLine[] }, priced: ReadonlyMap<string, PlayerValue>, projected = false): RangeRow | null => {
    const r = rangeLinesFor([playerId], lines);
    const box = r.lines.get(playerId);
    if (!box) return null;
    const v = priced.get(playerId) ?? null;
    return { key, label, g: r.gp.get(playerId) ?? null, box, stats: rowStats(pitcher, box, cats, r.rates.get(playerId) ?? {}, sctx, r.unknown.get(playerId)), value: v?.dollars ?? null, rank: v?.rank ?? null, projected };
  };
  const rowFrom = async (key: string, label: string, lines: { hitters: ValLine[]; pitchers: ValLine[] }, from: string, projected = false): Promise<RangeRow | null> =>
    lineRow(key, label, lines, await pricedPool(league, key, from, statsEnd).catch(() => new Map<string, PlayerValue>()), projected);
  for (let i = 0; i < spans.length; i++) { const rr = await rowFrom(spans[i].key, spans[i].label, rangeLines[i], spans[i].from); if (rr) ranges.push(rr); }
  const seasonRow = await rowFrom("season", "Season", seasonLines, `${season}-03-01`);
  if (seasonRow) { const sv = seasonValues.get(playerId); if (sv) { seasonRow.value = sv.dollars; seasonRow.rank = sv.rank; } ranges.push(seasonRow); }
  const pg = perGameRow(seasonRow, pitcher, sctx);
  if (pg) ranges.push(pg);
  // The projection row. In season: the rest of the season, priced in the league's pool for that span. Once the season
  // is over the rest-of-season set carries no playing time (a row of zeros, Nov 24 2026), so the row is next season's
  // full line, labelled by its season. Its value and rank are Frank's season on the Value tab (frankSeasonOf, Dec 12
  // 2026: the row said $46.5 where the Value tab and Overview said $43.2); without that read, Frank's next-season
  // dollars in this league (leagueProjectedValues).
  const projRow = projSet.kind === "preseason"
    ? await (async () => {
      const [lines, next, frank] = await Promise.all([
        getValueLines(projSet.season, "preseason").catch(() => ({ hitters: [], pitchers: [] })),
        leagueProjectedValues(league).catch(() => null),
        frankSeasonOf(db, playerId, projSet.season, frankPricing),
      ]);
      const row = lineRow("next", `${projSet.season} Proj`, lines, next?.season === projSet.season ? next.map : new Map<string, PlayerValue>(), true);
      if (!row) return null;
      return frank === undefined ? { ...row, season: projSet.season } : { ...row, value: frank?.dollars ?? null, rank: frank?.rank ?? null, season: projSet.season };
    })()
    : await rowFrom("ros", "ROS Proj", await getValueLines(season, "ros").catch(() => ({ hitters: [], pitchers: [] })), today, true);
  if (projRow) ranges.push(projRow);

  // Game log (MLB), trend, schedule, splits, lineup.
  const [log, week, todays, splits, posRank] = await Promise.all([
    // The log ends today: a sample league's frozen day ends it as it ends the schedule (a real league has no game after today).
    mlbam != null ? getGameLog(season, mlbam, pitcher ? "pitching" : "hitting").then((rows) => rows.filter((g) => g.date <= statsEnd)).catch(() => [] as GameLogRow[]) : Promise.resolve([] as GameLogRow[]),
    gamesBetween(db, today, shiftIsoDay(today, 6)).catch(() => []),
    gamesOn(db, today).catch(() => []),
    !pitcher ? getHitterSplits([playerId]).then((m) => m[playerId] ?? null).catch(() => null) : Promise.resolve(null),
    positionRank(seasonLines, seasonValues, playerId, positions).catch(() => null),
  ]);
  const since30 = shiftIsoDay(today, -29);
  const recent = log.filter((g) => g.date >= since30).reverse();
  // Each game's opposing starter, from the season's box scores (mlbSeasonGames.ts). Never holds the card up: a season
  // not read yet in this process answers without starters, and the read carries on for the next card.
  const facts = recent.length ? await gameFactsFor(db, season, recent, { waitMs: STARTERS_WAIT_MS }).catch(() => new Map<number, GameFacts>()) : new Map<number, GameFacts>();
  const gameLog = recent.map((g) => ({
    date: g.date, gamePk: g.gamePk, opp: g.opp, home: g.home, won: g.won, ...gameLogLine(g.stats, pitcher, cats, sctx),
    oppStarter: (g.gamePk != null ? facts.get(g.gamePk)?.oppStarter : null) ?? null,
  }));
  const span = log.length ? await getMlbSeasonSpan(season).catch(() => null) : null;
  const { rows: rolling, tiers } = await seasonTrend(league, playerId, season, log, pitcher, positions, span).catch(() => ({ rows: [] as TrendRow[], tiers: null as TierCuts | null }));
  const windows = rollingWindows(log, rolling, pitcher, cats, sctx);

  // The week ahead for his club, with the probable starter's name.
  const mine = teamId != null ? (week as any[]).filter((g) => g.homeTeamId === teamId || g.awayTeamId === teamId) : [];
  const probIds = Array.from(new Set(mine.flatMap((g) => [g.homeProbableMlbam, g.awayProbableMlbam]).filter((v) => v != null).map(String)));
  const probNames = new Map<string, string>();
  const probIdOf = new Map<string, string>();
  const [probRows, hands] = probIds.length
    ? await Promise.all([(db as any).select({ id: players.id, mlbamId: players.mlbamId, name: players.name }).from(players).where(inArray(players.mlbamId, probIds)).catch(() => []), cachedHandedness().catch(() => ({} as HandednessMap))])
    : [[], {} as HandednessMap];
  for (const r of probRows as any[]) if (r.mlbamId) { probNames.set(String(r.mlbamId), r.name); probIdOf.set(String(r.mlbamId), String(r.id)); }
  const schedule = mine.sort((a, b) => (a.startUtc ? new Date(a.startUtc).getTime() : 0) - (b.startUtc ? new Date(b.startUtc).getTime() : 0)).map((g) => {
    const home = g.homeTeamId === teamId;
    const oppProb = home ? g.awayProbableMlbam : g.homeProbableMlbam;
    const probId = oppProb != null ? probIdOf.get(String(oppProb)) ?? null : null;
    return {
      date: g.gameDate, home, opp: home ? (g.awayAbbrev ?? abbrevFor(g.awayTeamId)) : (g.homeAbbrev ?? abbrevFor(g.homeTeamId)), start: g.startUtc, status: g.status, probable: oppProb != null ? probNames.get(String(oppProb)) ?? null : null, round: g.seriesRound ?? null,
      ...(probId ? probableFacts(probId, hands, String(oppProb), seasonLines, sctx) : { probableId: null, probableHand: null, probableEra: null, probableWhip: null }),
    };
  });
  // Tonight's batting slot from the posted lineup.
  let batting: number | null = null;
  if (mlbam != null && teamId != null) {
    const tg = (todays as any[]).filter((g) => g.homeTeamId === teamId || g.awayTeamId === teamId);
    if (tg.length) {
      const l = await (db as any).select({ slot: mlbLineups.slot, gamePk: mlbLineups.gamePk }).from(mlbLineups).where(and(inArray(mlbLineups.gamePk, tg.map((g) => g.gamePk)), eq(mlbLineups.mlbamId, mlbam))).catch(() => []);
      if (l[0]) batting = Number(l[0].slot);
    }
  }
  return {
    /** Whether he has a players row (a synced league asks; a hosted card already found him). */
    found: !!row,
    /** His players row's facts, which the card's player block takes over the league's own (profilePlayer). */
    facts: { age: decimalAge(row?.birthDate, row?.age, nowMs), bio: await bioRead, mlbamId: mlbam, injuryStatus: (row?.injuryStatus ?? null) as string | null, injuryBodyPart: (row?.injuryBodyPart ?? null) as string | null, pitcher, positions },
    /** His season Player Values in this league's pool (the card's `values`). */
    seasonValue: seasonValues.get(playerId) ?? null,
    batting, posRank, ranges, gameLog, rolling, windows, tiers, schedule,
    /** The season the rolling rows are of: the league's own. */
    trendYear: season,
    splits: splits ? { vl: splits.vl, vr: splits.vr, h: splits.h, a: splits.a } : null,
  };
}

export type ProfileLines = Awaited<ReturnType<typeof profileLines>>;

/**
 * His Frank season as the card's Value tab reads it, in the league's pricing (playerCardFrankSeason): its dollars and
 * rank, or null where Frank has no such season for him. Undefined where there is nothing to read it in (no pricing, an
 * unavailable one, or a failed read), and the row keeps its own value.
 */
async function frankSeasonOf(db: HostedDb, playerId: string, season: number, frankPricing: (() => Promise<FrankLeaguePricing>) | null | undefined): Promise<{ dollars: number | null; rank: number | null } | null | undefined> {
  if (!frankPricing) return undefined;
  try {
    const pricing = await frankPricing();
    if (pricing.kind === "unavailable") return undefined;
    return await playerCardFrankSeason(db, playerId, season, pricing);
  } catch (err) {
    console.warn("[playerProfile] the projected season unavailable:", (err as Error)?.message ?? err);
    return undefined;
  }
}

/** The profile's player block: the league's own (id, name, club, the league's positions) with his players row over it. */
export function profilePlayer<P extends { injuryStatus?: string | null }>(base: P, facts: ProfileLines["facts"]) {
  return { ...base, age: facts.age, bio: facts.bio, mlbamId: facts.mlbamId, headshot: null as string | null /* No player photos until they are licensed */, injuryStatus: facts.injuryStatus ?? base.injuryStatus ?? null, injuryBodyPart: facts.injuryBodyPart, pitcher: facts.pitcher, positions: facts.positions };
}

export async function playerProfile(db: HostedDb, league: any, playerId: string, viewerFranchiseId: string | null, nowMs = clockNow(), othersClaims: OthersClaims = "hidden", viewer?: LineupViewer) {
  const card = await playerCard(db, league, playerId, viewerFranchiseId, nowMs, viewer);
  if (!card) return null;
  const today = etDate(nowMs);
  const cats: string[] = card.cats ?? [];

  // The MLB half (profileLines, with the league ledger's line for today) beside this league's own records: the nightly
  // value snapshots, the roster stints and ledger rows that named him, the teams' names and the draft.
  const [lines, snapshots, history, txs, franchises, draft] = await Promise.all([
    profileLines(db, league, playerId, cats, nowMs, playerDailyTotals(db, [playerId], today, today).then((m: any) => m.get(playerId)?.get(today)?.line ?? null).catch(() => null), () => leagueFrankPricing(league)),
    (async () => ((await tableExists(db, "hosted_player_values"))
      ? (db as any).select({ asOf: hostedPlayerValues.asOf, dollars: hostedPlayerValues.dollars, rank: hostedPlayerValues.rank }).from(hostedPlayerValues)
        .where(and(eq(hostedPlayerValues.leagueId, league.id), eq(hostedPlayerValues.playerId, playerId))).orderBy(asc(hostedPlayerValues.asOf)).catch(() => [])
      : []))(),
    (async () => ((await tableExists(db, "hosted_roster_history"))
      ? (db as any).select().from(hostedRosterHistory).where(and(eq(hostedRosterHistory.leagueId, league.id), eq(hostedRosterHistory.playerId, playerId))).orderBy(asc(hostedRosterHistory.acquiredOn)).catch(() => [])
      : []))(),
    (async () => ((await tableExists(db, "hosted_transactions"))
      ? (db as any).select().from(hostedTransactions).where(and(eq(hostedTransactions.leagueId, league.id), ledgerNamesPlayer(playerId))).orderBy(desc(hostedTransactions.createdAt)).limit(40).catch(() => [])
      : []))(),
    (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)).catch(() => []),
    // Draft room: the league's latest draft, who drafted him and his tags and next game.
    draftCardFacts(db, league, playerId, today).catch(() => null as DraftCardFacts | null),
  ]);
  const fname = new Map<string, string>((franchises as any[]).map((f) => [f.id, f.name]));
  const byDate = new Map<string, { asOf: string; dollars: number; rank: number }>((snapshots as any[]).map((s) => [String(s.asOf), { asOf: String(s.asOf), dollars: Number(s.dollars), rank: Number(s.rank) }]));
  const valueOn = (date: string): number | null => { let best: number | null = null; for (const [d, s] of byDate) if (d <= date) best = s.dollars; return best; };

  // League moves: roster stints (draft, add, claim, trade) and the ledger's rows that named him, newest first.
  const moves: { date: string; kind: string; text: string; value: number | null }[] = [];
  for (const h of history as any[]) {
    const team = fname.get(h.franchiseId) ?? "a team";
    const via = String(h.via ?? "draft");
    const word = via === "draft" ? "Drafted by" : via === "waiver" ? "Claimed off waivers by" : via === "trade" ? "Traded to" : via === "free_agent" ? "Added by" : `${via} to`;
    moves.push({ date: String(h.acquiredOn), kind: via, text: `${word} ${team}`, value: valueOn(String(h.acquiredOn)) });
    if (h.releasedOn) moves.push({ date: String(h.releasedOn), kind: "release", text: `Left ${team}`, value: valueOn(String(h.releasedOn)) });
  }
  // Only moves the whole league may see: no offer both teams never accepted, and no other team's
  // pending claim unless the league's Pending Claims Visible To opens it to this viewer (the bid stays blanked for a manager).
  for (const t of visibleTransactions(txs as any[], viewerFranchiseId ? [viewerFranchiseId] : [], { othersClaims }).filter((r) => !isUnacceptedOffer(r))) {
    const p: any = t.payload ?? {};
    const when = t.executedAt ?? t.createdAt;
    const date = when instanceof Date ? etDate(when.getTime()) : String(when ?? "").slice(0, 10);
    const team = fname.get(t.franchiseId ?? p.franchiseId) ?? "a team";
    const names: Record<string, string> = p.names ?? {};
    let text = "";
    if (t.kind === "trade") {
      const assets: any[] = p.assets ?? [];
      const mineAsset = assets.find((a) => a.playerId === playerId);
      const to = mineAsset ? fname.get(mineAsset.to) ?? "a team" : null; const from = mineAsset ? fname.get(mineAsset.from) ?? "a team" : null;
      const others = assets.filter((a) => a.kind === "player" && a.playerId !== playerId).map((a) => names[a.playerId] ?? "a player");
      text = t.status === "executed" ? `Traded from ${from} to ${to}${others.length ? `, with ${others.join(", ")} in the deal` : ""}` : `Trade offer ${t.status}: ${from} to ${to}${others.length ? ` for ${others.join(", ")}` : ""}`;
    } else if (t.kind === "waiver") {
      const drop = p.dropPlayerId ? names[p.dropPlayerId] : null;
      text = p.playerId === playerId ? `${t.status === "executed" ? "Claimed off waivers" : `Claim ${t.status}`} by ${team}${Number(p.bid) > 0 ? `, $${Number(p.bid)}` : ""}${drop ? `, dropping ${drop}` : ""}` : `Dropped by ${team} for ${names[p.playerId] ?? "a claim"}`;
    } else if (t.kind === "add" || t.kind === "add_drop") {
      text = p.add === playerId ? `Added by ${team}${p.drop ? `, dropping ${names[p.drop] ?? "a player"}` : ""}` : `Dropped by ${team} for ${names[p.add] ?? "a player"}`;
    } else if (t.kind === "drop") text = `Dropped by ${team}`;
    else text = `${KIND_WORDS[t.kind] ?? t.kind} by ${team}`;
    if (t.status !== "executed") text += t.kind === "trade" ? "" : ` (${t.status})`;
    // Roster history already tells the executed adds and drops; the ledger adds the detail rows for trades and claims.
    if (["add", "drop", "add_drop"].includes(t.kind) && t.status === "executed" && (history as any[]).length) continue;
    moves.push({ date, kind: t.kind, text, value: valueOn(date) });
  }
  // Before the rosters fill, the draft's own picks are the move record.
  if (draft && (history as any[]).length === 0) for (const pk of draft.picks) moves.push({ date: today, kind: "draft", text: `Drafted by ${pk.franchiseName}, pick ${pickLabel(pk.round, pk.slotInRound)} (No. ${pk.pickNo} overall)`, value: null });
  moves.sort((a, b) => b.date.localeCompare(a.date));

  const change14 = (() => { const arr = Array.from(byDate.values()); if (arr.length < 2) return null; const last = arr[arr.length - 1]; const ago = shiftIsoDay(last.asOf, -14); let base = arr[0]; for (const s of arr) if (s.asOf <= ago) base = s; return Math.round((last.dollars - base.dollars) * 10) / 10; })();

  return {
    ...card,
    ...draftOwnership(card, draft, viewerFranchiseId),
    draft,
    player: profilePlayer(card.player, lines.facts),
    batting: lines.batting, posRank: lines.posRank, change14,
    ranges: lines.ranges,
    gameLog: lines.gameLog,
    // `year`: the season the rolling rows are of (the league's); another season is its own read (playerCareer.ts playerSeasonTrend).
    trend: { year: lines.trendYear, season: Array.from(byDate.values()).map((s) => ({ date: s.asOf, dollars: s.dollars, rank: s.rank })), rolling: lines.rolling, windows: lines.windows, tiers: lines.tiers },
    schedule: lines.schedule,
    splits: lines.splits,
    moves,
  };
}

type Owner = { franchiseId: string; franchiseName: string; slot: string };
/**
 * Ownership as the card shows it (pure, tested). While a draft runs its picks are the owners (rosters fill when it
 * completes), and a draft that holds roster moves turns Add off. A player already on a roster keeps that owner.
 */
export function draftOwnership(card: { owners: Owner[]; owner: Owner | null; canAdd: boolean }, draft: DraftCardFacts | null, viewerFranchiseId: string | null): { owners: Owner[]; owner: Owner | null; canAdd: boolean } {
  const fromPicks = draft && card.owners.length === 0 && draft.picks.length ? draft.picks.map((pk) => ({ franchiseId: pk.franchiseId, franchiseName: pk.franchiseName, slot: "bench" })) : null;
  const owners = fromPicks ?? card.owners;
  const owner = fromPicks ? fromPicks.find((o) => o.franchiseId === viewerFranchiseId) ?? fromPicks[0] : card.owner;
  return { owners, owner, canAdd: draft?.inProgress ? false : card.canAdd };
}

/** Rank among the league's players who share his primary position, by season value. */
async function positionRank(lines: { hitters: ValLine[]; pitchers: ValLine[] }, values: Map<string, PlayerValue>, playerId: string, positions: string[]): Promise<{ pos: string; rank: number; of: number } | null> {
  const pos = positions[0];
  if (!pos) return null;
  const mine = values.get(playerId);
  if (!mine) return null;
  const same = [...lines.hitters, ...lines.pitchers].filter((l) => (l.positions ?? []).map((p) => String(p).toUpperCase()).includes(pos) && values.has(l.playerId) && values.get(l.playerId)!.kind === mine.kind);
  const ahead = same.filter((l) => (values.get(l.playerId)!.rank) < mine.rank).length;
  return { pos, rank: ahead + 1, of: same.length };
}

export const _test = { windowLine, VAL_KEY, perGameRow };
