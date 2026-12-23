/**
 * The phone League screens: the screens the League tab opens from its "More About the League" list,
 * each with its title, and which of them that list shows for a league. Pure, so the list's rules test without a DOM;
 * it moved out of DynastyLeague (League History hub, Oct 14 2026). The Record Book, Awards and Season History screens
 * are the League History hub's now: the list opens the hub, and an old link to one of them opens it too
 * (legacyHistorySearch in ./historyRoute).
 */
import { hostedCapConfig } from "@shared/hosted/contracts";
import { preDraftHiddenModules, preDraftModuleLine, type LeaguePreDraft } from "@shared/hosted/preDraft";

/** Every phone League screen in the order the "More About the League" list shows them, with the title each one opens under. */
export const LEAGUE_SCREENS = {
  standings: "Standings", games: "Live Games", trades: "Trade Market", waivers: "Waivers", hot: "Who Is Hot", news: "News and Injuries", transactions: "Transactions", activity: "Activity",
  power: "Power Rankings", grades: "Lineup Grades", schedule: "Schedule Comparison", picks: "Draft Picks", cap: "Cap Sheet", dues: "Dues", draft: "Draft", members: "Members",
  // Draft Setup: the commissioner's page, opened from Schedule the Draft, never a row of the list.
  draftSetup: "Draft Setup",
} as const;
export type LeagueScreen = keyof typeof LEAGUE_SCREENS;
/** The Draft Setup screen's `?view=` (Schedule the Draft opens it). */
export const DRAFT_SETUP_VIEW: LeagueScreen = "draftSetup";

/** A `?view=` value that names a League screen. */
export const isLeagueScreen = (v: string | null): v is LeagueScreen => !!v && Object.prototype.hasOwnProperty.call(LEAGUE_SCREENS, v);

/** The League page module a screen draws (shared/hosted/leaguePage.ts ids): its own key, but for the three named differently. */
const SCREEN_MODULE: Partial<Record<LeagueScreen, string>> = { grades: "lineupGrades", schedule: "scheduleCompare", cap: "capSheet" };
export const screenModule = (k: LeagueScreen): string => SCREEN_MODULE[k] ?? k;

/** One row of the "More About the League" list: a League screen, or the League History hub (its own tab). */
export type LeagueListRow = { kind: "screen"; key: LeagueScreen; label: string } | { kind: "history"; label: "League History" };

/** What decides the list's rows: the cap is on, a draft is in the room, the Draft screen has something to show
 *  (draftHubShows), the league plays head to head, the league grades lineups for this viewer (a team, a season under
 *  way, lineups a manager seats), the league trades, and where the league stands before its draft. */
export interface LeagueListFacts { capOn: boolean; draftLive: boolean; draftHub: boolean; h2h: boolean; grades?: boolean; /** False in a best ball league, which never trades (TRADE-1); unset reads as on. */ tradesOn?: boolean; /** The league read's `preDraft`: the screens that wait for rosters or the draft order stay out. */ preDraft?: LeaguePreDraft | null }

/** The list's rows in order, League History right after Draft Picks. Live Games and Transactions open from their own
 *  cards, so the list leaves them out; the Cap Sheet needs the cap on, Draft no draft in the room (it is pinned on top
 *  then) and something to show (DRAFT-4), Schedule Comparison a head-to-head league, Lineup Grades a graded league, and
 *  the Trade Market a league that trades. Before the draft, the screens that add up rosters wait for a team to hold a
 *  player and Draft Picks for the draft order (preDraftHiddenModules). Members is for everyone (TEAM-12): the
 *  commissioner's tools, or the read-only list. */
export function leagueListRows(f: LeagueListFacts): LeagueListRow[] {
  const waiting = new Set(preDraftHiddenModules(f.preDraft));
  const shown = (k: LeagueScreen) => k !== "draftSetup" && !waiting.has(screenModule(k)) && k !== "games" && k !== "transactions" && (k !== "cap" || f.capOn) && (k !== "draft" || (!f.draftLive && f.draftHub)) && (k !== "schedule" || f.h2h) && (k !== "grades" || !!f.grades) && (k !== "trades" || f.tradesOn !== false);
  // League History keeps the place after Draft Picks while that row waits for the draft order.
  return (Object.keys(LEAGUE_SCREENS) as LeagueScreen[]).flatMap((key): LeagueListRow[] => [
    ...(shown(key) ? [{ kind: "screen" as const, key, label: LEAGUE_SCREENS[key] }] : []),
    ...(key === "picks" ? [{ kind: "history" as const, label: "League History" as const }] : []),
  ]);
}

/**
 * The Cap Sheet screen and module show when the league has a salary cap (contracts.hostedCapConfig): the keeper
 * engine's Team Salary Cap or an old settings.cap. The phone list and the desktop page read this one gate.
 */
export const capScreenShows = (settings: unknown): boolean => !!hostedCapConfig(settings);

/** What decides whether a League screen has anything for this viewer: a team in the league, head-to-head weeks, a Draft
 *  block to show (draftHubShows), and where the league stands before its draft. */
export interface ScreenFacts { hasTeam: boolean; h2h: boolean; draftHub: boolean; preDraft?: LeaguePreDraft | null; /** False for a viewer who is not the commissioner: Draft Setup is theirs alone. */ commissioner?: boolean }

/** The one line a League screen shows in place of an empty body when a link opens it for a viewer it has nothing for
 *  (TEAM-2), or null when it has something. */
export function screenEmptyLine(key: LeagueScreen, f: ScreenFacts): string | null {
  if (key === "grades" && !f.hasTeam) return "Lineup Grades are for managers with a team in this league.";
  if (key === "schedule" && !f.h2h) return "Schedule Comparison is for head-to-head leagues. This league has no weekly matchups.";
  if (key === "draft" && !f.draftHub) return "The draft is over. Every pick is on the rosters and in the Transactions.";
  if (key === "draftSetup") return f.commissioner === false ? "Draft Setup is for the commissioner. The draft's rules show in the draft room once it is scheduled." : null;
  return preDraftModuleLine(f.preDraft, screenModule(key));
}
