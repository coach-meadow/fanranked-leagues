/** Two teams trading places in a draft's order. */
import { and, eq, gt } from "drizzle-orm";
import {
  hostedDrafts, hostedDraftSelections, hostedLeagueAudit, type HostedDraft, hostedLeagues as hostedLeaguesForRules,
} from "../../shared/models/hostedLeagues";
import { notifySeatSwapTx } from "./notifyEvents";
import { franchiseForDraftPick, draftStarting, DRAFT_STARTING_MESSAGE, orderDrawWaits } from "./draftMath";
import { followStartupOrder } from "./draftOptions";
import { refreshSlotNumbers } from "./picks";
import type { HostedDb } from "./core/db";
import { err } from "./core/errors";
import { loadDraft, appendEvent } from "./draftEvents";
import { ownerForPick } from "./draftPickOwners";
import { enqueueClockNotifications } from "./draftClock";

export const SEAT_SWAP_MID_ROUND = "One of these teams has picked this round and the other has not, so a swap now would give one team two picks this round and the other none. Swap them when the round ends.";

/**
 * Would swapping these two seats now hand one team a second pick in a round (SD1)? Pick rows are keyed by team and
 * round, so a round in which exactly one of the two seats has a selection would have its used row picked again after
 * the swap, and the other team's row never. Counted by seat (the team the order gives the pick), never by the team on
 * the selection, which a traded pick changes. Only the round on the clock and later ones count: every pick before it
 * is made or passed, and an offline board can hold picks entered out of order further on.
 */
async function swapSplitsRound(tx: HostedDb, draft: HostedDraft, franchiseA: string, franchiseB: string): Promise<boolean> {
  const n = ((draft.draftOrder as string[]) ?? []).length;
  if (draft.currentPickNo == null || !n) return false;
  const from = (Math.ceil(Number(draft.currentPickNo) / n) - 1) * n;
  const rows: { pickNo: number }[] = await tx.select({ pickNo: hostedDraftSelections.pickNo }).from(hostedDraftSelections)
    .where(and(eq(hostedDraftSelections.draftId, draft.id), gt(hostedDraftSelections.pickNo, from)));
  const seatsByRound = new Map<number, Set<string>>();
  for (const r of rows) {
    const seat = franchiseForDraftPick(Number(r.pickNo), draft);
    if (seat !== franchiseA && seat !== franchiseB) continue;
    const round = Math.ceil(Number(r.pickNo) / n);
    seatsByRound.set(round, (seatsByRound.get(round) ?? new Set()).add(seat));
  }
  return Array.from(seatsByRound.values()).some((s) => s.size === 1);
}

/** God mode: swap two franchises' positions in the round-1 draft order. */
export async function swapDraftSeats(
  db: HostedDb,
  draftId: string,
  franchiseA: string,
  franchiseB: string,
  actorUserId: string,
  nowMs: number,
) {
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, draftId);
    // WP8 8.4: a finished board's order is its record; a swap only makes sense before or during the draft.
    if (!["scheduled", "active", "paused"].includes(String(draft.status))) throw err("bad_state", "Seats can only be swapped while the draft is scheduled or under way.");
    // DS12: protected picks and swap rights settle on the order a starting draft starts with.
    if (draftStarting(draft, nowMs)) throw err("bad_state", DRAFT_STARTING_MESSAGE);
    const order = [...(draft.draftOrder as string[])];
    const ia = order.indexOf(franchiseA);
    const ib = order.indexOf(franchiseB);
    if (ia === -1 || ib === -1) throw err("bad_franchise", "franchise not in draft order");
    // Keepers sit at fixed pick numbers (DR14): after a swap those picks would belong to the other team.
    const [keeperSeat] = await tx.select({ id: hostedDraftSelections.id }).from(hostedDraftSelections)
      .where(and(eq(hostedDraftSelections.draftId, draftId), eq(hostedDraftSelections.madeBy, "keeper"))).limit(1);
    if (keeperSeat) throw err("bad_state", "Seats cannot be swapped once keepers fill their picks.");
    if (await swapSplitsRound(tx, draft, franchiseA, franchiseB)) throw err("bad_state", SEAT_SWAP_MID_ROUND);
    [order[ia], order[ib]] = [order[ib], order[ia]];
    await tx
      .update(hostedDrafts)
      .set({ draftOrder: order, updatedAt: new Date(nowMs) })
      .where(eq(hostedDrafts.id, draftId));
    // The season's pick rows follow the new seats (DR14), as every order tool's write does.
    const [lg] = await tx.select({ seasonYear: hostedLeaguesForRules.seasonYear }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
    if (lg) await refreshSlotNumbers(tx, { ...draft, draftOrder: order }, Number(lg.seasonYear));
    await appendEvent(tx, draftId, "seat_reassigned", { franchiseA, franchiseB, by: actorUserId });
    // SW1: before the start, the MiLB draft made with this startup draft swaps the same seats.
    if (draft.status === "scheduled") for (const id of await followStartupOrder(tx, draft, draft.draftOrder as string[], order, nowMs)) await appendEvent(tx, id, "seat_reassigned", { franchiseA, franchiseB, by: actorUserId });
    await tx.insert(hostedLeagueAudit).values({
      leagueId: draft.leagueId, actorUserId, action: "draft_swap_seats",
      payload: { draftId, franchiseA, franchiseB },
    });
    // Both managers hear their new slot; a swap that changes who is on the clock moves the clock notices too. Not while
    // the random order still waits for its draw: the seats are not slots yet, so "you now pick 3rd" would be wrong.
    if (!orderDrawWaits(draft)) await notifySeatSwapTx(tx, { ...draft, draftOrder: order }, franchiseA, franchiseB, nowMs);
    if (draft.status === "active" && draft.currentPickNo != null && draft.currentPickDeadline) {
      const before = await ownerForPick(tx, draft, draft.currentPickNo);
      const after = await ownerForPick(tx, { ...draft, draftOrder: order }, draft.currentPickNo);
      if (after.franchiseId !== before.franchiseId) await enqueueClockNotifications(tx, { ...draft, draftOrder: order }, after.franchiseId, draft.currentPickNo, new Date(draft.currentPickDeadline), nowMs);
    }
    return { order };
  });
}
