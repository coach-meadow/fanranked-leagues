/** Taking a pick back: the last pick undone, and a finished draft reopened with its rosters. */
import { and, desc, eq, ne } from "drizzle-orm";
import { finishedDraftUndoProblem } from "../../shared/hosted/commishMenu";
import { hostedRosters } from "../../shared/models/hostedRosters";
import {
  hostedDrafts, hostedDraftSelections, hostedLeagueAudit, type HostedDraft, type HostedDraftSelection,
  hostedLeagues as hostedLeaguesForRules,
} from "../../shared/models/hostedLeagues";
import { notifyDraftLifecycleTx } from "./notifyEvents";
import { draftOptionsOf, filledAtPick, isOfflineDraft, owedPicksOf, undoTargetOf } from "./draftMath";
import { saveDraftOptions } from "./draftOptions";
import { transitionLeagueState } from "./seasonEngine";
import type { HostedDb } from "./core/db";
import { err } from "./core/errors";
import { loadDraft, appendEvent } from "./draftEvents";
import { ownerForPick } from "./draftPickOwners";
import { moveToPick } from "./draftMoves";

/** Why a pick whose player has left the team that drafted him cannot be undone or corrected (SD3, PD3). */
export const PICK_PLAYER_MOVED = "That pick's player is no longer on the team that drafted him (a trade or a drop since the draft), so the pick cannot be taken back or changed.";

/**
 * Undo after a Playoff Draft or Long Ball draft completed. The rosters were already filled
 * from the board and the league opened, so the undone player comes off his team's roster (and his draft
 * stint goes), the league goes back to drafting for the rest of the draft (WP8: it read predraft before the state
 * existed), and a mark (rostersStale in the draft options) tells ensureRostersFromDraft to fill the rosters again when
 * the draft completes again.
 *
 * Dynasty, keeper and redraft: the undone pick's roster row, contract, stint and ledger entry
 * come off (unfillDraftPick), so the player is free while the draft is open again, and `refillFrom` tells
 * ensureDynastyRosters to fill only the re-made picks when it completes again (its draft_filled mark stays, so a
 * player dropped since the draft is never put back). A startup or rookie draft puts the league back to drafting.
 */
export async function reopenDraftRosters(tx: HostedDb, draft: HostedDraft, undone: { franchiseId: string; playerId: string; pickNo: number }, actorUserId: string) {
  const [league] = await tx.select({ id: hostedLeaguesForRules.id, kind: hostedLeaguesForRules.kind, state: hostedLeaguesForRules.state, seasonYear: hostedLeaguesForRules.seasonYear }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  if (!league) return;
  if (!league.kind || league.kind === "dynasty") {
    const { unfillDraftPick } = await import("./rosterEngine");
    const removed = await unfillDraftPick(tx, league, undone);
    // SD3: the player has left the team that drafted him (a trade or a drop since): reopening the pick would hand the
    // team a second player for it, so the whole undo rolls back.
    if (!removed) throw err("player_moved", PICK_PLAYER_MOVED);
    await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId, action: "draft_reopened", payload: { draftId: draft.id, pickNo: undone.pickNo, playerId: undone.playerId, rosterRemoved: removed } });
    const prev = draftOptionsOf(draft).refillFrom;
    await saveDraftOptions(tx, draft.id, { rostersStale: true, refillFrom: prev != null ? Math.min(prev, undone.pickNo) : undone.pickNo });
    if (league.state === "in_season" && draft.type !== "supplemental" && draft.type !== "reserve") await transitionLeagueState(tx, draft.leagueId, "drafting", actorUserId);
    return;
  }
  if (league.kind !== "playoff_draft" && league.kind !== "long_ball") return;
  const gone = await tx.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, draft.leagueId), eq(hostedRosters.franchiseId, undone.franchiseId), eq(hostedRosters.playerId, undone.playerId))).returning({ id: hostedRosters.id });
  if (!gone.length) throw err("player_moved", PICK_PLAYER_MOVED);
  const { forgetDraftStint } = await import("./rosterHistory");
  await forgetDraftStint(tx, { leagueId: draft.leagueId, franchiseId: undone.franchiseId, playerId: undone.playerId });
  await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId, action: "draft_reopened", payload: { draftId: draft.id, pickNo: undone.pickNo, playerId: undone.playerId } });
  await saveDraftOptions(tx, draft.id, { rostersStale: true });
  if (league.state === "in_season") await transitionLeagueState(tx, draft.leagueId, "drafting", actorUserId);
}

/**
 * Undo of a pick that went onto its team's roster as it was made (rosterFillFrom, Dec 11 2026), while the draft is open:
 * the roster row and its stint come off (unfillDraftPick). A player traded or dropped since refuses the undo, as SD3 does.
 */
async function unfillPickRoster(tx: HostedDb, draft: HostedDraft, pick: { franchiseId: string; playerId: string; pickNo: number }): Promise<void> {
  if (!filledAtPick(draftOptionsOf(draft), Number(pick.pickNo)) || String(pick.playerId).startsWith("forfeit:")) return;
  const [league] = await tx.select({ id: hostedLeaguesForRules.id, seasonYear: hostedLeaguesForRules.seasonYear }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  if (!league) return;
  const { unfillDraftPick } = await import("./rosterEngine");
  if (!(await unfillDraftPick(tx, league, pick))) throw err("player_moved", PICK_PLAYER_MOVED);
}

/** A reopened draft (rostersStale): picks before the lowest one taken back are still on rosters from the first fill. */
export function rostersFilledFor(draft: HostedDraft, pickNo: number): boolean {
  const o = draftOptionsOf(draft);
  return !!o.rostersStale && pickNo < (o.refillFrom ?? Infinity);
}

/** What Undo answers when the pick the commissioner named is no longer the last one (DC7); the app's Undo says the same. */
export const UNDO_MOVED_MESSAGE = "The last pick changed. Refreshing.";

/** What Undo may name: the pick number the commissioner saw as the last pick (DC7). */
export interface UndoTarget { pickNo?: number | null }

/** Undo of a named pick (DC7): refused, inside the undo's own transaction, when another pick has become the last one. */
export function assertUndoTarget(lastPickNo: number, target: UndoTarget): void {
  if (target.pickNo != null && Number(lastPickNo) !== target.pickNo) throw err("stale_undo", UNDO_MOVED_MESSAGE);
}

/** PD4: Undo on a finished draft is refused once its season has moved past it (finishedDraftUndoProblem); both engines ask. */
export async function assertFinishedUndoOpen(tx: HostedDb, draft: HostedDraft, nowMs: number): Promise<void> {
  if (draft.status !== "complete") return;
  const [league] = await tx.select({ kind: hostedLeaguesForRules.kind, mode: hostedLeaguesForRules.mode, seasonYear: hostedLeaguesForRules.seasonYear, settings: hostedLeaguesForRules.settings })
    .from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  const problem = finishedDraftUndoProblem(draft, league, nowMs);
  if (problem) throw err("undo_closed", problem);
}

/** God mode: remove the most recent selection and put that pick back on the clock. */
export async function undoLastPick(db: HostedDb, draftId: string, actorUserId: string, nowMs: number, target: UndoTarget = {}) {
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, draftId);
    if (draft.status !== "active" && draft.status !== "paused" && draft.status !== "complete") {
      throw err("bad_state", `cannot undo from ${draft.status}`);
    }
    await assertFinishedUndoOpen(tx, draft, nowMs);
    // Keeper slots are not picks: undo walks past them (they are changed by re-declaring before the draft).
    const skips = !!draftOptionsOf(draft).skipOnExpiry;
    const [last] = skips
      ? [undoTargetOf(await tx.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draftId)) as HostedDraftSelection[], draft)]
      : await tx
        .select()
        .from(hostedDraftSelections)
        .where(and(eq(hostedDraftSelections.draftId, draftId), ne(hostedDraftSelections.madeBy, "keeper")))
        .orderBy(desc(hostedDraftSelections.pickNo))
        .limit(1);
    if (!last) throw err("nothing_to_undo", "no selections exist");
    assertUndoTarget(last.pickNo, target);
    await tx.delete(hostedDraftSelections).where(eq(hostedDraftSelections.id, last.id));
    // The selection's id and team ride along (draft room overhaul #8): a room takes exactly that row off its board.
    await appendEvent(tx, draftId, "undo", { pickNo: last.pickNo, playerId: last.playerId, by: actorUserId, selectionId: last.id, franchiseId: last.franchiseId });
    await tx.insert(hostedLeagueAudit).values({
      leagueId: draft.leagueId, actorUserId, action: "draft_undo_pick",
      payload: { draftId, pickNo: last.pickNo, playerId: last.playerId },
    });
    // A pick made from the owed list (Skip the Pick) is owed again, and while the draft runs the clock carries on where it is.
    const owed = owedPicksOf(draft);
    const { owedMade = [] } = draftOptionsOf(draft);
    if (owedMade.includes(last.pickNo)) {
      const rest = owedMade.filter((n) => n !== last.pickNo);
      await saveDraftOptions(tx, draftId, { owedPicks: [...owed, last.pickNo].sort((a, b) => a - b), owedMade: rest.length ? rest : undefined });
      await appendEvent(tx, draftId, "owed_picks", { pickNo: last.pickNo, reason: "undo" });
      if (draft.status !== "complete") {
        if (rostersFilledFor(draft, last.pickNo)) await reopenDraftRosters(tx, draft, last, actorUserId);
        else await unfillPickRoster(tx, draft, last);
        return { completed: false as const, onClock: (await ownerForPick(tx, draft, draft.currentPickNo as number)).franchiseId, deadline: draft.currentPickDeadline };
      }
    } else if (owed.some((n) => n > last.pickNo)) {
      // Going back past a skipped pick brings it up on the clock again, in order.
      const rest = owed.filter((n) => n < last.pickNo);
      await saveDraftOptions(tx, draftId, { owedPicks: rest.length ? rest : undefined });
    }
    // Reopen that pick (also un-completes a completed draft).
    const wasComplete = draft.status === "complete";
    if (wasComplete) {
      await tx
        .update(hostedDrafts)
        .set({ status: "active", completedAt: null, updatedAt: new Date(nowMs) })
        .where(eq(hostedDrafts.id, draftId));
      await reopenDraftRosters(tx, draft, last, actorUserId);
      // DRAFT-6: every seated manager hears the finished draft is open again (keyed on the pick, so each reopen says so once).
      await notifyDraftLifecycleTx(tx, draft, "draft_reopened", { nowMs, actorUserId, key: last.pickNo, extra: { pickNo: last.pickNo } });
    } else if (rostersFilledFor(draft, last.pickNo)) {
      // A second undo while reopened: this pick also filled a roster at the first completion.
      await reopenDraftRosters(tx, draft, last, actorUserId);
    } else {
      await unfillPickRoster(tx, draft, last);
    }
    // The reopened pick waits for a person even when its team drafts from the queue on the clock.
    // An offline board can have gaps (picks entered out of order), so its pointer goes back to the first open pick.
    // A paused draft keeps its clock stopped: the pick waits for the resume, which starts its clock and tells its team.
    return moveToPick(tx, { ...draft, status: "active" }, isOfflineDraft(draft) ? 1 : last.pickNo, nowMs, { noInstant: true, held: draft.status === "paused" });
  });
}
