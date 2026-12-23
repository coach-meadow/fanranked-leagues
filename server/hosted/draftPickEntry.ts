/** An offline draft's results, one pick at a time into any slot. */
import { and, eq } from "drizzle-orm";
import { hostedDrafts, hostedDraftSelections, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { teamOut } from "@shared/hosted/draftRun";
import { draftOptionsOf, isOfflineDraft } from "./draftMath";
import { filledNow } from "./draftRun";
import type { HostedDb } from "./core/db";
import { err } from "./core/errors";
import { spotFitBefore, draftablePlayer, checkedSpot } from "./draftPicks";
import { loadDraft, appendEvent } from "./draftEvents";
import { totalPicksOf, ownerForPick } from "./draftPickOwners";
import { rostersFilledFor, reopenDraftRosters } from "./draftUndo";
import { recordSelection, moveToPick } from "./draftMoves";

export interface OfflinePickInput {
  draftId: string;
  /** The overall pick number of the slot the commissioner chose. */
  pickNo: number;
  playerId: string;
  actorUserId: string;
  /** Route layer's pool membership check (FR-DFT-6). */
  isInPool?: (playerId: string) => boolean;
  /** A slot that already holds a player: true swaps him out, otherwise the call is refused. */
  replace?: boolean;
  /** Into a Roster Spot (Draft Setup): the open spot the player goes to, as in a pick made in the room. */
  slot?: string | null;
}

/**
 * The commissioner writes one result of a draft held elsewhere into any open slot, in any order. The slot's
 * current owner gets the player (a traded pick goes to the team that holds it), through the same selection
 * write, pick_made event and pick-row stamp as a pick made in the room. The first entry starts the draft
 * (keepers fill their slots then); the draft's pointer always sits on the first open pick, and the draft
 * completes when the last open slot is filled.
 */
export async function enterPickAt(db: HostedDb, input: OfflinePickInput, nowMs: number) {
  const [pre] = await db.select({ id: hostedDrafts.id, mode: hostedDrafts.mode, status: hostedDrafts.status }).from(hostedDrafts).where(eq(hostedDrafts.id, input.draftId));
  if (!pre) throw err("not_found", "draft not found");
  if (!isOfflineDraft(pre)) throw err("not_offline", "Picks go into a chosen slot only in an offline draft. In a live or slow draft, make the pick on the clock.");
  // The first entry starts the draft as every other start does (DR11): the keeper cut and a waiting random order first.
  if (pre.status === "scheduled") await (await import("./draftLaunch")).launchIfScheduled(db, input.draftId, input.actorUserId, nowMs);
  const fit = await spotFitBefore(db, input.draftId, input.playerId, input.slot);
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, input.draftId);
    if (draft.status === "complete") throw err("bad_state", "The draft is complete. Undo picks to change it.");
    if (draft.status !== "active") throw err("bad_state", `draft is ${draft.status}`);
    const total = totalPicksOf(draft);
    if (!Number.isInteger(input.pickNo) || input.pickNo < 1 || input.pickNo > total) throw err("bad_request", `Pick must be 1 to ${total}.`);
    const owner = await ownerForPick(tx, draft, input.pickNo);
    const [existing] = await tx.select().from(hostedDraftSelections).where(and(eq(hostedDraftSelections.draftId, draft.id), eq(hostedDraftSelections.pickNo, input.pickNo)));
    if (existing) {
      if (existing.madeBy === "keeper") throw err("slot_filled", "That pick holds a keeper.");
      if (existing.playerId === input.playerId) return { replayed: true as const, selection: existing, advance: null };
      if (!input.replace) throw err("slot_filled", `Pick ${input.pickNo} already has a player. Clear it or replace him.`);
      await tx.delete(hostedDraftSelections).where(eq(hostedDraftSelections.id, existing.id));
      // PD3: a board reopened by Undo already filled rosters for this pick: the old player comes off, and the refill on the
      // next completion starts from this pick, so the new one is seated.
      if (rostersFilledFor(draft, input.pickNo)) await reopenDraftRosters(tx, draft, { franchiseId: existing.franchiseId, playerId: existing.playerId, pickNo: input.pickNo }, input.actorUserId);
      await appendEvent(tx, draft.id, "undo", { pickNo: input.pickNo, playerId: existing.playerId, by: input.actorUserId, replaced: true });
    }
    // Draft Setup's run rules hold offline too: a team that passed or whose roster is full makes no more picks.
    const out = teamOut(draftOptionsOf(draft), owner.franchiseId, await filledNow(tx, draft));
    if (out) throw err("team_out", out === "passed" ? "That team passed and is out of the draft. Put it back in first." : "That team's roster is full, so its picks are skipped.");
    const playerId = await draftablePlayer(tx, draft, owner.franchiseId, input.playerId, input.isInPool);
    const slot = await checkedSpot(tx, draft, owner.franchiseId, input.slot, fit);
    const selection = await recordSelection(tx, draft, owner, input.pickNo, playerId, "commissioner", input.actorUserId, slot);
    await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId: input.actorUserId, action: "draft_offline_pick", payload: { draftId: draft.id, pickNo: input.pickNo, playerId, franchiseId: owner.franchiseId, replaced: existing?.playerId ?? null } });
    // Only filling the first open pick moves the pointer; a later slot leaves it where it is.
    const advance = draft.currentPickNo === input.pickNo ? await moveToPick(tx, draft, input.pickNo + 1, nowMs) : null;
    return { replayed: false as const, selection, advance };
  });
}

/** Take a pick entered by mistake back off an offline board; the pointer returns to the first open pick. */
export async function clearPickAt(db: HostedDb, input: { draftId: string; pickNo: number; actorUserId: string }, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, input.draftId);
    if (!isOfflineDraft(draft)) throw err("not_offline", "Clearing a chosen pick is for offline drafts. Use Undo in a live or slow draft.");
    if (draft.status === "complete") throw err("bad_state", "The draft is complete. Use Undo to reopen it.");
    if (draft.status !== "active") throw err("bad_state", `draft is ${draft.status}`);
    const [existing] = await tx.select().from(hostedDraftSelections).where(and(eq(hostedDraftSelections.draftId, draft.id), eq(hostedDraftSelections.pickNo, Number(input.pickNo))));
    if (!existing) throw err("nothing_to_undo", `Pick ${input.pickNo} is already open.`);
    if (existing.madeBy === "keeper") throw err("slot_filled", "That pick holds a keeper.");
    await tx.delete(hostedDraftSelections).where(eq(hostedDraftSelections.id, existing.id));
    // PD3: as a replace does, a pick that filled a roster at the first completion takes its player back off.
    if (rostersFilledFor(draft, Number(existing.pickNo))) await reopenDraftRosters(tx, draft, { franchiseId: existing.franchiseId, playerId: existing.playerId, pickNo: Number(existing.pickNo) }, input.actorUserId);
    await appendEvent(tx, draft.id, "undo", { pickNo: existing.pickNo, playerId: existing.playerId, by: input.actorUserId });
    await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId: input.actorUserId, action: "draft_undo_pick", payload: { draftId: draft.id, pickNo: existing.pickNo, playerId: existing.playerId, offline: true } });
    await moveToPick(tx, draft, 1, nowMs);
    return { cleared: true, pickNo: existing.pickNo, playerId: existing.playerId };
  });
}
