/**
 * Rookie and MiLB Draft Order: what a league's yearly drafts are
 * ordered by. "reverse_standings", the standard: the worst team picks first. "brackets": the teams that missed the
 * playoffs pick first in their own bracket's places (a winners-advance toilet bowl, bracket.ts toiletBowlFormatOf, its
 * winner first), then the playoff teams in reverse playoff finish, the champion last. Pure; the server reads the
 * results (draftOrder.ts basisDraftOrder) and the draft setup, the order tool and the projected order call it.
 * settings.draft.orderBasis; unset reads as reverse standings, so every league saved before it orders as it did.
 */
import { toiletBowlFormatOf } from "./bracket";
import { fieldAt } from "./jsonRead";

export const DRAFT_ORDER_BASES = ["reverse_standings", "brackets"] as const;
export type DraftOrderBasis = (typeof DRAFT_ORDER_BASES)[number];
export const DRAFT_ORDER_BASIS_LABELS: Record<DraftOrderBasis, string> = {
  reverse_standings: "Reverse standings",
  brackets: "Non-playoff bracket, then playoff finish",
};

export const draftOrderBasisOf = (settings: unknown): DraftOrderBasis => (fieldAt(settings, "draft", "orderBasis") === "brackets" ? "brackets" : "reverse_standings");

/** Whether a draft room offers the order from the brackets as a tool: the league orders its yearly drafts by them, or its toilet bowl is winner-moves-on. */
export const bracketOrderOffered = (settings: unknown): boolean =>
  draftOrderBasisOf(settings) === "brackets"
  || (!!fieldAt(settings, "playoffs", "toiletBowl") && toiletBowlFormatOf(fieldAt(settings, "playoffs") as { toiletBowlFormat?: unknown }) === "winners");

/** A season's bracket results as the order reads them: each a map of franchise id to place, 1 the best. */
export interface BracketResults {
  /** Every playoff team's finish, 1 the champion (settings.playoffs.finish; archived as awards.playoffFinish). */
  playoffFinish: Record<string, number> | null;
  /** Every team that missed the playoffs, by its place in the winners-advance toilet bowl, 1 its winner
   *  (settings.playoffs.toiletPlaces; archived as awards.toiletPlaces). */
  nonPlayoffPlaces: Record<string, number> | null;
}

const placesOf = (v: unknown): Record<string, number> | null => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out: Record<string, number> = {};
  for (const [id, place] of Object.entries(v as Record<string, unknown>)) if (Number.isFinite(Number(place))) out[id] = Number(place);
  return out;
};

/** The results from a season's playoff settings (`finish`, `toiletPlaces`) or an archived season's awards (`playoffFinish`, `toiletPlaces`). */
export function bracketResultsOf(v: { finish?: unknown; playoffFinish?: unknown; toiletPlaces?: unknown } | null | undefined): BracketResults {
  return { playoffFinish: placesOf(v?.finish ?? v?.playoffFinish), nonPlayoffPlaces: placesOf(v?.toiletPlaces) };
}

/**
 * The draft order from the brackets, pick 1 first, or null when they did not finish: the playoffs crowned nobody yet,
 * or teams missed the playoffs and their winners-advance bracket has no final places (it is still being played, or the
 * league's toilet bowl is off or loser-moves-on). The teams that missed the playoffs by place, the winner first, then
 * the playoff teams in reverse finish, the champion last. `teams`: the league's teams now. A team in neither bracket
 * (one that joined since) picks first, as a team new to the league does in reverse standings (lastSeasonRanked); a
 * team that has left is dropped.
 */
export function bracketDraftOrder(teams: readonly string[], r: BracketResults): string[] | null {
  const g = bracketGroups(teams, r);
  if (!g) return null;
  // No places recorded: only a league whose every team made the playoffs has nothing to wait for.
  if (!r.nonPlayoffPlaces && g.unplaced.length > 0) return null;
  return [...g.unplaced, ...g.missed, ...[...g.playoff].reverse()];
}

/**
 * The season's final finish from the brackets, best first, or null before the playoffs crowned anyone: every playoff team
 * by its finish (the champion 1st), then the teams that missed by their place in the winners-advance toilet bowl (its
 * winner first), then any team in neither bracket in the order of `standings` (the regular season, best first). Extra
 * FAAB by Finish (faabByFinish.ts) places teams by it. `teams`: the league's teams now; a team that has left is dropped,
 * and a team in neither the brackets nor the standings comes last.
 */
export function bracketFinishOrder(teams: readonly string[], r: BracketResults, standings: readonly string[]): string[] | null {
  const g = bracketGroups(teams, r);
  if (!g) return null;
  const rest = new Set(g.unplaced);
  const byStandings = standings.filter((id) => rest.has(id));
  return [...g.playoff, ...g.missed, ...byStandings, ...g.unplaced.filter((id) => !byStandings.includes(id))];
}

/** The teams the brackets placed, each group best first, and the teams in neither (in `teams` order); null without a playoff finish. */
function bracketGroups(teams: readonly string[], r: BracketResults): { playoff: string[]; missed: string[]; unplaced: string[] } | null {
  const finish = r.playoffFinish;
  if (!finish || Object.keys(finish).length === 0) return null;
  const here = new Set(teams);
  const byPlace = (rec: Record<string, number>) => Object.entries(rec).filter(([id]) => here.has(id)).sort((a, b) => a[1] - b[1]).map(([id]) => id);
  const playoff = byPlace(finish);
  const missed = r.nonPlayoffPlaces ? byPlace(r.nonPlayoffPlaces).filter((id) => !(id in finish)) : [];
  const placed = new Set([...playoff, ...missed]);
  return { playoff, missed, unplaced: teams.filter((id) => !placed.has(id)) };
}

/** The order log's line for an order set from the brackets, and the words a fallback adds (draftOrderView.ts orderHowLine). No closing period. */
export const BRACKETS_ORDER_LINE = "Non-playoff bracket, then playoff finish: the non-playoff bracket's winner picks first and the champion last";
export const BRACKETS_FALLBACK_WORDS = "the brackets have no final results yet";
/** The projected order's line under the brackets basis (pickBoard.ts orderNote). */
export const BRACKETS_PROJECTED_NOTE = "Order not set yet: the non-playoff bracket's winner picks first and the champion last.";
