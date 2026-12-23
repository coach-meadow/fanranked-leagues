/**
 * The league chat line a commissioner's settings save posts. It
 * named the stored section keys ("autoStart, pool"), and it posted for saves that change no rule: every Got It on the
 * import review card read "The commissioner updated league settings: setup." Here the sections carry the names the
 * Settings pages use, and a save of bookkeeping alone posts nothing.
 *
 * The line still starts "The commissioner updated league settings: " and lists its sections with ", ": the Rules feed
 * (chatChannels.ts feedLineFor), the activity list (activityView.ts) and Discord (discord.ts classifyLine) read it so.
 */

/** Sections a save writes that are not league rules: the import review's ticks, the setup template, the member switches. */
const BOOKKEEPING_SECTIONS: ReadonlySet<string> = new Set(["setup", "template", "membership"]);

/** A settings section's name as the Settings pages say it. A section not listed reads as its key in Title Case. */
const SECTION_NAMES: Readonly<Record<string, string>> = {
  scoring: "Scoring", roster: "Rosters", rules: "Rules", waivers: "Waivers", faab: "FAAB", trades: "Trades", keepers: "Keepers",
  playoffs: "Playoffs", divisions: "Divisions", tiebreakers: "Tie-Breakers", calendar: "League Calendar", schedule: "Schedule",
  draft: "Draft", dues: "Dues", cap: "Salary Cap", pool: "Player Pool", autoStart: "Auto-Start", rollover: "Rollover",
  season: "Season Mode", guillotine: "Guillotine", prizes: "Prizes", legality: "Roster Checks",
};

/** "fantraxDraft" to "Fantrax Draft": a section with no name of its own. */
const titleOfKey = (key: string): string => key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** The name a saved section goes by in the chat line. */
export const settingsSectionName = (key: string): string => SECTION_NAMES[key] ?? titleOfKey(key);

/** The sections of a save the league hears about: every one that holds rules, in the order saved. */
export const announcedSections = (sections: readonly string[]): string[] => sections.filter((k) => !BOOKKEEPING_SECTIONS.has(k));

/** The chat line for a settings save, or null when it saved bookkeeping only (the league hears nothing). */
export function settingsUpdatedLine(sections: readonly string[]): string | null {
  const names = Array.from(new Set(announcedSections(sections).map(settingsSectionName)));
  return names.length ? `The commissioner updated league settings: ${names.join(", ")}.` : null;
}
