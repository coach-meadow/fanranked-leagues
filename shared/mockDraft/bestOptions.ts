/**
 * Best Options (draft room overhaul, Nov 1 2026, board YourTurn): the players the room puts in front of you while you
 * are on the clock, each with a reason drawn from the draft itself. Pure.
 *
 *   - Best Pick: the first player in your queue who fits your roster; with nobody queued, the top-ranked player left
 *     who fits.
 *   - Best at a Need: the top-ranked player left who fills an open starting slot in the league's roster. Skipped when
 *     the league has no starting slots (every pick goes to the bench) or the sport has no seat model here.
 *   - Best Value: among the top players left who fit, the one the market takes furthest after his rank (ADP). Only in
 *     a room in redraft mode (a keeper or redraft league's draft): the market's ADP is a redraft signal, so a dynasty startup, whose pool carries it for the ADP column, never sets its
 *     many-season rank against it. Skipped without ADP too: the market must hold drafts for that season.
 *
 * A player sits on one card at most. Pick Impact ("+12 Roto Pts"), the finish it moves you to and the odds he is back
 * at your next pick need the league's scoring; they join with that hookup, and nothing here models categories.
 */
import { canPickPlayer, effectiveSlots, legalPositions, teamRoster } from "./engine";
import { baseballLineup, rosterEligibility, starterFiller } from "./roster";
import { lastOfTier, type TierIndex } from "./tiers";
import { positionsOf, type DraftState, type PoolPlayer, type SlotCounts } from "./types";
import { ordinal } from "../hosted/ordinal";

export type BestOptionKind = "pick" | "need" | "value";

/** Each card's tag, as the room prints it over the player. */
export const BEST_TAG: Record<BestOptionKind, string> = { pick: "Best Pick", need: "Best at a Need", value: "Best Value" };

export interface BestOption {
  kind: BestOptionKind;
  playerId: string;
  /** The board rank the room shows as Rk (a hosted pool's rank rides in `adp`). */
  rank: number | null;
  /** The starting slot he would take ("OF", "MI"), or null when he would go to the bench. */
  fills: string | null;
  /** Why, each part a short sentence from real data: "Queue #1", "Only Tier 4 1B left", "Ranked 33rd, going 41st on average". */
  why: string[];
  /** The compact card's few words: "Queue #1", "Fills OF", "Going 30th". */
  short: string;
}

export interface BestOptionsInput {
  state: DraftState;
  /** The team on the clock (yours). */
  teamIndex: number;
  /** Your queue, in order, as the room shows it (players still on the board). */
  queue: readonly string[];
  /** The room's tier index, for "Only Tier 4 1B left". */
  tiers?: TierIndex;
  /** Market ADP by player id; absent (or null for everyone) skips Best Value. */
  adpOf?: ((playerId: string) => number | null) | null;
}

/** Best Value's ADP from a hosted pool's market ADP (PoolPlayer.marketAdp), or null when no player carries one. */
export function marketAdpOf(pool: readonly PoolPlayer[]): ((playerId: string) => number | null) | null {
  const adp = new Map<string, number>();
  for (const p of pool) if (p.marketAdp != null && Number.isFinite(p.marketAdp)) adp.set(p.id, p.marketAdp);
  return adp.size ? (id) => adp.get(id) ?? null : null;
}

/** How deep Best Value looks: the top players left who fit. */
export const VALUE_SCAN = 15;

const rankOf = (p: PoolPlayer): number | null => p.adp ?? null;
const byRank = (a: PoolPlayer, b: PoolPlayer) => (rankOf(a) ?? Infinity) - (rankOf(b) ?? Infinity);

/** True when the roster has a starting slot to fill (anything but the bench). */
function hasStarters(slots: SlotCounts): boolean {
  return Object.entries(slots).some(([k, n]) => k !== "BN" && (n ?? 0) > 0);
}

export function bestOptions(x: BestOptionsInput): BestOption[] {
  const { state, teamIndex } = x;
  if (state.complete) return [];
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const open = new Set(state.available);
  const legal = legalPositions(state, teamIndex);
  const fits = (p: PoolPlayer) => canPickPlayer(legal, p) && p.position !== "PICK";
  // Ranked candidates: on the board, fit the roster, not on the IL (the room hides the IL by default; a queued IL
  // player still leads Best Pick, since the manager chose him).
  const ranked = state.available.map((id) => byId.get(id)).filter((p): p is PoolPlayer => !!p && fits(p) && !p.onIl).sort(byRank);

  const baseball = state.config.sport === "baseball";
  const slots = effectiveSlots(state, teamIndex) as SlotCounts;
  const elig = baseball ? rosterEligibility(teamRoster(state, teamIndex)) : [];
  const fillsOf = (p: PoolPlayer): string | null => {
    if (!baseball || !hasStarters(slots)) return null;
    const seat = baseballLineup([...elig, positionsOf(p)], slots).find((s) => s.player === elig.length);
    return seat && seat.slot !== "BN" ? seat.slot : null;
  };
  const tierLine = (p: PoolPlayer): string | null => {
    const last = x.tiers ? lastOfTier(state, p.id, x.tiers, open) : null;
    return last ? `Only Tier ${last.tier} ${last.position} left` : null;
  };
  const option = (kind: BestOptionKind, p: PoolPlayer, short: string, lead: string | null, extra: string | null = null): BestOption => ({
    kind, playerId: p.id, rank: rankOf(p), fills: fillsOf(p), short,
    why: [lead, extra, tierLine(p)].filter((s): s is string => !!s),
  });

  const out: BestOption[] = [];
  const used = new Set<string>();
  const take = (o: BestOption | null) => { if (o) { out.push(o); used.add(o.playerId); } };

  // Best Pick: queue first.
  const q = x.queue.findIndex((id) => { const p = byId.get(id); return !!p && open.has(id) && fits(p); });
  if (q >= 0) take(option("pick", byId.get(x.queue[q])!, `Queue #${q + 1}`, `Queue #${q + 1}`));
  else if (ranked[0]) take(option("pick", ranked[0], "Top Player Left", "Highest-ranked player left"));

  // Best at a Need: a starting slot still open.
  if (baseball && hasStarters(slots)) {
    const fillsStarter = starterFiller(elig, slots);
    const need = ranked.find((p) => !used.has(p.id) && fillsStarter(positionsOf(p)));
    if (need) { const fills = fillsOf(need); take(option("need", need, fills ? `Fills ${fills}` : "Open Slot", null, tierLine(need) ? null : "Highest-ranked player for an open slot")); }
  }

  // Best Value: the widest gap between his rank and where he goes on average, where the room reads the market.
  const adpOf = state.config.mode === "redraft" ? x.adpOf : null;
  if (adpOf) {
    let best: { p: PoolPlayer; rank: number; adp: number } | null = null;
    for (const p of ranked.slice(0, VALUE_SCAN)) {
      const rank = rankOf(p);
      const raw = adpOf(p.id);
      if (used.has(p.id) || rank == null || raw == null || !Number.isFinite(raw)) continue;
      const adp = Math.round(raw);
      if (adp - rank >= 1 && (!best || adp - rank > best.adp - best.rank)) best = { p, rank, adp };
    }
    if (best) take(option("value", best.p, `Going ${ordinal(best.adp)}`, `Ranked ${ordinal(best.rank)}, going ${ordinal(best.adp)} on average`));
  }
  return out;
}
