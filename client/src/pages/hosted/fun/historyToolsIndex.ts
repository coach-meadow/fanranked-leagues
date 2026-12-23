/**
 * Settings, History Tools: which of its three sections a league shows, and their entries in the settings
 * index the search reads. One home for both, so DynastySettings' page and its search cannot drift apart, and a test
 * can search the real entries without rendering the page.
 */
import { teamLogAvailable } from "@shared/hosted/teamLog";
import { IMPORT_DOORS } from "@/lib/siteImportParts";
import { SELLS_PRO_SEATS } from "@/lib/siteProSeats";
import { settingsIndexEntry } from "@shared/hosted/settingsCatalog";
import type { SettingsSectionDef } from "./SettingsGroups";

const IMPORTS = IMPORT_DOORS.length > 0;
/** The Commissioner Tools rows no league on this site can have, so its "Not in this league" line leaves them out. */
export const TOOLS_NOT_HERE: readonly string[] = [...(IMPORTS ? [] : ["history", "seasonFixes", "teamLog", "pickFixes", "refresh"]), ...(SELLS_PRO_SEATS ? [] : ["leaguePro"])];

export interface HistoryToolsShown {
  importPast: boolean;
  teamLog: boolean;
  pickFixes: boolean;
  seasonFixes: boolean;
}

/** All four work on imported seasons, so a site with no imports shows none. The Team Log needs a finished Yahoo import (the server's own rule). Picks Need a Look is left out of a sample
 *  league, whose commissioner GET /trade-history/picks refuses, so the section would only show a load error. Fix Past
 *  Seasons is every real league's; a sample league's history is not the viewer's to correct.
 */
export function historyToolsShown(settings: unknown, visibility: string | null | undefined): HistoryToolsShown {
  const real = IMPORTS && visibility !== "sample";
  return { importPast: IMPORTS, teamLog: IMPORTS && teamLogAvailable(settings), pickFixes: real, seasonFixes: real };
}

/** History Tools in the settings index, in page order. */
export function historyToolsSections(shown: HistoryToolsShown): SettingsSectionDef[] {
  // Each entry's name, help and search words come from the settings index (shared/hosted/settingsCatalog.ts).
  const sections: SettingsSectionDef[] = [];
  if (shown.importPast) sections.push(settingsIndexEntry("history"));
  if (shown.seasonFixes) sections.push(settingsIndexEntry("seasonFixes"));
  if (shown.teamLog) sections.push(settingsIndexEntry("teamLog"));
  if (shown.pickFixes) sections.push(settingsIndexEntry("pickFixes"));
  return sections;
}
