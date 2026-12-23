/**
 * Which Front Office a league has: one tab for every league that carries players from year to year,
 * read three ways. A contract league keeps the books it has (frontOffice.ts). A league that keeps a set number of
 * players (a keeper count, whatever its type) gets the keeper Front Office: declarations, what keeping costs, and the
 * draft of everyone thrown back. A league that keeps every player gets the dynasty Front Office: every roster as
 * assets, seven seasons out. Redraft, Guillotine and Best Ball leagues have none, as they had no Dynasty or Keeper tab.
 * Pure; the tab strip, the page and the server's reads all ask here.
 */
import { contractModeOn } from "./keeperSalaryCap";
import { leagueTypeChoiceOf } from "./leagueType";
import { rolloverRosterRule } from "./keeperRules";

export type FrontOfficeKind = "contract" | "keeper" | "dynasty";

interface KindLeague { leagueType?: string | null; settings?: any }

export function frontOfficeKindOf(league: KindLeague): FrontOfficeKind | null {
  if (contractModeOn(league.settings)) return "contract";
  const type = leagueTypeChoiceOf(league);
  if (type !== "dynasty" && type !== "keeper") return null;
  return rolloverRosterRule(league) === "keeper_cut" ? "keeper" : "dynasty";
}

