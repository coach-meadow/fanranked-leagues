import { siteName, siteAddress, onNameChange } from "../../league-site/identity";
/**
 * SEO copy for the league pages, shared by the server crawler builders
 * (server/seo.ts) and the client pages (pages/hosted/LeaguesHost.tsx and
 * LeaguesLanding.tsx, pages/hosted/fun/rules.tsx, pages/hosted/fun/PublicPools.tsx).
 * Hydration overwrites the server <title>, so the two sides MUST render the
 * same strings; keeping them here makes that automatic.
 *
 * Keyword owners: the leagues landing
 * (LEAGUES_LANDING_PATH) owns "fantasy baseball leagues" for the coming season
 *.
 * The playoff terms moved to the pages whose titles already carry them:
 * "mlb playoff pool" and the bracket challenge to /leagues/rules/october_box
 * (/leagues/pool held "playoff fantasy baseball" until it joined Join a League,
 * Oct 16 2026). The rules pages link back to the landing with the anchor
 * "fantasy baseball leagues".
 */
import { FUN_KINDS, KIND_NAME, isFunKind, type FunKind } from "./funRules";
import { POSTSEASON_DATES, postseasonDates, latestPostseasonYear } from "./calendar";
import { HOSTING_SEASON, HOSTING_SUMMARY, hostingCopy } from "./hosting";
import { DYNASTY_TEAM_COUNT_MIN, TEAM_COUNT_MAX } from "./setup";
import { PICK_SEASONS_MAX } from "./trades";
import { EARLY_ACCESS_ANCHOR, EARLY_ACCESS_PATH, FULL_SEASON_HOSTING_OPEN, HOSTING_START_CTA, LEAGUES_LANDING_PATH, LEAGUES_PROMO_BODY, LEAGUES_PROMO_HEAD, LEAGUES_URL, hostingStartCta } from "./leagueLinks";

/** "2026-09-29" -> "Tuesday, September 29"; the prose shape the copy below and postseasonMonthDay read. */
const longDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
/** "2026-10-03" -> "October 3". */
const monthDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

/** 2026 MLB postseason in prose, derived from the one dates table (shared/hosted/calendar.ts POSTSEASON_DATES). */
const D2026 = POSTSEASON_DATES[2026];
export const POSTSEASON_2026 = {
  year: 2026,
  regularSeasonEnds: longDay(D2026.regularSeasonEnds),
  wildCard: longDay(D2026.wildCard),
  divisionSeries: monthDay(D2026.divisionSeries),
  lcs: monthDay(D2026.lcs),
  worldSeries: monthDay(D2026.worldSeries),
  worldSeriesLatest: monthDay(D2026.worldSeriesLatest),
} as const;

/** The Dates That Matter rail for a season: the published rows, one line each (WP10 10.17). A season with no
 *  published row yet reads the newest one on file so the rail never goes blank; postseasonDates logs the gap. */
export function datesThatMatter(year: number): { date: string; what: string }[] {
  const d = postseasonDates(year) ?? POSTSEASON_DATES[latestPostseasonYear()];
  return [
    { date: d.regularSeasonEnds, what: "Regular season ends, field is set" },
    { date: d.wildCard, what: "Wild Card round, entries lock at first pitch" },
    { date: d.divisionSeries, what: "Division Series" },
    { date: d.lcs, what: "League Championship Series" },
    { date: d.worldSeries, what: "World Series" },
  ];
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** A POSTSEASON_2026 date ("Tuesday, September 29" or "October 31") as a 0-based month and a day; no match reads as month -1, day 1. */
export function postseasonMonthDay(s: string): { month: number; day: number } {
  const m = /(\w+) (\d+)$/.exec(s);
  return { month: m ? MONTHS.indexOf(m[1].toLowerCase()) : -1, day: m ? Number(m[2]) : 1 };
}
/** A POSTSEASON_2026 date as an ISO day in the postseason year ("October 23" -> "2026-10-23"). */
export function postseasonIso(s: string): string {
  const { month, day } = postseasonMonthDay(s);
  return `${POSTSEASON_2026.year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export { EARLY_ACCESS_ANCHOR, EARLY_ACCESS_PATH, HOSTING_START_CTA, LEAGUES_LANDING_PATH, LEAGUES_PROMO_BODY, LEAGUES_PROMO_HEAD, LEAGUES_URL, hostingStartCta };
/** The season the full-season leagues are in beta for: the one after this postseason. */
export const BETA_SEASON = POSTSEASON_2026.year + 1;
/** "4 to 64 teams": the team counts a full-season league may pick (shared/hosted/setup.ts teamCountRange). */
const TEAMS = `${DYNASTY_TEAM_COUNT_MIN} to ${TEAM_COUNT_MAX} teams`;

/**
 * The landing's head and answer-first lede. `open` is FULL_SEASON_HOSTING_OPEN; tests pass both values. The title keeps "Fantasy Baseball
 * Leagues" first, the phrase this page owns.
 */
export function leaguesHead(open: boolean): { title: string; description: string; lede: string } {
  return {
    title: open
      ? `Fantasy Baseball Leagues for ${BETA_SEASON}: Host Any Format Free | ${siteName()}`
      : `Fantasy Baseball Leagues for ${BETA_SEASON}: Dynasty, Keeper, Redraft and More | ${siteName()}`,
    description: open
      ? `Host a fantasy baseball league for ${BETA_SEASON} on ${siteName()}, free: dynasty, keeper, redraft, guillotine or best ball, ${TEAMS}, roto, categories or points, with Yahoo imports.`
      : `Fantasy baseball leagues for ${BETA_SEASON} on ${siteName()}: dynasty, keeper, redraft, guillotine and best ball, ${TEAMS}, roto, categories or points. Hosting opens for ${HOSTING_SEASON}, free.`,
    lede: `${open ? `${siteName()} is a free fantasy baseball league host for ${BETA_SEASON}.` : `${siteName()} hosts fantasy baseball leagues for the ${BETA_SEASON} season.`} Commissioners run dynasty, keeper, redraft, guillotine and best ball leagues of ${TEAMS}, scored by rotisserie, head-to-head categories or points, with minor-league slots, future picks up to ${PICK_SEASONS_MAX} seasons out and a weighted draft lottery built in. ${hostingCopy(open).price}`,
  };
}
const HEAD = leaguesHead(FULL_SEASON_HOSTING_OPEN);
export const LEAGUES_TITLE = HEAD.title;
export const LEAGUES_DESC = HEAD.description;
/** The landing's line above the H1, its H1 (the phrase the page owns) and the
 *  answer-first lede under it; the crawler body renders the same three.
 */
export const LEAGUES_KICKER = LEAGUES_PROMO_HEAD;
export const LEAGUES_H1 = `Fantasy Baseball League Hosting for ${BETA_SEASON}`;
export const LEAGUES_LEDE = HEAD.lede;
/** The head of the five season-long league types in Find Your Format (the landing's kicker until Oct 29 2026). */
export const LEAGUES_SEASON_HEAD = `Full-Season Leagues for ${BETA_SEASON}`;

export interface PageMeta { title: string; description: string; canonicalUrl: string }

let RULES_META: Record<FunKind, { title: string; description: string }> = {
  long_ball: {
    title: `Long Ball Rules: The Home Run Distance Fantasy Baseball League | ${siteName()}`,
    description: "How Long Ball works: draft hitters and score one point per foot of Statcast home run distance, all season or all October. Scoring, tiebreakers, the weekly longest-bomb bonus and how to play it well.",
  },
  one_and_done: {
    title: `One and Done Rules: One Hitter, One Pitcher a Day, Each Player Once | ${siteName()}`,
    description: "How One and Done works: pick one hitter and one pitcher every game day, each player usable once all postseason. Locks, alternates, mulligans, auto-pick, scoring and tiebreakers.",
  },
  october_box: {
    title: `October Box Pool Rules: The MLB Playoff Pool With a Bracket Challenge | ${siteName()}`,
    description: "How the October Box Pool works: one player per box from playoff rosters, points that multiply by round, two swaps after the Division Series, and an optional MLB playoff bracket challenge.",
  },
  playoff_draft: {
    title: `Playoff Draft Rules: Draft the MLB Postseason, Points or Roto | ${siteName()}`,
    description: "How Playoff Draft works: a snake draft from the twelve MLB playoff teams, points or rotisserie scoring, round multipliers from the Wild Card to the World Series, and what happens when a team is eliminated.",
  },
}; onNameChange(() => { RULES_META = {
  long_ball: {
    title: `Long Ball Rules: The Home Run Distance Fantasy Baseball League | ${siteName()}`,
    description: "How Long Ball works: draft hitters and score one point per foot of Statcast home run distance, all season or all October. Scoring, tiebreakers, the weekly longest-bomb bonus and how to play it well.",
  },
  one_and_done: {
    title: `One and Done Rules: One Hitter, One Pitcher a Day, Each Player Once | ${siteName()}`,
    description: "How One and Done works: pick one hitter and one pitcher every game day, each player usable once all postseason. Locks, alternates, mulligans, auto-pick, scoring and tiebreakers.",
  },
  october_box: {
    title: `October Box Pool Rules: The MLB Playoff Pool With a Bracket Challenge | ${siteName()}`,
    description: "How the October Box Pool works: one player per box from playoff rosters, points that multiply by round, two swaps after the Division Series, and an optional MLB playoff bracket challenge.",
  },
  playoff_draft: {
    title: `Playoff Draft Rules: Draft the MLB Postseason, Points or Roto | ${siteName()}`,
    description: "How Playoff Draft works: a snake draft from the twelve MLB playoff teams, points or rotisserie scoring, round multipliers from the Wild Card to the World Series, and what happens when a team is eliminated.",
  },
}; });

export let RULES_INDEX_META: PageMeta = {
  title: `League Rules: Long Ball, One and Done, October Box Pool & Playoff Draft | ${siteName()}`,
  description: `The complete rules for every ${siteName()} league format: how each one works, default scoring, the fine print and how to play it well. ${HOSTING_SUMMARY}`,
  canonicalUrl: `${siteAddress()}/leagues/rules`,
}; onNameChange(() => { RULES_INDEX_META = {
  title: `League Rules: Long Ball, One and Done, October Box Pool & Playoff Draft | ${siteName()}`,
  description: `The complete rules for every ${siteName()} league format: how each one works, default scoring, the fine print and how to play it well. ${HOSTING_SUMMARY}`,
  canonicalUrl: `${siteAddress()}/leagues/rules`,
}; });

/** Title/description/canonical for /leagues/rules and /leagues/rules/:kind. Null for an unknown kind. */
export function rulesPageMeta(kind: string | null | undefined): PageMeta | null {
  if (!kind) return RULES_INDEX_META;
  if (!isFunKind(kind)) return null;
  return { ...RULES_META[kind], canonicalUrl: `${siteAddress()}/leagues/rules/${kind}` };
}

/** The rules text renders the postseason variant for the October formats and the season variant for Long Ball. */
export const RULES_MODE: Record<FunKind, "season" | "postseason"> = { long_ball: "season", one_and_done: "postseason", october_box: "postseason", playoff_draft: "postseason" };

export { FUN_KINDS, KIND_NAME };
