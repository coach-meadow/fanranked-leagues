/** Changing a running draft's clock: pause, resume, Set Clock and more time, and the wait after a restart. */
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { LIVE_CLOCK_MAX_SECONDS } from "../../shared/hosted/funDraftClock";
import { setClockEndsRoundClocks, setClockLine, setClockProblem, setClockStateProblem } from "../../shared/hosted/setClock";
import {
  hostedDrafts, hostedDraftEvents, hostedLeagueAudit, type HostedDraft, hostedLeagues as hostedLeaguesForRules,
} from "../../shared/models/hostedLeagues";
import { fieldAt, spreadOf } from "@shared/hosted/jsonRead";
import { notifyDraftLifecycleTx } from "./notifyEvents";
import { draftOptionsOf, AUTO_DRAFT_MS, remainingClockSeconds, isOfflineDraft, isSlowDraft } from "./draftMath";
import { saveDraftOptions } from "./draftOptions";
import { notSampleLeague } from "./leagueScope";
import { notDemoLeague } from "./demoLeagues";
import { auctionPauseMark, auctionResumeClock } from "./auctionEngine";
import type { HostedDb } from "./core/db";
import { err } from "./core/errors";
import { loadDraft, appendEvent, postSystemLine } from "./draftEvents";
import { deadlineFor, supersedeClockNotices, quickClockOf, enqueueClockNotifications } from "./draftClock";
import { ownerForPick } from "./draftPickOwners";
import { moveToPick } from "./draftMoves";

/** `liveOnly`: a slow draft gets none. A site that sleeps restarts several times a day, always just before a pick is due. */
export interface RestartGrace { lookbackMs?: number; windowMs?: number; extendMs?: number; liveOnly?: boolean }

/**
 * Restart grace. The clock runs in the web process, so a deploy or restart leaves a
 * minute or so in which the manager on the clock cannot reach the server; without this the first tick
 * after boot would autopick for them. Called once when the worker boots: every active draft whose pick
 * ran out within the last `lookbackMs`, or runs out within `windowMs`, gets `extendMs` more from the
 * later of now and its deadline, and the room hears it ("Clock extended after a server restart").
 * A pick that ran out longer ago than the lookback is left to autopick as usual.
 */
export async function extendClocksAfterRestart(db: HostedDb, nowMs: number, opts: RestartGrace = {}): Promise<{ extended: number }> {
  const lookbackMs = opts.lookbackMs ?? 5 * 60_000;
  const windowMs = opts.windowMs ?? 60_000;
  const extendMs = opts.extendMs ?? 60_000;
  const due = await db.select({ id: hostedDrafts.id }).from(hostedDrafts).where(and(
    eq(hostedDrafts.status, "active"),
    // A sample's draft is frozen on its own day (sampleDrafts.ts): its clock never moves, a restart included. A demo
    // league's draft runs on its own clock (server/hosted/demo/draftClock.ts).
    notSampleLeague(hostedDrafts.leagueId),
    notDemoLeague(hostedDrafts.leagueId),
    sql`${hostedDrafts.currentPickDeadline} is not null`,
    sql`${hostedDrafts.currentPickDeadline} > ${new Date(nowMs - lookbackMs)}`,
    sql`${hostedDrafts.currentPickDeadline} < ${new Date(nowMs + windowMs)}`,
  ));
  let extended = 0;
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      const draft = await loadDraft(tx, id);
      if (draft.status !== "active" || draft.currentPickNo == null || !draft.currentPickDeadline) return;
      const was = new Date(draft.currentPickDeadline).getTime();
      if (was <= nowMs - lookbackMs || was >= nowMs + windowMs) return;
      if (opts.liveOnly && draft.mode === "slow" && isSlowDraft(draft)) return;
      // SD7: the grace is clock time, so the overnight pause and days off freeze it as they freeze any pick.
      await pushPickDeadline(tx, draft, deadlineFor(draft, Math.max(was, nowMs), draft.currentPickNo, extendMs / 1000), "restart", "Clock extended after a server restart", nowMs);
      extended++;
    });
  }
  return { extended };
}

/** Move the current pick's deadline and tell the room (a clock_extended event the room shows as `message`). */
async function pushPickDeadline(tx: HostedDb, draft: HostedDraft, deadline: Date, reason: string, message: string, nowMs: number): Promise<void> {
  await tx.update(hostedDrafts).set({ currentPickDeadline: deadline, updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draft.id));
  const owner = await ownerForPick(tx, draft, draft.currentPickNo as number);
  await appendEvent(tx, draft.id, "clock_extended", { pickNo: draft.currentPickNo, franchiseId: owner.franchiseId, deadline: deadline.toISOString(), reason, message });
}

/** Give the team on the clock `extendMs` more, from the later of now and its deadline (admin support, football A1). */
export async function extendCurrentPick(db: HostedDb, draftId: string, extendMs: number, message: string, nowMs: number): Promise<{ deadline: string }> {
  if (!Number.isInteger(extendMs) || extendMs <= 0) throw err("bad_clock", "The extension must be a whole number of milliseconds.");
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, draftId);
    if (draft.status !== "active" || draft.currentPickNo == null || !draft.currentPickDeadline) throw err("bad_state", "No pick is on the clock.");
    const deadline = new Date(Math.max(new Date(draft.currentPickDeadline).getTime(), nowMs) + extendMs);
    await pushPickDeadline(tx, draft, deadline, "admin", message, nowMs);
    return { deadline: deadline.toISOString() };
  });
}

export async function pauseDraft(db: HostedDb, draftId: string, actorUserId: string, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, draftId);
    if (draft.status !== "active") throw err("bad_state", `cannot pause from ${draft.status}`);
    if (isOfflineDraft(draft)) throw err("offline_draft", "An offline draft has no clock to pause.");
    // The time left on the pick rides on the event, so resume hands it back instead of a full clock.
    const remainingSeconds = draft.currentPickDeadline
      ? remainingClockSeconds(nowMs, new Date(draft.currentPickDeadline).getTime(), draft.pauseStartMinutes, draft.pauseEndMinutes, draft.timezone, draftOptionsOf(draft).pauseDays ?? null)
      : null;
    await tx
      .update(hostedDrafts)
      .set({ status: "paused", currentPickDeadline: null, updatedAt: new Date(nowMs) })
      .where(eq(hostedDrafts.id, draftId));
    // A paused clock sends no warning; resume queues fresh notices for the pick on the clock.
    await supersedeClockNotices(tx, draftId);
    // An auction's clock is its open lot's (AU3): the lot rides on the event too, so resume knows whether it is still up.
    await appendEvent(tx, draftId, "paused", { by: actorUserId, pickNo: draft.currentPickNo, remainingSeconds, ...(await auctionPauseMark(tx, draftId)) });
    await tx.insert(hostedLeagueAudit).values({
      leagueId: draft.leagueId, actorUserId, action: "draft_pause", payload: { draftId, remainingSeconds },
    });
    await notifyDraftLifecycleTx(tx, draft, "draft_paused", { nowMs, actorUserId, key: draft.currentPickNo, extra: { pickNo: draft.currentPickNo } });
    return { paused: true, remainingSeconds };
  });
}

/** Resume gives the current pick the clock time it had left when the draft paused; a full clock when
 *  nothing was recorded (a pause from before Sep 26 2026), the pick changed while paused (an undo), or the
 *  commissioner set a new clock with "restart this pick" while paused (setDraftPickClock). */
export async function resumeDraft(db: HostedDb, draftId: string, actorUserId: string, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, draftId);
    if (draft.status !== "paused") throw err("bad_state", `cannot resume from ${draft.status}`);
    const [pausedEv] = await tx.select({ seq: hostedDraftEvents.seq, payload: hostedDraftEvents.payload }).from(hostedDraftEvents)
      .where(and(eq(hostedDraftEvents.draftId, draftId), eq(hostedDraftEvents.type, "paused")))
      .orderBy(desc(hostedDraftEvents.seq)).limit(1);
    const pp = spreadOf(pausedEv?.payload);
    const left = Number(pp.remainingSeconds);
    // Set Clock's "restart this pick" while paused (Nov 2026): the pick starts over on the new clock instead.
    const restarted = pausedEv ? await clockRestartedSince(tx, draftId, Number(pausedEv.seq), draft.currentPickNo) : false;
    const samePick = !restarted && pp.pickNo != null && pp.pickNo === draft.currentPickNo;
    // SD7: a team that drafts itself or is on Auto-Draft (switched on before or during the pause) resumes on the short
    // countdown moveToPick gives it, not on its saved time or a full clock. A pick an undo put back while paused is not
    // the pick that paused, and keeps waiting for a person, as an undo does in a running draft.
    const onClock = draft.currentPickNo != null ? (await ownerForPick(tx, draft, draft.currentPickNo)).franchiseId : null;
    const quick = onClock != null && pp.pickNo != null && pp.pickNo === draft.currentPickNo ? await quickClockOf(tx, draft, onClock) : null;
    // An auction (AU3): its lot's time left, or the clock the lot's state runs on (auctionEngine.auctionResumeClock).
    const lotClock = await auctionResumeClock(tx, draftId, pp, nowMs);
    // Anything under a minute becomes a minute, so a resume never lands on an already-expired clock.
    const seconds = lotClock ? lotClock.seconds ?? undefined : !quick && samePick && Number.isFinite(left) && left > 0 ? Math.max(60, Math.ceil(left)) : undefined;
    const deadline = lotClock?.deadline ?? (quick === "phantom" ? new Date(nowMs) : quick === "auto" ? new Date(nowMs + AUTO_DRAFT_MS) : deadlineFor(draft, nowMs, draft.currentPickNo, seconds));
    await tx
      .update(hostedDrafts)
      .set({ status: "active", currentPickDeadline: deadline, updatedAt: new Date(nowMs) })
      .where(eq(hostedDrafts.id, draftId));
    await appendEvent(tx, draftId, "resumed", { by: actorUserId, deadline: deadline.toISOString(), remainingSeconds: seconds ?? null });
    await tx.insert(hostedLeagueAudit).values({
      leagueId: draft.leagueId, actorUserId, action: "draft_resume", payload: { draftId },
    });
    await notifyDraftLifecycleTx(tx, draft, "draft_resumed", { nowMs, actorUserId, key: draft.currentPickNo, extra: { pickNo: draft.currentPickNo } });
    // SD8: a team on the short countdown is not told it is on the clock, as moveToPick never tells it.
    if (draft.currentPickNo != null && onClock != null && !quick) {
      await enqueueClockNotifications(tx, draft, onClock, draft.currentPickNo, deadline, nowMs);
    }
    return { resumed: true };
  });
}

/** Did a Set Clock since event `afterSeq` restart pick `pickNo`? (Its clock_set event names the pick.) */
async function clockRestartedSince(tx: HostedDb, draftId: string, afterSeq: number, pickNo: number | null): Promise<boolean> {
  if (pickNo == null) return false;
  const rows: { payload: unknown }[] = await tx.select({ payload: hostedDraftEvents.payload }).from(hostedDraftEvents)
    .where(and(eq(hostedDraftEvents.draftId, draftId), eq(hostedDraftEvents.type, "clock_set"), gt(hostedDraftEvents.seq, afterSeq)));
  return rows.some((r) => Number(fieldAt(r.payload, "restartPickNo")) === pickNo);
}

/**
 * Set Clock (draft room overhaul, Nov 2026): the commissioner changes a running draft's pick clock, by the rule in
 * shared/hosted/setClock.ts (the draft keeps its live or slow mode; the route checks the commissioner and says
 * whether the draft is an auction). The new length is the clock of every pick from the next one on: the clock worker
 * and every pick read pick_clock_seconds from the row, and round clocks give way to it, so every remaining round
 * runs on the one clock. The pick on the clock keeps its deadline unless `restart`: an active draft's pick then
 * starts over at the new length now, the overnight pause and days off still freezing it as they freeze any pick, and
 * a paused draft's pick starts over when the draft resumes (resumeDraft reads the clock_set event). A team on the
 * clock that drafts itself or is on auto-draft keeps its short countdown. The room hears a clock_set event (every
 * client refetches) and a chat line; a restarted pick also gets clock_started and fresh clock notices.
 */
export async function setDraftPickClock(
  db: HostedDb,
  draftId: string,
  input: { seconds: number; restart?: boolean; auction?: boolean },
  actorUserId: string,
  nowMs: number,
): Promise<{ seconds: number; restarted: boolean; deadline: string | null }> {
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, draftId);
    const stateBad = setClockStateProblem(draft, input.auction === true);
    if (stateBad) throw err("bad_state", stateBad);
    const [league] = await tx.select({ kind: hostedLeaguesForRules.kind, settings: hostedLeaguesForRules.settings }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
    const clockBad = setClockProblem(draft, { kind: league?.kind ?? null, settings: league?.settings }, input.seconds);
    if (clockBad) throw err("bad_clock", clockBad);
    const seconds = input.seconds;
    const previous = Number(draft.pickClockSeconds);
    const roundClocksEnded = setClockEndsRoundClocks(draft);
    await tx.update(hostedDrafts).set({ pickClockSeconds: seconds, updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draftId));
    if (roundClocksEnded) await saveDraftOptions(tx, draftId, { roundClocks: undefined });
    const fresh = await loadDraft(tx, draftId);
    const pickNo: number | null = fresh.currentPickNo ?? null;
    const paused = fresh.status === "paused";
    // Restart: the pick on the clock, unless its team drafts itself or is on auto-draft (its countdown stays).
    const onClock = input.restart === true && pickNo != null ? (await ownerForPick(tx, fresh, pickNo)).franchiseId : null;
    const restarted = onClock != null && !(await quickClockOf(tx, fresh, onClock));
    await appendEvent(tx, draftId, "clock_set", { by: actorUserId, seconds, previous, restart: restarted, ...(restarted ? { restartPickNo: pickNo } : {}) });
    await tx.insert(hostedLeagueAudit).values({
      leagueId: draft.leagueId, actorUserId, action: "draft_clock_set", payload: { draftId, seconds, previous, restart: restarted, pickNo, roundClocksEnded },
    });
    let deadline: Date | null = fresh.currentPickDeadline ? new Date(fresh.currentPickDeadline) : null;
    if (restarted && !paused && onClock != null && pickNo != null) {
      deadline = deadlineFor(fresh, nowMs, pickNo);
      await tx.update(hostedDrafts).set({ currentPickDeadline: deadline, updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draftId));
      await appendEvent(tx, draftId, "clock_started", { pickNo, franchiseId: onClock, deadline: deadline.toISOString() });
      await enqueueClockNotifications(tx, fresh, onClock, pickNo, deadline, nowMs);
    }
    await postSystemLine(tx, draftId, setClockLine(seconds, { restarted, paused, roundClocksEnded }), nowMs);
    return { seconds, restarted, deadline: deadline ? deadline.toISOString() : null };
  });
}

/**
 * Set a running draft's clock (football playoff spec EN1; the Finish Line): an active, paused or offline draft gets
 * this pick clock as a live or slow draft by its length, the given overnight pause (null turns it off, and with it
 * any days off and round clocks), and autopilot after 1 miss, overriding a Draft Party's 10. A paused draft resumes and
 * an offline draft starts its clock, each with this clock on the current pick; an active draft's current pick ends at
 * its old deadline or the new clock, whichever is sooner. `chatLine` posts in the room ("Finish Line: ...").
 */
export async function setActiveDraftClock(db: HostedDb, draftId: string, seconds: number, opts: { sleep?: { start: number; end: number } | null; chatLine?: string; actorUserId?: string }, nowMs: number) {
  if (!Number.isInteger(seconds) || seconds <= 0) throw err("bad_clock", "The pick clock must be a whole number of seconds.");
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, draftId);
    if (draft.status !== "active" && draft.status !== "paused") throw err("bad_state", `cannot set the clock of a ${draft.status} draft`);
    const wasOffline = isOfflineDraft(draft);
    const sleep = opts.sleep ?? null;
    const mode = seconds <= LIVE_CLOCK_MAX_SECONDS ? "live" : "slow";
    await tx.update(hostedDrafts).set({
      pickClockSeconds: seconds, mode, status: "active",
      pauseStartMinutes: sleep?.start ?? null, pauseEndMinutes: sleep?.end ?? null, updatedAt: new Date(nowMs),
    }).where(eq(hostedDrafts.id, draftId));
    await saveDraftOptions(tx, draftId, { autopilotAfterMisses: 1, roundClocks: undefined, pauseDays: undefined });
    const fresh = await loadDraft(tx, draftId);
    const by = opts.actorUserId ?? "system";
    await appendEvent(tx, draftId, "clock_set", { by, seconds, mode, sleep });
    if (draft.status === "paused") {
      await appendEvent(tx, draftId, "resumed", { by, remainingSeconds: null });
      await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId: by, action: "draft_resume", payload: { draftId } });
    }
    if (opts.chatLine) await postSystemLine(tx, draftId, opts.chatLine, nowMs);
    if (fresh.currentPickNo == null) return { ok: true as const };
    if (wasOffline || draft.status === "paused") return moveToPick(tx, fresh, fresh.currentPickNo, nowMs);
    const next = deadlineFor(fresh, nowMs, fresh.currentPickNo);
    const old = draft.currentPickDeadline ? new Date(draft.currentPickDeadline) : null;
    const deadline = old && old.getTime() < next.getTime() ? old : next;
    const onClock = (await ownerForPick(tx, fresh, fresh.currentPickNo)).franchiseId;
    if (deadline !== old) {
      await tx.update(hostedDrafts).set({ currentPickDeadline: deadline, updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draftId));
      await appendEvent(tx, draftId, "clock_started", { pickNo: fresh.currentPickNo, franchiseId: onClock, deadline: deadline.toISOString() });
      await enqueueClockNotifications(tx, fresh, onClock, fresh.currentPickNo, deadline, nowMs);
    }
    return { completed: false as const, onClock, deadline };
  });
}
