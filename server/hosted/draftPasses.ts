/**
 * Passes and owed picks: a team that gives its pick up or goes back in, and a skipped pick made, filled or closed
 * later.
 */
import { eq } from "drizzle-orm";
import { hostedDraftSelections, hostedFranchises, hostedLeagueAudit, type HostedDraft } from "../../shared/models/hostedLeagues";
import { passEndsLine, passedOutWith, passedOutWithout, putBackInLine } from "@shared/hosted/draftRun";
import { overallToRoundSlot, draftOptionsOf, owedPicksOf } from "./draftMath";
import { saveDraftOptions } from "./draftOptions";
import type { HostedDb } from "./core/db";
import { err } from "./core/errors";
import { loadDraft, appendEvent, postSystemLine } from "./draftEvents";
import { ownerForPick, markPickUsed, balancePick } from "./draftPickOwners";
import { moveToPick, settleOwedPick, recordSelection, managerPicked } from "./draftMoves";
import { draftablePlayer } from "./draftPicks";
import { autopickFor, legalityHook } from "./draftChoices";

/**
 * Does a pass in this draft end the passing team's draft? Only where the draft opted in
 * (passEnds), and never in a supplemental draft, whose teams pass one pick at a time as they always have.
 */
export const passEndsDraft = (draft: { type?: string | null; poolFilter?: unknown }): boolean => !!draftOptionsOf(draft).passEnds && draft.type !== "supplemental";

/**
 * Supplemental drafts (plan 4.3): the team on the clock passes; the commissioner may pass for anyone in any draft. Where a
 * pass ends a team's draft (passEndsDraft), the manager may pass his own pick too, and the team is out: the rest of its
 * picks are skipped until the commissioner puts it back in (putTeamBackIn).
 */
export async function passPick(db: HostedDb, input: { draftId: string; pickNo: number; franchiseId?: string | null; madeBy: "user" | "commissioner"; madeByUserId?: string }, nowMs: number) {
  return db.transaction(async (tx) => {
    let draft = await loadDraft(tx, input.draftId);
    if (draft.status !== "active") throw err("bad_state", `draft is ${draft.status}`);
    if (draft.currentPickNo !== input.pickNo) throw err("stale_pick", `pick ${input.pickNo} is not on the clock (current: ${draft.currentPickNo})`);
    const ends = passEndsDraft(draft);
    if (draft.type !== "supplemental" && input.madeBy !== "commissioner" && !ends) throw err("no_pass", "only supplemental drafts allow a pass");
    const owner = await ownerForPick(tx, draft, input.pickNo);
    const onClock = owner.franchiseId;
    if (input.madeBy === "user" && input.franchiseId !== onClock) throw err("not_your_pick", "franchise is not on the clock");
    await appendEvent(tx, draft.id, "pick_passed", { pickNo: input.pickNo, franchiseId: onClock, madeBy: input.madeBy, ...(ends ? { endsDraft: true } : {}) });
    // A draft that skips keeps nothing open behind the clock but its owed picks, so a pass there spends the pick.
    if (draftOptionsOf(draft).skipOnExpiry) await spendPick(tx, draft, owner, input.pickNo);
    if (ends) {
      await saveDraftOptions(tx, draft.id, { passedOut: passedOutWith(draftOptionsOf(draft), onClock) });
      const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, onClock));
      await postSystemLine(tx, draft.id, passEndsLine(f?.name ?? "A team"), nowMs);
      draft = await loadDraft(tx, draft.id);
    }
    return moveToPick(tx, draft, input.pickNo + 1, nowMs);
  });
}

/**
 * The commissioner puts a team that passed back in the draft: it leaves the teams that are
 * out, and its next pick comes up as usual. The picks the draft already moved past stay skipped. A running or paused
 * draft only; a team that is not out is refused.
 */
export async function putTeamBackIn(db: HostedDb, input: { draftId: string; franchiseId: string; actorUserId: string }, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, input.draftId);
    if (draft.status !== "active" && draft.status !== "paused") throw err("bad_state", `draft is ${draft.status}`);
    const o = draftOptionsOf(draft);
    if (!(o.passedOut ?? []).includes(input.franchiseId)) throw err("not_out", "That team has not passed, so it is still in the draft.");
    await saveDraftOptions(tx, draft.id, { passedOut: passedOutWithout(o, input.franchiseId) });
    await appendEvent(tx, draft.id, "team_back_in", { franchiseId: input.franchiseId, by: input.actorUserId });
    await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId: input.actorUserId, action: "draft_team_back_in", payload: { draftId: draft.id, franchiseId: input.franchiseId } });
    const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, input.franchiseId));
    await postSystemLine(tx, draft.id, putBackInLine(f?.name ?? "A team"), nowMs);
    return { backIn: true as const, franchiseId: input.franchiseId };
  });
}

// ── Owed picks: Skip the Pick When the Clock Expires ────────────

/** The draft row of an owed pick, or why it cannot be made now. A paused draft waits, like a pick on the clock. */
async function loadOwedPick(tx: HostedDb, draftId: string, pickNo: number) {
  const draft = await loadDraft(tx, draftId);
  if (draft.status !== "active") throw err("bad_state", `draft is ${draft.status}`);
  if (!owedPicksOf(draft).includes(pickNo)) throw err("not_owed", "That pick is not owed. It may just have been made.");
  return draft;
}

/** After an owed pick is resolved: when it was on its last clock the draft moves on; otherwise the clock never noticed. */
const afterOwedPick = (tx: HostedDb, draft: HostedDraft, pickNo: number, nowMs: number) => (draft.currentPickNo === pickNo ? moveToPick(tx, draft, pickNo + 1, nowMs) : Promise.resolve(null));

/** A pick spent with nobody in it, marked the way a keeper's forfeited pick is, so the board shows it and no roster fills. */
async function spendPick(tx: HostedDb, draft: HostedDraft, owner: { franchiseId: string; originalFranchiseId: string; round: number; season: number | null }, pickNo: number) {
  await markPickUsed(tx, draft, owner);
  const { round, slotInRound } = overallToRoundSlot(pickNo, (draft.draftOrder as string[]).length);
  await tx.insert(hostedDraftSelections).values({ draftId: draft.id, pickNo, round, slotInRound, franchiseId: owner.franchiseId, playerId: `forfeit:${owner.franchiseId}:p${pickNo}`, madeBy: "keeper" });
  await settleOwedPick(tx, draft, pickNo, false);
}

/** The team that owns an owed pick makes it, with no clock, any time while the draft runs; or the commissioner makes it for them. */
export async function makeOwedPick(db: HostedDb, input: { draftId: string; pickNo: number; playerId: string; franchiseIds?: readonly string[]; madeBy: "user" | "commissioner"; madeByUserId?: string; isInPool?: (playerId: string) => boolean }, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadOwedPick(tx, input.draftId, input.pickNo);
    const moved = await balancePick(tx, draft, input.pickNo, nowMs);
    if (moved && input.madeBy === "user") throw err("roster_full", "Your roster is full, so this pick goes to a team that is short.");
    const owner = await ownerForPick(tx, draft, input.pickNo);
    if (input.madeBy === "user" && !(input.franchiseIds ?? []).includes(owner.franchiseId)) throw err("not_your_pick", "That pick belongs to another team.");
    const playerId = await draftablePlayer(tx, draft, owner.franchiseId, input.playerId, input.isInPool);
    const selection = await recordSelection(tx, draft, owner, input.pickNo, playerId, input.madeBy, input.madeByUserId ?? null);
    const fresh = input.madeBy === "user" ? await managerPicked(tx, draft, owner.franchiseId) : draft;
    return { selection, advance: await afterOwedPick(tx, fresh, input.pickNo, nowMs) };
  });
}

/** The commissioner fills an owed pick the way the clock would: the team's queue, then the best player left. */
export async function autoFillOwedPick(db: HostedDb, input: { draftId: string; pickNo: number; rankedPool: string[]; actorUserId: string }, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadOwedPick(tx, input.draftId, input.pickNo);
    await balancePick(tx, draft, input.pickNo, nowMs);
    const owner = await ownerForPick(tx, draft, input.pickNo);
    const { choice } = await autopickFor(tx, draft, owner.franchiseId, input.rankedPool, legalityHook);
    if (!choice) throw err("no_player", "No player is left for this pick. Forfeit it instead.");
    const selection = await recordSelection(tx, draft, owner, input.pickNo, choice, "autopick", input.actorUserId);
    await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId: input.actorUserId, action: "draft_owed_filled", payload: { draftId: draft.id, pickNo: input.pickNo, playerId: choice, franchiseId: owner.franchiseId } });
    return { selection, advance: await afterOwedPick(tx, draft, input.pickNo, nowMs) };
  });
}

/** The commissioner closes an owed pick with nobody in it. It stays spent: Undo walks past it, as it does a keeper's. */
export async function forfeitOwedPick(db: HostedDb, input: { draftId: string; pickNo: number; actorUserId: string }, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadOwedPick(tx, input.draftId, input.pickNo);
    const owner = await ownerForPick(tx, draft, input.pickNo);
    await spendPick(tx, draft, owner, input.pickNo);
    await appendEvent(tx, draft.id, "owed_picks", { pickNo: input.pickNo, reason: "forfeit" });
    await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId: input.actorUserId, action: "draft_owed_forfeited", payload: { draftId: draft.id, pickNo: input.pickNo, franchiseId: owner.franchiseId } });
    return { forfeited: true, advance: await afterOwedPick(tx, draft, input.pickNo, nowMs) };
  });
}
