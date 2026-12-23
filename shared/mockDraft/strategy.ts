import { canPickPlayer, currentOverall, currentTeam, legalPositions, teamPicks } from "./engine";
import { roundOf } from "./order";
import type { DraftState } from "./types";
import { outsideMock, takenLate } from "./outsideMock";
import { strategyBias } from "./strategyBias";

/**
 * Strategy presets — "Pick for me" can follow a named draft strategy instead
 * of pure expert-best, and the recap classifies which strategy your draft
 * actually resembled. The bias tables live in strategyBias.ts (a leaf module
 * the engine's strategy-biased bots share); this file re-exports them.
 */

export type { BaseballStrategyKey } from "./strategyBias";
export { BASEBALL_STRATEGIES, BASEBALL_DEFAULT_STRATEGY } from "./strategyBias";

/** Strategy-following assist pick: expert board + the strategy's bias, same
 *  legality and late-position discipline as autopick. `best`/`balanced` =
 *  pure expert-best. Sport picks the bias table. */
export function strategyChoose(state: DraftState, strategy: string): string {
  const teamIndex = currentTeam(state);
  const legal = legalPositions(state, teamIndex);
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const round = roundOf(currentOverall(state), state.config.teams);
  const myCounts: Record<string, number> = {};
  for (const p of teamPicks(state, teamIndex)) {
    myCounts[p.position] = (myCounts[p.position] ?? 0) + 1;
  }

  let best: { id: string; score: number } | null = null;
  for (const id of state.available) {
    const p = byId.get(id)!;
    if (legal && !legal.has(p.position)) continue;
    if (state.config.mode === "redraft" && takenLate(p.position) && round <= state.config.rounds - 4) {
      const forced = legal && Array.from(legal).every((pos) => takenLate(pos) || pos === "PICK");
      if (!forced) continue;
    }
    const base = p.consensusRank ?? p.adp ?? p.marketRank;
    if (base == null) continue;
    const score = base + strategyBias(state.config.sport, strategy, p.position, round, myCounts);
    if (best === null || score < best.score || (score === best.score && id < best.id)) {
      best = { id, score };
    }
  }
  if (!best) {
    const fallback = state.available.find((id) => !legal || legal.has(byId.get(id)!.position));
    if (!fallback) throw new Error("no legal pick available");
    return fallback;
  }
  return best.id;
}

/**
 * Which strategy did a finished draft resemble? Reads the user's positional
 * sequence; can return more than one label ("Hitters First · Punt Saves").
 */
export function classifyStrategy(state: DraftState, overalls: number[]): string[] {
  const set = new Set(overalls);
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const seq = state.picks
    .filter((pk) => set.has(pk.overall) && !state.keepers?.[pk.overall])
    .sort((a, b) => a.overall - b.overall)
    .map((pk) => ({ round: pk.round, position: byId.get(pk.playerId)?.position ?? "" }));
  if (seq.length < 5) return [];

  if (state.config.sport !== "baseball") return outsideMock().classify(seq, state.config.slots);

  // SP/RP = pitcher, everything else hits (primary position).
  const isPitcher = (pos: string) => pos === "SP" || pos === "RP";
  const firstSpRound = seq.find((x) => x.position === "SP")?.round ?? Infinity;
  const rpCount = seq.filter((x) => x.position === "RP").length;

  const labels: string[] = [];
  if (seq.slice(0, 4).every((x) => !isPitcher(x.position))) labels.push("Hitters First");
  if (firstSpRound <= 3) labels.push("Ace Anchor");
  if (firstSpRound > 8) labels.push("Pitching Late");
  if (rpCount <= 1) labels.push("Punt Saves");
  return labels.length ? labels : ["Balanced"];
}

/**
 * Pick for Me in a live hosted room (DC10, Nov 22 2026): the first queued player still on the board whom the team on the
 * clock may draft, else the first of `best` (the room's best available, in its order) who may be. `allowed` is the
 * server's own pick rule for that team when the room has one; without it the board's roster legality decides. With
 * nobody allowed it falls back to the top of `best`, so the server's refusal says why.
 */
export function pickForMeChoice(state: DraftState, queue: readonly string[], best: readonly string[], allowed?: (playerId: string) => boolean): string | null {
  if (state.complete) return null;
  const available = new Set(state.available);
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const legal = allowed ? null : legalPositions(state, currentTeam(state));
  const ok = (id: string) => {
    if (!available.has(id)) return false;
    if (allowed) return allowed(id);
    const p = byId.get(id);
    return !!p && canPickPlayer(legal, p);
  };
  return queue.find(ok) ?? best.find(ok) ?? best[0] ?? null;
}

/** First queued player who is still on the board and legal for the team on
 *  the clock, or null when the queue has nobody usable (the room then falls
 *  back to the strategy assist). */
export function firstLegalQueued(state: DraftState, queue: readonly string[]): string | null {
  if (state.complete) return null;
  const available = new Set(state.available);
  const legal = legalPositions(state, currentTeam(state));
  for (const id of queue) {
    if (!available.has(id)) continue;
    const p = state.pool.find((x) => x.id === id);
    if (p && canPickPlayer(legal, p)) return id;
  }
  return null;
}
