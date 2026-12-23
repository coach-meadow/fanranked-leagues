/**
 * The MLB Stats API's bulk season reads for position eligibility: every player's games by position at each level, his listed
 * position, and the day a season ended. server/players/syncPositionGames.ts stores them in
 * player_position_games. Hosted leagues read that table (server/hosted/eligibility.ts), never this live.
 */
import { fetchWithTimeout } from "./http";
import type { GameLevel, RawPosition } from "@shared/baseball/positionEligibility";

// ── Bulk season lines by level (position eligibility engine, Oct 2026) ─────


/** Stats API sportId per level (ROK = 16, Rookie ball: DSL, ACL, FCL). */
export const LEVEL_SPORT_IDS: Readonly<Record<GameLevel, number>> = { MLB: 1, AAA: 11, AA: 12, "A+": 13, A: 14, ROK: 16 };

/** One person's games at one position in one season at one level (P = the pitching line). */
export interface PersonPositionGames {
  mlbamId: number;
  season: number;
  level: GameLevel;
  position: RawPosition;
  games: number;
  gamesStarted: number;
  /** Pitching rows only. */
  reliefAppearances: number | null;
}

const FIELD_CODES = new Set<string>(["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"]);
const BULK_PAGE = 2000;

/** Every split of one group for one season and sport, paged (the bulk endpoint aggregates traded players into one row). */
async function fetchBulkSplits(group: "fielding" | "pitching", season: number, sportId: number): Promise<any[]> {
  const out: any[] = [];
  for (let offset = 0; offset < 50_000; offset += BULK_PAGE) {
    const url = `https://statsapi.mlb.com/api/v1/stats?stats=season&group=${group}&season=${season}`
      + `&sportId=${sportId}&playerPool=ALL&limit=${BULK_PAGE}&offset=${offset}`;
    const res = await fetchWithTimeout(url, { timeoutMs: 60_000 });
    if (!res.ok) throw new Error(`statsapi ${group} ${season} sport ${sportId}: ${res.status}`);
    const json: any = await res.json();
    const splits: any[] = json?.stats?.[0]?.splits ?? [];
    out.push(...splits);
    if (splits.length < BULK_PAGE) break;
  }
  return out;
}

/**
 * Games by position for everyone who played in a season at a level: fielding
 * splits for C/1B/2B/3B/SS/LF/CF/RF/DH (games, games started) and one P row
 * from the pitching line (games pitched, starts, relief appearances). Two
 * bulk calls per level (more on deep MiLB pages); no per-person requests.
 */
export async function fetchSeasonPositionGames(season: number, level: GameLevel): Promise<PersonPositionGames[]> {
  const sportId = LEVEL_SPORT_IDS[level];
  const [fielding, pitching] = await Promise.all([
    fetchBulkSplits("fielding", season, sportId),
    fetchBulkSplits("pitching", season, sportId),
  ]);
  const out: PersonPositionGames[] = [];
  for (const s of fielding) {
    const pos = String(s?.position?.abbreviation ?? "").toUpperCase();
    const id = Number(s?.player?.id);
    if (!FIELD_CODES.has(pos) || !Number.isFinite(id)) continue;
    const games = Number(s?.stat?.games ?? 0);
    if (games <= 0) continue;
    out.push({ mlbamId: id, season, level, position: pos as RawPosition, games, gamesStarted: Number(s?.stat?.gamesStarted ?? 0), reliefAppearances: null });
  }
  for (const s of pitching) {
    const id = Number(s?.player?.id);
    if (!Number.isFinite(id)) continue;
    const games = Number(s?.stat?.gamesPitched ?? s?.stat?.gamesPlayed ?? 0);
    if (games <= 0) continue;
    const gs = Number(s?.stat?.gamesStarted ?? 0);
    out.push({ mlbamId: id, season, level, position: "P", games, gamesStarted: gs, reliefAppearances: Math.max(0, games - gs) });
  }
  return out;
}

/**
 * MLB primaryPosition abbreviation ("C", "P", "TWP", "LF", ...) for everyone on
 * a season's MLB and MiLB rosters, keyed by mlbam id. The engine's third
 * fallback. MLB wins over a minor-league listing for the same person.
 */
export async function fetchPrimaryPositions(season: number): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const levels = [...Object.values(LEVEL_SPORT_IDS)].reverse(); // minors first, MLB last so it wins
  for (const sportId of levels) {
    const url = `https://statsapi.mlb.com/api/v1/sports/${sportId}/players?season=${season}&fields=people,id,primaryPosition,abbreviation`;
    try {
      const res = await fetchWithTimeout(url, { timeoutMs: 60_000 });
      if (!res.ok) throw new Error(`statsapi ${res.status}`);
      const json: any = await res.json();
      for (const p of json?.people ?? []) {
        const code = String(p?.primaryPosition?.abbreviation ?? "").toUpperCase();
        if (code && Number.isFinite(Number(p?.id))) out.set(Number(p.id), code);
      }
    } catch (err) {
      console.warn(`[positionGames] primary positions sport ${sportId} ${season} failed:`, err);
    }
  }
  return out;
}

/** End of the MLB regular season (Stats API), or null when the call fails. */
export async function fetchRegularSeasonEnd(season: number): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(`https://statsapi.mlb.com/api/v1/seasons/${season}?sportId=1`, { timeoutMs: 15_000 });
    if (!res.ok) return null;
    const json: any = await res.json();
    const end = json?.seasons?.[0]?.regularSeasonEndDate;
    return typeof end === "string" ? end : null;
  } catch {
    return null;
  }
}
