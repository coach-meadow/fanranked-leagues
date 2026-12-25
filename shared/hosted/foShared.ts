/**
 * What the keeper and the dynasty Front Office share: the strip of dates over the page, the tiles,
 * a team's rank among the league's teams, and the dot strips that place every team on one line. Pure; the two pages'
 * sums (foKeeper.ts, foDynasty.ts) call these so both rank and place teams the same way.
 */
import { keyDates, type KeyDateUses, type LeagueCalendar } from "./calendar";
import { fmtIsoDay } from "./etTime";
import { ordinal } from "./ordinal";

/** A date over the page: "Keeper Deadline", "Mon, Mar 1", "9 days". */
export interface FoDate { key: string; label: string; iso: string; day: string; /** "9 days", "today"; null once it has passed. */ away: string | null }
/** A tile: a figure over its Title Case label and a line of detail. */
export interface FoTile {
  key: string; value: string; label: string; sub: string | null;
  /** The label where nothing else goes with the figure (the desktop's navy strip): "In the Minors"; the best player's is his name. */
  short: string;
}
/** One measure across the league: each team a dot at its real total. */
export interface FoStrip {
  key: string; label: string;
  /** The picked team's figure and where it ranks: "$141", "3rd most of 16". */
  value: string; rank: string | null;
  /** The ends of the line: "$96 PRO", "CYC $231". */
  lo: string; hi: string;
  /** `me` the picked team, `was` where it stood before a what-if, `two` the other team in a trade. */
  dots: { at: number; mark: "team" | "me" | "was" | "two" }[];
}

const awayText = (days: number): string | null => (days < 0 ? null : days === 0 ? "today" : days === 1 ? "1 day" : `${days} days`);

/**
 * The dates the page leads with, soonest first, from the league's own key dates (calendar.keyDates, so a league that
 * does not use a date does not list it): `keys` in the order of the calendar, each with its day and how far off it is.
 * A date that has passed is left out. `labels` renames one ("Draft" to "Auction Draft" or "Rookie Draft").
 */
export function foDates(cal: Required<LeagueCalendar>, today: string, uses: KeyDateUses, keys: readonly string[], labels: Readonly<Record<string, string>> = {}): FoDate[] {
  return keyDates(cal, today, uses)
    .filter((k) => keys.includes(k.key) && !k.past)
    .map((k) => ({ key: k.key, label: labels[k.key] ?? k.label, iso: k.date, day: fmtIsoDay(k.date), away: awayText(k.daysAway) }));
}

/** A team's place among `values`: 1 is the most (or the least with `low`); teams with the same figure share the better place. Null without a figure. */
export function foRank(values: readonly (number | null | undefined)[], i: number, low = false): number | null {
  const v = values[i];
  if (v == null || !Number.isFinite(v)) return null;
  let n = 1;
  for (const o of values) if (o != null && Number.isFinite(o) && (low ? o < v - 1e-9 : o > v + 1e-9)) n++;
  return n;
}

/** "3rd most", "1st best"; "" without a rank. */
export const foRankLine = (rank: number | null, word: string) => (rank == null ? "" : `${ordinal(rank)} ${word}`);

export interface FoStripInput {
  key: string; label: string; word: string;
  fmt: (n: number) => string;
  /** Every team's figure, as it stands now (after a what-if, the picked team's and its partner's new figures). */
  teams: readonly { abbr: string; value: number | null }[];
  /** The picked team's index, its figure before a what-if, and its trade partner's index once a trade is in. */
  me: number; was?: number | null; two?: number | null;
  /** The least is the best (an age). */
  low?: boolean;
}

/** One dot strip; null when the picked team has no figure. */
export function foStrip(x: FoStripInput): FoStrip | null {
  const mine = x.teams[x.me]?.value;
  if (mine == null || !Number.isFinite(mine)) return null;
  const field = x.teams.map((t, i) => ({ ...t, i })).filter((t): t is { abbr: string; value: number; i: number } => t.value != null && Number.isFinite(t.value));
  const lo = field.reduce((a, t) => (t.value < a.value ? t : a));
  const hi = field.reduce((a, t) => (t.value > a.value ? t : a));
  const moved = x.was != null && Number.isFinite(x.was) && Math.abs(x.was - mine) > 0.04;
  const rank = foRank(x.teams.map((t) => t.value), x.me, x.low);
  return {
    key: x.key, label: x.label, value: x.fmt(mine), rank: rank == null ? null : `${ordinal(rank)} ${x.word} of ${field.length}`,
    lo: `${x.fmt(lo.value)} ${lo.abbr}`, hi: `${hi.abbr} ${x.fmt(hi.value)}`,
    dots: [
      ...field.filter((t) => t.i !== x.me && t.i !== x.two).map((t) => ({ at: t.value, mark: "team" as const })),
      ...(x.two != null && x.teams[x.two]?.value != null ? [{ at: x.teams[x.two].value!, mark: "two" as const }] : []),
      ...(moved ? [{ at: x.was!, mark: "was" as const }] : []),
      { at: mine, mark: "me" as const },
    ],
  };
}
