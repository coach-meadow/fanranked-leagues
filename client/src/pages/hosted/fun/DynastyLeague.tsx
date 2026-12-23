/**
 * Dynasty league on the Playoff Draft shell (dynasty build plan 2.7). The
 * phone shell (title bar, section tabs, bottom bar) and the desktop shell
 * (league nav, team card, cards) are the ones the Playoff Draft uses; the
 * Team tab is the same day view, the Players tab the same available board,
 * and the League tab carries standings, trades, the cap sheet, legality
 * and the transaction log. The old league lobby stays only for setting up
 * a draft before the season.
 */
import type { SettingsHelpKey } from "@shared/hosted/settingsHelp";
import { coManagersLine } from "@shared/hosted/coManagers";
import { StandingsSkeleton, MatchupCardsSkeleton, LedgerSkeleton, PodiumSkeleton, Bar } from "./Skeletons";
import { JerseyIcon, CardIcon, BannersIcon, LineScoreIcon, PennantIcon, InfieldIcon } from "./LeagueIcons";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearch } from "wouter";





import { setPending, peekPending, openTradeForOthers } from "./pending";
import { useIntent, teamDayKey, matchupRecapKey, type IntentProps } from "./prefetch";
import { PlayerCardProvider, type CardActions } from "./PlayerCard";
import { useTeamActivity } from "./useTeamActivity";
import { tradeWindowOpen, tradeEntryBlock, tradeWindowMessage } from "@shared/hosted/trades";
import { tradesClosedMessage } from "@shared/hosted/seasonMode";
import { bestBallLeagueOn } from "@shared/hosted/bestBallLeague";
import { resolveCalendar as leagueCalendarOf } from "@shared/hosted/calendar";
import { fmtIsoDay as fmtLeagueDay } from "@shared/hosted/etTime";
import { h2hModeOf, divisionStandings, playoffsUnderWay, opponentsPerPeriodOf, standingsStarted, noPlaceYetLine, type DivisionsConfig } from "@shared/hosted/standings";
import { NO_SCHEDULE_LINE } from "@shared/hosted/seasonSchedule";
import { matchupOrder, sideTotals, categoryTies, periodRecord, teamGamesFirst } from "@shared/hosted/matchupOrder";
import { drawsCategoryLines } from "@shared/hosted/matchupPayload";
import { pctText } from "./rosterRow";
import { etToday, rowKeys, LoadError, fmtRecord, RECORD_LEGEND, SmallButton, ordinal } from "./AppShell";
import { playoffRoundLabel } from "./numbers";
import { StandingsGrid, PhoneStandingsList, standCell, standMuted, standName, type StandingsRow, type PhoneStandingsRow } from "./StandingsGrid";
import { useQuery } from "@tanstack/react-query";
import { CalendarRange, ChevronDown, ChevronRight, Layers, History, SlidersHorizontal, Briefcase } from "lucide-react";
import { currentMatchupFor } from "./teamFirst";
import {
  Shell, TitleBar, BottomBar, TeamBlock, Section, Stepper, Controls, EmptyState, Segmented, fmtPts, fmtDay,
} from "./AppShell";
import { MoreSheet } from "./MoreSheet";
import { bottomKeyFor } from "./chatUnread";
import { DeskPage, Container, FantasyNav, Card, CardHead, TeamCard, DeskStepper, DeskTable, PlayerCell, ViewTabs } from "./DesktopShell";
import { franchiseColor } from "./teamColorStyle";
import { InviteSheet, ShareCardButton } from "./InviteSheet";
import { ViewSettingsButton, type AutoStartControl } from "./ViewSettings";

import { seasonSeatProps } from "./seatProps";
import { LeagueStrip } from "./LeagueStrip";
import { useOpenRows } from "./MatchupLines";
import { useSeasonView, usePlayoffOdds, gbText, bigScore, scheduleFact } from "./leagueHooks";
import { useChatUnread } from "./useChatUnread";
import { TeamNamePicker } from "./TeamNamePicker";
import { DayView } from "./DayView";
import { PhoneTeamLog } from "./TeamLog";
import { NoScheduleCardView, noScheduleCardFor } from "./OffseasonState";
import { nextSeasonStart } from "@shared/hosted/offseasonScreens";
import { STRIP_CARD_STYLE } from "./TeamViewBar";
import { PreDraftTeam, PreDraftWait, preDraftHead, usePreDraft } from "./PreDraftTeam";
import { preDraftHiddenModules } from "@shared/hosted/preDraft";
import { tableInit } from "./tradeInit";
import type { TradeInit } from "./TradeTable";
import { useBenchPoints, wltText } from "./ScoringExtras";
import { CommishNotes } from "./CommishDecisions";
import { finalStatusLabel, resultAdjustmentNote } from "@shared/hosted/commishOverrides";
import { currentWeekOf } from "./teamFirst";
import type { AddViaTeam } from "./AddFromTeam";
import type { PanelCtx } from "./TradesPanel";
import { LegalityPanel, LegalityNotice } from "./LegalityPanel";
import { teamInitials } from "./teamInitials";
// Speed pass: everything off the Team tab loads by tab from its own chunk; see ./lazyParts.
import {
  SeasonPicker, PastPodium, PastStandings, TeamSettings, LedgerMovesPage, TradeTable, MatchupDetail,
  KeyDatesLine, HomeMatchups, ScheduleWeeks, CommissionerCard, RecentMoves, MyTeamSnapshot, BestAvailable, ChatPreview, PlayoffAvailable, TradesPanel, WaiversPanel,
  TradeBlockPanel, ChatTab, CapSheet, DynastySettings, DiscordSetup, DraftHub, DraftSetupPage, SetupChecklist, RoomHouseVote, WhatsNewCard, ImportReview, FantraxLiveDraftCard, WelcomeSheet,
  NewsFeed, IntlBoard, MatchupSheet, BracketPanel, DuesPanel, PicksBoard, WindowCard, PowerTable, TargetsPanel, LineupGradeCard, LineupGradesTable, WinLinesPanel, GrandPrizeLeagueCard,
  RulesTab, InboxSheet, InboxBell, SeasonSchedule, MySeason, DynastyTab, CategoryStandings, HotPanel, ProspectsPanel, KeyDatesList,
  TradeReport, LeagueHistoryHub, LeagueHistoryCard, TeamRail, KeeperMarketCard, DynastyPowerCard, DYNASTY_TAB_PARTS, CONTRACT_TAB_PARTS, useIdlePrefetch,
  MembersList, MembersPanel, BuildScheduleButton, ScheduleComparePanel, ChoppingBlock, PlayoffOddsPanel, KeeperValueSection,
} from "./lazyParts";
import { ShellSeg } from "./SettingsShell";
import { TradeReportProvider, useTradeReportParam } from "./tradeReportNav";
import { LeagueScoringProvider } from "./leagueScoring";

import { useWelcomeParam } from "./useWelcomeParam";
import { KeepersPanel } from "./KeepersPanel";
import { ContractYearsPanel } from "./ContractYearsPanel";
import { KeptContractsPanel } from "./KeptContractsPanel";
import { ContractOffseasonPanel } from "./ContractOffseasonPanel";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { ArbitrationPanel } from "./ArbitrationPanel";
import { LiveGamesRail } from "./LiveGames";
import { DiscordLinkCard } from "./DiscordLinkCard";
import { useTabState, viewFromUrl, tradeFromUrl, clearViewParam, useLeagueViewRequests, useUrlParam, urlWithParam, useAliasedLink, openLeagueView, goWithin, screenEntry, searchAtPop, searchWithSettingsPage, settingsPageOf } from "./tabParam";
import { KeepShown, useShown } from "./KeepShown";
import { CommishBar } from "./CommishBar";
import { backToTools, onPlace, useCommishFrom, useLineupTeamLink } from "./commishReturn";
import { lineupBarTitle, lineupPickerTeams, toolBarTitle } from "@shared/hosted/commishBar";
import { SETUP_PARAM, isSetupStep } from "@shared/hosted/discordSetup";
import { PendingMoves } from "./PendingMoves";
import { guillotineOn } from "@shared/hosted/guillotine";
import { keyDateUses, leagueTypeLabelOf } from "@shared/hosted/leagueType";
import { keeperOutlookKind } from "@shared/hosted/keeperOutlook";
import { DYNASTY_MORE, FRONT_OFFICE_TAB, aliasViews, leagueTabFacts, offeredTabs, phoneDockItems, phoneMoreRows, phoneTabLayout, tabAliases } from "./leagueTabs";
import { FO_SHARED_PARAMS } from "./frontOffice/foRoute";
import { FRONT_OFFICE_SUB, FrontOfficeTab, preloadFrontOffice, showFrontOfficeView } from "./frontOffice/FrontOfficeTab";
import { LEAGUE_SCREENS, isLeagueScreen, leagueListRows, screenEmptyLine, screenModule, capScreenShows, type LeagueScreen } from "./leagueScreens";
import type { LeagueScreenLinks } from "./SettingsGroups";
import type { HostedBarProps, HostedPhoneLook, HostedPlace, HostedScreenCtx } from "../phone/types";
import { openHistory, useDropHistoryParams, useLegacyHistoryLink } from "./useHistoryRoute";
import { seasonViewRoute } from "./historyRoute";
import { useFranchiseHistoryIntent, useHistoryIntent } from "./historyQueries";
// Schedule Comparison, the schedule and the Matchups tab need head-to-head weeks.
import { isH2HLeague, isPointsFormat } from "@shared/hosted/scoringFormats";
import { ResultDots, ResultDotsKey, weekResults, PlayoffLine } from "./CatBoxes";
import { PhoneMatchupCard } from "./PhoneMatchupCard";
import { errStatus } from "@/lib/errMsg";
import { useLiveScores, LiveBadge } from "./useLiveScores";
import { liveInterval } from "./liveScoreKeys";
import { RaptiveAdSlot } from "@/lib/siteAds";
import { useLeaguePage, LeaguePageEditor, ModuleFrame, ZoneEnd } from "./CustomizeLeaguePage";
import { draftHubShows } from "@shared/hosted/draftHub";
import { LEAGUE_PAGE_MODULES, ZONE_SIZE, type LeaguePageSize, type LeaguePageZone } from "@shared/hosted/leaguePage";
import { lineupGradeOffered } from "@shared/hosted/lineupGrade";
import { winLinesOffered } from "@shared/hosted/winLines";
import { withLive } from "./liveMatchup";

type Tab = "team" | "players" | "league" | "matchups" | "front-office" | "history" | "dynasty" | "rules" | "chat" | "settings";
const TABS = ["team", "players", "league", "matchups", FRONT_OFFICE_TAB, "history", "dynasty", "rules", "chat", "settings"] as const;
const todayIso = () => etToday();
const isIsoDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/** The team page's day in the link (L22, Oct 11 2026): `?day=2026-10-05` opens that day; today keeps the link bare. */
function useDayParam(): [string, (day: string) => void] {
  const [param, setParam] = useUrlParam("day", isIsoDay);
  return [param ?? todayIso(), (day: string) => setParam(day === todayIso() ? null : day)];
}

/** A standings view in the link (L22, Oct 11 2026): `?stand=cats`; the plain standings keep the link bare. A view
 *  switch rewrites the link in place, so the phone's Back still closes the Standings screen in one step. */
function useStandParam<T extends string>(views: readonly T[]): [T, (v: T) => void] {
  const [param, setParam] = useUrlParam("stand", (v) => (views as readonly string[]).includes(v));
  return [(param ?? views[0]) as T, (v: T) => setParam(v === views[0] ? null : v, { replace: true })];
}

/** The trade window from the league calendar: every Propose trade entry reads it, so a
 *  manager hears about the deadline before building a deal instead of at Send. TRADE-10: a locked or
 *  cut team's manager hears the lock the same way (tradeEntryBlock).
 */
export function useTradeWindow(league: any, myFranchiseId?: string | null) {
  const mode = league.mode === "postseason" ? "postseason" : "season";
  const cal = league.calendar ?? league.settings?.calendar;
  const w = tradeWindowOpen(cal, league.seasonYear, mode, todayIso(), league.settings ?? null);
  // Off-Season Mode: the commissioner can close trades for the off-season. A best ball league never trades.
  const seasonClosed = w.open && league.seasonMode && !league.seasonMode.tradesOpen;
  const window = seasonClosed ? { ...w, open: false, message: tradesClosedMessage(league.seasonMode) } : w;
  const block = tradeEntryBlock({ settings: league.settings, franchiseId: myFranchiseId ?? null, window });
  return { open: !block, message: block ?? "" };
}
/** "Deadline Fri, Aug 20, 2027" with the year, so an offseason deadline never reads as past. Closed, it
 *  says why (TRADE-12): the deadline, Offseason Mode or best ball.
 */
function deadlineLine(w: any): string {
  if (w && !w.open) return tradeWindowMessage(w);
  if (!w?.deadline) return "";
  const d = new Date(`${String(w.deadline).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return "";
  return `Deadline ${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })}`;
}

/** The season shell's shared reads and team in view; the hosted phone screens get it as ctx.d (pages/hosted/phone/types.ts). */
export function useDynasty(meta: any) {
  const { league, franchises, myFranchiseId } = meta;
  // Oct 1 2026: a passing server error on the first read left the Matchups tab on "Week 1" and "This did not load";
  // these two reads retry twice on a 5xx or a dropped connection before they show the error.
  const retry5xx = (n: number, e: unknown) => { const st = errStatus(e); return n < 2 && (st == null || st >= 500); };
  const standings = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/standings`], retry: retry5xx });
  const matchups = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/matchups`], retry: retry5xx });
  // Live tally for the current week: the matchup list and the sheet read it.
  // Live scoring push: the stream patches this cache as games go; the poll is only a fallback then.
  const liveScores = useLiveScores(league.id, league.state === "in_season");
  const scoreboard = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/scoreboard`], refetchInterval: liveInterval(liveScores.connected, 60_000), enabled: league.state === "in_season" });
  const [viewFid, setViewFid] = useState<string>(myFranchiseId ?? franchises[0]?.id ?? "");
  const fname = (id: string) => { const i = franchises.findIndex((f: any) => f.id === id); const n = String(franchises[i]?.name ?? "").trim(); return n || (i >= 0 ? `Team ${i + 1}` : "A team"); };
  const flogo = (id: string) => franchises.find((f: any) => f.id === id)?.logoUrl ?? null;
  const fcolor = (id: string) => franchiseColor(franchises, id);
  const s = standings.data;
  const rows: any[] = s?.kind === "roto" ? s.standings?.totals ?? [] : s?.standings ?? [];
  // The team block's line: the record (or points) and the place. L1: the Team tab reads the team in
  // view, not the signed-in team; the Team Color preview in Settings reads the manager's own.
  const teamLine = (id: string | null | undefined): { value: string; sub: string } | undefined => {
    const i = id ? rows.findIndex((r) => r.franchiseId === id) : -1;
    // No place until a game is scored: before that the rows are in seat order, not ranked.
    const place = standingsStarted(rows) ? `${ordinal(i + 1)} of ${rows.length}` : noPlaceYetLine(leagueCalendarOf(league.calendar ?? league.settings?.calendar, Number(league.seasonYear)).openingDay, todayIso(), (day) => fmtLeagueDay(day, true));
    return i >= 0 ? { value: recordText(s, rows[i]).split(" ")[0], sub: place } : undefined;
  };
  const ctx: PanelCtx = { leagueId: league.id, seasonYear: league.seasonYear, isCommissioner: !!meta.isCommissioner, myFranchiseId: myFranchiseId ?? null, leagueName: league.name, discord: league.discord, api: league.api, marketplace: league.marketplace, orphans: league.orphans, owners: franchises.map((f: any) => ({ id: f.id, name: f.name, userId: f.userId ?? null })), visibility: league.visibility ?? null, sandbox: league.sandbox ?? null, sandboxes: league.sandboxes ?? [], renewal: league.renewal ?? null, kind: league.kind, leagueType: league.leagueType ?? null, state: league.state, updatedAt: league.updatedAt ?? null, franchises: franchises.map((f: any) => ({ id: f.id, name: f.name, logoUrl: f.logoUrl ?? null })), settings: league.settings ?? {} };
  return { standings: s, rows, matchups: matchups.data?.matchups ?? [], live: scoreboard.data ?? null, liveConnected: liveScores.connected, viewFid, setViewFid, fname, flogo, fcolor, teamLine, ctx, standingsQ: standings, matchupsQ: matchups };
}

function recordText(s: any, r: any): string {
  if (!s) return "";
  if (s.kind === "h2h") return fmtRecord(r);
  return `${fmtPts(Number(r.points ?? 0))} pts`;
}

/**
 * The commissioner bar: on the page a Commissioner Tools
 * row opened, while the commissioner is on it (commishReturn.ts). On the Team tab, Set a Team's Lineup's: the team being
 * set, named in the bar, with the Team picker, in standings order, and the team kept in the link.
 */
function useCommishBar(meta: any, d: ReturnType<typeof useDynasty>, here: { tab: string; view: string | null }, compact: boolean) {
  const from = useCommishFrom();
  const on = !!meta.isCommissioner && onPlace(from, here);
  const lineup = on && from?.at.tab === "team";
  const teams = lineupPickerTeams((meta.franchises as any[]).map((f) => ({ id: String(f.id), name: d.fname(f.id) })), d.rows.map((r: any) => ({ franchiseId: String(r.franchiseId), record: recordText(d.standings, r) || null })));
  useLineupTeamLink(lineup, !d.standingsQ.isLoading, teams, d.viewFid, d.setViewFid);
  const bar = on && from ? (
    <CommishBar compact={compact} sticky={!compact && from.at.tab === "settings"} title={lineup ? lineupBarTitle(d.fname(d.viewFid)) : toolBarTitle(from.label)} onBack={() => backToTools(from)}
      picker={lineup ? { teams, value: d.viewFid, onPick: d.setViewFid } : null} />
  ) : null;
  return { bar, lineupTeam: lineup ? d.fname(d.viewFid) : null };
}

/** A head-to-head league's standings by division, or null for a league with none. */
function divisionView(d: ReturnType<typeof useDynasty>) {
  const divisions = d.standings?.divisions as DivisionsConfig | null;
  if (!divisions || d.standings?.kind !== "h2h") return null;
  const playoffs = d.ctx.settings?.playoffs;
  return divisionStandings(d.rows, divisions, { playoffTeams: Number(playoffs?.teams ?? 0), winnersFirst: !!playoffs?.divisionWinnersFirst, started: playoffsUnderWay(d.matchups, todayIso()) });
}

function StandingsRows({ d, myFranchiseId, compact, onTeam, view = "full" }: { d: ReturnType<typeof useDynasty>; myFranchiseId: string | null; compact: boolean; onTeam: (id: string) => void; /** "home" = #, Team, Record, Last 5 on the phone League home; "screen" = the same columns with Pct, GB and Playoffs on a labeled band under the name. */ view?: "full" | "home" | "screen" }) {
  const s = d.standings;
  const divs = divisionView(d);
  // Before a game is scored nobody has a place: the rows are in seat order.
  const rank: Map<string, number> = !standingsStarted(d.rows) ? new Map() : divs?.place ?? new Map(d.rows.map((r, i) => [r.franchiseId, i + 1]));
  const pad = compact ? "px-4" : "px-6";
  // Speed pass: a row's team starts loading on hover, press or focus. The phone opens the team
  // sheet (roster and moves); the desktop opens the team's day.
  const intent = useIntent();
  const teamIntent = (fid: string) => intent(compact
    ? [`/api/hosted/leagues/${d.ctx.leagueId}/roster?franchiseId=${fid}`, `/api/hosted/leagues/${d.ctx.leagueId}/transactions`]
    : teamDayKey(d.ctx.leagueId, todayIso(), fid));
  // Points for is a points-league number; category leagues show record and percentage only (hardening plan 0.9).
  const pointsFormat = d.ctx.settings?.scoring?.format === "h2h_points";
  const h2h = s?.kind === "h2h";
  // The phone standings take the grid One and Done built (the matchup grid's look): fixed number
  // columns so the name gets the room and wraps, bold labels over a heavy rule, the leader in each column tinted.
  // Games back and playoff odds from the desktop League home join the phone. Sep 11: the grid is StandingsGrid,
  // the one every format shares.
  const odds = usePlayoffOdds(d.ctx.leagueId);
  // Moves and the waiver order (or FAAB left) replace the Playoffs odds column; the playoff line stays.
  const ta = useTeamActivity(d.ctx.leagueId);
  const wvCol = ta.waiverLabel ? " 48px" : "";
  const slim = view !== "full";
  // Sep 26 2026: the record against the league median, and optimal lineup and bench points in points leagues.
  const median = h2h && !!s?.median;
  const bench = useBenchPoints(d.ctx.leagueId, d.ctx.settings?.scoring?.format);
  const extraCols = `${median ? " 52px" : ""}${bench.ready ? " 56px 52px" : ""}`;
  const cols = slim ? (h2h ? "20px minmax(0,1fr) 64px 60px" : "20px minmax(0,1fr) 56px") : h2h ? `20px minmax(0,1fr) 52px 40px 30px 66px${pointsFormat ? " 48px" : ""}${extraCols} 44px${wvCol}` : `20px minmax(0,1fr) 56px${extraCols} 44px${wvCol}`;
  const benchOf = (fid: string) => bench.map.get(fid);
  // A commissioner adjustment (shared/hosted/commishOverrides.ts): a star on the changed number, the reason under the table.
  const star = (r: any) => (r.adjusted ? "*" : "");
  const adjustNotes = <CommishNotes notes={s?.notes} />;
  const leaderOf = (r: any) => divs?.leader.get(r.franchiseId) ?? d.rows[0];
  // The last five scored weeks as dots, and the dashed line under the last playoff spot.
  const slots = Math.min(5, new Set(d.matchups.map((m: any) => m.week)).size || 5);
  // Speed pass: one placeholder row a team at the grid's row height, so the table lands in place.
  if (d.standingsQ.isLoading) return <StandingsSkeleton pad={pad} rows={d.ctx.franchises.length || 10} rowH={view === "screen" ? 62 : 36} headH={view === "screen" ? 44 : 22} />;
  if (d.standingsQ.error) return <LoadError pad={pad} error={d.standingsQ.error} retry={() => d.standingsQ.refetch()} />;
  if (!d.rows.length) return <EmptyState title="Nothing Scored Yet" line="Standings fill in as weeks finalize." />;
  const top = (k: (r: any) => number | null) => d.rows.reduce((m, r) => { const v = k(r); return v != null && v > m ? v : m; }, -Infinity);
  const best = { pct: top((r) => (r.pct != null ? Number(r.pct) : null)), pf: top((r) => (r.pointsFor != null ? Number(r.pointsFor) : null)), pts: top((r) => (r.points != null ? Number(r.points) : null)), odds: top((r) => odds.map.get(r.franchiseId) ?? null) };
  const playoffLineAfter = (r: any) => (!divs && h2h && odds.ready && odds.spots > 0 && rank.get(r.franchiseId) === odds.spots ? <PlayoffLine spots={odds.spots} pad={pad} /> : undefined);
  const row = (r: any): StandingsRow => {
    const me = r.franchiseId === myFranchiseId;
    const field = !!divs?.inField.has(r.franchiseId);
    if (slim) {
      const nameCell = standName(rank.get(r.franchiseId) ?? "", d.fname(r.franchiseId), me, d.flogo(r.franchiseId) ?? null, field, r.franchiseId)[1];
      return { key: r.franchiseId, me, onClick: () => onTeam(r.franchiseId), intent: teamIntent(r.franchiseId), after: playoffLineAfter(r), cells: [
        standName(rank.get(r.franchiseId) ?? "", d.fname(r.franchiseId), me, d.flogo(r.franchiseId) ?? null, field)[0],
        nameCell,
        ...(h2h ? [
          <span key="rec" className="flex items-center justify-end self-stretch whitespace-nowrap py-2 text-[13px] font-bold tabular-nums">{fmtRecord(r)}{star(r)}</span>,
          <span key="last5" className="flex items-center justify-end self-stretch py-2"><ResultDots seq={weekResults(d.matchups, r.franchiseId)} slots={slots} /></span>,
        ] : [standCell(`${fmtPts(Number(r.points ?? 0))}${star(r)}`, r.points != null && Number(r.points) === best.pts && Number.isFinite(best.pts), "text-[13px] font-bold")]),
      ] };
    }
    return { key: r.franchiseId, me, onClick: () => onTeam(r.franchiseId), intent: teamIntent(r.franchiseId), after: playoffLineAfter(r), cells: [
      ...standName(rank.get(r.franchiseId) ?? "", d.fname(r.franchiseId), me, d.flogo(r.franchiseId) ?? null, field, r.franchiseId),
      ...(h2h ? [
        standCell(`${fmtRecord(r)}${star(r)}`, rank.get(r.franchiseId) === 1, "text-[13px] font-bold"),
        standCell(pctText(r.pct), r.pct != null && Number(r.pct) === best.pct && Number.isFinite(best.pct)),
        standMuted(gbText(leaderOf(r), r)),
        <span key="last5" className="flex items-center justify-end self-stretch py-2"><ResultDots seq={weekResults(d.matchups, r.franchiseId)} slots={slots} /></span>,
        ...(pointsFormat ? [standCell(fmtPts(Number(r.pointsFor ?? 0)), r.pointsFor != null && Number(r.pointsFor) === best.pf && Number.isFinite(best.pf))] : []),
        ...(median ? [standCell(wltText(r.vsMedian), false)] : []),
      ] : [standCell(`${fmtPts(Number(r.points ?? 0))}${star(r)}`, r.points != null && Number(r.points) === best.pts && Number.isFinite(best.pts), "text-[13px] font-bold")]),
      ...(bench.ready ? [standCell(fmtPts(Number(benchOf(r.franchiseId)?.optimal ?? 0)), false), standCell(fmtPts(Number(benchOf(r.franchiseId)?.bench ?? 0)), false)] : []),
      standCell(String(ta.moves(r.franchiseId)), false),
      ...(ta.waiverLabel ? [standCell(ta.waiverText(r.franchiseId), false)] : []),
    ] };
  };
  // The phone standings put the record alone at the far right, the last five
  // as dots beside the name, and Pct, GB, Moves and FAAB on an even band under it, labels once in the head. The dots
  // wait for the matchups so a loading league never shows five empty weeks.
  if (view === "screen") {
    const band = h2h
      ? ["Pct", "GB", ...(pointsFormat ? ["PF"] : []), ...(median ? ["vs Median"] : []), ...(bench.ready ? ["Bench Pts"] : []), "Moves", ...(ta.waiverLabel ? [ta.waiverLabel] : [])]
      : ["Moves", ...(ta.waiverLabel ? [ta.waiverLabel] : [])];
    const prow = (r: any): PhoneStandingsRow => {
      const me = r.franchiseId === myFranchiseId;
      return {
        key: r.franchiseId, teamId: r.franchiseId, rank: rank.get(r.franchiseId) ?? "", name: d.fname(r.franchiseId), me, logo: d.flogo(r.franchiseId) ?? null, inField: !!divs?.inField.has(r.franchiseId),
        dots: h2h && !d.matchupsQ.isLoading ? <ResultDots seq={weekResults(d.matchups, r.franchiseId)} slots={slots} size={8} /> : null,
        band: h2h
          ? [pctText(r.pct), gbText(leaderOf(r), r), ...(pointsFormat ? [fmtPts(Number(r.pointsFor ?? 0))] : []), ...(median ? [wltText(r.vsMedian)] : []), ...(bench.ready ? [fmtPts(Number(benchOf(r.franchiseId)?.bench ?? 0))] : []), String(ta.moves(r.franchiseId)), ...(ta.waiverLabel ? [ta.waiverText(r.franchiseId)] : [])]
          : [String(ta.moves(r.franchiseId)), ...(ta.waiverLabel ? [ta.waiverText(r.franchiseId)] : [])],
        value: `${h2h ? fmtRecord(r) : fmtPts(Number(r.points ?? 0))}${star(r)}`,
        onClick: () => onTeam(r.franchiseId), intent: teamIntent(r.franchiseId),
        after: playoffLineAfter(r),
      };
    };
    const pgroups = divs ? divs.groups.map((g) => ({ label: g.label, rows: g.rows.map(prow) })) : [{ label: null, rows: d.rows.map(prow) }];
    return (
      <PhoneStandingsList pad={pad} band={band} valueLabel={h2h ? "Record" : "Pts"} groups={pgroups}
        note={<>{divs && <span className="mb-1 block">{divs.note}</span>}{h2h ? `${RECORD_LEGEND}${s.tiebreakerLine ? ` ${s.tiebreakerLine}` : ""} Dots under the record are the last five weeks.` : "Classic roto: best in a category earns N points, worst earns 1; ties split."} Moves are adds, drops, claims and trades this season. {ta.waiverNote}{h2h && <span className="mt-1 block"><ResultDotsKey /></span>}{adjustNotes}</>} />
    );
  }
  const groups = divs ? divs.groups.map((g) => ({ label: g.label, rows: g.rows.map(row) })) : [{ label: null, rows: d.rows.map(row) }];
  if (slim) {
    return (
      <StandingsGrid cols={cols} pad={pad} groups={groups}
        head={[{ label: "#" }, { label: "Team" }, ...(h2h ? [{ label: "Record", align: "right" as const }, { label: "Last 5", align: "right" as const }] : [{ label: "Pts", align: "right" as const }])]}
        note={s?.notes?.length ? adjustNotes : undefined}
      />
    );
  }
  return (
    <StandingsGrid cols={cols} pad={pad} groups={groups}
      head={[{ label: "#" }, { label: "Team" }, ...(h2h ? [{ label: "Record", align: "right" as const }, { label: "Pct", align: "right" as const }, { label: "GB", align: "right" as const }, { label: "Last 5", align: "right" as const }, ...(pointsFormat ? [{ label: "PF", align: "right" as const }] : []), ...(median ? [{ label: "vs Median", align: "right" as const }] : [])] : [{ label: "Pts", align: "right" as const }]), ...(bench.ready ? [{ label: "Optimal", align: "right" as const }, { label: "Bench Pts", align: "right" as const }] : []), { label: "Moves", align: "right" as const }, ...(ta.waiverLabel ? [{ label: ta.waiverLabel, align: "right" as const }] : [])]}
      note={<>{median ? "The record includes a game against the league median each week (vs Median). " : ""}{bench.ready ? "Optimal is the best legal lineup each day; Bench Pts is what it would have added. " : ""}{h2h ? `${RECORD_LEGEND}${s.tiebreakerLine ? ` ${s.tiebreakerLine}` : ""}` : "Classic roto: best in a category earns N points, worst earns 1; ties split."} Moves are adds, drops, claims and trades this season. {ta.waiverNote} The leader in each column is marked.{h2h && <span className="mt-1 block"><ResultDotsKey /></span>}{adjustNotes}</>} />
  );
}

/** "Playoff Round 2" once the week belongs to the bracket, else "Week 5". */
function weekLabel(d: ReturnType<typeof useDynasty>, week: number): string {
  const r = d.matchups.find((m: any) => m.week === week && m.playoffRound);
  return r ? playoffRoundLabel(r.playoffRound) : `Week ${week}`;
}

/** "25-22-7 · 6th" (or "812.5 pts · 3rd") for a franchise from the standings rows: the record line under each team in the matchup heads. */
function recordLineOf(d: ReturnType<typeof useDynasty>): (fid: string) => string | null {
  const rankOf = new Map<string, number>(d.rows.map((r: any, i: number) => [r.franchiseId, i + 1]));
  const recOf = new Map<string, any>(d.rows.map((r: any) => [r.franchiseId, r]));
  return (fid: string) => { const r = recOf.get(fid); return r ? `${d.standings?.kind === "h2h" ? fmtRecord(r) : `${fmtPts(Number(r.points ?? 0))} pts`} · ${ordinal(rankOf.get(fid) ?? 0)}` : null; };
}

/** "Your Week: 4-2-1 Against 7 Opponents": the viewer's week in a league playing several opponents a period. Null otherwise. */
function PeriodRecordLine({ d, rows, myId, className }: { d: ReturnType<typeof useDynasty>; rows: any[]; myId: string | null; className: string }) {
  if (!myId || opponentsPerPeriodOf(d.ctx.settings) <= 1) return null;
  const faced = rows.filter((m: any) => m.franchiseB && (m.franchiseA === myId || m.franchiseB === myId)).length;
  if (faced < 2) return null;
  const rec = periodRecord(rows, myId, h2hModeOf(d.ctx.settings) === "each_category");
  return <div className={className}><span className="font-semibold">Your Week:</span> {rec.games > 0 ? `${fmtRecord(rec)} Against ${faced} Opponents` : `${faced} Opponents`}</div>;
}

function MatchupsRows({ d, week, compact, onTeam, categories = [], onOpen, only }: { d: ReturnType<typeof useDynasty>; week: number; compact: boolean; onTeam?: (id: string) => void; categories?: string[]; /** The phone opens the matchup as a screen; without this the row opens the sheet. */ onOpen?: (m: any) => void; /** The League home shows only the viewer's card, no footer. */ only?: "mine" }) {
  const pad = compact ? "px-4" : "px-6";
  // One card per matchup, the two teams stacked with record and place,
  // ONE score on the right from the first-listed team's side, the categories as labeled chips at the foot, and a
  // Recap button. My matchup lists me first and sits on top on the green tint.
  const catLeague = categories.length > 0 && d.ctx.settings?.scoring?.format !== "h2h_points";
  const recLine = recordLineOf(d);
  const myId = d.ctx.myFranchiseId ?? null;
  const rows = d.matchups.filter((m: any) => m.week === week && (only !== "mine" || (!!myId && (m.franchiseA === myId || m.franchiseB === myId)))).map((m: any) => withLive(d.live, m));
  const [open, setOpenState] = useState<any | null>(null);
  const setOpen = (m: any | null) => { if (m && onOpen) onOpen(m); else setOpenState(m); };
  // The lines open under a card; the switch on the full list opens every card's. No Compact / Expanded switch for now; each matchup opens on its own.
  const lines = useOpenRows("compact", myId);
  // Speed pass: a card's recap starts loading on hover, press or focus.
  const intent = useIntent();
  if (d.matchupsQ.isLoading) return <MatchupCardsSkeleton pad={pad} count={only ? 1 : Math.max(1, Math.ceil(d.ctx.franchises.length / 2))} chips={catLeague} />;
  if (d.matchupsQ.error) return <LoadError pad={pad} error={d.matchupsQ.error} retry={() => d.matchupsQ.refetch()} />;
  if (!rows.length) return only ? null : <EmptyState title="No Schedule Yet" line="The commissioner builds the schedule when the season is set up." />;
  const ordered = [...rows].sort((a: any, b: any) => Number(!!myId && (b.franchiseA === myId || b.franchiseB === myId)) - Number(!!myId && (a.franchiseA === myId || a.franchiseB === myId)));
  return (
    <>
      <PeriodRecordLine d={d} rows={rows} myId={myId} className={`${pad} pt-3 text-[13px]`} />
      <div className={`${pad} flex flex-col gap-3 py-3`}>
        {ordered.map((m: any) => {
          const mine = !!myId && (m.franchiseA === myId || m.franchiseB === myId);
          const drawsLines = drawsCategoryLines(m.result, opponentsPerPeriodOf(d.ctx.settings));
          const canLines = catLeague && !!m.franchiseB && drawsLines;
          const linesOpen = canLines && lines.isOpen(String(m.id), mine);
          // The team in the lead reads first, in navy, so the score is the leader's; the one
          // exception is the viewer's own matchup, where the viewer is always first and navy, even when trailing. The same rule as the desktop ledger and the League tab, from shared/hosted/matchupOrder.
          const { flip, left: first, right: second, leftSide: ls, rightSide: rs } = matchupOrder(m, myId);
          const r = m.result;
          const tot = sideTotals(r);
          const a = tot ? tot[ls] : null;
          const b = tot ? tot[rs] : null;
          // The shared phone card, the same one the archived weeks use.
          const pts = r?.kind === "h2h_points";
          return (
            <PhoneMatchupCard key={m.id}
              left={{ id: first, name: d.fname(first), line: recLine(first), logo: d.flogo(first) }}
              right={second ? { id: second, name: d.fname(second), line: recLine(second), logo: d.flogo(second) } : null}
              leftScore={r && r.kind !== "bye" && a != null ? (pts ? fmtPts(a) : String(a)) : ""}
              rightScore={r && r.kind !== "bye" && b != null ? (pts ? fmtPts(b) : String(b)) : ""}
              status={m.status === "final" ? finalStatusLabel(r) : m.live ? "Live" : r ? "In progress" : "Preview"}
              ties={categoryTies(r)}
              live={m.live && d.liveConnected ? <LiveBadge /> : undefined}
              mine={mine}
              onOpen={second ? () => setOpen(m) : undefined}
              openIntent={second ? intent(() => matchupRecapKey(d.ctx.leagueId, m, todayIso())) : undefined}
              chips={second && catLeague && drawsLines ? { result: r, categories, flip } : null}
              lines={canLines ? { result: r, categories, left: { name: d.fname(first), side: ls }, right: { name: d.fname(second ?? ""), side: rs } } : null}
              linesOpen={linesOpen}
              onToggleLines={canLines ? () => lines.toggle(String(m.id), mine) : undefined}
              recap={second ? { label: m.status === "final" ? "Recap" : m.live ? "Full Matchup" : "Preview", onClick: () => setOpen(m) } : null} />
          );
        })}
      </div>
      {!only && <div className={`${pad} pb-3 text-[11px] text-muted-foreground`}>{fmtDay(rows[0].startsOn)} to {fmtDay(rows[0].endsOn)}.</div>}
      {open && <MatchupSheet leagueId={d.ctx.leagueId} matchup={open} onClose={() => setOpen(null)} onTeam={onTeam} viewerId={myId} recLine={recLine} />}
    </>
  );
}

/** The week's dates beside the stepper: "Mon, Sep 7 - Sun, Sep 13", nothing else. */
function WeekMeta({ d, week }: { d: ReturnType<typeof useDynasty>; week: number }) {
  const rows = d.matchups.filter((m: any) => m.week === week);
  if (!rows.length) return null;
  const m = rows[0];
  return <span className="text-[12px] text-muted-foreground">{fmtDay(m.startsOn)} - {fmtDay(m.endsOn)}</span>;
}

/**
 * The desktop week list: one line a matchup, the two
 * numbers meeting in the middle like a scoreboard, names right- and
 * left-aligned to them, the viewer's row tinted. One number a side:
 * categories won so far, or the points. Click a row to open it under the list.
 */
function MatchupsLedger({ d, week, myFranchiseId, picked, onPick, side = false }: { d: ReturnType<typeof useDynasty>; week: number; myFranchiseId: string | null; picked: string | null; onPick: (id: string) => void; /** the points matchup's side column: smaller rows, your matchup green-soft, no footnote */ side?: boolean }) {
  const intent = useIntent();
  const liveById = new Map<string, any>(((d.live?.week === week ? d.live.matchups : null) ?? []).map((x: any) => [x.id, x]));
  const weekRows = d.matchups.filter((m: any) => m.week === week).map((m: any) => { const lv = liveById.get(m.id); return m.status === "final" || !lv?.result ? m : { ...m, result: lv.result, live: true }; });
  // Several opponents a period: the viewer's games lead a list that can run past a hundred rows.
  const rows = opponentsPerPeriodOf(d.ctx.settings) > 1 ? teamGamesFirst(weekRows, myFranchiseId) : weekRows;
  if (d.matchupsQ.isLoading) return <LedgerSkeleton rows={Math.max(1, Math.ceil(d.ctx.franchises.length / 2))} />;
  if (d.matchupsQ.error) return <LoadError pad="px-6" error={d.matchupsQ.error} retry={() => d.matchupsQ.refetch()} />;
  if (!rows.length) return <EmptyState title="No Schedule Yet" line="The commissioner builds the schedule when the season is set up." />;
  const mine = rows.find((m: any) => m.franchiseA === myFranchiseId || m.franchiseB === myFranchiseId);
  const current = picked && rows.some((m: any) => m.id === picked) ? picked : mine?.id ?? rows[0]?.id;
  const lead = (m: any): "a" | "b" | null => { const t = sideTotals(m.result); return !t ? null : t.a > t.b ? "a" : t.b > t.a ? "b" : null; };
  const pts = rows.some((m: any) => m.result?.kind === "h2h_points");
  // No tie count in the desktop lists; a second line made the rows unequal heights.
  const oneWin = h2hModeOf(d.ctx.settings) === "most_categories";
  if (side) {
    return (
      <div>
        <PeriodRecordLine d={d} rows={rows} myId={myFranchiseId} className="pb-1.5 text-[12px]" />
        {rows.map((m: any) => {
          const isMine = !!myFranchiseId && (m.franchiseA === myFranchiseId || m.franchiseB === myFranchiseId);
          const on = m.id === current;
          const l = lead(m);
          // The phone card's order (shared/hosted/matchupOrder): the viewer, else the leader, on the left.
          const o = matchupOrder(m, myFranchiseId);
          const num = (k: "a" | "b") => <span className={`text-center font-display text-[17px] leading-none tabular-nums ${l === k ? "text-primary" : "text-muted-foreground/60"}`}>{m.franchiseB ? bigScore(m.result, k) : ""}</span>;
          return (
            <div key={m.id} {...rowKeys(() => { if (m.franchiseB) onPick(m.id); })} {...(m.franchiseB ? intent(() => matchupRecapKey(d.ctx.leagueId, m, todayIso())) : {})} className={`grid cursor-pointer items-center gap-y-0.5 border-b border-border px-0.5 py-1.5 text-[12px] hover:bg-primary/[0.05] ${isMine ? "bg-primary/10" : ""} ${on && !isMine ? "ring-1 ring-inset ring-primary/40" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) 44px 10px 44px minmax(0,1fr)" }}>
              <span className="text-right font-semibold [overflow-wrap:anywhere]">{d.fname(o.left)}</span>
              {num(o.leftSide)}
              <span className="text-center text-muted-foreground/40">{m.franchiseB ? "-" : ""}</span>
              {num(o.rightSide)}
              <span className="text-left font-semibold [overflow-wrap:anywhere]">{o.right ? d.fname(o.right) : <span className="text-muted-foreground">bye</span>}</span>
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <>
      <PeriodRecordLine d={d} rows={rows} myId={myFranchiseId} className="border-b border-border/70 px-6 py-2 text-[13px]" />
      {rows.map((m: any, i: number) => {
        const isMine = !!myFranchiseId && (m.franchiseA === myFranchiseId || m.franchiseB === myFranchiseId);
        const on = m.id === current;
        const l = lead(m);
        // The phone card's order (shared/hosted/matchupOrder): the viewer, else the leader, on the left.
        const o = matchupOrder(m, myFranchiseId);
        const num = (side: "a" | "b") => <span className={`font-display text-[24px] leading-none tabular-nums ${l === side ? "text-primary" : "opacity-55"}`}>{m.franchiseB ? bigScore(m.result, side) : ""}</span>;
        // The row is the two names and the two numbers, centered as one group; the whole row opens the matchup.
        return (
          <div key={m.id} {...rowKeys(() => { if (m.franchiseB) onPick(m.id); })} {...(m.franchiseB ? intent(() => matchupRecapKey(d.ctx.leagueId, m, todayIso())) : {})} className={`grid min-h-[46px] cursor-pointer items-center gap-x-3 gap-y-1 border-b border-border/70 px-6 py-2 text-[14px] hover:bg-primary/[0.05] ${isMine ? "bg-primary/[0.08]" : i % 2 === 1 ? "bg-card" : ""} ${on ? "ring-1 ring-inset ring-primary/40" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) 44px 16px 44px minmax(0,1fr)" }}>
            <span className={`text-right ${isMine && o.left === myFranchiseId ? "font-bold" : "font-medium"}`}>{d.fname(o.left)}</span>
            <span className="text-right">{num(o.leftSide)}</span>
            <span className="text-center text-[11px] text-muted-foreground">{m.franchiseB ? (m.result?.adjusted ? "*" : "-") : ""}</span>
            <span className="text-left">{num(o.rightSide)}</span>
            <span className={`text-left ${isMine && o.right === myFranchiseId ? "font-bold" : "font-medium"}`}>{o.right ? d.fname(o.right) : <span className="text-muted-foreground">bye</span>}</span>
          </div>
        );
      })}
      <div className="px-6 py-2 text-center text-[11px] text-muted-foreground">{pts ? "Points so far." : oneWin ? (opponentsPerPeriodOf(d.ctx.settings) > 1 ? "Categories won this week. Each game counts as one win, loss or tie." : "Categories won this week. The week counts as one win, loss or tie.") : "One number a side: categories won so far."} Click a matchup to open it above.<CommishNotes notes={rows.flatMap((m: any) => resultAdjustmentNote(m.result, d.fname(m.franchiseA), m.franchiseB ? d.fname(m.franchiseB) : null) ?? [])} /></div>
    </>
  );
}

/**
 * The phone strip's room policy: "Week 2 vs Name" on one line
 * when it fits; if the name overflows, drop the week label; if it still
 * overflows, bring the week label back and wrap the name. The name is never
 * cut. Each step is checked on the rendered text, so it is exact for any
 * font or width, and the strip settles before paint (layout effects).
 */
type StripMode = "full" | "noweek" | "wrap";
/** `key` names everything on the line that can change its width: the name, the tally, the state word. Any change starts the policy over. */
function useStripMode(nameRef: React.RefObject<HTMLElement>, rootRef: React.RefObject<HTMLElement>, key: string): StripMode {
  const [mode, setMode] = useState<StripMode>("full");
  const [pass, setPass] = useState(0);
  useLayoutEffect(() => { setMode("full"); }, [key, pass]);
  useLayoutEffect(() => {
    const el = nameRef.current;
    if (!el || mode === "wrap") return;
    if (el.scrollWidth > el.clientWidth + 1) setMode(mode === "full" ? "noweek" : "wrap");
  }, [mode, key, pass, nameRef]);
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    let w = root.clientWidth;
    const ro = new ResizeObserver(() => { if (root.clientWidth !== w) { w = root.clientWidth; setPass((n) => n + 1); } });
    ro.observe(root);
    return () => ro.disconnect();
  }, [rootRef]);
  return mode;
}

/**
 * This week's matchup under the team name (usability plan piece 2). Tap opens
 * the matchup sheet. The phone keeps one line with one tally, the
 * viewed team's categories won-lost-tied (a points league shows both scores,
 * they are different numbers); the desktop card is a scoreboard, both teams
 * named in full with one number each.
 */
/** The week line's facts for the team in view: this period's matchup, the opponent's name (or "7 Opponents"), the state
 *  word. Today's WeekStrip and the hosted phone's Team screen (pages/hosted/phone/screens/team) both read it. */
export function weekLineFacts(d: ReturnType<typeof useDynasty>, fid: string) {
  const s = currentMatchupFor(d.matchups, d.live, fid, todayIso(), h2hModeOf(d.ctx.settings) === "each_category");
  // Several opponents a period: the week's record and "Against 7 Opponents" stand in for the one score and opponent.
  const multi = !!s?.record && (s.games ?? 0) > 1;
  const oppName = multi ? `${s!.games} Opponents` : s?.opponentId ? d.fname(s.opponentId) : "";
  const label = !s ? "" : s.state === "live" ? "Live" : s.state === "final" ? "Final" : s.state === "bye" ? "" : "Preview";
  return { s, multi, oppName, label };
}

function WeekStrip({ d, fid, compact, layout = "line" }: { d: ReturnType<typeof useDynasty>; fid: string; compact: boolean; layout?: "line" | "board" }) {
  const [open, setOpen] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  const { s, multi, oppName, label } = weekLineFacts(d, fid);
  const rootRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLSpanElement>(null);
  const mode = useStripMode(nameRef, rootRef, `${oppName}|${s?.mine ?? ""}|${s?.theirs ?? ""}|${s?.state ?? ""}`);
  // The phone drops the no-schedule line; it took room and said nothing a manager can act on.
  if (!s) return d.matchupsQ.isLoading || layout === "line" ? null : <div className={`border-b border-border ${pad} py-2 text-[12px] text-muted-foreground`}>{NO_SCHEDULE_LINE}</div>;
  const labelCls = `shrink-0 text-[11px] ${s.state === "live" ? "font-bold text-primary" : "text-muted-foreground"}`;
  const tally = multi && s.record ? (s.record.games > 0 ? fmtRecord(s.record) : "-") : s.kind === "points" ? <>{s.mine || "-"}<span className="mx-1 font-normal text-muted-foreground">to</span>{s.theirs || "-"}</> : (s.mine || "-");
  const boardRow = (name: string, score: string, me: boolean) => (
    <span className="flex min-w-0 items-center gap-2">
      <span className={`min-w-0 flex-1 leading-tight [overflow-wrap:anywhere] ${me ? "font-semibold" : ""}`}>{name}</span>
      <span className={`w-12 shrink-0 text-right font-display text-[22px] leading-none tabular-nums ${me ? "text-primary" : ""}`}>{score || "-"}</span>
    </span>
  );
  return (
    <>
      {layout === "board" && s.state !== "bye" ? (
        <button type="button" onClick={() => setOpen(true)} className={`flex w-full items-center gap-2 border-b border-border ${pad} py-2 text-left text-[13px]`}>
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex items-baseline gap-2"><span className="font-display text-[18px] leading-none">Week {s.week}</span><span className={labelCls}>{label}</span></span>
            {multi && s.record ? (<>
              {boardRow(d.fname(fid), s.record.games > 0 ? fmtRecord(s.record) : "", true)}
              <span className="text-[12px] text-muted-foreground">Against {s.games} Opponents</span>
            </>) : (<>
              {boardRow(d.fname(fid), s.myScore, true)}
              {boardRow(d.fname(s.opponentId ?? ""), s.theirScore, false)}
            </>)}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        </button>
      ) : (
      <button ref={rootRef} type="button" onClick={() => s.state !== "bye" && setOpen(true)} className={`flex w-full ${mode === "wrap" ? "items-start" : "items-center"} gap-2 border-b border-border ${pad} py-2 text-left text-[13px] leading-[19px]`}>
        {(mode !== "noweek" || s.state === "bye") && <span className="flex h-[19px] shrink-0 items-center font-display text-[18px] leading-none">Week {s.week}</span>}
        {s.state === "bye" ? <span className="text-muted-foreground">bye</span> : (
          <>
            <span ref={nameRef} className={`min-w-0 flex-1 text-muted-foreground ${mode === "wrap" ? "whitespace-normal [overflow-wrap:anywhere]" : "truncate"}`}>{multi ? `Against ${oppName}` : `vs ${oppName}`}</span>
            <span className="flex h-[19px] shrink-0 items-center font-bold tabular-nums" title={multi ? "won, lost, tied" : s.kind === "points" ? "points" : "categories won, lost, tied"}>{tally}</span>
            <span className={`flex h-[19px] items-center ${labelCls}`}>{label}</span>
            <ChevronRight className="mt-[1.5px] h-4 w-4 shrink-0 text-muted-foreground" />
          </>
        )}
      </button>
      )}
      {open && <MatchupSheet leagueId={d.ctx.leagueId} matchup={s.matchup} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Closed by default under the roster: the contend or rebuild call and the category targets. */
function Outlook({ children, compact }: { children: React.ReactNode; compact: boolean }) {
  const [open, setOpen] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  return (
    <div className="border-t border-border">
      <button type="button" onClick={() => setOpen((v) => !v)} className={`flex w-full items-center justify-between gap-3 ${pad} py-3 text-left`} aria-expanded={open}>
        <span><span className="font-display text-[18px] leading-none">Outlook</span><span className="ml-2 text-[12px] text-muted-foreground">Window and Category Targets</span></span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && children}
    </div>
  );
}

/**
 * Settings (usability plan piece 6): My team for everyone (name, image,
 * notifications, leave); League settings for the commissioner, grouped
 * with an index on desktop and an accordion on the phone.
 */
export function SettingsTab({ meta, d, compact, fixedPage }: { meta: any; d: ReturnType<typeof useDynasty>; compact: boolean; /** The hosted phone's Settings screen (slice H4) draws one page under its own tabs: no My Team / League Settings switch, no Get Help line. */ fixedPage?: "team" | "league" }) {
  // A change confirmed in League Settings' Ask box (PR4b): the league has reloaded, so the page renders anew from it
  // (its fields seed once, on mount) and opens on the setting that changed.
  const [settingsKey, setSettingsKey] = useState(0);
  const [changedSetting, setChangedSetting] = useState<SettingsHelpKey | null>(null);
  const settingsChanged = (focus: SettingsHelpKey | null) => { setChangedSetting(focus); setSettingsKey((k) => k + 1); };
  // An Ask answer about a setting kept on the League tab goes to its screen there; the Cap Sheet only while the league
  // has a cap, the same gate the League tab draws it by.
  // Commissioner Tools' jumps: Set a Team's Lineup opens the Team tab, where the team name picks any team;
  // Trade for Other Teams opens the Trade Market's For Other Teams table.
  const screenLinks: LeagueScreenLinks = { title: (view) => (view !== "cap" || capScreenShows(meta.league.settings) ? LEAGUE_SCREENS[view] : null), open: openLeagueView,
    jump: (to) => (to === "lineup" ? goWithin("?tab=team") : openTradeForOthers()) };
  const { league, myFranchiseId, isCommissioner } = meta;
  // Connect a Discord Server: the five steps take the settings screen over while the link names one.
  const [discordStep] = useUrlParam(SETUP_PARAM, isSetupStep);
  const [pageState, setPageState] = useState<"team" | "league">(() => { try { return settingsPageOf(window.location.search, !!isCommissioner) ?? "team"; } catch { return "team"; } });
  // The page lives in the link: the switch is a history entry,
  // Back and Forward show the page their entry names, and a link on another tab leaves the page as it is.
  const shown = useShown();
  useEffect(() => {
    const onPop = () => { try { const p = settingsPageOf(window.location.search, !!isCommissioner); if (p) setPageState(p); } catch { /* no window */ } };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [isCommissioner]);
  // Shown (opened, or back from another tab), the link names the page on screen, so Back to this entry finds it.
  const linkFor = (p: "team" | "league"): string | null => { const q = searchWithSettingsPage(window.location.search, p); return q == null ? null : `${window.location.pathname}${q}${window.location.hash}`; };
  useEffect(() => {
    if (!shown || fixedPage || !isCommissioner) return;
    try { const url = linkFor(pageState); if (url != null) window.history.replaceState(window.history.state, "", url); } catch { /* no history */ }
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const setPage = (p: "team" | "league") => {
    if (p === pageState) return;
    setPageState(p);
    try { const url = linkFor(p); if (url != null) window.history.pushState({ tab: "settings" }, "", url); } catch { /* no history */ }
  };
  const page = fixedPage ?? pageState;
  // The fixed Settings shell: the switch sits in the shell's bar on both pages, so it never moves.
  const seg = isCommissioner && !fixedPage ? <ShellSeg value={page} onChange={setPage} /> : null;
  if (isCommissioner && discordStep) {
    const guild = (d.ctx.discord as any)?.guild;
    return <DiscordSetup leagueId={league.id} leagueName={league.name} compact={compact} connectedGuildId={guild?.status === "connected" ? guild.guildId : null} />;
  }
  const body = page === "league" && isCommissioner ? (
    <DynastySettings key={settingsKey} seg={seg} focusSetting={changedSetting} onSettingsChanged={settingsChanged} leagueScreens={screenLinks} ctx={d.ctx} compact={compact} legality={<LegalityPanel leagueId={league.id} myFranchiseId={myFranchiseId ?? null} isCommissioner franchises={d.ctx.franchises} compact={compact} />} commish={meta as any} />
  ) : (
    // My Team A in the shell: Get Help in its rail and footer, Leave League and a member's Exports inside the
    // Membership group. The hosted phone's own page (fixedPage) keeps My Team A's plain page under its own tabs.
    <TeamSettings meta={meta as any} compact={compact} previewLine={d.teamLine(myFranchiseId)} help={!fixedPage} leave exports={!isCommissioner} frame={fixedPage ? undefined : { seg }} />
  );
  // Both pages are the shell's panel (SettingsShell.tsx), the league header's width, with nothing around them: the bar,
  // rail and sheet stick as the page scrolls, so nothing above them may clip.
  return body;
}

/** A League screen a link opened for a viewer it has nothing for (TEAM-2): why, and the way back, never a blank body. */
function ScreenNote({ line, onBack, compact = false }: { line: string; /** none where the page already has Back to League */ onBack?: () => void; compact?: boolean }) {
  return (
    <div className={compact ? "px-4 py-6" : "px-6 py-6"}>
      <p className="text-[13px] leading-relaxed text-muted-foreground">{line}</p>
      {onBack && <div className="mt-3"><SmallButton variant="outline" onClick={onBack}>Back to League</SmallButton></div>}
    </div>
  );
}

// ── Phone ───────────────────────────────────────────────────────────────────

export function DynastyPhone({ meta, look }: { meta: any; /** The hosted phone shell (admins behind the switch only); none for everyone else. */ look?: HostedPhoneLook }) {
  const { league, franchises, myFranchiseId, isCommissioner } = meta;
  // Season points and roto have no matchups: no Matchups tab, and ?tab=matchups opens League.
  const h2hLeague = isH2HLeague(league.settings);
  // The Front Office: a contract league's books, a keeper league's keepers, a dynasty league's assets.
  // In a keeper or a dynasty league it stands in for the Keeper or Dynasty tab (no roster tab, and its old links land here).
  const { rosterTab, frontOffice: foKind, frontOfficeHome } = leagueTabFacts(league);
  const frontOffice = foKind != null;
  // League History hub: an old Record Book, Awards or Season History link opens the hub. First, so the
  // tab reads the rewritten link; the hub's params leave the link on any other tab.
  useLegacyHistoryLink();
  const [tab, setTab] = useTabState<Tab>(TABS, "team", tabAliases(h2hLeague, !!rosterTab, frontOffice));
  // TEAM-3 / TEAM-17: `?tab=draft` (and `?tab=matchups` with no matchups) opens a League screen; the link says so too.
  useAliasedLink(tabAliases(h2hLeague, !!rosterTab, frontOffice), aliasViews(h2hLeague));
  // The Front Office reads `season` and `team` too, so those two stay in the link on its tab.
  useDropHistoryParams(tab, tab === FRONT_OFFICE_TAB ? FO_SHARED_PARAMS : undefined);
  useIdlePrefetch(foKind === "contract" ? CONTRACT_TAB_PARTS : DYNASTY_TAB_PARTS);
  // Trade history: a trade's report opens at ?report=<id>, over whatever screen asked for it.
  const report = useTradeReportParam();
  // Add from the team page: Add or Claim on the board lands on My Team with the roster rows offering Drop.
  const [adding, setAdding] = useState<AddViaTeam | null>(null);
  const addViaTeam = (a: AddViaTeam) => { setAdding(a); if (myFranchiseId) d.setViewFid(myFranchiseId); setTab("team"); };
  const [day, setDay] = useDayParam();
  const [week, setWeek] = useState<number | null>(null);
  const [sheet, setSheet] = useState(false);
  const [welcome, closeWelcome] = useWelcomeParam(!!myFranchiseId);
  const [matchView, setMatchView] = useState<"week" | "schedule">("week");
  // A matchup opens as its own screen on the phone (a sheet kept sliding under Safari's bars).
  // It takes one history entry so the phone's Back closes it, and the page scrolls to its top on open.
  // L22: the screen is in the link, `?matchup=<id>`, so an alert or a shared link opens it.
  const [matchupId, setMatchupId] = useUrlParam("matchup");
  const openMatchup = (m: any) => setMatchupId(String(m.id), { state: { matchupScreen: true } });
  const dropMatchup = () => setMatchupId(null, { replace: true });
  useEffect(() => { if (matchupId) window.scrollTo(0, 0); }, [matchupId]);
  const closeMatchup = () => { try { if (window.history.state?.matchupScreen) { window.history.back(); return; } } catch { /* no history */ } dropMatchup(); };
  const [inbox, setInbox] = useState(false);
  const [more, setMore] = useState(false);
  // Team Page Views: the Team tab's Auto-Start Daily switch sits in View Settings.
  const [autoStart, setAutoStart] = useState<AutoStartControl | null>(null);
  const d = useDynasty(meta);
  // My Team before the draft: a pending draft and nobody on the team in view.
  const pre = usePreDraft(meta, d.viewFid);
  // Before the draft: the League cards that add up rosters wait for a team to hold a player.
  const preDraftHidden = new Set(preDraftHiddenModules((meta as any).preDraft));
  const matchupRow = matchupId ? d.matchups.find((m: any) => String(m.id) === matchupId) : null;
  const matchupPage = matchupRow ? withLive(d.live, matchupRow) : null;
  // Until the new season starts the League tab shows the last completed one; the picker top right steps
  // back through the archive. Oct 13 2026: the league's state decides, never a matchups read still in flight
  // (shared/hosted/seasonView); while that waits the season cards hold their place. a
  // past season shows only its podium, with See Full Season into League History, which holds its standings,
  // matchups and moves.
  const seasonView = useSeasonView(league.id, Number(league.seasonYear), { state: league.state, h2h: h2hLeague, schedule: scheduleFact(d.matchupsQ) }, { member: !!myFranchiseId || !!isCommissioner, settings: league.settings });
  const pastSeason = typeof seasonView.selected === "number" ? seasonView.selected : null;
  // A link to the League History hub starts its code and season list loading on a pointer over, a press or focus.
  const historyIntent = useHistoryIntent(league.id);
  // The Team tab's Franchise History link: the hub's code, All-Time Standings and the team's card (League History PR 9c).
  const franchiseIntent = useFranchiseHistoryIntent(league.id, d.viewFid || null);
  const catList: string[] = Array.isArray(league.settings?.scoring?.categories) ? league.settings.scoring.categories : [];
  const weeks: number[] = Array.from(new Set(d.matchups.map((m: any) => m.week))).sort((a: any, b: any) => a - b) as number[];
  const activeWeek = week ?? currentWeekOf(d.matchups, todayIso()) ?? weeks[0] ?? 1;
  // The matchups read has answered with none: the Matchups tab draws its one no-schedule card.
  const noSchedule = scheduleFact(d.matchupsQ) === 0;
  const pointsFormat = league.settings?.scoring?.format === "h2h_points";
  // Another manager's page: the roster is read-only there, and Propose trade opens the trade
  // sheet with that team already across the table.
  const visiting = !!myFranchiseId && d.viewFid !== myFranchiseId;
  const [review, setReview] = useState<TradeInit | null>(null);
  const picksQ = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/picks/values`], staleTime: 5 * 60_000, enabled: !!review });
  // Usability plan piece 1: four jobs within thumb reach plus More (chat, rules, settings, invite).
  const unreadChat = useChatUnread(league.id, (meta as any).userId ?? null, tab === "chat");
  // Off-Season Mode: no games to follow, so Dynasty Management takes the Matchups spot and the
  // schedule moves into More.
  const offseason = (league as any).seasonMode?.mode === "offseason";
  // Season points and roto: no Matchups slot, so Team, Players, League, More all year.
  const layout = phoneTabLayout(h2hLeague, offseason, !!rosterTab, frontOffice, frontOfficeHome);
  const moreTabs = layout.moreTabs;
  const bottomIcon: Record<string, any> = { team: JerseyIcon, players: CardIcon, dynasty: BannersIcon, [FRONT_OFFICE_TAB]: BannersIcon, matchups: LineScoreIcon, league: PennantIcon, more: InfieldIcon };
  const bottom = phoneDockItems(layout, { rosterTab, unreadChat }).map((b) => ({ ...b, icon: bottomIcon[b.key] }));
  const inMore = (DYNASTY_MORE as readonly string[]).includes(tab);
  // The League tab is a short home and every other module opens as its
  // own screen from the "More About the League" list, the way the matchup screen works: one history entry so the
  // phone's Back closes it, the page scrolled to its top on open.
  // Claims management: ?tab=league&view=waivers (a claim toast, a notification) opens that screen.
  // A trade link (?trade=<id>, every trade notification) opens the Trade Market, where the trade page lives on the phone.
  const [leaguePage, setLeaguePage] = useState<LeagueScreen | null>(() => { const v = viewFromUrl(aliasViews(h2hLeague)); return isLeagueScreen(v) ? v : tradeFromUrl() ? "trades" : null; });
  useLeagueViewRequests((v) => { if (isLeagueScreen(v)) { dropMatchup(); setLeaguePage(v); } });
  const search = useSearch();
  useEffect(() => { if (tradeFromUrl(search)) { dropMatchup(); setTradeView("table"); setLeaguePage("trades"); } }, [search]);
  // L22: the standings screen's view rides in the link too (`?stand=cats`); closing the screen drops it.
  const [standView, setStandView] = useStandParam(["standings", "cats", "schedule"] as const);
  // `view` is also the Front Office's own param (its view), which stays in the link on that tab.
  useEffect(() => {
    if (leaguePage) return;
    if (tab !== FRONT_OFFICE_TAB) clearViewParam();
    const u = urlWithParam("stand", null); if (u != null) { try { window.history.replaceState(window.history.state, "", u); } catch { /* no history */ } }
  }, [leaguePage, tab]);
  const [tradeView, setTradeView] = useState<"table" | "block">("table");
  useEffect(() => {
    if (!leaguePage) return;
    window.scrollTo(0, 0);
    // L22: the screen is named in the link (`?tab=league&view=standings`), so it can be shared. A screen
    // openLeagueView opened (a Commissioner Tools row) takes the entry it pushed, so one Back returns there.
    try {
      const how = screenEntry(window.history.state, viewFromUrl(), leaguePage);
      if (how === "mark") window.history.replaceState({ ...window.history.state, leagueScreen: true }, "");
      else if (how === "push") window.history.pushState({ leagueScreen: true }, "", urlWithParam("view", leaguePage) ?? undefined);
    } catch { /* no history */ }
    const onPop = () => { if (!window.history.state?.leagueScreen) setLeaguePage(null); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [leaguePage]);
  // Forward onto a screen's entry opens the screen again. The link is read as the move landed (searchAtPop): the tab's
  // own listener may have drawn the League tab and taken `view` off the link already, so the screen writes it back.
  useEffect(() => {
    const onPop = () => {
      try {
        const v = viewFromUrl(aliasViews(h2hLeague), searchAtPop());
        if (!window.history.state?.leagueScreen || !isLeagueScreen(v)) return;
        const u = urlWithParam("view", v);
        if (u != null) window.history.replaceState(window.history.state, "", u);
        dropMatchup(); setLeaguePage(v);
      } catch { /* no window */ }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [h2hLeague]); // eslint-disable-line react-hooks/exhaustive-deps
  const closeLeaguePage = () => { try { if (window.history.state?.leagueScreen) { window.history.back(); return; } } catch { /* no history */ } setLeaguePage(null); };
  // Commissioner Tools' bar over the page a row opened.
  const commishBar = useCommishBar(meta, d, { tab, view: leaguePage }, true);
  // The Team Log: its own screen on the Team tab, opened from the info beside a Total, with one
  // history entry so the phone's Back closes it, as the league screens do.
  const [teamLog, setTeamLog] = useState(false);
  const teamLogOpen = teamLog && tab === "team";
  useEffect(() => {
    if (!teamLogOpen) return;
    window.scrollTo(0, 0);
    try { window.history.pushState({ teamLogScreen: true }, ""); } catch { /* no history */ }
    const onPop = () => { if (!window.history.state?.teamLogScreen) setTeamLog(false); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [teamLogOpen]);
  const closeTeamLog = () => { try { if (window.history.state?.teamLogScreen) { window.history.back(); return; } } catch { /* no history */ } setTeamLog(false); };
  // A team's name anywhere (standings, matchups, schedule) opens that team's real page, the Team
  // tab on that franchise, never the old record sheet.
  const openTeam = (id: string) => { dropMatchup(); setLeaguePage(null); d.setViewFid(id); setTab("team"); window.scrollTo(0, 0); };
  const moreLink = (label: string, fn: () => void) => <button type="button" onClick={fn} className="text-[12px] font-bold text-primary">{label} &rsaquo;</button>;
  // A draft in the room right now (running or paused): the phone League tab pins it on top while it lasts.
  const draftLive = ((meta as any).drafts ?? []).some((x: any) => x.status === "active" || x.status === "paused");
  const phoneGrades = !!myFranchiseId && !pastSeason && !seasonView.deciding && lineupGradeOffered(league);
  const phoneWinLines = !!myFranchiseId && !pastSeason && !seasonView.deciding && winLinesOffered(league);
  const tradeWin = useTradeWindow(league, myFranchiseId);
  const cardActions: CardActions = {
    add: (p) => { setPending({ kind: "add", playerId: p.id }); setTab("players"); },
    // The builder lives in the Trade Market on the phone, so the card's Propose trade opens it there. Closed, the card says why (TRADE-11).
    ...(tradeWin.open ? { trade: (p: any, partner: string) => { setPending({ kind: "trade", playerId: p.id, partner }); setTab("league"); dropMatchup(); setTradeView("table"); setLeaguePage("trades"); } } : { tradeClosed: tradeWin.message }),
  };
  // Hosted Leagues on Phones: behind the hosted phone switch only (admins, below 768px, ?look=phone), the new
  // phone shell draws the page's chrome (`look`, pages/hosted/phone/shell); without it the page is today's, unchanged.
  const moreIcon: Record<string, typeof History> = { history: History, [FRONT_OFFICE_TAB]: Briefcase, matchups: CalendarRange, dynasty: Layers };
  const moreExtra = phoneMoreRows(layout, { frontOffice: foKind, frontOfficeSub: foKind ? FRONT_OFFICE_SUB[foKind] : null, rosterTab }).map((r) => ({ ...r, icon: moreIcon[r.key], ...(r.key === "history" ? { intent: historyIntent } : {}) }));
  // The hosted shell's bar stays tappable under its More sheet, so a tab closes the sheet (today's sheet covers its bar).
  const onBottom = (k: string) => { dropMatchup(); setLeaguePage(null); report.dismiss(); setMore(false); if (k === "more") { LeagueHistoryHub.preload().catch(() => { /* retried on render */ }); if (foKind) preloadFrontOffice(foKind); setMore(true); } else setTab(k as Tab); };
  const frame = (children: React.ReactNode) => (look ? <look.Frame meta={meta}>{children}</look.Frame> : <Shell>{children}</Shell>);
  const hostedPlace: HostedPlace | null = look ? { tab, leaguePage, matchup: !!matchupPage, report: !!report.id, teamLog: teamLogOpen, foKind: foKind ?? null, foView: tab === FRONT_OFFICE_TAB ? new URLSearchParams(search).get("view") : null } : null;
  const hostedBar: HostedBarProps | null = hostedPlace ? {
    place: hostedPlace, leagueName: league.name, screenTitle: leaguePage ? LEAGUE_SCREENS[leaguePage] : null, matchupWeek: matchupPage?.week ?? null,
    teamName: myFranchiseId && d.viewFid ? d.fname(d.viewFid) : null, rosterTab,
    onBack: report.id ? report.close : matchupPage ? closeMatchup : leaguePage ? closeLeaguePage : teamLogOpen ? closeTeamLog : undefined,
    team: tab === "team" && (myFranchiseId || isCommissioner) && !teamLogOpen ? { value: d.viewFid, franchises: franchises.map((f: any) => ({ id: f.id, name: d.fname(f.id) })), onChange: d.setViewFid } : null,
    viewSettings: { leagueId: league.id, date: day, autoStart: tab === "team" ? autoStart : null },
  } : null;
  const hostedCtx: HostedScreenCtx | null = hostedPlace ? {
    meta, league, leagueId: league.id, myFranchiseId: myFranchiseId ?? null, isCommissioner: !!isCommissioner, franchises, d, place: hostedPlace, h2h: h2hLeague, offseason, layout,
    day, setDay, setTab: (t) => setTab(t as Tab), openLeaguePage: (v) => { if (isLeagueScreen(v)) { dropMatchup(); setLeaguePage(v); } }, closeLeaguePage, openTeam, openMatchup, closeMatchup, matchup: matchupPage,
    week: activeWeek, weeks, setWeek, matchView, setMatchView, standView, setStandView, tradeView, setTradeView, seasonView, pastSeason, cardActions,
    adding, addViaTeam: myFranchiseId ? addViaTeam : undefined, onAutoStart: setAutoStart, openTeamLog: () => setTeamLog(true), openInvite: () => setSheet(true),
  } : null;
  // Today's screen for the place: the page as it is, and, behind the hosted phone switch, what the new shell falls back on
  // until a slice registers the spec screen for the place (pages/hosted/phone/screens/registry.ts).
  const today = (<>
      {report.id && <TradeReport leagueId={league.id} tradeId={report.id} compact onOpenTrade={report.open} />}
      {!report.id && !matchupPage && !leaguePage && teamLogOpen && (
        <>
          <div className="px-4 pt-2.5 text-[12px] text-muted-foreground">{d.fname(d.viewFid)} · {league.name}</div>
          <PhoneTeamLog leagueId={league.id} franchiseId={d.viewFid} date={day} onToday={day === etToday()} offseason={offseason}
            offseasonFacts={{ seasonStart: nextSeasonStart(league, etToday()), importedFrom: league.settings?.importedFrom ?? null, onStats: closeTeamLog, onHistory: () => { setTeamLog(false); setTab("history"); } }} />
        </>
      )}
      {!report.id && !matchupPage && !leaguePage && !teamLogOpen && (<>
      {inMore && tab !== "dynasty" && tab !== "history" && <div className="px-4 pb-1 pt-2"><Segmented className="mx-4 mb-1 mt-2" items={[{ key: "chat", label: "Chat" }, { key: "rules", label: "Rules" }, { key: "settings", label: "Settings" }]} value={tab} onChange={setTab as any} /></div>}
      <LeagueStrip meta={meta as any} tab={tab} part="top" hideNote={!!look || (tab === "league" && !leaguePage && !pastSeason)} collapsed={tab === "players"} />
      {tab === "team" && (
        <>
          {/* Team Page Views: Franchise History is a link at the end of the points line. Members only:
              the Teams parts are members-only on the server (League History PR 9c).
              */}
          <TeamBlock teamId={d.viewFid} name={myFranchiseId || isCommissioner ? <TeamNamePicker name={d.fname(d.viewFid)} value={d.viewFid} franchises={franchises} onChange={d.setViewFid} /> : "Your team"} sub={[`${league.seasonYear} ${leagueTypeLabelOf(league).toLowerCase()} · ${franchises.length} teams`, coManagersLine((franchises as any[]).find((f) => f.id === d.viewFid)?.coManagers)].filter(Boolean).join(" · ")} line={pre.on ? preDraftHead(meta) : d.teamLine(d.viewFid)} initials={teamInitials(d.fname(d.viewFid))} nameText={d.fname(d.viewFid)} logo={d.flogo(d.viewFid)} color={d.fcolor(d.viewFid)}
            after={myFranchiseId && d.viewFid ? <button type="button" data-no-touch-target="" {...franchiseIntent} onClick={() => openHistory({ view: "teams", team: d.viewFid })} className="ml-1 whitespace-nowrap text-[12px] font-semibold text-[color:var(--tb-accent,hsl(var(--primary)))]">Franchise History ›</button> : undefined} />
          {!pre.on && <WeekStrip d={d} fid={d.viewFid} compact />}
          {visiting && (
            <div className="flex items-center gap-2 border-b border-border px-4 py-1.5 text-[12px]">
              {visiting && (tradeWin.open ? <SmallButton size="xs" variant="navy" onClick={() => setReview(tableInit({ me: myFranchiseId, partner: d.viewFid }))}>Propose Trade</SmallButton> : <span className="text-[11px] text-muted-foreground">{tradeWin.message}</span>)}
            </div>
          )}
          {d.viewFid === myFranchiseId && !pre.on && <LegalityNotice leagueId={league.id} myFranchiseId={myFranchiseId ?? null} compact />}
          {/* Claims management: my claims and queued moves, with Edit and Cancel, until the run takes them. */}
          {myFranchiseId && d.viewFid === myFranchiseId && <PendingMoves leagueId={league.id} franchiseId={myFranchiseId} compact />}
          {pre.on && d.viewFid ? <PreDraftTeam meta={meta} franchiseId={d.viewFid} own={d.viewFid === myFranchiseId} read={pre.read} compact isCommissioner={!!isCommissioner} onInvite={() => setSheet(true)} />
            : pre.loading ? <PreDraftWait compact /> : (<>
          {d.viewFid === myFranchiseId && <KeepersPanel ctx={d.ctx} compact />}
          {d.viewFid === myFranchiseId && <ContractYearsPanel ctx={d.ctx} compact />}
          {d.viewFid === myFranchiseId && <ContractOffseasonPanel ctx={d.ctx} compact />}
          {d.viewFid === myFranchiseId && <ArbitrationPanel ctx={d.ctx} compact />}
          <DayView leagueId={league.id} compact date={day} onDate={setDay} franchiseId={d.viewFid} commish={commishBar.lineupTeam ? { team: commishBar.lineupTeam } : null} adding={d.viewFid === myFranchiseId ? adding : null} onAddDone={() => setAdding(null)} onAddCancel={() => setAdding(null)} onAutoStart={setAutoStart} offseason={offseason} onTeamLog={() => setTeamLog(true)} />
          <KeptContractsPanel ctx={d.ctx} franchiseId={d.viewFid ?? null} compact />
          </>)}
          {review && <TradeTable ctx={d.ctx} init={review} picks={picksQ.data?.picks ?? []} onClose={() => setReview(null)} />}
          {/* Keeper and Dynasty Values: closed under the roster, like the Outlook. */}
          {!pre.on && d.viewFid && keeperOutlookKind(league) != null && <KeeperValueSection leagueId={league.id} franchiseId={d.viewFid} />}
          {!pre.on && (
          <Outlook compact>
            <WindowCard leagueId={league.id} franchiseId={d.viewFid} compact />
            <TargetsPanel leagueId={league.id} franchiseId={d.viewFid} compact />
          </Outlook>
          )}
        </>
      )}
      {tab === "players" && <><PlayoffAvailable leagueId={league.id} compact onAddViaTeam={myFranchiseId ? addViaTeam : undefined} /><IntlBoard leagueId={league.id} isCommissioner={!!isCommissioner} franchises={franchises} compact /></>}
      {tab === "league" && (
        <>
          {/* The matchups lead the League tab. The key-dates line is gone from the top, and the draft
              block pins here only while a draft is running; a scheduled draft lives in the list below. The setup and
              news cards follow the matchups.
              */}
          {!pastSeason && !seasonView.podiumAhead && <div className="px-4 pb-1 pt-2"><SeasonPicker view={seasonView} currentSeason={Number(league.seasonYear)} compact /></div>}
          {draftLive && <DraftHub meta={meta} compact withHeader propose={false} />}
          {pastSeason ? (
            /* The off-season tab opens on the season's top three; the season picker sits in its head. */
            <PastPodium leagueId={league.id} season={pastSeason} myFranchiseId={myFranchiseId ?? null} flogo={d.flogo} picker={<SeasonPicker view={seasonView} currentSeason={Number(league.seasonYear)} compact />}
              onFullSeason={() => openHistory(seasonViewRoute(pastSeason))} fullSeasonIntent={historyIntent} />
          ) : seasonView.podiumAhead ? (
            /* Until the tab knows which season it shows, a league that will most likely
               open on a past season holds its podium's place; any other keeps today's.
               */
            <PodiumSkeleton head />
          ) : !seasonView.deciding && myFranchiseId && h2hLeague && (<>
            <Section label="This Week" right={moreLink("All matchups", () => { setMatchView("week"); setTab("matchups"); })} />
            <MatchupsRows d={d} week={activeWeek} compact only="mine" onTeam={openTeam} onOpen={openMatchup} categories={Array.isArray(league.settings?.scoring?.categories) ? league.settings.scoring.categories : []} />
          </>)}
          {/* Lineup Grade: the phone Section head and the same card as the desktop rail. */}
          {phoneWinLines && myFranchiseId && <WinLinesPanel leagueId={league.id} franchiseId={myFranchiseId} fname={d.fname} compact head={<Section label="Win Lines" />} />}
          {phoneGrades && myFranchiseId && <LineupGradeCard leagueId={league.id} franchiseId={myFranchiseId} compact head={<Section label="Lineup Grade" />} />}
          {/* Oct 13 2026: the setup and news cards are about today, so they follow the lead card whichever season the tab shows
              (a past season in setup or predraft used to hide the commissioner's checklist and import review). */}
          {/* Mid-draft Fantrax import: only a league that came over mid-draft loads the card. */}
          {isCommissioner && league.settings?.fantraxLiveDraft && <FantraxLiveDraftCard meta={meta} compact />}
          <ImportReview meta={meta} compact />
          <SetupChecklist leagueId={league.id} state={league.state} isCommissioner={!!isCommissioner} compact onInvite={() => setSheet(true)} />
          {/* A public room's vote on house teams (Best Ball 40 E7): its members see it while the room fills, and the house teams after. */}
          <RoomHouseVote leagueId={league.id} settings={league.settings} hasTeam={!!myFranchiseId} compact />
          <WhatsNewCard league={league} isCommissioner={!!isCommissioner} compact />
          {/* The Grand Prize: the phone card above the standings, where the server sends the field (admins only until launch). */}
          {(meta as any).grandPrize && <div className="px-4 py-3"><GrandPrizeLeagueCard leagueId={league.id} compact /></div>}
          {/* A past season's final standings sit under its podium; its matchups are in League History.
              While the season is being decided, the podium's placeholder stands above instead, or the standings' here.
              */}
          {pastSeason ? (
            <PastStandings leagueId={league.id} season={pastSeason} myFranchiseId={myFranchiseId ?? null} flogo={d.flogo} categories={catList} compact onTeam={openTeam} />
          ) : seasonView.podiumAhead ? null : seasonView.deciding ? (
            <StandingsSkeleton pad="px-4" rows={franchises.length || 10} rowH={62} headH={44} />
          ) : (<>
          {/* Guillotine leagues: the Chopping Block takes the standings' place; who survives is the standing. */}
          {guillotineOn(league.settings) ? (<>
            <Section label="Chopping Block" />
            <ChoppingBlock leagueId={league.id} myFranchiseId={myFranchiseId ?? null} compact onTeam={openTeam} />
          </>) : (<>
          <Section label="Standings" right={moreLink("Full standings", () => setLeaguePage("standings"))} />
          {/* The home shows the banded rows (Pct, GB, Playoffs under the name), the same view as the Standings screen. */}
          <StandingsRows d={d} myFranchiseId={myFranchiseId} compact view="screen" onTeam={openTeam} />
          </>)}
          </>)}
          {/* Keeper and Dynasty Values, Phase 3: the Keeper Market, in leagues that keep players, whichever season the tab shows. */}
          {keeperOutlookKind(league) != null && !preDraftHidden.has("keeperMarket") && <KeeperMarketCard leagueId={league.id} compact />}
          {/* Phase 4 (surface 11): Dynasty Power under it, one season at a time. */}
          {keeperOutlookKind(league) != null && !preDraftHidden.has("dynastyPower") && <DynastyPowerCard leagueId={league.id} compact />}
          <LiveGamesRail leagueId={league.id} frame="phone" limit={3} onMore={() => setLeaguePage("games")} />
          <BestAvailable leagueId={league.id} compact onAdd={(id) => cardActions.add?.({ id } as any)} onMore={() => setTab("players")} />
          <Section label="Recent Moves" right={moreLink("All moves", () => setLeaguePage("transactions"))} />
          <RecentMoves leagueId={league.id} compact limit={5} />
          {/* Member version: members see the card only when the commissioner has posted a note. */}
          {(isCommissioner || (meta as any).note?.body || league.settings?.commishNote?.text) && <CommissionerCard league={league} note={(meta as any).note ?? null} isCommissioner={!!isCommissioner} myName={myFranchiseId ? d.fname(myFranchiseId) : null} compact />}
          {/* Phone banner (WP10 10.21): one per page, on the League tab only, never in the draft room or commissioner tools. */}
          <RaptiveAdSlot id="dynasty-phone-banner" format="small-banner" mobileOnly className="px-4 py-3" />
          <Section label="More About the League" />
          <div className="border-b border-border">
            {/* League History is its own tab: its row opens the hub on Seasons. */}
            {leagueListRows({ capOn: capScreenShows(league.settings), draftLive, draftHub: draftHubShows(meta), h2h: h2hLeague, grades: phoneGrades, tradesOn: !bestBallLeagueOn(league.settings), preDraft: (meta as any).preDraft }).map((row) => (
              <button key={row.kind === "screen" ? row.key : row.kind} type="button" {...(row.kind === "history" ? historyIntent : {})} onClick={() => (row.kind === "screen" ? setLeaguePage(row.key) : openHistory({ view: "seasons" }))} className="flex w-full items-center gap-3 border-t border-border/70 px-4 py-3 text-left text-[14px] font-semibold">
                <span className="flex-1">{row.label}</span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>
            ))}
          </div>
        </>
      )}
      {/* No schedule yet: the one card, as on the desktop. */}
      {tab === "matchups" && noSchedule && <NoScheduleCardView compact card={noScheduleCardFor(meta)} build={<BuildScheduleButton ctx={d.ctx} rows={d.matchups} />} />}
      {tab === "matchups" && !noSchedule && (
        <>
          <Segmented className="mx-4 mb-1 mt-2" items={[{ key: "week", label: "This Week" }, { key: "schedule", label: "Schedule" }]} value={matchView} onChange={setMatchView as any} />
          {matchView === "week" ? (<>
          <Controls><Stepper label={weekLabel(d, activeWeek)} onPrev={() => setWeek(Math.max(weeks[0] ?? 1, activeWeek - 1))} onNext={() => setWeek(Math.min(weeks[weeks.length - 1] ?? activeWeek, activeWeek + 1))} /></Controls>
          <MatchupsRows d={d} week={activeWeek} compact onTeam={openTeam} onOpen={openMatchup} categories={Array.isArray(league.settings?.scoring?.categories) ? league.settings.scoring.categories : []} />
          </>) : myFranchiseId ? <MySeason d={d} myFranchiseId={myFranchiseId} onTeam={openTeam} onWeek={(w) => { setWeek(w); setMatchView("week"); }} /> : <SeasonSchedule d={d} myFranchiseId={null} compact onTeam={openTeam} />}
          <BracketPanel ctx={{ leagueId: league.id, isCommissioner: !!isCommissioner, seasonYear: league.seasonYear }} fname={d.fname} live={d.live} frame="phone" />
        </>
      )}
      {tab === "history" && <LeagueHistoryHub leagueId={league.id} myFranchiseId={myFranchiseId ?? null} franchises={franchises} flogo={d.flogo} categories={catList} compact onTeam={openTeam} onLeague={() => setTab("league")} />}
      {tab === FRONT_OFFICE_TAB && foKind && <FrontOfficeTab kind={foKind} ctx={d.ctx} compact />}
      {tab === "dynasty" && <DynastyTab leagueId={league.id} myFranchiseId={myFranchiseId ?? null} isCommissioner={!!isCommissioner} compact contracts={contractModeOn(league.settings) ? () => <CapSheet ctx={d.ctx} compact /> : undefined} />}
      {tab === "rules" && <RulesTab meta={meta} compact />}
      {tab === "chat" && <ChatTab leagueId={league.id} isCommissioner={!!isCommissioner} userId={(meta as any).userId ?? null} names={franchises.map((f: any) => f.name)} compact />}
      </>)}
      {/* League Settings stays on the page behind a League tab screen or another tab, so its unsaved
          edits, step and spot are there on Back.
          */}
      <KeepShown on={!report.id && !matchupPage && !leaguePage && !teamLogOpen && tab === "settings"} keep={!!isCommissioner}><SettingsTab meta={meta} d={d} compact={true} /></KeepShown>
      {!report.id && matchupPage && (() => {
        // No status chip or date row over the matchup; the head says Final, Live or Preview.
        return (
          <div className="pb-4">
            <MatchupDetail leagueId={league.id} matchup={matchupPage} compact onTeam={openTeam} viewerId={myFranchiseId ?? null} recLine={recordLineOf(d)} oneWin={h2hModeOf(league.settings) === "most_categories"} />
          </div>
        );
      })()}
      {!report.id && leaguePage && !matchupPage && (() => {
        const note = screenEmptyLine(leaguePage, { hasTeam: !!myFranchiseId, h2h: h2hLeague, draftHub: draftHubShows(meta), preDraft: (meta as any).preDraft, commissioner: !!isCommissioner });
        return note ? <ScreenNote line={note} onBack={closeLeaguePage} compact /> : (
        <div className="pb-4">
          {leaguePage === "standings" && (<>
            {!pointsFormat && <Segmented className="mx-4 mb-1 mt-2" items={[{ key: "standings", label: "Standings" }, { key: "cats", label: "Categories" }, { key: "schedule", label: "Schedule" }]} value={standView} onChange={setStandView as any} />}
            {(standView === "standings" || pointsFormat) && <StandingsRows d={d} myFranchiseId={myFranchiseId} compact view="screen" onTeam={openTeam} />}
            {standView === "cats" && !pointsFormat && <CategoryStandings leagueId={league.id} d={d} myFranchiseId={myFranchiseId ?? null} playoffTeams={Number(league.settings?.playoffs?.teams ?? 0)} compact onTeam={openTeam} />}
            {standView === "schedule" && !pointsFormat && <SeasonSchedule d={d} myFranchiseId={myFranchiseId ?? null} compact onTeam={openTeam} />}
          </>)}
          {leaguePage === "games" && <LiveGamesRail leagueId={league.id} frame="phone" />}
          {leaguePage === "trades" && (<>
            <Segmented className="mx-4 mb-1 mt-2" items={[{ key: "table", label: "On the Table" }, { key: "block", label: "Trade Block" }]} value={tradeView} onChange={setTradeView as any} />
            {tradeView === "table" && <TradesPanel ctx={d.ctx} compact />}
            {tradeView === "block" && <TradeBlockPanel leagueId={league.id} myFranchiseId={myFranchiseId ?? null} franchises={d.ctx.franchises} compact ctx={d.ctx} />}
          </>)}
          {leaguePage === "waivers" && <WaiversPanel ctx={d.ctx} compact />}
          {leaguePage === "hot" && <HotPanel leagueId={league.id} compact />}
          {leaguePage === "news" && <NewsFeed leagueId={league.id} hasTeam={!!myFranchiseId} compact />}
          {leaguePage === "transactions" && <LedgerMovesPage leagueId={league.id} compact />}
          {leaguePage === "activity" && <LeagueStrip meta={meta as any} tab="league" part="feeds" />}
          {leaguePage === "power" && <PowerTable leagueId={league.id} myFranchiseId={myFranchiseId} compact />}
          {leaguePage === "grades" && myFranchiseId && <LineupGradesTable leagueId={league.id} myFranchiseId={myFranchiseId} fname={d.fname} compact onTeam={openTeam} />}
          {leaguePage === "schedule" && h2hLeague && <ScheduleComparePanel leagueId={league.id} myFranchiseId={myFranchiseId ?? null} franchises={franchises} compact />}
          {leaguePage === "picks" && <PicksBoard leagueId={league.id} franchises={franchises} myFranchiseId={myFranchiseId} compact isCommissioner={d.ctx.isCommissioner} roundValues={keeperOutlookKind(league) === "pick"} />}
          {leaguePage === "cap" && <CapSheet ctx={d.ctx} compact />}
          {leaguePage === "dues" && <DuesPanel ctx={d.ctx} compact />}
          {leaguePage === "draft" && <DraftHub meta={meta} compact />}
          {leaguePage === "draftSetup" && isCommissioner && <div className="px-3 pt-2"><DraftSetupPage leagueId={league.id} /></div>}
          {leaguePage === "members" && isCommissioner && <MembersPanel {...seasonSeatProps(meta)} compact />}
          {/* TEAM-12: every other member reads who runs each team, as in the other formats. */}
          {leaguePage === "members" && !isCommissioner && <div className="pt-2"><MembersList franchises={franchises} myFranchiseId={myFranchiseId ?? null} compact /></div>}
        </div>
        );
      })()}
  </>);
  return (
    <LeagueScoringProvider scoring={league.settings?.scoring} settings={league.settings}>
    <PlayerCardProvider leagueId={league.id} myFranchiseId={myFranchiseId ?? null} actions={cardActions}>
    <TradeReportProvider open={report.open}>
    {frame(<>
      {commishBar.bar}
      {look ? <look.Bar {...hostedBar!} /> : report.id ? <TitleBar title="Trade Report" onBack={report.close} right={null} /> : matchupPage ? <TitleBar title={`Week ${matchupPage.week}`} onBack={closeMatchup} right={null} /> : leaguePage ? <TitleBar title={LEAGUE_SCREENS[leaguePage]} onBack={closeLeaguePage} right={null} /> : teamLogOpen ? <TitleBar title="Team Log" onBack={closeTeamLog} right={null} /> : <TitleBar title={league.name} right={<ViewSettingsButton leagueId={league.id} date={day} autoStart={tab === "team" ? autoStart : null} />} />}
      {look && <look.Note meta={meta} hidden={!!report.id || !!matchupPage || !!leaguePage || teamLogOpen || (tab === "league" && !pastSeason) || tab === "settings"} />}
      {sheet && <InviteSheet leagueName={league.name} code={league.inviteCode} teams={franchises.map((f: any) => ({ id: f.id, name: f.name, open: !!f.open, claimToken: f.claimToken ?? null, previousManager: f.previousManager ?? null }))} onClose={() => setSheet(false)} />}
      {welcome && <WelcomeSheet meta={meta} onClose={closeWelcome} onTeam={myFranchiseId ? () => openTeam(myFranchiseId) : undefined} />}
      {more && (look
        ? <look.More leagueName={league.name} unreadChat={unreadChat} extra={moreExtra} onPick={(k) => setTab(k as Tab)} onInvite={() => setSheet(true)} onInbox={() => setInbox(true)} onClose={() => setMore(false)} />
        : <MoreSheet leagueName={league.name} unreadChat={unreadChat} extra={moreExtra} onPick={(k) => setTab(k as Tab)} onInvite={() => setSheet(true)} onInbox={() => setInbox(true)} onClose={() => setMore(false)} />)}
      {inbox && <InboxSheet leagueId={league.id} onClose={() => setInbox(false)} />}
      {look && hostedCtx ? <look.Body ctx={hostedCtx} today={today} /> : today}
      {/* The More sheet holds League History: opening the sheet starts the hub's code loading (code only, no data). */}
      {look
        // The hosted look lights More while its sheet is open; today's bar keeps the tab in view.
        ? <look.Dock items={bottom.map((b) => ({ key: b.key, label: b.label, badge: b.badge }))} active={more ? "more" : bottomKeyFor(tab, moreTabs)} onChange={onBottom} />
        : <BottomBar items={bottom} active={bottomKeyFor(tab, moreTabs)} onChange={onBottom} />}
    </>)}
    </TradeReportProvider>
    </PlayerCardProvider>
    </LeagueScoringProvider>
  );
}

// ── Desktop ─────────────────────────────────────────────────────────────────

export function DynastyDesktop({ meta }: { meta: any }) {
  const { league, franchises, myFranchiseId, isCommissioner } = meta;
  // Season points and roto have no matchups: no Matchups tab, and ?tab=matchups opens League.
  const h2hLeague = isH2HLeague(league.settings);
  // The Front Office: a contract league's books, a keeper league's keepers, a dynasty league's assets.
  // In a keeper or a dynasty league it stands in for the Keeper or Dynasty tab (no roster tab, and its old links land here).
  const { rosterTab, frontOffice: foKind, frontOfficeHome } = leagueTabFacts(league);
  const frontOffice = foKind != null;
  // League History hub: an old Record Book, Awards or Season History link (the Record Book standings view
  // too) opens the hub. First, so the tab reads the rewritten link.
  useLegacyHistoryLink();
  const [tab, setTab] = useTabState<Tab>(TABS, "team", tabAliases(h2hLeague, !!rosterTab, frontOffice));
  // TEAM-3 / TEAM-17: `?tab=draft` (and `?tab=matchups` with no matchups) opens a League screen; the link says so too.
  useAliasedLink(tabAliases(h2hLeague, !!rosterTab, frontOffice), aliasViews(h2hLeague));
  // The Front Office reads `season` and `team` too, so those two stay in the link on its tab.
  useDropHistoryParams(tab, tab === FRONT_OFFICE_TAB ? FO_SHARED_PARAMS : undefined);
  useIdlePrefetch(foKind === "contract" ? CONTRACT_TAB_PARTS : DYNASTY_TAB_PARTS);
  // Trade history: a trade's report opens at ?report=<id> in place of the tab.
  const report = useTradeReportParam();
  // Add from the team page: Add or Claim on the board lands on My Team with the roster rows offering Drop.
  const [adding, setAdding] = useState<AddViaTeam | null>(null);
  const addViaTeam = (a: AddViaTeam) => { setAdding(a); if (myFranchiseId) d.setViewFid(myFranchiseId); setTab("team"); };
  const [day, setDay] = useDayParam();
  const [week, setWeek] = useState<number | null>(null);
  // The chosen matchup opens under the list; the viewer's own matchup to begin with.
  // L22: the pick and the standings view ride in the link (`?matchup=<id>`, `?stand=cats`).
  const [pickedMatchup, setMatchupParam] = useUrlParam("matchup");
  const setPickedMatchup = (id: string | null) => setMatchupParam(id, { replace: id == null });
  // The Record Book left the standings for League History; an old `stand=records` link opens it there.
  const [homeView, setHomeView] = useStandParam(["standings", "cats", "schedule", "playoffs"] as const);
  // All Moves opens the Transactions page in place of the League home: 25 a page, by type and team.
  const [movesPage, setMovesPage] = useState(false);
  // The League card is the trade block; offers open under it on demand, on their own when one
  // involves the viewer, and when a notification (?trade=) or a player card's "trade for" lands here.
  const [offersOpen, setOffersOpen] = useState<boolean>(() => { try { if (new URL(window.location.href).searchParams.has("trade")) return true; } catch { /* no window */ } return peekPending("trade"); });
  const tradesQ = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/trades`] });
  const openTrades: any[] = ((tradesQ.data?.trades ?? []) as any[]).filter((t) => t.status === "offered" || t.status === "accepted");
  const mineOpen = openTrades.some((t) => ((t.payload?.assets ?? []) as any[]).some((a) => a.from === myFranchiseId || a.to === myFranchiseId));
  const showOffers = offersOpen || mineOpen;
  const [blockPropose, setBlockPropose] = useState<TradeInit | null>(null);
  // The standings trade the Playoffs column for Moves and the waiver order (or FAAB left).
  const ta = useTeamActivity(league.id);
  // Sep 26 2026: optimal lineup and bench points, season to date, in points leagues with daily lineups.
  const bench = useBenchPoints(league.id, league.settings?.scoring?.format);
  // The way back is Back to League, the League tab in the top bar, or the browser's Back button.
  const openMoves = () => {
    setMovesPage(true);
    try { window.history.pushState({ ...(window.history.state ?? {}), movesPage: true }, ""); } catch { /* no history */ }
    window.scrollTo({ top: 0 });
  };
  const closeMoves = () => {
    setMovesPage(false);
    try { if (window.history.state?.movesPage) window.history.back(); } catch { /* no history */ }
    window.scrollTo({ top: 0 });
  };
  useEffect(() => {
    if (!movesPage) return;
    const onPop = () => { if (!window.history.state?.movesPage) setMovesPage(false); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [movesPage]);
  useEffect(() => { if (tab !== "league") setMovesPage(false); }, [tab]);
  // Claims management: ?tab=league&view=waivers opens the Waivers panel in place of the League home,
  // whatever modules the member's page draws; Back to League (or leaving the tab) takes the view off the link.
  // TEAM-1: every phone League screen link (`?tab=league&view=standings`, `view=draft`, ...) and openLeagueView open
  // that screen the same way, drawing the panel the phone screen draws.
  const [deskView, setDeskView] = useState<LeagueScreen | null>(() => { const v = viewFromUrl(aliasViews(h2hLeague)); return isLeagueScreen(v) ? v : null; });
  useLeagueViewRequests((v) => { if (isLeagueScreen(v)) { setMovesPage(false); setDeskView(v); window.scrollTo({ top: 0 }); } });
  useEffect(() => { if (tab !== "league") setDeskView(null); }, [tab]);
  // Back and Forward on the League tab show the screen their entry names, or the League home. The link is
  // read as the move landed (searchAtPop): the tab's own listener may have drawn the League tab and taken `view` off
  // the link already, so the screen writes it back.
  useEffect(() => {
    const onPop = () => {
      try {
        const at = searchAtPop();
        if (new URLSearchParams(at).get("tab") !== "league") return;
        const v = viewFromUrl(aliasViews(h2hLeague), at);
        setDeskView(isLeagueScreen(v) ? v : null);
        if (isLeagueScreen(v)) { const u = urlWithParam("view", v); if (u != null) window.history.replaceState(window.history.state, "", u); }
      } catch { /* no window */ }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [h2hLeague]);
  // `view` is also the Front Office's own param (its view), which stays in the link on that tab.
  useEffect(() => { if (!deskView && tab !== FRONT_OFFICE_TAB) clearViewParam(); }, [deskView, tab]);
  const closeDeskView = () => { setDeskView(null); window.scrollTo({ top: 0 }); };
  const [deskTradeView, setDeskTradeView] = useState<"table" | "block">("table");
  const subPage = movesPage || !!deskView;
  const [sheet, setSheet] = useState(false);
  const [welcome, closeWelcome] = useWelcomeParam(!!myFranchiseId);
  const [matchView, setMatchView] = useState<"week" | "schedule">("week");
  const d = useDynasty(meta);
  // My Team before the draft: a pending draft and nobody on the team in view.
  const pre = usePreDraft(meta, d.viewFid);
  // Commissioner Tools' bar over the page a row opened.
  const commishBar = useCommishBar(meta, d, { tab, view: deskView }, false);
  // TEAM-18: a phone matchup link (`?matchup=<id>` off the Matchups tab) opened wide opens that matchup's sheet on arrival.
  const [arrivalSheet, setArrivalSheet] = useState(() => !!pickedMatchup && tab !== "matchups");
  useEffect(() => { if (tab === "matchups") setArrivalSheet(false); }, [tab]);
  const arrivalRow = arrivalSheet && pickedMatchup ? d.matchups.find((m: any) => String(m.id) === pickedMatchup) : null;
  const closeArrival = () => { setArrivalSheet(false); setPickedMatchup(null); };
  // Until the new season starts the League tab shows the last completed one; the picker top right steps
  // back through the archive. Oct 13 2026: the league's state decides (shared/hosted/seasonView), as on the phone. A past season shows its podium, with See Full Season into League History; its final
  // standings sit under it since Nov 5 2026, as the Standings module.
  const seasonView = useSeasonView(league.id, Number(league.seasonYear), { state: league.state, h2h: h2hLeague, schedule: scheduleFact(d.matchupsQ) }, { member: !!myFranchiseId || !!isCommissioner, settings: league.settings });
  const pastSeason = typeof seasonView.selected === "number" ? seasonView.selected : null;
  const historyIntent = useHistoryIntent(league.id);
  const franchiseIntent = useFranchiseHistoryIntent(league.id, d.viewFid || null);
  // The League History card links a champion or title holder to the Team tab only while the team is in the league.
  const teamIds: string[] = franchises.map((f: any) => String(f.id));
  const catList: string[] = Array.isArray(league.settings?.scoring?.categories) ? league.settings.scoring.categories : [];
  // A team's name in the standings, the schedule or a matchup opens that team's page (the Team
  // tab on that franchise).
  const openTeam = (id: string) => { d.setViewFid(id); setTab("team"); };
  // Speed pass: the week an arrow leads to starts loading the matchup it will open (mine, else the first).
  const intent = useIntent();
  const weekIntent = (w: number) => intent(() => {
    const rows = d.matchups.filter((m: any) => m.week === w && m.franchiseB);
    const m = rows.find((x: any) => x.franchiseA === myFranchiseId || x.franchiseB === myFranchiseId) ?? rows[0];
    return m ? matchupRecapKey(league.id, m, todayIso()) : null;
  });
  // Proposing (trade storyboard T17, Oct 11 2026): one Propose trade on another team's page, and it opens the
  // trade table with that team already picked. The Sep 17 rail builder (Add and Give buttons on the roster rows)
  // is gone; the trade table is the one place a deal is built.
  const [review, setReview] = useState<TradeInit | null>(null);
  const proposeTo = (partner?: string) => { if (myFranchiseId) setReview(tableInit({ me: myFranchiseId, partner })); };
  const picksQ = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/picks/values`], staleTime: 5 * 60_000, enabled: !!review || !!blockPropose });
  const weeks: number[] = Array.from(new Set(d.matchups.map((m: any) => m.week))).sort((a: any, b: any) => a - b) as number[];
  // A linked matchup opens on its own week.
  const pickedWeek: number | undefined = pickedMatchup ? d.matchups.find((m: any) => String(m.id) === pickedMatchup)?.week : undefined;
  const activeWeek = week ?? pickedWeek ?? currentWeekOf(d.matchups, todayIso()) ?? weeks[0] ?? 1;
  // The matchups read has answered with none: the Matchups tab draws its one no-schedule card.
  const noSchedule = scheduleFact(d.matchupsQ) === 0;
  const playoffOdds = usePlayoffOdds(league.id);
  const divs = divisionView(d);
  const pointsFormat = league.settings?.scoring?.format === "h2h_points";
  // Usability plan piece 1: weekly habits (Matchups) ahead of monthly ones (League); chat before the reference tabs.
  const tabs = offeredTabs([{ key: "team", label: "My Team" }, { key: "players", label: "Players" }, { key: "matchups", label: "Matchups" }, { key: "league", label: "League" }, { key: FRONT_OFFICE_TAB, label: "Front Office", tag: "New" }, { key: "history", label: "League History" }, { key: "dynasty", label: rosterTab ?? "Dynasty" }, { key: "rules", label: "Rules" }, { key: "chat", label: "Chat" }, { key: "settings", label: "Settings" }], h2hLeague, !!rosterTab, frontOffice);
  const s = league.settings ?? {};
  // The league-facts tile beside the team card is gone; the header already says the format and the team count.
  const tradeWin = useTradeWindow(league, myFranchiseId);
  // The My Team rail's This Week: the team in view's matchup, when it has one.
  const railWeek = currentMatchupFor(d.matchups, d.live, d.viewFid, todayIso(), h2hModeOf(d.ctx.settings) === "each_category");
  const cardActions: CardActions = {
    add: (p) => { setPending({ kind: "add", playerId: p.id }); setTab("players"); },
    ...(tradeWin.open ? { trade: (p: any, partner: string) => { setPending({ kind: "trade", playerId: p.id, partner }); setOffersOpen(true); setTab("league"); } } : { tradeClosed: tradeWin.message }),
  };
  // Customize Your League Page: the member's layout says which modules the League tab draws, in
  // which column and order; a module in a side rail draws its rail version. shared/hosted/leaguePage.ts holds the
  // catalog and the default page (the page as it was before customizing).
  const page = useLeaguePage(league.id, (meta as any).leaguePage);
  // Leaving the League tab drops an unsaved draft.
  useEffect(() => { if (tab !== "league") page.cancel(); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const canCustomize = !!(meta as any).userId && !(meta as any).viewer && !(meta as any).sample && !(meta as any).viewAs;
  const scoringFormat = String(league.settings?.scoring?.format ?? "h2h_categories");
  const capOn = capScreenShows(s);
  const gradesShown = !!myFranchiseId && !pastSeason && !seasonView.deciding && lineupGradeOffered(league);
  // The modules this league does not draw keep their place in the layout and stay out of the Customize drawer.
  const unavailable = new Set<string>([
    // Season points and roto have no matchups.
    ...(!h2hLeague ? ["matchups", "scheduleCompare", "playoffOdds", "mySeason", "schedule", "bracket"] : []),
    ...(!capOn ? ["capSheet"] : []),
    // A best ball league never trades (TRADE-1).
    ...(bestBallLeagueOn(s) ? ["tradeBlock", "tradeOffers"] : []),
    // Member version of the Commissioner card: nothing to show a member until there is a note; the
    // commissioner keeps it for writing one.
    ...(!isCommissioner && !((meta as any).note?.body || league.settings?.commishNote?.text) ? ["commissioner"] : []),
    ...(!draftHubShows(meta) ? ["draft"] : []),
    ...(isPointsFormat(scoringFormat) ? ["categoryStandings", "categoryTargets"] : []),
    ...(!myFranchiseId ? ["thisWeek", "mySeason", "categoryTargets", "teamWindow", "discord"] : []),
    ...(league.leagueType === "redraft" ? ["prospects"] : []),
    // A past season keeps its podium above the page, and its final standings fill the Standings module, so a member can move or hide them under Customize. Its matchups and
    // moves are in League History. A past season, or one still being decided, draws none of this season's other cards.
    // While the view is being decided, a league that will most likely open on a past season draws the podium's
    // placeholder above the layout; any other keeps the Matchups and Standings placeholders in their own slots.
    ...(pastSeason || seasonView.podiumAhead ? ["matchups"] : []),
    ...(seasonView.podiumAhead ? ["standings"] : []),
    ...(pastSeason || seasonView.deciding ? ["categoryStandings", "categoryTargets", "playoffOdds", "thisWeek", "mySeason", "schedule", "bracket"] : []),
    // Lineup Grade: a member's team in a season under way, where managers seat their own lineups.
    ...(!gradesShown ? ["lineupGrade", "lineupGrades"] : []),
    // Win Lines: category leagues, the same way.
    ...(!myFranchiseId || pastSeason || seasonView.deciding || !winLinesOffered(league) ? ["winLines"] : []),
    // The Grand Prize: only where the server sends the league's field (who sees it is decided there).
    ...(!(meta as any).grandPrize ? ["grandPrize"] : []),
    // The Keeper Market (Keeper and Dynasty Values, Phase 3) and Dynasty Power (Phase 4): leagues that keep players only.
    ...(keeperOutlookKind(league) == null ? ["keeperMarket", "dynastyPower"] : []),
    // Before the draft: the cards that add up rosters wait for a team to hold a player, and Draft
    // Picks for the draft order (a random order is drawn when the league fills or the commissioner sets one).
    ...preDraftHiddenModules((meta as any).preDraft),
  ]);
  const available = new Set(LEAGUE_PAGE_MODULES.map((m) => m.id).filter((id) => !unavailable.has(id)));
  const moreLink = (label: string, onClick: () => void, intent?: IntentProps) => <button type="button" onClick={onClick} {...intent} className="text-[12px] font-semibold text-primary hover:underline">{label} <span aria-hidden>›</span></button>;
  // A main card: the Bebas head at px-6 over the panel. A rail card: the same head at px-4 over the panel's compact
  // (phone) version, which is drawn for 390 wide and so fits the 380 rail.
  const box = (title: React.ReactNode, body: React.ReactNode, right?: React.ReactNode) => <Card><CardHead title={title} right={right} />{body}</Card>;
  const railBox = (title: React.ReactNode, body: React.ReactNode, right?: React.ReactNode) => <Card><CardHead title={title} right={right} pad="px-4" />{body}</Card>;
  const sized = (size: LeaguePageSize, title: string, main: React.ReactNode, rail: React.ReactNode, right?: React.ReactNode) => (size === "rail" ? railBox(title, rail, right) : box(title, main, right));
  const leagueModule = (id: string, size: LeaguePageSize): React.ReactNode => {
    const rail = size === "rail";
    // Oct 13 2026: until the season view is decided the season cards hold their place without drawing either season.
    if (seasonView.deciding && (id === "matchups" || id === "standings")) return <Card>{id === "matchups" ? <MatchupCardsSkeleton pad={rail ? "px-4" : "px-6"} count={rail ? 1 : Math.max(1, Math.ceil(franchises.length / 2))} /> : <StandingsSkeleton pad={rail ? "px-4" : "px-6"} rows={franchises.length || 10} />}</Card>;
    switch (id) {
      case "matchups":
        if (rail) return railBox(myFranchiseId ? "My Matchup" : weekLabel(d, activeWeek), <MatchupsRows d={d} week={activeWeek} compact onTeam={openTeam} categories={catList} only={myFranchiseId ? "mine" : undefined} />, moreLink("All matchups", () => { setPickedMatchup(null); setMatchView("week"); setTab("matchups"); }));
        return (
          <Card>
            <HomeMatchups d={d} week={activeWeek} myFranchiseId={myFranchiseId ?? null} leagueId={league.id} label={weekLabel(d, activeWeek)} categories={Array.isArray(league.settings?.scoring?.categories) ? league.settings.scoring.categories : []} pointsFormat={pointsFormat} onOpen={(id) => { setMatchupParam(id, { replace: true }); setMatchView("week"); setTab("matchups"); }} onPrev={() => setWeek(Math.max(weeks[0] ?? 1, activeWeek - 1))} onNext={() => setWeek(Math.min(weeks[weeks.length - 1] ?? activeWeek, activeWeek + 1))} />
          </Card>
        );
      case "standings":
        if (pastSeason) return <Card><PastStandings leagueId={league.id} season={pastSeason} myFranchiseId={myFranchiseId ?? null} flogo={d.flogo} categories={catList} compact={rail} onTeam={openTeam} /></Card>;
        // The Record Book lives in League History, never in the standings.
        // Guillotine leagues: the Chopping Block in the standings' place.
        if (guillotineOn(league.settings)) return sized(size, "Chopping Block", <ChoppingBlock leagueId={league.id} myFranchiseId={myFranchiseId ?? null} onTeam={openTeam} />, <ChoppingBlock leagueId={league.id} myFranchiseId={myFranchiseId ?? null} compact onTeam={openTeam} />);
        // The phone League home's banded rows, the tuned 375-wide standings.
        if (rail) return railBox("Standings", <StandingsRows d={d} myFranchiseId={myFranchiseId} compact view="screen" onTeam={openTeam} />);
        // One row for the flat table and the division bands. With divisions: the spot as the bracket would seed it, green
        // when in, and games behind the division leader, with no playoff line (divisionView).
        const standingRow = (r: any, i: number) => ({ key: r.franchiseId, after: !divs && playoffOdds.ready && playoffOdds.spots > 0 && i === playoffOdds.spots - 1 ? <PlayoffLine spots={playoffOdds.spots} /> : undefined, cells: { last5: <ResultDots seq={weekResults(d.matchups, r.franchiseId)} slots={Math.min(5, weeks.length || 5)} />, gb: <span className="tabular-nums text-muted-foreground">{gbText(divs?.leader.get(r.franchiseId) ?? d.rows[0], r)}</span>, moves: <span className="tabular-nums">{ta.moves(r.franchiseId)}</span>, wv: <span className="tabular-nums">{ta.waiverText(r.franchiseId)}</span>, n: <span className={divs?.inField.has(r.franchiseId) ? "font-bold text-primary" : "text-muted-foreground"}>{standingsStarted(d.rows) ? divs?.place.get(r.franchiseId) ?? i + 1 : "-"}</span>, team: <button type="button" onClick={() => openTeam(r.franchiseId)} className="text-left"><PlayerCell name={d.fname(r.franchiseId)} logo={d.flogo(r.franchiseId)} small={!!divs} line={r.franchiseId === myFranchiseId ? <span className="font-bold text-primary">You</span> : undefined} /></button>, rec: <b>{fmtRecord(r)}</b>, pct: pctText(r.pct), pf: <span className="tabular-nums">{fmtPts(Number(r.pointsFor ?? 0))}</span>, med: <span className="tabular-nums">{wltText(r.vsMedian)}</span>, opt: <span className="tabular-nums">{fmtPts(Number(bench.map.get(r.franchiseId)?.optimal ?? 0))}</span>, bench: <span className="tabular-nums">{fmtPts(Number(bench.map.get(r.franchiseId)?.bench ?? 0))}</span> } });
        return (
          <Card>
            <CardHead title="Standings" right={<ViewTabs items={[{ key: "standings", label: "Standings" }, ...(!pointsFormat ? [{ key: "cats", label: "Categories" }] : []), { key: "schedule", label: "Schedule" }, { key: "playoffs", label: "Playoffs" }]} active={homeView} onChange={setHomeView as any} />} />
            {homeView === "standings" && (<>
          {d.standings?.kind === "h2h" ? (
            <DeskTable cols={[{ key: "n", label: "#", align: "r", width: "40px" }, { key: "team", label: "Team" }, { key: "rec", label: "Record", align: "r", sep: true }, { key: "pct", label: "Pct", align: "r" }, { key: "gb", label: "GB", align: "r" }, ...(d.standings?.median ? [{ key: "med", label: "vs Median", align: "r" as const }] : []), { key: "last5", label: "Last 5", align: "r", width: "96px" }, { key: "moves", label: "Moves", align: "r" }, ...(ta.waiverLabel ? [{ key: "wv", label: ta.waiverLabel, align: "r" as const }] : []), ...(pointsFormat ? [{ key: "pf", label: "PF", align: "r" as const }] : []), ...(bench.ready ? [{ key: "opt", label: "Optimal", align: "r" as const }, { key: "bench", label: "Bench Pts", align: "r" as const }] : [])]}
              {...(divs ? { sections: divs.groups.map((g) => ({ label: g.label, rows: g.rows.map(standingRow) })) } : { rows: d.rows.map(standingRow) })}
              footer={<>{divs && <span className="mb-1 block">{divs.note}</span>}{`${d.standings?.median ? "The record includes a game against the league median each week. " : ""}${bench.ready ? "Optimal is the best legal lineup each day; Bench Pts is what it would have added. " : ""}${RECORD_LEGEND}${d.standings?.tiebreakerLine ? ` ${d.standings.tiebreakerLine}` : ""}`}<span className="mt-1 block"><ResultDotsKey /></span></>} />
          ) : (
            <DeskTable cols={[{ key: "n", label: "#", align: "r", width: "40px" }, { key: "team", label: "Team" }, { key: "pts", label: "Points", align: "r", sep: true }, ...(bench.ready ? [{ key: "opt", label: "Optimal", align: "r" as const }, { key: "bench", label: "Bench Pts", align: "r" as const }] : []), { key: "moves", label: "Moves", align: "r" }, ...(ta.waiverLabel ? [{ key: "wv", label: ta.waiverLabel, align: "r" as const }] : [])]}
              rows={d.rows.map((r, i) => ({ key: r.franchiseId, cells: { gb: <span className="tabular-nums text-muted-foreground">{gbText(d.rows[0], r)}</span>, moves: <span className="tabular-nums">{ta.moves(r.franchiseId)}</span>, wv: <span className="tabular-nums">{ta.waiverText(r.franchiseId)}</span>, n: <span className="text-muted-foreground">{i + 1}</span>, team: <button type="button" onClick={() => openTeam(r.franchiseId)} className="text-left"><PlayerCell name={d.fname(r.franchiseId)} logo={d.flogo(r.franchiseId)} line={r.franchiseId === myFranchiseId ? <span className="font-bold text-primary">You</span> : undefined} /></button>, pts: <b>{fmtPts(Number(r.points ?? 0))}</b>, opt: <span className="tabular-nums">{fmtPts(Number(bench.map.get(r.franchiseId)?.optimal ?? 0))}</span>, bench: <span className="tabular-nums">{fmtPts(Number(bench.map.get(r.franchiseId)?.bench ?? 0))}</span> } }))}
              footer={d.standings?.kind === "roto" ? "Classic roto: best in a category earns N points, worst earns 1; ties split." : undefined} />
          )}
            </>)}
            {homeView === "cats" && !pointsFormat && <div className="pt-2"><CategoryStandings leagueId={league.id} d={d} myFranchiseId={myFranchiseId ?? null} playoffTeams={Number(league.settings?.playoffs?.teams ?? 0)} onTeam={openTeam} /></div>}
            {homeView === "schedule" && <SeasonSchedule d={d} myFranchiseId={myFranchiseId ?? null} onTeam={openTeam} />}
            {homeView === "playoffs" && <div className="[&>div]:mb-0 [&>div]:rounded-none [&>div]:border-0"><BracketPanel ctx={{ leagueId: league.id, isCommissioner: !!isCommissioner, seasonYear: league.seasonYear }} fname={d.fname} live={d.live} frame="desktop" /></div>}
          </Card>
        );
      case "tradeBlock":
        if (rail) return (
          <Card>
            <CardHead title="Trade Block" pad="px-4" right={myFranchiseId ? <SmallButton size="xs" variant="navy" disabled={tradesQ.data?.window?.open === false} onClick={() => setBlockPropose(tableInit({ me: myFranchiseId }))}>Propose Trade</SmallButton> : undefined} />
            <TradeBlockPanel leagueId={league.id} myFranchiseId={myFranchiseId ?? null} franchises={d.ctx.franchises} compact ctx={d.ctx} />
            {blockPropose && <TradeTable ctx={d.ctx} init={blockPropose} picks={picksQ.data?.picks ?? []} onClose={() => setBlockPropose(null)} />}
          </Card>
        );
        return (
          <Card>
            <CardHead title="Trade Block" right={<span className="flex items-center gap-4 text-[12px]"><span className="text-muted-foreground">{deadlineLine(tradesQ.data?.window)}</span><button type="button" onClick={() => setOffersOpen((v) => !v)} disabled={mineOpen} className="font-semibold text-primary hover:underline disabled:no-underline">{openTrades.length} Open Offer{openTrades.length === 1 ? "" : "s"}{mineOpen ? null : <span aria-hidden>{showOffers ? " ‹" : " ›"}</span>}</button>{myFranchiseId && <SmallButton size="xs" variant="navy" disabled={tradesQ.data?.window?.open === false || !tradeWin.open} onClick={() => setBlockPropose(tableInit({ me: myFranchiseId }))}>Propose Trade</SmallButton>}</span>} />
            <TradeBlockPanel leagueId={league.id} myFranchiseId={myFranchiseId ?? null} franchises={d.ctx.franchises} ctx={d.ctx} />
            {showOffers && <div className="border-t border-border"><div className="px-6 pb-1 pt-3 font-display text-[20px] leading-none text-secondary">Offers</div><TradesPanel ctx={d.ctx} embedded /></div>}
            {blockPropose && <TradeTable ctx={d.ctx} init={blockPropose} picks={picksQ.data?.picks ?? []} onClose={() => setBlockPropose(null)} />}
          </Card>
        );
      case "recentMoves":
        if (rail) return railBox("Recent Moves", <RecentMoves leagueId={league.id} compact limit={5} onMore={openMoves} />, moreLink("All moves", openMoves));
        return (
          <Card>
            <CardHead title="Recent Moves" right={<button type="button" onClick={openMoves} className="text-[12px] font-semibold text-primary hover:underline">All Moves <span aria-hidden>›</span></button>} />
            <RecentMoves leagueId={league.id} limit={5} onMore={openMoves} />
          </Card>
        );
      case "grandPrize": return <div className="mb-4"><GrandPrizeLeagueCard leagueId={league.id} compact={rail} /></div>;
      // The full card in a main or full-width zone; in a rail, the phone's section inside a card.
      case "keeperMarket": return rail ? <Card className="[&>section>div:first-child]:border-t-0"><KeeperMarketCard leagueId={league.id} compact /></Card> : <KeeperMarketCard leagueId={league.id} />;
      // Surface 11: the three season charts side by side in a main or full-width zone; in a rail, the phone's section.
      case "dynastyPower": return rail ? <Card className="[&>section>div:first-child]:border-t-0"><DynastyPowerCard leagueId={league.id} compact /></Card> : <DynastyPowerCard leagueId={league.id} />;
      case "commissioner": return <Card><CommissionerCard league={league} note={(meta as any).note ?? null} isCommissioner={!!isCommissioner} myName={myFranchiseId ? d.fname(myFranchiseId) : null} /></Card>;
      case "myTeam": return <Card><MyTeamSnapshot d={d} league={league} myFranchiseId={myFranchiseId ?? null} onTeam={() => setTab("team")} onMatchup={h2hLeague ? () => { setPickedMatchup(null); setMatchView("week"); setTab("matchups"); } : undefined} /></Card>;
      case "bestAvailable": return <Card><BestAvailable leagueId={league.id} onAdd={(id) => cardActions.add?.({ id } as any)} onMore={() => setTab("players")} /></Card>;
      case "chat": return <Card><ChatPreview leagueId={league.id} franchiseNames={franchises.map((f: any) => f.name)} onOpen={() => setTab("chat")} /></Card>;
      case "liveGames": return <LiveGamesRail leagueId={league.id} />;
      case "scheduleCompare": return <Card><CardHead title="Schedule Comparison" /><ScheduleComparePanel leagueId={league.id} myFranchiseId={myFranchiseId ?? null} franchises={franchises} /></Card>;
      case "draft": return sized(size, "Draft", <DraftHub meta={meta} compact={false} propose={false} />, <DraftHub meta={meta} compact propose={false} />);
      case "hot": return sized(size, "Who Is Hot", <HotPanel leagueId={league.id} />, <HotPanel leagueId={league.id} compact />);
      case "capSheet": return sized(size, "Cap Sheet", <CapSheet ctx={d.ctx} />, <CapSheet ctx={d.ctx} compact />);
      case "power": return sized(size, "Power Rankings", <PowerTable leagueId={league.id} myFranchiseId={myFranchiseId} />, <PowerTable leagueId={league.id} myFranchiseId={myFranchiseId} compact />);
      case "picks": return sized(size, "Draft Picks", <PicksBoard leagueId={league.id} franchises={franchises} myFranchiseId={myFranchiseId} isCommissioner={d.ctx.isCommissioner} roundValues={keeperOutlookKind(league) === "pick"} />, <PicksBoard leagueId={league.id} franchises={franchises} myFranchiseId={myFranchiseId} compact isCommissioner={d.ctx.isCommissioner} roundValues={keeperOutlookKind(league) === "pick"} />);
      // League History: one card for the league's past, the Record Book, Awards and Season History cards
      // folded into it (a saved layout keeps a card in their slot: shared/hosted/leaguePage RETIRED_MODULE_IDS). Open
      // lands on Seasons, or on Trades for a visitor (hubViewsFor).
      case "leagueHistory": return sized(size, "League History",
        <LeagueHistoryCard leagueId={league.id} teamIds={teamIds} myFranchiseId={myFranchiseId ?? null} isCommissioner={!!isCommissioner} onTeam={openTeam} />,
        <LeagueHistoryCard leagueId={league.id} teamIds={teamIds} myFranchiseId={myFranchiseId ?? null} isCommissioner={!!isCommissioner} onTeam={openTeam} compact />,
        moreLink("Open", () => openHistory({ view: "seasons" }), historyIntent));
      // TEAM-12: a member who does not run the league reads the list of who runs each team.
      case "members": if (!isCommissioner) return sized(size, "Members", <MembersList franchises={franchises} myFranchiseId={myFranchiseId ?? null} />, <MembersList franchises={franchises} myFranchiseId={myFranchiseId ?? null} compact />);
        return rail ? <Card><CardHead title="Members" pad="px-4" /><MembersPanel {...seasonSeatProps(meta)} compact /></Card> : <Card><CardHead title="Members" /><MembersPanel {...seasonSeatProps(meta)} /></Card>;
      // The modules the default page has in a rail draw the same panel in either column; it fills the width it gets.
      case "waivers": return box("Waivers", <WaiversPanel ctx={d.ctx} />);
      case "activity": return <div className="mb-4 [&>div]:mt-0"><LeagueStrip meta={meta as any} tab={tab} desktop part="feeds" /></div>;
      case "news": return box("News and Injuries", <NewsFeed leagueId={league.id} hasTeam={!!myFranchiseId} />);
      case "dues": return box("Dues", <DuesPanel ctx={d.ctx} />);
      // New with customizing, built from panels the team page, the phone and the Matchups tab already draw.
      case "thisWeek": return myFranchiseId ? <Card><CardHead title="This Week" pad="px-4" /><WeekStrip d={d} fid={myFranchiseId} compact layout="board" /></Card> : null;
      case "mySeason": return myFranchiseId ? <Card><MySeason d={d} myFranchiseId={myFranchiseId} onTeam={openTeam} recent={rail ? 4 : 6} onAll={() => { setMatchView("schedule"); setTab("matchups"); }} onWeek={(w) => { setWeek(w); setPickedMatchup(null); setMatchView("week"); setTab("matchups"); }} /></Card> : null;
      case "playoffOdds": return sized(size, "Playoff Odds", <PlayoffOddsPanel leagueId={league.id} rows={d.rows} fname={d.fname} myFranchiseId={myFranchiseId ?? null} onTeam={openTeam} />, <PlayoffOddsPanel leagueId={league.id} rows={d.rows} fname={d.fname} myFranchiseId={myFranchiseId ?? null} onTeam={openTeam} compact />);
      case "categoryStandings": return sized(size, "Category Standings", <div className="pt-2"><CategoryStandings leagueId={league.id} d={d} myFranchiseId={myFranchiseId ?? null} playoffTeams={Number(league.settings?.playoffs?.teams ?? 0)} onTeam={openTeam} /></div>, <CategoryStandings leagueId={league.id} d={d} myFranchiseId={myFranchiseId ?? null} playoffTeams={Number(league.settings?.playoffs?.teams ?? 0)} compact onTeam={openTeam} />);
      case "winLines": return myFranchiseId ? sized(size, "Win Lines", <WinLinesPanel leagueId={league.id} franchiseId={myFranchiseId} fname={d.fname} />, <WinLinesPanel leagueId={league.id} franchiseId={myFranchiseId} fname={d.fname} compact />) : null;
      case "lineupGrade": return myFranchiseId ? sized(size, "Lineup Grade", <LineupGradeCard leagueId={league.id} franchiseId={myFranchiseId} />, <LineupGradeCard leagueId={league.id} franchiseId={myFranchiseId} compact />) : null;
      case "lineupGrades": return myFranchiseId ? box("Lineup Grades", <LineupGradesTable leagueId={league.id} myFranchiseId={myFranchiseId} fname={d.fname} onTeam={openTeam} />, <span className="text-[12px] text-muted-foreground">Season to Date</span>) : null;
      case "categoryTargets": return myFranchiseId ? sized(size, "Category Targets", <TargetsPanel leagueId={league.id} franchiseId={myFranchiseId} lead={false} />, <TargetsPanel leagueId={league.id} franchiseId={myFranchiseId} compact lead={false} />) : null;
      case "schedule": return sized(size, "Schedule", <SeasonSchedule d={d} myFranchiseId={myFranchiseId ?? null} onTeam={openTeam} upcoming={3} />, <SeasonSchedule d={d} myFranchiseId={myFranchiseId ?? null} compact onTeam={openTeam} upcoming={2} />);
      case "bracket": return rail
        ? <Card className="[&>div:first-child]:border-t-0"><BracketPanel ctx={{ leagueId: league.id, isCommissioner: !!isCommissioner, seasonYear: league.seasonYear }} fname={d.fname} live={d.live} frame="phone" /></Card>
        : <BracketPanel ctx={{ leagueId: league.id, isCommissioner: !!isCommissioner, seasonYear: league.seasonYear }} fname={d.fname} live={d.live} frame="desktop" />;
      case "tradeOffers": return sized(size, "Trade Offers", <TradesPanel ctx={d.ctx} embedded />, <TradesPanel ctx={d.ctx} compact embedded />);
      case "teamWindow": return myFranchiseId ? sized(size, "Contend or Rebuild", <WindowCard leagueId={league.id} franchiseId={myFranchiseId} />, <WindowCard leagueId={league.id} franchiseId={myFranchiseId} compact />) : null;
      case "prospects": return sized(size, "Prospects", <ProspectsPanel leagueId={league.id} limit={10} onBoard={() => setTab("players")} />, <ProspectsPanel leagueId={league.id} compact limit={6} onBoard={() => setTab("players")} />);
      case "keyDates": return <Card><div className={rail ? "pb-2" : "px-2 pb-2"}><KeyDatesList calendar={league.calendar} seasonYear={Number(league.seasonYear)} mode={league.mode === "postseason" ? "postseason" : "season"} uses={keyDateUses(league)} compact /></div></Card>;
      case "discord": return myFranchiseId ? <DiscordLinkCard frame="rail" leagueId={league.id} isCommissioner={!!isCommissioner} /> : null;
      default: return null;
    }
  };
  // TEAM-1: a League screen opened from a link draws the module the League page draws for it, or the phone screen's panel.
  const deskScreen = (v: LeagueScreen): React.ReactNode => {
    const note = screenEmptyLine(v, { hasTeam: !!myFranchiseId, h2h: h2hLeague, draftHub: draftHubShows(meta), preDraft: (meta as any).preDraft, commissioner: !!isCommissioner });
    if (note) return box(LEAGUE_SCREENS[v], <ScreenNote line={note} />);
    switch (v) {
      case "games": return <LiveGamesRail leagueId={league.id} />;
      case "trades": return (
        <Card>
          <CardHead title={LEAGUE_SCREENS.trades} right={<ViewTabs items={[{ key: "table", label: "On the Table" }, { key: "block", label: "Trade Block" }]} active={deskTradeView} onChange={setDeskTradeView as any} />} />
          {deskTradeView === "table" && <TradesPanel ctx={d.ctx} />}
          {deskTradeView === "block" && <TradeBlockPanel leagueId={league.id} myFranchiseId={myFranchiseId ?? null} franchises={d.ctx.franchises} ctx={d.ctx} />}
        </Card>
      );
      case "transactions": return <Card><CardHead title="Transactions" /><LedgerMovesPage leagueId={league.id} /></Card>;
      case "draftSetup": return <DraftSetupPage leagueId={league.id} />;
      default: return leagueModule(screenModule(v), "main");
    }
  };
  const shownIn = (z: LeaguePageZone) => page.layout.zones[z].filter((id) => available.has(id));
  // Edit in place: each module gets its bar, each column a drop target at its end.
  const ZONE_NAME: Record<LeaguePageZone, string> = { main: "The main column", rail: "The side rail", wide: "The full-width row", moreMain: "The main column", moreRail: "The side rail" };
  const drawZone = (z: LeaguePageZone) => [
    ...shownIn(z).map((id) => (page.editing
      ? <ModuleFrame key={id} id={id} zone={z}>{leagueModule(id, ZONE_SIZE[z])}</ModuleFrame>
      : <Fragment key={id}>{leagueModule(id, ZONE_SIZE[z])}</Fragment>)),
    ...(page.editing ? [<ZoneEnd key="end" zone={z} label={ZONE_NAME[z]} />] : []),
  ];
  return (
    <LeagueScoringProvider scoring={league.settings?.scoring} settings={league.settings}>
    <PlayerCardProvider leagueId={league.id} myFranchiseId={myFranchiseId ?? null} actions={cardActions}>
    <TradeReportProvider open={report.open}>
    <DeskPage>
      {commishBar.bar}
      <FantasyNav leagueName={league.name} sub={`${leagueTypeLabelOf(league)} · ${franchises.length} teams · ${league.seasonYear}`} currentId={league.id} code={league.inviteCode} tabs={tabs as any} active={tab} onChange={((k: Tab) => { report.dismiss(); if (k === "league" && movesPage) closeMoves(); if (k === "league") setDeskView(null); setTab(k); }) as any} onShare={() => setSheet(true)}
        actions={myFranchiseId || isCommissioner ? <InboxBell leagueId={league.id} /> : undefined} />
      {report.id ? (
        <Container>
          <div className="mx-auto max-w-[980px]">
            <button type="button" onClick={report.close} className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-background px-3 text-[13px] font-semibold hover:bg-muted"><span aria-hidden>‹</span> Back</button>
            <TradeReport leagueId={league.id} tradeId={report.id} onOpenTrade={report.open} />
          </div>
        </Container>
      ) : (
      <Container wide={tab === "team" || tab === "dynasty" || tab === FRONT_OFFICE_TAB}>
        <LeagueStrip meta={meta as any} tab={tab} desktop part="top" hideNote={tab === "league" && !pastSeason} />
        {sheet && <InviteSheet leagueName={league.name} code={league.inviteCode} teams={franchises.map((f: any) => ({ id: f.id, name: f.name, open: !!f.open, claimToken: f.claimToken ?? null, previousManager: f.previousManager ?? null }))} onClose={() => setSheet(false)} />}
      {welcome && <WelcomeSheet meta={meta} onClose={closeWelcome} onTeam={myFranchiseId ? () => openTeam(myFranchiseId) : undefined} />}
        {arrivalRow && tab !== "matchups" && <MatchupSheet leagueId={league.id} matchup={withLive(d.live, arrivalRow)} onClose={closeArrival} onTeam={(id) => { closeArrival(); openTeam(id); }} viewerId={myFranchiseId ?? null} recLine={recordLineOf(d)} />}
        {tab === "team" && (
          <>
            <TeamCard teamId={d.viewFid} initials={teamInitials(d.fname(d.viewFid))} nameText={d.fname(d.viewFid)} logo={d.flogo(d.viewFid)} color={d.fcolor(d.viewFid)} name={myFranchiseId || isCommissioner ? <TeamNamePicker name={d.fname(d.viewFid)} value={d.viewFid} franchises={franchises} onChange={d.setViewFid} /> : "Your team"} meta={`${leagueTypeLabelOf(league)} · ${league.name} · ${franchises.length} teams`} links={<><ShareCardButton leagueId={league.id} date={day} className="h-7" />{myFranchiseId && d.viewFid && <button type="button" {...franchiseIntent} onClick={() => openHistory({ view: "teams", team: d.viewFid })}>Franchise History</button>}{myFranchiseId && d.viewFid !== myFranchiseId && (tradeWin.open ? <button type="button" onClick={() => proposeTo(d.viewFid)}>Propose Trade</button> : <span className="text-muted-foreground" title={tradeWin.message}>Trades Closed</span>)}</>} big={pre.on ? preDraftHead(meta).value : d.teamLine(d.viewFid)?.value ?? "-"} bigSub={pre.on ? preDraftHead(meta).sub : d.teamLine(d.viewFid)?.sub ?? "standings fill in once games are scored"} />
            {/* Usability plan piece 2: the roster owns the left column; the week and the live games sit in a rail. */}
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px] xl:items-start">
              <Card className="min-w-0" style={STRIP_CARD_STYLE}>
                {d.viewFid === myFranchiseId && !pre.on && <LegalityNotice leagueId={league.id} myFranchiseId={myFranchiseId ?? null} />}
                {myFranchiseId && d.viewFid === myFranchiseId && <PendingMoves leagueId={league.id} franchiseId={myFranchiseId} />}
                {/* Oct 14 2026: the keeper line is the signed-in manager's own; it no longer shows on a rival's team. */}
                {pre.on && d.viewFid ? <PreDraftTeam meta={meta} franchiseId={d.viewFid} own={d.viewFid === myFranchiseId} read={pre.read} isCommissioner={!!isCommissioner} onInvite={() => setSheet(true)} />
                  : pre.loading ? <PreDraftWait /> : (<>
                {d.viewFid === myFranchiseId && <KeepersPanel ctx={d.ctx} />}
                {d.viewFid === myFranchiseId && <ContractYearsPanel ctx={d.ctx} />}
                {d.viewFid === myFranchiseId && <ContractOffseasonPanel ctx={d.ctx} />}
                {d.viewFid === myFranchiseId && <ArbitrationPanel ctx={d.ctx} />}
                <DayView leagueId={league.id} date={day} onDate={setDay} franchiseId={d.viewFid} commish={commishBar.lineupTeam ? { team: commishBar.lineupTeam } : null} adding={d.viewFid === myFranchiseId ? adding : null} onAddDone={() => setAdding(null)} onAddCancel={() => setAdding(null)}
                  offseason={league.seasonMode?.mode === "offseason"} keeperValue={keeperOutlookKind(league) != null}
                  offseasonFacts={{ seasonStart: nextSeasonStart(league, etToday()), importedFrom: league.settings?.importedFrom ?? null, onHistory: tabs.some((t) => t.key === "history") ? () => setTab("history") : undefined }}
                  tradeAction={myFranchiseId && d.viewFid === myFranchiseId ? (tradeWin.open
                    ? <SmallButton onClick={() => proposeTo()}>Propose Trade</SmallButton>
                    : <span className="text-[12px] text-muted-foreground">{tradeWin.message}</span>) : undefined} />
                <KeptContractsPanel ctx={d.ctx} franchiseId={d.viewFid ?? null} />
                </>)}
              </Card>
              {/* The rail follows the league's state and the team in view (shared/hosted/teamRail.ts).
                  This Week leads while the team has a matchup; otherwise Next Up, picks, news and the farm fill it.
                  */}
              <div className="min-w-0">
                <TeamRail meta={meta} ctx={d.ctx} franchiseId={d.viewFid} myFranchiseId={myFranchiseId ?? null} rosterEmpty={pre.on} isCommissioner={!!isCommissioner} tradesOpen={tradeWin.open}
                  matchup={railWeek}
                  thisWeek={railWeek ? <WeekStrip d={d} fid={d.viewFid} compact layout="board" /> : null}
                  onOffer={(partner, playerId) => { if (myFranchiseId) setReview(tableInit({ me: myFranchiseId, partner, get: [playerId] })); }}
                  onPlayers={() => setTab("players")} onDynasty={tabs.some((t: any) => t.key === "dynasty") ? () => setTab("dynasty") : foKind && frontOfficeHome ? () => { setTab(FRONT_OFFICE_TAB); showFrontOfficeView(foKind, "team"); } : undefined}
                  onPicks={foKind && frontOfficeHome ? () => { setTab(FRONT_OFFICE_TAB); showFrontOfficeView(foKind, "picks"); } : undefined}
                  onMine={myFranchiseId ? () => d.setViewFid(myFranchiseId) : undefined} canCustomize={canCustomize} />
              </div>
            </div>
            {review && <TradeTable ctx={d.ctx} init={review} picks={picksQ.data?.picks ?? []} onClose={() => setReview(null)} />}
          </>
        )}
        {tab === "players" && <><PlayoffAvailable leagueId={league.id} onAddViaTeam={myFranchiseId ? addViaTeam : undefined} views offseason={league.seasonMode?.mode === "offseason"} /><Card><IntlBoard leagueId={league.id} isCommissioner={!!isCommissioner} franchises={franchises} /></Card></>}
        {/* Yahoo's league page shape with what FanRanked adds. Left: the week's matchups with record and rank, standings with title odds, the trade market, recent moves, the commissioner. Right: the viewer's snapshot, the best free agents by Player Value, chat, tonight's MLB games. The deeper panels follow below. */}
        {tab === "league" && (
          <>
          <KeyDatesLine league={league} />
          {((!pastSeason && !seasonView.podiumAhead) || (canCustomize && !subPage)) && (
            <div className="-mt-1 mb-3 flex items-center justify-end gap-3">
              {canCustomize && !subPage && !page.editing && <button type="button" onClick={page.open} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-[12px] font-semibold hover:bg-muted"><SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />Customize Page</button>}
              {!pastSeason && <SeasonPicker view={seasonView} currentSeason={Number(league.seasonYear)} />}
            </div>
          )}
          {/* Until the tab knows which season it shows (setup or predraft), a league that will most likely open on a past
              season holds its podium's place.
              */}
          {seasonView.podiumAhead && !subPage && <Card><CardHead title={<Bar w={150} h={22} />} /><PodiumSkeleton desktop /></Card>}
          {pastSeason && !subPage && <Card><PastPodium desktop leagueId={league.id} season={pastSeason} myFranchiseId={myFranchiseId ?? null} flogo={d.flogo} picker={<SeasonPicker view={seasonView} currentSeason={Number(league.seasonYear)} />} onFullSeason={() => openHistory(seasonViewRoute(pastSeason))} fullSeasonIntent={historyIntent} /></Card>}
          {/* Oct 13 2026: about today, so they show whichever season the tab shows (the podium used to hide them in predraft). */}
          {!subPage && isCommissioner && league.settings?.fantraxLiveDraft && <FantraxLiveDraftCard meta={meta} />}
          {!subPage && <ImportReview meta={meta} />}
          {!subPage && <SetupChecklist leagueId={league.id} state={league.state} isCommissioner={!!isCommissioner} onInvite={() => setSheet(true)} />}
          {!subPage && <RoomHouseVote leagueId={league.id} settings={league.settings} hasTeam={!!myFranchiseId} />}
          {deskView && !movesPage ? (
            <>
            <button type="button" onClick={closeDeskView} className="mb-3 inline-flex h-9 items-center gap-1 rounded-md border border-border bg-background px-3 text-[13px] font-semibold hover:bg-muted"><span aria-hidden>‹</span> Back to League</button>
            {deskScreen(deskView)}
            </>
          ) : movesPage ? (
            <>
            <button type="button" onClick={closeMoves} className="mb-3 inline-flex h-9 items-center gap-1 rounded-md border border-border bg-background px-3 text-[13px] font-semibold hover:bg-muted"><span aria-hidden>‹</span> Back to League</button>
            <Card>
              <CardHead title="Transactions" right={<button type="button" onClick={closeMoves} className="text-[12px] font-semibold text-primary hover:underline"><span aria-hidden>‹</span> Back to League</button>} />
              <LedgerMovesPage leagueId={league.id} />
            </Card>
            </>
          ) : (<>
          {(() => {
            const rail = drawZone("rail");
            const more = page.editing || shownIn("wide").length + shownIn("moreMain").length + shownIn("moreRail").length > 0;
            const body = (<>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
            <div className="min-w-0">{drawZone("main")}</div>
            <div className="min-w-0">
              {rail.slice(0, 3)}
              {/* League-page ad: the One and Done rail position, third in the rail (under League Chat on the default page). Desktop only; nothing for Pro members. */}
              {page.editing
                ? <div className="mb-4 flex h-[120px] items-center justify-center rounded-[9px] border border-dashed border-border px-4 text-center text-[12px] text-muted-foreground">Ad slot. It stays third in the rail; Pro members never see it.</div>
                : <RaptiveAdSlot id="dynasty-league-rail" format="stationary-sidebar" desktopOnly className="mb-4" />}
              {rail.slice(3)}
            </div>
          </div>
          {/* L18: the commissioner's League tab opens on the matchups and standings like a manager's;
              What's New in Settings follows them, a few rows with Show all.
              */}
          <WhatsNewCard league={league} isCommissioner={!!isCommissioner} />
          {more && (<>
          <h2 className="mb-4 mt-6 border-b border-border pb-2 font-display text-[22px] leading-none">More About the League</h2>
          {/* Full width: the Schedule Comparison matrix needs the room the two-column grid below does not give it. */}
          {drawZone("wide")}
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
            <div className="min-w-0">{drawZone("moreMain")}</div>
            <div className="min-w-0">{drawZone("moreRail")}</div>
          </div>
          </>)}
            </>);
            return page.editing
              ? <LeaguePageEditor layout={page.layout} available={available} busy={page.busy} dirty={page.dirty} onChange={page.change} onSave={page.save} onCancel={page.cancel}>{body}</LeaguePageEditor>
              : body;
          })()}
          </>)}
          </>
        )}
        {/* No schedule yet: one card that says when the matchups show,
            with the dates up to the season's start and, for a commissioner, Build Schedule. No tabs, no week stepper, no
            second card until a schedule exists.
            */}
        {tab === "matchups" && noSchedule && <NoScheduleCardView card={noScheduleCardFor(meta)} build={<BuildScheduleButton ctx={d.ctx} rows={d.matchups} />} />}
        {/* No controls card. The matchup card's first row carries the tabs on the left and the week stepper with the dates on the right; the week's other matchups sit under it. */}
        {tab === "matchups" && !noSchedule && matchView === "schedule" && (
          <Card>
            {/* The tabs sit in the same padded row as This Week's. */}
            <div className="border-b border-border px-6"><ViewTabs items={[{ key: "week", label: "This Week" }, { key: "schedule", label: "Schedule" }]} active={matchView} onChange={setMatchView as any} /></div>
            {/* Every week as the League home's week card; a row opens that matchup on This Week. */}
            <ScheduleWeeks d={d} myFranchiseId={myFranchiseId ?? null} weekLabel={(w) => weekLabel(d, w)} categories={catList} pointsFormat={pointsFormat}
              onOpen={(id, w) => { setWeek(w); setMatchupParam(id, { replace: true }); setMatchView("week"); }} />
          </Card>
        )}
        {/* The chosen matchup first, the week's other matchups under it. */}
        {tab === "matchups" && !noSchedule && matchView === "week" && (() => {
          const rows = d.matchups.filter((m: any) => m.week === activeWeek && m.franchiseB);
          const m = rows.find((x: any) => x.id === pickedMatchup) ?? rows.find((x: any) => x.franchiseA === myFranchiseId || x.franchiseB === myFranchiseId) ?? rows[0];
          const prevWeek = () => setWeek(Math.max(weeks[0] ?? 1, activeWeek - 1));
          const nextWeek = () => setWeek(Math.min(weeks[weeks.length - 1] ?? activeWeek, activeWeek + 1));
          // A started points matchup opens on the points screen, which carries the week arrows itself.
          const ptsScreen = pointsFormat && !!m && (m.status === "final" || String(m.startsOn ?? "").slice(0, 10) <= todayIso());
          return (
            <Card className="border-2 border-primary">
              <div className="flex items-center gap-4 border-b border-border px-6">
                <ViewTabs items={[{ key: "week", label: "This Week" }, { key: "schedule", label: "Schedule" }]} active={matchView} onChange={setMatchView as any} />
                {/* A points matchup steps weeks from its own control line, so the header keeps only the tabs. */}
                {/* No schedule yet: no week to step through, so no "Week 1" arrows that go nowhere. */}
                {!ptsScreen && d.matchups.length > 0 && <span className="ml-auto flex items-center gap-3 py-1.5"><DeskStepper label={weekLabel(d, activeWeek)} onPrev={prevWeek} onNext={nextWeek} prevIntent={weekIntent(activeWeek - 1)} nextIntent={weekIntent(activeWeek + 1)} /><WeekMeta d={d} week={activeWeek} /></span>}
              </div>
              {m ? <MatchupDetail leagueId={league.id} matchup={m} compact={false} onTeam={openTeam} cats={league.settings?.scoring?.categories} recLine={recordLineOf(d)} oneWin={h2hModeOf(league.settings) === "most_categories"}
                weekNav={{ onPrev: activeWeek > (weeks[0] ?? 1) ? prevWeek : undefined, onNext: activeWeek < (weeks[weeks.length - 1] ?? activeWeek) ? nextWeek : undefined }}
                deskSide={<><div className="mb-1.5 mt-[18px] font-display text-[19px] leading-none text-secondary">{weekLabel(d, activeWeek)} Matchups</div><MatchupsLedger side d={d} week={activeWeek} myFranchiseId={myFranchiseId ?? null} picked={pickedMatchup} onPick={setPickedMatchup} /></>} /> : <EmptyState title="No Schedule Yet" line="The commissioner builds the schedule when the season is set up." />}
            </Card>
          );
        })()}
        {/* A started points week lists its matchups in the points screen's side column instead. */}
        {/* With no schedule the card above already says so once; a second "Week 1 Matchups" card would repeat it. */}
        {tab === "matchups" && matchView === "week" && d.matchups.length > 0 && !(pointsFormat && d.matchups.some((x: any) => x.week === activeWeek && x.franchiseB && (x.status === "final" || String(x.startsOn ?? "").slice(0, 10) <= todayIso()))) && (
          <Card>
            <CardHead title={<>{weekLabel(d, activeWeek)} Matchups</>} />
            <MatchupsLedger d={d} week={activeWeek} myFranchiseId={myFranchiseId ?? null} picked={pickedMatchup} onPick={setPickedMatchup} />
          </Card>
        )}
        {tab === "matchups" && !noSchedule && (
          <BracketPanel ctx={{ leagueId: league.id, isCommissioner: !!isCommissioner, seasonYear: league.seasonYear }} fname={d.fname} live={d.live} frame="desktop" />
        )}
        {tab === "rules" && <Card><RulesTab meta={meta} compact={false} /></Card>}
        {tab === "chat" && <Card><ChatTab leagueId={league.id} isCommissioner={!!isCommissioner} userId={(meta as any).userId ?? null} names={franchises.map((f: any) => f.name)} /></Card>}
        {tab === "history" && <LeagueHistoryHub leagueId={league.id} myFranchiseId={myFranchiseId ?? null} franchises={franchises} flogo={d.flogo} categories={catList} onTeam={openTeam} onLeague={() => setTab("league")} />}
        {tab === FRONT_OFFICE_TAB && foKind && <FrontOfficeTab kind={foKind} ctx={d.ctx} />}
        {tab === "dynasty" && <DynastyTab leagueId={league.id} myFranchiseId={myFranchiseId ?? null} isCommissioner={!!isCommissioner} contracts={contractModeOn(league.settings) ? () => <CapSheet ctx={d.ctx} /> : undefined} />}
        <KeepShown on={tab === "settings"} keep={!!isCommissioner}><SettingsTab meta={meta} d={d} compact={false} /></KeepShown>
      </Container>
      )}
    </DeskPage>
    </TradeReportProvider>
    </PlayerCardProvider>
    </LeagueScoringProvider>
  );
}
