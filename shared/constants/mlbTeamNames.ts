/**
 * Full MLB franchise names -> the team abbreviation used everywhere else in
 * the app (players.team values, <TeamBadge>, team-colors.ts). Raw draft data
 * (content/draft-2026/picks.json, sourced from the official MLB Stats API)
 * carries full names — "San Francisco Giants", and "Athletics" with no city —
 * so anywhere a drafting team renders, it needs to go through this map first.
 *
 * The one map: server/jobs/syncPlayerMLBData.ts and
 * server/scripts/importFantraxMissingPlayers.ts spread it (plus an
 * "Oakland Athletics" alias for the Stats API's old name); server/farmSystems.ts
 * keeps its own name+division table (SEO-adjacent, left alone in cleanup G3).
 * "Washington Nationals" -> WAS to match TEAM_COLORS' primary key (WSH is
 * kept there only as a statsapi-abbreviation alias, not the canonical form).
 */
export const MLB_TEAM_ABBREV: Record<string, string> = {
  "Arizona Diamondbacks": "ARI",
  "Atlanta Braves": "ATL",
  "Baltimore Orioles": "BAL",
  "Boston Red Sox": "BOS",
  "Chicago Cubs": "CHC",
  "Chicago White Sox": "CWS",
  "Cincinnati Reds": "CIN",
  "Cleveland Guardians": "CLE",
  "Colorado Rockies": "COL",
  "Detroit Tigers": "DET",
  "Houston Astros": "HOU",
  "Kansas City Royals": "KC",
  "Los Angeles Angels": "LAA",
  "Los Angeles Dodgers": "LAD",
  "Miami Marlins": "MIA",
  "Milwaukee Brewers": "MIL",
  "Minnesota Twins": "MIN",
  "New York Mets": "NYM",
  "New York Yankees": "NYY",
  Athletics: "ATH",
  "Philadelphia Phillies": "PHI",
  "Pittsburgh Pirates": "PIT",
  "San Diego Padres": "SD",
  "San Francisco Giants": "SF",
  "Seattle Mariners": "SEA",
  "St. Louis Cardinals": "STL",
  "Tampa Bay Rays": "TB",
  "Texas Rangers": "TEX",
  "Toronto Blue Jays": "TOR",
  "Washington Nationals": "WAS",
};

/** Full franchise name -> abbreviation, tolerant of names already shortened
 *  (falls back to the input unchanged so an unmapped string still renders
 *  instead of disappearing). */
export function teamAbbrev(fullName: string | null | undefined): string | null {
  if (!fullName) return null;
  return MLB_TEAM_ABBREV[fullName] ?? fullName;
}
