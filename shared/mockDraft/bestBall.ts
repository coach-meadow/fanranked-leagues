import { derivedStat, pointsScore, type StatLine } from "../hosted/scoringFormats";
import { gaussian, mulberry32 } from "./rng";
import type { PlayerLines } from "./pickImpact";
import type { PoolPlayer } from "./types";

/**
 * Best ball value in the Live Draft room. In a best ball league nobody sets a lineup: each week the host
 * counts each team's top scorers at every lineup spot. So a player is worth what he adds to your best weekly lineup,
 * not his season total: a 6th outfielder only scores in weeks he beats your 5th outfielder or a UT, a catcher fills a
 * spot nobody else can, and a two-start week makes a deep pitching staff count.
 *
 * Lineup Pts = how many points a player adds to your best weekly lineup over the season, under the league's own
 * points weights: the average over simulated weeks of (best lineup with him) minus (best lineup without him), times
 * the season's weeks. Each player's simulated weeks come from Frank's line: a hitter plays most weeks (missed weeks from
 * a short PA projection) with a week-to-week swing, a starter makes 0, 1 or 2 starts, a reliever swings more. Every
 * player keeps the same simulated weeks for the whole draft, so values only move when rosters do.
 *
 * Spots you have not drafted yet hold a stand-in: the average of the players just past the league's starters at that
 * position (the replacement band, as Pick Impact's replacementFill does by side). So waiting on a position shows its
 * real cost, and a player only adds what he beats the stand-in by.
 *
 * A position nobody on your roster plays: while you hold
 * no player at a position, its stand-in moves toward the group one round of teams deeper (OPEN_SPOT_ROUNDS_DEEPER), by
 * the share of your other positions you have already filled (openSpotWeight). With an empty roster nothing changes:
 * every spot is open, so none is a hole. With every other position filled, the last empty one is measured against
 * the deeper group in full, so its best player moves up the board until you take one. The math alone says a deep position can wait.
 *
 * Lineup rules: one count per spot, each player at his primary position only (Fantrax best ball's rule). Base spots
 * are C, 1B, 2B, 3B, SS, OF, DH for hitters and SP, RP for pitchers; UT (any hitter) and P (any pitcher) take the best
 * of the rest. Other flex spots (IF, CI, MI) count as UT here. Pure and seeded: the same board gives the same values.
 */

/** A best ball league's counted lineup and season length. */
export interface BestBallRules {
  /** Counted spots per week by slot key: C, 1B, 2B, 3B, SS, OF, DH, UT, SP, RP, P (other keys count as UT). */
  slots: Record<string, number>;
  /** Scoring weeks in the season. */
  weeks: number;
}

/**
 * The counted lineup of a Fantrax best ball league when FanRanked cannot read the league's own (Fantrax shows it only
 * to members): TRAX10 Best Ball's, read from its Fantrax rules page on Nov 13 2026 (C, 1B, 2B, 3B, SS one each, five
 * OF, three UT, nine P; players at their primary position only).
 */
export const BEST_BALL_LINEUP_DEFAULT: Readonly<Record<string, number>> = Object.freeze({ C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, OF: 5, UT: 3, P: 9 });

/** An MLB regular season in Monday-to-Sunday scoring weeks (TRAX10 2027 lists 27 periods, the first a short one). */
export const BEST_BALL_WEEKS = 26;

/** The spots in the order the room lists and edits them. */
export const BEST_BALL_SLOT_ORDER = ["C", "1B", "2B", "3B", "SS", "OF", "DH", "UT", "SP", "RP", "P"] as const;

export const BEST_BALL_DEFAULT_RULES: BestBallRules = { slots: { ...BEST_BALL_LINEUP_DEFAULT }, weeks: BEST_BALL_WEEKS };

/** The lineup in one line, spots with a count only: "C 1, 1B 1, 2B 1, 3B 1, SS 1, OF 5, UT 3, P 9". */
export function bestBallLineupLabel(slots: Readonly<Record<string, number>>): string {
  const known = new Set<string>(BEST_BALL_SLOT_ORDER);
  const keys = [...BEST_BALL_SLOT_ORDER.filter((k) => (slots[k] ?? 0) > 0), ...Object.keys(slots).filter((k) => !known.has(k) && slots[k] > 0)];
  return keys.map((k) => `${k} ${slots[k]}`).join(", ");
}

/** A lineup edit cleaned up: whole counts from 0 to 15 on the known spots, at least one spot counted; null otherwise. */
export function cleanBestBallLineup(slots: Readonly<Record<string, unknown>>): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const k of BEST_BALL_SLOT_ORDER) {
    const n = Math.round(Number(slots[k] ?? 0));
    if (Number.isFinite(n) && n > 0) out[k] = Math.min(15, n);
  }
  return Object.keys(out).length ? out : null;
}

type Side = "H" | "P";
const HITTER_BASE = ["C", "1B", "2B", "3B", "SS", "OF", "DH"] as const;
const PITCHER_BASE = ["SP", "RP"] as const;
const OUTFIELD = new Set(["OF", "LF", "CF", "RF"]);
const PITCHERS = new Set(["SP", "RP", "P"]);

/** A player's lineup position: his primary position, outfield spots as OF, a pitcher as SP or RP. */
export function bestBallPosition(p: Pick<PoolPlayer, "position">): string {
  const pos = String(p.position ?? "").toUpperCase();
  if (OUTFIELD.has(pos)) return "OF";
  if (pos === "P") return "SP";
  return pos;
}

const sideOfPosition = (pos: string): Side => (PITCHERS.has(pos) ? "P" : "H");

interface LineupShape {
  /** Counted base spots by position. */
  base: Map<string, number>;
  /** Flex spots per side: UT (and other hitter flex keys) for hitters, P for pitchers. */
  flex: Record<Side, number>;
}

function lineupShape(slots: Readonly<Record<string, number>>): LineupShape {
  const base = new Map<string, number>();
  const flex: Record<Side, number> = { H: 0, P: 0 };
  for (const [key, raw] of Object.entries(slots)) {
    const n = Math.max(0, Math.round(raw || 0));
    if (!n || key === "BN" || key === "IL") continue;
    if ((HITTER_BASE as readonly string[]).includes(key) || (PITCHER_BASE as readonly string[]).includes(key)) base.set(key, (base.get(key) ?? 0) + n);
    else if (key === "P") flex.P += n;
    else flex.H += n;
  }
  return { base, flex };
}

/** The sides whose only counted spots are flex spots (TRAX10's nine P): each fills like one position. */
const flexOnlySides = (shape: LineupShape): Side[] =>
  (["H", "P"] as const).filter((side) => shape.flex[side] > 0 && ![...shape.base.keys()].some((pos) => sideOfPosition(pos) === side));

/** One counted spot of a best ball lineup against a roster (the room's Lineup Spots strip and a phone's Roster tab). */
export interface BestBallSpot {
  /** C, 1B, 2B, 3B, SS, OF, DH, SP or RP; UT for every hitter flex spot together; P for the pitcher flex spots. */
  spot: string;
  /** Spots the host counts each week. */
  counted: number;
  /** Players who can fill it: at a base spot, the roster's players at that position; at a flex spot, the players on
   *  that side past its base spots. */
  have: number;
  /** The roster's players at this spot, in roster order. A flex spot beside base spots lists none: who lands there
   *  changes by the week. */
  playerIds: string[];
  /** True where the roster holds nobody the open-spot rule counts (lineupEdge): a base spot, or a side whose only
   *  spots are flex. */
  open: boolean;
}

/**
 * A roster against the counted lineup, spot by spot in the room's order. Each player at his primary position only, as the values read him.
 */
export function bestBallSpots(slots: Readonly<Record<string, number>>, roster: readonly Pick<PoolPlayer, "id" | "position">[]): BestBallSpot[] {
  const shape = lineupShape(slots);
  const flexOnly = flexOnlySides(shape);
  const byPos = new Map<string, string[]>();
  const bySide: Record<Side, string[]> = { H: [], P: [] };
  for (const p of roster) {
    const pos = bestBallPosition(p);
    if (!pos || pos === "PICK") continue;
    byPos.set(pos, [...(byPos.get(pos) ?? []), p.id]);
    bySide[sideOfPosition(pos)].push(p.id);
  }
  const extra: Record<Side, number> = { H: 0, P: 0 };
  for (const [pos, ids] of byPos) extra[sideOfPosition(pos)] += Math.max(0, ids.length - (shape.base.get(pos) ?? 0));
  const flexRow = (spot: string, side: Side): BestBallSpot => {
    const only = flexOnly.includes(side);
    return { spot, counted: shape.flex[side], have: extra[side], playerIds: only ? bySide[side] : [], open: only && bySide[side].length === 0 };
  };
  const out: BestBallSpot[] = [];
  for (const key of BEST_BALL_SLOT_ORDER) {
    const counted = shape.base.get(key);
    if (counted) {
      const ids = byPos.get(key) ?? [];
      out.push({ spot: key, counted, have: ids.length, playerIds: ids, open: ids.length === 0 });
    } else if (key === "UT" && shape.flex.H) out.push(flexRow("UT", "H"));
    else if (key === "P" && shape.flex.P) out.push(flexRow("P", "P"));
  }
  return out;
}

/** The open spot a player would fill, if any: his own position's, or his side's flex spots where they are its only ones. */
export function bestBallOpenSpot(spots: readonly BestBallSpot[], player: Pick<PoolPlayer, "position">): string | null {
  const pos = bestBallPosition(player);
  const own = spots.find((s) => s.spot === pos);
  if (own) return own.open ? own.spot : null;
  const flex = spots.find((s) => s.spot === (sideOfPosition(pos) === "P" ? "P" : "UT"));
  return flex?.open ? flex.spot : null;
}

/** A spot's count as the room writes it: "Open", or "2 of 5" (never more than the spot counts). */
export function bestBallSpotCount(spot: Pick<BestBallSpot, "counted" | "have" | "open">): string {
  return spot.open ? "Open" : `${Math.min(spot.have, spot.counted)} of ${spot.counted}`;
}

/** A roster against the counted lineup as seats filled (bestBallFill). */
export interface BestBallFill {
  /** Each counted spot in the room's order, filled up to what it counts. */
  spots: { slot: string; filled: number; total: number }[];
  filled: number;
  total: number;
}

/**
 * How much of the counted lineup a roster fills: each spot up to what it counts, by the players bestBallSpots puts
 * there (primary position only, a flex spot by the players past their side's base spots). The recap's grade and its
 * Starters line read this in a best ball league, where the host's slot list is every roster spot and not a lineup
 *.
 */
export function bestBallFill(slots: Readonly<Record<string, number>>, roster: readonly Pick<PoolPlayer, "id" | "position">[]): BestBallFill {
  const spots = bestBallSpots(slots, roster).map((s) => ({ slot: s.spot, filled: Math.min(s.counted, s.have), total: s.counted }));
  return { spots, filled: spots.reduce((a, s) => a + s.filled, 0), total: spots.reduce((a, s) => a + s.total, 0) };
}

export interface BestBallModel {
  rules: BestBallRules;
  scenarios: number;
  shape: LineupShape;
  /** Simulated weekly points by player id (index = simulated week). */
  draws: ReadonlyMap<string, Float32Array>;
  /** Lineup position by player id (players with a line only). */
  position: ReadonlyMap<string, string>;
  /** Stand-in weekly points per base spot, and per side for the flex spots. */
  standIn: { base: ReadonlyMap<string, Float32Array>; flex: Record<Side, Float32Array | null> };
  /** The weaker stand-ins for a spot nobody on the roster can fill: per base spot, and per side for the flex spots. */
  openStandIn: { base: ReadonlyMap<string, Float32Array>; flex: Record<Side, Float32Array | null> };
}

/** How many rounds of teams deeper the stand-in sits at a position you hold nobody at, once every other one is filled. */
export const OPEN_SPOT_ROUNDS_DEEPER = 1;

/**
 * How far an empty position's stand-in moves to the deeper group: the share of the other positions that hold a
 * player. 0 with nothing filled (or one position in all), 1 when it is the only one left empty.
 */
export function openSpotWeight(filledOthers: number, positions: number): number {
  return positions > 1 ? Math.max(0, Math.min(1, filledOthers / (positions - 1))) : 0;
}

/** How many simulated weeks each value averages: enough that a bench player's value holds within a few points. */
export const BEST_BALL_SCENARIOS = 600;

/** A full-time hitter's plate appearances: a projection at or past this plays every week he is healthy. */
const FULL_TIME_PA = 660;
/** The most weeks a hitter plays: days off and short stints on the injured list still cost a week now and then. */
const MAX_PLAY_SHARE = 0.96;
/** Week-to-week swing of an active hitter's points, as a share of his weekly average (six or so games). */
const HITTER_SWING = 0.42;
/** One start's swing as a share of his average start. */
const START_SWING = 0.6;
/** A reliever's week-to-week swing as a share of his weekly average (saves and holds come in bunches). */
const RELIEF_SWING = 0.9;
/** A pitcher with fewer projected starts than this is a reliever here. */
const STARTER_MIN_GS = 3;
/** Projected innings that make a pitcher a starter when his line gives no GS (relievers stay under 90). */
const STARTER_MIN_IP = 90;
/** The same for a pitcher the league lists as SP. */
const LISTED_STARTER_MIN_IP = 50;
/** Innings per start, for a starter whose projection gives no GS. */
const INNINGS_PER_START = 5.6;

function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h ^ 0x5bd1e995) >>> 0;
}

const asLine = (l: PlayerLines["hitter"]) => l as StatLine;

/** One player's simulated weekly points under the league's weights. */
export function weeklyDraws(id: string, lines: PlayerLines, position: string, weights: Record<string, number>, weeks: number, scenarios: number): Float32Array {
  const rng = mulberry32(seedOf(id));
  const next = rng.next;
  const out = new Float32Array(scenarios);
  const w = Math.max(1, weeks);
  if (lines.hitter) {
    const line = asLine(lines.hitter);
    const season = pointsScore(line, weights);
    // PA when the line states it, else at-bats plus walks (a projection often leaves PA out).
    const pa = Math.max(derivedStat("PA", line) ?? 0, (line.AB ?? 0) + (line.BB ?? 0));
    const share = Math.max(0.05, Math.min(MAX_PLAY_SHARE, pa / FULL_TIME_PA));
    const mean = season / (w * share);
    for (let s = 0; s < scenarios; s++) {
      const plays = next() < share;
      const z = gaussian(next);
      out[s] += plays ? mean + HITTER_SWING * Math.abs(mean) * z : 0;
    }
  }
  if (lines.pitcher) {
    const line = asLine(lines.pitcher);
    const season = pointsScore(line, weights);
    // Starts as the line states them; Frank's lines leave GS out, so a long-innings line (or a listed starter's
    // middling one) reads as a starter's.
    const stated = line.GS == null ? NaN : Number(line.GS);
    const ip = (line.OUTS ?? 0) / 3;
    const gs = Number.isFinite(stated) ? stated : ip >= STARTER_MIN_IP || (position === "SP" && ip >= LISTED_STARTER_MIN_IP) ? ip / INNINGS_PER_START : 0;
    if (gs >= STARTER_MIN_GS) {
      const perStart = season / gs;
      const rate = gs / w;
      for (let s = 0; s < scenarios; s++) {
        const starts = rate <= 1 ? (next() < rate ? 1 : 0) : 1 + (next() < Math.min(1, rate - 1) ? 1 : 0);
        let pts = 0;
        for (let k = 0; k < starts; k++) pts += perStart + START_SWING * Math.abs(perStart) * gaussian(next);
        out[s] += pts;
      }
    } else {
      const mean = season / w;
      for (let s = 0; s < scenarios; s++) out[s] += mean + RELIEF_SWING * Math.abs(mean) * gaussian(next);
    }
  }
  return out;
}

function seasonPoints(lines: PlayerLines, weights: Record<string, number>): number {
  return (lines.hitter ? pointsScore(asLine(lines.hitter), weights) : 0) + (lines.pitcher ? pointsScore(asLine(lines.pitcher), weights) : 0);
}

/** The average of a band of players' simulated weeks, week by week. */
function bandAverage(ids: readonly string[], draws: ReadonlyMap<string, Float32Array>, scenarios: number): Float32Array | null {
  if (!ids.length) return null;
  const out = new Float32Array(scenarios);
  for (const id of ids) {
    const d = draws.get(id)!;
    for (let s = 0; s < scenarios; s++) out[s] += d[s];
  }
  for (let s = 0; s < scenarios; s++) out[s] /= ids.length;
  return out;
}

/** The `teams` players just past the league's starters in a ranked list (the last `teams` when the list is short). */
function replacementBand(ranked: readonly string[], teams: number, starters: number): string[] {
  if (!ranked.length) return [];
  const cut = Math.min(teams * starters, Math.max(0, ranked.length - teams));
  return ranked.slice(cut, cut + teams);
}

/**
 * Every player's simulated weeks and the stand-ins, once per board: it reads Frank's lines, the league's weights and
 * lineup, never the picks.
 */
export function bestBallModel(input: {
  pool: readonly Pick<PoolPlayer, "id" | "position">[];
  ledger: ReadonlyMap<string, PlayerLines>;
  weights: Record<string, number>;
  teams: number;
  rules: BestBallRules;
  scenarios?: number;
}): BestBallModel {
  const scenarios = input.scenarios ?? BEST_BALL_SCENARIOS;
  const shape = lineupShape(input.rules.slots);
  const draws = new Map<string, Float32Array>();
  const position = new Map<string, string>();
  const season = new Map<string, number>();
  for (const p of input.pool) {
    const lines = input.ledger.get(p.id);
    if (!lines || (!lines.hitter && !lines.pitcher) || draws.has(p.id)) continue;
    const pos = bestBallPosition(p);
    if (!pos || pos === "PICK") continue;
    position.set(p.id, pos);
    season.set(p.id, seasonPoints(lines, input.weights));
    draws.set(p.id, weeklyDraws(p.id, lines, pos, input.weights, input.rules.weeks, scenarios));
  }
  const ranked = (keep: (pos: string) => boolean) => [...position].filter(([, pos]) => keep(pos))
    .sort((a, b) => (season.get(b[0]) ?? 0) - (season.get(a[0]) ?? 0) || a[0].localeCompare(b[0]))
    .map(([id]) => id);
  const base = new Map<string, Float32Array>();
  const openBase = new Map<string, Float32Array>();
  for (const [pos, k] of shape.base) {
    const list = ranked((x) => x === pos);
    const band = bandAverage(replacementBand(list, input.teams, k), draws, scenarios);
    if (band) base.set(pos, band);
    const open = bandAverage(replacementBand(list, input.teams, k + OPEN_SPOT_ROUNDS_DEEPER), draws, scenarios);
    if (open) openBase.set(pos, open);
  }
  const counted = (side: Side) => shape.flex[side] + [...shape.base].filter(([pos]) => sideOfPosition(pos) === side).reduce((n, [, k]) => n + k, 0);
  const flex: Record<Side, Float32Array | null> = { H: null, P: null };
  const openFlex: Record<Side, Float32Array | null> = { H: null, P: null };
  for (const side of ["H", "P"] as const) {
    if (!shape.flex[side]) continue;
    const list = ranked((x) => sideOfPosition(x) === side);
    flex[side] = bandAverage(replacementBand(list, input.teams, counted(side)), draws, scenarios);
    openFlex[side] = bandAverage(replacementBand(list, input.teams, counted(side) + OPEN_SPOT_ROUNDS_DEEPER), draws, scenarios);
  }
  return { rules: input.rules, scenarios, shape, draws, position, standIn: { base, flex }, openStandIn: { base: openBase, flex: openFlex } };
}

/** Your best lineup as it stands, week by week, in the two numbers a new player is measured against. */
interface LineupEdge {
  /** Per base spot, the weakest counted score each week (the score a new player at that spot must beat). */
  kth: Map<string, Float32Array>;
  /** Per side, the weakest counted flex score each week (+Infinity with no flex spots on that side). */
  flexMin: Record<Side, Float32Array>;
}

function lineupEdge(model: BestBallModel, roster: readonly string[]): LineupEdge {
  const { scenarios, shape, draws, position, standIn, openStandIn } = model;
  const byPos = new Map<string, Float32Array[]>();
  for (const id of new Set(roster)) {
    const pos = position.get(id);
    const d = draws.get(id);
    if (!pos || !d) continue;
    const list = byPos.get(pos) ?? [];
    list.push(d);
    byPos.set(pos, list);
  }
  // The positions a roster fills: each base spot, and a side's flex spots where the lineup names no base spot on that
  // side (TRAX10's nine P). One nobody on the roster plays takes a weaker stand-in, by openSpotWeight.
  const held: Record<Side, number> = { H: 0, P: 0 };
  for (const [pos, list] of byPos) held[sideOfPosition(pos)] += list.length;
  const flexOnly = flexOnlySides(shape);
  const positions = shape.base.size + flexOnly.length;
  const filled = [...shape.base.keys()].filter((pos) => byPos.get(pos)?.length).length + flexOnly.filter((side) => held[side] > 0).length;
  const weight = openSpotWeight(filled, positions);
  const blend = (usual: Float32Array | null | undefined, open: Float32Array | null | undefined) => {
    if (!usual || !open || !weight) return usual ?? null;
    const out = new Float32Array(scenarios);
    for (let s = 0; s < scenarios; s++) out[s] = usual[s] + weight * (open[s] - usual[s]);
    return out;
  };
  const baseStand = new Map<string, Float32Array | null>();
  for (const pos of shape.base.keys()) baseStand.set(pos, byPos.get(pos)?.length ? standIn.base.get(pos) ?? null : blend(standIn.base.get(pos), openStandIn.base.get(pos)));
  const flexStand: Record<Side, Float32Array | null> = { H: standIn.flex.H, P: standIn.flex.P };
  for (const side of flexOnly) if (!held[side]) flexStand[side] = blend(standIn.flex[side], openStandIn.flex[side]);
  const kth = new Map<string, Float32Array>();
  const flexMin: Record<Side, Float32Array> = { H: new Float32Array(scenarios).fill(Infinity), P: new Float32Array(scenarios).fill(Infinity) };
  for (const pos of shape.base.keys()) kth.set(pos, new Float32Array(scenarios));
  const week: number[] = [];
  const left: Record<Side, number[]> = { H: [], P: [] };
  for (let s = 0; s < scenarios; s++) {
    left.H.length = 0;
    left.P.length = 0;
    for (const [pos, k] of shape.base) {
      week.length = 0;
      for (const d of byPos.get(pos) ?? []) week.push(d[s]);
      const stand = baseStand.get(pos);
      for (let i = 0; i < k; i++) week.push(stand ? stand[s] : 0);
      week.sort((a, b) => b - a);
      kth.get(pos)![s] = week[k - 1];
      const side = sideOfPosition(pos);
      for (let i = k; i < week.length; i++) left[side].push(week[i]);
    }
    for (const [pos, list] of byPos) {
      if (shape.base.has(pos)) continue;
      for (const d of list) left[sideOfPosition(pos)].push(d[s]);
    }
    for (const side of ["H", "P"] as const) {
      const k = shape.flex[side];
      if (!k) continue;
      const stand = flexStand[side];
      for (let i = 0; i < k; i++) left[side].push(stand ? stand[s] : 0);
      left[side].sort((a, b) => b - a);
      flexMin[side][s] = left[side][k - 1];
    }
  }
  return { kth, flexMin };
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * A team's simulated season from its best weekly lineup with only the players in `roster`. Each simulated week the top scorers
 * at every base spot count, then the best of the rest on each side take its flex spots, as the host counts a best ball
 * week. No stand-ins here: a spot the roster cannot fill yet scores nothing, so the number is what the team has in
 * hand and grows with every pick. A player without a line adds nothing.
 *
 * `everyone` is the same simulated weeks with every player counted. The room reads the two as a share
 * (bestBallLineupPoints), so a roster that fits the lineup scores exactly its players' season points and the
 * simulation's sampling noise never shows as a gap between the two columns.
 */
export function bestBallTeamPoints(model: BestBallModel, roster: readonly string[]): { lineup: number; everyone: number } {
  const { scenarios, shape, draws, position } = model;
  const byPos = new Map<string, Float32Array[]>();
  for (const id of new Set(roster)) {
    const pos = position.get(id);
    const d = draws.get(id);
    if (!pos || !d) continue;
    byPos.set(pos, [...(byPos.get(pos) ?? []), d]);
  }
  const week: number[] = [];
  const left: Record<Side, number[]> = { H: [], P: [] };
  let total = 0;
  let everyone = 0;
  for (let s = 0; s < scenarios; s++) {
    left.H.length = 0;
    left.P.length = 0;
    for (const [pos, list] of byPos) {
      const side = sideOfPosition(pos);
      const k = shape.base.get(pos) ?? 0;
      week.length = 0;
      for (const d of list) week.push(d[s]);
      week.sort((a, b) => b - a);
      for (let i = 0; i < week.length; i++) {
        everyone += week[i];
        if (i < k) total += week[i];
        else left[side].push(week[i]);
      }
    }
    for (const side of ["H", "P"] as const) {
      const k = shape.flex[side];
      if (!k || !left[side].length) continue;
      left[side].sort((a, b) => b - a);
      for (let i = 0; i < k && i < left[side].length; i++) total += left[side][i];
    }
  }
  const season = (sum: number) => (sum / scenarios) * model.rules.weeks;
  return { lineup: season(total), everyone: season(everyone) };
}

/**
 * A team's Lineup points beside its players' season points: `seasonPoints` (Frank's lines under the league's weights)
 * times the share of its simulated weeks its best lineup keeps. With nothing simulated to share out (no player with
 * a line, or weeks that sum to nothing), the simulated lineup stands as it is.
 */
export function bestBallLineupPoints(model: BestBallModel, roster: readonly string[], seasonPoints: number): number {
  const sim = bestBallTeamPoints(model, roster);
  return round1(sim.everyone > 0 ? seasonPoints * (sim.lineup / sim.everyone) : sim.lineup);
}

/**
 * Lineup Pts for each candidate: the points he adds to your best weekly lineup over the season, given the players in
 * `roster` (yours, plus any you plan to take). A candidate already on `roster` is left out, as is one without a line.
 */
export function bestBallValues(model: BestBallModel, roster: readonly string[], candidates: readonly string[]): Map<string, number> {
  const edge = lineupEdge(model, roster);
  const mine = new Set(roster);
  const out = new Map<string, number>();
  const { scenarios } = model;
  for (const id of candidates) {
    if (mine.has(id) || out.has(id)) continue;
    const d = model.draws.get(id);
    const pos = model.position.get(id);
    if (!d || !pos) continue;
    const flexMin = edge.flexMin[sideOfPosition(pos)];
    const kth = edge.kth.get(pos);
    let sum = 0;
    for (let s = 0; s < scenarios; s++) {
      const x = d[s];
      if (kth) {
        const k = kth[s];
        if (x > k) sum += x - k + Math.max(0, k - flexMin[s]);
        else sum += Math.max(0, x - flexMin[s]);
      } else {
        sum += Math.max(0, x - flexMin[s]);
      }
    }
    out.set(id, round1((sum / scenarios) * model.rules.weeks));
  }
  return out;
}
