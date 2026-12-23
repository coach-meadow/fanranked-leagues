/**
 * MLB Stats API reads for rookie status: career totals, cached six hours.
 * The bulk season lines by level are ./seasonPositionGames.ts.
 */
import { fetchWithTimeout } from "./http";

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

// ── Career totals (plan 2.1: rookie status by AB / IP) ──────────────────────

/** Career MLB at-bats, innings and games played (games = the larger of hitting and pitching games, so a two-way player
 *  is not double counted; hitGames and pitchGames each side's own, for a minors rule that sets hitters and pitchers apart). */
export interface CareerTotals { ab: number; ip: number; games: number; hitGames?: number; pitchGames?: number }
const careerCache: { at: number; map: Map<number, CareerTotals>; requested: Set<number>; pending: Promise<void> | null } = { at: 0, map: new Map(), requested: new Set(), pending: null };

function parseIp(v: unknown): number {
  const s = String(v ?? "0");
  const [whole, frac] = s.split(".");
  return Number(whole || 0) + (Number(frac || 0) / 3);
}

async function fetchCareerChunk(ids: number[]): Promise<Map<number, CareerTotals>> {
  const out = new Map<number, CareerTotals>();
  const url = `https://statsapi.mlb.com/api/v1/people?personIds=${ids.join(",")}&hydrate=stats(group=[hitting,pitching],type=[career])`;
  const res = await fetchWithTimeout(url, { timeoutMs: 30_000 });
  if (!res.ok) throw new Error(`statsapi ${res.status}`);
  const json: any = await res.json();
  for (const person of json.people ?? []) {
    const t: CareerTotals = { ab: 0, ip: 0, games: 0 };
    let hitG = 0, pitchG = 0;
    for (const block of person?.stats ?? []) {
      const group = block?.group?.displayName;
      for (const s of block?.splits ?? []) {
        if (group === "hitting") { t.ab += Number(s?.stat?.atBats ?? 0); hitG += Number(s?.stat?.gamesPlayed ?? 0); }
        else if (group === "pitching") { t.ip += parseIp(s?.stat?.inningsPitched); pitchG += Number(s?.stat?.gamesPlayed ?? 0); }
      }
    }
    t.games = Math.max(hitG, pitchG);
    t.hitGames = hitG; t.pitchGames = pitchG;
    out.set(Number(person.id), t);
  }
  return out;
}

/** Career MLB at-bats and innings, keyed by mlbam id. Cached six hours. */
export async function getCareerTotals(mlbamIds: number[]): Promise<Map<number, CareerTotals>> {
  return (await getCareerTotalsReport(mlbamIds)).totals;
}

/**
 * Career totals plus the ids whose lookup failed. A failed chunk is not cached, so the
 * next call asks again, and its ids come back in `failed` so a caller can tell "no career line" from "unknown".
 */
export async function getCareerTotalsReport(mlbamIds: number[]): Promise<{ totals: Map<number, CareerTotals>; failed: Set<number> }> {
  const c = careerCache;
  if (Date.now() - c.at > CACHE_TTL_MS) { c.at = Date.now(); c.map = new Map(); c.requested = new Set(); }
  if (c.pending) await c.pending.catch(() => {});
  const missing = mlbamIds.filter((id) => Number.isFinite(id) && !c.requested.has(id));
  if (missing.length) {
    for (const id of missing) c.requested.add(id);
    c.pending = (async () => {
      const chunks: number[][] = [];
      for (let i = 0; i < missing.length; i += 75) chunks.push(missing.slice(i, i + 75));
      for (let i = 0; i < chunks.length; i += 4) {
        await Promise.all(chunks.slice(i, i + 4).map(async (ids) => {
          try { (await fetchCareerChunk(ids)).forEach((v, k) => c.map.set(k, v)); }
          catch (err) { for (const id of ids) c.requested.delete(id); console.warn(`[positionGames] career chunk failed (${ids.slice(0, 8)}...):`, err); }
        }));
      }
      c.pending = null;
    })();
    await c.pending;
  }
  const out = new Map<number, CareerTotals>();
  const failed = new Set<number>();
  for (const id of mlbamIds) {
    const v = c.map.get(id);
    if (v) out.set(id, v);
    // Asked for but no longer marked requested: its chunk failed.
    else if (Number.isFinite(id) && !c.requested.has(id)) failed.add(id);
  }
  return { totals: out, failed };
}

/**
 * The career totals already in memory, never a fetch. `missing`: asked for and not held, whose line is unknown here.
 */
export function peekCareerTotals(mlbamIds: number[]): { totals: Map<number, CareerTotals>; missing: Set<number> } {
  const c = careerCache;
  const fresh = Date.now() - c.at <= CACHE_TTL_MS;
  const totals = new Map<number, CareerTotals>();
  const missing = new Set<number>();
  for (const id of mlbamIds) {
    const v = fresh ? c.map.get(id) : undefined;
    if (v) totals.set(id, v);
    else if (Number.isFinite(id)) missing.add(id);
  }
  return { totals, missing };
}
