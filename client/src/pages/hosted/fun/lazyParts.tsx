/**
 * Lazy league panels (speed pass, Sep 26 2026). The league page used to ship
 * every tab, every format and every settings screen in one 233 KB (gzip)
 * chunk before it could draw the home tab. Each export here is the same
 * component under the same name, loaded on first render from its own chunk
 * inside its own Suspense boundary, so a shell swaps
 * `import { X } from "./X"` for `import { X } from "./lazyParts"` and
 * nothing else changes.
 *
 * Fallbacks hold the space the panel will take so nothing jumps: "page" for
 * a whole league format, "tab" for a tab body, "panel" for a card, "none" for
 * sheets and cards that often render nothing (a skeleton that then vanished
 * would be the jump). useIdlePrefetch warms the chunks one by one after the
 * first paint, so switching tabs stays instant.
 */
import { useEffect } from "react";
import { loadContestCard } from "@/lib/siteContest";
import { loadFantraxLiveDraftCard, loadImportReview } from "@/lib/siteImportParts";
import { preloadPlayerProfile } from "./PlayerCard";
import { lazyPart, type Preloadable } from "./lazyPart";
import { warmInOrder } from "./warmInOrder";

export { PartSkeleton } from "./lazyPart";

// ── The season shell (a side game brings its own pages, client/src/games) ─────
const dynasty = () => import("./DynastyLeague");
export const DynastyPhone = lazyPart(dynasty, "DynastyPhone", "page");
export const DynastyDesktop = lazyPart(dynasty, "DynastyDesktop", "page");

// ── Tab bodies ───────────────────────────────────────────────────────────────
export const PlayoffAvailable = lazyPart(() => import("./AvailablePlayers"), "PlayoffAvailable", "tab");
export const LongBallAvailable = lazyPart(() => import("./AvailablePlayers"), "LongBallAvailable", "tab");
export const DynastyTab = lazyPart(() => import("./DynastyTab"), "DynastyTab", "tab");
export const RulesTab = lazyPart(() => import("./RulesTab"), "RulesTab", "tab");
export const ChatTab = lazyPart(() => import("./ChatTab"), "ChatTab", "tab");
/** The same chat laid out for the desktop season shell, with its threads and side games beside it. */
export const ChatDesk = lazyPart(() => import("./ChatDesk"), "ChatDesk", "tab");
export const DynastySettings = lazyPart(() => import("./DynastySettings"), "DynastySettings", "tab");
/** Connect a Discord Server: the commissioner's five steps, opened from League Settings. */
export const DiscordSetup = lazyPart(() => import("./DiscordSetup"), "DiscordSetup", "tab");
/** The Front Office: a contract league's books, contracts and cap for the seasons ahead, in its own chunk. */
export const FrontOffice = lazyPart(() => import("./frontOffice/FrontOffice"), "FrontOffice", "tab");
/** A keeper league's and a dynasty league's Front Office, each in its own chunk: a league loads only its own. */
export const KeeperFrontOffice = lazyPart(() => import("./frontOffice/keeper/KeeperFrontOffice"), "KeeperFrontOffice", "tab");
export const DynastyFrontOffice = lazyPart(() => import("./frontOffice/dynasty/DynastyFrontOffice"), "DynastyFrontOffice", "tab");

// ── League tab and League screens ────────────────────────────────────────────
const leagueHome = () => import("./LeagueHome");
export const KeyDatesLine = lazyPart(leagueHome, "KeyDatesLine", "none");
export const HomeMatchups = lazyPart(leagueHome, "HomeMatchups", "panel");
export const CommissionerCard = lazyPart(leagueHome, "CommissionerCard", "none");
export const RecentMoves = lazyPart(leagueHome, "RecentMoves", "panel");
export const MyTeamSnapshot = lazyPart(leagueHome, "MyTeamSnapshot", "panel");
export const BestAvailable = lazyPart(leagueHome, "BestAvailable", "panel");
export const ChatPreview = lazyPart(leagueHome, "ChatPreview", "panel");
export const TonightInMlb = lazyPart(leagueHome, "TonightInMlb", "panel");
const pastSeason = () => import("./PastSeasonHome");
export const SeasonPicker = lazyPart(pastSeason, "SeasonPicker", "none");
export const PastPodium = lazyPart(pastSeason, "PastPodium", "none");
export const PastStandings = lazyPart(pastSeason, "PastStandings", "none");
export const LedgerMovesPage = lazyPart(() => import("./TransactionLedger"), "LedgerMovesPage", "tab");
export const MovesDesk = lazyPart(() => import("./MovesDesk"), "MovesDesk", "tab");
export const TransactionLedger = lazyPart(() => import("./TransactionLedger"), "TransactionLedger", "panel");
export const TradesPanel = lazyPart(() => import("./TradesPanel"), "TradesPanel", "panel");
export const TradeMarketPage = lazyPart(() => import("./TradeMarketDesk"), "TradeMarketPage", "panel");
export const WaiversPanel = lazyPart(() => import("./WaiversPanel"), "WaiversPanel", "panel");
export const YourClaims = lazyPart(() => import("./YourClaims"), "YourClaims", "none");
export const TradeBlockPanel = lazyPart(() => import("./TradeBlockPanel"), "TradeBlockPanel", "panel");
export const MyBlockDialog = lazyPart(() => import("./MyBlockDesk"), "MyBlockDialog", "none");
// The desktop's My Team parts a team opens now and then: the Team Log, the days before a draft, the offseason notice.
/** Commissioner Mode: the Minors and IL override and the draft pick owners, loaded once it is on. */
export const OverrideSection = lazyPart(() => import("./OverrideSteps"), "OverrideSection", "none");
export const OverrideConfirm = lazyPart(() => import("./OverrideSteps"), "OverrideConfirm", "none");
export const PickOwnerEditor = lazyPart(() => import("./PickOwnerEditor"), "PickOwnerEditor", "none");
export const TeamLogViews = lazyPart(() => import("./TeamLogViews"), "TeamLogViews", "panel");
const preDraftDesktop = () => import("./PreDraftDesktop");
export const PreDraftSteps = lazyPart(preDraftDesktop, "PreDraftSteps", "none");
export const RosterToFill = lazyPart(preDraftDesktop, "RosterToFill", "panel");
export const OffseasonNotice = lazyPart(() => import("./OffseasonNotice"), "OffseasonNotice", "none");
export const CapSheet = lazyPart(() => import("./CapSheet"), "CapSheet", "panel");
/** A contract league's own cards on the desktop's My Team tab. */
export const ContractDesk = lazyPart(() => import("./contractDesk/ContractDesk"), "ContractDesk", "none");
export const KeptDesk = lazyPart(() => import("./contractDesk/ContractDesk"), "KeptDesk", "none");
/** My Contracts on the desktop's Dynasty tab: the Cap Sheet and my five seasons. */
export const CapDesk = lazyPart(() => import("./contractDesk/CapDesk"), "CapDesk", "panel");
export const CapSheetCard = lazyPart(() => import("./CapSheetCard"), "CapSheetCard", "none");
export const DraftHub = lazyPart(() => import("./DraftHub"), "DraftHub", "panel");
export const TeamDraftHeadRight = lazyPart(() => import("./DraftHub"), "TeamDraftHeadRight", "none");
export const DraftSetupPage = lazyPart(() => import("./DraftSetupPage"), "DraftSetupPage", "tab");
export const SetupChecklist = lazyPart(() => import("./SetupChecklist"), "SetupChecklist", "none");
export const RoomHouseVote = lazyPart(() => import("./RoomHouseVote"), "RoomHouseVote", "none");
export const WhatsNewCard = lazyPart(() => import("./WhatsNewCard"), "WhatsNewCard", "none");
export const ImportReview = lazyPart(loadImportReview, "ImportReview", "none");
export const FantraxLiveDraftCard = lazyPart(loadFantraxLiveDraftCard, "FantraxLiveDraftCard", "none");
export const NewsFeed = lazyPart(() => import("./NewsFeed"), "NewsFeed", "panel");
export const IntlBoard = lazyPart(() => import("./IntlBoard"), "IntlBoard", "none");
export const BracketPanel = lazyPart(() => import("./PlayoffBracket"), "BracketPanel", "none");
export const RecordBook = lazyPart(() => import("./RecordBook"), "RecordBook", "panel");
export const AwardsPanel = lazyPart(() => import("./RecordBook"), "AwardsPanel", "panel");
/** The hub's Records view on the desktop; the phone draws the two panels above. */
export const RecordsDesk = lazyPart(() => import("./recordsDesk"), "RecordsDesk", "tab");
// The Season Viewer's Final tab (League History PR 7c): both often render nothing (a season with no awards or marks).
export const SeasonAwardsStrip = lazyPart(() => import("./RecordBook"), "SeasonAwardsStrip", "none");
export const SeasonMarks = lazyPart(() => import("./RecordBook"), "SeasonMarks", "none");
export const DuesPanel = lazyPart(() => import("./DuesPanel"), "DuesPanel", "panel");
export const PicksBoard = lazyPart(() => import("./PicksBoard"), "PicksBoard", "panel");
/** The desktop League tab's Dues, Draft Picks and Members cards; the phone draws the panels beside them. */
export const DuesCard = lazyPart(() => import("./DuesCard"), "DuesCard", "panel");
export const LeaguePicksGrid = lazyPart(() => import("./LeaguePicksGrid"), "LeaguePicksGrid", "panel");
export const MembersCard = lazyPart(() => import("./MembersCard"), "MembersCard", "panel");
export const PowerTable = lazyPart(() => import("./PowerPanel"), "PowerTable", "panel");
export const PowerCard = lazyPart(() => import("./PowerPanel"), "PowerCard", "none");
export const WindowCard = lazyPart(() => import("./PowerPanel"), "WindowCard", "panel");
/** The desktop League tab's Playoff Odds and Contend or Rebuild; the phone and the team page draw WindowCard. */
export const PlayoffOddsCard = lazyPart(() => import("./PlayoffOddsCard"), "PlayoffOddsCard", "none");
export const TeamWindowCard = lazyPart(() => import("./TeamWindowCard"), "TeamWindowCard", "none");
export const CategoryTargetsCard = lazyPart(() => import("./CategoryTargetsCard"), "CategoryTargetsCard", "panel");
export const TargetsPanel = lazyPart(() => import("./TargetsPanel"), "TargetsPanel", "panel");
// Lineup Grade: both hide themselves where the league has no grade.
export const LineupGradeCard = lazyPart(() => import("./LineupGrade"), "LineupGradeCard", "none");
export const LineupGradesTable = lazyPart(() => import("./LineupGrade"), "LineupGradesTable", "none");
export const WinLinesCard = lazyPart(() => import("./WinLines"), "WinLinesCard", "none");
export const WinLinesPanel = lazyPart(() => import("./WinLines"), "WinLinesPanel", "none");
// The Grand Prize card: it draws nothing until the server says what to show, so no placeholder.
export const GrandPrizeLeagueCard = lazyPart(loadContestCard, "GrandPrizeLeagueCard", "none");
export const HotPanel = lazyPart(() => import("./HotPanel"), "HotPanel", "panel");
export const HotCard = lazyPart(() => import("./HotPanel"), "HotCard", "none");
export const CategoryStandings = lazyPart(() => import("./CategoryStandings"), "CategoryStandings", "panel");
/** The desktop League tab's Category Standings and This Week cards. */
export const CategoryStandingsCard = lazyPart(() => import("./CategoryStandingsCard"), "CategoryStandingsCard", "panel");
export const ThisWeekCard = lazyPart(() => import("./ThisWeekCard"), "ThisWeekCard", "none");
/** The desktop Standings card's own views for roto and season points, and the card under each. */
const standingsViews = () => import("./StandingsViews");
export const RotoStandings = lazyPart(standingsViews, "RotoStandings", "panel");
export const PointsStandings = lazyPart(standingsViews, "PointsStandings", "panel");
export const MyCategoriesCard = lazyPart(standingsViews, "MyCategoriesCard", "none");
export const WeekPointsCard = lazyPart(standingsViews, "WeekPointsCard", "none");
/** The League tab's own full screens on a computer. */
export const GamesScreen = lazyPart(() => import("./deskScreens/GamesScreen"), "GamesScreen", "tab");
export const WaiversScreen = lazyPart(() => import("./deskScreens/WaiversScreen"), "WaiversScreen", "tab");
export const NewsScreen = lazyPart(() => import("./deskScreens/NewsScreen"), "NewsScreen", "tab");
export const HotScreen = lazyPart(() => import("./deskScreens/HotScreen"), "HotScreen", "tab");
export const GradesScreen = lazyPart(() => import("./deskScreens/GradesScreen"), "GradesScreen", "tab");
export const SeasonSchedule = lazyPart(() => import("./SeasonSchedule"), "SeasonSchedule", "panel");
// Customize Your League Page: modules a member can add to the desktop League tab.
export const ProspectsCard = lazyPart(() => import("./ProspectsPanel"), "ProspectsCard", "none");
export const SeasonLineCard = lazyPart(() => import("./SeasonLineCard"), "SeasonLineCard", "panel");
// My Team rail: the desktop side rail; its cards hide themselves when empty, so no placeholder.
export const TeamRail = lazyPart(() => import("./TeamRail"), "TeamRail", "none");
/** The desktop League tab's Schedule and My Season. */
export const ScheduleCard = lazyPart(() => import("./ScheduleCard"), "ScheduleCard", "panel");
export const MySeasonCard = lazyPart(() => import("./MySeasonCard"), "MySeasonCard", "panel");
export const MySeason = lazyPart(() => import("./MySeason"), "MySeason", "panel");
/** The desktop Matchups tab, and its card with no schedule. */
const matchupsDesktop = () => import("./matchups/MatchupsDesktop");
export const MatchupsDesktop = lazyPart(matchupsDesktop, "MatchupsDesktop", "tab");
export const NoScheduleSteps = lazyPart(matchupsDesktop, "NoScheduleSteps", "tab");
export const MatchupDetail = lazyPart(() => import("./MatchupDetail"), "MatchupDetail", "tab");
export const ConstitutionPanel = lazyPart(() => import("./ConstitutionPanel"), "ConstitutionPanel", "none");
export const DraftActions = lazyPart(() => import("./ScheduleDraft"), "DraftActions", "panel");
export const RescheduleForm = lazyPart(() => import("./ScheduleDraft"), "RescheduleForm", "panel");
// Trade history: the per-trade report at ?report=<trade id>.
export const TradeReport = lazyPart(() => import("./TradeReport"), "TradeReport", "tab");
export const LeagueHistoryTab = lazyPart(() => import("./LeagueHistoryTab"), "LeagueHistoryTab", "tab");
// The hub's Drafts view, apart from the hub because it brings the draft room's board with it.
export const DraftsView = lazyPart(() => import("./DraftsView"), "DraftsView", "panel");
export const SeasonDraftDesk = lazyPart(() => import("./SeasonDraftDesk"), "SeasonDraftDesk", "panel");
// The League History hub: Seasons, Drafts, Records, Teams and Trades under the League History tab.
export const LeagueHistoryHub = lazyPart(() => import("./LeagueHistoryHub"), "LeagueHistoryHub", "tab");
// The hub's Teams view (League History PR 9c): All-Time Standings and the Franchise Card.
export const AllTimeStandings = lazyPart(() => import("./TeamsHistory"), "AllTimeStandings", "panel");
export const FranchiseCard = lazyPart(() => import("./TeamsHistory"), "FranchiseCard", "panel");
/** The same view on the desktop: Finish Dots, and the Franchise Card in the list's place. */
export const TeamsDesk = lazyPart(() => import("./teamsDesk"), "TeamsDesk", "tab");
export const FranchiseDesk = lazyPart(() => import("./franchiseDesk"), "FranchiseDesk", "tab");
// The desktop League tab's League History card, where the Record Book, Awards and Season History were.
export const LeagueHistoryCard = lazyPart(() => import("./LeagueHistoryCard"), "LeagueHistoryCard", "panel");
// Keeper and Dynasty Values, Phase 3: the League tab's Keeper Market, in leagues that keep players.
export const KeeperMarketCard = lazyPart(() => import("./KeeperMarket"), "KeeperMarketCard", "none");
// Phase 4 (surface 11): Dynasty Power, each team's Frank value over its roster for the next three seasons.
export const DynastyPowerCard = lazyPart(() => import("./DynastyPower"), "DynastyPowerCard", "none");

// The phone League tab's own modules and the screens behind it, a chunk each.
const phoneHome = () => import("./phoneLeague/home");
export const PhoneThisWeek = lazyPart(phoneHome, "PhoneThisWeek", "panel");
export const PhoneStandings = lazyPart(phoneHome, "PhoneStandings", "panel");
export const PhoneMoreList = lazyPart(phoneHome, "PhoneMoreList", "panel");
const phoneScreens = () => import("./phoneLeague/screens");
export const PhonePower = lazyPart(phoneScreens, "PhonePower", "panel");
export const PhoneGrades = lazyPart(phoneScreens, "PhoneGrades", "panel");
export const PhoneDraftPicks = lazyPart(phoneScreens, "PhoneDraftPicks", "panel");
export const PhoneDraft = lazyPart(phoneScreens, "PhoneDraft", "panel");

// ── Parts of a tab that most visits never draw ───────────────────────────────
/** What a commissioner does with the seats, and the plain list everyone else gets. */
const members = () => import("./MembersPanel");
export const MembersPanel = lazyPart(members, "MembersPanel", "panel");
export const MembersList = lazyPart(members, "MembersList", "panel");
export const MembersTable = lazyPart(() => import("./MembersTable"), "MembersTable", "panel");
export const BuildScheduleButton = lazyPart(() => import("./SchedulePanel"), "BuildScheduleButton", "none");
export const ScheduleComparePanel = lazyPart(() => import("./ScheduleCompare"), "ScheduleComparePanel", "panel");
export const ScheduleCompareCard = lazyPart(() => import("./ScheduleCompareCard"), "ScheduleCompareCard", "none");
export const ChoppingBlock = lazyPart(() => import("./ChoppingBlock"), "ChoppingBlock", "panel");
export const PreDraftRankings = lazyPart(() => import("./PreDraftRankings"), "PreDraftRankings", "panel");
export const RulesBody = lazyPart(() => import("./rules"), "RulesBody", "panel");
/** What a player would be worth kept: a team view, a section and two rail cards, only in leagues whose keepers cost something. */
const keeperValue = () => import("./KeeperValue");
export const KeeperValueView = lazyPart(keeperValue, "KeeperValueView", "panel");
export const KeeperValueSection = lazyPart(keeperValue, "KeeperValueSection", "none");
export const SalaryCommittedCard = lazyPart(keeperValue, "SalaryCommittedCard", "none");
export const BestKeepsCard = lazyPart(keeperValue, "BestKeepsCard", "none");
/** Roster Spots: the rail's card, and the phone's closed section under the roster. */
const rosterSpotsPart = () => import("./RosterSpots");
export const RosterSpotsCard = lazyPart(rosterSpotsPart, "RosterSpotsCard", "none");
export const RosterSpotsSection = lazyPart(rosterSpotsPart, "RosterSpotsSection", "none");
export const PickMyKeepersCard = lazyPart(() => import("./PickMyKeepersCard"), "PickMyKeepersCard", "none");

// ── Settings ─────────────────────────────────────────────────────────────────
/** My Team Settings on the season league's desktop page. */
export const TeamSettingsDesk = lazyPart(() => import("./TeamSettingsDesk"), "TeamSettingsDesk", "panel");
export const TeamSettings = lazyPart(() => import("./TeamSettings"), "TeamSettings", "panel");
export const LeaveLeague = lazyPart(() => import("./LeaveLeague"), "LeaveLeague", "none");
export const ExportsPanel = lazyPart(() => import("./ExportsPanel"), "ExportsPanel", "panel");

// ── Sheets and rails that open on a tap ──────────────────────────────────────
export const TradeTable = lazyPart(() => import("./TradeTable"), "TradeTable", "none");
export const OptimizeLineupSheet = lazyPart(() => import("./OptimizeLineupSheet"), "OptimizeLineupSheet", "none");
export const ConfirmMoveSheet = lazyPart(() => import("./ConfirmSheet"), "ConfirmMoveSheet", "none");
export const MatchupSheet = lazyPart(() => import("./MatchupSheet"), "MatchupSheet", "none");
export const WelcomeSheet = lazyPart(() => import("./WelcomeSheet"), "WelcomeSheet", "none");
export const InboxSheet = lazyPart(() => import("./Inbox"), "InboxSheet", "none");
export const InboxBell = lazyPart(() => import("./Inbox"), "InboxBell", "none");

/** The dynasty shell's other tabs, most likely first: the player profile and the bottom bar, then the More sheet (the
 *  League History hub with its trade history and reports among them). LeagueHistoryCard is the desktop League tab's
 *  history module; the hub's Records view draws the Record Book. */
export const DYNASTY_TAB_PARTS: Preloadable[][] = [
  [{ preload: preloadPlayerProfile }, PlayoffAvailable, MatchupDetail, SeasonSchedule, MySeason, BracketPanel, MatchupSheet],
  [MatchupsDesktop, HomeMatchups, KeyDatesLine, SeasonPicker, TradesPanel, TradeBlockPanel, RecentMoves, DraftHub, HotPanel, PowerTable, LeagueHistoryCard],
  [DynastyTab, RulesTab, ChatTab, TeamSettings, DynastySettings, WaiversPanel, NewsFeed, DuesPanel, PicksBoard, CapSheet, CategoryStandings, LedgerMovesPage, MovesDesk, LeagueHistoryHub, LeagueHistoryTab, TradeReport, RecordBook, AllTimeStandings],
];

/** A contract league's shell warms the Front Office last; no other league downloads it. */
export const CONTRACT_TAB_PARTS: Preloadable[][] = [...DYNASTY_TAB_PARTS, [ContractDesk, FrontOffice]];

/** Safari has no requestIdleCallback: a timer stands in, long enough to clear the first paint, then short between parts. */
const idleAfterPaint = () => {
  let waitMs = 1200;
  return (fn: () => void): (() => void) => {
    const w = window as any;
    if (typeof w.requestIdleCallback === "function") { const h = w.requestIdleCallback(fn, { timeout: 4000 }); return () => w.cancelIdleCallback?.(h); }
    const h = window.setTimeout(() => { waitMs = 50; fn(); }, waitMs);
    return () => window.clearTimeout(h);
  };
};

/** After the first paint, fetch the other tabs' chunks one by one, most likely first, standing aside for each tap. */
export function useIdlePrefetch(groups: Preloadable[][]) {
  useEffect(() => {
    const warming = warmInOrder(groups.flat(), idleAfterPaint());
    window.addEventListener("pointerdown", warming.hold, { capture: true, passive: true });
    return () => { warming.stop(); window.removeEventListener("pointerdown", warming.hold, { capture: true }); };
  }, [groups]);
}
