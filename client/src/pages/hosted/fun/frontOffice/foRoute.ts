/**
 * Where the Front Office is, in the link: the view (League Books, Every Contract, Free-Agent Market,
 * Free-Agent Auction where the league's auction is blind daily, Charts, Team View), the season the charts and the dot strips show, and the team the Team Sheet and the Team View open
 * on: `?tab=front-office&view=charts&season=2029&team=<franchise id>`. Pure, so every rule here tests without a
 * window; ./useFoRoute reads and writes the address bar through these.
 *
 * `season` and `team` are also the League History hub's params: the hub drops its own params on every other tab
 * (useDropHistoryParams) and leaves these two alone on this one. `view` is also the League tab's screen param; the
 * shells take it off the link on every tab but this one.
 */
import { FRONT_OFFICE_TAB } from "../leagueTabs";

export type FoView = "books" | "contracts" | "market" | "auction" | "charts" | "team";
export const FO_VIEWS: readonly FoView[] = ["books", "contracts", "market", "auction", "charts", "team"];
export const FO_VIEW_LABEL: Record<FoView, string> = { books: "League Books", contracts: "Every Contract", market: "Free-Agent Market", auction: "Free-Agent Auction", charts: "Charts", team: "Team View" };
/** The blind daily Free-Agent Auction (contract rules v2, rule 13): a view only a league whose auction is blind daily has. */
export const FO_AUCTION_VIEW: FoView = "auction";

/** The views this league's Front Office offers: all of them, less the Free-Agent Auction where the league's auction is live. */
export const foViewsFor = (blindAuction: boolean): readonly FoView[] => (blindAuction ? FO_VIEWS : FO_VIEWS.filter((v) => v !== FO_AUCTION_VIEW));

export interface FoRoute {
  view: FoView;
  /** The season picked; null is this season. */
  season: number | null;
  /** The team picked (a franchise id); null is the viewer's own team. */
  team: string | null;
}

export const DEFAULT_FO_ROUTE: FoRoute = { view: "books", season: null, team: null };

/** The params this tab shares with the League History hub, which it keeps while the hub drops the rest of its own. */
export const FO_SHARED_PARAMS: readonly string[] = ["season", "team"];

const searchOf = (p: URLSearchParams) => { const s = p.toString(); return s ? `?${s}` : ""; };

const seasonOf = (v: string | null): number | null => (v != null && /^(19|20)\d\d$/.test(v) ? Number(v) : null);

/** The Front Office's place from a link's search. Anything it does not recognize reads as the default. */
export function foRouteFrom(search: string): FoRoute {
  return foPlaceFrom(search, FO_VIEWS);
}

/** `search` with the Front Office at `r`: its tab, and each of its params only when it is not the default. Every other
 *  param (`day`, ...) stays. */
export function foSearch(search: string, r: FoRoute): string {
  return foPlaceSearch(search, r, FO_VIEWS);
}

// ── Every Front Office's place: a keeper or a dynasty league has its own views, in the same link ──────

/** A keeper league's views (./keeper) and a dynasty league's (./dynasty). The first of each list is where the tab opens. */
export type KeeperView = "keepers" | "mine" | "players" | "pool" | "picks" | "charts" | "team";
export const KEEPER_VIEWS: readonly KeeperView[] = ["keepers", "mine", "players", "pool", "picks", "charts", "team"];
export const KEEPER_VIEW_LABEL: Record<KeeperView, string> = { keepers: "League Keepers", mine: "Pick My Keepers", players: "Every Player", pool: "Draft Pool", picks: "Draft Picks", charts: "Charts", team: "Team View" };
/** Pick My Keepers: the reader's own team and nothing else, where a manager ticks and saves his keepers. */
export const PICK_MY_KEEPERS_VIEW: KeeperView = "mine";
export type DynastyView = "assets" | "players" | "picks" | "charts" | "team";
export const DYNASTY_VIEWS: readonly DynastyView[] = ["assets", "players", "picks", "charts", "team"];
export const DYNASTY_VIEW_LABEL: Record<DynastyView, string> = { assets: "League Assets", players: "Every Player", picks: "Draft Picks", charts: "Charts", team: "Team View" };

/** A Front Office's place: one of its views, the season picked and the team picked. */
export interface FoPlace<V extends string> { view: V; season: number | null; team: string | null }

/** The place a link names among `views`; anything it does not recognize reads as the first view. */
export function foPlaceFrom<V extends string>(search: string, views: readonly V[]): FoPlace<V> {
  const p = new URLSearchParams(search);
  const v = p.get("view");
  return { view: views.includes(v as V) ? (v as V) : views[0], season: seasonOf(p.get("season")), team: p.get("team") || null };
}

/** `search` with the Front Office at `r`: its tab, and each of its params only when it is not the default (the first
 *  of `views`, this season, the viewer's team). Every other param (`day`, ...) stays. */
export function foPlaceSearch<V extends string>(search: string, r: FoPlace<V>, views: readonly V[]): string {
  const p = new URLSearchParams(search);
  p.set("tab", FRONT_OFFICE_TAB);
  if (r.view === views[0]) p.delete("view"); else p.set("view", r.view);
  if (r.season == null) p.delete("season"); else p.set("season", String(r.season));
  if (r.team == null) p.delete("team"); else p.set("team", r.team);
  return searchOf(p);
}

/** The place the page shows for the league in front of it: a view it does not offer reads as the first one, a season it
 *  does not show or its first season as none picked, a team it does not have as none picked. */
export function foPlaceFor<V extends string>(r: FoPlace<V>, views: readonly V[], seasons: readonly number[], teamIds: readonly string[]): FoPlace<V> {
  return { view: views.includes(r.view) ? r.view : views[0], season: r.season != null && seasons.includes(r.season) && r.season !== seasons[0] ? r.season : null, team: r.team != null && teamIds.includes(r.team) ? r.team : null };
}

/** The route the page shows for the league's own books: a season the books do not hold, or a team the league does not
 *  have, reads as none picked, and a view the league does not offer (`views`, from foViewsFor) reads as the first one. */
export function foRouteFor(r: FoRoute, seasons: readonly number[], teamIds: readonly string[], views: readonly FoView[] = FO_VIEWS): FoRoute {
  return { view: views.includes(r.view) ? r.view : DEFAULT_FO_ROUTE.view, season: r.season != null && seasons.includes(r.season) && r.season !== seasons[0] ? r.season : null, team: r.team != null && teamIds.includes(r.team) ? r.team : null };
}

/** The link to Pick My Keepers inside the league page: where every Declare button of a keeper league goes. */
export const PICK_MY_KEEPERS_HREF: string = foPlaceSearch("", { view: PICK_MY_KEEPERS_VIEW, season: null, team: null }, KEEPER_VIEWS);
