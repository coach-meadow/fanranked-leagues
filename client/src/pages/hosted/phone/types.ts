/**
 * Hosted Leagues on Phones: the contract between today's season shell (fun/DynastyLeague.tsx DynastyPhone), the new
 * phone shell (shell/) and the screens the slices build (screens/). Types only, so DynastyPhone imports nothing of the
 * phone chunk at run time.
 */
import type { ComponentType, ReactNode } from "react";
import type { HostedPlace, HostedSpecId } from "./shell/hostedPlace";

export type { HostedPlace, HostedSpecId } from "./shell/hostedPlace";

/**
 * Everything a hosted phone screen needs from the page, handed down by DynastyPhone (the same values today's screens
 * read there). A screen fetches its own data with today's hooks and query keys (CODEMAP.md lists them per spec block);
 * this is the page's state and its ways to move.
 */
export interface HostedScreenCtx {
  /** GET /api/hosted/leagues/:id/fun, as FunLeague holds it (league, franchises, myFranchiseId, isCommissioner, note, sample, ...). */
  meta: any;
  league: any;
  /** The league's internal id (every /api/hosted/leagues/:id read takes it). */
  leagueId: string;
  myFranchiseId: string | null;
  isCommissioner: boolean;
  franchises: any[];
  /** useDynasty(meta) (DynastyLeague.tsx): standings, rows, matchups, live, viewFid / setViewFid (the team in view),
   *  fname / flogo / fcolor, teamLine, ctx (the panels' PanelCtx), standingsQ, matchupsQ. */
  d: any;
  place: HostedPlace;
  /** Head-to-head scoring (isH2HLeague): the league has matchups. */
  h2h: boolean;
  /** Off-Season Mode (league.seasonMode.mode === "offseason"). */
  offseason: boolean;
  /** phoneTabLayout(...) (leagueTabs.ts): the bottom bar, the parked tab, the More tabs. */
  layout: { bottom: string[]; parked: string | null; moreTabs: readonly string[] };
  /** The day in view (?day=, Eastern), and the way to change it. */
  day: string;
  setDay: (d: string) => void;
  /** Go to a tab (pushes ?tab=, as the bottom bar does). */
  setTab: (tab: string) => void;
  /** Open a League screen (leagueScreens.ts key: standings, waivers, trades, ...); close it (the phone's Back too). */
  openLeaguePage: (screen: string) => void;
  closeLeaguePage: () => void;
  /** A team's page: the Team tab on that franchise. */
  openTeam: (franchiseId: string) => void;
  /** The matchup screen (?matchup=<id>) for a matchup row; close it. */
  openMatchup: (m: any) => void;
  closeMatchup: () => void;
  /** The open matchup's row with live scores folded in (withLive), when the matchup screen is open. */
  matchup: any | null;
  /** Matchups tab: the week in view and the weeks there are; This Week / Schedule. */
  week: number;
  weeks: number[];
  setWeek: (w: number) => void;
  matchView: "week" | "schedule";
  setMatchView: (v: "week" | "schedule") => void;
  /** Standings screen: Standings / Categories / Schedule (?stand=). */
  standView: string;
  setStandView: (v: any) => void;
  /** Trades screen: On the Table / Trade Block. */
  tradeView: "table" | "block";
  setTradeView: (v: "table" | "block") => void;
  /** useSeasonView(...) (leagueHooks.ts): which season the League tab shows; pastSeason is the year when it is a past one. */
  seasonView: any;
  pastSeason: number | null;
  /** The player card's actions (Add, Propose Trade), as DynastyPhone gives PlayerCardProvider. */
  cardActions: any;
  /** Add from the team page (AddViaTeam): the add in progress, and the way to start one from the Players tab. */
  adding: any | null;
  addViaTeam: ((a: any) => void) | undefined;
  /** The Team tab's Auto-Start Daily switch, handed up by the day view (DayView onAutoStart) into View Settings. */
  onAutoStart: (c: any) => void;
  /** Opens the Team Log screen. */
  openTeamLog: () => void;
  /** Opens the invite sheet (InviteSheet). */
  openInvite: () => void;
}

/** What the registry mounts for a spec screen: `today` is today's screen for the same place, to fall back on or reuse. */
export interface HostedScreenProps { ctx: HostedScreenCtx; today: ReactNode }
export type HostedScreen = ComponentType<HostedScreenProps>;

/** The title bar's facts from the page (the shell words them with shell/hostedPlace.ts hostedBarWords): the place, Back,
 *  the team switcher on the Team tab, View Settings. */
export interface HostedBarProps {
  place: HostedPlace;
  leagueName: string;
  /** A League screen's own title (leagueScreens.ts LEAGUE_SCREENS). */
  screenTitle?: string | null;
  /** The open matchup's week. */
  matchupWeek?: number | null;
  /** The team in view on the Team tab (the viewer's, or the team they opened), when the viewer has a team. */
  teamName?: string | null;
  /** A contract league's Dynasty or Keeper tab name (leagueTabFacts rosterTab). */
  rosterTab?: string | null;
  /** Back inside the league (closes the screen); without it Back leaves for the leagues page. */
  onBack?: () => void;
  /** The Team tab's team switcher behind the bar's "Team ▾" (d.setViewFid), when the viewer has a team. */
  team?: { value: string; franchises: { id: string; name: string }[]; onChange: (id: string) => void } | null;
  /** View Settings: the share card's day and the Team tab's Auto-Start Daily (null elsewhere). */
  viewSettings: { leagueId: string; date?: string; autoStart: any | null };
}

/** A More sheet row as DynastyPhone builds it for today's MoreSheet (fun/MoreSheet.tsx MoreRow); the icon is the spec's, by key. */
export interface HostedMoreProps {
  leagueName: string;
  unreadChat: boolean;
  /** Notices that arrived since the inbox was last opened. */
  unreadInbox?: number;
  extra: { key: string; label: string; sub?: string; intent?: any }[];
  onPick: (tab: string) => void;
  onInvite: () => void;
  onInbox?: () => void;
  onClose: () => void;
}

/** The new phone shell's parts DynastyPhone draws in place of today's chrome when the hosted switch is on. */
export interface HostedPhoneLook {
  /** The page: no site footer, no anchor ad, the one-row sample strip on top. */
  Frame: ComponentType<{ meta: any; children: ReactNode }>;
  Bar: ComponentType<HostedBarProps>;
  /** The commissioner's note folded to one row (tap to open); nothing where `hidden` (League home draws it open). */
  Note: ComponentType<{ meta: any; hidden: boolean }>;
  /** The floating bottom bar: today's tabs (phoneTabLayout), Title Case labels, the lit tab on a green wash. */
  Dock: ComponentType<{ items: { key: string; label: string; badge?: boolean }[]; active: string; onChange: (key: string) => void }>;
  More: ComponentType<HostedMoreProps>;
  /** The screen for the place: a registered slice screen, else today's. */
  Body: ComponentType<{ ctx: HostedScreenCtx; today: ReactNode }>;
}

export type { HostedSpecId as HostedScreenId };
export type HostedScreenRegistry = Partial<Record<HostedSpecId, HostedScreen>>;
