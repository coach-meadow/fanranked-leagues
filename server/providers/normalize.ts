/**
 * Provider-agnostic normalizers shared by the league connectors (CBS,
 * RTSports, Fantrax, MFL, Fleaflicker, ...).
 *
 * Only helpers whose behavior was identical or a strict superset across the
 * per-provider copies live here. Per-provider POSITION maps intentionally stay
 * in each connector (CBS maps a generic "P" slot to SP, RTS keeps "P"; RTS maps
 * MI/CI to UTIL) because changing them changes what position a rostered player
 * is stored as.
 */

/** MLB team abbreviation aliases → the codes we store. Union of the CBS and RTS
 *  maps (they differed only by RTS knowing WSN). */
export const MLB_TEAM_ALIASES: Record<string, string> = {
  ARI: "ARI", AZ: "ARI", ATL: "ATL", BAL: "BAL", BOS: "BOS", CHC: "CHC",
  CWS: "CWS", CHW: "CWS", CIN: "CIN", CLE: "CLE", COL: "COL", DET: "DET",
  HOU: "HOU", KC: "KC", KCR: "KC", LAA: "LAA", LAD: "LAD", MIA: "MIA",
  MIL: "MIL", MIN: "MIN", NYM: "NYM", NYY: "NYY", OAK: "ATH", ATH: "ATH",
  PHI: "PHI", PIT: "PIT", SD: "SD", SDP: "SD", SF: "SF", SFG: "SF",
  SEA: "SEA", STL: "STL", TB: "TB", TBR: "TB", TEX: "TEX", TOR: "TOR",
  WAS: "WAS", WSH: "WAS", WSN: "WAS", FA: "FA",
};

/** Normalize an MLB team code from a provider payload; unknown codes pass through uppercased. */
export function normalizeMlbTeam(team: string | undefined | null): string {
  if (!team) return "FA";
  const upper = team.toUpperCase().trim();
  return MLB_TEAM_ALIASES[upper] || upper;
}
