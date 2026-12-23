/**
 * Future picks priced from projected standings (dynasty build plan 6.2).
 * A pick's slot (early, mid, late) follows where its ORIGINAL team sits in
 * the standings today: the worst team's first-rounder is an early pick, the
 * leader's is late. Pure; the server feeds the standings.
 */
import type { PickSlot, PickCurve } from "../constants/pickValues";
import { DEFAULT_PICK_CURVE } from "../constants/pickValues";
import { pickValue } from "./tradeValue";

/** Slot from a team's projected draft position (1 = first pick) among `teams`. */
export function projectedSlot(position: number | null, teams: number): PickSlot {
  if (position == null || teams <= 0) return "mid";
  // Thirds rounded up so a small league still has an early pick (2 teams: 1 early, 2 mid).
  if (position <= Math.ceil(teams / 3)) return "early";
  if (position <= Math.ceil((2 * teams) / 3)) return "mid";
  return "late";
}

export interface PickLike { id: string; season: number; round: number; originalFranchiseId: string; currentFranchiseId: string; used?: boolean; slotNo?: number | null }
export interface ProjectedPick { id: string; season: number; round: number; originalFranchiseId: string; currentFranchiseId: string; position: number | null; slot: PickSlot; rank: number; value: number; lo: number; hi: number }

/**
 * Price every pick. `rankedBestFirst` is today's standings; the draft order
 * is its reverse, so the last team drafts first.
 */
export function projectPickValues(picks: PickLike[], rankedBestFirst: string[], teams: number, now: Date = new Date(), curve: PickCurve = DEFAULT_PICK_CURVE): ProjectedPick[] {
  const order = [...rankedBestFirst].reverse();
  const n = order.length || teams;
  return picks.map((p) => {
    const idx = order.indexOf(p.originalFranchiseId);
    // Trade engine plan 1.3: once the order is set the real slot of the pick wins over the projection.
    const position = p.slotNo != null ? Number(p.slotNo) : idx >= 0 ? idx + 1 : null;
    const slot = projectedSlot(position, n);
    const v = pickValue(Number(p.season), Number(p.round), teams, slot, now, curve);
    return { id: p.id, season: Number(p.season), round: Number(p.round), originalFranchiseId: p.originalFranchiseId, currentFranchiseId: p.currentFranchiseId, position, slot, rank: v.rank, value: v.value, lo: v.lo, hi: v.hi };
  });
}
