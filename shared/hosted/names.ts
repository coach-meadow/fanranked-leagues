/** Public-facing name limits for hosted leagues (Yahoo caps team names at 20, ESPN at 24). */
export const TEAM_NAME_MAX = 32;
export const LEAGUE_NAME_MAX = 40;
export const NAME_MIN = 2;
/** The refusal for a league or team name under NAME_MIN (W024): one sentence for every route and the setup wizard. */
export const nameTooShort = (what: "League" | "Team") => `${what} name needs at least ${NAME_MIN} characters`;
export const clampTeamName = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, TEAM_NAME_MAX);
export const clampLeagueName = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, LEAGUE_NAME_MAX);

/** A player's surname for a short label: the last word, keeping a suffix with it ("Tatis Jr.", "Guerrero Jr.", "Griffey III"). */
const SUFFIXES = new Set(["jr", "jr.", "sr", "sr.", "ii", "iii", "iv", "v"]);
export function playerSurname(name: string): string {
  const w = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (w.length >= 2 && SUFFIXES.has(w[w.length - 1].toLowerCase())) return w.slice(-2).join(" ");
  return w[w.length - 1] ?? "";
}
