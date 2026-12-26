import { siteName, onNameChange } from "../../league-site/identity";
/**
 * Customize Your League Page: which modules the desktop
 * League tab shows, where, and in what order, per member per league. The
 * server stores a member's layout on the league settings JSON
 * (memberPrefs[userId].leaguePage, no migration); the League tab and the
 * Customize drawer read the same catalog, defaults and presets from here.
 *
 * A layout puts every module in exactly one zone or in `hidden`. The top of
 * the page is a main column and a side rail; "More About the League" below
 * it has a full-width row, a main column and a side rail. A module draws its
 * main-card version in a main or full-width zone and its rail version in a
 * rail zone, so `sizes` says which of the two it has.
 */

export type LeaguePageSize = "main" | "rail";
export type LeaguePageZone = "main" | "rail" | "wide" | "moreMain" | "moreRail";

export const LEAGUE_PAGE_ZONES: readonly LeaguePageZone[] = ["main", "rail", "wide", "moreMain", "moreRail"];

/** The version a zone draws: full width and both main columns take the main card. */
export const ZONE_SIZE: Record<LeaguePageZone, LeaguePageSize> = { main: "main", rail: "rail", wide: "main", moreMain: "main", moreRail: "rail" };

export interface LeaguePageModule {
  id: string;
  title: string;
  /** One line for the Customize drawer: what the module shows. */
  blurb: string;
  /** The versions it has. The first is the one it takes when shown from Hidden. */
  sizes: readonly LeaguePageSize[];
  /** Where the default page puts it; null = hidden until a member adds it. */
  zone: LeaguePageZone | null;
  /** Only the commissioner and co-commissioners ever see it (the server enforces the data; this labels it in the editor). */
  commissionerOnly?: boolean;
}

/** Every module, in the default page's order within each zone. */
export let LEAGUE_PAGE_MODULES: readonly LeaguePageModule[] = [
  // The default page: the top grid as it shipped before customizing.
  { id: "matchups", title: "Matchups", blurb: "This week's matchups with record and place. The rail version shows your matchup.", sizes: ["main", "rail"], zone: "main" },
  // The Grand Prize: your rank, the league's index and your active days. Only where the server
  // sends the league's Grand Prize field (admins only until launch); the rail version is the phone card.
  { id: "grandPrize", title: "The Open", blurb: `Your rank in the ${siteName()} Open and its trend, the league's index and your active days this week.`, sizes: ["main", "rail"], zone: "main" },
  // Win Lines: on the default page under Matchups.
  { id: "winLines", title: "Win Lines", blurb: "The category totals that win in leagues like this one, with your pace and your opponent's.", sizes: ["main", "rail"], zone: "main" },
  { id: "standings", title: "Standings", blurb: "The standings table with Categories, Schedule and Playoffs views, and last season's final standings in the offseason. The rail version is the short table.", sizes: ["main", "rail"], zone: "main" },
  { id: "tradeBlock", title: "Trade Block", blurb: "Players on the block, open offers and Propose trade.", sizes: ["main", "rail"], zone: "main" },
  { id: "recentMoves", title: "Recent Moves", blurb: "The latest adds, drops, claims and trades.", sizes: ["main", "rail"], zone: "main" },
  { id: "commissioner", title: "Commissioner", blurb: "The commissioner's note to the league. Commissioners write it here; members see it only when there is one.", sizes: ["main", "rail"], zone: "main" },
  // Up from More About the League: the slimmer main column ended far above the side rail.
  { id: "lineupGrades", title: "Lineup Grades", blurb: "Every team's lineup efficiency and what its bench cost this season.", sizes: ["main"], zone: "main" },
  { id: "myTeam", title: "My Team", blurb: "Your record, place, this week's score, win chance and moves used.", sizes: ["rail", "main"], zone: "rail" },
  // Lineup Grade: on the default page under My Team.
  { id: "lineupGrade", title: "Lineup Grade", blurb: "Your lineup against your best one last week and this season, and the week's biggest miss.", sizes: ["rail", "main"], zone: "rail" },
  { id: "bestAvailable", title: "Best Available", blurb: "The best free agents by $ Value with an Add button.", sizes: ["rail", "main"], zone: "rail" },
  { id: "chat", title: "League Chat", blurb: "The last three messages and a box to post.", sizes: ["rail", "main"], zone: "rail" },
  { id: "liveGames", title: "Live Games", blurb: "Today's MLB games with live scores.", sizes: ["rail"], zone: "rail" },
  // More About the League, as it shipped.
  // Keeper and Dynasty Values, Phase 3: leagues that keep players only; full width at the top
  // of More About the League, where its tiles, chart and side cards have the room the board drew them in.
  { id: "keeperMarket", title: "Keeper Market", blurb: "What the league keeps for next season, the money left for the auction and the inflation it makes, and each team's cap room or rounds used.", sizes: ["main", "rail"], zone: "wide" },
  // Phase 4 (surface 11): Dynasty Power, keeper and dynasty leagues only; full width under the Keeper Market, where its
  // three season charts sit side by side.
  { id: "dynastyPower", title: "Dynasty Power", blurb: "Each team's projected value over its roster for the next three seasons, and where it ranks each season.", sizes: ["main", "rail"], zone: "wide" },
  { id: "scheduleCompare", title: "Schedule Comparison", blurb: "Every team's record against every other team's schedule.", sizes: ["main"], zone: "wide" },
  { id: "draft", title: "Draft", blurb: "The draft's status, order and room link.", sizes: ["main", "rail"], zone: "moreMain" },
  { id: "hot", title: "Who Is Hot", blurb: "The hottest rostered and free players over the last two weeks.", sizes: ["main", "rail"], zone: "moreMain" },
  { id: "capSheet", title: "Cap Sheet", blurb: "Every team's salaries against the cap.", sizes: ["main", "rail"], zone: "moreMain" },
  { id: "power", title: "Power Rankings", blurb: "Every team by projected finish.", sizes: ["main", "rail"], zone: "moreMain" },
  { id: "picks", title: "Draft Picks", blurb: "Every team's future picks by round and what they are worth.", sizes: ["main", "rail"], zone: "moreMain" },
  // League History: one card for the league's past, where Record Book, Awards and Season History were.
  { id: "leagueHistory", title: "League History", blurb: "Every season's champion, runner-up and third place, and where your team finished, with a link to League History.", sizes: ["main", "rail"], zone: "moreMain" },
  // Every member reads who runs each team (TEAM-12); the commissioner's version adds invites and seats.
  { id: "members", title: "Members", blurb: "Who runs each team. Commissioners also manage invites and seats here.", sizes: ["main", "rail"], zone: "moreMain" },
  { id: "waivers", title: "Waivers", blurb: "Pending claims and the waiver order.", sizes: ["rail", "main"], zone: "moreRail" },
  { id: "activity", title: "Activity", blurb: "Transactions, corrections and the commissioner log.", sizes: ["rail", "main"], zone: "moreRail" },
  { id: "news", title: "News and Injuries", blurb: "News on the league's players, yours first.", sizes: ["rail", "main"], zone: "moreRail" },
  { id: "dues", title: "Dues", blurb: "Who has paid and the prize pool.", sizes: ["rail", "main"], zone: "moreRail" },
  // New with customizing: hidden until a member adds them.
  { id: "thisWeek", title: "This Week", blurb: "Your team's week day by day, as on the team page.", sizes: ["rail"], zone: null },
  { id: "mySeason", title: "My Season", blurb: "Your result every week, opponent and score.", sizes: ["rail", "main"], zone: null },
  { id: "playoffOdds", title: "Playoff Odds", blurb: "Every team's chance to make the playoffs.", sizes: ["rail", "main"], zone: null },
  { id: "categoryStandings", title: "Category Standings", blurb: "Each team's totals and rank in every category.", sizes: ["main", "rail"], zone: null },
  { id: "categoryTargets", title: "Category Targets", blurb: "Where a point is cheap for your team, where to defend and where to let go.", sizes: ["rail", "main"], zone: null },
  { id: "schedule", title: "Schedule", blurb: "Every week's pairings.", sizes: ["main", "rail"], zone: null },
  { id: "bracket", title: "Playoff Bracket", blurb: "The playoff bracket, live once it starts.", sizes: ["main", "rail"], zone: null },
  { id: "tradeOffers", title: "Trade Offers", blurb: "Every open offer in the league.", sizes: ["main", "rail"], zone: null },
  { id: "teamWindow", title: "Contend or Rebuild", blurb: "Your team's window and the numbers behind it.", sizes: ["rail", "main"], zone: null },
  { id: "prospects", title: "Prospects", blurb: "The league's rostered prospects in staff dynasty board order.", sizes: ["main", "rail"], zone: null },
  { id: "keyDates", title: "Key Dates", blurb: "Every date on the league calendar.", sizes: ["rail", "main"], zone: null },
  { id: "discord", title: "Discord", blurb: "Link your Discord to get league alerts there.", sizes: ["rail"], zone: null },
]; onNameChange(() => { LEAGUE_PAGE_MODULES = [
  // The default page: the top grid as it shipped before customizing.
  { id: "matchups", title: "Matchups", blurb: "This week's matchups with record and place. The rail version shows your matchup.", sizes: ["main", "rail"], zone: "main" },
  // The Grand Prize: your rank, the league's index and your active days. Only where the server
  // sends the league's Grand Prize field (admins only until launch); the rail version is the phone card.
  { id: "grandPrize", title: "The Open", blurb: `Your rank in the ${siteName()} Open and its trend, the league's index and your active days this week.`, sizes: ["main", "rail"], zone: "main" },
  // Win Lines: on the default page under Matchups.
  { id: "winLines", title: "Win Lines", blurb: "The category totals that win in leagues like this one, with your pace and your opponent's.", sizes: ["main", "rail"], zone: "main" },
  { id: "standings", title: "Standings", blurb: "The standings table with Categories, Schedule and Playoffs views, and last season's final standings in the offseason. The rail version is the short table.", sizes: ["main", "rail"], zone: "main" },
  { id: "tradeBlock", title: "Trade Block", blurb: "Players on the block, open offers and Propose trade.", sizes: ["main", "rail"], zone: "main" },
  { id: "recentMoves", title: "Recent Moves", blurb: "The latest adds, drops, claims and trades.", sizes: ["main", "rail"], zone: "main" },
  { id: "commissioner", title: "Commissioner", blurb: "The commissioner's note to the league. Commissioners write it here; members see it only when there is one.", sizes: ["main", "rail"], zone: "main" },
  // Up from More About the League: the slimmer main column ended far above the side rail.
  { id: "lineupGrades", title: "Lineup Grades", blurb: "Every team's lineup efficiency and what its bench cost this season.", sizes: ["main"], zone: "main" },
  { id: "myTeam", title: "My Team", blurb: "Your record, place, this week's score, win chance and moves used.", sizes: ["rail", "main"], zone: "rail" },
  // Lineup Grade: on the default page under My Team.
  { id: "lineupGrade", title: "Lineup Grade", blurb: "Your lineup against your best one last week and this season, and the week's biggest miss.", sizes: ["rail", "main"], zone: "rail" },
  { id: "bestAvailable", title: "Best Available", blurb: "The best free agents by $ Value with an Add button.", sizes: ["rail", "main"], zone: "rail" },
  { id: "chat", title: "League Chat", blurb: "The last three messages and a box to post.", sizes: ["rail", "main"], zone: "rail" },
  { id: "liveGames", title: "Live Games", blurb: "Today's MLB games with live scores.", sizes: ["rail"], zone: "rail" },
  // More About the League, as it shipped.
  // Keeper and Dynasty Values, Phase 3: leagues that keep players only; full width at the top
  // of More About the League, where its tiles, chart and side cards have the room the board drew them in.
  { id: "keeperMarket", title: "Keeper Market", blurb: "What the league keeps for next season, the money left for the auction and the inflation it makes, and each team's cap room or rounds used.", sizes: ["main", "rail"], zone: "wide" },
  // Phase 4 (surface 11): Dynasty Power, keeper and dynasty leagues only; full width under the Keeper Market, where its
  // three season charts sit side by side.
  { id: "dynastyPower", title: "Dynasty Power", blurb: "Each team's projected value over its roster for the next three seasons, and where it ranks each season.", sizes: ["main", "rail"], zone: "wide" },
  { id: "scheduleCompare", title: "Schedule Comparison", blurb: "Every team's record against every other team's schedule.", sizes: ["main"], zone: "wide" },
  { id: "draft", title: "Draft", blurb: "The draft's status, order and room link.", sizes: ["main", "rail"], zone: "moreMain" },
  { id: "hot", title: "Who Is Hot", blurb: "The hottest rostered and free players over the last two weeks.", sizes: ["main", "rail"], zone: "moreMain" },
  { id: "capSheet", title: "Cap Sheet", blurb: "Every team's salaries against the cap.", sizes: ["main", "rail"], zone: "moreMain" },
  { id: "power", title: "Power Rankings", blurb: "Every team by projected finish.", sizes: ["main", "rail"], zone: "moreMain" },
  { id: "picks", title: "Draft Picks", blurb: "Every team's future picks by round and what they are worth.", sizes: ["main", "rail"], zone: "moreMain" },
  // League History: one card for the league's past, where Record Book, Awards and Season History were.
  { id: "leagueHistory", title: "League History", blurb: "Every season's champion, runner-up and third place, and where your team finished, with a link to League History.", sizes: ["main", "rail"], zone: "moreMain" },
  // Every member reads who runs each team (TEAM-12); the commissioner's version adds invites and seats.
  { id: "members", title: "Members", blurb: "Who runs each team. Commissioners also manage invites and seats here.", sizes: ["main", "rail"], zone: "moreMain" },
  { id: "waivers", title: "Waivers", blurb: "Pending claims and the waiver order.", sizes: ["rail", "main"], zone: "moreRail" },
  { id: "activity", title: "Activity", blurb: "Transactions, corrections and the commissioner log.", sizes: ["rail", "main"], zone: "moreRail" },
  { id: "news", title: "News and Injuries", blurb: "News on the league's players, yours first.", sizes: ["rail", "main"], zone: "moreRail" },
  { id: "dues", title: "Dues", blurb: "Who has paid and the prize pool.", sizes: ["rail", "main"], zone: "moreRail" },
  // New with customizing: hidden until a member adds them.
  { id: "thisWeek", title: "This Week", blurb: "Your team's week day by day, as on the team page.", sizes: ["rail"], zone: null },
  { id: "mySeason", title: "My Season", blurb: "Your result every week, opponent and score.", sizes: ["rail", "main"], zone: null },
  { id: "playoffOdds", title: "Playoff Odds", blurb: "Every team's chance to make the playoffs.", sizes: ["rail", "main"], zone: null },
  { id: "categoryStandings", title: "Category Standings", blurb: "Each team's totals and rank in every category.", sizes: ["main", "rail"], zone: null },
  { id: "categoryTargets", title: "Category Targets", blurb: "Where a point is cheap for your team, where to defend and where to let go.", sizes: ["rail", "main"], zone: null },
  { id: "schedule", title: "Schedule", blurb: "Every week's pairings.", sizes: ["main", "rail"], zone: null },
  { id: "bracket", title: "Playoff Bracket", blurb: "The playoff bracket, live once it starts.", sizes: ["main", "rail"], zone: null },
  { id: "tradeOffers", title: "Trade Offers", blurb: "Every open offer in the league.", sizes: ["main", "rail"], zone: null },
  { id: "teamWindow", title: "Contend or Rebuild", blurb: "Your team's window and the numbers behind it.", sizes: ["rail", "main"], zone: null },
  { id: "prospects", title: "Prospects", blurb: "The league's rostered prospects in staff dynasty board order.", sizes: ["main", "rail"], zone: null },
  { id: "keyDates", title: "Key Dates", blurb: "Every date on the league calendar.", sizes: ["rail", "main"], zone: null },
  { id: "discord", title: "Discord", blurb: "Link your Discord to get league alerts there.", sizes: ["rail"], zone: null },
]; });

let BY_ID = new Map(LEAGUE_PAGE_MODULES.map((m) => [m.id, m])); onNameChange(() => { BY_ID = new Map(LEAGUE_PAGE_MODULES.map((m) => [m.id, m])); });

/** A league that has not drafted yet (setup or predraft): the modules about this season's games have nothing to show. */
export const beforeDraftState = (state: string | null | undefined): boolean => state === "setup" || state === "predraft";

/**
 * Module ids a later catalog folded into another (League History, Oct 14 2026): the Record Book, Awards and Season
 * History cards became one League History card. A saved layout's old id reads as the module that replaced it, so the
 * member keeps a card in that slot; the first place wins, so a module the member showed beats one they hid. A Map, so
 * an id such as "toString" never reads as an entry.
 */
const RETIRED_MODULE_IDS: ReadonlyMap<string, string> = new Map([
  ["recordBook", "leagueHistory"], ["awards", "leagueHistory"], ["seasonHistory", "leagueHistory"],
]);
const currentModuleId = (id: string): string => RETIRED_MODULE_IDS.get(id) ?? id;

export function leaguePageModule(id: string): LeaguePageModule | undefined {
  return BY_ID.get(id);
}

export type LeaguePageLayout = { v: 1; zones: Record<LeaguePageZone, string[]>; hidden: string[] };

/** Can the module draw in this zone (it has that zone's version)? */
export function fitsZone(id: string, zone: LeaguePageZone): boolean {
  const m = BY_ID.get(id);
  return !!m && m.sizes.includes(ZONE_SIZE[zone]);
}

/** The zone a module lands in when it is shown without one: its default, else the More section for its first version. */
export function homeZone(id: string): LeaguePageZone {
  const m = BY_ID.get(id);
  if (!m) return "moreMain";
  if (m.zone) return m.zone;
  return m.sizes[0] === "rail" ? "moreRail" : "moreMain";
}

const emptyZones = (): Record<LeaguePageZone, string[]> => ({ main: [], rail: [], wide: [], moreMain: [], moreRail: [] });

/** The page as it shipped before customizing, plus the new modules hidden. */
export function defaultLeaguePage(): LeaguePageLayout {
  const zones = emptyZones();
  const hidden: string[] = [];
  for (const m of LEAGUE_PAGE_MODULES) (m.zone ? zones[m.zone] : hidden).push(m.id);
  return { v: 1, zones, hidden };
}

/** A complete layout from a partial one: the listed modules in order, every other module hidden. */
function fromZones(partial: Partial<Record<LeaguePageZone, string[]>>): LeaguePageLayout {
  const zones = emptyZones();
  const seen = new Set<string>();
  for (const z of LEAGUE_PAGE_ZONES) {
    for (const id of partial[z] ?? []) {
      if (seen.has(id) || !fitsZone(id, z)) continue;
      seen.add(id);
      zones[z].push(id);
    }
  }
  return { v: 1, zones, hidden: LEAGUE_PAGE_MODULES.map((m) => m.id).filter((id) => !seen.has(id)) };
}

export type LeaguePagePreset = "default" | "manager" | "commissioner" | "lean" | "everything";

export const LEAGUE_PAGE_PRESETS: readonly { key: LeaguePagePreset; label: string; blurb: string }[] = [
  { key: "default", label: "Default", blurb: "The standard League page." },
  { key: "manager", label: "Manager", blurb: "Your week, your team and the waiver wire first." },
  { key: "commissioner", label: "Commissioner", blurb: "Members, dues, trades and moves first." },
  { key: "lean", label: "Lean", blurb: "Matchups, standings, your team and live games. Nothing else." },
  { key: "everything", label: "Everything", blurb: "Every module the league uses." },
];

export function presetLayout(key: LeaguePagePreset): LeaguePageLayout {
  switch (key) {
    case "manager":
      return fromZones({
        main: ["matchups", "winLines", "standings", "tradeBlock", "recentMoves"],
        rail: ["myTeam", "lineupGrade", "thisWeek", "bestAvailable", "liveGames", "chat"],
        moreMain: ["hot", "lineupGrades", "categoryStandings", "power", "picks", "draft", "commissioner"],
        moreRail: ["categoryTargets", "playoffOdds", "waivers", "news", "mySeason"],
      });
    case "commissioner":
      return fromZones({
        main: ["commissioner", "members", "tradeOffers", "recentMoves", "standings"],
        rail: ["myTeam", "chat", "dues", "waivers", "keyDates"],
        moreMain: ["matchups", "draft", "tradeBlock", "capSheet", "picks", "leagueHistory"],
        moreRail: ["activity", "liveGames", "news"],
      });
    case "lean":
      return fromZones({ main: ["matchups", "standings"], rail: ["myTeam", "liveGames"] });
    case "everything": {
      const out = defaultLeaguePage();
      for (const id of out.hidden) out.zones[homeZone(id)].push(id);
      out.hidden = [];
      return out;
    }
    default:
      return defaultLeaguePage();
  }
}

/**
 * A stored or posted layout made safe to draw: a retired id reads as the module that replaced it (RETIRED_MODULE_IDS),
 * unknown ids and repeats drop, a module in a zone it has no version for moves to its home zone, and a module the
 * layout never mentions (one added after the member saved) takes its place from the default page. Anything that is
 * not a layout reads as the default.
 */
export function normalizeLeaguePage(raw: unknown): LeaguePageLayout {
  const base = defaultLeaguePage();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as { zones?: unknown; hidden?: unknown };
  const zonesIn = r.zones && typeof r.zones === "object" ? (r.zones as Record<string, unknown>) : {};
  const zones = emptyZones();
  const hidden: string[] = [];
  const seen = new Set<string>();
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const misplaced: string[] = [];
  for (const z of LEAGUE_PAGE_ZONES) {
    for (const raw of list(zonesIn[z])) {
      const id = currentModuleId(raw);
      if (seen.has(id) || !BY_ID.has(id)) continue;
      seen.add(id);
      if (fitsZone(id, z)) zones[z].push(id); else misplaced.push(id);
    }
  }
  for (const raw of list(r.hidden)) {
    const id = currentModuleId(raw);
    if (seen.has(id) || !BY_ID.has(id)) continue;
    seen.add(id);
    hidden.push(id);
  }
  for (const id of misplaced) zones[homeZone(id)].push(id);
  // Modules the saved layout predates: where the default page has them, right after the module the default page puts
  // before them when the member kept that one in the same zone, else first or last as the default has it.
  for (const z of LEAGUE_PAGE_ZONES) {
    base.zones[z].forEach((id, i) => {
      if (seen.has(id)) return;
      seen.add(id);
      const before = base.zones[z].slice(0, i).reverse().find((x) => zones[z].includes(x));
      zones[z].splice(before ? zones[z].indexOf(before) + 1 : i === 0 ? 0 : zones[z].length, 0, id);
    });
  }
  for (const id of base.hidden) if (!seen.has(id)) { seen.add(id); hidden.push(id); }
  return { v: 1, zones, hidden };
}

/** Same modules in the same places and order. */
export function sameLeaguePage(a: LeaguePageLayout, b: LeaguePageLayout): boolean {
  return LEAGUE_PAGE_ZONES.every((z) => a.zones[z].join(",") === b.zones[z].join(",")) && a.hidden.join(",") === b.hidden.join(",");
}

/** Move a module to a zone (or "hidden") at an index; the index is clamped and a module that does not fit stays put. */
export function moveModule(layout: LeaguePageLayout, id: string, to: LeaguePageZone | "hidden", index?: number): LeaguePageLayout {
  if (!BY_ID.has(id) || (to !== "hidden" && !fitsZone(id, to))) return layout;
  const zones = emptyZones();
  for (const z of LEAGUE_PAGE_ZONES) zones[z] = layout.zones[z].filter((x) => x !== id);
  const hidden = layout.hidden.filter((x) => x !== id);
  const target = to === "hidden" ? hidden : zones[to];
  const at = index == null ? target.length : Math.max(0, Math.min(target.length, index));
  target.splice(at, 0, id);
  return { v: 1, zones, hidden };
}

/** Where a module sits now: its zone (or "hidden") and index. */
export function placeOf(layout: LeaguePageLayout, id: string): { zone: LeaguePageZone | "hidden"; index: number } {
  for (const z of LEAGUE_PAGE_ZONES) {
    const i = layout.zones[z].indexOf(id);
    if (i >= 0) return { zone: z, index: i };
  }
  return { zone: "hidden", index: Math.max(0, layout.hidden.indexOf(id)) };
}
