/**
 * The orange P and the purple M beside a player's name on a hosted league's screens. One rule for every screen that draws them, so the Players lists, the
 * Keepers pages and the app cannot drift:
 *  - P (`prospect`): FanRanked's prospect flag (players.is_prospect).
 *  - M (`inMinors`): MLB has him optioned or reassigned to the minors (the 40-man feed), and he carries no P.
 * Display only: who may sit in a Minors spot, and who keeps free, are the league's own rules.
 */
export interface ProspectMarkFlags { prospect: boolean; inMinors: boolean }

export function prospectMarkFlags(isProspect: boolean, mlbamId: number | null | undefined, minorsMlbam: ReadonlySet<number> | null): ProspectMarkFlags {
  const prospect = !!isProspect;
  return { prospect, inMinors: !prospect && !!mlbamId && !!minorsMlbam?.has(mlbamId) };
}
