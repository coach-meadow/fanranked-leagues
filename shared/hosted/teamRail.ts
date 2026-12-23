/**
 * The My Team side rail. The rail beside the roster changes with the league's
 * state instead of showing the same three cards all year: in the off-season "No schedule yet" and an empty
 * Live Games card gave way to nothing. One rule picks the cards and their order; React maps ids to panels.
 *
 * Every card follows the team in view (a rival's team turns the rail into a scouting view). Cards that only
 * make sense for the signed-in manager (Discord) leave when a rival's team is in view. A card with nothing to
 * show renders nothing, so the next one moves up.
 *
 * Pure; the desktop My Team tab reads it, and its test pins the order per state.
 */

export type TeamRailCard =
  | "thisWeek"
  | "nextUp"
  | "draftPrep"
  | "keepers"
  | "bestKeeps"
  | "salaryCommitted"
  | "lineupCheck"
  | "probables"
  | "waivers"
  | "rosterValue"
  | "tradeBlock"
  | "rivalry"
  | "categoryTargets"
  | "picks"
  | "news"
  | "farm"
  | "trophies"
  | "liveGames"
  | "discord";

export interface TeamRailInput {
  /** Season Mode (shared/hosted/seasonMode.ts): "season" from Opening Day through the final scored day, else "offseason". Null for formats without one. */
  seasonMode: "season" | "offseason" | null;
  /** The team in view has a matchup this week (live, final or coming). */
  hasMatchup: boolean;
  /** The team in view is the signed-in manager's own team. */
  viewingOwn: boolean;
  /** The signed-in member runs a team in this league. */
  hasTeam: boolean;
  /** A category scoring league (roto or H2H categories), where Category Targets has numbers. */
  categories: boolean;
  /** The league keeps players year to year (dynasty or keeper), so prospects and future picks matter. */
  keepsPlayers: boolean;
  /** A draft is coming or under way (the league is in setup or predraft, or a draft has not finished). */
  draftPending: boolean;
  /** Best ball: draft and hold, no trades. */
  bestBall: boolean;
  /** A league with a keeper deadline (keeperCost.keeperCutKind): managers declare keepers, or a dynasty league's releases. */
  keeperLeague: boolean;
  /** The team in view holds nobody yet, waiting on a draft (shared/hosted/preDraft.ts): no player cards. */
  rosterEmpty?: boolean;
  /**
   * Keepers cost a salary or a pick here (keeperOutlook.keeperOutlookKind, Nov 3 2026): Best Keeps and Salary
   * Committed by Season (the second draws only in a salary cap league).
   */
  keeperCosts?: boolean;
}

/** The cards, top to bottom. */
export function teamRailCards(i: TeamRailInput): TeamRailCard[] {
  const out: TeamRailCard[] = [];
  const add = (c: TeamRailCard, on = true) => { if (on && !out.includes(c)) out.push(c); };
  const inSeason = i.seasonMode === "season";
  const trades = !i.bestBall;
  const rival = !i.viewingOwn;

  // The top slot: this week's matchup when there is one, else what is coming on the league calendar.
  if (i.hasMatchup) add("thisWeek");
  else add("nextUp");
  add("draftPrep", i.draftPending);
  // Keeper declarations are due before the season; the card hides itself once the deadline passes.
  add("keepers", !inSeason && i.viewingOwn && i.keeperLeague);
  // Keeper values: in the off-season, who is worth keeping and what the kept salaries come to sit by the keepers.
  add("bestKeeps", !inSeason && !!i.keeperCosts);
  add("salaryCommitted", !inSeason && !!i.keeperCosts);
  // Scouting a rival starts with what they are shopping and how you have done against them.
  if (rival) add("tradeBlock", trades);
  add("rivalry", rival && i.hasTeam);

  if (inSeason) {
    // Best ball seats the lineup and has no waivers, so there is nothing to fix or claim.
    add("lineupCheck", i.viewingOwn && !i.bestBall);
    add("categoryTargets", i.categories);
    add("probables");
    add("news");
    add("liveGames");
    add("waivers", i.viewingOwn && !i.bestBall);
    add("tradeBlock", trades);
    add("rosterValue");
    add("bestKeeps", !!i.keeperCosts);
    add("salaryCommitted", !!i.keeperCosts);
    add("picks", i.keepsPlayers);
    add("farm", i.keepsPlayers);
    add("nextUp");
    add("trophies");
  } else {
    // Off-season: what the roster is worth, picks and MLB moves are what changes, and trades are open.
    add("rosterValue");
    add("picks", i.keepsPlayers);
    add("news");
    add("farm", i.keepsPlayers);
    add("tradeBlock", trades);
    add("trophies");
    add("liveGames");
  }
  add("discord", i.viewingOwn && i.hasTeam);
  // A team the draft has not filled has nobody to keep, value, shop or follow; the calendar, the draft, its picks, the trophies and Discord stay.
  return i.rosterEmpty ? out.filter((c) => !NEEDS_PLAYERS.has(c)) : out;
}

/** The cards about the players on the team. */
const NEEDS_PLAYERS: ReadonlySet<TeamRailCard> = new Set<TeamRailCard>(["keepers", "bestKeeps", "salaryCommitted", "lineupCheck", "probables", "waivers", "rosterValue", "tradeBlock", "categoryTargets", "news", "farm"]);

/** How far back My Players in the News reaches: a week in season, a month in the off-season when MLB moves are sparse. */
export function teamNewsDays(seasonMode: TeamRailInput["seasonMode"]): number {
  return seasonMode === "season" ? 7 : 30;
}

/** Every rail card in its default listing order, for the Customize editor. */
export const TEAM_RAIL_CARDS: readonly TeamRailCard[] = ["thisWeek", "nextUp", "draftPrep", "keepers", "bestKeeps", "salaryCommitted", "lineupCheck", "tradeBlock", "rivalry", "categoryTargets", "probables", "rosterValue", "picks", "news", "farm", "liveGames", "waivers", "trophies", "discord"];

export const TEAM_RAIL_LABELS: Record<TeamRailCard, string> = {
  thisWeek: "This Week", nextUp: "Next Up", draftPrep: "Draft", keepers: "Keepers", bestKeeps: "Best Keeps", salaryCommitted: "Salary Committed by Season", lineupCheck: "Lineup Check", tradeBlock: "Trade Block",
  rivalry: "Rivalry", categoryTargets: "Category Targets", probables: "Probable Starts", rosterValue: "Roster Value", picks: "Draft Picks",
  news: "Players in the News", farm: "Farm System", liveGames: "Live Games", waivers: "Waivers", trophies: "Trophy Case", discord: "League Discord",
};

/** One line on each card for the Customize editor, and when it shows. */
export const TEAM_RAIL_BLURBS: Record<TeamRailCard, string> = {
  thisWeek: "Your matchup, during the season.",
  nextUp: "The league's next key dates.",
  draftPrep: "Your draft, until it's done.",
  keepers: "Who you're keeping, before the deadline.",
  bestKeeps: "The players worth the most over their keeper cost.",
  salaryCommitted: "Kept salaries each season against the cap.",
  lineupCheck: "Lineup problems to fix before lock.",
  tradeBlock: "Who's on the block and what you want.",
  rivalry: "Your record against the team you're viewing.",
  categoryTargets: "Categories within reach, in category leagues.",
  probables: "Your pitchers' coming starts.",
  rosterValue: "Your roster's dollars and league rank.",
  picks: "The picks you own, by team color.",
  news: "Moves and injuries for your players.",
  farm: "Your prospects and their ETAs.",
  liveGames: "Games on now.",
  waivers: "Your budget, claims and the next run.",
  trophies: "Your titles and awards.",
  discord: "Join the league's Discord server.",
};

/**
 * A member's own rail. `order` is the
 * member's ranking of the cards; a card it leaves out keeps its default place after the ranked ones. `hidden` never
 * draws. The league's state still decides which cards can show at all.
 */
export interface TeamRailPrefs { order: TeamRailCard[]; hidden: TeamRailCard[] }

const isCard = (x: unknown): x is TeamRailCard => typeof x === "string" && (TEAM_RAIL_CARDS as readonly string[]).includes(x);
const uniqueCards = (xs: unknown): TeamRailCard[] => (Array.isArray(xs) ? Array.from(new Set(xs.filter(isCard))) : []);

/** A stored or posted value as prefs, unknown cards dropped; null when it says nothing. */
export function normalizeTeamRailPrefs(raw: unknown): TeamRailPrefs | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { order?: unknown; hidden?: unknown };
  const prefs = { order: uniqueCards(r.order), hidden: uniqueCards(r.hidden) };
  return prefs.order.length || prefs.hidden.length ? prefs : null;
}

/** The state's cards in the member's order, hidden ones out. */
export function applyTeamRailPrefs(cards: readonly TeamRailCard[], prefs: TeamRailPrefs | null): TeamRailCard[] {
  if (!prefs) return [...cards];
  const rank = (c: TeamRailCard, i: number) => { const k = prefs.order.indexOf(c); return k >= 0 ? k : prefs.order.length + i; };
  return cards.map((c, i) => ({ c, r: rank(c, i) })).filter(({ c }) => !prefs.hidden.includes(c)).sort((a, b) => a.r - b.r).map(({ c }) => c);
}

/**
 * The Customize editor's two lists: the cards in
 * the member's rail, in their order, and the cards they took out, in the default listing.
 */
export interface TeamRailLists { shown: TeamRailCard[]; hidden: TeamRailCard[] }

export function teamRailLists(prefs: TeamRailPrefs | null): TeamRailLists {
  return { shown: applyTeamRailPrefs(TEAM_RAIL_CARDS, prefs), hidden: TEAM_RAIL_CARDS.filter((c) => prefs?.hidden.includes(c)) };
}

/** Puts a card in the rail at `at` (the end when left out), taking it out of the hidden list or its old place. */
export function placeTeamRailCard(lists: TeamRailLists, card: TeamRailCard, at?: number): TeamRailLists {
  const shown = lists.shown.filter((c) => c !== card);
  shown.splice(at == null ? shown.length : Math.max(0, Math.min(at, shown.length)), 0, card);
  return { shown, hidden: lists.hidden.filter((c) => c !== card) };
}

/** Takes a card out of the rail; the hidden list keeps the default listing's order. */
export function hideTeamRailCard(lists: TeamRailLists, card: TeamRailCard): TeamRailLists {
  const hidden = new Set([...lists.hidden, card]);
  return { shown: lists.shown.filter((c) => c !== card), hidden: TEAM_RAIL_CARDS.filter((c) => hidden.has(c)) };
}

/** What Save stores: null for the default rail, so cards added later land where the default puts them. */
export function teamRailPrefsOf(lists: TeamRailLists): TeamRailPrefs | null {
  const isDefault = lists.hidden.length === 0 && lists.shown.join() === TEAM_RAIL_CARDS.join();
  return isDefault ? null : { order: [...lists.shown], hidden: [...lists.hidden] };
}
