/**
 * Optimize Lineup (phase 4, Nov 16 2026): the best legal lineup for one scoring period from Frank's projections, and
 * the moves that get there. Pure; server/hosted/lineupOptimizer.ts reads the roster, the locks, the games, the caps and
 * the projections and calls these. The moves are made with the website's own lineup move (fun/slotMove.ts), so every
 * seat it suggests is one that move accepts.
 *
 * How it picks (the documented weighting):
 *   - Points leagues: a player's value is his projected points under the league's own weights.
 *   - Category leagues: a player's value is the sum, over the league's categories, of what his projected line adds to
 *     the team (his count for a counting stat, the change in the team's rate for a rate stat, lower-is-better categories
 *     flipped), each divided by how widely that category's additions vary across the active roster that period (a
 *     player with no game adding nothing), so every category weighs the same: a z-score with no centering, so a player
 *     with no game scores exactly zero.
 *   - Players with a game (an expected start, for a starting pitcher) always rank ahead of players without one, in both
 *     kinds, so a starter with a game is never benched for one without and an idle player never starts while a playing
 *     one fits his seat. Ties go to the player already starting, then to the lower player id.
 *   - The seats are filled in that order, each player added only when everyone chosen can still be seated at once
 *     (rosterSlots.matchSeats), which is the best set the slots allow for a value every seat counts alike. A two-way
 *     player under the "one" rule counts his whole line from a hitter seat and only his pitching from a pitcher seat
 *     (rules.seatedLine), so he is tried for a hitter seat first and a pitcher seat after.
 *   - Locked players keep their seats, and players in IL, minors, NA or taxi spots stay there: the optimizer moves only
 *     between the starting spots and the bench.
 *   - Starts and innings caps: a pitcher whose projected starts or innings would pass what the period has left stays on
 *     the bench, since an earlier start past the cap would count ahead of a better later one. Such a pitcher is seated
 *     only to meet a Minimum Starters per Spot that nobody else can.
 *   - Minimum Starters per Spot: after the pick, players are shifted (and capped pitchers brought in) so each listed
 *     spot has its minimum where the roster allows it; any spot still short is reported.
 */
import { activeKeys, capacityOf, countsAsReserve, isPitcherSeat, isScoringSlot, matchSeats, type CustomSlot, type RosterSlots, type SeatBudget, type SlotPlayer } from "./rosterSlots";
import { categoryValue, isLowerBetter, sumStatLines, type ScoringContext, type StatLine } from "./scoringFormats";
import { minActiveLine, minActiveShortfalls, type MinActiveShortfall } from "./rules";
import { cents } from "./money";

const EPS = 1e-9;

/** One roster player as the optimizer reads him. `positions` and the reserve flags are the slot engine's (SlotPlayer). */
export interface OptimizerPlayer extends Omit<SlotPlayer, "parked"> {
  /** The seat he shows now: a starting slot, BN, or a reserve spot (IR, IR60, MiLB, NA, TAXI). */
  seat: string;
  /** His game has started (or the week is locked): he keeps his seat. */
  locked: boolean;
  /** He has a game in the period (a starting pitcher: an expected start) and is not on the injured list. */
  plays: boolean;
  /** His projected value for the period from a hitter seat (his whole line). Read as 0 when he does not play. */
  value: number;
  /** A two-way player under the "one" rule: his value from a pitcher seat (his pitching only). Absent otherwise. */
  pitchValue?: number | null;
  /** Projected starts (GS) and innings in the period: what the starts and innings caps count. */
  starts?: number;
  innings?: number;
}

export interface OptimizerInput {
  players: readonly OptimizerPlayer[];
  slots: RosterSlots;
  custom?: readonly CustomSlot[];
  /** Minimum Starters per Spot (rules.roster.minActive). */
  minActive?: Readonly<Record<string, number>>;
  /** What the period has left under the starts and innings caps; null for no cap. */
  caps?: { startsLeft: number | null; inningsLeft: number | null };
  /**
   * The Active Roster Cap the lineup must hold, in a league that counts the Bench as reserve: a player is
   * started only while the active roster's salary stays under it (rosterSlots.SeatBudget, as the day's seating holds it).
   */
  budget?: SeatBudget | null;
}

export interface LineupMove { playerId: string; from: string; to: string }

export interface OptimizedLineup {
  /** Every player's seat after the moves. */
  seat: Record<string, string>;
  /** The players whose seat changes, benchings first, then starting spots in seat order. */
  moves: LineupMove[];
  /** The starters' projected value before and after (points, or the category score), to the hundredth. */
  before: number;
  after: number;
  /** Pitchers left on the bench because a start or his innings would pass a cap. */
  capped: string[];
  /** Minimum Starters per Spot still short after the moves. */
  shortfalls: MinActiveShortfall[];
}

type Side = "any" | "H" | "P";
interface Option { p: OptimizerPlayer; side: Side; value: number }

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The best lineup for the period and the moves to it. Deterministic for the same input. */
export function optimizeLineup(input: OptimizerInput): OptimizedLineup {
  const custom = input.custom ?? [];
  const scoring = (s: string) => isScoringSlot(s, custom);
  const caps = input.caps ?? { startsLeft: null, inningsLeft: null };
  const worth = (p: OptimizerPlayer, side: Side) => (!p.plays ? 0 : side === "P" ? Number(p.pitchValue ?? 0) : Number(p.value) || 0);

  // Locked players and reserve spots stay where they are; the rest float between the starting spots and the bench.
  const fixed = input.players.filter((p) => p.locked || (!scoring(p.seat) && p.seat !== "BN"));
  const fixedIds = new Set(fixed.map((p) => p.id));
  const free = input.players.filter((p) => !fixedIds.has(p.id));
  const held: Record<string, number> = {};
  let startsUsed = 0, inningsUsed = 0;
  for (const p of fixed) {
    if (!scoring(p.seat)) continue;
    held[p.seat] = (held[p.seat] ?? 0) + 1;
    if (p.plays) { startsUsed += p.starts ?? 0; inningsUsed += p.innings ?? 0; }
  }
  const inst: string[] = [];
  for (const k of activeKeys(custom)) for (let i = 0; i < capacityOf(input.slots, k, custom) - (held[k] ?? 0); i++) inst.push(k);

  // The order: players with a game first, then by value, the current starter on a tie, then id.
  const options: Option[] = [];
  for (const p of free) {
    if (p.pitchValue != null) { options.push({ p, side: "H", value: worth(p, "H") }, { p, side: "P", value: worth(p, "P") }); }
    else options.push({ p, side: "any", value: worth(p, "any") });
  }
  options.sort((a, b) => Number(b.p.plays) - Number(a.p.plays)
    || (Math.abs(b.value - a.value) > EPS ? b.value - a.value : 0)
    || Number(scoring(b.p.seat)) - Number(scoring(a.p.seat))
    || byId(a.p.id, b.p.id)
    || (a.side === "P" ? 1 : 0) - (b.side === "P" ? 1 : 0));

  const allowFor = (list: readonly Option[]) => (i: number, slot: string) => list[i].side === "any" || (list[i].side === "P") === isPitcherSeat(slot, custom);
  const seatAll = (list: readonly Option[], initial?: (number | null)[]) => matchSeats(list.map((o) => o.p), inst, custom, { order: list.map((_, i) => i), allow: allowFor(list), initial });
  const fits = (list: readonly Option[]) => seatAll(list).every((j) => j != null);

  const chosen: Option[] = [];
  const chosenIds = new Set<string>();
  const capped: Option[] = [];
  // The Active Roster Cap: the salary already on the active roster from the players who stay put.
  const budget = input.budget ?? null;
  let salaryUsed = budget ? fixed.filter((p) => !countsAsReserve(p.seat, budget.reserve)).reduce((a, p) => a + budget.salaryOf(p.id), 0) : 0;
  const priced = (p: OptimizerPlayer) => !!budget && salaryUsed + budget.salaryOf(p.id) > budget.cap + EPS;
  for (const o of options) {
    if (chosenIds.has(o.p.id) || chosen.length >= inst.length) continue;
    const gs = o.p.plays ? o.p.starts ?? 0 : 0, ip = o.p.plays ? o.p.innings ?? 0 : 0;
    const over = (caps.startsLeft != null && gs > EPS && startsUsed + gs > caps.startsLeft + EPS)
      || (caps.inningsLeft != null && ip > EPS && inningsUsed + ip > caps.inningsLeft + EPS);
    if (over) { if (!capped.some((c) => c.p.id === o.p.id)) capped.push(o); continue; }
    if (priced(o.p)) continue;
    const next = [...chosen, o];
    if (!fits(next)) continue;
    chosen.push(o); chosenIds.add(o.p.id); startsUsed += gs; inningsUsed += ip;
    if (budget) salaryUsed += budget.salaryOf(o.p.id);
  }

  // Seat the chosen set, each keeping the starting spot he holds where the others allow it.
  const taken = new Set<number>();
  const initial = chosen.map((o) => {
    if (!scoring(o.p.seat)) return null;
    const j = inst.findIndex((k, idx) => k === o.p.seat && !taken.has(idx));
    if (j < 0) return null;
    taken.add(j);
    return j;
  });
  const placed = seatAll(chosen, initial);
  const seatOf = new Map<string, number>();
  chosen.forEach((o, i) => { if (placed[i] != null) seatOf.set(o.p.id, placed[i]!); });

  // Minimum Starters per Spot: shift chosen players (and bring in capped pitchers) to fill each listed spot's minimum.
  const required = new Set<number>();
  for (const [slot, want] of Object.entries(input.minActive ?? {})) {
    let need = Math.max(0, Number(want) - (held[slot] ?? 0));
    for (let j = 0; j < inst.length && need > 0; j++) if (inst[j] === slot) { required.add(j); need--; }
  }
  const sideOf = new Map<string, Side>(chosen.map((o) => [o.p.id, o.side]));
  const canSit = (p: OptimizerPlayer, side: Side, j: number) => matchSeats([p], [inst[j]], custom, { allow: () => side === "any" || (side === "P") === isPitcherSeat(inst[j], custom) })[0] != null;
  for (const r of Array.from(required).sort((a, b) => a - b)) {
    if (Array.from(seatOf.values()).includes(r)) continue;
    // Breadth-first over seats, from the open required seat: a seat is filled by a capped pitcher (done), by a chosen
    // player whose seat is not required (done, his old seat opens), or by one in a required seat, which then needs
    // filling in turn. `via` keeps, for each required seat in the search, its player and the seat he would move into.
    const via = new Map<number, { id: string; into: number }>();
    const queue: number[] = [r];
    const seen = new Set<number>([r]);
    let last: { id: string; into: number; filler?: Option } | null = null;
    while (queue.length && !last) {
      const x = queue.shift()!;
      const filler = capped.find((c) => !chosenIds.has(c.p.id) && !priced(c.p) && canSit(c.p, c.side, x));
      if (filler) { last = { id: filler.p.id, into: x, filler }; break; }
      for (const [id, y] of Array.from(seatOf.entries()).sort(([a], [b]) => byId(a, b))) {
        if (seen.has(y)) continue;
        const o = chosen.find((c) => c.p.id === id)!;
        if (!canSit(o.p, sideOf.get(id) ?? "any", x)) continue;
        if (!required.has(y)) { last = { id, into: x }; break; }
        seen.add(y); via.set(y, { id, into: x }); queue.push(y);
      }
    }
    if (!last) continue;
    // The chain from the last player back to r: each moves into the seat the one before him leaves.
    const steps: { id: string; into: number; filler?: Option }[] = [last];
    for (let x = last.into; x !== r; ) { const v = via.get(x)!; steps.push(v); x = v.into; }
    for (const s of steps) {
      seatOf.set(s.id, s.into);
      if (s.filler) { chosen.push(s.filler); chosenIds.add(s.id); sideOf.set(s.id, s.filler.side); if (budget) salaryUsed += budget.salaryOf(s.id); }
    }
  }

  const seat: Record<string, string> = {};
  for (const p of fixed) seat[p.id] = p.seat;
  for (const p of free) { const j = seatOf.get(p.id); seat[p.id] = j != null ? inst[j] : "BN"; }

  const moves = free.filter((p) => seat[p.id] !== p.seat).map((p) => ({ playerId: p.id, from: p.seat, to: seat[p.id] }));
  const seatOrder = (s: string) => { const i = activeKeys(custom).indexOf(s as any); return i < 0 ? -1 : i; };
  moves.sort((a, b) => Number(scoring(a.to)) - Number(scoring(b.to)) || seatOrder(a.to) - seatOrder(b.to) || byId(a.playerId, b.playerId));

  const total = (seats: Record<string, string>) => input.players.reduce((n, p) => (scoring(seats[p.id] ?? "") ? n + worth(p, p.pitchValue != null && isPitcherSeat(seats[p.id], custom) ? "P" : "H") : n), 0);
  const nowSeats = Object.fromEntries(input.players.map((p) => [p.id, p.seat]));
  const count: Record<string, number> = {};
  for (const s of Object.values(seat)) if (scoring(s)) count[s] = (count[s] ?? 0) + 1;
  const shortfalls = minActiveShortfalls({ roster: { minActive: { ...(input.minActive ?? {}) } } }, count);
  return {
    seat, moves, before: cents(total(nowSeats)), after: cents(total(seat)),
    capped: capped.filter((c) => !chosenIds.has(c.p.id)).map((c) => c.p.id).filter((id, i, a) => a.indexOf(id) === i).sort(byId),
    shortfalls,
  };
}

/**
 * A category league's scorer for one period (the weighting above): each category's addition from a line, against the
 * period's team line (`lines` added up: the active roster's projected lines, an idle player's empty), divided by that
 * category's spread (standard deviation) across `lines`; lower-is-better categories count the other way. A category
 * nobody moves weighs nothing.
 */
export function categoryScorer(lines: readonly StatLine[], cats: readonly string[], ctx?: ScoringContext | null): (line: StatLine) => number {
  const base = sumStatLines([...lines]);
  const add = (cat: string, line: StatLine): number => {
    const before = categoryValue(cat, base, ctx), after = categoryValue(cat, sumStatLines([base, line]), ctx);
    if (before == null || after == null || !Number.isFinite(before) || !Number.isFinite(after)) return 0;
    return isLowerBetter(cat, ctx) ? before - after : after - before;
  };
  const spread = new Map<string, number>();
  for (const c of cats) {
    const xs = lines.map((l) => add(c, l));
    if (!xs.length) continue;
    const mean = xs.reduce((n, x) => n + x, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((n, x) => n + (x - mean) ** 2, 0) / xs.length);
    if (sd > EPS) spread.set(c, sd);
  }
  return (line) => {
    let s = 0;
    for (const [c, sd] of Array.from(spread.entries())) s += add(c, line) / sd;
    return cents(s);
  };
}

// ── The words Optimize Lineup prints (the website's sheet and the apps read these) ─────────────────────────────────

export const OPTIMIZE_TITLE = "Optimize Lineup";
/** How the pick is made, ready to print under the moves. */
export function optimizeMethodLine(kind: "points" | "categories"): string {
  return kind === "points"
    ? "Starts the players Frank projects for the most points, keeping every position rule. A player with a game always starts ahead of one without."
    : "Scores each player on what his projected line adds to your team in each category, with every category weighted the same, keeping every position rule. A player with a game always starts ahead of one without.";
}
/** The line when the lineup already is the best one. */
export function optimizeNoMovesLine(weekly: boolean): string {
  return `Your lineup is already the best one Frank projects for this ${weekly ? "week" : "day"}.`;
}
/** Why there is nothing to optimize, by reason code. */
export const OPTIMIZE_REASON_LINES: Readonly<Record<string, string>> = {
  no_lineup: "This league has no lineup to set.",
  no_slots: "The commissioner has not set roster slots yet.",
  best_ball: "Best ball picks your best lineup every day on its own, so there is nothing to set.",
  past_day: "That day is over. Optimize Lineup sets today and the days ahead.",
  no_projections: "Frank has no projections for this period yet, so there is nothing to optimize.",
};
/** A capped pitcher's note. */
export const OPTIMIZE_CAPPED_LINE = "Left on the bench: his start or innings would pass the league's cap for this period.";
/** One line per Minimum Starters per Spot still short. */
export const optimizeShortfallLines = (s: readonly MinActiveShortfall[]): string[] => s.map(minActiveLine);
