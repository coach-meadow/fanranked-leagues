/**
 * The 30-team dropdown behind the consensus boards' team filter, grouped by
 * division. Abbreviations are the canonical ones the TeamBadge palette uses;
 * the player pool mixes source abbreviations (CWS/WSH/SDP/SFG/TBR/AZ/OAK), so
 * every comparison goes through normalizeMlbTeamAbbr.
 *
 * Lives in shared/ because the server needs the same vocabulary: the crawler
 * SSR routes read ?team= and title the page "Red Sox …" for social cards
 * (server/index.ts), and they must accept exactly the abbreviations the
 * client writes into the URL.
 */
export const MLB_DIVISIONS: Array<{ label: string; teams: Array<{ abbr: string; name: string }> }> = [
  { label: "AL East", teams: [
    { abbr: "BAL", name: "Orioles" }, { abbr: "BOS", name: "Red Sox" }, { abbr: "NYY", name: "Yankees" },
    { abbr: "TB", name: "Rays" }, { abbr: "TOR", name: "Blue Jays" },
  ] },
  { label: "AL Central", teams: [
    { abbr: "CHW", name: "White Sox" }, { abbr: "CLE", name: "Guardians" }, { abbr: "DET", name: "Tigers" },
    { abbr: "KC", name: "Royals" }, { abbr: "MIN", name: "Twins" },
  ] },
  { label: "AL West", teams: [
    { abbr: "ATH", name: "Athletics" }, { abbr: "HOU", name: "Astros" }, { abbr: "LAA", name: "Angels" },
    { abbr: "SEA", name: "Mariners" }, { abbr: "TEX", name: "Rangers" },
  ] },
  { label: "NL East", teams: [
    { abbr: "ATL", name: "Braves" }, { abbr: "MIA", name: "Marlins" }, { abbr: "NYM", name: "Mets" },
    { abbr: "PHI", name: "Phillies" }, { abbr: "WAS", name: "Nationals" },
  ] },
  { label: "NL Central", teams: [
    { abbr: "CHC", name: "Cubs" }, { abbr: "CIN", name: "Reds" }, { abbr: "MIL", name: "Brewers" },
    { abbr: "PIT", name: "Pirates" }, { abbr: "STL", name: "Cardinals" },
  ] },
  { label: "NL West", teams: [
    { abbr: "ARI", name: "D-backs" }, { abbr: "COL", name: "Rockies" }, { abbr: "LAD", name: "Dodgers" },
    { abbr: "SD", name: "Padres" }, { abbr: "SF", name: "Giants" },
  ] },
];

const MLB_TEAM_FILTER_ALIASES: Record<string, string> = {
  CWS: "CHW", WSH: "WAS", SDP: "SD", SFG: "SF", TBR: "TB", AZ: "ARI", OAK: "ATH",
};

export const normalizeMlbTeamAbbr = (team: string): string =>
  MLB_TEAM_FILTER_ALIASES[team] ?? team;

/** abbr → short display name ("BOS" → "Red Sox"). */
export const MLB_TEAM_SHORT_NAME: Record<string, string> = Object.fromEntries(
  MLB_DIVISIONS.flatMap((d) => d.teams).map((t) => [t.abbr, t.name]),
);

const MLB_SHORT_NAME_ALIASES: Record<string, string> = { diamondbacks: "ARI", "d-backs": "ARI", dbacks: "ARI" };
const MLB_ABBR_BY_SHORT_NAME: Record<string, string> = {
  ...Object.fromEntries(MLB_DIVISIONS.flatMap((d) => d.teams).map((t) => [t.name.toLowerCase(), t.abbr])),
  ...MLB_SHORT_NAME_ALIASES,
};

/** A club's short name as a source prints it ("Pirates", "Red Sox", "Diamondbacks") → its abbreviation;
 *  null for anything that isn't one of the 30 clubs ("Free Agent"). */
export function mlbTeamAbbrFromShortName(name: string | null | undefined): string | null {
  if (!name) return null;
  return MLB_ABBR_BY_SHORT_NAME[name.trim().toLowerCase()] ?? null;
}

/** Canonicalize a raw ?team= value; null when it isn't one of the 30 clubs. */
export function parseMlbTeamParam(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const norm = normalizeMlbTeamAbbr(String(raw).trim().toUpperCase());
  return MLB_TEAM_SHORT_NAME[norm] ? norm : null;
}
