/**
 * A past season's final standings in the season archive: the row's shape, the line each row is stored with ("14-8-1",
 * "1234.5 pts") and how it is read back, the regular season's order, and who had the Best Record and the Most Points.
 * Pure.
 */

/** manager / managerId: who ran the team that season (Yahoo nickname and account guid), so a
 *  finish follows the person to their current franchise even when the team name changed. */
export interface ImportedStanding {
  rank: number; name: string; line: string; franchiseId?: string | null; franchiseName?: string | null; manager?: string | null; managerId?: string | null;
  /** The provider's own numbers when the pull kept them (Yahoo and Fantrax full imports), so the season's Best Record
   *  and Most Points come from the regular season, not the final rank. A pasted sheet has only `line`. */
  wins?: number | null; losses?: number | null; ties?: number | null; pointsFor?: number | null; playoffSeed?: number | null;
}
export interface ImportedSeason { season: number; standings: ImportedStanding[]; champion?: string | null; runnerUp?: string | null; note?: string | null; /** The playoffs ran and their result did not come over: the archive names nobody, rather than the top finisher. */ winnerUnknown?: boolean }
export const SEASON_MIN = 1990;

/** What the regular-season order reads off a season's row. */
export interface RecordRow { rank: number; wins: number; losses: number; pointsFor: number | null; playoffSeed?: number | null }

/** A past season's regular season, best first. By record: games over .500, then wins, then the playoff seed, then the final rank. A
 *  season-points league (`byPoints`) runs by points for.
 */
export function regularSeasonOrder<T extends RecordRow>(rows: T[], byPoints: boolean): T[] {
  return [...rows].sort((a, b) => (byPoints ? (b.pointsFor ?? 0) - (a.pointsFor ?? 0) : ((b.wins - b.losses) - (a.wins - a.losses)) || b.wins - a.wins || (a.playoffSeed ?? 99) - (b.playoffSeed ?? 99) || a.rank - b.rank));
}

// An archive standings line. Thousands separators drop first, so a pasted
// "1,234.5 pts" reads as 1234.5; an en dash reads as a hyphen.
const RECORD_LINE = /^\s*(\d+)\s*[-\u2013]\s*(\d+)(?:\s*[-\u2013]\s*(\d+))?\s*$/;
const POINTS_LINE = /^\s*(-?\d+(?:\.\d+)?)\s*(?:pts?|points)\s*$/i;
const unseparated = (line: unknown) => String(line ?? "").replace(/(\d),(?=\d{3}\b)/g, "$1");

/** The W-L or W-L-T record a standings line holds ("14-8", "14-8-1"), or null when the line is not a record. */
export function parseRecordLine(line: unknown): { wins: number; losses: number; ties: number } | null {
  const m = RECORD_LINE.exec(unseparated(line));
  return m ? { wins: Number(m[1]), losses: Number(m[2]), ties: Number(m[3] ?? 0) } : null;
}

/** The season points a standings line holds ("1234.5 pts", "1,234.5 pts"), or null when the line is not points. */
export function parsePointsLine(line: unknown): number | null {
  const m = POINTS_LINE.exec(unseparated(line));
  return m ? Number(m[1]) : null;
}

/** The archive's record line for a head-to-head team: "14-8", or "14-8-1" with ties. */
export const recordLine = (wins: number, losses: number, ties?: number | null): string => `${wins}-${losses}${ties ? `-${ties}` : ""}`;
/** The archive's line for a season-points team: "1234.5 pts". */
export const pointsLine = (points: number): string => `${points} pts`;

const numOr = (v: unknown): number | null => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/**
 * A finished imported season's Best Record and Most Points, as indexes into `rows`. Each row's record and points come from the provider's
 * numbers, else from its line ("14-8-1", "1,234.5 pts"). Best Record leads the regular season by record, or by points
 * when nobody has a W-L; Most Points is the top points for above zero. A mark is named only when every row reads
 *: a row the parser missed could be the leader, so one unread row leaves that mark null and the caller's
 * old fallback stands.
 */
export function seasonLeaders(rows: ImportedStanding[]): { bestRecord: number | null; mostPoints: number | null } {
  const recs = rows.map((r, i) => {
    const w = numOr(r.wins), l = numOr(r.losses);
    const record = w != null && l != null ? { wins: w, losses: l, ties: numOr(r.ties) ?? 0 } : parseRecordLine(r.line);
    return { i, rank: Number(r.rank) || i + 1, record, wins: record?.wins ?? 0, losses: record?.losses ?? 0, pointsFor: numOr(r.pointsFor) ?? parsePointsLine(r.line), playoffSeed: numOr(r.playoffSeed) };
  });
  const everyPoints = recs.length > 0 && recs.every((r) => r.pointsFor != null);
  const everyRecord = recs.length > 0 && recs.every((r) => r.record != null);
  const top = everyPoints ? regularSeasonOrder(recs, true)[0] : null;
  const played = everyRecord && recs.some((r) => r.record!.wins + r.record!.losses + r.record!.ties > 0);
  const best = played ? regularSeasonOrder(recs, false)[0] : top;
  return { bestRecord: best ? best.i : null, mostPoints: top && (top.pointsFor ?? 0) > 0 ? top.i : null };
}

/** An archived row as Best Record and Most Points name it. */
export interface ArchivedLeaderRow { franchiseId?: string | null; name: string }

/** The archive's Best Record and Most Points fields for a season whose rows read as `rows` and are stored as `archived`
 *  (same order). Best Record falls back to the top finisher when the rows do not read; Most Points to nobody. */
export function leaderAwards(rows: ImportedStanding[], archived: ArchivedLeaderRow[]) {
  const lead = seasonLeaders(rows);
  const best = lead.bestRecord != null ? archived[lead.bestRecord] : archived[0];
  const most = lead.mostPoints != null ? archived[lead.mostPoints] : null;
  return { bestRecord: best?.franchiseId ?? null, bestRecordName: best?.name ?? null, mostPoints: most?.franchiseId ?? null, mostPointsName: most?.name ?? null };
}

/** The numbers the imported standings detail keeps per team (HistoryStandingRow in historyShapes.ts). */
export interface DetailStandingRow { name: string; wins?: number | null; losses?: number | null; ties?: number | null; pointsFor?: number | null; playoffSeed?: number | null }

/**
 * Best Record and Most Points read again for an imported archive row. `detail` is the season's imported standings
 * detail when there is one (Yahoo and Fantrax keep each team's W-L, points for and seed); a row matches it by team
 * name, else reads its own line. Null when the row is not an import or nothing would change.
 */
export function importedLeadersPatch(archive: { standings?: unknown; awards?: Record<string, unknown> | null }, detail?: { rows?: DetailStandingRow[] | null } | null) {
  const awards = archive.awards ?? {};
  if (awards.imported !== true) return null;
  const archived: (ArchivedLeaderRow & { rank?: number; line?: string })[] = Array.isArray(archive.standings) ? archive.standings : [];
  if (!archived.length) return null;
  const byName = new Map<string, DetailStandingRow>();
  for (const d of Array.isArray(detail?.rows) ? detail!.rows! : []) byName.set(String(d.name ?? "").trim().toLowerCase(), d);
  const rows: ImportedStanding[] = archived.map((r, i) => {
    const d = byName.get(String(r.name ?? "").trim().toLowerCase());
    return { rank: Number(r.rank) || i + 1, name: String(r.name ?? ""), line: String(r.line ?? ""), ...(d ? { wins: d.wins, losses: d.losses, ties: d.ties, pointsFor: d.pointsFor, playoffSeed: d.playoffSeed } : {}) };
  });
  const next = leaderAwards(rows, archived);
  const same = (Object.keys(next) as (keyof typeof next)[]).every((k) => (awards[k] ?? null) === next[k]);
  return same ? null : next;
}
