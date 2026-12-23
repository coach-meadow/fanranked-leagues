/**
 * MLB team abbreviation -> American or National League, plus the per-league
 * "player pool" a synced league can declare (AL-only / NL-only leagues).
 *
 * Abbreviations follow players.team (see mlbTeamNames.ts): ATH, CWS, WAS, KC,
 * SD, SF, TB are canonical. The sets also accept the aliases still present in
 * a few rows and in provider payloads (OAK, CHW, WSH/WSN, KCR, SDP, SFG, TBR,
 * AZ) so a stray alias never drops a player out of his league's pool.
 * Unsigned players ("FA", "(N/A)", blank) belong to neither league.
 */
export const PLAYER_POOLS = ["all", "al", "nl"] as const;
export type PlayerPool = (typeof PLAYER_POOLS)[number];

export const PLAYER_POOL_LABELS: Record<PlayerPool, string> = {
  all: "All MLB",
  al: "AL only",
  nl: "NL only",
};

export const AL_TEAMS: ReadonlySet<string> = new Set([
  "BAL", "BOS", "NYY", "TB", "TBR", "TOR",
  "CWS", "CHW", "CLE", "DET", "KC", "KCR", "MIN",
  "HOU", "LAA", "ATH", "OAK", "SEA", "TEX",
]);

export const NL_TEAMS: ReadonlySet<string> = new Set([
  "ATL", "MIA", "NYM", "PHI", "WAS", "WSH", "WSN",
  "CHC", "CIN", "MIL", "PIT", "STL",
  "ARI", "AZ", "COL", "LAD", "SD", "SDP", "SF", "SFG",
]);

export function isPlayerPool(value: unknown): value is PlayerPool {
  return typeof value === "string" && (PLAYER_POOLS as readonly string[]).includes(value);
}

/** "AL" | "NL" for a known team abbreviation, null for free agents / unknown. */
export function leagueOf(team: string | null | undefined): "AL" | "NL" | null {
  if (!team) return null;
  const t = team.toUpperCase();
  if (AL_TEAMS.has(t)) return "AL";
  if (NL_TEAMS.has(t)) return "NL";
  return null;
}

/** Whether a player on `team` is draftable in a league with this pool. An
 *  AL/NL-only league excludes the other league AND unsigned players — they
 *  enter the pool only once an in-league club signs them. */
export function teamInPool(team: string | null | undefined, pool: PlayerPool | null | undefined): boolean {
  if (!pool || pool === "all") return true;
  const lg = leagueOf(team);
  return pool === "al" ? lg === "AL" : lg === "NL";
}
