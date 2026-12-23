import type { DraftState, PoolPlayer } from "./types";
import { positionsOf } from "./types";
import { isCategoryFormat, type MockScoring } from "./scoring";
import type { ImpactMetric, PickImpactRow, PlayerLines } from "./pickImpact";
import { derivedStat, pointsScore, pointsScoreRaw, type StatLine } from "../hosted/scoringFormats";
import { STAT_BY_KEY } from "../hosted/statCatalog";
import { goneBefore, likelyPlan, valueTiers, type GoneRow, type LikelyOption, type LikelyPlan } from "./pickPlan";
import { bestBallLineupPoints, type BestBallModel } from "./bestBall";
import { rosterOfTeam } from "./needs";

/**
 * The Live Draft room's board: one row per player with what the room sorts and plans on.
 * Pure: the room hands in the draft, Frank's lines (as ledger lines, formatImpact.ts ledgerBook), Pick Impact for the
 * players it has worked out, and the odds tables for your next picks (odds.ts survivalTable), and renders the rows.
 */

/** The stat columns of the board's Stats view, in statCatalog keys. Each side leads with its playing time (PA, IP),
 *  the part of a projection the Per 600 PA view takes out. */
export const LIVE_HITTER_STATS = ["PA", "R", "HR", "RBI", "SB", "BB", "AVG"] as const;
export const LIVE_PITCHER_STATS = ["IP", "K_P", "W", "SV", "QS", "ERA", "WHIP"] as const;

const PITCHER_POS = new Set(["SP", "RP", "P"]);

export interface LiveRoomRow {
  id: string;
  name: string;
  team: string | null;
  position: string;
  positions: string[];
  side: "H" | "P";
  /** The pool's board rank: market ADP on a redraft board, the board's own rank on a dynasty board. */
  adp: number | null;
  /** Frank's projected points under the league's points weights; null in a category league or without a line. */
  projPts: number | null;
  /** Frank's dollars for this league shape. */
  dollars: number | null;
  /** Pick Impact gain in the room's metric (points added, roto points or category wins) for your team as it stands;
   *  null once drafted or until worked out. It moves as your roster fills, and the plan reads it. */
  value: number | null;
  /** His value when the draft began (your team empty but for keepers): what his fixed rank, tier and position rank
   *  read, so they never renumber as players go. Null until worked out.
   */
  startValue: number | null;
  /** Fixed board rank over every player, drafted ones included: by start value, else by board rank (ADP). */
  rank: number;
  /** By start value at his position, every player included (pickPlan.ts valueTiers); fixed for the draft. */
  tier: number | null;
  positionRank: number | null;
  /** odds[i]: the chance he is there at your i-th next pick; null when that table is not worked out yet. */
  odds: (number | null)[];
  /** Frank's line in the Stats view's columns (his side's). */
  stats: Record<string, number | null>;
  /** The same three reads on his Per 600 PA line (LiveRoomInput.per600): what he does with a full season, apart from
   *  how much Frank expects him to play. Null until those lines are in, and for a player with none. */
  per600: Pick<LiveRoomRow, "projPts" | "dollars" | "stats"> | null;
  /** Who took him, once drafted. */
  taken: { overall: number; teamIndex: number } | null;
}

export interface LiveRoomInput {
  state: Pick<DraftState, "pool" | "picks" | "available">;
  /** Frank's lines as ledger lines (formatImpact.ts ledgerBook), by pool id. */
  ledger: ReadonlyMap<string, PlayerLines> | null;
  dollars: ReadonlyMap<string, number> | null;
  /** The room's scoring (null: standard 5x5 roto). */
  scoring: MockScoring | null;
  impact: ReadonlyMap<string, PickImpactRow> | null;
  /** Pick Impact at the start of the draft (draftStartState), for the fixed rank and tiers. */
  startImpact?: ReadonlyMap<string, PickImpactRow> | null;
  /** One survival table per next pick, in order (null while it is worked out). */
  odds: readonly (ReadonlyMap<string, number> | null)[];
  /** A best ball league's Lineup Pts (bestBall.ts bestBallValues) in place of Pick Impact, now and at the draft's start. */
  bestBall?: { values: ReadonlyMap<string, number> | null; startValues: ReadonlyMap<string, number> | null } | null;
  /**
   * Frank's lines at a full season of playing time and the dollars priced on them (the projections owner's Per 600 PA
   * view, server/projections/engine/pace.ts: every hitter at 600 plate appearances, every pitcher at a full season of
   * his role), as ledger lines by pool id. The board's Playing Time switch reads them. The room's value, rank, tiers, odds and plan stay on projected playing time.
   */
  per600?: { ledger: ReadonlyMap<string, PlayerLines>; dollars: ReadonlyMap<string, number> | null } | null;
}

const asLine = (l: PlayerLines["hitter"]) => l as StatLine;
const isPitcher = (p: Pick<PoolPlayer, "position" | "positions">) => positionsOf(p).every((x) => PITCHER_POS.has(x));

/** Frank's projected points for one player under points weights: both sides for a two-way player kept as one. */
export function projectedPoints(lines: PlayerLines | undefined, weights: Record<string, number>): number | null {
  if (!lines || (!lines.hitter && !lines.pitcher)) return null;
  let pts = 0;
  if (lines.hitter) pts += pointsScore(asLine(lines.hitter), weights);
  if (lines.pitcher) pts += pointsScore(asLine(lines.pitcher), weights);
  return Math.round(pts * 10) / 10;
}

function statsOf(lines: PlayerLines | undefined, side: "H" | "P"): Record<string, number | null> {
  const line = side === "H" ? lines?.hitter : lines?.pitcher;
  const keys = side === "H" ? LIVE_HITTER_STATS : LIVE_PITCHER_STATS;
  const out: Record<string, number | null> = {};
  for (const k of keys) out[k] = line ? derivedStat(k, asLine(line)) : null;
  return out;
}

/**
 * The board's 2026 Stats columns: each row's real
 * line from the last season (statsTable.ts seasonLedgerBook), in the same stats and order as the projected Stats view,
 * for his side. A player with no line that season (a rookie, a player who missed it) is left out and shows a dash.
 */
export function liveSeasonStats(rows: readonly Pick<LiveRoomRow, "id" | "side">[], ledger: ReadonlyMap<string, PlayerLines>): Map<string, Record<string, number | null>> {
  const out = new Map<string, Record<string, number | null>>();
  for (const r of rows) {
    const lines = ledger.get(r.id);
    if (lines && (r.side === "H" ? lines.hitter : lines.pitcher)) out.set(r.id, statsOf(lines, r.side));
  }
  return out;
}

/** Every player in the pool as a board row, drafted ones included (the board's Show Drafted reads them). */
export function liveRoomRows(input: LiveRoomInput): LiveRoomRow[] {
  const { state, ledger, dollars, scoring, impact, odds } = input;
  const startImpact = input.startImpact ?? null;
  const bb = input.bestBall ?? null;
  const full = input.per600 ?? null;
  const valueOf = (id: string) => (bb ? bb.values?.get(id) ?? null : impact?.get(id)?.pointsGain ?? null);
  const startValueOf = (id: string) => (bb ? bb.startValues?.get(id) ?? null : startImpact?.get(id)?.pointsGain ?? null);
  const weights = scoring && !isCategoryFormat(scoring.format) ? scoring.weights ?? null : null;
  const taken = new Map(state.picks.map((pk) => [pk.playerId, { overall: pk.overall, teamIndex: pk.teamIndex }]));
  const open = new Set(state.available);
  const rows: LiveRoomRow[] = [];
  for (const p of state.pool) {
    if (p.position === "PICK") continue;
    if (!open.has(p.id) && !taken.has(p.id)) continue;
    const lines = ledger?.get(p.id);
    const fullLines = full?.ledger.get(p.id);
    const side: "H" | "P" = isPitcher(p) ? "P" : "H";
    const tk = taken.get(p.id) ?? null;
    rows.push({
      id: p.id,
      name: p.name,
      team: p.team,
      position: p.position,
      positions: positionsOf(p),
      side,
      adp: p.adp,
      projPts: weights ? projectedPoints(lines, weights) : null,
      dollars: dollars?.get(p.id) ?? null,
      value: tk ? null : valueOf(p.id),
      startValue: startValueOf(p.id),
      rank: 0,
      tier: null,
      positionRank: null,
      odds: odds.map((t) => (tk ? 0 : t ? t.get(p.id) ?? null : null)),
      stats: statsOf(lines, side),
      per600: fullLines && (fullLines.hitter || fullLines.pitcher)
        ? { projPts: weights ? projectedPoints(fullLines, weights) : null, dollars: full?.dollars?.get(p.id) ?? null, stats: statsOf(fullLines, side) }
        : null,
      taken: tk,
    });
  }
  // Fixed for the draft: rank, tier and position rank read the start value over every player, drafted or not.
  const byStart = [...rows].sort((a, b) =>
    (a.startValue == null ? 1 : 0) - (b.startValue == null ? 1 : 0)
    || (b.startValue ?? 0) - (a.startValue ?? 0)
    || (a.adp ?? Infinity) - (b.adp ?? Infinity)
    || a.name.localeCompare(b.name));
  byStart.forEach((r, i) => { r.rank = i + 1; });
  const tiers = valueTiers(rows.filter((r) => r.startValue != null).map((r) => ({ playerId: r.id, position: r.position, value: r.startValue! })));
  for (const r of rows) {
    const t = tiers.get(r.id);
    if (t) { r.tier = t.tier; r.positionRank = t.positionRank; }
  }
  return rows;
}

/**
 * The draft as it began: keeper picks stay, every other drafted player back on the board. Its Pick Impact gives each
 * player's start value, so the board's rank and tiers hold still while the draft runs. Depends only on the pool and
 * the keepers, so it is the same on every reload.
 */
export function draftStartState(state: DraftState): DraftState {
  const kept = state.picks.filter((pk) => state.keepers?.[pk.overall] != null);
  const keptIds = new Set(kept.map((pk) => pk.playerId));
  const back = state.picks.filter((pk) => !keptIds.has(pk.playerId)).map((pk) => pk.playerId);
  return { ...state, picks: kept, available: [...state.available, ...back], complete: false };
}

/**
 * The plan's options from the board rows: players still on the board with a value. Without Pick Impact (a first-year
 * or supplemental draft, which the mock cannot score), the board itself is the value: the better the board rank, the
 * higher, so the plan takes the best-ranked player likely to be there.
 */
export function liveRoomOptions(rows: readonly LiveRoomRow[]): LikelyOption[] {
  const open = rows.filter((r) => !r.taken);
  const scored = open.some((r) => r.value != null);
  return open
    .filter((r) => (scored ? r.value != null : r.adp != null))
    .map((r) => ({ playerId: r.id, value: scored ? r.value! : -r.adp!, position: r.position, odds: r.odds.map((o) => o ?? 0) }));
}

/** Your Pick Plan and Gone Before Your Pick for the board, once the odds for every one of `picks` are in (null until). */
export function liveRoomPlan(
  rows: readonly LiveRoomRow[],
  picks: readonly number[],
  onClock: boolean,
  revalue?: (planned: readonly string[]) => ReadonlyMap<string, number> | null,
): { plan: LikelyPlan; gone: GoneRow[] } | null {
  if (rows.some((r) => !r.taken && picks.some((_, k) => r.odds[k] == null))) return null;
  const options = liveRoomOptions(rows);
  const plan = likelyPlan(options, picks, onClock, { revalue });
  return { plan, gone: goneBefore(options, plan) };
}

/** One team's line in the room's Projected Points by Team. */
export interface LiveTeamProjection {
  teamIndex: number;
  mine: boolean;
  /** Players the team holds so far: its picks, and keepers whose picks have not come up. */
  players: number;
  /** Of those, the ones Frank has no line for: they count as zero. */
  unprojected: number;
  /** Of those, the ones with a hitting line and the ones with a pitching line (a two-way player counts on both): a side
   *  with none has no points to show yet. */
  hitters: number;
  pitchers: number;
  /** Frank's season points for the team's hitters and its pitchers under the league's weights (a two-way player kept
   *  as one counts on both sides). */
  hitterPts: number;
  pitcherPts: number;
  /** Everyone the team holds: `hitterPts` plus `pitcherPts`. */
  projPts: number;
  /** A best ball league: the season points of its best weekly lineup from those players (bestBall.ts
   *  bestBallLineupPoints); null elsewhere. */
  lineupPts: number | null;
  /** Its place, on `lineupPts` in a best ball league and on `projPts` elsewhere; teams level on it share the better place. */
  rank: number;
}

/**
 * Projected Points by Team for a points league's draft as it stands: each team's drafted players only, no stand-ins
 * for the seats it has not filled, so the table moves with every pick. Best first; teams level on points stay in
 * draft order.
 */
export function liveTeamProjections(input: {
  state: DraftState;
  ledger: ReadonlyMap<string, PlayerLines>;
  weights: Record<string, number>;
  /** A best ball league's model (bestBall.ts bestBallModel); null where every drafted player's points count. */
  bestBall: BestBallModel | null;
}): LiveTeamProjection[] {
  const { state, ledger, weights, bestBall } = input;
  const me = state.config.userTeams[0] ?? 0;
  const tenth = (x: number) => Math.round(x * 10) / 10;
  const rows: LiveTeamProjection[] = [];
  for (let t = 0; t < state.config.teams; t++) {
    const roster = rosterOfTeam(state, t).filter((p) => p.position !== "PICK");
    let hitterPts = 0;
    let pitcherPts = 0;
    let unprojected = 0;
    let hitters = 0;
    let pitchers = 0;
    for (const p of roster) {
      const lines = ledger.get(p.id);
      if (!lines || (!lines.hitter && !lines.pitcher)) { unprojected++; continue; }
      if (lines.hitter) { hitterPts += pointsScore(asLine(lines.hitter), weights); hitters++; }
      if (lines.pitcher) { pitcherPts += pointsScore(asLine(lines.pitcher), weights); pitchers++; }
    }
    rows.push({
      teamIndex: t, mine: t === me, players: roster.length, unprojected, hitters, pitchers,
      hitterPts: tenth(hitterPts), pitcherPts: tenth(pitcherPts), projPts: tenth(hitterPts + pitcherPts),
      lineupPts: bestBall ? bestBallLineupPoints(bestBall, roster.map((p) => p.id), hitterPts + pitcherPts) : null,
      rank: 0,
    });
  }
  const ranked = (r: LiveTeamProjection) => r.lineupPts ?? r.projPts;
  rows.sort((a, b) => ranked(b) - ranked(a) || a.teamIndex - b.teamIndex);
  rows.forEach((r, i) => { r.rank = i > 0 && ranked(rows[i - 1]) === ranked(r) ? rows[i - 1].rank : i + 1; });
  return rows;
}

/** The board's value column, named for what it counts: points added to your best weekly lineup (a best ball points
 *  league, bestBall.ts), points added over the player you would start instead (a points league), roto points gained
 *  (roto) or expected weekly category wins (H2H Categories). */
export function liveValueLabel(metric: ImpactMetric | null, bestBall = false): string {
  if (bestBall && metric === "points") return "Lineup Pts";
  return metric === "points" ? "Pts Added" : metric === "catWins" ? "Cat Wins" : metric === "roto" ? "Roto Pts" : "Board";
}

/** One line of how a player's projected points add up: his projected amount of a stat, the league's points for it,
 *  and their product. */
export interface PointsLine {
  stat: string;
  /** The stat's short label (statCatalog). */
  label: string;
  /** The stat's long name. */
  name: string;
  side: "H" | "P";
  value: number;
  weight: number;
  points: number;
}

/**
 * How Frank's line becomes a player's Proj Pts under the league's weights. One line per weighted stat he has, each scored by the owner
 * (pointsScoreRaw, so IP from outs and every derived stat count exactly as in the total), largest effect first. The
 * lines sum to `projectedPoints` up to its rounding.
 */
export function pointsBreakdown(lines: PlayerLines | undefined, weights: Record<string, number>): { lines: PointsLine[]; total: number } | null {
  if (!lines || (!lines.hitter && !lines.pitcher)) return null;
  const out: PointsLine[] = [];
  const sides: ["H" | "P", PlayerLines["hitter"]][] = [["H", lines.hitter], ["P", lines.pitcher]];
  for (const [side, line] of sides) {
    if (!line) continue;
    for (const [stat, weight] of Object.entries(weights)) {
      if (!weight) continue;
      const def = STAT_BY_KEY.get(stat);
      if (def && def.pitcher !== (side === "P")) continue;
      const points = pointsScoreRaw(asLine(line), { [stat]: weight });
      if (!points) continue;
      out.push({ stat, label: def?.short ?? stat, name: def?.name ?? stat, side, value: points / weight, weight, points: Math.round(points * 10) / 10 });
    }
  }
  out.sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
  return { lines: out, total: projectedPoints(lines, weights) ?? 0 };
}

/**
 * Which player the panel shows after a click on the board: the player whose panel is open closes
 * it, any other player takes it over. `open` is the player showing now, null when the panel is shut.
 */
export function panelAfterClick(open: string | null, clicked: string): string | null {
  return clicked === open ? null : clicked;
}

/** The player panel's stat line: Frank's projection in the catalog's order for his side, the stats he has. */
export const PANEL_HITTER_STATS = ["PA", "AB", "H", "R", "HR", "RBI", "SB", "BB", "K_B", "AVG", "OBP", "SLG", "OPS"] as const;
export const PANEL_PITCHER_STATS = ["IP", "W", "SV", "HLD", "QS", "K_P", "BB_P", "H_P", "ER", "ERA", "WHIP", "K9"] as const;

export function panelStatLine(lines: PlayerLines | undefined, side: "H" | "P"): { stat: string; label: string; value: number }[] {
  const line = side === "H" ? lines?.hitter : lines?.pitcher;
  if (!line) return [];
  const keys = side === "H" ? PANEL_HITTER_STATS : PANEL_PITCHER_STATS;
  const out: { stat: string; label: string; value: number }[] = [];
  for (const k of keys) {
    const v = derivedStat(k, asLine(line));
    if (v != null) out.push({ stat: k, label: STAT_BY_KEY.get(k)?.short ?? k, value: v });
  }
  return out;
}

/**
 * The player panel's two lines, one over the other: each stat of Frank's projected line with the same stat on his Per 600 PA line. The stats are the projected
 * line's (panelStatLine); `per600` is null where the full-season line is not in or has no such stat.
 */
export function panelStatPairs(lines: PlayerLines | undefined, per600: PlayerLines | undefined, side: "H" | "P"): { stat: string; label: string; value: number; per600: number | null }[] {
  const full = new Map(panelStatLine(per600, side).map((s) => [s.stat, s.value]));
  return panelStatLine(lines, side).map((s) => ({ ...s, per600: full.get(s.stat) ?? null }));
}

/** Players past the picks before yours, so autodraft still finds one if a few more go than expected. */
export const HOST_QUEUE_CUSHION = 5;
export const HOST_QUEUE_MAX = 40;

/**
 * The queue to load on the host before your next pick: your starred players still there, in your order, then the best of the rest by Pick
 * Impact (by board rank where there is no value), until it covers the picks before yours plus HOST_QUEUE_CUSHION.
 * Autodraft takes the first one left, so the order is the order you would pick them in.
 */
export function hostQueue(rows: readonly LiveRoomRow[], starred: readonly string[], picksBefore: number): LiveRoomRow[] {
  const size = Math.min(HOST_QUEUE_MAX, Math.max(0, picksBefore) + HOST_QUEUE_CUSHION);
  const open = rows.filter((r) => !r.taken);
  const byId = new Map(open.map((r) => [r.id, r]));
  const out: LiveRoomRow[] = [];
  const seen = new Set<string>();
  for (const id of starred) {
    const r = byId.get(id);
    if (r && !seen.has(id)) { out.push(r); seen.add(id); }
  }
  const rest = open.filter((r) => !seen.has(r.id)).sort((a, b) =>
    a.value != null && b.value != null ? b.value - a.value || a.rank - b.rank
      : a.value != null ? -1 : b.value != null ? 1 : a.rank - b.rank);
  for (const r of rest) {
    if (out.length >= size) break;
    out.push(r);
  }
  // Starred players all stay, even past the size: you asked for them.
  return out;
}

/**
 * Whether a queue of this many players is sure to have one left at your pick if every pick before yours comes from it
 * (the worst case for autodraft): it needs one more than the picks before yours. `short` is how many it lacks.
 */
export function queueCoverage(queueSize: number, picksBefore: number): { ready: boolean; short: number } {
  const short = Math.max(0, picksBefore + 1 - queueSize);
  return { ready: short === 0, short };
}
