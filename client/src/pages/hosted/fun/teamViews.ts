/**
 * The desktop Team tab's views. This registry is the one place a view is declared: its key, label and group in the
 * views strip (TeamViewBar.tsx, which also names its icon), its periods, the note under the totals strip, the columns ahead of the league's categories, and
 * how it loads (each period's team-day query). A later view is one more entry here; the bar shows a group only
 * once it holds a built view.
 *
 * A cell view (Per Game, Z-Scores, Ranks; wave A, Oct 29 2026) asks team-day for `view=<key>` and draws its own
 * columns in both tables from each row's server cells (shared/hosted/teamViewCells.ts owns the numbers); its
 * `cells` entry names the columns and how each prints (TeamViewCell.tsx).
 *
 * Labels come from shared/hosted/teamDayRange.ts, the module the team-day route names its ranges with. The choice
 * of view and period is kept per league in this browser (try/catch), like the Players tab's Columns menu. Pure,
 * apart from that storage.
 */
import { STAT_SPANS, FIRST_PAST_SEASON, PROJ_PERIODS, teamDayRangeLabel, teamDaySpanParam, projPeriodTabLabel, type TeamDayRange } from "@shared/hosted/teamDayRange";
import { fmtIsoMonthDay, fmtIsoDay } from "@shared/hosted/etTime";
import { seasonFrame } from "@shared/hosted/calendar";
import type { TeamCellView } from "@shared/hosted/teamViewCells";
import { TEAM_CELL_COLUMNS, type ColumnContext, type ViewCellKind, type ViewColumn } from "@shared/hosted/teamViewColumns";
import { SPLIT_LABEL, SPLIT_OPTS, isHandSplit, type SplitOpt } from "@shared/hosted/teamViewSplits";
import { SCHEDULE_LABEL, SCHEDULE_OPTS } from "@shared/hosted/teamViewSchedule";
import { TEAM_LOG_VIEW } from "@shared/hosted/lineupLog";
import { catLabel, type LeadKey } from "./rosterRow";

export type TeamViewGroup = "season" | "ahead" | "value";

/** The bar's groups, in order, named for the question a manager is asking. */
export const TEAM_VIEW_GROUPS: readonly { key: TeamViewGroup; label: string }[] = [
  { key: "season", label: "This Season" },
  { key: "ahead", label: "Looking Ahead" },
  { key: "value", label: "Value" },
];

export interface TeamPeriod {
  /** Saved per view; stable across days ("7", "season", "2025", "ros"). */
  key: string;
  label: string;
  /** The lines the period reads, as the team-day route parses them. */
  range: TeamDayRange;
  /** An earlier season the period control lists in its Earlier Seasons menu, not as a tab (the Team Log's Yahoo seasons). */
  more?: boolean;
}

export interface PeriodContext {
  /** The date on view (YYYY-MM-DD). Past seasons count back from its year. */
  date: string;
  onToday: boolean;
  /** The seasons the league played on Yahoo (team-day `logSeasons` on the Team Log): the Team Log lists each one. */
  logSeasons?: readonly number[];
}

export interface NoteContext {
  /** A dynasty league that scores by day: a range's totals add up each day's starters (team-day `regular`). */
  regular: boolean;
  /** The Team Log on a season the league played on Yahoo (team-day `log.source`). */
  logSource?: "yahoo";
  /** The Team Log's Not in Your Lineup side is on. */
  logOut?: boolean;
  /** A cell view's server meta (team-day `view.meta`): the Z-Scores pool, how many Ranks ranked. */
  meta?: ViewMeta | null;
  /** The Players tab: a page of players, not a roster, so no totals strip, no Total row and no "your". */
  pool?: boolean;
}

export type { ViewCellKind, ViewColumn };

/** A side's columns as the grid counts them: a column that spans two takes two places, the second never matched. */
export function columnKeys(cols: readonly ViewColumn[]): string[] {
  return cols.flatMap((c) => [c.key, ...Array.from({ length: Math.max(0, (c.span ?? 1) - 1) }, (_, i) => `${c.key}~${i}`)]);
}

/** What team-day says about a cell view beside its cells (server/hosted/fun/teamViewCells.ts). */
export interface ViewMeta {
  pool?: { hitters: number; pitchers: number };
  teams?: number;
  points?: boolean;
  /** The rate categories and the playing time each is weighted by. */
  rates?: { cat: string; by: "ab" | "pa" | "ip" }[];
  ranked?: { H: number; P: number };
  /** Splits, Trends and Statcast: the season the lines read. Trends: the Recent Form window's first day. */
  season?: number;
  since?: string;
  /** Schedule: the seven days (YYYY-MM-DD), and the starters' games in them by side. */
  days?: string[];
  starterGames?: { H: number; P: number };
  /** Board: the season $ Earned describes. */
  valueSeason?: number;
  /** Ownership: the latest capture day the shares read. */
  asOf?: string | null;
}

export interface TeamViewDef {
  key: string;
  label: string;
  group: TeamViewGroup;
  periods: (ctx: PeriodContext) => TeamPeriod[];
  /** One line under the totals strip saying what the cells are. */
  note: (period: TeamPeriod, ctx: NoteContext) => string;
  /** The columns ahead of the league's categories, hitters and pitchers. */
  lead: { H: LeadKey[]; P: LeadKey[] };
  /** Projected numbers print to the tenth (H/AB whole); actual lines as the ledger counts them. */
  projected: boolean;
  /** How the view loads: what a period adds to the team-day query. */
  query: (period: TeamPeriod) => string;
  /**
   * A cell view: the columns that replace the scored line in both tables (the strip keeps `lead` and the
   * categories), by side, from the league's categories; `total` draws the Total row from the server's totals.
   */
  cells?: {
    view: TeamCellView;
    columns: (side: "H" | "P", cats: readonly string[], points: boolean, ctx?: ColumnContext) => ViewColumn[];
    total: boolean;
    minWidth?: number;
    /** Schedule drops the Game column for its day columns. */
    game?: boolean;
    /** The Total row's label ("Starters Playing"). */
    totalLabel?: string;
  };
  /** The Bebas header over the stat columns, where it is not the period's name (Schedule: "Next Seven Days"). */
  spanLabel?: (period: TeamPeriod) => string;
  /** The line beside a table's title in place of the day's play count (Schedule: "60 starter games"). */
  headLine?: (side: "H" | "P", meta: ViewMeta | null | undefined) => string | null;
  /** What sits beside the period control: the period's dates, plus what the view adds (Ranks: how many it ranked). */
  dates?: (text: string, meta: ViewMeta | null | undefined) => string;
  /** The Team Log: its own tables (TeamLogTable.tsx) from team-day's `log` in place of the roster. */
  log?: boolean;
  /** Keeper Value: its own table (KeeperValue.tsx) from GET /keeper-outlook in place of the day view. */
  keeper?: boolean;
}

/** A range as the team-day query asks for it: "" for the day, "&span=14", "&span=2025", "&proj=n7". */
export function teamDayQuery(range: TeamDayRange): string {
  if (range.kind === "proj") return `&proj=${range.proj}`;
  const span = teamDaySpanParam(range);
  return span && span !== "1" ? `&span=${span}` : "";
}

/** A one-day period (Today, or projected Today) has no date range beside the period control. */
export const isOneDay = (range: TeamDayRange) => (range.kind === "stats" && range.span === 1) || (range.kind === "proj" && range.proj === "today");

/** Next season's projection ("2027") is a whole season its label already names, so it has no date range either. */
const isNextSeason = (range: TeamDayRange) => range.kind === "proj" && range.proj === "next";

/** How many seasons before the date's the Stats view offers. */
export const PAST_SEASONS = 2;

function statsPeriod(range: TeamDayRange, ctx: PeriodContext): TeamPeriod {
  return { key: teamDaySpanParam(range) ?? "1", label: teamDayRangeLabel(range, { onToday: ctx.onToday, seasonYear: Number(ctx.date.slice(0, 4)) }), range };
}

const STARTERS_NOTE = "The totals strip and the Total row count the starters.";

const STATS: TeamViewDef = {
  key: "stats",
  label: "Stats",
  group: "season",
  periods: (ctx) => {
    const year = Number(ctx.date.slice(0, 4));
    const past = Array.from({ length: PAST_SEASONS }, (_, i) => year - 1 - i).filter((s) => s >= FIRST_PAST_SEASON);
    return [
      ...STAT_SPANS.map((span) => statsPeriod({ kind: "stats", span }, ctx)),
      ...past.map((season) => statsPeriod({ kind: "past", season }, ctx)),
    ];
  },
  // A by-day dynasty league's range totals come from its ledger, each day's starters (the old range line said so too).
  note: (p, ctx) => (ctx.regular && p.range.kind === "stats" && p.range.span !== 1 ? "The totals strip and the Total row count each day's starters." : STARTERS_NOTE),
  lead: { H: ["HAB"], P: ["IP"] },
  projected: false,
  query: (p) => teamDayQuery(p.range),
};

/**
 * The Team Log: every player who started for the team in the
 * period, with the stats from his days in its starting lineup. Its Total rows are the Stats view's Total over the same
 * period (team-day reads both from one ledger read). The Stats periods but the day, then every other season the league
 * played on Yahoo, newest first, in the Earlier Seasons menu.
 */
/** How the Team Log counts games, on the desktop note and the phone's. */
export const GAMES_NOTE = "Only a game he played counts: an off day, or a day he sat, counts for neither. % Used is his games in your lineup out of his games on your team.";

/**
 * The Team Log's note for each side, desktop and phone. `full` adds
 * what the desktop note says beside the Total rows.
 */
export function teamLogNote(o: { source?: "yahoo"; out?: boolean; full?: boolean }): string {
  const read = o.source === "yahoo" ? "Your Yahoo lineups, read day by day: each player's MLB stats" : "Each player's stats";
  if (o.out) {
    return `${read} from the games he played while on your team and out of your starting lineup (your bench, injured list or minors). None of them count in your matchups or the standings, and a day on another team counts for neither side. % Used is his games in your lineup out of his games on your team.`;
  }
  const how = o.source === "yahoo" ? "" : ", the way your matchups and the standings count them";
  return o.full
    ? `${read} from the days he was in your starting lineup${how}. A bench day never counts; a player you traded or dropped keeps the days he started for you. ${GAMES_NOTE} The Total rows match the Total on the Stats view.`
    : `${read} from the days he was in your starting lineup${how}. ${GAMES_NOTE}`;
}

const TEAM_LOG: TeamViewDef = {
  key: TEAM_LOG_VIEW,
  label: "Team Log",
  group: "season",
  periods: (ctx) => {
    const base = STATS.periods(ctx).filter((p) => !isOneDay(p.range));
    const year = Number(ctx.date.slice(0, 4));
    const listed = new Set(base.flatMap((p) => (p.range.kind === "past" ? [p.range.season] : [])));
    const more = Array.from(new Set(ctx.logSeasons ?? [])).filter((s) => s < year && !listed.has(s)).sort((a, b) => b - a);
    return [...base, ...more.map((season) => ({ ...statsPeriod({ kind: "past", season }, ctx), more: true }))];
  },
  note: (_p, ctx) => teamLogNote({ source: ctx.logSource, out: ctx.logOut, full: true }),
  lead: { H: ["HAB"], P: ["IP"] },
  projected: false,
  query: (p) => `${teamDayQuery(p.range)}&view=${TEAM_LOG_VIEW}`,
  log: true,
};

/** The Team Log's days beside the period control: "Mar 26 to Sep 27 · 186 days". */
export function logRangeText(log: { from?: string | null; to?: string | null; days?: number } | null | undefined): string {
  if (!log?.from || !log.to) return "";
  const span = log.from === log.to ? fmtIsoMonthDay(log.from) : `${fmtIsoMonthDay(log.from)} to ${fmtIsoMonthDay(log.to)}`;
  return `${span} · ${log.days} day${log.days === 1 ? "" : "s"}`;
}

const PROJECTIONS: TeamViewDef = {
  key: "proj",
  label: "Projections",
  group: "ahead",
  periods: (ctx) => PROJ_PERIODS.map((proj) => ({ key: proj, label: projPeriodTabLabel(proj, Number(ctx.date.slice(0, 4))), range: { kind: "proj", proj } })),
  // What Frank's line is cut to (server/hosted/fun/playersProjected.ts: the club's games, a starter's probable starts),
  // or, for next season, his full-season preseason line.
  note: (p, ctx) => {
    const proj = p.range.kind === "proj" ? p.range.proj : null;
    const starters = ctx.pool ? "" : ` ${STARTERS_NOTE}`;
    if (proj === "next") return `The projected full-season line for ${p.label}.${starters}`;
    if (proj === "ros") return `The projected line for every game left in the regular season.${starters}`;
    return `The projected line for the games and probable starts in the period.${starters}`;
  },
  lead: { H: ["HAB", "PA"], P: ["GS", "IP"] },
  projected: true,
  query: (p) => teamDayQuery(p.range),
};

// ── Cell views (wave A, Oct 29 2026) ─────────────────────────────────────────

/**
 * A cell view's team-day query: the period's range plus `view=`, and `opt=` where the view has its own choice beside
 * the range (Splits' Against Lefties, Statcast's Percentiles): `opt` turns the period into that word.
 */
const cellQuery = (view: TeamCellView, opt?: (p: TeamPeriod) => string | null) => (p: TeamPeriod) => {
  const o = opt?.(p);
  return `${teamDayQuery(p.range)}&view=${view}${o ? `&opt=${encodeURIComponent(o)}` : ""}`;
};
/** The windows Z-Scores and Ranks score: the last 7, 14 and 30 days, and the season (the pool is every MLB player then). */
const windowPeriods = (ctx: PeriodContext) => STATS.periods(ctx).filter((p) => p.range.kind === "stats" && p.range.span !== 1);

const PER_GAME: TeamViewDef = {
  key: "pergame",
  label: "Per Game",
  group: "season",
  // The Stats periods but the day: a day is one game already.
  periods: (ctx) => STATS.periods(ctx).filter((p) => !isOneDay(p.range)),
  note: () => "Hitters per game played. Starters per start, relievers per appearance. Evens out players who missed time.",
  lead: { H: ["HAB"], P: ["IP"] },
  projected: false,
  query: cellQuery("pergame"),
  cells: {
    view: "pergame",
    columns: TEAM_CELL_COLUMNS.pergame,
    total: false,
  },
};

const PLAYING_TIME: Record<"ab" | "pa" | "ip", string> = { ab: "at-bats", pa: "plate appearances", ip: "innings" };
/** "AVG, ERA and WHIP", "at-bats and innings". */
const andList = (xs: readonly string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

const Z_SCORES: TeamViewDef = {
  key: "z",
  label: "Z-Scores",
  group: "value",
  periods: windowPeriods,
  // The pool and the rate weights come from the server (the Player Values pass), so the note says what was run.
  note: (_p, ctx) => {
    const m = ctx.meta;
    const pool = m?.pool && m.teams ? ` (top ${m.pool.hitters} hitters and ${m.pool.pitchers} pitchers in a ${m.teams}-team league)` : "";
    if (m?.points) return `Points above or below the average rostered player${pool}, in this league's scoring.${ctx.pool ? "" : " The Total row adds the starters."}`;
    const rates = m?.rates ?? [];
    const weighted = rates.length ? ` ${andList(rates.map((r) => catLabel(r.cat)))} ${rates.length === 1 ? "is" : "are"} weighted by ${andList(Array.from(new Set(rates.map((r) => PLAYING_TIME[r.by]))))}.` : "";
    return `Standard deviations above or below the average rostered player${pool}.${weighted} Total adds a side's categories${ctx.pool ? "." : "; the Total row adds the starters."}`;
  },
  lead: { H: ["HAB"], P: ["IP"] },
  projected: false,
  query: cellQuery("z"),
  cells: {
    view: "z",
    columns: TEAM_CELL_COLUMNS.z,
    total: true,
    // The 34px number ("−2.89") with the cell's padding; the bar beside it shows from 80px of column (TeamViewCell
    // ZBar), so a five- or six-category league keeps its bars at 1440 and a nine-category league's ten columns fit
    // beside the views strip and the right rail as numbers.
    minWidth: 44,
  },
};

const RANKS: TeamViewDef = {
  key: "ranks",
  label: "Ranks",
  group: "value",
  periods: windowPeriods,
  note: (_p, ctx) => `Rank among every MLB player in the window, in the league dashboard's tier colors. Overall ranks by ${ctx.meta?.points ? "points" : "the Z-Score total"}.`,
  lead: { H: ["HAB"], P: ["IP"] },
  projected: false,
  query: cellQuery("ranks"),
  cells: {
    view: "ranks",
    columns: TEAM_CELL_COLUMNS.ranks,
    total: false,
    // A 36px tinted rank with the cell's padding.
    minWidth: 48,
  },
  dates: (text, meta) => (meta?.ranked ? `${text}${text ? " · " : ""}${meta.ranked.H} Hitters, ${meta.ranked.P} Pitchers Ranked` : text),
};

// ── Wave B: Splits, Trends, Schedule ──────────────────────────

/** A view whose choice is not a range (a split, Opponents or Ratings): each option reads the chosen day. */
const optionPeriods = <K extends string>(opts: readonly K[], labels: Record<K, string>) => (): TeamPeriod[] =>
  opts.map((o) => ({ key: o, label: labels[o], range: { kind: "stats", span: 1 } }));

const SPLITS: TeamViewDef = {
  key: "splits",
  label: "Splits",
  group: "season",
  periods: optionPeriods(SPLIT_OPTS, SPLIT_LABEL),
  note: (p) => (isHandSplit(p.key as SplitOpt)
    ? "Hitters against that pitcher hand; pitchers against that batter hand. MLB does not split runs or steals by pitcher hand, so those show a dash."
    : "Home and road lines."),
  lead: { H: ["HAB"], P: ["IP"] },
  projected: false,
  query: cellQuery("splits", (p) => p.key),
  cells: {
    view: "splits",
    columns: TEAM_CELL_COLUMNS.splits,
    total: false,
  },
  dates: (_text, meta) => (meta?.season ? `${meta.season} Season` : ""),
};

const TRENDS: TeamViewDef = {
  key: "trends",
  label: "Trends",
  group: "season",
  // The last 7, 14 and 30 days, each against the season.
  periods: (ctx) => STATS.periods(ctx).filter((p) => p.range.kind === "stats" && typeof p.range.span === "number" && p.range.span > 1),
  note: (_p, ctx) => `Recent Form: rolling 7-game OPS${ctx.meta?.since ? ` since ${fmtIsoMonthDay(ctx.meta.since)}` : ""} against the season (dashed), game scores for starters (50 is average), every outing for relievers (green scoreless, red runs). Each number has its change from the season under it; counting stats are per 600 PA.`,
  lead: { H: ["HAB"], P: ["IP"] },
  projected: false,
  query: cellQuery("trends"),
  cells: {
    view: "trends",
    columns: TEAM_CELL_COLUMNS.trends,
    total: false,
  },
  dates: (text, meta) => (text && meta?.season ? `${text} Compared to the ${meta.season} Season` : text),
};

const SCHEDULE: TeamViewDef = {
  key: "sched",
  label: "Schedule",
  group: "ahead",
  periods: optionPeriods(SCHEDULE_OPTS, SCHEDULE_LABEL),
  note: (p, ctx) => (p.key === "rate"
    ? `Rated 1 to 10 for ${ctx.pool ? "the" : "your"} player from the daily projections, 5 an average day. Hitters: the park, the probable starter and bullpen, and the hitter's split against that hand. Pitchers: their starts. A day already played has no rating.`
    : `Home or road, the opponent and its probable starter with his hand. Outlined cells are ${ctx.pool ? "the" : "your"} pitcher's starts.`),
  lead: { H: ["HAB"], P: ["IP"] },
  projected: false,
  query: cellQuery("sched", (p) => p.key),
  cells: {
    view: "sched",
    columns: TEAM_CELL_COLUMNS.sched,
    total: true,
    totalLabel: "Starters Playing",
    game: false,
    // "@ LAA" over its probable starter in 10px (a long name wraps under it); nine columns fit beside the views strip
    // and the right rail at 1440.
    minWidth: 66,
  },
  spanLabel: () => "Next Seven Days",
  headLine: (side, meta) => (meta?.starterGames ? `${meta.starterGames[side]} starter games` : null),
  dates: (_text, meta) => (meta?.days?.length ? `${fmtIsoDay(meta.days[0])} to ${fmtIsoDay(meta.days[meta.days.length - 1])}` : ""),
};

// ── Wave C: views of the chosen day ─────────────────────────────

const TIER_NOTE = "in the league dashboard's tier colors";

/**
 * Statcast's middle choice:
 * Values' numbers and bars, each with its percentile small beside it. It reads the Values answer, which already
 * carries both, so the server has nothing new to send.
 */
export const STATCAST_BOTH = "both";
/** Whether a Statcast cell prints its percentile beside its value (the view and period on show). */
export const statcastShowsPct = (view: TeamViewDef, period: TeamPeriod) => view.key === "statcast" && period.key === STATCAST_BOTH;

const STATCAST: TeamViewDef = {
  key: "statcast",
  label: "Statcast",
  group: "season",
  // Each option reads the chosen day (optionPeriods); the strip is the day's line, as the live page's.
  periods: optionPeriods(["val", STATCAST_BOTH, "pct"] as const, { val: "Values", [STATCAST_BOTH]: "Values + Percentile", pct: "Percentiles" }),
  note: (p) => (p.key === "pct"
    ? "Percentile among qualified players; 100 is best. Green is good, red is poor."
    : p.key === STATCAST_BOTH
      ? "Baseball Savant. The small number beside each value is his percentile among qualified players, and the bar under it draws it; the dashed tick is the 50th. Green is good, red is poor."
      : "Baseball Savant. The bar under each number is his percentile among qualified players; the dashed tick is the 50th. Green is good, red is poor."),
  lead: { H: ["HAB"], P: ["IP"] },
  projected: false,
  query: cellQuery("statcast", (p) => (p.key === STATCAST_BOTH ? "val" : p.key)),
  cells: {
    view: "statcast",
    columns: TEAM_CELL_COLUMNS.statcast,
    total: false,
    // Room for the percentile bar (52px, narrower in a tight column) and a value like "30.9"; ten columns fit beside the
    // views strip and the right rail at 1440.
    minWidth: 48,
  },
  dates: (_text, meta) => (meta?.season ? `${meta.season} Season · Baseball Savant` : ""),
};

const BOARD: TeamViewDef = {
  key: "board",
  label: "Board",
  group: "value",
  periods: optionPeriods(["board"] as const, { board: "Site Board" }),
  note: (_p, ctx) => {
    const season = ctx.meta?.valueSeason;
    return `Staff board: board rank, dynasty and redraft ranks ${TIER_NOTE}, the 30-day move and the range across sources. $ Earned is ${season ? `the ${season}` : "this season's"} value to date in this league's ${ctx.meta?.points ? "scoring" : "categories"}.`;
  },
  lead: { H: ["HAB"], P: ["IP"] },
  projected: false,
  query: cellQuery("board"),
  cells: {
    view: "board",
    columns: TEAM_CELL_COLUMNS.board,
    // The Total row adds the starters' $ Earned; its other cells stay blank.
    total: true,
  },
  dates: (_text, meta) => `Staff Board${meta?.valueSeason ? ` · ${meta.valueSeason} $ Earned to Date` : ""}`,
};

const OWNERSHIP: TeamViewDef = {
  key: "own",
  label: "Ownership",
  group: "value",
  periods: optionPeriods(["now"] as const, { now: "Rostered" }),
  note: () => "Share of leagues that roster the player on Yahoo, ESPN and Fantrax, and how it moved. Started is ESPN's share of leagues starting him.",
  lead: { H: ["HAB"], P: ["IP"] },
  projected: false,
  query: cellQuery("own"),
  cells: {
    view: "own",
    columns: TEAM_CELL_COLUMNS.own,
    total: false,
  },
  dates: (_text, meta) => (meta?.asOf ? `As of ${fmtIsoDay(meta.asOf)}` : ""),
};

/** The Keeper Value view's key; the strip leaves it out in a league that keeps nobody. */
export const KEEPER_VIEW = "keeper";

/**
 * Keeper Value: each player's salary or round now, this
 * season's $ Earned, and next season's keeper cost, Frank's value and the surplus, with a team total. Its own table
 * from GET /keeper-outlook (shared/hosted/keeperOutlook.ts) in place of the day view; it has no period of its own.
 */
const KEEPER_VALUE: TeamViewDef = {
  key: KEEPER_VIEW,
  label: "Keeper Value",
  group: "value",
  periods: optionPeriods(["next"] as const, { next: "Next Season" }),
  note: () => "What each player costs to keep next season, what he is projected to be worth, and the difference.",
  lead: { H: ["HAB"], P: ["IP"] },
  projected: false,
  // The day view underneath stays the day's (the strip and the team header read it); the table reads its own answer.
  query: () => "",
  keeper: true,
};

/** Every built view, in bar order. */
export const TEAM_VIEWS: readonly TeamViewDef[] = [STATS, TEAM_LOG, PER_GAME, SPLITS, TRENDS, STATCAST, PROJECTIONS, SCHEDULE, BOARD, Z_SCORES, RANKS, OWNERSHIP, KEEPER_VALUE];

/**
 * The Players tab's views: My Team's, in the same order, less the two that are about a roster (the Team Log and Keeper
 * Value). Its Stats is the Players board as it was; the rest draw My Team's cells for the page of players on show.
 */
export const PLAYERS_VIEWS: readonly TeamViewDef[] = TEAM_VIEWS.filter((v) => !v.log && !v.keeper);

/** Where a page keeps its choice of view and period, and the views it offers. */
export interface TeamViewScope { store: string; views: readonly TeamViewDef[] }
export const TEAM_VIEW_SCOPE: TeamViewScope = { store: "fr_team_view", views: TEAM_VIEWS };
/** The Players tab keeps its own choice, so a view picked there never moves My Team (and fr_players_views holds its saved filters). */
export const PLAYERS_VIEW_SCOPE: TeamViewScope = { store: "fr_players_view_pick", views: PLAYERS_VIEWS };

/** The columns a cell view's tables draw for a side, or null for a view that shows the scored line. */
export function viewColumns(view: TeamViewDef, side: "H" | "P", cats: readonly string[], points: boolean, ctx?: ColumnContext): ViewColumn[] | null {
  return view.cells ? view.cells.columns(side, cats, points, ctx) : null;
}

/** Shown in place of the strip and the numbers while Frank has no fresh run (off-season, a stale run). */
export const PROJ_UNAVAILABLE = "The projections are not available right now.";

/**
 * A side's lead columns ahead of its categories. A league that already scores PA or GS shows it once, in its
 * category column; H/AB and IP always lead, as on the live table.
 */
export function leadColumns(view: TeamViewDef, side: "H" | "P", cats: readonly string[]): LeadKey[] {
  return view.lead[side].filter((k) => k === "HAB" || k === "IP" || !cats.includes(k));
}

/** The bar's groups that hold a built view, each with its views in order. */
export function viewBarGroups(views: readonly TeamViewDef[] = TEAM_VIEWS): { key: TeamViewGroup; label: string; views: TeamViewDef[] }[] {
  return TEAM_VIEW_GROUPS.map((g) => ({ ...g, views: views.filter((v) => v.group === g.key) })).filter((g) => g.views.length > 0);
}

export function teamViewOf(key: string | null | undefined, views: readonly TeamViewDef[] = TEAM_VIEWS): TeamViewDef {
  return views.find((v) => v.key === key) ?? views[0];
}

/**
 * The saved period when the view still offers it (a past season rolls off as the years go by), else the view's
 * default: `fallback` where the page has one (Offseason Mode's, offseasonPeriod), else the first.
 */
export function periodOf(periods: readonly TeamPeriod[], key: string | null | undefined, fallback?: TeamPeriod | null): TeamPeriod {
  return periods.find((p) => p.key === key) ?? fallback ?? periods[0];
}

/**
 * Offseason Mode's default: the last
 * full season the view offers. After a season's Opening Day that is its Season (the season to date, all of it once the
 * last game is played); before it, last season where the view lists past seasons. Null for a view with neither (a
 * split or an option of the chosen day, Trends' windows), which keeps its first.
 *
 * Projections: once the season on view has been played, today, the next seven days and the rest of the season hold no
 * games, so the view opens on next season's full line, the one period that has one.
 */
export function offseasonPeriod(periods: readonly TeamPeriod[], date: string): TeamPeriod | null {
  const year = Number(date.slice(0, 4));
  const season = periods.find((p) => p.range.kind === "stats" && p.range.span === "season") ?? null;
  const played = date >= seasonFrame(year).openingDay;
  const nextSeason = periods.find((p) => p.range.kind === "proj" && p.range.proj === "next") ?? null;
  if (nextSeason) return played ? nextSeason : null;
  if (played) return season;
  return periods.find((p) => p.range.kind === "past" && p.range.season === year - 1) ?? season;
}

/**
 * What a view's Offseason state names and where its links land, from this
 * registry: the season the Stats view opens on in the offseason ("See 2026 Stats"), Projections' full-season period when
 * it is the coming season ("See 2027 Projections"; `seasonStart` is the league's next first scored day), the view's own
 * full season for a last-days window, and the season a Team Log period reads. Each link's target is a view and period
 * key, for useTeamView's goTo and setPeriod.
 */
export function offseasonLinkFacts(view: TeamViewDef, period: TeamPeriod, ctx: PeriodContext, seasonStart: string | null) {
  const year = Number(ctx.date.slice(0, 4));
  const seasonOf = (p: TeamPeriod) => (p.range.kind === "past" ? p.range.season : year);
  const statsPeriods = STATS.periods(ctx);
  const stats = offseasonPeriod(statsPeriods, ctx.date) ?? statsPeriods.find((p) => p.range.kind === "stats" && p.range.span === "season") ?? statsPeriods[0];
  const next = PROJECTIONS.periods(ctx).find((p) => p.range.kind === "proj" && p.range.proj === "next") ?? null;
  const projSeason = next && seasonStart && Number(next.label) === Number(seasonStart.slice(0, 4)) ? Number(next.label) : null;
  const own = view.periods(ctx);
  const full = offseasonPeriod(own, ctx.date) ?? own.find((p) => p.range.kind === "stats" && p.range.span === "season") ?? null;
  const fullLabel = full ? (full.range.kind === "past" ? `${full.range.season} Season` : full.label) : null;
  return {
    statsSeason: seasonOf(stats),
    projSeason,
    seasonLabel: full && full.key !== period.key ? fullLabel : null,
    logSeason: period.range.kind === "past" ? period.range.season : period.range.kind === "stats" && period.range.span === "season" ? seasonOf(stats) : null,
    targets: { stats: stats.key, proj: next?.key ?? null, season: full?.key ?? null },
  };
}

/** The period's dates, right of the control: "Aug 31 to Sep 13". Nothing for one day or before the range loads. */
export function periodRangeText(period: TeamPeriod, range: { from?: string | null; to?: string | null } | null | undefined): string {
  if (isOneDay(period.range) || isNextSeason(period.range) || !range?.from || !range?.to) return "";
  return range.from === range.to ? fmtIsoMonthDay(range.from) : `${fmtIsoMonthDay(range.from)} to ${fmtIsoMonthDay(range.to)}`;
}

// ── The saved choice (localStorage, per league) ─────────────────────────────

export interface TeamViewChoice {
  view: string;
  /** Each view's last period, by periodSlot. */
  periods: Record<string, string>;
}

/**
 * Where a view's period is saved. Offseason Mode keeps its own, so a window picked during the season
 * never opens the offseason page on a week with no games, and the season's picks are back when it starts.
 */
export const periodSlot = (viewKey: string, offseason: boolean): string => (offseason ? `off:${viewKey}` : viewKey);

const CHOICE_KEY = (leagueId: string, scope: TeamViewScope) => `${scope.store}:${leagueId}`;

export function readTeamViewChoice(leagueId: string, scope: TeamViewScope = TEAM_VIEW_SCOPE): TeamViewChoice {
  const base: TeamViewChoice = { view: scope.views[0].key, periods: {} };
  try {
    const raw = localStorage.getItem(CHOICE_KEY(leagueId, scope));
    const o = raw ? JSON.parse(raw) : null;
    if (!o || typeof o !== "object") return base;
    const periods: Record<string, string> = {};
    for (const v of scope.views) {
      for (const slot of [periodSlot(v.key, false), periodSlot(v.key, true)]) if (typeof o.periods?.[slot] === "string") periods[slot] = o.periods[slot];
    }
    return { view: teamViewOf(o.view, scope.views).key, periods };
  } catch { return base; }
}

export function writeTeamViewChoice(leagueId: string, choice: TeamViewChoice, scope: TeamViewScope = TEAM_VIEW_SCOPE): void {
  try { localStorage.setItem(CHOICE_KEY(leagueId, scope), JSON.stringify(choice)); } catch { /* storage blocked: the choice lasts this visit */ }
}
