/** statsapi team ids <-> abbreviations (stable; aliases cover legacy spellings in players.team). */
export const MLB_TEAMS: { id: number; abbrev: string; aliases?: string[] }[] = [
  { id: 108, abbrev: "LAA", aliases: ["ANA"] }, { id: 109, abbrev: "ARI", aliases: ["AZ"] }, { id: 110, abbrev: "BAL" },
  { id: 111, abbrev: "BOS" }, { id: 112, abbrev: "CHC" }, { id: 113, abbrev: "CIN" }, { id: 114, abbrev: "CLE" },
  { id: 115, abbrev: "COL" }, { id: 116, abbrev: "DET" }, { id: 117, abbrev: "HOU" }, { id: 118, abbrev: "KC", aliases: ["KCR"] },
  { id: 119, abbrev: "LAD", aliases: ["LA"] }, { id: 120, abbrev: "WSH", aliases: ["WAS", "WSN"] }, { id: 121, abbrev: "NYM" },
  { id: 133, abbrev: "ATH", aliases: ["OAK", "SAC"] }, { id: 134, abbrev: "PIT" }, { id: 135, abbrev: "SD", aliases: ["SDP"] },
  { id: 136, abbrev: "SEA" }, { id: 137, abbrev: "SF", aliases: ["SFG"] }, { id: 138, abbrev: "STL" }, { id: 139, abbrev: "TB", aliases: ["TBR", "TBD"] },
  { id: 140, abbrev: "TEX" }, { id: 141, abbrev: "TOR" }, { id: 142, abbrev: "MIN" }, { id: 143, abbrev: "PHI" },
  { id: 144, abbrev: "ATL" }, { id: 145, abbrev: "CWS", aliases: ["CHW", "CHA"] }, { id: 146, abbrev: "MIA", aliases: ["FLA"] },
  { id: 147, abbrev: "NYY" }, { id: 158, abbrev: "MIL" },
];

const byAbbrev = new Map<string, number>();
const byId = new Map<number, string>();
for (const t of MLB_TEAMS) {
  byAbbrev.set(t.abbrev, t.id);
  for (const a of t.aliases ?? []) byAbbrev.set(a, t.id);
  byId.set(t.id, t.abbrev);
}

export const teamIdFor = (abbrev: string | null | undefined): number | null =>
  abbrev ? byAbbrev.get(String(abbrev).toUpperCase()) ?? null : null;
/**
 * statsapi lists an unseeded postseason slot as a placeholder club (id 4618, "AL #3 Seed"), and once the
 * seed is known it can fill in the real club's name and abbreviation while keeping the placeholder id.
 * Map such a slot to the real team id by its canonical abbreviation (never an alias: "TBD" is an alias of
 * TB). A real id, or a placeholder still unfilled ("AL3", "NLWC2"), comes back as given.
 */
export const realTeamId = (id: number, abbrev: string | null | undefined): number => {
  if (byId.has(id) || !abbrev) return id;
  const t = MLB_TEAMS.find((x) => x.abbrev === String(abbrev).toUpperCase());
  return t ? t.id : id;
};
export const isRealTeam = (id: number | null | undefined): boolean => id != null && byId.has(Number(id));

export const abbrevFor = (id: number | null | undefined): string | null =>
  id == null ? null : byId.get(Number(id)) ?? null;
