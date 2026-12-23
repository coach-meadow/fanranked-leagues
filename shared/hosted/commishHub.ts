/**
 * Commissioner Tools: one page at the top of League Settings that
 * lists every tool a commissioner runs the league with, most used first, each a name, one short line and Open. Open goes
 * to the real tool: a League Settings section opened in place (its step and section, as a settingsHref link does), or a
 * League tab screen (trade review, waivers, the Cap Sheet's salaries, the moves, the members).
 *
 * A row the league does not have is hidden: a settings row whenever the page does not draw its section for this league
 * (so a co-commissioner never sees the owner's tools, exactly as the sections are gated today), a screen row whenever
 * the league does not run what it opens. One navy tag marks the rows only some leagues have. The hidden rows are named
 * in one line under the list (`hubHiddenLine`), but for the owner's own tools, which a co-commissioner never sees.
 *
 * Round 2: a row whose tool is a small form (a team or a
 * player, a few fields, switches, a number, a short text) opens that tool right under its own row, and Open turns to
 * Close; every other row (a big table, a whole roster or lineup, a step by step flow) says Go To and leaves the list, as
 * every row did before.
 *
 * Pure: the page gives it the sections it draws and the league's settings; the words and the rules live here.
 */
import { resolveReviewPolicy } from "./transactions";
import { resolveWaiverSettings, usesFaab } from "./waivers";
import { hostedCapConfig } from "./contracts";
import { bestBallLeagueOn } from "./bestBallLeague";
import { faabAdjustRefusal } from "./commishTools";
import type { SettingsPageSection, SettingsStepKey } from "./settingsSteps";
import { stepOfSection } from "./settingsSteps";
import { andList } from "../words";

/** The League tab screens a row opens (client leagueScreens.ts LEAGUE_SCREENS keys). */
export type HubScreen = "trades" | "waivers" | "cap" | "transactions" | "members";
/** The league page's other jumps a row opens: the Team tab, where the commissioner picks any team and sets its
 *  lineup, and the trade table in its For Other Teams mode on the Trade Market.
 */
export type HubJump = "lineup" | "tradeForOthers";
export type HubTarget = { kind: "section"; step: SettingsStepKey; section: SettingsPageSection } | { kind: "screen"; view: HubScreen } | { kind: "jump"; jump: HubJump };

/** The tags, each a kind of league that has the row, as drawn. */
export type HubTag = "Commissioner Review" | "Rolling Waivers" | "FAAB Leagues" | "Add Limits" | "Salary Leagues" | "Future Picks" | "Keepers" | "Imported" | "Owner Only";
/** What a hidden row's tag says the league does not have, for the line under the list. */
const TAG_LACK: Partial<Record<HubTag, string>> = {
  "Commissioner Review": "no commissioner review", "Rolling Waivers": "no rolling waivers", "FAAB Leagues": "no FAAB", "Add Limits": "no add limits", "Salary Leagues": "no salaries",
  "Future Picks": "no future picks", Keepers: "no keepers", Imported: "not imported from another host",
};

export const HUB_GROUPS = ["Every Day", "Season", "Draft and Keepers", "Members and Money", "League Tools", "Danger"] as const;
export type HubGroup = (typeof HUB_GROUPS)[number];

interface RowDef { key: string; label: string; line: string; group: HubGroup; tag?: HubTag; section?: SettingsPageSection; screen?: HubScreen; jump?: HubJump; danger?: boolean;
  /** Whether this commissioner has it, not this league (the owner's tools, the hand-off): never named when hidden. */
  viewer?: boolean;
  /** The tool opens under its row in the list (Round 2's Inline rows); otherwise the row is a Go To. */
  inline?: boolean }

/** Every row, in the drawn order. A section row's name and line can take the league's own words (hubGroups' `says`). */
const ROWS: readonly RowDef[] = [
  { group: "Every Day", key: "editRoster", label: "Edit a Roster", line: "Add or drop a player, or move one to another team in season.", section: "editRoster", inline: true },
  { group: "Every Day", key: "setLineup", label: "Set a Team's Lineup", line: "Pick a team and move its players.", jump: "lineup" },
  { group: "Every Day", key: "reviewTrades", label: "Review Trades", line: "Approve or veto trades waiting on you.", screen: "trades", tag: "Commissioner Review", inline: true },
  { group: "Every Day", key: "tradeForOthers", label: "Trade for Other Teams", line: "Propose a trade between two teams.", jump: "tradeForOthers" },
  { group: "Every Day", key: "processClaims", label: "Process Claims", line: "Run waivers now.", screen: "waivers", inline: true },
  { group: "Every Day", key: "waiverOrder", label: "Set Waiver Order", line: "Change the waiver priority.", screen: "waivers", tag: "Rolling Waivers", inline: true },
  { group: "Every Day", key: "adjustFaab", label: "Adjust FAAB", line: "Add to or take from a team's budget.", screen: "waivers", tag: "FAAB Leagues", inline: true },
  { group: "Every Day", key: "waiverDates", label: "Waiver Dates", line: "Set when a player clears waivers.", section: "waiverDates", inline: true },
  { group: "Every Day", key: "moveCounts", label: "Move Counts", line: "Change the adds or claims a team has used.", section: "moveCounts", tag: "Add Limits", inline: true },
  { group: "Every Day", key: "salary", label: "Change a Salary or Contract", line: "Press Edit on a player on the Cap Sheet.", screen: "cap", tag: "Salary Leagues" },
  { group: "Every Day", key: "reverseMove", label: "Reverse a Move", line: "Undo an add, drop or edit.", screen: "transactions", inline: true },
  { group: "Every Day", key: "teamLocks", label: "Team Locks and Permissions", line: "Lock a team, or turn off its trades, adds or drops.", section: "teamLocks", inline: true },
  { group: "Every Day", key: "cantDrop", label: "Can't-Drop List", line: "Players no one may drop.", section: "cantDrop", inline: true },
  { group: "Every Day", key: "legality", label: "Roster Legality", line: "Excuse an illegal roster.", section: "legality", inline: true },
  { group: "Every Day", key: "noteEmail", label: "Pinned Note and League Message", line: "Pin a note or message every manager.", section: "noteEmail", inline: true },
  { group: "Season", key: "results", label: "Results and Overrides", line: "Fix standings, a score, the champion or a position.", section: "results" },
  { group: "Season", key: "weekScoring", label: "Period Scoring", line: "Score a week again after stat fixes.", section: "weekScoring", inline: true },
  { group: "Season", key: "recap", label: "Weekly Recap", line: "Post the week's recap to chat.", section: "recap" },
  { group: "Season", key: "schedule", label: "Schedule", line: "Build or change the matchups.", section: "schedule" },
  { group: "Season", key: "bracket", label: "Playoff Bracket", line: "Start and move the playoffs.", section: "bracket" },
  { group: "Season", key: "seasonMode", label: "Season Status", line: "Offseason or in season.", section: "seasonMode", inline: true },
  { group: "Season", key: "rollover", label: "Season Rollover", line: "Close this season, open the next.", section: "rollover" },
  { group: "Season", key: "autoRollover", label: "Rollover Schedule", line: "Roll over on a date by itself.", section: "autoRollover", inline: true },
  { group: "Draft and Keepers", key: "drafts", label: "Drafts", line: "Schedule, start or reset a draft.", section: "drafts" },
  { group: "Draft and Keepers", key: "draftOrder", label: "Draft Order", line: "How the draft order is set.", section: "draftOrder", inline: true },
  { group: "Draft and Keepers", key: "futurePicks", label: "Future Draft Picks", line: "Add coming seasons' picks.", section: "futurePicks", tag: "Future Picks", inline: true },
  { group: "Draft and Keepers", key: "keeperLock", label: "Lock Keepers", line: "Lock keepers and release the rest.", section: "keeperLock", tag: "Keepers" },
  { group: "Draft and Keepers", key: "keeperFix", label: "Fix Keeper Records", line: "Correct a keeper's round or price.", section: "keeperFix", tag: "Keepers", inline: true },
  { group: "Draft and Keepers", key: "pickFixes", label: "Picks Need a Look", line: "Answer imported picks.", section: "pickFixes", tag: "Imported" },
  { group: "Draft and Keepers", key: "importRosters", label: "Import Rosters", line: "Load rosters from a spreadsheet.", section: "importRosters" },
  { group: "Members and Money", key: "invites", label: "Invites", line: "Invite a manager to each open team.", section: "invites", inline: true },
  { group: "Members and Money", key: "members", label: "Members and Co-Commissioners", line: "Move managers, name co-commissioners.", screen: "members" },
  { group: "Members and Money", key: "openTeams", label: "Open Teams", line: "Open a team to a new manager.", section: "openTeams", inline: true },
  { group: "Members and Money", key: "teamNames", label: "Team Names", line: "Rename an unmanaged team.", section: "teamNames", inline: true },
  { group: "Members and Money", key: "openJoin", label: "Open Join", line: "Anyone with the link can join.", section: "openJoin", inline: true },
  { group: "Members and Money", key: "visibility", label: "League Visibility", line: "Who can find the league.", section: "visibility", inline: true },
  { group: "Members and Money", key: "handOff", label: "Hand Off League", line: "Give the league to a new commissioner.", section: "handOff", viewer: true, inline: true },
  { group: "Members and Money", key: "dues", label: "Dues and Payouts", line: "Set each team's dues and how the pot pays out.", section: "dues" },
  { group: "Members and Money", key: "leaguePro", label: "Pro for the Whole League", line: "Buy Pro for every manager.", section: "leaguePro" },
  { group: "Members and Money", key: "discord", label: "Discord", line: "Connect the league's server.", section: "discord" },
  { group: "League Tools", key: "refresh", label: "Sync With Your Old Host", line: "Bring the old host's changes over.", section: "refresh", tag: "Imported" },
  { group: "League Tools", key: "history", label: "Import Past Seasons", line: "Earlier standings and drafts.", section: "history" },
  { group: "League Tools", key: "seasonFixes", label: "Fix Past Seasons", line: "Set past managers, skip a season.", section: "seasonFixes", tag: "Imported" },
  { group: "League Tools", key: "teamLog", label: "Team Log", line: "Yahoo's daily lineups.", section: "teamLog", tag: "Imported" },
  { group: "League Tools", key: "assistant", label: "Commissioner Assistant", line: "Ask about your rules.", section: "assistant" },
  { group: "League Tools", key: "exports", label: "Exports and API", line: "CSV files and an API token.", section: "exports", inline: true },
  { group: "League Tools", key: "backups", label: "Backups", line: "Restore the league to any day.", section: "backups" },
  { group: "League Tools", key: "sandbox", label: "Sandbox", line: "A private copy for testing.", section: "sandbox", tag: "Owner Only" },
  { group: "League Tools", key: "renewClone", label: "Renew and Clone", line: "Renew, or copy the rules to a new league.", section: "renewClone", tag: "Owner Only" },
  { group: "League Tools", key: "seasonYear", label: "Season Year", line: "Fix the season year.", section: "seasonYear", tag: "Owner Only", inline: true },
  { group: "Danger", key: "deleteLeague", label: "Delete This League", line: "Delete the league for everyone.", section: "deleteLeague", tag: "Owner Only", danger: true },
];

export interface HubRow { key: string; label: string; line: string; tag: HubTag | null; target: HubTarget; danger: boolean;
  /** Opens under its own row (Open and Close); false: Go To, which leaves the list for the tool. */
  inline: boolean }
export interface HubGroupRows { label: HubGroup; rows: HubRow[] }
export interface HubPage { groups: HubGroupRows[]; hidden: { label: string; group: HubGroup; tag: HubTag | null }[] }

export interface HubFacts {
  /** The sections League Settings draws for this league and this commissioner (the page's own gates: owner, keepers, imported, ...). */
  sections: ReadonlySet<string>;
  /** The league's settings and kind, for what the League tab screens run. */
  settings: unknown;
  kind: string | null | undefined;
  /** The owner, or a co-commissioner: the owner's own tools stay the owner's (COMM-1). */
  isOwner: boolean;
  /** League tab screens this league has (the page's leagueScreens.title); a screen it does not have hides its rows. */
  hasScreen: (view: HubScreen) => boolean;
  /** Whether the page can make a jump (the league page's leagueScreens.jump); none hides its rows. */
  hasJump?: (jump: HubJump) => boolean;
  /** Row keys no league on this site can have: hidden, and never named under the list. */
  notHere?: readonly string[];
  /** A section's name where the page names it for this league (Sync With Yahoo, Lock Salaries). */
  titles?: Partial<Record<string, string>>;
  /** A row's line with the league's answer in it (Invites, Open Join, League Visibility, Season Year). */
  says?: Partial<Record<string, string>>;
}

/** Whether a screen row's tool runs in this league. */
function screenRowOn(key: string, f: HubFacts): boolean {
  const waiversOn = f.sections.has("waivers");
  if (key === "reviewTrades") return f.sections.has("trades") && resolveReviewPolicy(f.settings).mode === "commissioner";
  if (key === "processClaims") return waiversOn;
  if (key === "waiverOrder") return waiversOn && resolveWaiverSettings(f.settings, f.kind).mode === "rolling";
  // The server's own refusal: a league whose bids come out of cap room has no budget to adjust.
  if (key === "adjustFaab") return waiversOn && usesFaab(resolveWaiverSettings(f.settings, f.kind)) && faabAdjustRefusal(f.settings) == null;
  if (key === "salary") return hostedCapConfig(f.settings) != null;
  return true;
}

/** Whether a jump row's tool runs in this league: a best ball league sets no lineups (TEAM-11), and only a league that
 *  trades has the Trade Market's For Other Teams. */
function jumpRowOn(jump: HubJump, f: HubFacts): boolean {
  if (!f.hasJump?.(jump)) return false;
  if (jump === "lineup") return !bestBallLeagueOn(f.settings);
  return f.sections.has("trades") && f.hasScreen("trades");
}

/** The page's groups with the rows this league has, and the rows it does not. */
export function hubPage(f: HubFacts): HubPage {
  const groups: HubGroupRows[] = HUB_GROUPS.map((label) => ({ label, rows: [] }));
  const hidden: HubPage["hidden"] = [];
  for (const r of ROWS) {
    const ownerOnly = r.tag === "Owner Only";
    const target: HubTarget | null = r.section
      ? (() => { const step = stepOfSection(r.section); return step ? { kind: "section" as const, step, section: r.section } : null; })()
      : r.jump ? { kind: "jump", jump: r.jump } : { kind: "screen", view: r.screen! };
    const on = target != null && (ownerOnly ? f.isOwner : true) && (target.kind === "section" ? f.sections.has(target.section) : target.kind === "jump" ? jumpRowOn(target.jump, f) : f.hasScreen(target.view) && screenRowOn(r.key, f));
    const label = f.titles?.[r.key] ?? r.label;
    if (!on || !target) {
      // The owner's tools are not named to a co-commissioner, as the page never shows them one; nor is a jump this page
      // cannot make, which says nothing about the league.
      if (!ownerOnly && !r.viewer && !f.notHere?.includes(r.key) && !(r.jump && !f.hasJump?.(r.jump))) hidden.push({ label, group: r.group, tag: r.tag ?? null });
      continue;
    }
    groups.find((g) => g.label === r.group)!.rows.push({ key: r.key, label, line: f.says?.[r.key] ?? r.line, tag: r.tag ?? null, target, danger: !!r.danger, inline: !!r.inline });
  }
  return { groups: groups.filter((g) => g.rows.length > 0), hidden };
}

/** The one line under the list naming the rows this league does not have, and why, as drawn. Null when none is hidden. */
export function hubHiddenLine(hidden: HubPage["hidden"]): string | null {
  if (!hidden.length) return null;
  const lacks = [...new Set(hidden.flatMap((h) => (h.tag && TAG_LACK[h.tag] ? [TAG_LACK[h.tag]!] : [])))];
  const where = [...new Set(hidden.map((h) => h.group))];
  return `Not in this league: ${andList(hidden.map((h) => h.label))}${lacks.length ? ` (${lacks.join(", ")})` : ""}. Leagues that use ${hidden.length === 1 ? "it see it" : "them see them"} under ${andList(where)}.`;
}

/** The words a row's line carries the league's answer in. */
export const hubLineWords = {
  openJoin: (on: boolean) => `Anyone with the link can join. ${on ? "On" : "Off"}.`,
  visibility: (word: string) => `${word}.`,
  seasonYear: (year: number) => `Fix the season year. ${year}.`,
};
