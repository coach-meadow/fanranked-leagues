/**
 * Minor-league club -> the MLB organization that owned it that season, as our
 * team abbreviation ("Hickory Crawdads" 2024 -> TEX). The player page's minor
 * league tables show the parent org in the same chip as an MLB row, not the
 * affiliate's name.
 *
 * minor_league_stats and the statsapi component seasons store the affiliate's
 * name (or abbreviation) only, so the lookup comes from the season's statsapi
 * team lists, read once per season per process. Affiliations are fixed within a
 * season, so a loaded season is kept; a failed read is retried after a pause.
 */
import { fetchWithTimeout } from "./http";
import { buildOrgAbbrevMap, resolveTeam } from "../jobs/mlbTeamResolve";

/** Name or abbreviation of a club -> parent org abbreviation. */
export type ParentOrgMap = Map<string, string>;

interface StatsApiTeam { id: number; name?: string; abbreviation?: string; parentOrgId?: number; parentOrgName?: string; sport?: { id?: number } }

/** MLB plus every affiliated level: AAA, AA, High-A, Single-A, Rookie. */
const SPORT_IDS = "1,11,12,13,14,16";
const RETRY_AFTER_MS = 10 * 60_000;

/** Each club of a season's team lists with the MLB organization it belongs to; clubs outside MLB are left out. */
function withOrgs(teams: StatsApiTeam[]): [StatsApiTeam, string][] {
  const orgs = buildOrgAbbrevMap(teams.filter((t) => (t.sport?.id ?? 1) === 1 && !t.parentOrgId).map((t) => ({ id: t.id, name: t.name ?? "", abbreviation: t.abbreviation })));
  const out: [StatsApiTeam, string][] = [];
  for (const t of teams) {
    const org = resolveTeam({ id: t.id, name: t.name, parentOrgId: t.parentOrgId, parentOrgName: t.parentOrgName }, orgs);
    if (org) out.push([t, org]);
  }
  return out;
}

/** Build the lookup from one season's team lists (MLB clubs included, they map to themselves). */
export function buildParentOrgMap(teams: StatsApiTeam[]): ParentOrgMap {
  const out: ParentOrgMap = new Map();
  for (const [t, org] of withOrgs(teams)) {
    if (t.name) out.set(t.name, org);
    // Names win over abbreviations when two clubs share an abbreviation.
    if (t.abbreviation && !out.has(t.abbreviation)) out.set(t.abbreviation, org);
  }
  return out;
}

/** Statsapi team id of a club -> parent org abbreviation. Ids outlast a club's renames. */
export type ParentOrgIdMap = Map<number, string>;

/** The same lookup keyed by team id (MLB clubs included). */
export function buildParentOrgIdMap(teams: StatsApiTeam[]): ParentOrgIdMap {
  return new Map(withOrgs(teams).map(([t, org]) => [t.id, org]));
}

interface SeasonLookups { names: ParentOrgMap; ids: ParentOrgIdMap }

const cache = new Map<number, Promise<SeasonLookups>>();

async function loadSeason(season: number): Promise<SeasonLookups> {
  const res = await fetchWithTimeout(
    `https://statsapi.mlb.com/api/v1/teams?sportIds=${SPORT_IDS}&season=${season}&fields=teams,id,name,abbreviation,parentOrgId,parentOrgName,sport`,
    { headers: { Accept: "application/json" }, timeoutMs: 8_000 },
  );
  if (!res.ok) throw new Error(`statsapi ${res.status}`);
  const json = await res.json();
  const teams: StatsApiTeam[] = json.teams ?? [];
  return { names: buildParentOrgMap(teams), ids: buildParentOrgIdMap(teams) };
}

function seasonLookups(season: number): Promise<SeasonLookups> {
  let p = cache.get(season);
  if (!p) {
    p = loadSeason(season).catch((err) => {
      console.warn(`[milbParentOrgs] ${season} team list failed: ${err instanceof Error ? err.message : err}`);
      setTimeout(() => cache.delete(season), RETRY_AFTER_MS).unref?.();
      return { names: new Map(), ids: new Map() } as SeasonLookups;
    });
    cache.set(season, p);
  }
  return p;
}

/** The season's lookup; an empty map when statsapi can't be read (the caller falls back to the affiliate name). */
export function getParentOrgMap(season: number): Promise<ParentOrgMap> {
  return seasonLookups(season).then((l) => l.names);
}

/** The season's lookup by team id, from the same read; an empty map when statsapi can't be read. */
export function getParentOrgIdMap(season: number): Promise<ParentOrgIdMap> {
  return seasonLookups(season).then((l) => l.ids);
}

/**
 * Adds `org` (parent org abbreviation) to each minor-league row whose affiliate
 * resolves; rows that don't keep only their `team`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the stats rows are loose Records, as across playerStats.ts
export async function withParentOrgs(rows: Record<string, any>[]): Promise<Record<string, any>[]> {
  const seasons: number[] = Array.from(new Set(rows.filter((r) => r.team).map((r) => Number(r.season))));
  const maps = new Map(await Promise.all(seasons.map(async (s) => [s, await getParentOrgMap(s)] as const)));
  return rows.map((r) => {
    const org = r.team ? maps.get(Number(r.season))?.get(String(r.team)) : undefined;
    return org ? { ...r, org } : r;
  });
}
