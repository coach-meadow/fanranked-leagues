/**
 * Rosters before and after a deal as the trade screens seat them: who changes teams, who leaves, and who would start
 * in the league's lineup slots (server/hosted/tradePage.ts, tradeRoster.ts). The builder's "What Changes for You"
 * line sums that once used these went with the trade flow respec.
 */
import {
  assignSlots, isCustomSlotKey, isScoringSlot, isSlotKey, hasSlots, STANDARD_SLOTS,
  type CustomSlot, type RosterSlots, type SlotKey, type SlotPlayer,
} from "./rosterSlots";

export interface ImpactAsset { kind: string; playerId?: string; from: string; to: string }

/** Rosters after a deal: traded players change teams and land on the bench, dropped players leave. */
export function applyMoves<R extends { franchiseId: string; playerId: string; slot: string | null }>(rows: R[], assets: ImpactAsset[]): R[] {
  const dropped = new Set(assets.filter((a) => a.kind === "drop").map((a) => a.playerId));
  const to = new Map(assets.filter((a) => a.kind === "player" && a.playerId).map((a) => [a.playerId!, a.to]));
  return rows.filter((r) => !dropped.has(r.playerId)).map((r) => (to.has(r.playerId) ? { ...r, franchiseId: to.get(r.playerId)!, slot: "bench" } : r));
}

/** A stored roster row as a SlotPlayer: one parked on the IL, the 60-day IL, in the minors, NA or TAXI stays parked; a starting slot holds; anything else seats itself. */
export function slotPlayerOf(r: { playerId: string; slot: string | null; positions?: readonly string[] | null }): SlotPlayer {
  const s = String(r.slot ?? "");
  const il = s === "il" || s === "IR"; const il60 = s === "il60" || s === "IR60"; const minors = s === "minors" || s === "MiLB";
  // NA and TAXI hold their spot the same way: a parked player stays parked in the preview. So does the 60-day IL.
  return { id: r.playerId, positions: r.positions ?? [], parked: il ? "IR" : il60 ? "IR60" : minors ? "MiLB" : isSlotKey(s) || isCustomSlotKey(s) ? s : null, onIl: il, onIl60: il60, inMinors: minors, prospect: false, notActive: s === "NA", taxiOk: s === "TAXI" };
}

/** The lineup slots the trade screens seat a roster into: the league's own roster slots, else the standard shape. */
export function tradeLineupSlots(settings: any): RosterSlots {
  return settings?.roster?.slots && hasSlots(settings.roster.slots) ? settings.roster.slots : STANDARD_SLOTS;
}

/** Who starts for one team: playerId to the scoring slot he fills. Bench and reserve spots never count. */
export function startersOf(rows: { franchiseId: string; playerId: string; slot: string | null; positions?: readonly string[] | null }[], franchiseId: string, slots: RosterSlots, custom: readonly CustomSlot[] = []): Map<string, SlotKey> {
  const seat = assignSlots(rows.filter((r) => r.franchiseId === franchiseId).map(slotPlayerOf), slots, custom).slotOf;
  return new Map(Object.entries(seat).filter(([, s]) => isScoringSlot(s, custom)) as [string, SlotKey][]);
}
