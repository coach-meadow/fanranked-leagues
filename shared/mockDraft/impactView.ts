/**
 * Pick Impact and the odds as the league draft room words them. Pure. Every
 * number comes worked out (shared/mockDraft/pickImpact.ts, formatImpact.ts, odds.ts via useLeagueImpact); this module
 * only prints it. Moved here from client/src/components/draft/room/impactView.ts unchanged, so the app's
 * draft help (server/mobile/appDraftHelpViews.ts) prints the same words.
 */
import {
  biggestJumps, formatCategoryValue, formatGain, formatMetric, impactLabels, ordinal,
  type CategoryImpact, type ImpactMetric, type ImpactSummary, type PickImpactRow,
} from "./pickImpact";
import { pickLabel } from "./tiers";
import type { DraftState } from "./types";
import { oddsPct } from "./oddsView";

/** A value the room does not have ("-", as the stats table prints one). */
export const NO_VALUE = "-";

/** The odds column's header: "At 4.10", the pick in round and slot. */
export const atPickLabel = (state: DraftState, overall: number): string => `At ${pickLabel(state, overall)}`;

/** A row's Impact cell: "+12.5", "-1"; "-" with no projection line. The iPhone app's `impact.text` reads this
 *  (server/mobile), so its form stays as the app shipped with it. */
export const impactText = (row: PickImpactRow | null | undefined): string => (row ? formatGain(row.pointsGain) : NO_VALUE);

/** An odds cell: "31%" (oddsPct: never 0 or 100); "-" when there is none. */
export const oddsText = (p: number | null | undefined): string => (p == null ? NO_VALUE : `${oddsPct(p)}%`);

/** What the Impact column counts, for its header's title ("Roto Pts gained if you draft him"). */
export const impactTitle = (metric: ImpactMetric): string => `${impactLabels(metric).gain} gained if you draft him`;

/** The odds column's title. */
export const nextOddsTitle = (state: DraftState, overall: number): string => `Chance he is still there at your next pick, ${pickLabel(state, overall)}`;

/** The pick after that one's odds column, on hover. */
export const afterOddsTitle = (state: DraftState, overall: number): string => `Chance he is still there at your pick after that, ${pickLabel(state, overall)}`;

const moved = (before: number, after: number) => (before === after ? ordinal(after) : `${ordinal(before)} → ${ordinal(after)}`);

/** Where the pick moves your finish: "Finish 5th → 3rd" ("Pts Rank 4th" in a points league). */
export function finishPhrase(row: PickImpactRow): string {
  return `${impactLabels(row.metric).finish} ${moved(row.finishBefore, row.finishAfter)}`;
}

/** The Best Options line beside the gain: "Roto Pts · Finish 5th → 3rd" ("Proj Pts · Pts Rank 4th", "Cat Wins · ..."). */
export function finishLine(row: PickImpactRow): string {
  return `${impactLabels(row.metric).gain} · ${finishPhrase(row)}`;
}

/** "Biggest jumps: HR 5th → 3rd, R 6th → 4th" (biggestJumps); null when no category moves up. */
export function jumpsLine(row: PickImpactRow): string | null {
  const jumps = biggestJumps(row);
  return jumps.length ? `Biggest jumps: ${jumps.map((c) => `${c.label} ${moved(c.rankBefore, c.rankAfter)}`).join(", ")}` : null;
}

/** A rank in the Pick Impact tab: where you land, and whether that moves you up. */
export interface RankCell { text: string; up: boolean }

/**
 * A category cell in the Pick Impact tab (Option B): your rank after the pick, green when it moves you up. "-" on a side
 * you have drafted nobody on, unless he would be the first there (then his landing rank); the room shows no rank on an
 * empty side.
 */
export function rankCell(c: CategoryImpact): RankCell {
  if (!c.draftedAfter) return { text: NO_VALUE, up: false };
  return { text: ordinal(c.rankAfter), up: c.drafted && c.rankAfter < c.rankBefore };
}

/** The tab's Your Team Now row: where you stand in a category today. */
export const rankNow = (c: CategoryImpact): string => (c.drafted ? ordinal(c.rankBefore) : NO_VALUE);

/** The tab's Finish cell: where the pick puts you. */
export const finishCell = (row: PickImpactRow): RankCell => ({ text: ordinal(row.finishAfter), up: row.finishAfter < row.finishBefore });

/** The Your Team Now row's Finish cell. */
export const finishNow = (row: PickImpactRow): string => ordinal(row.finishBefore);

/**
 * The Category Meter (the rail's Categories tab, the phone's My Team tab): where your team stands now, read from the
 * Pick Impact baseline's own `before` (useLeagueImpact), so its ranks are the ones every Pick Impact row starts from.
 * Category leagues only (roto and H2H Categories); a points league has no categories to meter.
 */
export interface CategoryMeter {
  /** "Rank of 12": the tab's note. */
  note: string;
  sides: { side: CategoryImpact["side"]; label: string; rows: MeterRow[] }[];
  /** The last row: your Roto Pts (Cat Wins in H2H Categories) and where they finish you; null before your first pick. */
  standing: MeterRow | null;
  /** The line under the table: what the totals and ranks count. */
  foot: string;
}

/** One meter row: "HR", your drafted players' total ("118"), your rank in the room ("5th"). */
export interface MeterRow { key: string; label: string; total: string; rank: string }

const SIDE_LABEL: Record<CategoryImpact["side"], string> = { hitting: "Hitting", pitching: "Pitching" };

/**
 * The meter from where you stand (`now`, the baseline's `before`). A category's total counts only the players you have
 * drafted; its rank counts an open starting seat at replacement level, as Pick Impact does. On a side you have drafted
 * nobody on, both read "-". Null with no categories.
 */
export function categoryMeter(now: ImpactSummary): CategoryMeter | null {
  if (!now.cats.length) return null;
  const sides = (["hitting", "pitching"] as const).flatMap((side) => {
    const rows = now.cats.filter((c) => c.side === side).map((c) => ({
      key: c.key, label: c.label,
      total: c.drafted ? formatCategoryValue(c.valueBefore, c) : NO_VALUE,
      rank: c.drafted ? ordinal(c.rankBefore) : NO_VALUE,
    }));
    return rows.length ? [{ side, label: SIDE_LABEL[side], rows }] : [];
  });
  const any = now.cats.some((c) => c.drafted);
  const all = now.cats.every((c) => c.drafted);
  const gain = impactLabels(now.metric).gain;
  const foot = `Your Team totals the players you have drafted. Rank is your place among ${now.teams} teams, with a replacement-level player in each open starting slot, as in Pick Impact.`;
  return {
    note: `Rank of ${now.teams}`,
    sides,
    standing: any ? { key: "standing", label: gain, total: formatMetric(now.pointsBefore, now.metric), rank: ordinal(now.finishBefore) } : null,
    foot: all ? foot : `${foot} Hitting and pitching each show once you draft a player there.`,
  };
}

/** His odds at your next pick, as a card reads them: "Back at 4.10" and "6%". */
export interface NextOdds { state: DraftState; overall: number; p: number | null | undefined }

/** A card's odds label: "Back at 4.10", your next pick in round and slot. */
export const backAtLabel = (state: DraftState, overall: number): string => `Back at ${pickLabel(state, overall)}`;

const backAt = (odds: NextOdds | null) => (odds && odds.p != null ? { label: backAtLabel(odds.state, odds.overall), odds: oddsText(odds.p) } : null);

/** The player card's Pick Impact (room/RoomPlayerCard.tsx): the gain as a tile ("+12.5" over "Roto Pts", "Finish 5th →
 *  3rd" under), the odds as a tile ("6%" over "Back at 4.10"), then the biggest jumps. */
export interface CardImpact {
  gain: { value: string; label: string; sub: string } | null;
  back: { label: string; odds: string } | null;
  jumps: string | null;
}

/** The player card's Pick Impact and odds, in the cards' own words (either may be missing). Null with neither. */
export function cardImpact(row: PickImpactRow | null | undefined, odds: NextOdds | null): CardImpact | null {
  const back = backAt(odds);
  if (!row && !back) return null;
  return {
    gain: row ? { value: formatGain(row.pointsGain), label: impactLabels(row.metric).gain, sub: finishPhrase(row) } : null,
    back,
    jumps: row ? jumpsLine(row) : null,
  };
}

/** Available players the mock room's Command Center scans for the top gains (board order), on top of the rows it shows
 *  and the queue; the app's mock help scans the same. */
export const IMPACT_SCAN = 400;

/** Players the Pick Impact tab lists from the board's biggest gains, after your queue (impactCandidates). */
export const LEAGUE_TAB_TOP = 12;

/** The Pick Impact tab's note over its table: category leagues read ranks, a points league its points. */
export function impactTabNote(categories: boolean, teams: number): string {
  return categories
    ? `Your rank of ${teams} in each category after the pick. Green moves you up. Your queue and the biggest gains, best first.`
    : `The projected points each pick adds and your rank of ${teams} after it. Your queue and the biggest gains on the board, best first.`;
}
