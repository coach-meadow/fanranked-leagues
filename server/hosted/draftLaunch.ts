/**
 * What happens when a scheduled draft starts (WP4 4.7): the startup draft's keeper cut first, then a MiLB or
 * MLB-only draft's minors list rebuilt (X09), then the start itself (startAnyDraft: the auction engine for an
 * auction, the snake engine otherwise). One entry for every caller that starts a draft (the Start button, the
 * clock worker, the first offline pick), so a keeper league releases its non-keepers the moment the draft is
 * really under way, never when it was merely scheduled.
 *
 * Lives beside the two engines rather than inside startAnyDraft because keeperCuts reaches auctionEngine through
 * rollover and rosterEngine; auctionEngine importing it back would be a cycle.
 */
import { eq } from "drizzle-orm";
import { hostedDraftsV2 } from "../../shared/models/hostedDraftsV2";
import { hostedDrafts } from "../../shared/models/hostedLeagues";
import type { HostedDb } from "./core/db";
import { startAnyDraft, auctionOn } from "./auctionEngine";
import { cutKeepersForDraftStart } from "./keeperCuts";
import { refreshMinorsPools, settleStartupPoolAtStart } from "./draftSetup";
import { clearDraftStartErrorAfterStart } from "./draftStart";
import { clearDraftStarting, drawPendingOrder, markDraftStarting, settleSlotConditionsAtStart } from "./draftOrder";

/** Is this draft an auction (only knowable once migration 0067's columns exist)? */
export async function isAuctionDraft(db: HostedDb, draftId: string): Promise<boolean> {
  if (!(await auctionOn(db))) return false;
  const [row] = await (db as any).select({ format: hostedDraftsV2.format }).from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draftId));
  return row?.format === "auction";
}

/**
 * Cut the keepers (once per season), rebuild a MiLB or MLB-only draft's minors list from player status now (X09:
 * after the cut, so a minors-eligible player nobody kept is counted), then start the draft. `actorUserId` is who
 * the cut is recorded under. A failed rebuild never stops a start: the list frozen when the draft was made stands. A
 * start that went through clears the league's failed-start record (DRAFT-8).
 */
export async function launchDraft(db: HostedDb, draftId: string, actorUserId: string, nowMs: number) {
  await prepareDraftStart(db, draftId, actorUserId, nowMs);
  // A start that fails (too few claimed seats, an empty pool) leaves the draft scheduled: its starting mark lifts (DS12).
  const started = await startAnyDraft(db, draftId, nowMs).catch(async (e: unknown) => { await clearDraftStarting(db, draftId).catch(() => undefined); throw e; });
  // DRAFT-8: a start that went through (Start Now after a failed scheduled start, for one) drops the failure record.
  await clearDraftStartErrorAfterStart(db, draftId, nowMs).catch((e: unknown) => console.warn("[hosted] draftStart.error clear:", e instanceof Error ? e.message : e));
  return started;
}

/**
 * Every step before the start itself, for each path that starts a draft (launchDraft, Run Automated Draft, the first
 * offline entry; DR11): the keeper cut, the minors list, a random order still waiting for a full league, then protected
 * picks and swap rights on the order the draft starts with (DR7). Each step acts only on a scheduled draft. The draft is
 * marked as starting first (DS12), so no order tool, lottery or settings save changes the order between these steps
 * and the start; a step that throws lifts the mark.
 */
export async function prepareDraftStart(db: HostedDb, draftId: string, actorUserId: string, nowMs: number): Promise<void> {
  await markDraftStarting(db, draftId, nowMs);
  try {
    await cutKeepersForDraftStart(db, draftId, actorUserId, nowMs, { auction: await isAuctionDraft(db, draftId) });
    // DS4: a startup draft in a league that holds players by now drafts from the unrostered pool.
    await settleStartupPoolAtStart(db, draftId).catch((e: unknown) => console.warn("[hosted] startup pool at start:", e instanceof Error ? e.message : e));
    await refreshMinorsPools(db, draftId).catch((e: unknown) => console.warn("[hosted] minors pool refresh:", e instanceof Error ? e.message : e));
    // A random order still waiting for a full league is drawn now: the draft is starting with teams open.
    await drawPendingOrder(db, draftId, nowMs, "start");
    await settleSlotConditionsAtStart(db, draftId, actorUserId, nowMs).catch((e: unknown) => console.warn("[hosted] pick conditions at start:", e instanceof Error ? e.message : e));
  } catch (e) {
    await clearDraftStarting(db, draftId).catch(() => undefined);
    throw e;
  }
}

/** Start a draft that is still scheduled, through launchDraft; a draft already under way is left as it is. */
export async function launchIfScheduled(db: HostedDb, draftId: string, actorUserId: string, nowMs: number): Promise<void> {
  const [row] = await (db as any).select({ status: hostedDrafts.status }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
  if (row?.status === "scheduled") await launchDraft(db, draftId, actorUserId, nowMs);
}
