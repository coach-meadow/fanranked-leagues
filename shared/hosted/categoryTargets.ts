/**
 * Roto category targeting with win probability (dynasty build plan 6.5).
 * Pure: from the league's per-category lines (value and roto points per
 * team) and how much season is left, say where a team can gain a point
 * cheaply (push), where it must defend (hold), where it is out of reach
 * (punt) and where it is safe; and from the points table, each team's
 * odds of finishing first.
 */
import { INVERTED_CATS, rotoLineValue, rotoSharedRanks, statShort, type RotoCategoryLine } from "./scoringFormats";
import { fmtCatValue } from "./numberFormats";
import { STAT_BY_KEY } from "./statCatalog";
import { ordinal } from "./ordinal";

export type TargetLabel = "push" | "hold" | "punt" | "safe" | "even";
/** The one-word call a category gets, as the table prints it. */
export const TARGET_CALL_LABELS: Record<TargetLabel, string> = { push: "Push", hold: "Hold", punt: "Let go", safe: "Safe", even: "Steady" };
export interface CategoryTarget {
  cat: string;
  value: number | null;
  rank: number;
  points: number;
  /** Value needed to pass the team one place up (null at the top). */
  gapUp: number | null;
  /** Value the team one place down needs to pass you (null at the bottom). */
  cushion: number | null;
  /** Both in the category's own units, signed the way the category reads. */
  label: TargetLabel;
  line: string;
}

/** A category's "reach": how much of a swing is realistic with the season share left. */
function reach(cat: string, myValue: number | null, remaining: number): number {
  const r = Math.max(0.05, Math.min(1, remaining));
  if (["AVG", "OBP", "SLG", "OPS"].includes(cat)) return 0.012 * r + 0.002;
  if (cat === "ERA") return 0.35 * r + 0.05;
  if (cat === "WHIP") return 0.06 * r + 0.01;
  if (cat === "K9") return 0.5 * r + 0.1;
  // Any other rate the catalog lists: a three-place rate or a percentage swings like AVG, a two-place rate like ERA. A best
  // ratio (K/BB with no walks, Infinity) keeps the reach it always had.
  const format = Number.isFinite(myValue ?? 0) ? STAT_BY_KEY.get(cat)?.format : undefined;
  if (format === "rate3" || format === "pct") return 0.012 * r + 0.002;
  if (format === "rate2") return 0.35 * r + 0.05;
  // Counting stats: a fifth of the current total over the remaining share, at least a couple.
  return Math.max(2, Math.abs(myValue ?? 0) * 0.2 * r);
}

// A best ratio (categoryValue's Infinity for KBB and BB_PER_K) makes a gap of Infinity or NaN. Those print as they
// always did ("Infinity", "NaN"); fmtCatValue would print "-", and that change is its own PR.
const fmt = (cat: string, v: number) => (Number.isFinite(v) ? fmtCatValue(v, cat) : String(v));

/** A category's teams with a value, best first; a best ratio that came through JSON (`best`) reads as Infinity again. */
const bestFirst = (rows: readonly RotoCategoryLine[], inverted: boolean): RotoCategoryLine[] =>
  rows.map((r) => ({ ...r, value: rotoLineValue(r) })).filter((r) => r.value != null)
    // Two best ratios hold their order (Infinity - Infinity is NaN).
    .sort((a, b) => (a.value === b.value ? 0 : inverted ? (a.value as number) - (b.value as number) : (b.value as number) - (a.value as number)));

/**
 * `lowerWins` is the league's direction (custom categories, lowerIsBetter); the default set when omitted. `catName` names
 * a category in a line: pass the league's (statShort with its scoring context) so a custom category reads as its own
 * label; the default is the stat catalog's short name, never the key.
 */
export function categoryTargets(lines: Record<string, RotoCategoryLine[]>, me: string, names: (id: string) => string, remaining: number, lowerWins: (cat: string) => boolean = (c) => INVERTED_CATS.has(c), catName: (cat: string) => string = (c) => statShort(c)): CategoryTarget[] {
  const out: CategoryTarget[] = [];
  for (const [cat, rows] of Object.entries(lines)) {
    const name = catName(cat);
    const inverted = lowerWins(cat);
    const ranked = bestFirst(rows, inverted);
    const idx = ranked.findIndex((r) => r.franchiseId === me);
    const mine = ranked[idx] ?? rows.find((r) => r.franchiseId === me);
    if (!mine) continue;
    if (idx < 0 || mine.value == null) { out.push({ cat, value: null, rank: ranked.length + 1, points: mine.points, gapUp: null, cushion: null, label: "even", line: `${name}: nothing on the board yet.` }); continue; }
    const up = idx > 0 ? ranked[idx - 1] : null;
    const down = idx < ranked.length - 1 ? ranked[idx + 1] : null;
    const gapUp = up ? Math.abs((up.value as number) - (mine.value as number)) : null;
    const cushion = down ? Math.abs((mine.value as number) - (down.value as number)) : null;
    const rch = reach(cat, mine.value, remaining);
    let label: TargetLabel;
    if (idx === 0) label = cushion != null && cushion <= rch ? "hold" : "safe";
    else if (gapUp != null && gapUp <= rch) label = cushion != null && cushion <= rch * 0.5 ? "hold" : "push";
    else if (idx >= ranked.length - 2 && gapUp != null && gapUp > rch * 2) label = "punt";
    else if (cushion != null && cushion <= rch * 0.5) label = "hold";
    else label = "even";
    const place = ordinal(idx + 1);
    const line = label === "push" ? `${name}: ${fmt(cat, gapUp as number)} behind ${names(up!.franchiseId)} for a point (${place}).`
      : label === "hold" ? `${name}: ${names(down ? down.franchiseId : up!.franchiseId)} is ${fmt(cat, (down ? cushion : gapUp) as number)} away (${place}); defend it.`
      : label === "punt" ? `${name}: ${fmt(cat, gapUp as number)} out of reach (${place}); spend elsewhere.`
      : label === "safe" ? `${name}: leading by ${fmt(cat, cushion ?? 0)}.`
      : `${name}: ${place}, ${gapUp != null ? `${fmt(cat, gapUp)} to the next point` : "steady"}.`;
    out.push({ cat, value: mine.value, rank: idx + 1, points: mine.points, gapUp, cushion, label, line });
  }
  const order: Record<TargetLabel, number> = { push: 0, hold: 1, even: 2, punt: 3, safe: 4 };
  return out.sort((a, b) => order[a.label] - order[b.label] || a.rank - b.rank);
}

/** The three views of the desktop League tab's Category Targets: a point within reach, a point another team could take, and the rest. */
export type TargetView = "push" | "hold" | "safe";
export const targetView = (label: TargetLabel): TargetView => (label === "push" || label === "hold" ? label : "safe");

export interface TargetBar { franchiseId: string; value: number; /** 0 for the worst total in the league, 1 for the best. */ share: number }
export interface TargetChart {
  /** Every team with a total, best first. */ bars: TargetBar[];
  /** The team's place, ties sharing the better one (null with no total yet). */ rank: number | null;
  /** The one team the call is about: the one to pass, or the one behind. Null when there is neither. */
  rival: { franchiseId: string; side: "pass" | "ahead"; gap: number } | null;
}

/** One target as a small bar chart: every team's total in the category, and the team it is measured against. */
export function targetChart(target: Pick<CategoryTarget, "cat" | "label" | "gapUp" | "cushion">, rows: readonly RotoCategoryLine[], me: string, inverted: boolean): TargetChart {
  const ranked = bestFirst(rows, inverted);
  const finite = ranked.map((r) => r.value as number).filter(Number.isFinite);
  const lo = Math.min(...finite), hi = Math.max(...finite);
  const share = (v: number) => {
    if (!Number.isFinite(v)) return (v > 0) !== inverted ? 1 : 0;
    const at = hi > lo ? (v - lo) / (hi - lo) : 1;
    return inverted && hi > lo ? 1 - at : at;
  };
  const idx = ranked.findIndex((r) => r.franchiseId === me);
  const up = idx > 0 ? ranked[idx - 1] : null, down = idx >= 0 ? ranked[idx + 1] ?? null : null;
  // A best ratio's gap (Infinity) is no number to chase.
  const pass = up && Number.isFinite(target.gapUp ?? NaN) ? { franchiseId: up.franchiseId, side: "pass" as const, gap: target.gapUp as number } : null;
  const ahead = down && Number.isFinite(target.cushion ?? NaN) ? { franchiseId: down.franchiseId, side: "ahead" as const, gap: target.cushion as number } : null;
  const chasing = target.label === "push" || target.label === "punt";
  return {
    bars: ranked.map((r) => ({ franchiseId: r.franchiseId, value: r.value as number, share: share(r.value as number) })),
    rank: idx < 0 ? null : rotoSharedRanks({ [target.cat]: [...rows] }, [target.cat]).get(target.cat)?.get(me)?.rank ?? null,
    rival: chasing ? pass ?? ahead : ahead ?? pass,
  };
}

/** The Streamers read's line: the categories a team's targets push and let go, each named by `catName` (the league's
 *  label, never the key: Dec 9 2026, "pushing KPCT" for K%). Moved from server/hosted/fun/streams.ts. */
export function streamsNeedsLine(push: readonly string[], punt: readonly string[], catName: (cat: string) => string): string {
  const pushing = push.map(catName), letting = punt.map(catName);
  return `Ranked by your category needs${pushing.length ? `: pushing ${pushing.join(", ")}` : ""}${letting.length ? `${pushing.length ? ";" : ":"} letting ${letting.join(", ")} go` : ""}.`;
}

export interface TitleOdds { franchiseId: string; points: number; odds: number; place: number }

/** The targets read's one line: the team's title odds and place, then the categories to push, hold and let go, each
 *  named by `catName` (the league's label, never the key; moved from server/hosted/categoryTargets.ts, Dec 9 2026). */
export function targetsLine(targets: readonly CategoryTarget[], mine: Pick<TitleOdds, "odds" | "place"> | null, catName: (cat: string) => string): string {
  const named = (label: TargetLabel) => targets.filter((t) => t.label === label).map((t) => catName(t.cat));
  const pushes = named("push"), holds = named("hold"), punts = named("punt");
  return `${mine ? `${mine.odds}% to win it, ${ordinal(mine.place)} today. ` : ""}${pushes.length ? `Push ${pushes.join(", ")}. ` : ""}${holds.length ? `Hold ${holds.join(", ")}. ` : ""}${punts.length ? `Let ${punts.join(", ")} go.` : ""}`.trim();
}

/**
 * Odds of finishing first from the roto points table: a softmax over the
 * points gap, scaled by how much season remains (a gap means less with a
 * long way to go) and the league's spread.
 */
export function titleOdds(totals: { franchiseId: string; points: number }[], remaining: number): TitleOdds[] {
  if (totals.length === 0) return [];
  const sorted = [...totals].sort((a, b) => b.points - a.points);
  const top = sorted[0].points;
  const spread = Math.max(1, (sorted[0].points - sorted[sorted.length - 1].points) / Math.max(1, sorted.length - 1));
  const r = Math.max(0.02, Math.min(1, remaining));
  // Temperature: with a full season left, a one-spread gap barely matters; with nothing left it is decisive.
  const temp = spread * (0.3 + 4 * r);
  const weights = sorted.map((t) => Math.exp((t.points - top) / temp));
  const sum = weights.reduce((a, b) => a + b, 0);
  return sorted.map((t, i) => ({ franchiseId: t.franchiseId, points: t.points, odds: Math.round((weights[i] / sum) * 1000) / 10, place: i + 1 }));
}

