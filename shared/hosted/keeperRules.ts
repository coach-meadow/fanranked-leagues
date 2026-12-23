/**
 * Keeper rules. Shared by the declare engine and the tab so both
 * count the same way.
 *  - count: the most each team keeps.
 *  - minorsFree: players in a Minors slot keep without using a spot.
 *  - prospectSpots: that many of the `count` spots are reserved for prospect or rookie-eligible players, so a
 *    team keeps at most count - prospectSpots veterans.
 */
import { isMinorsSlot } from "./rosterSlots";
import { isSeasonKind } from "./funRules";
import { fieldAt, spreadOf } from "./jsonRead";
import { contractModeOn, keeperDraftChangeProblem, keeperDraftScheduleProblem } from "./keeperSalaryCap";
import type { DraftKind } from "./setup";

export interface KeeperRules { count: number; minorsFree: boolean; prospectSpots: number }

export function keeperRules(settings: unknown): KeeperRules {
  const k = spreadOf(fieldAt(settings, "keepers"));
  const count = Math.max(0, Number(k.count ?? 0) || 0);
  const spots = Math.max(0, Math.min(count, Number(k.prospectSpots ?? 0) || 0));
  return { count, minorsFree: k.minorsFree === true, prospectSpots: spots };
}

/** True when a league keeps players: a keeper league, or any league with a keeper count. */
export function usesKeepers(league: { leagueType?: string | null; settings?: unknown }): boolean {
  return league.leagueType === "keeper" || keeperRules(league.settings).count > 0;
}

interface KeptLike { minors?: boolean; slot?: string | null; prospect?: boolean }

const freeUnder = (p: KeptLike, rules: KeeperRules) => rules.minorsFree && (p.minors ?? isMinorsSlot(p.slot));

/**
 * The Keepers pages' words for a player in a Minors spot: "Minors, keeps free" where the league keeps Minors players free, "Minors" where it does not, null off a Minors
 * spot. Free is the spot, never the prospect flag: a prospect on the bench counts toward the limit.
 */
export const minorsSpotWords = (inMinorsSpot: boolean, minorsFree: boolean): string | null => (!inMinorsSpot ? null : minorsFree ? "Minors, keeps free" : "Minors");

/** The over-the-limit line's second sentence where the league keeps Minors players free: what makes a player free. */
export const MINORS_FREE_OVER_NOTE = "Only players in a Minors spot keep free.";

/** How many keepers count against the limit. */
export function keeperCountOf(kept: KeptLike[], rules: KeeperRules): number {
  return kept.filter((p) => !freeUnder(p, rules)).length;
}

/** Counted keepers split into veterans and prospects (prospect = prospect or rookie eligible). */
export function keeperSplit(kept: KeptLike[], rules: KeeperRules): { total: number; veterans: number; prospects: number } {
  const counted = kept.filter((p) => !freeUnder(p, rules));
  const prospects = counted.filter((p) => !!p.prospect).length;
  return { total: counted.length, veterans: counted.length - prospects, prospects };
}

/** The most veterans a team may keep. */
export const veteranLimit = (rules: KeeperRules) => Math.max(0, rules.count - rules.prospectSpots);

/** Why a set of keepers breaks the rules, or null. */
export function keeperProblem(kept: KeptLike[], rules: KeeperRules): string | null {
  if (rules.count <= 0) return null;
  const s = keeperSplit(kept, rules);
  if (s.total > rules.count) return `The league allows ${rules.count} keepers${rules.minorsFree ? " (players in a Minors spot are free)" : ""}; you picked ${s.total}.`;
  if (rules.prospectSpots > 0 && s.veterans > veteranLimit(rules)) {
    return `${rules.prospectSpots} of the ${rules.count} keeper spots are for prospect or rookie-eligible players, so you can keep at most ${veteranLimit(rules)} veterans; you picked ${s.veterans}.`;
  }
  return null;
}

/**
 * What happens to a season-long league's rosters when it rolls into a new season. One answer for
 * the rollover, its preview and the keeper cut:
 *  - keeper_cut:  the league keeps a set number; the rest leave at the keeper cut, after next season's
 *                 declarations (never at rollover).
 *  - release_all: a redraft league with no keepers starts every season with empty rosters ("New rosters every
 *                 year"), so every rostered player goes back to the pool at rollover, before the new draft.
 *  - keep_all:    dynasty, a keeper league with no count set yet, and any other or unknown league type keep
 *                 every roster as they always have. So do the fun kinds (their next season is a fresh clone).
 * A keeper count on a redraft league wins over the type: the commissioner set it on purpose, and releasing
 * everyone would undo it. In contract mode the contracts decide who stays: every roster carries over and
 * the rollover releases only the players whose deals ran out (server/hosted/rollover.ts).
 */
export type RolloverRosterRule = "keeper_cut" | "release_all" | "keep_all";

export function rolloverRosterRule(league: { kind?: string | null; leagueType?: string | null; settings?: unknown }): RolloverRosterRule {
  if (contractModeOn(league.settings)) return "keep_all";
  if (keeperRules(league.settings).count > 0) return "keeper_cut";
  return league.leagueType === "redraft" && isSeasonKind(league.kind) ? "release_all" : "keep_all";
}

/** Whether a full-season league's keeper cost has a draft to charge: it keeps players into next season (not a redraft league with no keepers). */
function keepsPlayers(league: { kind?: string | null; leagueType?: string | null }, settings: unknown): boolean {
  return isSeasonKind(league.kind) && rolloverRosterRule({ ...league, settings }) !== "release_all";
}

/**Why a League Settings save is refused, with the wizard's sentence, when it changes the
 * keeper cost or the team cap into a pair the league's startup draft cannot charge; null when it saves. `draft` is what
 * the save is checked against (keeperPreview.keeperSaveDraft): a startup draft that has not finished, else the format
 * the settings name when the league has no startup draft, else null once its newest startup draft has finished (the
 * next draft's format is not decided, so nothing is refused and Schedule Draft is the gate). A league already saved in
 * a refused pair still saves every other change (keeperDraftChangeProblem), and a redraft league that keeps nobody is
 * not checked. The settings write and the League Settings page (its Keeper Preview and Save bar) read it.
 */
export function keeperDraftSaveProblem(league: { kind?: string | null; leagueType?: string | null; settings?: unknown }, next: unknown, draft: DraftKind | null): string | null {
  if (!keepsPlayers(league, next)) return null;
  return keeperDraftChangeProblem({ settings: league.settings, draft }, { settings: next, draft });
}

/**Why a new startup draft cannot be scheduled in `format`, in Schedule Draft's
 * words: the league's keeper cost could not be charged in it. Whatever format the last draft had: this is the gate for
 * a league whose last draft finished (the settings save does not refuse then), so a league saved in a refused pair
 * before the check is refused too when it next schedules that pair.
 */
export function keeperScheduleProblem(league: { kind?: string | null; leagueType?: string | null; settings?: unknown }, format: DraftKind): string | null {
  if (!keepsPlayers(league, league.settings)) return null;
  return keeperDraftScheduleProblem(league.settings, format);
}
