/** A pick traded while its draft runs: the clock given to its new owner, and the open rooms told. */
import { and, eq, inArray } from "drizzle-orm";
import { hostedDrafts } from "../../shared/models/hostedLeagues";
import type { HostedDb } from "./core/db";
import { ownerForPick, pickRowsFor } from "./draftPickOwners";
import { appendEvent } from "./draftEvents";
import { enqueueClockNotifications } from "./draftClock";

/**
 * A pick that changed hands while it was on the clock: the new owner is on the clock
 * now, so the pending on-the-clock and warning notices move to them and the room hears about it.
 * Called by the trade engine after pick rows move; a no-op when no active draft has one of them up.
 */
export async function reassignClockAfterPickTrade(tx: HostedDb, leagueId: string, pickIds: string[], nowMs: number) {
  if (!pickIds.length) return { moved: 0 };
  const drafts = await tx.select().from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, leagueId), eq(hostedDrafts.status, "active")));
  let moved = 0;
  for (const draft of drafts) {
    if (draft.currentPickNo == null || !draft.currentPickDeadline) continue;
    const owner = await ownerForPick(tx, draft, draft.currentPickNo);
    if (!owner.pickId || !pickIds.includes(owner.pickId)) continue;
    const deadline = new Date(draft.currentPickDeadline);
    await appendEvent(tx, draft.id, "pick_reassigned", { pickNo: draft.currentPickNo, franchiseId: owner.franchiseId, originalFranchiseId: owner.originalFranchiseId, deadline: deadline.toISOString() });
    await enqueueClockNotifications(tx, draft, owner.franchiseId, draft.currentPickNo, deadline, nowMs);
    moved++;
  }
  return { moved };
}

/**
 * In-room pick trades (draft room overhaul #12, Nov 2 2026): a trade, or its reversal, that moved pick rows of a draft
 * still to come or under way tells that draft's rooms with `picks_traded`, naming the overall picks that changed hands,
 * so the board, the status band and "your next pick" show the new owner without a reload. Before, a room heard only
 * when the pick on the clock moved (pick_reassigned, above), so a trade before the start showed at the next refresh.
 * Called by the trade engine after the pick rows move, in the same transaction.
 */
export async function announcePicksTraded(tx: HostedDb, leagueId: string, pickIds: string[]): Promise<{ drafts: number }> {
  if (!pickIds.length) return { drafts: 0 };
  const moved = new Set(pickIds);
  const drafts = await tx.select().from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, leagueId), inArray(hostedDrafts.status, ["scheduled", "active", "paused"])));
  let told = 0;
  for (const draft of drafts) {
    const rows = await pickRowsFor(tx, draft);
    const pickNos = Object.entries(rows).filter(([, row]) => moved.has(row.pickId)).map(([pn]) => Number(pn)).sort((a, b) => a - b);
    if (!pickNos.length) continue;
    await appendEvent(tx, draft.id, "picks_traded", { pickNos });
    told++;
  }
  return { drafts: told };
}
