import { siteName } from "../../../league-site/identity";
/**
 * The nine hosted league formats as the approved home page shows them: name, accent, the card's copy and facts, and where each one links.
 * Presentation only; which format a league is comes from shared/hosted/leagueType.ts (hostedFormatOf).
 */
import { HOSTED_FORMATS, type HostedFormat } from "@shared/hosted/hostedFormats";
import { LEAGUES_LANDING_PATH, MY_LEAGUES_PATH } from "@shared/hosted/leagueLinks";

/** How long a format runs, as the /leagues formats filter groups the cards. */
export type FormatHorizon = "october" | "season" | "years";

/** Each card tag and the horizons it fits. A format that runs a season or an October fits both. */
export const TAG_HORIZONS = {
  "For years": ["years"],
  "One season": ["season"],
  "Season or October": ["season", "october"],
  "One October": ["october"],
} as const satisfies Record<string, readonly FormatHorizon[]>;

export interface LeagueFormatCard {
  key: HostedFormat;
  name: string;
  /** How long the format runs, in the card's words; also decides its horizons (formatFitsHorizon). */
  tag: keyof typeof TAG_HORIZONS;
  desc: string;
  /** The line on the back of the trading card (falls back to desc). */
  back?: string;
  facts: [string, string][];
  accent: string;
  /** The card number, "01" to "09". */
  num: string;
  /** Where the card's links go. */
  href: string;
}

/**
 * The leagues landing: every link for someone finding the leagues (Find Your Format, Host a League,
 * the season-long cards' "Start" links) opens it. The four fun formats link to their rules.
 */
export const LEAGUES_HREF = LEAGUES_LANDING_PATH;
/** The member's own list: /leagues is My Leagues for anyone in a league, and the landing for anyone with none. */
export const MY_LEAGUES_HREF = MY_LEAGUES_PATH;

const CARDS: Omit<LeagueFormatCard, "num">[] = [
  { key: "dynasty", name: "Dynasty", tag: "For years", desc: "Build the ultimate team and keep every player, every pick, year after year.", back: "Ultimate flexibility for any dynasty format.", facts: [["Roster", "Keep everyone"], ["Draft", "Startup, then rookies"], ["Lasts", "Years"]], accent: "#C9962C", href: LEAGUES_HREF },
  { key: "keeper", name: "Keeper", tag: "For years", desc: "Keep a few players every year and draft the rest again.", back: "The deepest keeper settings of any fantasy league platform.", facts: [["Roster", "Keep a few"], ["Draft", "Every spring"], ["Lasts", "Years"]], accent: "#2BA59B", href: LEAGUES_HREF },
  { key: "redraft", name: "Redraft", tag: "One season", desc: "New rosters every year. The league, its history and its members carry over.", back: "Customize your league for any conceivable format.", facts: [["Roster", "Fresh each year"], ["Draft", "Every spring"], ["Lasts", "One season"]], accent: "#3B82F6", href: LEAGUES_HREF },
  { key: "guillotine", name: "Guillotine", tag: "One season", desc: "The lowest score each period is cut. Their roster hits waivers for everyone left. Last team standing wins.", back: `The most cutthroat fantasy league format, now on ${siteName()}.`, facts: [["Scoring", "Roto or points"], ["Each period", "Lowest team cut"], ["Lasts", "One season"]], accent: "#E5484D", href: LEAGUES_HREF },
  { key: "best_ball", name: "Best Ball", tag: "One season", desc: "Draft and hold. Your best lineup is set for you every day, scored by points. No adds, drops or trades.", facts: [["Lineups", "Set for you"], ["Moves", "None"], ["Lasts", "One season"]], accent: "#4A8A28", href: LEAGUES_HREF },
  { key: "long_ball", name: "Long Ball", tag: "Season or October", desc: "Draft hitters and score home runs by distance. Every foot counts.", facts: [["Scoring", "Feet of home runs"], ["Roster", "Hitters"], ["Lasts", "Season or October"]], accent: "#F97316", href: "/leagues/rules/long_ball" },
  { key: "one_and_done", name: "One and Done", tag: "Season or October", desc: "One hitter and one pitcher a day. Each player can be used once all season.", facts: [["Picks", "1 hitter, 1 pitcher a day"], ["Rule", "Use each player once"], ["Entry", "Free, public pool"]], accent: "#8B5CF6", href: "/leagues/rules/one_and_done" },
  { key: "october_box", name: "October Box Pool", tag: "One October", desc: "Pick one player from each box of the playoff field. Later rounds count more.", facts: [["Picks", "One per box"], ["Rounds", "1x to 2x"], ["Lasts", "One October"]], accent: "#F59E0B", href: "/leagues/rules/october_box" },
  { key: "playoff_draft", name: "Playoff Draft", tag: "One October", desc: "Draft from the playoff teams only, then score points or roto through October.", facts: [["Pool", "Playoff teams only"], ["Scoring", "Points or roto"], ["Lasts", "One October"]], accent: "#1C3554", href: "/leagues/rules/playoff_draft" },
];

export const LEAGUE_FORMATS: LeagueFormatCard[] = HOSTED_FORMATS.map((k, i) => ({ ...CARDS.find((c) => c.key === k)!, num: String(i + 1).padStart(2, "0") }));
export const FORMAT_BY_KEY = Object.fromEntries(LEAGUE_FORMATS.map((l) => [l.key, l])) as Record<HostedFormat, LeagueFormatCard>;

/** A format key from the server, or null for one this page does not know. */
export const formatCard = (key: string | null | undefined): LeagueFormatCard | null =>
  key && key in FORMAT_BY_KEY ? FORMAT_BY_KEY[key as HostedFormat] : null;

/**
 * A league's own band: its format's card under the name the server sends for the league (`formatName`,
 * leagueType.hostedFormatLabelOf). The two differ for a league on contracts, which is named Contract and keeps the colors of the format it is saved as. Null for a format this page does not know.
 */
export const leagueFormatCard = (key: string | null | undefined, name?: string | null): LeagueFormatCard | null => {
  const card = formatCard(key);
  const own = ownLeagueName(key, name);
  return card && own ? { ...card, name: own } : card;
};
/** The name the server gives a league when it is not its format's own (a league on contracts: Contract), else null. */
export const ownLeagueName = (key: string | null | undefined, name?: string | null): string | null => {
  const card = formatCard(key);
  return card && name && name !== card.name ? name : null;
};
