/**
 * The seam for bringing a league over from another league host (Yahoo, Fantrax). The league code asks here instead of
 * importing it, so a site without it runs the same: no step to finish the move, no notice about it, and no reads of the
 * old host. FanRanked plugs it in at boot (server/routes/index.ts, outsideHostsPlugIn.ts).
 */
import type { SetupItem } from "./leagueSetup";

/** What the Team Log reads from Yahoo for an imported league's past seasons: every team's roster on a day, the weeks, a team's week. */
export interface HostTeamReads {
  getLeagueRostersAt(userId: string, leagueKey: string, date: string): Promise<{ teamKey: string; players: { playerId: string; name: string; positionType: string | null; selectedPosition: string | null }[] }[]>;
  getGameWeeks(userId: string, gameKey: string): Promise<{ week: number; start: string; end: string }[]>;
  getTeamWeekStats(userId: string, teamKey: string, week: number): Promise<Record<string, string>>;
}

export interface OutsideHosts {
  /** The step that finishes bringing this league over, for the setup checklist, or null. Any full-season league's settings come here. */
  setupStep(settings: unknown): SetupItem | null;
  /** The words of one of its notices (`blocks`: the email's paragraphs, each a list of plain-text lines), or null for any other notice. */
  noticeCopy(type: string, payload: unknown): { subject: string; blocks: string[][]; pushTitle: string; pushBody: string } | null;
  teamReads(): Promise<HostTeamReads>;
}

let plugged: OutsideHosts | null = null;

/** Plugs the imports in, or takes them out with null. */
export function setOutsideHosts(hosts: OutsideHosts | null): void { plugged = hosts; }

/** The plugged-in imports, or null on a site without them. */
export const outsideHostsIfAny = (): OutsideHosts | null => plugged;
