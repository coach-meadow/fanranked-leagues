/**
 * Each MLB regular-season game of a season by gamePk: its final score and the pitcher who actually started for each
 * side. The
 * starter is the box score's first pitcher for his club, the one MLB credits with the game started (an opener counts).
 *
 * Read in bulk, never a box score per game: one schedule read for the scores, one season list for every pitcher who
 * started a game, and those pitchers' game logs 75 at a time (people?personIds=&hydrate=stats gameLog, as
 * qualityStarts.ts reads them), so a whole season costs about seven statsapi calls. Kept in the process: a finished
 * season for good, the season being played for an hour, and a stale season keeps answering while it is read again in
 * the background, so no reader waits on a refresh. A season read only in part (a call failed) is read again after five
 * minutes; until then its unread games have no starter.
 */
import { eq, inArray } from "drizzle-orm";
import { players } from "../../shared/models/players";
import { etDate } from "../../shared/hosted/etTime";
import { isPitcherOnly } from "../../shared/hosted/keeperCost";
import { fetchWithTimeout } from "./http";

export type ThrowHand = "L" | "R";

/** The pitcher who started for one side: his MLBAM id, MLB's name for him and the hand he throws with (null for a switch pitcher). */
export interface GameStarter { mlbamId: number; name: string; hand: ThrowHand | null }

/** One game: the final score (null until the game is final) and each side's starter (null until MLB lists one). */
export interface SeasonGame {
  score: { home: number; away: number } | null;
  starters: { home: GameStarter | null; away: GameStarter | null };
}

export type JsonFetcher = (url: string) => Promise<any>;

const API = "https://statsapi.mlb.com/api/v1";
const CHUNK = 75;
const LIVE_TTL_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const MAX_SEASONS = 6;

const handOf = (code: unknown): ThrowHand | null => (code === "L" || code === "R" ? code : null);

/** The season's games, read from statsapi. `complete` is false when any call failed (its games are missing or lack a starter). */
export async function fetchSeasonGames(season: number, fetcher: JsonFetcher = defaultFetch): Promise<{ games: Map<number, SeasonGame>; complete: boolean }> {
  const games = new Map<number, SeasonGame>();
  const gameOf = (pk: number) => {
    let g = games.get(pk);
    if (!g) { g = { score: null, starters: { home: null, away: null } }; games.set(pk, g); }
    return g;
  };
  let complete = true;

  try {
    const sched = await fetcher(`${API}/schedule?sportId=1&season=${season}&gameType=R&fields=dates,games,gamePk,status,abstractGameState,teams,home,away,score`);
    for (const d of sched?.dates ?? []) for (const g of d?.games ?? []) {
      const pk = Number(g?.gamePk);
      if (!Number.isInteger(pk)) continue;
      const h = g?.teams?.home?.score, a = g?.teams?.away?.score;
      const game = gameOf(pk);
      if (g?.status?.abstractGameState === "Final" && Number.isFinite(Number(h)) && Number.isFinite(Number(a)) && h != null && a != null) game.score = { home: Number(h), away: Number(a) };
    }
  } catch (err) {
    complete = false;
    console.warn(`[mlbSeasonGames] ${season} schedule did not load:`, (err as Error)?.message ?? err);
  }

  let starterIds: number[] = [];
  try {
    const pool = await fetcher(`${API}/stats?stats=season&group=pitching&season=${season}&sportId=1&gameType=R&playerPool=ALL&limit=5000&fields=stats,splits,player,id,stat,gamesStarted`);
    const splits: any[] = pool?.stats?.[0]?.splits ?? [];
    starterIds = Array.from(new Set(splits.filter((s) => Number(s?.stat?.gamesStarted ?? 0) > 0).map((s) => Number(s?.player?.id)).filter((id) => Number.isInteger(id))));
  } catch (err) {
    complete = false;
    console.warn(`[mlbSeasonGames] ${season} starter list did not load:`, (err as Error)?.message ?? err);
  }

  // One chunk after another: a season is a handful of calls, and statsapi is a shared public service.
  for (let i = 0; i < starterIds.length; i += CHUNK) {
    const ids = starterIds.slice(i, i + CHUNK).join(",");
    try {
      const json = await fetcher(`${API}/people?personIds=${ids}&hydrate=stats(group=[pitching],type=[gameLog],season=${season})`
        + `&fields=people,id,fullName,pitchHand,code,stats,splits,isHome,game,gamePk,stat,gamesStarted`);
      for (const person of json?.people ?? []) {
        const mlbamId = Number(person?.id);
        if (!Number.isInteger(mlbamId)) continue;
        const starter: GameStarter = { mlbamId, name: String(person?.fullName ?? ""), hand: handOf(person?.pitchHand?.code) };
        for (const s of person?.stats?.[0]?.splits ?? []) {
          if (Number(s?.stat?.gamesStarted ?? 0) < 1) continue;
          const pk = Number(s?.game?.gamePk);
          if (!Number.isInteger(pk) || typeof s?.isHome !== "boolean") continue;
          const side = s.isHome ? "home" : "away";
          const game = gameOf(pk);
          if (!game.starters[side]) game.starters[side] = starter;
        }
      }
    } catch (err) {
      complete = false;
      console.warn(`[mlbSeasonGames] ${season} starters chunk did not load (${ids.slice(0, 40)}...):`, (err as Error)?.message ?? err);
    }
  }
  return { games, complete };
}

async function defaultFetch(url: string): Promise<any> {
  const res = await fetchWithTimeout(url, { timeoutMs: 30_000 });
  if (!res.ok) throw new Error(`statsapi HTTP ${res.status}`);
  return res.json();
}

interface SeasonEntry { at: number; games: Map<number, SeasonGame>; complete: boolean }
const store = new Map<number, SeasonEntry>();
const loading = new Map<number, Promise<Map<number, SeasonGame>>>();

/** A finished season never changes: any season before this calendar year (Eastern). */
const finished = (season: number, now: number) => season < Number(etDate(now).slice(0, 4));

function fresh(season: number, e: SeasonEntry, now: number): boolean {
  if (!e.complete) return now - e.at < RETRY_MS;
  return finished(season, now) || now - e.at < LIVE_TTL_MS;
}

function load(season: number, fetcher: JsonFetcher): Promise<Map<number, SeasonGame>> {
  const running = loading.get(season);
  if (running) return running;
  const p = fetchSeasonGames(season, fetcher)
    .then(({ games, complete }) => {
      const prev = store.get(season);
      // A read that came back empty-handed never replaces a season already held.
      if (games.size > 0 || !prev) {
        store.delete(season);
        store.set(season, { at: Date.now(), games, complete });
        while (store.size > MAX_SEASONS) store.delete(store.keys().next().value as number);
      } else prev.at = Date.now();
      return store.get(season)!.games;
    })
    .finally(() => loading.delete(season));
  loading.set(season, p);
  return p;
}

/**
 * The season's games by gamePk. A season already held answers at once (a stale one is read again behind it). A season
 * not held yet is read now; with `waitMs` the call answers null if the read takes longer, and the read carries on so
 * the next call has it.
 */
export async function seasonGames(season: number, opts: { waitMs?: number; fetcher?: JsonFetcher } = {}): Promise<Map<number, SeasonGame> | null> {
  const now = Date.now();
  const held = store.get(season);
  const fetcher = opts.fetcher ?? defaultFetch;
  if (held) {
    if (!fresh(season, held, now)) load(season, fetcher).catch(() => {});
    return held.games;
  }
  const p = load(season, fetcher);
  if (opts.waitMs == null) return p;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), opts.waitMs); });
  try {
    return await Promise.race([p.catch(() => null), late]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Forget every season held (tests). */
export function clearSeasonGames(): void {
  store.clear();
  loading.clear();
}

/** The opposing starter as a reader sees him: his FanRanked player id when we carry him, his name, the hand he throws with. */
export interface OppStarter { id: string | null; name: string; hand: ThrowHand | null }

/** What a player's game adds from the season's games: the score from his club's side and the other club's starter. */
export interface GameFacts { score: { team: number; opponent: number } | null; oppStarter: OppStarter | null }

/**
 * Each of his games' score from his club's side and the other club's starter, by gamePk. A game the season read does
 * not have (not read yet, or a call failed) is left out. The starter's player id and name come from our players row
 * for his MLBAM id (a two-way player's pitching row), else MLB's name and no id. `waitMs` as seasonGames.
 */
export async function gameFactsFor(db: any, season: number, games: readonly { gamePk: number | null; home: boolean }[], opts: { waitMs?: number; fetcher?: JsonFetcher } = {}): Promise<Map<number, GameFacts>> {
  const out = new Map<number, GameFacts>();
  const asked = games.filter((g): g is { gamePk: number; home: boolean } => g.gamePk != null);
  if (!asked.length) return out;
  const all = await seasonGames(season, opts);
  if (!all) return out;
  const opp = new Map<number, GameStarter>();
  for (const g of asked) {
    const sg = all.get(g.gamePk);
    if (!sg) continue;
    const st = g.home ? sg.starters.away : sg.starters.home;
    if (st) opp.set(g.gamePk, st);
  }
  const ids = Array.from(new Set(Array.from(opp.values()).map((s) => String(s.mlbamId))));
  const ours = new Map<string, { id: string; name: string }>();
  if (ids.length) {
    const rows: any[] = await db.select({ id: players.id, name: players.name, mlbamId: players.mlbamId, positions: players.positions })
      .from(players).where(ids.length === 1 ? eq(players.mlbamId, ids[0]) : inArray(players.mlbamId, ids)).catch(() => []);
    // A two-way player has a hitting row and a pitching row on one MLBAM id: the starter is the pitching one.
    for (const r of rows) {
      const key = String(r.mlbamId);
      if (!ours.has(key) || isPitcherOnly(r.positions ?? [])) ours.set(key, { id: String(r.id), name: String(r.name) });
    }
  }
  for (const g of asked) {
    const sg = all.get(g.gamePk);
    if (!sg) continue;
    const st = opp.get(g.gamePk);
    const mine = st ? ours.get(String(st.mlbamId)) : undefined;
    out.set(g.gamePk, {
      score: sg.score ? (g.home ? { team: sg.score.home, opponent: sg.score.away } : { team: sg.score.away, opponent: sg.score.home }) : null,
      oppStarter: st ? { id: mine?.id ?? null, name: mine?.name || st.name, hand: st.hand } : null,
    });
  }
  return out;
}
