/**
 * Season rollover's words (dynasty build plan 4.4), ready to print: the commissioner's Roll Over panel and its confirm
 * sheet on the website (RolloverPanel.tsx) and the app's GET and POST /leagues/:id/commish/rollover read the same lines.
 * Plain data in, plain strings out; the numbers are server/hosted/rollover.ts rolloverPreview's and rolloverSeason's.
 */
import { TREASURY_PARTNER_NAME } from "./duesCollection";

/** What the panel reads from the preview. */
export interface RolloverLinesInput {
  season: number;
  nextSeason: number;
  archiveOn: boolean;
  autoRollover: boolean;
  released: number;
  kept: number;
  keeperLeague: boolean;
  keeperRaisePct: number;
  rosterRule: string;
  pickSeasons: readonly number[];
  pickRounds: number;
  calendarNext: unknown;
  /** True when the new season's four season dates come from the league's season plan; unset reads as moved a year. */
  calendarPlanned?: boolean;
  awards: { championName?: string | null; playoffChampion?: unknown; runnerUpName?: string | null; mostPointsName?: string | null } | null | undefined;
}

/** The seasons whose picks go on the board: "2027" or "2027 to 2031". */
export function rolloverPickSpan(pickSeasons: readonly number[]): string {
  return pickSeasons.length > 1 ? `${pickSeasons[0]} to ${pickSeasons[pickSeasons.length - 1]}` : String(pickSeasons[0]);
}

/** The panel's paragraph: who won, what the rollover does, and whether it can run or runs on its own. */
export function rolloverSummary(p: RolloverLinesInput): string {
  const champ = p.awards?.championName ? `${p.awards.championName} ${p.awards.playoffChampion ? "won the playoffs" : "sits first"}. ` : "";
  const off = !p.archiveOn ? " Rolling over is not switched on for this league yet; nothing changes until it is." : "";
  const auto = p.autoRollover ? " Roll Over Automatically is on: the league rolls over on its Rollover to Next Season date unless you do it first." : "";
  return `${champ}Rolling over archives the standings, releases ${p.released} player${p.released === 1 ? "" : "s"}, puts ${rolloverPickSpan(p.pickSeasons)} picks on the board, ${p.calendarPlanned ? `sets the ${p.nextSeason} season dates from the Season Calendar` : "moves every calendar date a year"}, and opens ${p.nextSeason}.${off}${auto}`;
}

/** The line under the final standings: "Champion Big Sticks, runner-up Barrel Kings, most points Long Haul." */
export function rolloverAwardsLine(awards: RolloverLinesInput["awards"]): string {
  return `Champion ${awards?.championName ?? "none"}${awards?.runnerUpName ? `, runner-up ${awards.runnerUpName}` : ""}${awards?.mostPointsName ? `, most points ${awards.mostPointsName}` : ""}.`;
}

/** Who leaves the rosters at this rollover: nobody in a keeper league or a dynasty league, everyone in a redraft league. */
export function rolloverLeavingLine(p: Pick<RolloverLinesInput, "keeperLeague" | "rosterRule" | "released" | "nextSeason" | "kept" | "keeperRaisePct"> & { contracts?: { line: string } | null }): string {
  // A contract league: the contracts that run out leave; every other roster spot carries over.
  if (p.contracts) return p.contracts.line;
  if (p.keeperLeague) return `Nobody. Keepers are declared for next season after the rollover; the rest become free agents when keepers lock: the night after the keeper deadline, or when the startup draft starts if that comes first (Settings > Offseason > Keepers). ${p.kept} flagged now${p.keeperRaisePct ? `; the ${p.keeperRaisePct}% raise comes at the keeper cut` : ""}.`;
  if (p.rosterRule === "release_all") return `Everyone: ${p.released} rostered player${p.released === 1 ? " becomes a free agent" : "s become free agents"}. A redraft league starts each season with empty rosters, so the ${p.nextSeason} draft uses the full player pool.`;
  return "Nobody. Every roster carries over.";
}

/** The picks and calendar line: "Picks: 2027, 2028 at 4 rounds. Calendar dates move one year." */
export function rolloverPicksLine(p: Pick<RolloverLinesInput, "pickSeasons" | "pickRounds" | "calendarNext" | "calendarPlanned">): string {
  return `Picks: ${p.pickSeasons.join(", ")} at ${p.pickRounds} rounds. ${p.calendarPlanned ? "The Season Calendar sets the new season's start, trade deadline, playoffs and end; every other date moves one year." : p.calendarNext ? "Calendar dates move one year." : "Calendar resets to the defaults for the new year."}`;
}

/** The dues field for next season, and its hint: who collects (the league, or the treasury partner). */
export function rolloverDuesField(nextSeason: number, partner: boolean): { label: string; hint: string } {
  return { label: `Dues per Team for ${nextSeason}`, hint: `0 = no dues. ${partner ? `Collected on ${TREASURY_PARTNER_NAME}.` : "You collect and mark teams paid on the Dues box."}` };
}

/** The warning on a rollover before the season is over, under the reason the preview gives. */
export function rolloverEarlyLine(reason: string): string {
  return `${reason} Undo Rollover can put it back for ${ROLLOVER_UNDO_HOURS} hours; after that, restore the Before Rollover backup.`;
}

/** What the commissioner types to roll over before the season is over. */
export function rolloverConfirmPrompt(leagueName: string): string {
  return `Type "${leagueName}" to roll over anyway`;
}

/** The confirm button: "Roll over to 2027", or "Roll over to 2027 anyway" before the season is over. */
export function rolloverButton(nextSeason: number, early: boolean): string {
  return early ? `Roll over to ${nextSeason} anyway` : `Roll over to ${nextSeason}`;
}

/** After the rollover: the title and the line under it, with how many steps did not finish. */
export function rolloverDoneLines(r: { nextSeason: number; released: number; picksCreated: number; duesOpened: number; warnings: readonly string[] }): { title: string; line: string } {
  const n = r.warnings.length;
  return {
    title: `Welcome to ${r.nextSeason}`,
    line: `${r.released} released, ${r.picksCreated} picks added${r.duesOpened ? `, dues open for ${r.duesOpened} teams` : ""}.${n ? ` ${n} step${n === 1 ? "" : "s"} did not finish.` : ""}`,
  };
}

/** The confirm sheet's title and headings. */
export const ROLLOVER_SHEET_COPY = {
  title: (nextSeason: number) => `Roll Over to ${nextSeason}`,
  standings: "Final Standings",
  leaving: "Leaving Rosters",
} as const;

/** A retry of a rollover that already ran, when the counts are no longer known. */
export function rolloverAlreadyLine(nextSeason: number): string {
  return `The league already rolled over to ${nextSeason}.`;
}

/** The sheet a rollover with warnings leaves open. */
export const ROLLOVER_WARNINGS_COPY = {
  title: (nextSeason: number) => `Rolled Over to ${nextSeason} with Warnings`,
  intro: "The season advanced, but these steps did not finish. Fix the cause, then run each one by hand.",
} as const;

/** The refusal when a rollover before the season is over comes without the league name typed. */
export const ROLLOVER_CONFIRM_NEEDED = "The season is not over yet. Type the league name to roll over anyway.";

// ── Undo Rollover ─────────────────────────────

/** The hours an Undo Rollover stays open after the rollover. */
export const ROLLOVER_UNDO_HOURS = 48;
export const ROLLOVER_UNDO_MS = ROLLOVER_UNDO_HOURS * 60 * 60 * 1000;
/** The confirm before the undo. */
export const ROLLOVER_UNDO_CONFIRM = "Rosters, keepers, salaries, contracts, picks and the season go back to how they were before the rollover. Sure?";
/** What the commissioner reads after the undo. */
export const rolloverUndoneNote = (season: number, o: { auto?: boolean } = {}): string => `The rollover is undone. The league is back in ${season} with rosters, keepers, salaries and picks as they were before it.${o.auto ? ` Roll Over Automatically will not roll the league over again for ${season}. Roll it over from Settings when you are ready.` : ""}`;
/** The league chat line after the undo. */
export const rolloverUndoneChat = (season: number): string => `The commissioner undid the rollover. The league is back in ${season}, with rosters, keepers, salaries and picks as they were before it.`;
