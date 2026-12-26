/** Moving a draft on: write a pick, step to the next one, and skip or pass a team. */
import { and, eq, sql } from "drizzle-orm";
import { pickMadePayload } from "@shared/hosted/draftEventPatch";
import { pickLabel } from "@shared/hosted/pickLabel";
import { hostedDrafts, hostedDraftSelections, hostedFranchises, type HostedDraft } from "../../shared/models/hostedLeagues";
import { anyTeamStillIn, skipsPicks, teamOut, UNTIL_FULL_ROUNDS_MAX } from "@shared/hosted/draftRun";
import { notifyDraftLifecycleTx } from "./notifyEvents";
import { overallToRoundSlot, totalPicks, draftOptionsOf, AUTO_DRAFT_MS, autopilotThresholdOf, isOfflineDraft, owedPicksOf, skippedPickLine } from "./draftMath";
import { saveDraftOptions } from "./draftOptions";
import { handOffCompletedDraft } from "./draftHandoff";
import { filledNow, holderOf } from "./draftRun";
import type { HostedDb } from "./core/db";
import { markPickUsed, pickRowsFor, totalPicksOf, markDraftPicksUsed, balancePick, ownerForPick } from "./draftPickOwners";
import { loadDraft, appendEvent, postSystemLine } from "./draftEvents";
import { isPhantomTeam, supersedeClockNotices, quickClockOf, managersAway, deadlineFor, enqueueClockNotifications } from "./draftClock";
import { queuedChoice } from "./draftChoices";
import { takenTracker } from "./draftTaken";

/** A per-team options map without one team, or undefined when nothing is left (saveDraftOptions then drops the key). */
export function withoutTeam<T>(map: Record<string, T> | undefined, franchiseId: string): Record<string, T> | undefined {
  if (!map) return undefined;
  const { [franchiseId]: _gone, ...rest } = map;
  return Object.keys(rest).length ? rest : undefined;
}

/** A pick already filled (a keeper slot) is skipped by the clock. */
async function nextOpenPick(tx: HostedDb, draftId: string, pickNo: number, total: number): Promise<number> {
  if (pickNo > total) return pickNo;
  const rows: { pickNo: number }[] = await tx.select({ pickNo: hostedDraftSelections.pickNo }).from(hostedDraftSelections).where(and(eq(hostedDraftSelections.draftId, draftId), sql`${hostedDraftSelections.pickNo} >= ${pickNo}`));
  const filled = new Set<number>(rows.map((r) => Number(r.pickNo)));
  let p = pickNo;
  while (p <= total && filled.has(p)) p++;
  return p;
}

/** Write a selection and its event; the caller has checked the state and the player. */
export async function recordSelection(tx: HostedDb, draft: HostedDraft, owner: { franchiseId: string; originalFranchiseId: string; round: number; season: number | null }, pickNo: number, playerId: string, madeBy: "user" | "autopick" | "commissioner", madeByUserId: string | null = null, slot: string | null = null) {
  await markPickUsed(tx, draft, owner);
  // Into a Roster Spot (Draft Setup): the server places every pick, the autopick's and an approved
  // phone pick's too; a spot sent with the pick (checked by checkedSpot) is kept. Read before the pick is written.
  if (!slot && draftOptionsOf(draft).placeInSlot && !String(playerId).startsWith("forfeit:")) {
    const { autoPickSpot } = await import("./rosterEngine");
    slot = await autoPickSpot(tx, await loadDraft(tx, draft.id), owner.franchiseId, playerId);
  }
  // The spot rides with the pick, for the fill and the full-roster count. A spot left from a pick made here before (undone,
  // cleared or replaced since) goes, so the new pick is counted and filled on its own (the fill may mark Minors again).
  const pickSlots = draftOptionsOf(await loadDraft(tx, draft.id)).pickSlots;
  if (slot) await saveDraftOptions(tx, draft.id, { pickSlots: { ...(pickSlots ?? {}), [String(pickNo)]: slot } });
  else if (pickSlots && String(pickNo) in pickSlots) {
    const { [String(pickNo)]: _stale, ...rest } = pickSlots;
    await saveDraftOptions(tx, draft.id, { pickSlots: rest });
  }
  const { round, slotInRound } = overallToRoundSlot(pickNo, (draft.draftOrder as string[]).length);
  const [selection] = await tx
    .insert(hostedDraftSelections)
    .values({ draftId: draft.id, pickNo, round, slotInRound, franchiseId: owner.franchiseId, playerId, madeBy, madeByUserId })
    .returning();
  // Rosters fill pick by pick: a startup or rookie draft's pick goes onto his team's roster now.
  // Imported here because the roster engine imports this module (as reopenDraftRosters does).
  const { fillDraftPick } = await import("./rosterEngine");
  await fillDraftPick(tx, draft, { pickNo, franchiseId: owner.franchiseId, playerId, slot });
  await settleOwedPick(tx, draft, pickNo, true);
  // The whole row rides on the event (draft room overhaul #8), so a room adds it to its board without a refetch.
  await appendEvent(tx, draft.id, "pick_made", pickMadePayload(selection));
  return selection;
}

/** A skip draft's picks still owed, read now: the caller's row can predate a pick it just made. */
async function owedPicksNow(tx: HostedDb, draft: HostedDraft): Promise<number[]> {
  if (!draftOptionsOf(draft).skipOnExpiry) return [];
  const [row] = await tx.select({ poolFilter: hostedDrafts.poolFilter }).from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  return owedPicksOf(row);
}

/** Take a pick off the owed list, now it is made (Undo can put it back: owedMade) or spent (it stays spent). */
export async function settleOwedPick(tx: HostedDb, draft: HostedDraft, pickNo: number, made: boolean): Promise<void> {
  if (!draftOptionsOf(draft).skipOnExpiry) return;
  const [row] = await tx.select({ poolFilter: hostedDrafts.poolFilter }).from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  const owed = owedPicksOf(row);
  if (!owed.includes(pickNo)) return;
  await saveDraftOptions(tx, draft.id, { owedPicks: owed.length > 1 ? owed.filter((n) => n !== pickNo) : undefined, ...(made ? { owedMade: [...(draftOptionsOf(row).owedMade ?? []), pickNo] } : {}) });
}

/**
 * Does the pick on the clock skip rather than autopick? Only in a draft that skips, only the first time it runs out
 * (a pick already owed is on its last clock), and only for a team with a manager who may come back: an open seat and a
 * team on auto-draft keep picking as they do in every draft.
 */
export async function skipsOnExpiry(tx: HostedDb, draft: HostedDraft, franchiseId: string): Promise<boolean> {
  const o = draftOptionsOf(draft);
  if (!o.skipOnExpiry || owedPicksOf(draft).includes(draft.currentPickNo as number) || o.autoDraft?.[franchiseId] || (await isPhantomTeam(tx, draft, franchiseId))) return false;
  const [f] = await tx.select({ userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
  return !!f?.userId;
}

/** The clock ran out on a pick that skips: it joins the owed list, the room hears it, and the draft moves on. */
export async function skipCurrentPick(tx: HostedDb, draft: HostedDraft, franchiseId: string, nowMs: number) {
  const pickNo = Number(draft.currentPickNo);
  await saveDraftOptions(tx, draft.id, { owedPicks: [...owedPicksOf(draft), pickNo].sort((a, b) => a - b) });
  await appendEvent(tx, draft.id, "pick_skipped", { pickNo, franchiseId });
  const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
  const { round, slotInRound } = overallToRoundSlot(pickNo, (draft.draftOrder as string[]).length);
  await postSystemLine(tx, draft.id, skippedPickLine(f?.name ?? "A team", pickLabel(round, slotInRound)), nowMs);
  return moveToPick(tx, await countMiss(tx, await loadDraft(tx, draft.id), franchiseId), pickNo + 1, nowMs);
}

/**
 * Missed picks: once a team's clock runs out on autopilotThresholdOf of its
 * picks in a row, its next picks go in after the short countdown until its manager picks again or switches it off. By
 * default that is a live draft's first miss; a slow draft (WP10 10.19) autodrafts just this one pick, since the manager
 * was away for hours, not seconds, and the next team gets its normal clock. Open seats (no manager) and teams already on
 * auto-draft are left alone. The draft row back, fresh when its options changed.
 */
export async function countMiss(tx: HostedDb, draft: HostedDraft, onClock: string) {
  const opts0 = draftOptionsOf(draft);
  const threshold = autopilotThresholdOf(draft);
  if (threshold == null || opts0.autoDraft?.[onClock] || (await isPhantomTeam(tx, draft, onClock))) return draft;
  const [f] = await tx.select({ userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.id, onClock));
  if (!f?.userId) return draft;
  const misses = (opts0.missStreak?.[onClock] ?? 0) + 1;
  if (misses < threshold) {
    await saveDraftOptions(tx, draft.id, { missStreak: { ...(opts0.missStreak ?? {}), [onClock]: misses } });
    return loadDraft(tx, draft.id);
  }
  await saveDraftOptions(tx, draft.id, { autoDraft: { ...(opts0.autoDraft ?? {}), [onClock]: "missed" }, missStreak: withoutTeam(opts0.missStreak, onClock) });
  await appendEvent(tx, draft.id, "auto_draft", { franchiseId: onClock, on: true, reason: "missed" });
  return loadDraft(tx, draft.id);
}

/**
 * Back at the keyboard: a manager's own pick ends the auto-draft missed picks switched on (a chosen one stays) and
 * starts their count of misses in a row over. The draft row back, fresh when its options changed.
 */
export async function managerPicked(tx: HostedDb, draft: HostedDraft, franchiseId: string) {
  const o = draftOptionsOf(draft);
  const autopiloted = o.autoDraft?.[franchiseId] === "missed";
  if (!autopiloted && o.missStreak?.[franchiseId] == null) return draft;
  await saveDraftOptions(tx, draft.id, { ...(autopiloted ? { autoDraft: withoutTeam(o.autoDraft, franchiseId) } : {}), missStreak: withoutTeam(o.missStreak, franchiseId) });
  if (autopiloted) await appendEvent(tx, draft.id, "auto_draft", { franchiseId, on: false, reason: "picked" });
  return loadDraft(tx, draft.id);
}

/**
 * Room lines (football playoff spec 5.6, D6b): run after every move to a new pick, inside the pick's transaction, with
 * the pick coming up (past `total` once the draft is complete). The Football Playoff Draft's round recap, first kicker
 * and completion lines plug in here (fbPostRoomLines). Set at boot by the game's plug-in; null turns them off. A hook that
 * throws is logged and never fails the pick.
 */
export type DraftRoomLines = (tx: HostedDb, draft: HostedDraft, nextPickNo: number, total: number, nowMs: number) => Promise<unknown>;

let roomLinesHook: DraftRoomLines | null = null;

/** Set at boot by the routes (tests set their own); null turns the lines off. */
export function setDraftRoomLines(fn: DraftRoomLines | null): void { roomLinesHook = fn; }

export async function postRoomLines(tx: HostedDb, draft: HostedDraft, nextPickNo: number, total: number, nowMs: number): Promise<void> {
  if (!roomLinesHook) return;
  const hook = roomLinesHook;
  try {
    await tx.transaction((inner: HostedDb) => hook(inner, draft, nextPickNo, total, nowMs));
  } catch (e) {
    console.warn(`[hosted] room lines for draft ${draft.id} failed:`, e);
  }
}

/**
 * Draft Setup's run rules (shared/hosted/draftRun.ts): from `from`, the first open pick whose team still picks. A team
 * that passed (passEnds) or whose roster is full (skipFull, untilFull) is passed over; the picks it leaves are skipped
 * (no row is written: a pick behind the clock with no player is a skipped pick, as a pass leaves it). Until Rosters Are
 * Full adds a round to the row while any team still picks and the board has run out. The draft row back with its rounds,
 * and the pick (past the board's end when nobody picks any more). A draft on none of the rules is returned as it is.
 */
export async function skipTeamsOut(tx: HostedDb, draft: HostedDraft, from: number, nowMs: number): Promise<{ draft: HostedDraft; pickNo: number }> {
  const given = draftOptionsOf(draft);
  if (!skipsPicks(given)) return { draft, pickNo: from };
  // The row as it stands: the pick just made may have named its spot (pickSlots) after the caller loaded the draft.
  draft = { ...draft, poolFilter: (await loadDraft(tx, draft.id)).poolFilter };
  const o = draftOptionsOf(draft);
  const order = draft.draftOrder as string[];
  const filled = await filledNow(tx, draft);
  const made = new Set<number>((await tx.select({ pickNo: hostedDraftSelections.pickNo }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id)) as { pickNo: number }[]).map((r) => Number(r.pickNo)));
  let rows = await pickRowsFor(tx, draft);
  let pickNo = from;
  const skipped: { pickNo: number; franchiseId: string; reason: "passed" | "full" }[] = [];
  for (;;) {
    const total = totalPicksOf(draft);
    for (; pickNo <= total; pickNo++) {
      if (made.has(pickNo)) continue;
      const holder = holderOf(draft, rows, pickNo);
      const out = teamOut(o, holder, filled);
      if (!out) break;
      skipped.push({ pickNo, franchiseId: holder, reason: out });
    }
    if (pickNo <= total || !o.untilFull || Number(draft.rounds) >= UNTIL_FULL_ROUNDS_MAX || !anyTeamStillIn(o, order, filled)) break;
    // Until Rosters Are Full: one more round, one pick per team, for the teams that still need players.
    const rounds = Number(draft.rounds) + 1;
    await tx.update(hostedDrafts).set({ rounds, updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draft.id));
    draft = { ...draft, rounds };
    rows = await pickRowsFor(tx, draft);
    await appendEvent(tx, draft.id, "rounds_added", { rounds });
  }
  if (skipped.length) await appendEvent(tx, draft.id, "picks_skipped", { picks: skipped });
  return { draft, pickNo };
}

export async function moveToPick(tx: HostedDb, draft: HostedDraft, requestedPickNo: number, nowMs: number, opts: { noInstant?: boolean; /** The pick that opens the draft: its team is never read as away. */ opening?: boolean; /** End the draft now (the pool ran out): no skip walk and no added round. */ finish?: boolean; /** The draft is paused (an undo while paused): the pick comes up with no clock, and its clock starts at the resume. */ held?: boolean } = {}): Promise<{ completed: true } | { completed: false; onClock: string; deadline: Date | null }> {
  let total = totalPicks(draft.rounds, (draft.draftOrder as string[]).length);
  let pickNo = await nextOpenPick(tx, draft.id, requestedPickNo, total);
  if (!opts.finish) {
    ({ draft, pickNo } = await skipTeamsOut(tx, draft, pickNo, nowMs));
    total = totalPicks(draft.rounds, (draft.draftOrder as string[]).length);
  }
  // The board is done with picks still owed: the lowest comes up on the normal clock, its last. Past it the rest follow
  // the same way, because nothing else is open behind the clock of a draft that skips (a pass there spends the pick).
  if (pickNo > total) { const [owed] = await owedPicksNow(tx, draft); if (owed != null) pickNo = owed; }
  if (pickNo > 1) await postRoomLines(tx, draft, pickNo, total, nowMs);
  if (pickNo > total) {
    await tx
      .update(hostedDrafts)
      .set({
        status: "complete",
        currentPickNo: null,
        currentPickDeadline: null,
        completedAt: new Date(nowMs),
        updatedAt: new Date(nowMs),
      })
      .where(eq(hostedDrafts.id, draft.id));
    await markDraftPicksUsed(tx, draft);
    // The last pick's clock notices would otherwise fire after the draft is over.
    await supersedeClockNotices(tx, draft.id);
    await appendEvent(tx, draft.id, "draft_completed", { totalPicks: total });
    await notifyDraftLifecycleTx(tx, draft, "draft_complete", { nowMs, extra: { totalPicks: total } });
    // WP8 8.1: rosters from the board and the league into its season now, not on the next page load.
    await handOffCompletedDraft(tx, draft.leagueId);
    return { completed: true as const };
  }
  await balancePick(tx, draft, pickNo, nowMs);
  const owner = await ownerForPick(tx, draft, pickNo);
  const onClock = owner.franchiseId;
  // Offline draft: the pointer moves to the next open pick, but no clock runs, nothing is
  // auto-picked and nobody is told they are up; the commissioner enters every pick. No clock_started event either,
  // so the Discord feed never mentions a manager as on the clock (pick_made already refreshes the room).
  // A paused draft (an undo while paused) runs no clock either: resumeDraft gives the pick its clock and its notices.
  if (isOfflineDraft(draft) || opts.held) {
    await tx.update(hostedDrafts).set({ currentPickNo: pickNo, currentPickDeadline: null, updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draft.id));
    await supersedeClockNotices(tx, draft.id);
    return { completed: false as const, onClock, deadline: null };
  }
  // An auto-drafted team's clock is already spent: the clock worker picks for it on its next tick (a few seconds).
  // After an undo it gets the normal clock, so the commissioner can undo again or pick for it. Where open teams draft
  // themselves (D2), a team whose manager left goes at once too. Auto-draft: a team set to
  // auto-draft, by choice or after missing a pick, gets a two-second clock.
  const quick = opts.noInstant ? null : await quickClockOf(tx, draft, onClock);
  const phantom = quick === "phantom";
  const auto = quick === "auto";
  // Pick at Once for Managers Not in the Room: nobody is there to use the clock, so the pick goes in on
  // the auto-draft countdown. The team is not put on auto-draft: it is asked again at its next turn, so a manager who
  // comes back gets the full clock without switching anything. After an undo it gets the normal clock, like the rest.
  // The pick that opens the draft always gets its clock: a draft started from the League tab, or by its start time,
  // begins before anyone's room has loaded, and that clock is the time the league has to arrive.
  const away = !quick && !opts.noInstant && !opts.opening && (await managersAway(tx, draft, onClock));
  if (away) await saveDraftOptions(tx, draft.id, { absentPickNo: pickNo });
  else if (draftOptionsOf(draft).absentPickNo != null) await saveDraftOptions(tx, draft.id, { absentPickNo: undefined });
  const deadline = phantom ? new Date(nowMs) : auto || away ? new Date(nowMs + AUTO_DRAFT_MS) : deadlineFor(draft, nowMs, pickNo);
  await tx
    .update(hostedDrafts)
    .set({ currentPickNo: pickNo, currentPickDeadline: deadline, updatedAt: new Date(nowMs) })
    .where(eq(hostedDrafts.id, draft.id));
  await appendEvent(tx, draft.id, "clock_started", {
    pickNo,
    franchiseId: onClock,
    deadline: deadline.toISOString(),
  });
  // Pick from my queue as soon as I'm on the clock: the top queued player still on the
  // board goes straight in and the next team comes up. An empty queue leaves the clock running as usual.
  if (!opts.noInstant && draftOptionsOf(draft).instantPick?.[onClock]) {
    const choice = await queuedChoice(tx, draft, onClock, (await takenTracker(tx, draft)).forTeam(onClock));
    if (choice) {
      await recordSelection(tx, draft, owner, pickNo, choice, "autopick");
      return moveToPick(tx, draft, pickNo + 1, nowMs);
    }
  }
  if (!phantom && !auto && !away) await enqueueClockNotifications(tx, draft, onClock, pickNo, deadline, nowMs);
  return { completed: false as const, onClock, deadline };
}

/**
 * A team with no player it may draft passes the pick (football playoff spec EN2): a supplemental draft always could;
 * a Football Playoff Draft does too, with a chat line, instead of ending the draft for everyone, since its limits and
 * NFL Team Max can leave one team with nobody while others still have picks to make.
 */
export async function passNoLegalPick(tx: HostedDb, draft: HostedDraft, pickNo: number, franchiseId: string, football: boolean, nowMs: number, by?: string): Promise<void> {
  await appendEvent(tx, draft.id, "pick_passed", { pickNo, franchiseId, madeBy: "autopick", ...(by ? { by } : {}) });
  if (!football) return;
  const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
  await postSystemLine(tx, draft.id, `${f?.name ?? "A team"} had no legal player left and passes this pick.`, nowMs);
}
