/**
 * Which tabs a hosted Dynasty/Keeper/Redraft league offers, phone and desktop.
 * Head-to-head leagues (isH2HLeague) have weekly matchups and a Matchups tab; season points and rotisserie
 * have none, so the tab is gone and a link to it (?tab=matchups) opens the League tab.
 */
import { leagueTypeChoiceOf } from "@shared/hosted/leagueType";
import { frontOfficeKindOf, type FrontOfficeKind } from "@shared/hosted/frontOfficeKind";
import { MORE_TABS } from "./chatUnread";

/**
 * The Dynasty tab (keepers, every roster, draft picks by round) is only for leagues whose rosters carry over: named
 * Dynasty in a dynasty league and Keeper in a keeper league. Redraft, Guillotine and Best Ball leagues have none, and a
 * link to it opens My Team.
 */
export function rosterTabLabel(league: { leagueType?: string | null; settings?: any }): "Dynasty" | "Keeper" | null {
  const type = leagueTypeChoiceOf(league);
  return type === "dynasty" ? "Dynasty" : type === "keeper" ? "Keeper" : null;
}

/** Dynasty Management lives in the phone's More sheet beside Chat, Rules and Settings. */
/** League History: the league's trades, best and worst, and each team's trade balance. */
export const DYNASTY_MORE = ["history", "dynasty", ...MORE_TABS] as const;

/**
 * The Front Office tab: one tab for every league that carries players from year to year. A contract
 * league's is its books, contracts and cap; a keeper league's is its keepers and the draft after them; a dynasty
 * league's is every roster as assets (shared/hosted/frontOfficeKind.ts says which). On the desktop it is a tab between
 * League and League History. In a league with none a link to it opens the League tab.
 */
export const FRONT_OFFICE_TAB = "front-office";

/**
 * What a league's tabs are built from. In a keeper or a dynasty league the Front Office took the place of the Keeper or
 * Dynasty tab (`rosterTab` null, `frontOfficeHome` true): it sits where that tab sat, and an old link to that tab
 * opens it. A contract league keeps both tabs it has. Redraft, Guillotine and Best Ball leagues have neither.
 */
export function leagueTabFacts(league: { leagueType?: string | null; settings?: any }): { rosterTab: "Dynasty" | "Keeper" | null; frontOffice: FrontOfficeKind | null; frontOfficeHome: boolean } {
  const frontOffice = frontOfficeKindOf(league);
  const home = frontOffice === "keeper" || frontOffice === "dynasty";
  return { rosterTab: home ? null : rosterTabLabel(league), frontOffice, frontOfficeHome: home };
}

/** A tab this league does not offer, mapped to the one that opens in its place. `?tab=draft` (draft notices, the setup
 *  checklist) names the fun kinds' Draft tab; a season league's draft lives on the League tab (TEAM-3). A link to the
 *  Keeper or Dynasty tab (`?tab=dynasty`) opens the Front Office where the league has one in its place, else My Team. */
export function tabAliases(h2h: boolean, rosterTab = true, frontOffice = false): Readonly<Record<string, string>> {
  return { ...(h2h ? {} : { matchups: "league" }), ...(rosterTab ? {} : { dynasty: frontOffice ? FRONT_OFFICE_TAB : "team" }), ...(frontOffice ? {} : { [FRONT_OFFICE_TAB]: "league" }), draft: "league" };
}

/** The League screen an aliased tab opens on (see viewFromUrl): `?tab=draft` the Draft screen, and in a league with no
 *  matchups `?tab=matchups` (a week result notice) the Standings, not a bare League home (TEAM-17). */
export function aliasViews(h2h: boolean): Readonly<Record<string, string>> {
  return { draft: "draft", ...(h2h ? {} : { matchups: "standings" }) };
}

/** The desktop tab list without the tabs this league does not offer. */
export function offeredTabs<T extends { key: string }>(tabs: readonly T[], h2h: boolean, rosterTab = true, frontOffice = false): T[] {
  const alias = tabAliases(h2h, rosterTab, frontOffice);
  return tabs.filter((t) => !Object.prototype.hasOwnProperty.call(alias, t.key));
}

export interface PhoneTabLayout {
  /** The bottom bar, left to right. */
  bottom: string[];
  /** The tab parked in the More sheet under League History; none when the league has no Dynasty tab and no Matchups to park.
   *  "front-office": the Front Office that took the Dynasty tab's place, parked where that tab was. */
  parked: "matchups" | "dynasty" | typeof FRONT_OFFICE_TAB | null;
  /** Every tab that lights up More on the bottom bar. */
  moreTabs: readonly string[];
}

/** The phone bottom bar. H2H: Team, Players, Matchups, League, More; in Off-Season Mode Dynasty
 *  Management takes the Matchups slot and Matchups moves into More. Season points and roto: Team, Players,
 *  League, More, with Dynasty Management in More all year. A contract league's Front Office is one more More tab.
 *  `frontOfficeHome` (a keeper or a dynasty league, Nov 17 2026): the Front Office stands where Dynasty Management
 *  stood, in the bar in Off-Season Mode and in More the rest of the year.
 */
export function phoneTabLayout(h2h: boolean, offseason: boolean, rosterTab = true, frontOffice = false, frontOfficeHome = false): PhoneTabLayout {
  if (frontOfficeHome) {
    const swap = (k: string) => (k === "dynasty" ? FRONT_OFFICE_TAB : k);
    const base = basePhoneLayout(h2h, offseason, true);
    return { bottom: base.bottom.map(swap), parked: base.parked === "dynasty" ? FRONT_OFFICE_TAB : base.parked, moreTabs: base.moreTabs.map(swap) };
  }
  const base = basePhoneLayout(h2h, offseason, rosterTab);
  // The Front Office sits in the More sheet beside League History, so it lights up More.
  return frontOffice ? { ...base, moreTabs: [...base.moreTabs, FRONT_OFFICE_TAB] } : base;
}

function basePhoneLayout(h2h: boolean, offseason: boolean, rosterTab: boolean): PhoneTabLayout {
  if (!rosterTab) {
    const moreTabs = DYNASTY_MORE.filter((t) => t !== "dynasty");
    return h2h ? { bottom: ["team", "players", "matchups", "league", "more"], parked: null, moreTabs } : { bottom: ["team", "players", "league", "more"], parked: null, moreTabs };
  }
  if (!h2h) return { bottom: ["team", "players", "league", "more"], parked: "dynasty", moreTabs: DYNASTY_MORE };
  if (offseason) return { bottom: ["team", "players", "dynasty", "league", "more"], parked: "matchups", moreTabs: [...DYNASTY_MORE.filter((t) => t !== "dynasty"), "matchups"] };
  return { bottom: ["team", "players", "matchups", "league", "more"], parked: "dynasty", moreTabs: DYNASTY_MORE };
}

/** A row the phone's More sheet adds in front of Chat, Rules and Settings: League History, the Front Office when it is
 *  not in the bar, and the tab the bar parked there (Matchups in Off-Season Mode, a contract league's Dynasty or Keeper
 *  Management). Today's MoreSheet and the hosted phone shell's More sheet both draw these. `frontOfficeSub`: the Front
 *  Office row's line for this league's kind (frontOffice/FrontOfficeTab.tsx FRONT_OFFICE_SUB). */
export interface PhoneMoreRow { key: string; label: string; sub: string }

export function phoneMoreRows(layout: PhoneTabLayout, o: { frontOffice: FrontOfficeKind | null; frontOfficeSub: string | null; rosterTab: "Dynasty" | "Keeper" | null }): PhoneMoreRow[] {
  return [
    { key: "history", label: "League History", sub: "Every season, the Record Book, titles and trades" },
    ...(o.frontOffice && !layout.bottom.includes(FRONT_OFFICE_TAB) ? [{ key: FRONT_OFFICE_TAB, label: "Front Office", sub: o.frontOfficeSub ?? "" }] : []),
    ...(layout.parked === "matchups" ? [{ key: "matchups", label: "Matchups", sub: "The schedule and every week's results" }]
      : layout.parked === "dynasty" ? [{ key: "dynasty", label: `${o.rosterTab ?? "Dynasty"} Management`, sub: "Keepers, every roster, draft picks by round" }] : []),
  ];
}

/** The phone bottom bar's items in the layout's order, with their Title Case labels: today's BottomBar and the hosted
 *  phone shell's dock both draw these. The More item carries the dot for unread chat or notices. */
export interface PhoneDockItem { key: string; label: string; badge?: boolean }

export function phoneDockItems(layout: PhoneTabLayout, o: { rosterTab: "Dynasty" | "Keeper" | null; unreadChat: boolean; unreadInbox?: boolean }): PhoneDockItem[] {
  const label: Record<string, string> = { team: "Team", players: "Players", dynasty: o.rosterTab ?? "Dynasty", [FRONT_OFFICE_TAB]: "Front Office", matchups: "Matchups", league: "League", more: "More" };
  return layout.bottom.map((key) => ({ key, label: label[key] ?? key, ...(key === "more" ? { badge: o.unreadChat || !!o.unreadInbox } : {}) }));
}
