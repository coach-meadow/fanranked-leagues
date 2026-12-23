/**
 * Where an admin is in the hosted phone shell, in the words of the approved spec: which spec screen a place is
 * (the screen registry's key), the title bar's words, and the bottom bar's labels and icons. Pure, so it is unit
 * tested. The place itself is today's season shell's state (DynastyPhone: ?tab=, the League screen ?view=, the
 * matchup screen ?matchup=, the trade report ?report=, the Team Log), never a second router.
 */
import type { HostedIconName } from "../icons";

/** The spec blocks a slice registers a screen under.
 */
export const HOSTED_SPEC_IDS = [
  "team", "player", "contracts", // H1
  "players", "waivers", "trades", // H2
  "league", "standings", "matchups", "tables", // H3
  "activity", "smallscreens", "history", "chat", "rules", "settings", // H4
  "fo-dynasty", "fo-keeper", "fo-books", "cap", "auction", "arbitration", // H5
  "dynasty-ledger", "keeper-ledger", "assets-ledger", // H6
] as const;
export type HostedSpecId = (typeof HOSTED_SPEC_IDS)[number];

/** The Front Office kinds (shared/hosted/frontOfficeKind.ts): a contract league's books, a keeper league's keepers, a dynasty league's assets. */
export type HostedFoKind = "contract" | "keeper" | "dynasty";

/** Where the viewer is, as today's season shell holds it. */
export interface HostedPlace {
  /** The bottom bar or More sheet tab (?tab=): team, players, matchups, league, front-office, history, dynasty, chat, rules, settings. */
  tab: string;
  /** A League screen opened over the League tab (?tab=league&view=<screen>, leagueScreens.ts LEAGUE_SCREENS), or null. */
  leaguePage: string | null;
  /** The matchup screen (?matchup=<id>) is open. */
  matchup: boolean;
  /** A trade report (?report=<id>) is open over the screen. */
  report: boolean;
  /** The Team Log screen (Team tab) is open. */
  teamLog: boolean;
  /** The league's Front Office kind, or null for a league with none. */
  foKind: HostedFoKind | null;
  /** The Front Office's own view (?view= on its tab: books, contracts, market, auction, charts, team), or null. */
  foView: string | null;
}

/** League screens (leagueScreens.ts) to the spec block that draws them. Not listed (games, draft): today's screen. */
const LEAGUE_PAGE_SPEC: Readonly<Record<string, HostedSpecId>> = {
  standings: "standings",
  trades: "trades",
  waivers: "waivers",
  power: "tables", grades: "tables", schedule: "tables",
  transactions: "activity", activity: "activity",
  dues: "smallscreens", members: "smallscreens", picks: "smallscreens", hot: "smallscreens", news: "smallscreens",
  cap: "cap",
};

const TAB_SPEC: Readonly<Record<string, HostedSpecId>> = {
  team: "team", players: "players", league: "league", matchups: "matchups",
  history: "history", chat: "chat", rules: "rules", settings: "settings",
};

/**
 * The spec screen a place is, or null where the spec draws none and today's screen stays (the trade report, the Team
 * Log, the live games and draft League screens). A contract league's Dynasty tab is the Dynasty ledger. The trade report
 * opens over any screen, so it wins; then the matchup screen, a League screen, the Team Log, the tab.
 */
export function hostedSpecOf(place: HostedPlace): HostedSpecId | null {
  if (place.report) return null;
  if (place.matchup) return "matchups";
  if (place.leaguePage) return LEAGUE_PAGE_SPEC[place.leaguePage] ?? null;
  if (place.teamLog) return null;
  if (place.tab === "dynasty") return place.foKind === "contract" ? "dynasty-ledger" : null;
  if (place.tab === "front-office") {
    if (place.foKind === "contract") return place.foView === "auction" ? "auction" : "fo-books";
    if (place.foKind === "keeper") return "keeper-ledger";
    if (place.foKind === "dynasty") return "assets-ledger";
    return null;
  }
  return TAB_SPEC[place.tab] ?? null;
}

/** A tab's name in the bar and the bottom bar. `rosterTab`: a contract league's Dynasty or Keeper tab name. */
export function hostedTabTitle(tab: string, rosterTab: string | null = null): string {
  switch (tab) {
    case "team": return "Team";
    case "players": return "Players";
    case "matchups": return "Matchups";
    case "league": return "League";
    case "front-office": return "Front Office";
    case "history": return "League History";
    case "dynasty": return rosterTab ?? "Dynasty";
    case "chat": return "Chat";
    case "rules": return "Rules";
    case "settings": return "Settings";
    case "more": return "More";
    default: return "League";
  }
}

/** The bottom bar's icon per tab (the spec's dock: team, players, matchups, league, more, fo). */
export function hostedDockIcon(tab: string): HostedIconName {
  switch (tab) {
    case "team": return "team";
    case "players": return "players";
    case "matchups": return "matchups";
    case "league": return "league";
    case "more": return "more";
    default: return "fo"; // front-office, and the Dynasty or Keeper tab that stands in its slot
  }
}

/** The More sheet's icon per row key (the spec's more block: hist, fo, chat, rules, gear, invite, bell, phone). */
export function hostedMoreIcon(key: string): HostedIconName {
  switch (key) {
    case "history": return "hist";
    case "matchups": return "matchups";
    case "chat": return "chat";
    case "rules": return "rules";
    case "settings": return "gear";
    case "invite": return "invite";
    case "inbox": return "bell";
    case "install": return "phone";
    case "desktop": return "desk";
    default: return "fo"; // front-office, dynasty
  }
}

/**
 * The title bar's words: the section in Bebas with the league (or the team and the league) under it. A screen inside
 * the league (a League screen, the matchup, the trade report, the Team Log) names itself and keeps the league under it.
 * `team`: on the Team tab, the team in view ("Northside Nine ▾ · Northside Dynasty League"; the ▾ opens the switcher).
 */
export function hostedBarWords(o: { place: HostedPlace; leagueName: string; screenTitle?: string | null; matchupWeek?: number | null; teamName?: string | null; rosterTab?: string | null }): { title: string; sub: string } {
  const { place, leagueName } = o;
  if (place.report) return { title: "Trade Report", sub: leagueName };
  if (place.matchup) return { title: o.matchupWeek != null ? `Week ${o.matchupWeek}` : "Matchup", sub: leagueName };
  if (place.leaguePage) return { title: o.screenTitle ?? "League", sub: leagueName };
  if (place.teamLog) return { title: "Team Log", sub: o.teamName ? `${o.teamName} · ${leagueName}` : leagueName };
  return { title: hostedTabTitle(place.tab, o.rosterTab ?? null), sub: place.tab === "team" && o.teamName ? `${o.teamName} ▾ · ${leagueName}` : leagueName };
}
