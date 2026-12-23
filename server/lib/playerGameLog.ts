/**
 * One player's MLB game log from statsapi: every game of the
 * season with the box line in the value-line keys (ab, hits, hr … ip, er, so …), cached ten
 * minutes per player. The profile's game log tab reads the last 30 days of it; the rolling
 * value trend reads the whole season.
 */
import { createBoundedCache } from "../cache";
import { abbrevFor } from "../hosted/fun/mlbTeams";
import { fetchWithTimeout } from "./http";
import { gameLogTotals } from "@shared/baseball/gameLog";
import { isPitcherOnly } from "@shared/hosted/keeperCost";
import { GAME_LOG_RANGES, type PlayerGameLog } from "@shared/baseball/playerPage";

export interface GameLogRow {
  date: string;
  gamePk: number | null;
  opp: string | null;
  home: boolean;
  won: boolean | null;
  stats: Record<string, number>;
  /** MLB box summary for the game ("2-4 | HR, 2 RBI"). */
  summary?: string | null;
  /** Pitching only: the decision he took (W, L, SV, HLD, BS), null for none. */
  decision?: PitchingDecision | null;
}

export type PitchingDecision = "W" | "L" | "SV" | "HLD" | "BS";

/** The decision on one pitching line: win or loss first, then save, hold, blown save. */
export function pitchingDecision(st: Record<string, number>): PitchingDecision | null {
  if (st.wins > 0) return "W";
  if (st.losses > 0) return "L";
  if (st.saves > 0) return "SV";
  if (st.holds > 0) return "HLD";
  if (st.bs > 0) return "BS";
  return null;
}

const cache = createBoundedCache<GameLogRow[]>({ name: "player-game-log", maxEntries: 2_000 });
const TTL = 10 * 60 * 1000;

const ipDecimal = (v: unknown) => { const [w, f] = String(v ?? "0").split("."); return Number(w) + Number(f || 0) / 3; };
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

function hitting(st: any): Record<string, number> {
  const hits = n(st.hits), dbl = n(st.doubles), tpl = n(st.triples), hr = n(st.homeRuns);
  return { games: 1, pa: n(st.plateAppearances), ab: n(st.atBats), hits, doubles: dbl, triples: tpl, hr, runs: n(st.runs), rbi: n(st.rbi), sb: n(st.stolenBases), cs: n(st.caughtStealing), bb: n(st.baseOnBalls), so: n(st.strikeOuts), hbp: n(st.hitByPitch), sf: n(st.sacFlies), tb: hits + dbl + 2 * tpl + 3 * hr,
    // Dec 9 2026: the rest of what a league can score off a game (wOBA reads intentional walks), under the value line's names.
    ibb: n(st.intentionalWalks), gidp: n(st.groundIntoDoublePlay), sac: n(st.sacBunts), lob: n(st.leftOnBase) };
}
function pitching(st: any): Record<string, number> {
  // r: runs allowed, earned or not (the Team page Trends view's Game Score charges the unearned ones).
  return { games: 1, gs: n(st.gamesStarted), ip: ipDecimal(st.inningsPitched), er: n(st.earnedRuns), r: n(st.runs), so: n(st.strikeOuts), bb: n(st.baseOnBalls), h: n(st.hits), hr: n(st.homeRuns), wins: n(st.wins), losses: n(st.losses), saves: n(st.saves), holds: n(st.holds), bs: n(st.blownSaves), pitches: n(st.numberOfPitches), qs: n(st.gamesStarted) > 0 && ipDecimal(st.inningsPitched) >= 6 && n(st.earnedRuns) <= 3 ? 1 : 0,
    // Dec 9 2026: under the value line's names too (pitcherLedgerLine reads tbf, aba, pc), so a game's K% against, BAA and
    // pitches read off it; a league's BAA was always blank on the game log. Home runs and hit batters stay off: a rolling
    // window prices these lines, and those two are points stats (playerValues), so adding them moves dollars.
    tbf: n(st.battersFaced), aba: n(st.atBats), pc: n(st.numberOfPitches),
    gp: 1, gf: n(st.gamesFinished), svo: n(st.saveOpportunities), ibb: n(st.intentionalWalks), wp: n(st.wildPitches), bk: n(st.balks),
    cg: n(st.completeGames), sho: n(st.shutouts) };
}

export async function getGameLog(season: number, mlbamId: number, group: "hitting" | "pitching", fetcher: (url: string) => Promise<any> = defaultFetch): Promise<GameLogRow[]> {
  const key = `${season}|${group}|${mlbamId}`;
  return cache.getOrCompute(key, TTL, async () => {
    const json = await fetcher(`https://statsapi.mlb.com/api/v1/people/${mlbamId}/stats?stats=gameLog&group=${group}&season=${season}&sportId=1`);
    const splits: any[] = json?.stats?.[0]?.splits ?? [];
    return splits
      .filter((s) => s?.date && s?.stat)
      .map((s) => {
        const stats = group === "hitting" ? hitting(s.stat) : pitching(s.stat);
        return {
          date: String(s.date),
          gamePk: s.game?.gamePk != null ? Number(s.game.gamePk) : null,
          opp: s.opponent?.id != null ? abbrevFor(Number(s.opponent.id)) ?? (s.opponent?.abbreviation ?? null) : null,
          home: !!s.isHome,
          won: typeof s.isWin === "boolean" ? s.isWin : null,
          stats,
          summary: typeof s.stat.summary === "string" && s.stat.summary ? s.stat.summary : null,
          decision: group === "pitching" ? pitchingDecision(stats) : null,
        };
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  });
}

async function defaultFetch(url: string): Promise<any> {
  const res = await fetchWithTimeout(url, { timeoutMs: 15_000 });
  if (!res.ok) throw new Error(`game log HTTP ${res.status}`);
  return res.json();
}

// ── Public player page Game Log tab ─────────────────────────────────────────

// The sums and rates live with the card that also reads them (shared/baseball/gameLog.ts).
export { gameLogTotals };

export { GAME_LOG_RANGES };

/** Rows newest first plus totals for the last 10 games, last 30 games and the season. */
export function playerGameLogOf(season: number, group: "hitting" | "pitching", ascRows: readonly GameLogRow[]): PlayerGameLog {
  const rows = [...ascRows].reverse();
  return {
    season,
    group,
    rows,
    totals: {
      last10: gameLogTotals(rows.slice(0, GAME_LOG_RANGES.last10), group),
      last30: gameLogTotals(rows.slice(0, GAME_LOG_RANGES.last30), group),
      season: gameLogTotals(rows, group),
    },
  };
}

/**
 * One season of his MLB game log for the public player page. `group`
 * defaults to pitching for pitcher-only players, else hitting (a two-way
 * player passes it). Empty rows without an MLBAM id.
 */
export async function getPlayerGameLog(
  player: { mlbamId?: string | null; positions: readonly string[] },
  season: number,
  group?: "hitting" | "pitching",
): Promise<PlayerGameLog> {
  const g = group ?? (isPitcherOnly([...player.positions]) ? "pitching" : "hitting");
  const mlbam = Number(player.mlbamId);
  const rows = Number.isFinite(mlbam) && mlbam > 0 ? await getGameLog(season, mlbam, g) : [];
  return playerGameLogOf(season, g, rows);
}
