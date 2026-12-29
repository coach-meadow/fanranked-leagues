/**
 * League calendar (dynasty build plan 1.2, Sep 2 2026). Every rule that
 * says "after X" or "until Y" reads this instead of hard-coding a date:
 * offseason, draft, cut-down, Opening Day, trade
 * deadline, playoffs, rollover. Stored at settings.calendar as ISO dates;
 * anything unset falls back to a sensible default for the league's season
 * and mode. Pure module shared by server and client.
 */
import { etDate, fmtDaySpan, fmtIsoDay, shiftIsoDay, daysBetween } from "./etTime";

export const CALENDAR_KEYS = [
  "offseasonOpen", "arbitrationOpen", "arbitrationClose", "keeperDeadline", "draftDate",
  "cutDown", "openingDay", "tradeDeadline", "playoffsStart", "seasonEnd", "rollover",
  "decisionClose", "rosterDeadline", "rookieDraft", "faAuction",
] as const;
export type CalendarKey = (typeof CALENDAR_KEYS)[number];
export type LeagueCalendar = Partial<Record<CalendarKey, string>>;

/**
 * Key dates most leagues never show. Arbitration was removed with the keeper engine, so its window is never
 * shown, edited or treated as a phase in a keeper league. It came back for contract leagues that turn
 * arbitration on: there, and only there, the two dates show as ARBITRATION_CALENDAR_KEYS
 * (KeyDateUses.arbitration).
 */
const RETIRED_CALENDAR_KEYS = ["arbitrationOpen", "arbitrationClose"] as const;
/**
 * A contract league's arbitration window (step 2b): its own phase after the Decision Window, before the Roster Deadline,
 * and closed before a Free-Agent Auction that opens early (arbitrationBeforeAuction).
 */
export const ARBITRATION_CALENDAR_KEYS = RETIRED_CALENDAR_KEYS;
export type ArbitrationCalendarKey = (typeof ARBITRATION_CALENDAR_KEYS)[number];
const isArbitrationKey = (k: string): k is ArbitrationCalendarKey => (ARBITRATION_CALENDAR_KEYS as readonly string[]).includes(k);
/**
 * The contract offseason's own dates: when the Decision Window closes, the Roster Deadline, the Rookie Draft and the Free-Agent Auction. Only a
 * contract league shows or edits them (KeyDateUses.contracts); every other league never sees them.
 */
export const CONTRACT_CALENDAR_KEYS = ["decisionClose", "rosterDeadline", "rookieDraft", "faAuction"] as const;
export type ContractCalendarKey = (typeof CONTRACT_CALENDAR_KEYS)[number];
const isContractKey = (k: string): k is ContractCalendarKey => (CONTRACT_CALENDAR_KEYS as readonly string[]).includes(k);
/** A key date every league shows and a commissioner edits. */
export type ShownCalendarKey = Exclude<CalendarKey, (typeof RETIRED_CALENDAR_KEYS)[number] | ContractCalendarKey>;
/** The key dates every league shows and a commissioner edits. */
export const SHOWN_CALENDAR_KEYS: readonly ShownCalendarKey[] = CALENDAR_KEYS.filter((k): k is ShownCalendarKey => !(RETIRED_CALENDAR_KEYS as readonly string[]).includes(k) && !isContractKey(k));
/** A key date some league shows: every league's, plus a contract league's own (and its arbitration window). */
export type EditorCalendarKey = ShownCalendarKey | ContractCalendarKey | ArbitrationCalendarKey;

export const CALENDAR_LABELS: Record<ShownCalendarKey, string> = {
  // The league's first and last scored days carry the Season step's names (W087 SE13); "Opening Day" is MLB's date.
  // Offseason Opens is the day trades reopen, so it says so (SE14).
  offseasonOpen: "Trades Reopen",
  keeperDeadline: "Keeper Deadline",
  draftDate: "Draft",
  cutDown: "Cut-Down Day",
  openingDay: "Season Start",
  tradeDeadline: "Trade Deadline",
  playoffsStart: "Playoffs Start",
  seasonEnd: "Season End",
  rollover: "Rollover to Next Season",
};

export const CALENDAR_HELP: Record<ShownCalendarKey, string> = {
  offseasonOpen: "Trades and offseason moves reopen. Rosters may expand. Set it after Season End to close the league for a spell first.",
  keeperDeadline: "Managers must declare keepers by this date.",
  draftDate: "The startup or rookie draft.",
  cutDown: "Rosters must be at the in-season limit by this date.",
  openingDay: "Scoring starts. Lineups lock by game time from here on.",
  tradeDeadline: "No trades after this date until Trades Reopen.",
  playoffsStart: "First playoff week (head-to-head leagues).",
  seasonEnd: "Last scored day of the season. Trades reopen the next day unless Trades Reopen is set later.",
  rollover: "Standings are archived, picks advance and the league moves to next season.",
};

export const CONTRACT_CALENDAR_LABELS: Record<ContractCalendarKey, string> = {
  decisionClose: "Decision Window Closes",
  rosterDeadline: "Roster Deadline",
  rookieDraft: "Rookie Draft",
  faAuction: "Free-Agent Auction",
};

export const CONTRACT_CALENDAR_HELP: Record<ContractCalendarKey, string> = {
  decisionClose: "Last day to tag or let go each deal that ran out. Anyone not tagged is let go into the Free-Agent Auction.",
  rosterDeadline: "Last cuts before the season, with the cut penalty shown. Every team must fit under the cap.",
  rookieDraft: "The rookie draft for the coming season.",
  // The stock sentence. A league's own (blind daily, or live with its days to pick years) comes in through KeyDateUses.help.
  faAuction: "Every player whose deal ran out is up for bid.",
};

export const ARBITRATION_CALENDAR_LABELS: Record<ArbitrationCalendarKey, string> = {
  arbitrationOpen: "Arbitration Opens",
  arbitrationClose: "Arbitration Closes",
};

export const ARBITRATION_CALENDAR_HELP: Record<ArbitrationCalendarKey, string> = {
  arbitrationOpen: "Teams start putting arbitration dollars on other teams' players.",
  arbitrationClose: "Last day for arbitration. The raises land on the salaries when it closes.",
};

/** A key date's name, for every league's dates and a contract league's own. */
export const keyDateLabel = (k: EditorCalendarKey): string => (isArbitrationKey(k) ? ARBITRATION_CALENDAR_LABELS[k] : isContractKey(k) ? CONTRACT_CALENDAR_LABELS[k] : CALENDAR_LABELS[k]);
/** What a key date means, for every league's dates and a contract league's own. */
/** A key date's sentence: the league's own where it has one (`uses.help`, from leagueType.keyDateUses), else the stock one. */
export const keyDateHelp = (k: EditorCalendarKey, uses: Pick<KeyDateUses, "help"> = {}): string =>
  uses.help?.[k] ?? (isArbitrationKey(k) ? ARBITRATION_CALENDAR_HELP[k] : isContractKey(k) ? CONTRACT_CALENDAR_HELP[k] : CALENDAR_HELP[k]);

export type Phase = "offseason" | "preseason" | "in_season" | "trade_frozen" | "playoffs" | "complete";

export const PHASE_LABELS: Record<Phase, string> = {
  offseason: "Offseason", preseason: "Preseason", in_season: "In Season",
  trade_frozen: "In Season, Trades Closed", playoffs: "Playoffs", complete: "Season Complete",
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * MLB's published postseason dates by season year (statsapi schedule, gameTypes F,D,L,W): the one table the
 * Dates That Matter rails, the One and Done gate, the Wild Card entry lock and the SEO copy read (WP10 10.17,
 * Oct 3 2026). Add a year only from the published schedule, never a guess.
 *
 * 2027: no row yet. Add it here when MLB publishes the 2027 postseason schedule; until then
 * postseasonDates(2027) returns null (one logged warning) and every caller falls back to its own default.
 */
export interface PostseasonDates {
  /** Last day of the regular season; the twelve-team field is set that night. */
  regularSeasonEnds: string;
  /** The day the One and Done gate opens (the field is known). */
  fieldSet: string;
  /** First Wild Card game day: entries lock at its first pitch. */
  wildCard: string;
  divisionSeries: string;
  lcs: string;
  worldSeries: string;
  /** The last possible World Series day (game 7). */
  worldSeriesLatest: string;
}
export const POSTSEASON_DATES: Record<number, PostseasonDates> = {
  2026: { regularSeasonEnds: "2026-09-27", fieldSet: "2026-09-27", wildCard: "2026-09-29", divisionSeries: "2026-10-03", lcs: "2026-10-11", worldSeries: "2026-10-23", worldSeriesLatest: "2026-10-31" },
  // 2027: add the published row here. No guessed dates.
};
const warnedYears = new Set<number>();
/** The published dates for a season, or null (with one warning per year per process) when none are on file. */
export function postseasonDates(year: number): PostseasonDates | null {
  const row = POSTSEASON_DATES[year];
  if (row) return row;
  if (!warnedYears.has(year)) {
    warnedYears.add(year);
    console.warn(`[calendar] no published postseason dates for ${year}; add the row to POSTSEASON_DATES in shared/hosted/calendar.ts`);
  }
  return null;
}
/** The newest season with a published row: the rails' fallback when the current year has none yet. */
export function latestPostseasonYear(): number {
  return Math.max(...Object.keys(POSTSEASON_DATES).map(Number));
}

/** First Wild Card day per season, derived from POSTSEASON_DATES. oadWindow.ts and leagueHome.ts read it as WILD_CARD_DATE. */
export const POSTSEASON_START: Record<number, string> = Object.fromEntries(Object.entries(POSTSEASON_DATES).map(([y, d]) => [Number(y), d.wildCard]));

/**
 * MLB's published regular-season dates by season year (statsapi /api/v1/seasons/<year>?sportId=1:
 * regularSeasonStartDate, lastDate1stHalf, allStarDate, firstDate2ndHalf, regularSeasonEndDate). The Season step's
 * MLB box, the season plan (seasonPlan.ts) and the default Opening Day and Season Ends read this one table.
 * Same rule as POSTSEASON_DATES: add a year only from the published schedule, never a guess.
 */
export interface MlbSeasonDates {
  openingDay: string;
  /** The last day before the All-Star break. */
  firstHalfEnds: string;
  allStarGame: string;
  /** The first day after the All-Star break. */
  secondHalfStarts: string;
  lastGame: string;
}
export const MLB_SEASON_DATES: Record<number, MlbSeasonDates> = {
  2026: { openingDay: "2026-03-25", firstHalfEnds: "2026-07-12", allStarGame: "2026-07-14", secondHalfStarts: "2026-07-16", lastGame: "2026-09-27" },
  2027: { openingDay: "2027-03-24", firstHalfEnds: "2027-07-11", allStarGame: "2027-07-13", secondHalfStarts: "2027-07-16", lastGame: "2027-09-26" },
};
/** The published regular-season dates for a year, or null when MLB has not published them (or nobody added the row yet). */
export const mlbSeasonDates = (year: number): MlbSeasonDates | null => MLB_SEASON_DATES[year] ?? null;
/**
 * The first season whose default Opening Day and Season Ends come from MLB_SEASON_DATES. 2026 was played on the old
 * defaults; moving a finished season's scored days would rescore it, so it keeps them.
 */
const PUBLISHED_DEFAULTS_FROM = 2027;

/**
 * A calendar's options: `contracts`, a contract league, whose Rollover defaults to 7 days after
 * the season's last scored day, and whose Decision Window then closes 14 days after that.
 */
export interface CalendarOpts { contracts?: boolean; /** A contract league whose Free-Agent Auction is Blind Daily: it opens Dec 1 by default, not Mar 20. */ blindAuction?: boolean }
/**
 * The default Free-Agent Auction date for a season. A live auction is one day in March. A blind daily auction signs one
 * player a team a day, so it opens the Dec 1 before the season: a March date left it a few days.
 */
export const defaultFaAuctionDate = (seasonYear: number, opts: CalendarOpts = {}): string => (opts.contracts && opts.blindAuction ? `${seasonYear - 1}-12-01` : `${seasonYear}-03-20`);
/** Days after the last scored day a contract league rolls over by default, and how long its Decision Window runs. */
export const CONTRACT_ROLLOVER_DAYS = 7;
export const DECISION_WINDOW_DAYS = 14;

/** Arbitration's usual window, Jan 15 to Feb 1 of the season: it stands wherever the Free-Agent Auction opens after it. */
const usualArbitration = (seasonYear: number) => ({ arbitrationOpen: `${seasonYear}-01-15`, arbitrationClose: `${seasonYear}-02-01` });
/**
 * How many days before the Free-Agent Auction opens arbitration closes. The raises land when the hourly contract job
 * (server/jobs/hostedContractYears.jobs.ts, 25 minutes past each hour) first runs on the Eastern day after the close: at
 * 12:25 AM. A close on the day before the auction would land them at 12:25 AM on its first day, after nominations open
 * at midnight, so it closes two days before: the raises land a full day early, with the job's later runs to spare.
 */
export const ARBITRATION_CLOSE_LEAD_DAYS = 2;
/** The fewest days arbitration runs before an early auction, even when the Decision Window ends late. */
export const ARBITRATION_MIN_DAYS = 3;

/**
 * Arbitration closes before the Free-Agent Auction opens. Where the auction opens before the usual
 * window's raises would land (a Blind Daily league on its Dec 1 default), the window runs from the day after the Decision
 * Window closes to ARBITRATION_CLOSE_LEAD_DAYS before the auction: Nov 24 to Nov 29 after a Nov 9 rollover. A player won
 * at the auction is never raised in that offseason, and no raise lands mid-auction to void a bid. A Decision Window that
 * ends late (fewer than ARBITRATION_MIN_DAYS clear days before the close) does not push it into the auction: it opens
 * ARBITRATION_MIN_DAYS before its close instead, alongside the window's last days, where only deals that run into the
 * coming season can be raised (a deal held for a decision never can). Null where the auction opens after the usual
 * window, which keeps Jan 15 to Feb 1.
 */
export function arbitrationBeforeAuction(cal: { decisionClose: string; faAuction: string }, seasonYear: number): { arbitrationOpen: string; arbitrationClose: string } | null {
  if (cal.faAuction >= shiftIsoDay(usualArbitration(seasonYear).arbitrationClose, ARBITRATION_CLOSE_LEAD_DAYS)) return null;
  const close = shiftIsoDay(cal.faAuction, -ARBITRATION_CLOSE_LEAD_DAYS);
  const afterDecisions = shiftIsoDay(cal.decisionClose, 1), latest = shiftIsoDay(close, -(ARBITRATION_MIN_DAYS - 1));
  return { arbitrationOpen: afterDecisions < latest ? afterDecisions : latest, arbitrationClose: close };
}

/** Default dates for a season. Postseason-mode leagues (the October formats)
 *  run inside October; season-mode leagues follow the MLB calendar. */
export function defaultCalendar(seasonYear: number, mode: "season" | "postseason" = "season", opts: CalendarOpts = {}): Required<LeagueCalendar> {
  const y = seasonYear;
  if (mode === "postseason") {
    // Opening Day and Playoffs Start are the first Wild Card day.
    const wc = POSTSEASON_START[y] ?? `${y}-09-30`;
    return {
      offseasonOpen: `${y}-11-15`, arbitrationOpen: `${y}-11-15`, arbitrationClose: `${y}-11-15`, keeperDeadline: `${y}-09-25`,
      draftDate: `${y}-09-28`, cutDown: wc, openingDay: wc, tradeDeadline: `${y}-10-20`,
      playoffsStart: wc, seasonEnd: `${y}-11-05`, rollover: `${y}-11-15`,
      decisionClose: `${y}-11-29`, rosterDeadline: `${y}-09-25`, rookieDraft: `${y}-09-26`, faAuction: `${y}-09-28`,
    };
  }
  // Opening Day and Season Ends follow MLB's published schedule when the year has a row; otherwise the old guesses.
  const mlb = y >= PUBLISHED_DEFAULTS_FROM ? mlbSeasonDates(y) : null;
  const seasonEnd = mlb?.lastGame ?? `${y}-09-28`;
  // The Decision Window that opens this season's offseason follows last season's rollover. The rollover writes the real
  // close date (14 days after the day it ran); this is only the default before then.
  const lastRollover = opts.contracts ? shiftIsoDay(defaultCalendar(y - 1, "season").seasonEnd, CONTRACT_ROLLOVER_DAYS) : `${y - 1}-11-01`;
  const openingDay = mlb?.openingDay ?? `${y}-03-26`;
  const out = {
    offseasonOpen: `${y - 1}-11-01`, ...usualArbitration(y), keeperDeadline: `${y}-03-01`,
    // Cut-Down Day is the day before Opening Day, so rosters are at the in-season limit on the first scored day: Mar 25
    // for the Mar 26 default, Mar 23 for 2027's published Mar 24 opener.
    draftDate: `${y}-03-15`, cutDown: shiftIsoDay(openingDay, -1), openingDay, tradeDeadline: `${y}-07-31`,
    playoffsStart: `${y}-09-01`, seasonEnd, rollover: opts.contracts ? shiftIsoDay(seasonEnd, CONTRACT_ROLLOVER_DAYS) : `${y}-11-01`,
    decisionClose: shiftIsoDay(lastRollover, DECISION_WINDOW_DAYS), rosterDeadline: `${y}-03-01`, rookieDraft: `${y}-03-08`, faAuction: defaultFaAuctionDate(y, opts),
  };
  // A contract league's arbitration closes before an early Free-Agent Auction (a Blind Daily league's Dec 1).
  return opts.contracts ? { ...out, ...arbitrationBeforeAuction(out, y) } : out;
}

/**
 * Merge a league's saved dates over the defaults. In a contract league (`opts.contracts`) an unsaved Rollover is 7 days
 * after the league's own Season End, and unsaved arbitration dates follow the league's own Decision Window close and
 * Free-Agent Auction (arbitrationBeforeAuction); a date the commissioner saved stands.
 */
export function resolveCalendar(saved: LeagueCalendar | null | undefined, seasonYear: number, mode: "season" | "postseason" = "season", opts: CalendarOpts = {}): Required<LeagueCalendar> {
  const out = { ...defaultCalendar(seasonYear, mode, opts) };
  const isSaved = (k: CalendarKey) => typeof saved?.[k] === "string" && ISO.test(saved[k]!);
  for (const k of CALENDAR_KEYS) if (isSaved(k)) out[k] = saved![k]!;
  if (opts.contracts && mode === "season" && !isSaved("rollover")) out.rollover = shiftIsoDay(out.seasonEnd, CONTRACT_ROLLOVER_DAYS);
  if (opts.contracts && mode === "season") {
    const arbitration = arbitrationBeforeAuction(out, seasonYear) ?? usualArbitration(seasonYear);
    for (const k of ARBITRATION_CALENDAR_KEYS) if (!isSaved(k)) out[k] = arbitration[k];
  }
  return out;
}

/** Validate a settings payload. Returns a message or null. */
export function validateCalendar(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v !== "object" || Array.isArray(v)) return "calendar must be an object";
  for (const [k, d] of Object.entries(v as Record<string, unknown>)) {
    if (!(CALENDAR_KEYS as readonly string[]).includes(k)) return `calendar.${k} is not a key date`;
    if (d != null && d !== "" && (typeof d !== "string" || !ISO.test(d) || Number.isNaN(Date.parse(d + "T12:00:00Z")))) return `calendar.${k} must be YYYY-MM-DD`;
  }
  const c = v as LeagueCalendar;
  for (const [a, b] of CALENDAR_ORDER) if (c[a] && c[b] && c[a]! > c[b]!) return `${keyDateLabel(a)} must be on or before ${keyDateLabel(b)}`;
  return null;
}

/** Key dates that must fall in order, the first on or before the second. */
const CALENDAR_ORDER: [EditorCalendarKey, EditorCalendarKey][] = [
  ["openingDay", "tradeDeadline"], ["openingDay", "playoffsStart"], ["openingDay", "seasonEnd"], ["seasonEnd", "rollover"],
  // A contract league's offseason runs in order up to the season (step 2, Nov 16 2026).
  ["rosterDeadline", "openingDay"], ["rookieDraft", "openingDay"], ["faAuction", "openingDay"],
  // The arbitration dates are not order-checked: old keeper leagues saved them in any order (X06), and a contract
  // league's window simply runs from Arbitration Opens to Arbitration Closes.
];

/**
 * Why a League Calendar save is refused, on the whole calendar as it would be saved, or null.
 * validateCalendar sees only the dates a save sends, and every client sends only the dates that changed, so a changed
 * date is checked here against the dates it did not send (the saved ones, else the defaults). A pair neither date of
 * which changed is left alone, so an old league's out-of-order dates never block an unrelated save. While the season is
 * on, Season End may not move to a day already gone: a roto or points season closes the night after it.
 */
export function calendarSaveProblem(before: LeagueCalendar | null | undefined, after: LeagueCalendar | null | undefined, seasonYear: number, mode: "season" | "postseason", opts: { today: string; inSeason: boolean; calendar?: CalendarOpts }): string | null {
  const was = resolveCalendar(before, seasonYear, mode, opts.calendar), now = resolveCalendar(after, seasonYear, mode, opts.calendar);
  for (const [a, b] of CALENDAR_ORDER) {
    if (now[a] === was[a] && now[b] === was[b]) continue;
    if (now[a] > now[b]) return `${keyDateLabel(a)} must be on or before ${keyDateLabel(b)}`;
  }
  if (opts.inSeason && now.seasonEnd !== was.seasonEnd && now.seasonEnd < opts.today) return `${keyDateLabel("seasonEnd")} must be today or later while the season is on.`;
  return null;
}

/**
 * The season frame: MLB's regular season for a year, the frame the season plan (seasonPlan.ts) builds every schedule
 * inside and the one a new league's dates are checked against (seasonDatesProblem). Published years read
 * MLB_SEASON_DATES (2026 too: its default calendar keeps the old dates, but the games ran Mar 25 to Sep 27); an
 * unpublished year falls back to the default calendar.
 */
export interface SeasonFrame {
  year: number;
  published: boolean;
  openingDay: string;
  lastGame: string;
  /** The All-Star break's game-free days (the day after the first half through the day before the second); null when unpublished. */
  allStarBreak: { from: string; to: string } | null;
  allStarGame: string | null;
  firstHalfEnds: string | null;
  secondHalfStarts: string | null;
}
export function seasonFrame(year: number): SeasonFrame {
  const m: MlbSeasonDates | null = mlbSeasonDates(year);
  if (m) return { year, published: true, openingDay: m.openingDay, lastGame: m.lastGame, allStarBreak: { from: shiftIsoDay(m.firstHalfEnds, 1), to: shiftIsoDay(m.secondHalfStarts, -1) }, allStarGame: m.allStarGame, firstHalfEnds: m.firstHalfEnds, secondHalfStarts: m.secondHalfStarts };
  const cal = defaultCalendar(year);
  return { year, published: false, openingDay: cal.openingDay, lastGame: cal.seasonEnd, allStarBreak: null, allStarGame: null, firstHalfEnds: null, secondHalfStarts: null };
}

/**
 * The newest MLB season whose regular season is over on `today` (ISO, Eastern): this year once the day after its
 * last game (seasonFrame: the published date, else the default Season End) has come, else last year.
 */
export function lastCompletedMlbSeason(today: string): number {
  const year = Number(today.slice(0, 4));
  return today > seasonFrame(year).lastGame ? year : year - 1;
}

/** The last `count` completed MLB seasons on `today`, oldest first (the draft room's Last 3 Years, Nov 2026). */
export function recentCompletedMlbSeasons(today: string, count: number): number[] {
  const last = lastCompletedMlbSeason(today);
  return Array.from({ length: Math.max(0, count) }, (_, i) => last - count + 1 + i);
}

/**
 * Whether `today` (ISO, Eastern) sits between MLB seasons: from the day after the last regular-season game until
 * the next Opening Day, which is already in season. The site's More From FanRanked card reads this.
 */
export function isMlbOffseason(today: string): boolean {
  return today < seasonFrame(lastCompletedMlbSeason(today) + 1).openingDay;
}

/** Where one season stands on a day: before its Opening Day, through its last regular-season game, or over. */
export type SeasonPhase = "pre" | "in" | "over";

/**
 * Where `seasonYear`'s season stands on `today`, on the season frame (seasonFrame: MLB's published dates, else the default calendar). Moved here from
 * server/leagues/homeCards.ts, which re-exports it.
 */
export function seasonPhase(seasonYear: number, today: string): SeasonPhase {
  const f = seasonFrame(seasonYear);
  if (today < f.openingDay) return "pre";
  if (today > f.lastGame) return "over";
  return "in";
}

/**
 * A new league's trade deadline and schedule windows must sit inside its season (setup wizard, Oct 6 2026): the
 * season frame's opening day through last game (seasonFrame, the frame the season plan builds from, so a plan built
 * on the default Season Map always passes; replay F1), and a year change can never leave them in the old year.
 * Returns a plain message or null.
 */
export function seasonDatesProblem(seasonYear: number, v: { tradeDeadline?: unknown; windows?: unknown }): string | null {
  const { openingDay, lastGame } = seasonFrame(seasonYear);
  const span = `the ${seasonYear} season (${fmtDaySpan(openingDay, lastGame)})`;
  const inside = (d: unknown) => typeof d === "string" && d >= openingDay && d <= lastGame;
  if (v.tradeDeadline != null && v.tradeDeadline !== "" && !inside(v.tradeDeadline)) return `The trade deadline has to fall inside ${span}.`;
  if (Array.isArray(v.windows) && (v.windows as { startsOn?: unknown; endsOn?: unknown }[]).some((w) => !inside(w?.startsOn) || !inside(w?.endsOn))) return `The schedule has to run inside ${span}.`;
  return null;
}

/**
 * The years a new league's Season field offers: this season while its trade deadline is still ahead, and
 * next season. A league set up after the deadline would have nothing left to trade for, so it starts next year.
 * `today` is the Eastern day (etToday); the module keeps no clock.
 */
export function seasonYearChoices(today: string): number[] {
  const year = Number(today.slice(0, 4));
  return today <= defaultCalendar(year).tradeDeadline ? [year, year + 1] : [year + 1];
}
/** The season a new league is set up for unless the commissioner picks another: the season under way, the first one offered. */
export const defaultSeasonYear = (today: string): number => seasonYearChoices(today)[0];
/** A season a new league cannot be set up for, in words; null when it is offered. The wizard, the create route and the Copy door's clone all ask this. */
export function seasonYearProblem(seasonYear: number, today: string): string | null {
  const years = seasonYearChoices(today);
  return years.includes(seasonYear) ? null : `A new league can be set up for the ${years.join(" or ")} season.`;
}
/** Has a host's season not started on `today` (the Eastern day)? Its start date when the host gave one, else that year's Opening Day. */
export function sourceSeasonAhead(source: { season: number; startDate?: unknown }, today: string): boolean {
  const given = /^\d{4}-\d{2}-\d{2}/.exec(String(source.startDate ?? ""))?.[0];
  return today < (given ?? seasonFrame(source.season).openingDay);
}
/**
 * The season a league imported from a host plays here: the year the commissioner asked for, else the first season
 * the host has not started. A season not yet under way moves over whole (a Fantrax 2027 league in November 2026). One
 * already under way finishes on the host, so the league starts here the year after.
 */
export function importedSeasonYear(requested: unknown, source: { season: number; startDate?: unknown }, today: string): number {
  if (Number.isInteger(requested) && Number(requested) >= 1990) return Number(requested);
  return sourceSeasonAhead(source, today) ? source.season : source.season + 1;
}
/** A season choice as the Season field shows it: "2027 (this season)" for the Eastern calendar year, else the year. */
export const seasonYearLabel = (y: number, today: string): string => `${y}${y === Number(today.slice(0, 4)) ? " (this season)" : ""}`;

/** How many days before Opening Day a league carrying its rosters over may open its season by hand (F3, Dec 3 2026). */
export const OPEN_SEASON_LEAD_DAYS = 14;
/**
 * The first day the setup checklist offers Open the Season to a league that came over from a host with its rosters
 * (setup.ts carryOverStepOf): two weeks before its Opening Day. Before then the season has not started in any sense
 * that matters, and opening it would switch the season's rules on months early.
 */
export const openSeasonFrom = (cal: { openingDay: string }): string => shiftIsoDay(cal.openingDay, -OPEN_SEASON_LEAD_DAYS);

/** The Eastern day a draft starts on, or null with no start time. */
export function draftDateOf(scheduledAt: Date | string | null | undefined): string | null { const ms = scheduledAt instanceof Date ? scheduledAt.getTime() : Date.parse(String(scheduledAt ?? "")); return Number.isFinite(ms) ? etDate(ms) : null; }

/** A startup draft set for the first scored day or later (W123): the season would open on empty rosters. */
export function draftStartProblem(scheduledAt: Date | string | null | undefined, cal: { openingDay?: string | null } | null | undefined): string | null {
  const day = draftDateOf(scheduledAt);
  if (!day || !cal?.openingDay) return null;
  return day >= cal.openingDay ? `The draft must start before scoring begins on ${fmtIsoDay(cal.openingDay, true)}. Pick an earlier time, or clear it to start the draft by hand.` : null;
}

/** Drop empty strings and unknown keys before saving. */
export function normalizeCalendar(v: unknown): LeagueCalendar {
  const out: LeagueCalendar = {};
  if (!v || typeof v !== "object") return out;
  for (const k of CALENDAR_KEYS) { const d = (v as any)[k]; if (typeof d === "string" && ISO.test(d)) out[k] = d; }
  return out;
}

/** Which phase a date falls in. Dates are ISO day strings; comparisons are lexical. */
export function phaseOn(cal: Required<LeagueCalendar>, date: string): Phase {
  // After the last scored day the league is in the offseason (trades and offseason moves open) until the
  // rollover replaces the calendar. "Complete" only covers a gap the league configures by setting
  // Offseason Opens later than Season Ends.
  if (date > cal.seasonEnd) return cal.offseasonOpen > cal.seasonEnd && date < cal.offseasonOpen ? "complete" : "offseason";
  if (date >= cal.playoffsStart) return "playoffs";
  if (date > cal.tradeDeadline) return "trade_frozen";
  if (date >= cal.openingDay) return "in_season";
  if (date >= cal.offseasonOpen && date < cal.openingDay) {
    // Preseason = from cut-down (or keeper deadline, whichever first) to Opening Day.
    const pre = [cal.cutDown, cal.draftDate].filter(Boolean).sort()[0];
    return pre && date >= pre ? "preseason" : "offseason";
  }
  return "offseason";
}

export const tradesOpen = (cal: Required<LeagueCalendar>, date: string) => { const p = phaseOn(cal, date); return p !== "trade_frozen" && p !== "playoffs" && p !== "complete"; };

/** The day trades reopen after the deadline: the day after Season Ends, or Offseason Opens when the league sets it later. */
export function tradesReopenOn(cal: Required<LeagueCalendar>): string {
  if (cal.offseasonOpen > cal.seasonEnd) return cal.offseasonOpen;
  return new Date(Date.parse(cal.seasonEnd + "T12:00:00Z") + 86_400_000).toISOString().slice(0, 10);
}

export type DayWindow = { from: string; to: string };

/**
 * The days a season-mode league scores: Opening Day through Season Ends. After a rollover the
 * season just finished keeps its days too (the calendar moved a year, so last season's window is this one a
 * year back), so a past day of that season still reads its box scores. Oldest first. A day outside every
 * window scores nothing for the league, whatever MLB played that day.
 */
export function scoringWindows(saved: LeagueCalendar | null | undefined, seasonYear: number, lastRolloverSeason?: number | null, finalDay?: string | null): DayWindow[] {
  const cal = resolveCalendar(saved, seasonYear, "season");
  // The current season runs to its last scored day when the schedule goes past Season Ends (playoff weeks).
  const cur = { from: cal.openingDay, to: finalDay && finalDay > cal.seasonEnd ? finalDay : cal.seasonEnd };
  if (lastRolloverSeason == null || Number(lastRolloverSeason) !== seasonYear - 1) return [cur];
  const back = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
  // A date the league saved (or a schedule that ran past Season Ends) moves back a year; a default is last season's
  // own default, so a published Opening Day or last game this year never shifts the days last season scored.
  const prev = defaultCalendar(seasonYear - 1, "season");
  const from = saved?.openingDay && ISO.test(saved.openingDay) ? back(cur.from) : prev.openingDay;
  const to = (saved?.seasonEnd && ISO.test(saved.seasonEnd)) || cur.to !== cal.seasonEnd ? back(cur.to) : prev.seasonEnd;
  return [{ from, to }, cur];
}

export const inWindows = (date: string, windows: DayWindow[]) => windows.some((w) => date >= w.from && date <= w.to);

/** A stat range cut to the scored days: the latest window it overlaps, clipped to it; null when it misses every window. */
export function clampToWindows(from: string, to: string, windows: DayWindow[]): DayWindow | null {
  let best: DayWindow | null = null;
  for (const w of windows) {
    const f = from > w.from ? from : w.from, t = to < w.to ? to : w.to;
    if (f <= t && (!best || t > best.to)) best = { from: f, to: t };
  }
  return best;
}

/** The last scored day on or before `date`, or null when no window has started by then. */
export function lastScoredOn(date: string, windows: DayWindow[]): string | null {
  let out: string | null = null;
  for (const w of windows) if (w.from <= date) { const t = w.to < date ? w.to : date; if (!out || t > out) out = t; }
  return out;
}

/** A scheduled draft beside the one the calendar's Draft date is for (draftHub.keyDraftsOf): its own day and name. */
export interface KeyDraft { id: string; label: string; date: string }
/** Every scheduled draft a league's Key Dates name: `label` for the calendar's own Draft date where another draft shares the list, and the others. */
export interface KeyDrafts { label: string | null; more: KeyDraft[] }

export interface KeyDate { key: EditorCalendarKey | `draft:${string}`; label: string; help: string; date: string; daysAway: number; past: boolean }

/** How far off a key date is, as Key Dates prints it: "today", "in 1 day", "in 12 days", "3 days ago". */
export const daysAwayText = (daysAway: number): string =>
  daysAway === 0 ? "today" : daysAway < 0 ? `${-daysAway} day${daysAway === -1 ? "" : "s"} ago` : `in ${daysAway} day${daysAway === 1 ? "" : "s"}`;
/** The same as a short count for a list of dates ahead: "Today", "1 day", "36 days"; a past date keeps its "ago". */
export const daysLeftText = (daysAway: number): string => (daysAway === 0 ? "Today" : daysAway < 0 ? daysAwayText(daysAway) : `${daysAway} day${daysAway === 1 ? "" : "s"}`);

/**
 * The parts of the season a league uses (X01). A part set false leaves its date out; unset means used. `contracts` is the
 * other way round: only a league that sets it true (a contract league) shows the contract offseason's dates.
 */
export interface KeyDateUses { /** The season is open: a deadline before Opening Day asks nothing of a league that already drafted. */ inSeason?: boolean; draft?: boolean; keepers?: boolean; playoffs?: boolean; trades?: boolean; /** Cut-Down Day: false for a league whose rosters do not expand in the offseason, where the date changes no roster limit. */ cutDown?: boolean; /** Trades Reopen: false for a league that has not played a season, where trades were never closed. */ reopen?: boolean; contracts?: boolean; /** A contract league whose Free-Agent Auction is Blind Daily: its date defaults to Dec 1. */ blindAuction?: boolean; /** A contract league running arbitration (step 2b): its two dates show. */ arbitration?: boolean; /** A key date's sentence where this league's own replaces the stock one (leagueType.keyDateUses): the Free-Agent Auction's, by how the league runs it. */ help?: Partial<Record<EditorCalendarKey, string>>; /** The league's other scheduled drafts, each its own date. */ drafts?: KeyDrafts | null }
const USED_BY: Partial<Record<CalendarKey, keyof KeyDateUses>> = { draftDate: "draft", keeperDeadline: "keepers", playoffsStart: "playoffs", tradeDeadline: "trades", offseasonOpen: "reopen", cutDown: "cutDown" };
/** True when the league uses the part of the season this key date belongs to. */
export const keyDateUsed = (k: CalendarKey, uses: KeyDateUses = {}): boolean => (isArbitrationKey(k) ? uses.arbitration === true : isContractKey(k) ? uses.contracts === true : !(USED_BY[k] && uses[USED_BY[k]!] === false));
/** The calendar options a league's key dates read: a contract league's Rollover default (resolveCalendar). */
export const calendarOptsOf = (uses: KeyDateUses = {}): CalendarOpts => (uses.contracts ? { contracts: true, ...(uses.blindAuction ? { blindAuction: true } : {}) } : {});
/** The key dates a rule that says "after" or "until" reads, in the order the League Calendar names them. */
const RULE_DATES: readonly ShownCalendarKey[] = ["tradeDeadline", "cutDown", "keeperDeadline", "rollover"];
/**
 * The rule dates the League Calendar names for a league, lower case ("trade deadline", ...): only the ones it uses
 * (`uses`, from keyDateUses), so a best ball league, which makes no trades, names no trade deadline.
 */
export const ruleDateNames = (uses: KeyDateUses = {}): string[] => RULE_DATES.filter((k) => keyDateUsed(k, uses)).map((k) => CALENDAR_LABELS[k].toLowerCase());

// ── The commissioner's League Calendar editor ────────────────────────────────

/** The key dates the commissioner's editor lists, in its order: every shown date the league uses (`uses`), then a contract league's own. */
export const editorCalendarKeys = (uses: KeyDateUses = {}): EditorCalendarKey[] => [...SHOWN_CALENDAR_KEYS, ...CONTRACT_CALENDAR_KEYS, ...ARBITRATION_CALENDAR_KEYS].filter((k) => keyDateUsed(k, uses));

/** The note under a date the season plan sets (Season Calendar, Oct 8 2026): it shows in the editor but changes only there. */
export const PLANNED_DATE_NOTE = "Set by the Season Calendar.";

/** The line under the editor: which rules read these dates, and what a blank date means. */
export const calendarRulesLine = (uses: KeyDateUses, seasonYear: number): string =>
  `Every rule that says "after" or "until" reads these dates: ${ruleDateNames(uses).join(", ")}. Blank means the default for ${seasonYear}.`;

/**
 * The league drafted for a season whose keeper deadline has not come yet (a new league that drafts in December for a
 * Mar 1 deadline): the draft filled every roster and nobody has a season to keep players from, so nothing is declared or
 * locked until next season. Reads as true only before Opening Day; a deadline set after it is next season's.
 */
export const draftedBeforeKeepers = (league: { state?: string | null }, cal: { keeperDeadline?: string | null; openingDay?: string | null }, today: string): boolean =>
  String(league.state) === "in_season" && !!cal.keeperDeadline && !!cal.openingDay && cal.keeperDeadline < cal.openingDay && today < cal.openingDay;

/**
 * Every key date the league uses, with its distance from today, soonest first. Offseason Opens drops out while the
 * league is already in the offseason: a league rolled over to next season before its Nov 1 default would otherwise
 * show the offseason "opening" weeks after it began. A date for a part of the season the league
 * does not use (`uses`, from keyDateUses in leagueType.ts) is left out (X01).
 */
export function keyDates(cal: Required<LeagueCalendar>, today: string, uses: KeyDateUses = {}): KeyDate[] {
  const inOffseason = phaseOn(cal, today) === "offseason";
  const keys = editorCalendarKeys(uses).filter((k) => !(k === "offseasonOpen" && inOffseason && cal.offseasonOpen > today)
    && !(k === "keeperDeadline" && uses.inSeason && draftedBeforeKeepers({ state: "in_season" }, cal, today)));
  const out: KeyDate[] = keys.map((key) => {
    const daysAway = daysBetween(today, cal[key]);
    return { key, label: (key === "draftDate" && uses.drafts?.label) || keyDateLabel(key), help: keyDateHelp(key, uses), date: cal[key], daysAway, past: daysAway < 0 };
  });
  for (const d of uses.drafts?.more ?? []) {
    // A contract league's Rookie Draft and Free-Agent Auction have dates of their own: that day is already listed.
    if (out.some((k) => (k.key === "rookieDraft" || k.key === "faAuction") && k.date === d.date)) continue;
    const daysAway = daysBetween(today, d.date);
    out.push({ key: `draft:${d.id}`, label: d.label, help: "The day this draft is scheduled to start.", date: d.date, daysAway, past: daysAway < 0 });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

