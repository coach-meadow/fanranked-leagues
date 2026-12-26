/**
 * Everything outside a league site that it reads from or sends to: what each one is for, and what could stand in
 * its place. The owner's Data Sources page shows this list. The README has it with the addresses, and
 * script/league-site/sources.test.ts fails when the site's code names an address the README does not.
 */
import { SETUP_OPTIONS } from "./setupOptions";
import type { SetupStepId } from "./siteSetup";
import { DAILY_COUNT_TITLE } from "./valuesApi";

export type SourceGroup = "baseball" | "site";
export const SOURCE_GROUPS: readonly { id: SourceGroup; title: string }[] = [{ id: "baseball", title: "Baseball Data" }, { id: "site", title: "Site Services" }];

export interface SiteSource {
  id: string;
  group: SourceGroup;
  title: string;
  /** What the site does with it. */
  powers: string;
  /** What it can come from, the usual one first. One name means there is nothing else to pick yet. */
  from: readonly string[];
  /** Where it is changed, when there is something to change: a step of the setup, the site's health page or a form on the page itself. */
  change?: SetupStepId | "health" | "projections";
}

const MLB = ["MLB"];
const { values, notices } = SETUP_OPTIONS;

export const SITE_SOURCES = [
  { id: "values", group: "baseball", title: "Player Values", powers: "Draft order, autopick, trade values", from: values.map((o) => o.title), change: "values" },
  { id: "projections", group: "baseball", title: "Projected Stats", powers: "Next season's stats in the draft room, on player cards and team pages", from: ["Your Spreadsheet"], change: "projections" },
  { id: "players", group: "baseball", title: "Players and Rosters", powers: "Player pool, clubs, positions", from: MLB },
  { id: "scores", group: "baseball", title: "Box Scores and Stats", powers: "Scoring, standings, stats pages", from: MLB },
  { id: "schedule", group: "baseball", title: "Schedule and Lineups", powers: "Lineup locks, games this week, probable pitchers", from: MLB },
  { id: "injuries", group: "baseball", title: "Injuries and Transactions", powers: "Injured list spots, league news", from: MLB },
  { id: "rookies", group: "baseball", title: "First-Year Players", powers: "First-year player drafts", from: MLB },
  { id: "splits", group: "baseball", title: "Hitter Splits", powers: "Splits on the player card", from: ["Baseball Savant"] },
  { id: "hosting", group: "site", title: "Hosting", powers: "Runs the site", from: ["Render", "Railway", "Your Server"] },
  { id: "database", group: "site", title: "Database", powers: "Everything the site saves", from: ["Supabase", "Your Server"] },
  { id: "signIn", group: "site", title: "Sign-In", powers: "Accounts and passwords", from: ["Supabase", "Your Server"] },
  { id: "alerts", group: "site", title: notices[0].title, powers: "Notices on phones and computers", from: ["Members' Browsers"] },
  { id: "discord", group: "site", title: notices[1].title, powers: "League posts and chat", from: ["Discord"], change: "notices" },
  { id: "email", group: "site", title: notices[2].title, powers: "Password resets and notices", from: ["Resend"], change: "notices" },
  { id: "ai", group: "site", title: "AI", powers: "Describe Your League, rules answers, weekly recaps", from: ["Claude"], change: "league" },
  { id: "updates", group: "site", title: "Update Notices", powers: "Tells you a new version is out", from: ["GitHub"] },
  { id: "addresses", group: "site", title: "Visitor Addresses", powers: "Request limits for each visitor", from: ["Cloudflare, Google and Bing"] },
  { id: "dailyCount", group: "site", title: DAILY_COUNT_TITLE, powers: "Counts the leagues run on this software", from: ["Version, leagues and teams"], change: "health" },
] as const satisfies readonly SiteSource[];
export type SiteSourceId = (typeof SITE_SOURCES)[number]["id"];

/** `working`: it answered. `on`: set up, and not tried just now. `waiting`: its setup step is still to come. */
export type SourceState = "working" | "on" | "off" | "waiting" | "problem";
export const SOURCE_STATE_LABEL: Record<SourceState, string> = { working: "Working", on: "On", off: "Off", waiting: "Not Set Up Yet", problem: "Not Working" };

/** One source as the site has it now. */
export interface SourceNow {
  /** Which of `from` is in use, or null for none. */
  using: string | null;
  state: SourceState;
  /** What went wrong, or how much it holds. */
  note?: string | null;
  /** When it was last read. */
  at?: string | null;
}
/** GET /api/setup/sources. */
export type SiteSourcesView = Record<SiteSourceId, SourceNow>;

/** Pure: what could be used in place of the one in use. */
export const otherChoices = (source: SiteSource, using: string | null): string[] => source.from.filter((name) => name !== using);
