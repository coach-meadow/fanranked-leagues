/**
 * Resolve a Stats API `currentTeam` to one of our 30 team abbreviations.
 *
 * `people/{id}?hydrate=currentTeam` names the club the player is on RIGHT NOW.
 * For a big-leaguer that is an MLB club ("Los Angeles Angels"); for a
 * prospect it is the affiliate ("Mesa Solar Sox", "Syracuse Mets"), which is
 * why the weekly sync never proposed a team change for anyone in the minors:
 * it only mapped the 30 club names, so affiliate names resolved to nothing
 *. The same
 * payload carries `parentOrgId`, the MLB club that owns the affiliate, so the
 * lookup goes name first, then parent org id, then the team's own id.
 *
 * Pure module (no db import) so the resolver is unit-testable.
 */
import { MLB_TEAM_ABBREV } from "@shared/constants/mlbTeamNames";

/** Stats API abbreviations that differ from ours, plus the retired names. */
export const TEAM_ABBREV_ALIASES: Record<string, string> = {
  AZ: "ARI",
  CHW: "CWS",
  CHI: "CWS",
  KCR: "KC",
  OAK: "ATH",
  SDP: "SD",
  SFG: "SF",
  TBR: "TB",
  WSH: "WAS",
  WSN: "WAS",
};

/** Club name -> our abbreviation, with the Stats API's old Oakland name. */
export const TEAM_NAME_TO_ABBREV: Record<string, string> = {
  ...MLB_TEAM_ABBREV,
  "Oakland Athletics": "ATH",
};

/** Our canonical abbreviation for any club abbreviation we might be handed. */
export function canonicalAbbrev(abbrev: string | null | undefined): string | null {
  if (!abbrev) return null;
  return TEAM_ABBREV_ALIASES[abbrev] ?? abbrev;
}

export interface StatsApiTeamRef {
  id?: number;
  name?: string;
  parentOrgId?: number;
  parentOrgName?: string;
}

/** Map of MLB club id -> our abbreviation, built from `/api/v1/teams?sportId=1`. */
export type OrgAbbrevMap = Map<number, string>;

export function buildOrgAbbrevMap(
  teams: Array<{ id: number; name: string; abbreviation?: string }>,
): OrgAbbrevMap {
  const map: OrgAbbrevMap = new Map();
  for (const t of teams) {
    const abbrev = TEAM_NAME_TO_ABBREV[t.name] ?? canonicalAbbrev(t.abbreviation);
    if (abbrev) map.set(t.id, abbrev);
  }
  return map;
}

/**
 * The club a player belongs to, or null when nothing resolves (no team, an
 * independent-league or foreign club, or an org map we could not load).
 */
export function resolveTeam(team: StatsApiTeamRef | undefined, orgs: OrgAbbrevMap): string | null {
  if (!team) return null;
  if (team.name && TEAM_NAME_TO_ABBREV[team.name]) return TEAM_NAME_TO_ABBREV[team.name];
  if (team.parentOrgName && TEAM_NAME_TO_ABBREV[team.parentOrgName]) return TEAM_NAME_TO_ABBREV[team.parentOrgName];
  if (team.parentOrgId != null && orgs.has(team.parentOrgId)) return orgs.get(team.parentOrgId)!;
  if (team.id != null && orgs.has(team.id)) return orgs.get(team.id)!;
  return null;
}
