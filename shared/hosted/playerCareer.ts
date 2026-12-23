/**
 * A player's career in the player card: which of his MLB seasons the card prices, and how a season's club prints. Pure; the lines and
 * the dollars are read by server/hosted/fun/playerCareer.ts.
 */

/** The most seasons one career shows: the newest ones. Twenty covers every active player's whole career. */
export const CAREER_MAX_SEASONS = 20;

export interface CareerSeasonFact {
  season: number;
  /** His club that season, as an abbreviation; null for a season split between clubs or with none on file. */
  team: string | null;
  /** His baseball age that season. */
  age: number | null;
}

/**
 * A season's club as the row prints it. The stats feeds write a season split between clubs as "2 Tms", "TOT" or
 * "- - -"; those print nothing rather than a club he only spent part of the year with.
 */
export function careerTeam(team: unknown): string | null {
  const t = String(team ?? "").trim().toUpperCase();
  return /^[A-Z]{2,3}$/.test(t) && t !== "TOT" ? t : null;
}

/**
 * The seasons a career view prices: each MLB season on his stats page up to `through` (the newest season the league
 * has stat lines for), one row a season, oldest first, the newest CAREER_MAX_SEASONS of them.
 * `played` names the row's playing time ("pa" for a hitter, "ip" for a pitcher): a row that says zero is not a season
 * he played (a reliever's empty batting line, or a namesake's row on his page), so it is left out. A row that does not
 * say is kept.
 */
export function careerSeasonList(rows: readonly { season?: unknown; team?: unknown; age?: unknown; pa?: unknown; ip?: unknown }[], through: number, played?: "pa" | "ip"): CareerSeasonFact[] {
  const bySeason = new Map<number, CareerSeasonFact>();
  for (const r of rows) {
    const season = Number(r.season);
    if (!Number.isInteger(season) || season > through || bySeason.has(season)) continue;
    if (played && r[played] != null && !(Number(r[played]) > 0)) continue;
    const age = Number(r.age);
    bySeason.set(season, { season, team: careerTeam(r.team), age: r.age != null && Number.isFinite(age) ? age : null });
  }
  return Array.from(bySeason.values()).sort((a, b) => a.season - b.season).slice(-CAREER_MAX_SEASONS);
}
