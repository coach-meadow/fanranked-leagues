import type { TakeShare } from "./odds";

/**
 * Live Draft's planning cards: Your Pick Plan, Between Your Picks and Who Takes Him.
 * Pure: the room hands in each candidate's Pick Impact gain and his odds (odds.ts survivalTable / takeShares) and
 * renders what comes back. No new model: the odds are the Mock Draft Machine's, with the league's own managers'
 * tendencies when the room has them (priors.ts).
 */

/** One candidate: his Pick Impact gain (pickImpact.ts / formatImpact.ts `pointsGain`) and the chance he is still on
 *  the board at each of your next picks (1 for a pick you are on the clock for). */
export interface PlanOption {
  playerId: string;
  gain: number;
  /** odds[i]: survival to picks[i]. */
  odds: readonly number[];
}

export interface PlanSlot {
  overall: number;
  playerId: string;
  /** Chance he is there at that pick (0..1). */
  odds: number;
}

export interface PickPlan {
  first: PlanSlot;
  /** Who to take at the pick after, when you have one. */
  second: PlanSlot | null;
  /** The next best at the first pick, if the target goes first. */
  backup: PlanSlot | null;
  /** True when the plan waits on a bigger gain because he should last to the second pick. */
  waits: boolean;
}

const pos = (x: number) => (x > 0 ? x : 0);

/**
 * The pair for your next two picks with the most expected gain: odds at the pick times the gain, summed. The second
 * pick's gain is measured before the first, which is close enough to rank pairs (the gains overlap only when both
 * players feed the same categories). `picks` are your next overalls in order; options keep the caller's order on
 * ties. Null when nothing is left to plan.
 */
export function pickPlan(options: readonly PlanOption[], picks: readonly number[]): PickPlan | null {
  if (!options.length || !picks.length) return null;
  const ev = (o: PlanOption, k: number) => (o.odds[k] ?? 0) * pos(o.gain);
  let bestA = 0;
  let bestB = -1;
  let best = -Infinity;
  for (let a = 0; a < options.length; a++) {
    if (picks.length < 2) {
      const s = ev(options[a], 0);
      if (s > best) { best = s; bestA = a; }
      continue;
    }
    for (let b = 0; b < options.length; b++) {
      if (b === a) continue;
      const s = ev(options[a], 0) + ev(options[b], 1);
      if (s > best) { best = s; bestA = a; bestB = b; }
    }
  }
  const slot = (i: number, k: number): PlanSlot => ({ overall: picks[k], playerId: options[i].playerId, odds: options[i].odds[k] ?? 0 });
  let backup = -1;
  for (let i = 0; i < options.length; i++) {
    if (i === bestA || i === bestB) continue;
    if (backup < 0 || ev(options[i], 0) > ev(options[backup], 0)) backup = i;
  }
  return {
    first: slot(bestA, 0),
    second: bestB >= 0 ? slot(bestB, 1) : null,
    backup: backup >= 0 ? slot(backup, 0) : null,
    waits: bestB >= 0 && options[bestB].gain > options[bestA].gain,
  };
}

/** How likely a board plan's target must be to still be there (boardPickPlan): more likely than not. */
export const BOARD_PLAN_BAR = 0.5;

/**
 * A board plan's candidates (Live Draft in a first-year or supplemental draft, which has no Pick Impact): your queue,
 * then for each of your next picks the players the board puts around it. The k-th best player left is the board's
 * guess for the pick k picks away, so the plan weighs players who may still be there, not the top of a board that
 * will be gone first. `boardOrder` is best first;
 * `picksAway[i]` is how many picks come before your i-th pick (0 when you are on the clock). Board order out.
 */
export function boardPlanCandidates(boardOrder: readonly string[], queue: readonly string[], picksAway: readonly number[], before = 2, after = 6): string[] {
  const place = new Map(boardOrder.map((id, i) => [id, i]));
  const ids = new Set(queue.filter((id) => place.has(id)));
  for (const k of picksAway) for (const id of boardOrder.slice(Math.max(0, k - before), k + after)) ids.add(id);
  return [...ids].sort((a, b) => place.get(a)! - place.get(b)!);
}

/**
 * Your Pick Plan by the board alone (a first-year or supplemental draft): at each of your next picks, the best player
 * on the board who is more likely than not to be there (the likeliest when nobody is), never the same player twice.
 * The backup is the next best likely one at the first pick. `options` come in board order; gains are not read.
 */
export function boardPickPlan(options: readonly Pick<PlanOption, "playerId" | "odds">[], picks: readonly number[], bar = BOARD_PLAN_BAR): PickPlan | null {
  if (!options.length || !picks.length) return null;
  const used = new Set<number>();
  const odds = (i: number, k: number) => options[i].odds[k] ?? 0;
  const choose = (k: number): number => {
    let pick = options.findIndex((_, i) => !used.has(i) && odds(i, k) >= bar);
    if (pick < 0) {
      for (let i = 0; i < options.length; i++) if (!used.has(i) && (pick < 0 || odds(i, k) > odds(pick, k))) pick = i;
    }
    if (pick >= 0) used.add(pick);
    return pick;
  };
  const first = choose(0);
  if (first < 0) return null;
  const second = picks.length > 1 ? choose(1) : -1;
  const backup = options.findIndex((_, i) => !used.has(i) && odds(i, 0) >= bar);
  const slot = (i: number, k: number): PlanSlot => ({ overall: picks[k], playerId: options[i].playerId, odds: odds(i, k) });
  return {
    first: slot(first, 0),
    second: second >= 0 ? slot(second, 1) : null,
    backup: backup >= 0 ? slot(backup, 0) : null,
    waits: false,
  };
}

export interface BetweenRow {
  overall: number;
  teamIndex: number;
  /** The likeliest of your candidates to go at this pick, most likely first. */
  takes: { playerId: string; probability: number }[];
}

/**
 * The other managers' picks before yours, each with which of your candidates they are likeliest to take
 * (takeShares per candidate, regrouped by pick). Rows where no candidate reaches `minShare` drop out.
 */
export function betweenPicks(
  candidates: readonly { playerId: string; shares: readonly TakeShare[] }[],
  opts: { minShare?: number; perRow?: number; maxRows?: number } = {},
): BetweenRow[] {
  const minShare = opts.minShare ?? 0.05;
  const perRow = opts.perRow ?? 2;
  const maxRows = opts.maxRows ?? 6;
  const rows = new Map<number, BetweenRow>();
  for (const c of candidates) {
    for (const s of c.shares) {
      let row = rows.get(s.overall);
      if (!row) { row = { overall: s.overall, teamIndex: s.teamIndex, takes: [] }; rows.set(s.overall, row); }
      row.takes.push({ playerId: c.playerId, probability: s.probability });
    }
  }
  return Array.from(rows.values())
    .sort((a, b) => a.overall - b.overall)
    .map((r) => ({ ...r, takes: r.takes.filter((t) => t.probability >= minShare).sort((a, b) => b.probability - a.probability).slice(0, perRow) }))
    .filter((r) => r.takes.length > 0)
    .slice(0, maxRows);
}

/** Who takes one player before your pick: the managers likeliest to, summed per team (a team can pick twice at the
 *  turn), and the chance he lasts. */
export function whoTakes(
  shares: readonly TakeShare[],
  survival: number,
  n = 3,
): { teams: { teamIndex: number; probability: number }[]; survival: number } {
  const byTeam = new Map<number, number>();
  for (const s of shares) byTeam.set(s.teamIndex, (byTeam.get(s.teamIndex) ?? 0) + s.probability);
  const teams = Array.from(byTeam, ([teamIndex, probability]) => ({ teamIndex, probability }))
    .filter((t) => t.probability > 0)
    .sort((a, b) => b.probability - a.probability || a.teamIndex - b.teamIndex)
    .slice(0, n);
  return { teams, survival };
}

// ---------------------------------------------------------------------------
// The Live Draft room's plan. The old
// plan above weighed the six best players by Pick Impact, none of whom reach a pick 23 picks away, so it named a
// player at "1% there". This one looks only at players with a real chance to be there.

/** How likely a player must be to still be there for the live plan to count on him: more likely than not. */
export const LIKELY_BAR = 0.5;

/** One player still on the board: his value in the league's own metric (Pick Impact `pointsGain`: points added in a
 *  points league, roto points gained in a category league), his position, and his odds at each of your next picks. */
export interface LikelyOption {
  playerId: string;
  value: number;
  position: string;
  /** odds[i]: the chance he is there at your i-th next pick (odds.ts survivalTable). */
  odds: readonly number[];
}

export interface LikelySlot {
  overall: number;
  playerId: string;
  odds: number;
  value: number;
}

export interface LikelyPlan {
  /** On the clock: the best value left. Null when you are not on the clock. */
  now: { playerId: string; value: number } | null;
  /** One per next pick, in order: the best value among players at `bar` or better there (the likeliest when nobody
   *  clears it), never a player already planned. */
  slots: LikelySlot[];
  /** The next best players at `bar` or better at your first next pick, after the planned ones. */
  backups: { playerId: string; odds: number; value: number }[];
}

/**
 * Your Pick Plan in the Live Draft room. `options` are the players on the board; `picks` your next overalls after the
 * current pick, matching each option's `odds`. On the clock, `now` is the best value left and the slots plan the picks
 * after it. Starred players need no special case: they are on the board like everyone else.
 */
export function likelyPlan(
  options: readonly LikelyOption[],
  picks: readonly number[],
  onClock: boolean,
  opts: { bar?: number; backups?: number; revalue?: (planned: readonly string[]) => ReadonlyMap<string, number> | null } = {},
): LikelyPlan {
  const bar = opts.bar ?? LIKELY_BAR;
  const sortByValue = (list: readonly LikelyOption[]) => [...list].sort((a, b) => b.value - a.value || a.playerId.localeCompare(b.playerId));
  const byValue = sortByValue(options);
  const used = new Set<string>();
  let now: LikelyPlan["now"] = null;
  if (onClock && byValue.length) {
    now = { playerId: byValue[0].playerId, value: byValue[0].value };
    used.add(now.playerId);
  }
  // With `revalue`, each later pick is valued as if the players planned before it were already yours (a best ball
  // league, where a second catcher adds far less than the first).
  const valuedAfter = (): LikelyOption[] => {
    const v = opts.revalue && used.size ? opts.revalue([...used]) : null;
    return v ? sortByValue(options.map((o) => ({ ...o, value: v.get(o.playerId) ?? o.value }))) : byValue;
  };
  const at = (o: LikelyOption, k: number) => o.odds[k] ?? 0;
  const slots: LikelySlot[] = [];
  let firstPool = byValue;
  picks.forEach((overall, k) => {
    const pool = valuedAfter();
    if (k === 0) firstPool = pool;
    const open = pool.filter((o) => !used.has(o.playerId));
    const pick = open.find((o) => at(o, k) >= bar)
      ?? open.reduce<LikelyOption | null>((best, o) => (!best || at(o, k) > at(best, k) ? o : best), null);
    if (!pick) return;
    used.add(pick.playerId);
    slots.push({ overall, playerId: pick.playerId, odds: at(pick, k), value: pick.value });
  });
  const backups = picks.length
    ? firstPool.filter((o) => !used.has(o.playerId) && at(o, 0) >= bar).slice(0, opts.backups ?? 3).map((o) => ({ playerId: o.playerId, odds: at(o, 0), value: o.value }))
    : [];
  return { now, slots, backups };
}

export interface GoneRow {
  playerId: string;
  /** His chance to be there at your next pick. */
  odds: number;
  value: number;
  /** His value minus the best player at his position likely there at your next pick (his whole value when nobody at
   *  his position is): what waiting costs. */
  waitCost: number;
  /** That best likely player at his position, if any. */
  alternative: string | null;
}

/**
 * Gone Before Your Pick: players worth more than your plan's next pick who are unlikely to last to it, best first,
 * with what waiting costs at their position. `exclude` drops players the plan already takes now.
 */
export function goneBefore(
  options: readonly LikelyOption[],
  plan: Pick<LikelyPlan, "now" | "slots">,
  opts: { bar?: number; limit?: number } = {},
): GoneRow[] {
  const bar = opts.bar ?? LIKELY_BAR;
  const target = plan.slots[0];
  if (!target) return [];
  const byValue = [...options].sort((a, b) => b.value - a.value || a.playerId.localeCompare(b.playerId));
  const likelyBest = new Map<string, LikelyOption>();
  for (const o of byValue) if ((o.odds[0] ?? 0) >= bar && !likelyBest.has(o.position)) likelyBest.set(o.position, o);
  return byValue
    .filter((o) => o.playerId !== plan.now?.playerId && (o.odds[0] ?? 0) < bar && o.value > target.value)
    .slice(0, opts.limit ?? 6)
    .map((o) => {
      const alt = likelyBest.get(o.position) ?? null;
      return { playerId: o.playerId, odds: o.odds[0] ?? 0, value: o.value, waitCost: alt ? o.value - alt.value : o.value, alternative: alt?.playerId ?? null };
    });
}

export interface ValueTier {
  tier: number;
  /** His place at his position by value, 1 = best. */
  positionRank: number;
}

/**
 * Tiers by the league's own value, per position (the Live Draft room's Tier column; the mock room's tiers are market
 * ADP gaps, tiers.ts). Within a position, best value first, a new tier starts where the drop from the player above is
 * more than `gapShare` of his value and at least `minGapShare` of the board's top value, or after `maxSize` players.
 * The relative floor keeps one rule for points (hundreds) and roto points gained (single digits).
 */
export function valueTiers(
  rows: readonly { playerId: string; position: string; value: number }[],
  opts: { gapShare?: number; minGapShare?: number; maxSize?: number } = {},
): Map<string, ValueTier> {
  const gapShare = opts.gapShare ?? 0.06;
  const minGapShare = opts.minGapShare ?? 0.025;
  const maxSize = opts.maxSize ?? 8;
  const top = rows.reduce((m, r) => Math.max(m, Math.abs(r.value)), 0);
  const floor = minGapShare * top;
  const byPos = new Map<string, { playerId: string; value: number }[]>();
  for (const r of rows) {
    const list = byPos.get(r.position) ?? [];
    list.push(r);
    byPos.set(r.position, list);
  }
  const out = new Map<string, ValueTier>();
  for (const list of byPos.values()) {
    list.sort((a, b) => b.value - a.value || a.playerId.localeCompare(b.playerId));
    let tier = 1;
    let size = 0;
    list.forEach((r, i) => {
      if (i > 0) {
        const prev = list[i - 1];
        if (prev.value - r.value > Math.max(floor, gapShare * Math.abs(prev.value)) || size >= maxSize) {
          tier++;
          size = 0;
        }
      }
      size++;
      out.set(r.playerId, { tier, positionRank: i + 1 });
    });
  }
  return out;
}
