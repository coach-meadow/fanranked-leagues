/**
 * The scheduled rollover (P1 cap parity, Sep 2026): with settings.rollover.auto the nightly job rolls the league
 * over on the calendar's rollover date (off by default; the commissioner still can by hand). The contract parts that
 * lived here (expiring notices, rookie conversion, re-signing) went with contracts (keeper engine, Oct 8 2026).
 */
import type { LeagueCalendar } from "./calendar";

export interface ContractAutomation { autoRollover: boolean }

export function resolveContractAutomation(settings: any): ContractAutomation {
  return { autoRollover: settings?.rollover?.auto === true };
}

/** Auto rollover is due: on, the rollover date has come, the league is in season or the offseason, and this season has not rolled. */
export function autoRolloverDue(settings: any, state: string, seasonYear: number, cal: Required<LeagueCalendar>, today: string): boolean {
  if (settings?.rollover?.auto !== true) return false;
  if (state !== "in_season" && state !== "offseason") return false;
  if (Number(settings?.history?.lastRollover?.season) === Number(seasonYear)) return false;
  // The commissioner undid this season's rollover (KE7): the job leaves it to them, or it would roll over again that night.
  if (Number(settings?.history?.rolloverUndone?.season) === Number(seasonYear)) return false;
  return today >= cal.rollover;
}
