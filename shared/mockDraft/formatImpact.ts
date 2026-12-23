/**
 * Mock Draft Machine room: Pick Impact and the Category Meter for every P1
 * scoring format, beside the standard 5x5 roto math in
 * `pickImpact.ts`. Pure and RNG-free.
 *
 * Same question, same rows: what does drafting him do to my projected
 * standings? Each team's roster is its drafted players' projected lines plus
 * a replacement-level line in every open starting seat (`roomLines`,
 * `replacementFill`), here in ledger keys (`projectedLedgerLine`) so the
 * baseball scoring owner scores them. Every standing comes from
 * `formatStandings` (scoring.ts over shared/hosted/scoringFormats.ts), the
 * same function the saved-draft recap uses; this module adds no scoring math.
 *
 * - Roto with custom categories: the league's categories, rank after per
 *   category, roto points gained, projected finish.
 * - H2H Categories: rank after per category, expected weekly category wins
 *   (win share against the room times the category count) in place of roto
 *   points; finish ranks on those wins.
 *
 * While starting seats are still to be drafted, the two category formats count
 * each category by how likely the team finishes ahead of each other team
 * (expectedRanks.ts), not by a plain rank over rosters that are mostly
 * replacement lines. With nothing left to draft the owner's standings stand
 * as they are.
 * - H2H Points and Total Points: no category columns; projected points added,
 *   the team's projected points, and its rank on them.
 */
import { projectedLedgerLine } from "../hosted/ledgerLines";
import { derivedStat, sumStatLines, type StatLine } from "../hosted/scoringFormats";
import {
  formatCategories, formatStandings, formatStandingsAfter, formatStandingsBase, isCategoryFormat, isStandardScoring,
  type FormatCategory, type FormatStanding, type FormatStandingsBase, type MockScoring,
} from "./scoring";
import { projectedFinish, ROTO_5X5 } from "./standings";
import { expectedAfter, expectedRank, expectedRoom, type ExpectedRoom } from "./expectedRanks";
import {
  baselinePoints, draftedOnSide, impactBaseline, pickImpact, replacementFill, roomLines, seatSpread, toDraftAfter,
  type CategoryImpact, type ImpactBaseline, type ImpactMetric, type ImpactSummary, type PickImpactRow, type PlayerLines, type ProjectionBook,
  type ReplacementFill, type SideLines,
} from "./pickImpact";
import type { DraftState } from "./types";

/** The book in ledger keys (AB, H, OUTS, K_P, ER, ...), side by side. */
export function ledgerBook(book: ProjectionBook): Map<string, PlayerLines> {
  const out = new Map<string, PlayerLines>();
  for (const [id, l] of book) {
    const lines: PlayerLines = {};
    if (l.hitter) lines.hitter = projectedLedgerLine(l.hitter, "H");
    if (l.pitcher) lines.pitcher = projectedLedgerLine(l.pitcher, "P");
    out.set(id, lines);
  }
  return out;
}

export function impactMetricOf(scoring: MockScoring): ImpactMetric {
  return scoring.format === "roto" ? "roto" : scoring.format === "h2h_cats" ? "catWins" : "points";
}

export interface FormatImpactBaseline {
  scoring: MockScoring;
  metric: ImpactMetric;
  cats: FormatCategory[];
  teams: number;
  me: number;
  /** The user's drafted lines summed per side (replacement lines not included). */
  mineSum: { hitters: StatLine; pitchers: StatLine };
  mineOpen: { hitters: number; pitchers: number };
  fill: ReplacementFill | null;
  /** Each team's summed ledger line, open seats filled, ready for one-team changes. */
  room: FormatStandingsBase;
  /** Standings by team index. */
  standings: FormatStanding[];
  /** Every team's expected standing per category while seats are still to be drafted; null once none are (and in
   *  points formats), where `standings` is the whole answer. */
  expected: ExpectedRoom | null;
  before: ImpactSummary;
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const round2 = (x: number) => Math.round(x * 100) / 100;

const asLine = (l: PlayerLines["hitter"]) => l as StatLine;
const teamLine = (s: SideLines): StatLine => sumStatLines([...s.hitters.map(asLine), ...s.pitchers.map(asLine)]);

const times = (line: StatLine, k: number): StatLine => {
  const out: StatLine = {};
  for (const [key, v] of Object.entries(line)) out[key] = v * k;
  return out;
};

/** The user's team line with `own` added: his lines plus the drafted sums
 *  plus a replacement line in each open starting seat he does not take
 *  (the same seats as `mineWith`, summed once per side instead of per line). */
function mineLine(base: Pick<FormatImpactBaseline, "mineSum" | "mineOpen" | "fill">, own: PlayerLines): StatLine {
  const parts: StatLine[] = [base.mineSum.hitters, base.mineSum.pitchers];
  const seats = (fill: PlayerLines["hitter"] | null | undefined, open: number, takes: boolean) => {
    const k = open - (takes ? 1 : 0);
    if (fill && k > 0) parts.push(times(asLine(fill), k));
  };
  seats(base.fill?.hitter, base.mineOpen.hitters, !!own.hitter);
  seats(base.fill?.pitcher, base.mineOpen.pitchers, !!own.pitcher);
  if (own.hitter) parts.push(asLine(own.hitter));
  if (own.pitcher) parts.push(asLine(own.pitcher));
  return sumStatLines(parts);
}

/** A category's value over the user's drafted players on its side, plus
 *  `own` when previewing a pick (CategoryImpact.valueBefore / valueAfter). */
function draftedValue(mineSum: FormatImpactBaseline["mineSum"], key: string, side: CategoryImpact["side"], own: StatLine | null): number | null {
  const drafted = side === "hitting" ? mineSum.hitters : mineSum.pitchers;
  return derivedStat(key, own ? sumStatLines([drafted, own]) : drafted);
}

const byTeam = (rows: FormatStanding[]) => [...rows].sort((a, b) => a.teamIndex - b.teamIndex);

/** The number the room ranks on: roto points, expected weekly category wins, or projected points. */
function metricValue(s: FormatStanding, metric: ImpactMetric, catCount: number): number {
  if (metric === "catWins") return round2((s.winRate ?? 0) * catCount);
  return round1(s.points);
}

/** The same number from the teams each team is expected to finish ahead of, summed over the categories
 *  (expectedRanks.ts): roto points are a point per category plus those; a week's category wins are their share of the
 *  other teams. */
function expectedValue(ahead: number, metric: ImpactMetric, catCount: number, teams: number): number {
  if (metric === "catWins") return teams > 1 ? round2(ahead / (teams - 1)) : 0;
  return round1(catCount + ahead);
}

function summary(
  values: number[], base: Pick<FormatImpactBaseline, "metric" | "cats" | "me" | "teams">,
  cats: CategoryImpact[], before: { points: number; finish: number } | null,
): ImpactSummary {
  const points = values[base.me];
  const finish = projectedFinish(values, base.me);
  const pointsBefore = before ? before.points : points;
  const finishBefore = before ? before.finish : finish;
  return {
    metric: base.metric,
    cats,
    pointsBefore,
    pointsAfter: points,
    pointsGain: base.metric === "catWins" ? round2(points - pointsBefore) : round1(points - pointsBefore),
    finishBefore,
    finishAfter: finish,
    finishChange: finishBefore - finish,
    teams: base.teams,
  };
}

/** Per-team projected standings under the room's scoring format, as the room stands. */
export function formatImpactBaseline(
  state: DraftState,
  ledger: ProjectionBook,
  scoring: MockScoring,
  fill: ReplacementFill | null = null,
): FormatImpactBaseline {
  const room = roomLines(state, ledger, fill);
  const mineSum = { hitters: sumStatLines(room.mine.hitters.map(asLine)), pitchers: sumStatLines(room.mine.pitchers.map(asLine)) };
  const mine = { mineSum, mineOpen: room.mineOpen, fill };
  const standingsRoom = formatStandingsBase(room.filled.map((s, teamIndex) => ({
    teamIndex, line: teamIndex === room.me ? mineLine(mine, {}) : teamLine(s), missing: 0, total: 0,
  })), scoring);
  const standings = byTeam(formatStandings(standingsRoom.teams, scoring));
  const cats = isCategoryFormat(scoring.format) ? formatCategories(scoring) : [];
  const me = room.me;
  const mineRow = standings[me];
  const metric = impactMetricOf(scoring);
  const rest = fill ? {
    hitting: fill.hitter ? times(asLine(fill.hitter), Math.max(0, fill.hitterSeats - 1)) : {},
    pitching: fill.pitcher ? times(asLine(fill.pitcher), Math.max(0, fill.pitcherSeats - 1)) : {},
  } : null;
  const doubt = fill && rest && cats.length ? expectedRoom(cats.map((c) => ({
    values: standings.map((s) => s.totals[c.key] ?? null), lowerIsBetter: c.lowerIsBetter, side: c.side,
    spread: seatSpread(fill, c.side, c.key, (l) => derivedStat(c.key, sumStatLines([rest[c.side], asLine(l)]))),
  })), room.toDraft, me) : null;
  const expected = doubt && doubt.unsure.some(Boolean) ? doubt : null;
  const catRows: CategoryImpact[] = cats.map((c, i) => {
    const rank = expected?.unsure[i] ? expectedRank(expected.ahead[i][me], state.config.teams) : mineRow.catRanks?.[c.key] ?? 1;
    const value = draftedValue(mineSum, c.key, c.side, null);
    const drafted = draftedOnSide(room.mineSeated, c.side);
    return {
      key: c.key, label: c.label, side: c.side, lowerIsBetter: c.lowerIsBetter, rate: c.rate, digits: c.digits,
      rankBefore: rank, rankAfter: rank, rankChange: 0, valueBefore: value, valueAfter: value, added: null, touched: false,
      drafted, draftedAfter: drafted,
    };
  });
  const base = { metric, cats, me, teams: state.config.teams };
  const made = { ...base, ...mine, scoring, room: standingsRoom, standings, expected };
  return { ...made, before: summary(formatValues(made), base, catRows, null) };
}

/** Every team's number in the room's metric, by team index: the expected one while seats are still to be drafted. */
function formatValues(base: Pick<FormatImpactBaseline, "metric" | "cats" | "teams" | "standings" | "expected">): number[] {
  return base.expected
    ? base.expected.total.map((t) => expectedValue(t, base.metric, base.cats.length, base.teams))
    : base.standings.map((s) => metricValue(s, base.metric, base.cats.length));
}

/** What drafting `playerId` does to the user's projected standings under the
 *  room's format. Null when he has no projection line. */
export function formatImpact(base: FormatImpactBaseline, ledger: ProjectionBook, playerId: string): PickImpactRow | null {
  const own = ledger.get(playerId);
  if (!own || (!own.hitter && !own.pitcher)) return null;
  const standings = byTeam(formatStandingsAfter(base.room, base.me, mineLine(base, own)));
  const mineRow = standings[base.me];
  const touched = (side: CategoryImpact["side"]) => !!(side === "hitting" ? own.hitter : own.pitcher);
  const after = base.expected && expectedAfter(
    base.expected,
    base.cats.map((c) => (touched(c.side) ? mineRow.totals[c.key] ?? null : undefined)),
    toDraftAfter(base.expected.open[base.me], own),
  );
  const cats: CategoryImpact[] = base.before.cats.map((prev, i) => {
    const line = prev.side === "hitting" ? own.hitter : own.pitcher;
    if (!line) return { ...prev };
    const rankAfter = after?.unsure[i] ? expectedRank(after.mine[i], base.teams) : mineRow.catRanks?.[prev.key] ?? prev.rankBefore;
    const ownValue = derivedStat(prev.key, asLine(line));
    const added = prev.rate ? null : ownValue;
    return {
      ...prev,
      rankAfter,
      rankChange: prev.rankBefore - rankAfter,
      valueAfter: draftedValue(base.mineSum, prev.key, prev.side, asLine(line)),
      added: added == null ? null : added,
      own: ownValue ?? null,
      touched: true,
      draftedAfter: true,
    };
  });
  const b = base.before;
  const values = after
    ? after.total.map((t) => expectedValue(t, base.metric, base.cats.length, base.teams))
    : standings.map((s) => metricValue(s, base.metric, base.cats.length));
  return { playerId, ...summary(values, base, cats, { points: b.pointsBefore, finish: b.finishBefore }) };
}

// ---------------------------------------------------------------------------
// The room's one entry point: standard 5x5 drafts keep pickImpact.ts exactly;
// every other format reads the ledger book through formatImpact.

export interface RoomImpactModel {
  /** Value lines (standard 5x5) or ledger lines (every other format). */
  book: ProjectionBook;
  fill: ReplacementFill | null;
  /** Null for standard 5x5 roto. */
  scoring: MockScoring | null;
}

export type RoomImpactBaseline = ImpactBaseline | FormatImpactBaseline;

/** The book and replacement fill for a room's league shape and scoring. Null
 *  without projections. */
export function roomImpactModel(
  book: ProjectionBook,
  dollars: ReadonlyMap<string, number>,
  config: Pick<DraftState["config"], "teams" | "slots" | "scoring">,
): RoomImpactModel | null {
  if (!book.size) return null;
  const scoring = isStandardScoring(config.scoring) ? null : config.scoring!;
  const b = scoring ? ledgerBook(book) : book;
  return { book: b, fill: replacementFill(b, dollars, config), scoring };
}

export function roomImpactBaseline(state: DraftState, model: RoomImpactModel): RoomImpactBaseline {
  return model.scoring
    ? formatImpactBaseline(state, model.book, model.scoring, model.fill)
    : impactBaseline(state, model.book, ROTO_5X5, model.fill);
}

/** Impact rows for many ids, keyed by id (ids without a line are absent). */
export function roomImpactTable(base: RoomImpactBaseline, model: RoomImpactModel, ids: readonly string[]): Map<string, PickImpactRow> {
  const out = new Map<string, PickImpactRow>();
  for (const id of ids) {
    const row = "scoring" in base ? formatImpact(base, model.book, id) : pickImpact(base, model.book, id);
    if (row) out.set(id, row);
  }
  return out;
}

/** One team's line in the room's projected standings: its points in the room's metric and its finish (ties share a
 *  place, as in Pick Impact). */
export interface RoomStandingRow {
  teamIndex: number;
  points: number;
  finish: number;
}

/**
 * Every team's projected points and finish from the same baseline the room's Pick Impact reads, best first (team
 * order breaks ties). The draft recap's Projected Standings, so the recap and the room tell the same story.
 */
export function roomStandings(base: RoomImpactBaseline): RoomStandingRow[] {
  const points = "scoring" in base ? formatValues(base) : baselinePoints(base);
  return points
    .map((p, t) => ({ teamIndex: t, points: p, finish: projectedFinish(points, t) }))
    .sort((a, b) => b.points - a.points || a.teamIndex - b.teamIndex);
}
