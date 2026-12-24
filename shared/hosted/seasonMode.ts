/**
 * Offseason Mode and Season Mode. A season-format league
 * (dynasty, keeper, redraft) is in one of two modes:
 *
 *   season     roster rules are enforced (roster size, reserve spots, the
 *              legality sweep and its penalties); adds, claims and trades
 *              follow the league's normal rules.
 *   offseason  roster rules are paused: no legality issues, no reserve spot
 *              blocks, no sweep locks. Free agent adds and waiver claims are
 *              closed unless the commissioner opens them
 *              (settings.season.offseasonAdds). Trades stay open unless the
 *              commissioner closes them (settings.season.offseasonTrades).
 *              Drafts, keepers, rollover and contract moves are untouched.
 *
 * The mode is derived, not stored. Automatically it is Season Mode from
 * Opening Day, or from the end of the league's draft if that comes first
 * (the league's "in_season" state), through the final scored day (the later
 * of Season Ends and the last scheduled matchup, playoffs and consolation
 * included, and never before a started matchup that has not finished), and
 * Offseason Mode otherwise. A league in the "offseason" state is always in
 * Offseason Mode.
 *
 * The commissioner can switch by hand (settings.season.manual = { mode,
 * setOn }): Offseason Mode once the regular season is over, Season Mode any
 * time. A manual switch holds until the automatic mode next changes on its
 * own (Opening Day or the day after the final scored day), then the league
 * follows the calendar again.
 *
 * A best ball league is draft and hold in either mode: adds, drops, claims and trades are all
 * closed (draftAndHold), whatever the offseason switches say. The same gates refuse them, with the best ball
 * message (addsClosedMessage, tradesClosedMessage).
 *
 * Pure module shared by server and client. Postseason (October) leagues and
 * the fun formats are not season-format leagues and get null.
 */
import { resolveCalendar, type LeagueCalendar } from "./calendar";
import { bestBallLeagueOn, BEST_BALL_MOVES_CLOSED } from "./bestBallLeague";
import { fieldAt, spreadOf } from "./jsonRead";

export type SeasonMode = "season" | "offseason";

export const SEASON_MODE_LABELS: Record<SeasonMode, string> = { season: "Season Mode", offseason: "Offseason Mode" };

export interface SeasonSettings {
  /** The commissioner's switch, for the season it was made in (the rollover ends it). */
  manual?: { mode: SeasonMode; setOn: string; seasonYear?: number; by?: string } | null;
  /** Free agent adds and waiver claims in Offseason Mode. Default false. */
  offseasonAdds?: boolean;
  /** Trades in Offseason Mode. Default true. */
  offseasonTrades?: boolean;
}

export interface SeasonModeLeague {
  kind?: string | null;
  mode?: string | null;
  state: string;
  seasonYear: number;
  settings?: unknown;
}

/** What the server knows about the schedule; both optional (the calendar alone is the fallback). */
export interface ScheduleFacts {
  /** The latest ends_on of this season's matchups, playoffs included. */
  lastMatchupEnd?: string | null;
  /** True when a matchup that has started (starts_on <= today) is not final yet. */
  unfinishedStarted?: boolean;
  /** The day the league last moved into the "in_season" state (its draft finished), when known. */
  inSeasonSince?: string | null;
  /**
   * A contract league's Free-Agent Auction still decides the players nobody signed:
   * free-agent adds and claims wait for it, even after the rookie draft put the league in season.
   */
  faAuctionHolds?: boolean;
}

export interface SeasonModeInfo {
  mode: SeasonMode;
  seasonYear: number;
  /** What the calendar alone says today. */
  auto: SeasonMode;
  /** True when a commissioner switch decides the mode today. */
  manual: boolean;
  openingDay: string;
  /** The last scored day: Season Ends or the last matchup, whichever is later. */
  finalDay: string;
  /** The last regular-season day (the day before Playoffs Start when the league has playoffs). */
  regularSeasonEnd: string;
  /** The day the mode changes on its own, and to what; null when nothing on the calendar changes it. */
  changesOn: string | null;
  changesTo: SeasonMode | null;
  /** The day the current Season Mode run began (Opening Day or the manual switch); null in Offseason Mode. */
  seasonStartedOn: string | null;
  rosterRulesOn: boolean;
  addsOpen: boolean;
  /** Drops: closed only in a best ball league (Offseason Mode leaves them open). */
  dropsOpen: boolean;
  tradesOpen: boolean;
  /** A best ball league: no adds, drops, claims or trades in either mode. */
  draftAndHold: boolean;
  offseasonAdds: boolean;
  offseasonTrades: boolean;
  /** The commissioner may switch to Offseason Mode by hand today. */
  canSetOffseason: boolean;
  /** Present (true) while a contract league's Free-Agent Auction holds free-agent adds and claims closed. */
  faAuctionHolds?: true;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function shiftDay(iso: string, n: number): string {
  const t = new Date(`${iso}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

/** Season-format leagues only: dynasty-kind leagues (dynasty, keeper and redraft types) outside October. */
export function seasonModeApplies(league: { kind?: string | null; mode?: string | null }): boolean {
  return (!league.kind || league.kind === "dynasty") && league.mode !== "postseason";
}

export function seasonSettingsOf(settings: unknown): Required<Omit<SeasonSettings, "manual">> & { manual: SeasonSettings["manual"] } {
  const s = spreadOf(fieldAt(settings, "season"));
  const m = s.manual;
  const mode = fieldAt(m, "mode");
  const setOn = fieldAt(m, "setOn");
  const by = fieldAt(m, "by");
  const manual = m && (mode === "season" || mode === "offseason") && typeof setOn === "string" && ISO.test(setOn)
    ? { mode: mode as SeasonMode, setOn, seasonYear: Number(fieldAt(m, "seasonYear")) || Number(setOn.slice(0, 4)), ...(by ? { by: String(by) } : {}) }
    : null;
  return { manual, offseasonAdds: s.offseasonAdds === true, offseasonTrades: s.offseasonTrades !== false };
}

function hasPlayoffs(settings: unknown): boolean {
  return Number(fieldAt(settings, "playoffs", "teams") ?? 0) > 0;
}

/** The mode a league is in on `today` (an ISO day, Eastern), or null for a league the modes do not cover. */
export function resolveSeasonMode(league: SeasonModeLeague, today: string, facts: ScheduleFacts = {}): SeasonModeInfo | null {
  if (!seasonModeApplies(league)) return null;
  const cal = resolveCalendar(fieldAt(league.settings, "calendar") as LeagueCalendar | undefined, league.seasonYear, "season");
  const last = facts.lastMatchupEnd && ISO.test(facts.lastMatchupEnd) ? facts.lastMatchupEnd : null;
  let finalDay = last && last > cal.seasonEnd ? last : cal.seasonEnd;
  // A week that has started and not finished keeps the league in Season Mode until it is scored.
  if (facts.unfinishedStarted && league.state === "in_season" && today > finalDay) finalDay = today;
  const regularSeasonEnd = hasPlayoffs(league.settings) && cal.playoffsStart > cal.openingDay ? shiftDay(cal.playoffsStart, -1) : finalDay;
  // A league whose draft is done is in season even before Opening Day.
  const drafted = league.state === "in_season";
  const autoOn = (d: string): SeasonMode => (league.state === "offseason" || d > finalDay ? "offseason" : d >= cal.openingDay || drafted ? "season" : "offseason");
  const auto = autoOn(today);
  // The days the automatic mode flips, ascending.
  const boundaries = league.state === "offseason" ? [] : [cal.openingDay, shiftDay(finalDay, 1)].sort().filter((b) => autoOn(b) !== autoOn(shiftDay(b, -1)));
  const nextBoundaryAfter = (d: string) => boundaries.find((b) => b > d) ?? null;
  const s = seasonSettingsOf(league.settings);
  // A switch made for another season (before the rollover moved the year) no longer counts.
  if (s.manual && s.manual.seasonYear !== Number(league.seasonYear)) s.manual = null;
  let mode = auto, manual = false;
  if (s.manual && s.manual.mode !== auto && s.manual.setOn <= today) {
    const b = nextBoundaryAfter(s.manual.setOn);
    if (!b || today < b) { mode = s.manual.mode; manual = true; }
  }
  const next = nextBoundaryAfter(today);
  const changesTo = next ? autoOn(next) : null;
  const changesOn = next && changesTo !== mode ? next : null;
  // A league switched to Season Mode early keeps that start once Opening Day arrives, so grace clocks do not restart.
  const earlyStart = s.manual?.mode === "season" && s.manual.setOn < cal.openingDay && nextBoundaryAfter(s.manual.setOn) === cal.openingDay ? s.manual.setOn : null;
  const since = facts.inSeasonSince && ISO.test(facts.inSeasonSince) && facts.inSeasonSince <= today ? facts.inSeasonSince : null;
  const autoStart = drafted && (today < cal.openingDay || (since && since < cal.openingDay)) ? since ?? today : cal.openingDay;
  const seasonStartedOn = mode === "season" ? (manual ? s.manual!.setOn : earlyStart ?? autoStart) : null;
  const draftAndHold = bestBallLeagueOn(league.settings);
  // The Free-Agent Auction holds adds in Season Mode before Opening Day; the commissioner's Offseason Adds switch opens them anyway.
  const auctionHolds = !!facts.faAuctionHolds && mode === "season" && today < cal.openingDay && !s.offseasonAdds;
  return {
    mode, seasonYear: Number(league.seasonYear), auto, manual,
    openingDay: cal.openingDay, finalDay, regularSeasonEnd,
    changesOn, changesTo: changesOn ? changesTo : null,
    seasonStartedOn,
    rosterRulesOn: mode === "season",
    addsOpen: !draftAndHold && !auctionHolds && (mode === "season" || s.offseasonAdds),
    dropsOpen: !draftAndHold,
    tradesOpen: !draftAndHold && (mode === "season" || s.offseasonTrades),
    draftAndHold,
    offseasonAdds: s.offseasonAdds,
    offseasonTrades: s.offseasonTrades,
    canSetOffseason: mode === "season" && today > regularSeasonEnd,
    ...(auctionHolds ? { faAuctionHolds: true as const } : {}),
  };
}

/** The refusal for a free agent add or waiver claim in Offseason Mode with adds closed. */
export const ADDS_CLOSED_MESSAGE = "Free agent adds are closed in the offseason. The commissioner can open them in Settings.";
/** The refusal for a trade in Offseason Mode with trades closed. */
export const TRADES_CLOSED_MESSAGE = "Trades are closed in the offseason. The commissioner can open them in Settings.";

/** The refusal for a free agent add or waiver claim while a contract league's Free-Agent Auction is still to finish. */
export const FA_AUCTION_HOLDS_MESSAGE = "Free agent adds open when the Free-Agent Auction ends. Until then, unsigned players go through the auction.";
/** Why adds and claims are closed: the best ball message for a best ball league, the auction's while it holds them, else the offseason one. */
export const addsClosedMessage = (info: Pick<SeasonModeInfo, "draftAndHold" | "faAuctionHolds"> | null | undefined): string => (info?.draftAndHold ? BEST_BALL_MOVES_CLOSED : info?.faAuctionHolds ? FA_AUCTION_HOLDS_MESSAGE : ADDS_CLOSED_MESSAGE);
/** Why trades are closed: the best ball message for a best ball league, else the offseason one. */
export const tradesClosedMessage = (info: Pick<SeasonModeInfo, "draftAndHold"> | null | undefined): string => (info?.draftAndHold ? BEST_BALL_MOVES_CLOSED : TRADES_CLOSED_MESSAGE);

/** What is open in the offseason, the banner's second sentence: "Trades open, free agents closed." */
export function offseasonOpenLine(info: Pick<SeasonModeInfo, "tradesOpen" | "addsOpen">): string {
  const trades = info.tradesOpen ? "Trades open" : "Trades closed";
  const adds = info.addsOpen ? "free agents open" : "free agents closed";
  return `${trades}, ${adds}.`;
}

/** The notice's first words under an "Offseason" label (the desktop Team tab). */
export const OFFSEASON_PAUSED = "Roster rules paused.";

/** The offseason banner line for the league and team pages. */
export function offseasonBanner(info: SeasonModeInfo): string {
  return `Offseason: roster rules paused. ${offseasonOpenLine(info)}`;
}

/** The phone Team tab's one-line offseason alert: this head, with offseasonOpenLine behind its info. */
export const OFFSEASON_ALERT_HEAD = "Offseason: Roster Rules Paused";

/** The league has not opened its season yet: in setup, before its draft, or drafting. */
export const beforeSeasonOpens = (state: string | null | undefined): boolean => state === "setup" || state === "predraft" || state === "drafting";

/**
 * The line under Season Status: when the mode next changes on its own. `beforeSeason`: the league has not opened its
 * season yet (setup, before the draft, or drafting). Its draft's last pick opens the season, which starts Season Mode
 * that day even before Opening Day (resolveSeasonMode's `drafted`), so the line says both (SB10, Dec 4 2026: it named
 * Opening Day alone, eleven days after the league's draft). `day` prints an ISO day.
 */
export function seasonModeNextLine(info: Pick<SeasonModeInfo, "mode" | "changesOn" | "changesTo" | "openingDay">, day: (iso: string) => string, opts: { beforeSeason?: boolean } = {}): string {
  if (info.changesOn && info.changesTo) {
    const early = opts.beforeSeason && info.changesTo === "season" && info.changesOn === info.openingDay;
    return `${SEASON_MODE_LABELS[info.changesTo]} starts on its own ${day(info.changesOn)}${early ? ", or the day the draft finishes if that comes first" : ""}.`;
  }
  return info.mode === "offseason" ? "Season Mode starts on Opening Day once the rollover sets next season's dates." : "";
}

/** What each offseason switch does, the line under it in League Settings (Season Status) and in the setup wizard. */
export const OFFSEASON_ADDS_HINT = "Off: nobody adds free agents or makes waiver claims until Season Mode starts. Drafts still fill rosters.";
export const OFFSEASON_TRADES_HINT = "On: teams can trade players and picks all offseason. Roster limits do not apply to the deal.";

/** Validate a commissioner patch to settings.season. */
export function normalizeSeasonPatch(patch: unknown): { error: string } | { value: { offseasonAdds?: boolean; offseasonTrades?: boolean } } {
  const out: { offseasonAdds?: boolean; offseasonTrades?: boolean } = {};
  const adds = fieldAt(patch, "offseasonAdds");
  if (adds !== undefined) {
    if (typeof adds !== "boolean") return { error: "offseasonAdds must be true or false" };
    out.offseasonAdds = adds;
  }
  const trades = fieldAt(patch, "offseasonTrades");
  if (trades !== undefined) {
    if (typeof trades !== "boolean") return { error: "offseasonTrades must be true or false" };
    out.offseasonTrades = trades;
  }
  return { value: out };
}
