/**
 * Lineup Grade: how close a team's seated lineup came to the
 * hindsight-best lineup from the same daily pool, and what the gap cost. Pure; server/hosted/optimalLineup.ts reads
 * the days and calls these.
 *
 * "Best" is the best ball engine's pick (rules.bestBallLineup) valued the way best ball values the league: by its
 * points weights in a points league, by production under the default points weights in a categories league
 * (dayLineups.bestBallValuer). One value per player-day keeps the pick a legal lineup and agrees with best ball on
 * what "best" means. What the gap cost is never read off that value: it replays the week's categories with the
 * league's own rule (scoringFormats.h2hCategories), so a cost is exactly the categories and matchups that changed.
 */
import { h2hCategories, sumStatLines, type H2HCategoryResult, type ScoringContext, type StatLine } from "./scoringFormats";
import { resolveRules } from "./rules";
import { beforeDraftState } from "./leaguePage";
import { fmtRecord, fmtStat, fmtTenths } from "./numberFormats";
import { andList } from "../words";

/**
 * Whether a dynasty League page offers the Lineup Grade modules: never in best ball, which seats itself, nor before
 * the draft, when there is no lineup to grade. The server's read (optimalLineup.lineupGradeApplies) has the last word.
 */
export function lineupGradeOffered(league: { state?: string | null; settings?: any }): boolean {
  return !resolveRules(league.settings?.rules).bestBall && !beforeDraftState(league.state);
}

/** Share of the best lineup's value the seated lineup got, 0 to 100, or null when the best lineup was worth nothing. */
export function lineupEfficiency(actual: number, optimal: number): number | null {
  if (!(optimal > 1e-9)) return null;
  return Math.round(Math.max(0, Math.min(1, actual / optimal)) * 1000) / 10;
}

/** What the best lineup had over the seated one. */
export const leftOnBench = (r: { actual: number; optimal: number }): number => Math.max(0, r.optimal - r.actual);

/** A line minus another, key by key (a starter's day taken out of the week). */
export function subtractLine(a: StatLine, b: StatLine): StatLine {
  return sumStatLines([a, Object.fromEntries(Object.entries(b).map(([k, v]) => [k, -v]))]);
}

/** One player on one day, as the grade reads him: his counted line, its value, and the side of the lineup he fills. */
export interface GradePlayer { id: string; line: StatLine; value: number; pitcher: boolean }

/** One day of a team's week: who the best lineup started that the team sat, and who the team started in their place. */
export interface GradeDay { date: string; sat: GradePlayer[]; started: GradePlayer[] }

export interface LineupMiss { date: string; sat: GradePlayer; started: GradePlayer; gap: number }

/**
 * The week's biggest miss: on one day, the best player the team sat against the weakest player it started instead on
 * the same side of the lineup (a hitter for a hitter, a pitcher for a pitcher), by the largest gap in value. Null
 * when the team never sat a better player. Ties go to the earlier day, then the lower ids.
 */
export function biggestMiss(days: readonly GradeDay[]): LineupMiss | null {
  let best: LineupMiss | null = null;
  const byId = (a: GradePlayer, b: GradePlayer) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const day of [...days].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    for (const pitcher of [false, true]) {
      const sat = day.sat.filter((p) => p.pitcher === pitcher).sort((a, b) => b.value - a.value || byId(a, b))[0];
      const started = day.started.filter((p) => p.pitcher === pitcher).sort((a, b) => a.value - b.value || byId(a, b))[0];
      if (!sat || !started) continue;
      const gap = sat.value - started.value;
      if (gap > 1e-9 && (!best || gap > best.gap + 1e-9)) best = { date: day.date, sat, started, gap };
    }
  }
  return best;
}

export interface Record3 { w: number; l: number; t: number }
const record = (r: H2HCategoryResult): Record3 => ({ w: r.wins, l: r.losses, t: r.ties });
/** A categories week is won by taking more categories than the other side. */
const won = (r: Record3) => r.w > r.l;

/** What a categories week's totals read against the other side, voids applied (minimumVoids). */
export interface WeekSides { mine: StatLine; opp: StatLine }
export type VoidsOf = (totals: StatLine) => readonly string[] | undefined;

function replay(mine: StatLine, opp: StatLine, cats: string[], ctx: ScoringContext | null | undefined, voidsOf: VoidsOf, opts?: { skipZeroZero?: boolean }): H2HCategoryResult {
  const a = voidsOf(mine), b = voidsOf(opp);
  return h2hCategories(mine, opp, cats, ctx, a || b ? { a, b } : undefined, opts);
}

export interface CategoryCost {
  /** The categories the team did not win that the other lineup wins, in league order, with both sides' values. */
  lost: { cat: string; mine: number | null; theirs: number | null; would: number | null }[];
  actual: Record3;
  would: Record3;
  /** The team lost or tied the week and the other lineup wins it. */
  flipped: boolean;
}

/** The week replayed with another lineup's totals in place of the team's: what it lost, and whether the week turns. */
export function categoryCost(week: WeekSides, otherMine: StatLine, cats: string[], ctx: ScoringContext | null | undefined, voidsOf: VoidsOf, opts?: { skipZeroZero?: boolean }): CategoryCost {
  const actual = replay(week.mine, week.opp, cats, ctx, voidsOf, opts);
  const would = replay(otherMine, week.opp, cats, ctx, voidsOf, opts);
  const lost = actual.perCategory.flatMap((c, i) => {
    const w = would.perCategory[i];
    return c.winner !== "a" && w.winner === "a" ? [{ cat: c.cat, mine: c.a, theirs: c.b, would: w.a }] : [];
  });
  const a = record(actual), b = record(would);
  return { lost, actual: a, would: b, flipped: !won(a) && won(b) };
}

/** The week with one day's swap made: the starter's line out, the benched player's line in. */
export function swappedWeek(mine: StatLine, miss: Pick<LineupMiss, "sat" | "started">): StatLine {
  return sumStatLines([subtractLine(mine, miss.started.line), miss.sat.line]);
}

export interface PointsCost { points: number; flipped: boolean }

/** A points week with more points on its side: whether they turn a loss or a tie into a win. */
export function pointsCost(mine: number, opp: number, more: number): PointsCost {
  const points = Math.round(Math.max(0, more) * 100) / 100;
  return { points, flipped: mine <= opp + 1e-9 && mine + points > opp + 1e-9 };
}

/**
 * Teams ranked by season efficiency, best first, 1-based; ties share a rank, and a team with no grade yet ranks
 * after every graded one.
 */
export function efficiencyRanks(rows: readonly { franchiseId: string; efficiency: number | null }[]): Map<string, number> {
  const graded = rows.filter((r) => r.efficiency != null).sort((a, b) => b.efficiency! - a.efficiency!);
  const out = new Map<string, number>();
  graded.forEach((r, i) => out.set(r.franchiseId, i > 0 && graded[i - 1].efficiency === r.efficiency ? out.get(graded[i - 1].franchiseId)! : i + 1));
  for (const r of rows) if (r.efficiency == null) out.set(r.franchiseId, graded.length + 1);
  return out;
}

// ── The words the Lineup Grade modules print (moved from client LineupGrade.tsx, Nov 15 2026, so the app reads them) ──

/** What a team's biggest miss cost: categories replayed against each opponent, or the points the swap would have added. */
export type MissCost = ({ kind: "categories" } & CategoryCost) | ({ kind: "points" } & PointsCost);

/** The Lineup Grade card before the team's first finished week. */
export const LINEUP_GRADE_PENDING = "Your grade fills in after your first finished week.";
/** The Lineup Grades table before any team has a grade. */
export const LINEUP_GRADES_PENDING = "Grades fill in after the first finished week.";
/** The card's line when no better player sat in the team's last finished week. */
export const noMissLine = (week: number | null | undefined): string => `No better player sat in Week ${week}.`;

/** A record that never breaks across lines at its hyphens. */
const unbroken = (r: Record3) => fmtRecord(r).replace(/-/g, "\u2011");

/** What the miss cost, as one or two sentences, with each category named by `name`. Null without a counted cost. */
export function missCostText(cost: MissCost | null | undefined, name: (cat: string) => string): string | null {
  const c = cost;
  if (!c) return null;
  if (c.kind === "points") return `That swap cost you ${fmtTenths(c.points)} points.${c.flipped ? " It would have won the week." : ""}`;
  if (!c.lost.length) return "That swap would not have changed a category.";
  const names = c.lost.map((l) => name(l.cat));
  const one = c.lost.length === 1 && c.lost[0].mine != null ? c.lost[0] : null;
  const list = andList(names);
  const week = `the week ended ${unbroken(c.actual)} instead of ${unbroken(c.would)}.`;
  if (one) return `That swap cost you ${list}. You lost it ${fmtStat(one.cat, one.mine)} to ${fmtStat(one.cat, one.theirs)}, so ${week}`;
  return `That swap cost you ${list}, and ${week}`;
}

/** A Lineup Grades column's heading, the full one and the phone's. */
export interface GradeColumn { label: string; short: string }
/** The table's cost and flipped columns: bench points in a points league, categories lost where the cost is counted. */
export function lineupGradeColumns(kind: "categories" | "points", costs: boolean): { cost: GradeColumn | null; flipped: GradeColumn | null } {
  const points = kind === "points";
  return {
    cost: points ? { label: "Points Left on the Bench", short: "Bench Pts" } : costs ? { label: "Categories Lost on the Bench", short: "Cats Lost" } : null,
    flipped: costs ? { label: "Matchups Flipped", short: "Flipped" } : null,
  };
}

/** How a grade is made, in one sentence. */
export const LINEUP_GRADE_HOW = "Each finished day, we rebuild every team's best lineup with hindsight from the players it could start that day, keeping the position rules.";
/** What the bars on the Lineup Grades screen count, a categories league having no points of its own. */
export const gradeBarNote = (kind: "categories" | "points"): string => `The whole bar is the best lineup's points${kind === "points" ? "" : ", counted with standard points weights"}. The gray end is what sat.`;
/** What the Lineup Grade card's percentages are, behind its "i". */
export const LINEUP_GRADE_READS = "The grade is how much of that lineup's production yours had. 100% means you started the best one. A dash is a day with nothing to grade.";

/** How the grades are made, ready to print under the table. */
export function lineupGradesNote(kind: "categories" | "points", costs: boolean): string {
  const what = kind === "points" ? "Points left on the bench are what that lineup would have added." : costs ? "A category is lost on the bench when the best lineup would have won it, and a matchup is flipped when the best lineup would have won the week." : "";
  return `${LINEUP_GRADE_HOW} ${what}`.trim();
}
