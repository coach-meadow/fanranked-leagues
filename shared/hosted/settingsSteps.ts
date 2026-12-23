/**
 * League Settings step by step. The page's steps are the wizard's, in the wizard's order and under the
 * wizard's names (setupIndex.ts), then the commissioner pages the wizard has no step for. This module is the one place
 * that says which step each League Settings section sits on and in what order a step shows its sections.
 *
 * What a section is (its name, its help entries, its search words) stays in settingsCatalog.ts, and so does its
 * `group`: the phone app's settings catalog is grouped by it (shared/hosted/settingsFields.ts), so the groups never
 * move. Only the website's page reads the steps. Pure.
 */
import { SETTINGS_GROUPS, SETTINGS_SECTIONS, type SettingsSectionKey } from "./settingsCatalog";
import { SETUP_STEPS, setupStepLabel, type SetupStepKey } from "./setupIndex";
import { namedContract } from "./leagueType";
import { SETTINGS_HUB, type SettingsHubKey } from "./pageLinks";

/** The wizard's steps, without Review: the rules of the league. */
export type SettingsRuleStep = Exclude<SetupStepKey, "review">;
export const SETTINGS_RULE_STEPS: readonly SettingsRuleStep[] = SETUP_STEPS.filter((k): k is SettingsRuleStep => k !== "review");
/** The commissioner pages the wizard has no step for; each keeps its League Settings group's name. */
export const SETTINGS_TOOL_STEPS = ["offseason", "members", "messages", "history", "tools", "danger"] as const;
export type SettingsToolStep = (typeof SETTINGS_TOOL_STEPS)[number];
export type SettingsStepKey = SettingsRuleStep | SettingsToolStep;
/** Every step, in page order. A league shows the ones that hold a section for it. */
export const SETTINGS_STEPS: readonly SettingsStepKey[] = [...SETTINGS_RULE_STEPS, ...SETTINGS_TOOL_STEPS];

/** The page a link's `group` opens: Commissioner Tools, or a step (stepOfGroup). */
export const settingsPageOfGroup = (group: string | null | undefined): SettingsHubKey | SettingsStepKey | null => (group === SETTINGS_HUB.key ? SETTINGS_HUB.key : stepOfGroup(group));
/** Whether a search names the Commissioner Tools page: the start of one of its phrases ("commis"), or a query holding one. */
export function hubMatchesQuery(query: string): boolean {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (q.length < 3) return false;
  return SETTINGS_HUB.terms.some((t) => t.startsWith(q) || q.includes(t));
}

const isToolStep = (k: SettingsStepKey): k is SettingsToolStep => (SETTINGS_TOOL_STEPS as readonly string[]).includes(k);

/**
 * The rows of the page that are not League Settings sections of their own. Basics opens on what the wizard asks
 * first: the league's name (the `lifecycle` section, which the page draws as the name alone), its type and its teams
 * (facts here: the type is set at creation, the teams on the League tab) and its season year. Delete, the rest of
 * `lifecycle`, stays on Danger.
 */
export const SETTINGS_EXTRA_SECTIONS = {
  leagueType: { label: "League Type", terms: "league type dynasty keeper redraft contract guillotine best ball" },
  teams: { label: "Teams", terms: "teams team count how many teams add a team remove a team" },
  seasonYear: { label: "Season Year", acts: true, terms: "season year which season wrong year" },
  deleteLeague: { label: "Delete This League", acts: true, terms: "delete remove close league" },
} as const;
export type SettingsExtraSection = keyof typeof SETTINGS_EXTRA_SECTIONS;
export type SettingsPageSection = SettingsSectionKey | SettingsExtraSection;

/** Each step's sections, in the order the step shows them: its settings first, then its tools. Every League Settings section is on exactly one step. */
export const STEP_SECTIONS: Readonly<Record<SettingsStepKey, readonly SettingsPageSection[]>> = {
  basics: ["lifecycle", "leagueType", "teams", "seasonYear", "visibility", "openJoin"],
  scoring: ["format", "guillotine", "gameFloor", "milb", "customCats", "excluded"],
  season: ["seasonCalendar", "playoffs", "divisions", "median", "zeroZero", "tiebreakers", "matchupTiebreakers", "playoffTiebreakers", "calendar", "schedule", "weekScoring", "bracket", "recap", "results"],
  rosters: ["slots", "pool", "eligibility", "il", "minors", "rookies", "offseason", "customSlots", "columns", "cantDrop", "legality", "editRoster"],
  lineups: ["lineups"],
  freeagents: ["waivers", "limits", "waiverDates", "moveCounts"],
  trades: ["trades", "pickTrading", "tradeDesk"],
  draft: ["drafts", "futurePicks", "draftOrder"],
  keepers: ["keepers", "keeperLock", "keeperFix"],
  money: ["dues", "leaguePro"],
  offseason: ["autoRollover", "seasonMode", "rollover", "renewClone", "refresh"],
  members: ["invites", "teamLocks", "openTeams", "teamNames", "handOff"],
  messages: ["noteEmail", "discord"],
  history: ["history", "seasonFixes", "teamLog", "pickFixes"],
  tools: ["importRosters", "assistant", "exports", "sandbox", "backups"],
  danger: ["deleteLeague"],
};

/** The step a section sits on. */
export const SECTION_STEP: ReadonlyMap<SettingsPageSection, SettingsStepKey> = (() => {
  const m = new Map<SettingsPageSection, SettingsStepKey>();
  for (const step of SETTINGS_STEPS) for (const key of STEP_SECTIONS[step]) m.set(key, step);
  return m;
})();
export const stepOfSection = (key: string): SettingsStepKey | null => SECTION_STEP.get(key as SettingsPageSection) ?? null;

/** A section's name on the page: the catalog's, or one of the two extra pieces'. */
export const pageSectionLabel = (key: SettingsPageSection): string => (key in SETTINGS_EXTRA_SECTIONS ? SETTINGS_EXTRA_SECTIONS[key as SettingsExtraSection].label : SETTINGS_SECTIONS[key as SettingsSectionKey].label);

/**
 * A step's name as the page shows it: the wizard's for the rule steps (Keepers is Contracts in a league that runs on
 * contracts, as in the wizard), the League Settings group's for the commissioner pages.
 */
export function settingsStepLabel(step: SettingsStepKey, league?: { leagueType?: string | null; settings?: unknown } | null): string {
  if (isToolStep(step)) return SETTINGS_GROUPS[step].label;
  return setupStepLabel(step, league && namedContract(league) ? "contract" : null);
}

/** The line under each step's name. */
export const SETTINGS_STEP_SUB: Readonly<Record<SettingsStepKey, string>> = {
  basics: "The league's name, type and season, and who can find and join it. The league type was set when the league was created.",
  scoring: "How the standings are decided: the format, the categories or points, and which stats count.",
  season: "The season's calendar, the playoffs, divisions and tie-breakers, then the schedule and scoring tools.",
  rosters: "How many of each spot a team carries, the player pool, who is eligible where, and the rules for the reserve spots.",
  lineups: "How often managers set a lineup, when it locks and the caps that stop a spot from scoring.",
  freeagents: "How claims and pickups run, and how many adds a team can make.",
  trades: "How trades are reviewed, how many a team can make and what teams may trade.",
  draft: "Every draft's schedule and tools, the projected order and the picks of coming seasons.",
  keepers: "Who stays on a team from one season to the next, and what it costs.",
  money: SETTINGS_GROUPS.money.sub,
  offseason: "Season status, the rollover to next season, and renewing or cloning the league.",
  members: "Invites, team locks, open teams and their names.",
  messages: SETTINGS_GROUPS.messages.sub,
  history: SETTINGS_GROUPS.history.sub,
  tools: SETTINGS_GROUPS.tools.sub,
  danger: "Deleting the league.",
};

/**
 * The step a link's `group` names. Links written before the steps name a League Settings group: every group but
 * Transactions shares its key with a step, and Transactions opens on Free Agents, its first half (its Trades half is
 * reached by a `section`, which always wins over the group).
 */
export function stepOfGroup(group: string | null | undefined): SettingsStepKey | null {
  if (!group) return null;
  if (group === "transactions") return "freeagents";
  return (SETTINGS_STEPS as readonly string[]).includes(group) ? (group as SettingsStepKey) : null;
}

/**
 * A tool row's answer, where the league has a real one to give: the other tool rows stay blank rather
 * than say something made up. Invites says how many teams still need a manager.
 */
export function invitesRowWords(teams: readonly { userId?: string | null }[]): string {
  if (!teams.length) return "";
  const n = teams.filter((t) => !t.userId).length;
  return n === 0 ? "Every team has a manager" : `${n} ${n === 1 ? "team has" : "teams have"} no manager`;
}

/**
 * Open Teams says how many teams the commissioner opened to take over, and whether the league is listed for managers.
 * "To take over" keeps it apart from the Invites row beside it, which counts the teams with no manager.
 */
export function openTeamsRowWords(orphans: Readonly<Record<string, unknown>> | null | undefined, listed: boolean): string {
  const n = Object.keys(orphans ?? {}).length;
  if (n === 0) return "None open to take over";
  return `${n} open to take over${listed ? ", listed for managers" : ""}`;
}
