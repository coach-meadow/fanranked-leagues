/**
 * How each My Team view reads in the framed roster table, the one place for a view's desktop look: which
 * views carry the totals strip, the day's game and the period row, the words beside Hitters and Pitchers, in the head and
 * right of the periods, what the "i" says where the registry's note does not fit, and shorter column heads. The columns
 * and the numbers stay the registry's (teamViews.ts); without a frame a view reads as it does there. Pure.
 */
import { BOARD_KEY } from "@shared/hosted/teamViewBoard";
import { SCHEDULE_AVG, SCHEDULE_GAMES } from "@shared/hosted/teamViewSchedule";
import { OWN_KEY } from "@shared/hosted/teamViewOwnership";
import { fmtIsoDay } from "@shared/hosted/etTime";
import { TOP_RANK } from "./TeamViewCellPlain";
import { STATCAST_BOTH, type TeamPeriod, type TeamViewDef, type ViewColumn, type ViewMeta } from "./teamViews";

type Meta = ViewMeta | null | undefined;

export interface FramedView {
  /** The period's totals over the roster: only your own team's Stats in a category league. Everywhere else the green Total row has them. */
  strip: boolean;
  /** The day's game; a view of a season has no use for it, and its columns need the room. */
  game: boolean;
  /** A full projected season prints whole numbers. */
  whole: boolean;
  /** The least room a stat column takes, where its text is wider than a number: Trends' Recent Form chart spans two. */
  statMin?: number;
  /** The numbers are the season's, so no day to step through beside the periods. */
  wholeSeason: boolean;
  /** One period: its row only shows while the page is on another day (the way back to today). */
  onePeriod: boolean;
  /** Columns no player has a number in are left out (Splits), and a day's column keeps its place (Schedule). */
  held: boolean;
  /** Shorter column heads, by key. */
  heads?: Record<string, string>;
  /** Columns with a width of their own, by key: a long head on one line, air beside a range, room for a day's pitcher names. */
  widths?: Record<string, number>;
  /** Beside a side's name: undefined keeps the day's play count, null shows nothing. */
  note: (side: "H" | "P") => string | null | undefined;
}

export function framedView(view: TeamViewDef, period: TeamPeriod, { points = false, rival = false }: { points?: boolean; rival?: boolean } = {}): FramedView {
  const proj = period.range.kind === "proj" ? period.range.proj : null;
  const key = view.key;
  const note = (side: "H" | "P"): string | null | undefined => {
    switch (key) {
      case "stats": case "sched": return undefined;
      case "pergame": return side === "H" ? "Per game played" : "Per start or appearance";
      case "splits": case "trends": return period.label;
      case "proj": return proj === "next" ? `Projected, full season ${period.label}` : `Projected, ${period.label.toLowerCase()}`;
      default: return null;
    }
  };
  return {
    strip: key === "stats" && !points && !rival,
    game: !["statcast", "proj", "z", "ranks"].includes(key) && view.cells?.game !== false,
    statMin: key === "trends" ? 59 : undefined,
    whole: proj === "next" || proj === "ros",
    wholeSeason: key === "splits" || key === "statcast",
    onePeriod: key === "board" || key === "own",
    held: key === "splits" || key === "sched",
    heads: key === "own" ? { [OWN_KEY.move7]: "7-Day", [OWN_KEY.move30]: "30-Day" } : undefined,
    widths: key === "board" ? { [BOARD_KEY.move]: 88, [BOARD_KEY.range]: 92 } : key === "sched" ? { [SCHEDULE_GAMES]: 52, [SCHEDULE_AVG]: 52 } : undefined,
    note,
  };
}

/** The view's columns with its own shorter heads and widths. */
export const framedColumns = (cols: ViewColumn[], look: FramedView): ViewColumn[] =>
  (look.heads || look.widths ? cols.map((c) => ({ ...c, label: look.heads?.[c.key] ?? c.label, w: look.widths?.[c.key] ?? c.w })) : cols);

/** Muted words in the head, before the lineup and trade buttons. */
export const framedRight = (view: TeamViewDef, meta: Meta): string | undefined =>
  (view.key === "board" ? `Staff Board${meta?.valueSeason ? `, ${meta.valueSeason} $ to date` : ""}` : undefined);

/** The words right of the periods: the registry's dates, with a comma where it joins two facts. */
export function framedDates(view: TeamViewDef, period: TeamPeriod, dates: string, meta: Meta): string {
  if (view.key === "trends" && dates && meta?.season) return `${dates.split(" Compared to ")[0]}, change from the season`;
  if (view.key === "ranks") return dates.replace(" · ", ", ").replace("Hitters, ", "hitters and ").replace("Pitchers Ranked", "pitchers ranked");
  if (period.range.kind === "proj" && period.range.proj === "next") return "Full season";
  return dates.replace(" · ", ", ");
}

/** Statcast opens on its values with their percentiles; every other view keeps the registry's order. */
export function framedPeriods(view: TeamViewDef, periods: readonly TeamPeriod[]): TeamPeriod[] {
  if (view.key !== "statcast") return [...periods];
  const both = periods.filter((p) => p.key === STATCAST_BOTH).map((p) => ({ ...p, label: "Values and Percentiles" }));
  return [...both, ...periods.filter((p) => p.key !== STATCAST_BOTH)];
}

/** What the "i" says for a view the frame draws its own way; null keeps the registry's note. */
export function framedNote(view: TeamViewDef, period: TeamPeriod, meta: Meta): string | null {
  switch (view.key) {
    case "splits": return "Hitters against that pitcher hand, pitchers against that batter hand. A stat MLB does not split is left out.";
    case "statcast": return "Baseball Savant. Percentiles are among qualified players, and 100 is best. The green cells are the best fifth of the league and the red cells the worst fifth, darker toward the ends.";
    case "sched": return period.key === "rate" ? null : "Home or road, the opponent and its probable starter with his hand. Starts, in green, are your pitcher's own starts.";
    case "board": return `Staff board: board rank, dynasty and redraft ranks, the 30-day move and the range across sources. $ Earned is ${meta?.valueSeason ? `the ${meta.valueSeason}` : "this season's"} value to date in this league's ${meta?.points ? "scoring" : "categories"}. The Total row adds the starters.`;
    case "ranks": return `Rank among every MLB player in the window, with the top ${TOP_RANK} in green. Overall ranks by ${meta?.points ? "points" : "the Z-Score total"}.`;
    case "own": return `Share of leagues that roster the player on Yahoo, ESPN and Fantrax, and how it moved over 7 and 30 days. Started is ESPN's share of leagues starting him.${meta?.asOf ? ` As of ${fmtIsoDay(meta.asOf)}.` : ""}`;
    default: return null;
  }
}
