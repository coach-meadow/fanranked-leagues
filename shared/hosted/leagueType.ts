/**
 * The league type a commissioner picked, read back from a saved league. Guillotine and Best Ball
 * are saved as redraft leagues with their format fixed on in settings (settings.guillotine.enabled,
 * settings.bestBallLeague.enabled), so the type is that flag first and the saved league_type after. No settings write
 * may turn either flag on or off. Pure module shared by server and client.
 */
import { LEAGUE_TYPES, type SavedLeagueTypeChoice } from "./setup";
import { guillotineOn } from "./guillotine";
import { bestBallLeagueOn } from "./bestBallLeague";
import { keeperRules, usesKeepers } from "./keeperRules";
import { contractModeOn, arbitrationOn, faAuctionModeOf } from "./keeperSalaryCap";
import { faAuctionCalendarHelp } from "./blindAuction";
import { bracketPlayed } from "./playoffEligibility";
import { isFunKind, KIND_NAME, isSeasonKind } from "./funRules";
import type { KeyDateUses, KeyDrafts } from "./calendar";
import { resolveRules, type SavedRules } from "./rules";

/**
 * The league type as the commissioner picked it: Guillotine or Best Ball from their flags, else the saved league_type.
 * A league made from the wizard's Contract type reads back as the Dynasty league it is saved as. Every rule
 * that asks what kind of league this is reads this (the rookie draft, the dynasty board, the format the phone apps
 * decode), so a contract league keeps all of a dynasty league's. Its NAME is another matter: leagueTypeLabelOf.
 */
export function leagueTypeChoiceOf(league: { leagueType?: string | null; settings?: unknown }): SavedLeagueTypeChoice {
  if (guillotineOn(league.settings)) return "guillotine";
  if (bestBallLeagueOn(league.settings)) return "best_ball";
  return league.leagueType === "keeper" || league.leagueType === "redraft" ? league.leagueType : "dynasty";
}

/**
 * The draft room's mode for a hosted draft: a rookie draft, a dynasty startup, else a keeper or redraft startup. Guillotine and Best Ball are
 * saved as redraft leagues, so they run in redraft mode.
 */
export function liveRoomMode(draftType: string | null | undefined, leagueType: string | null | undefined): "startup" | "redraft" | "rookie" {
  if (draftType === "rookie") return "rookie";
  return leagueType === "keeper" || leagueType === "redraft" ? "redraft" : "startup";
}

/**
 * Does a hosted draft's room show the redraft market's ADP (the room's ADP column and the phone rows' value)? Every
 * full-season league's main draft: keeper and redraft leagues, and a dynasty or contract league's startup too. It is one season's market shown beside a board that ranks for many,
 * so there it is a number to read, never a rank or a recommendation (draftReadsMarketAdp). A rookie draft, an in-season
 * supplemental draft and a MiLB draft show none (the market lists almost nobody in them), nor does a fun format.
 */
export function draftShowsMarketAdp(league: { kind?: string | null }, draftType: string | null | undefined): boolean {
  return isSeasonKind(league.kind) && draftType === "startup";
}

/**
 * Does a hosted draft's room act on the redraft ADP market (Best Value, Nov 2026)? A full-season league's main draft in
 * the room's redraft mode (keeper and redraft leagues, Guillotine and Best Ball with them), the draft the solo redraft
 * mock models with ADP. A dynasty startup shows the market's ADP (draftShowsMarketAdp) but never reads it as value, as
 * the dynasty startup and prospect mocks read none.
 */
export function draftReadsMarketAdp(league: { kind?: string | null; leagueType?: string | null }, draftType: string | null | undefined): boolean {
  return draftShowsMarketAdp(league, draftType) && liveRoomMode(draftType, league.leagueType) === "redraft";
}

/** A contract league's name, the wizard's own card name for it. */
const CONTRACT_LABEL = LEAGUE_TYPES.find((t) => t.key === "contract")!.label;
/**
 * The league runs on contracts and so is named Contract: Contract Mode is on, whether the league came from the wizard's Contract card or from the Keepers step's
 * old switch, and whichever type it is saved as (dynasty, or keeper from that switch). Guillotine and Best Ball keep
 * their own names. Only the name: nothing is stored, and leagueTypeChoiceOf still answers every rule.
 */
export const namedContract = (league: { leagueType?: string | null; settings?: unknown }): boolean => {
  const type = leagueTypeChoiceOf(league);
  return type !== "guillotine" && type !== "best_ball" && contractModeOn(league.settings);
};
/**
 * The league type's name ("Dynasty", "Contract", "Guillotine", "Best Ball", ...), the way the league header shows it.
 * The one place a saved league's type is put into words: every page, email, card and prompt that names it reads this
 * (or hostedFormatLabelOf, for a list that also holds the fun formats). `o.bestBall`: a synced league its host runs as
 * best ball, stored as redraft, is named Best Ball, so
 * the league card and the league list say the same word.
 */
export const leagueTypeLabelOf = (league: { leagueType?: string | null; settings?: unknown }, o: { bestBall?: boolean | null } = {}): string =>
  o.bestBall ? LEAGUE_TYPES.find((t) => t.key === "best_ball")!.label
    : namedContract(league) ? CONTRACT_LABEL : LEAGUE_TYPES.find((t) => t.key === leagueTypeChoiceOf(league))!.label;

import type { HostedFormat } from "./hostedFormats";
export { HOSTED_FORMATS, type HostedFormat } from "./hostedFormats";

/** A hosted format's name: a fun format's ("Long Ball", "October Box Pool"), else its league type's ("Best Ball"); Dynasty for one this module does not know. */
export const hostedFormatLabel = (format: string | null | undefined): string =>
  isFunKind(format) ? KIND_NAME[format] : (LEAGUE_TYPES.find((t) => t.key === String(format)) ?? LEAGUE_TYPES[0]).label;

/**
 * A hosted league's format by name, for a list that holds every kind of league: a fun format's own name, else the
 * league type's (leagueTypeLabelOf, so a contract league is Contract). hostedFormatLabel names a format KEY, which a
 * contract league does not have (its key is the dynasty or keeper league it is saved as), so a server list sends this
 * beside the key as `formatLabel`, and a page that shows a league's format by name shows it.
 */
export const hostedFormatLabelOf = (league: { kind?: string | null; leagueType?: string | null; settings?: unknown }): string =>
  isFunKind(league.kind) ? KIND_NAME[league.kind] : leagueTypeLabelOf(league);

/** A hosted league's format: a fun kind as itself, else the league type the commissioner picked. */
export function hostedFormatOf(league: { kind?: string | null; leagueType?: string | null; settings?: unknown }): HostedFormat {
  if (isFunKind(league.kind)) return league.kind as HostedFormat;
  return leagueTypeChoiceOf(league);
}

/**
 * A keeper league's yearly draft. A keeper league that came over from another host has played
 * before, so every draft it holds on a "startup" row is its Keeper Draft: the players its teams keep are off the board.
 * A league made here has nobody to keep at its first draft, which stays the Startup Draft; its later ones are named by
 * draftHub.yearlyAuctionOf. A contract league's drafts keep their own names.
 */
export function keeperDraftOf(d: { type?: string | null }, league: { leagueType?: string | null; settings?: unknown } | null | undefined): boolean {
  const s = league?.settings as { importedFrom?: unknown } | null | undefined;
  return (d.type ?? "startup") === "startup" && league?.leagueType === "keeper" && !!s?.importedFrom && keeperRules(s).count > 0 && !contractModeOn(s);
}

/** The Draft key date's sentence while nothing is scheduled for it. */
export const DRAFT_DATE_PLANNED_HELP = "Planned, not scheduled yet. The draft starts only once the commissioner sets its start time from the League tab.";
/** The Draft key date's sentence in a keeper league that drafts every year. */
export const KEEPER_DRAFT_DATE_HELP = "The league's keeper draft.";

/**
 * Whether a league still before its draft has one that will start: false with no draft row, or with one that has no
 * start time (the clock worker starts only a draft with a time; an offline draft has none and needs none). Null once
 * the league is drafting or playing, where the question is over. `newest` is the league's newest draft as the league
 * read carries it.
 */
export function draftScheduledFact(state: string | null | undefined, newest: { draftAt?: string | null; draftStatus?: string | null; mode?: string | null } | null | undefined): boolean | null {
  if (state !== "setup" && state !== "predraft") return null;
  if (!newest?.draftStatus) return false;
  if (newest.draftStatus !== "scheduled") return true;
  return !!newest.draftAt || newest.mode === "offline";
}

/** What keyDateUses reads from a league row or the league view: its kind, its type and the settings it is set up with. */
interface KeyDateLeague {
  kind?: string | null;
  state?: string | null;
  /** leagueLifecycle.hasPlayedASeason, passed by the server: the league finished a season on FanRanked. Unknown (unset) counts as played. */
  hasPlayedASeason?: boolean | null;
  leagueType?: string | null;
  /** draftScheduledFact, passed by the server: false while a league still before its draft has none with a start time. Unset says nothing. */
  draftScheduled?: boolean | null;
  /** draftHub.keyDraftsOf, passed by the server: the scheduled drafts the calendar's one Draft date does not cover. */
  keyDrafts?: KeyDrafts | null;
  settings?: { calendar?: { draftDate?: string | null; [key: string]: unknown } | null; scoring?: { format?: string | null; [key: string]: unknown } | null; playoffs?: { teams?: unknown; [key: string]: unknown } | null; [section: string]: unknown } | null;
}

/**
 * The parts of the season a league uses, for its Key Dates (X01): a Draft date only once the draft row, an import or
 * the commissioner set one (never the made-up default), Keeper Deadline only with keepers, Playoffs Start only with a
 * bracket, and Trade Deadline only where trades are open (a best ball league is draft and hold, seasonMode.ts). Cut-Down
 * Day only where rosters expand in the offseason and the cut is enforced: with no expansion
 * the roster limit is the same on both sides of the date (rules.ts rosterLimitFor), so the managers' Key Dates listed a
 * deadline no rule of the league used. Fun kinds keep their own calendars, so every date counts there.
 */
export function keyDateUses(league: KeyDateLeague): KeyDateUses {
  if (!isSeasonKind(league.kind)) return {};
  // The Draft date's own sentence: a date nothing is scheduled for says so (DE9, Dec 4 2026: an imported draft day read
  // like a scheduled draft), and a keeper league's yearly draft is not a startup or rookie draft (LW6).
  const draftHelp = league.draftScheduled === false ? DRAFT_DATE_PLANNED_HELP : keeperDraftOf({ type: "startup" }, league) ? KEEPER_DRAFT_DATE_HELP : null;
  const contractHelp = contractModeOn(league.settings) ? { faAuction: faAuctionCalendarHelp(league.settings) } : null;
  const help = draftHelp || contractHelp ? { help: { ...(draftHelp ? { draftDate: draftHelp } : {}), ...(contractHelp ?? {}) } } : {};
  return {
    draft: Boolean(league.settings?.calendar?.draftDate),
    keepers: usesKeepers(league),
    ...(league.state === "in_season" ? { inSeason: true } : {}),
    playoffs: bracketPlayed(league.settings?.scoring?.format, league.settings?.playoffs?.teams),
    trades: !bestBallLeagueOn(league.settings),
    reopen: tradesEverClosed(league),
    cutDown: cutDownApplies(league.settings),
    // A contract league also shows its offseason: the Decision Window, the Roster Deadline, the
    // Rookie Draft and the Free-Agent Auction, and its Rollover defaults to a week after the season.
    // Its Free-Agent Auction date reads as the league runs it: blind daily, or live with its days to pick years.
    ...(contractModeOn(league.settings) ? { contracts: true, ...(faAuctionModeOf(league.settings) === "blind" ? { blindAuction: true } : {}) } : {}),
    ...help,
    ...(league.keyDrafts?.more.length ? { drafts: league.keyDrafts } : {}),
    // Arbitration (step 2b, off by default): its window's two dates.
    ...(arbitrationOn(league.settings) ? { arbitration: true } : {}),
  };
}

/**
 * The parts of the season a commissioner's League Calendar editor lists dates for (the app's GET /commish/key-dates):
 * keyDateUses, as the managers' Key Dates read it, except the Draft Date always shows, since the editor is where it is
 * set. So a redraft league lists no Keeper Deadline, a Roto league no Playoffs Start, a first-season league no Trades
 * Reopen. The website's League Settings editor (DynastySettings.tsx) lists the same rows from the same inputs.
 */
export function editorKeyDateUses(league: KeyDateLeague): KeyDateUses {
  // Cut-Down Day always shows here too: the phase still reads it (calendar.ts phaseOn), and the editor is where it is set.
  const { draft: _draft, cutDown: _cutDown, inSeason: _inSeason, ...uses } = keyDateUses(league);
  return uses;
}

/** True when a league's Cut-Down Day changes a roster limit: its rosters expand in the offseason and the cut is enforced. */
function cutDownApplies(settings: KeyDateLeague["settings"]): boolean {
  const off = resolveRules((settings as { rules?: SavedRules | null } | null | undefined)?.rules).roster.offseason;
  return off.expandedMax > 0 && off.enforceCutDown;
}

/**
 * Trades Reopen only means something to a league entering at least its second season: a first-season league never
 * closed trades, so "Trades Reopen today" is nonsense. True once the league has played a season or
 * sits in the offseason after one; a caller that cannot say (the fact is unset) keeps the date.
 */
export function tradesEverClosed(league: { state?: string | null; hasPlayedASeason?: boolean | null }): boolean {
  return league.state === "offseason" || league.hasPlayedASeason !== false;
}
