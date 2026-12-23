/**
 * Move a scheduled draft (Draft tab Change time, Sep 27 2026). The same draft row keeps its order,
 * queues, pool and chat; only scheduled_at (and the time zone, when given) change. Commissioner only,
 * and only while the draft has not started. Members hear about the new time the way they heard about
 * the first one: a league chat line and the draft_scheduled notice.
 *
 * Draft clock: the same route also sets the pick clock (15 seconds to 48 hours; live
 * up to 15 minutes, slow beyond) and the sleep window (pause_start/end_minutes, both null for none). A dynasty,
 * keeper or redraft draft keeps its mode and passes the scheduling checks instead (DS6); an auction's clock stays.
 * Each piece is optional; a body that changes nothing is refused. Rounds change here too.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { notSeededDraft } from "../leagueScope";
import { hostedDrafts, hostedDraftSelections, hostedDraftQueues, hostedDraftChat, hostedDraftEvents, hostedNotifications, hostedLeagues, hostedLeagueAudit } from "../../../shared/models/hostedLeagues";
import { type HostedDb } from "../core/db";
import { DraftEngineError } from "../core/errors";
import { actsAsCommissioner } from "../viewAs";
import { enqueueDraftScheduled, postSystemMessage, closeDraftPoll, duePolls, pollWinner, type DraftPoll } from "./onboarding";
import { draftStartOf, clearDraftStartError, clearDraftStartRecords, priorStateFor, recordDraftDate, forgetDraftDate } from "../draftStart";
import { funClockProblem, funDraftMode, parseSleepWindow, sleepLabel } from "../../../shared/hosted/funDraftClock";
import { draftOptionsOf, isOfflineDraft, pastStartProblem, startupDraftLateProblem, validateDraftConfig, type DraftMode } from "../../../shared/hosted/draftMath";
import { isFootballKind, isSeasonKind } from "../../../shared/hosted/funRules";
import { isAuctionDraft } from "../draftLaunch";
import { isPublicRoom } from "../../../shared/hosted/publicRooms";
import { ET_ZONE, fmtWhenInZone, hoursText } from "../../../shared/hosted/etTime";
import { updateDraftSetup, type DraftSetupCheck } from "../draftOrder";
import { holdStartBeforeKeeperDeadline } from "../draftStartGuard";

const bad = (msg: string) => new DraftEngineError("bad_request", msg);

/** "90 seconds", "2 minutes", "8 hours", "1.5 hours". Pure. */
export function perPick(seconds: number): string {
  if (seconds < 120 || (seconds < 3600 && seconds % 60 !== 0)) return `${seconds} seconds`;
  if (seconds < 3600) return `${seconds / 60} minutes`;
  const h = Math.round((seconds / 3600) * 10) / 10;
  return hoursText(h);
}

/** A start time must be a real date at least a minute out. Pure. */
export function parseNewStart(value: unknown, nowMs: number): Date {
  if (value == null || value === "") throw bad("scheduledAt is required");
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) throw bad("scheduledAt must be a date");
  const past = pastStartProblem(d, nowMs);
  if (past) throw bad(past);
  return d;
}

/** The same IANA check the create path runs. Pure. */
export function parseZone(value: unknown): string | null {
  if (value == null || value === "") return null;
  const tz = String(value).slice(0, 40);
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); } catch { throw bad(`timezone must be an IANA zone such as ${ET_ZONE}`); }
  return tz;
}

/** "Mon, Sep 28, 7:00 PM PDT" in the draft's zone (etTime.fmtWhenInZone, which the Draft Scheduled line prints too). */
export const whenLine = fmtWhenInZone;

export async function rescheduleDraft(
  db: HostedDb,
  league: { id: string; name: string; kind?: string | null; mode?: string | null; seasonYear?: number | null; commissionerUserId: string; settings: any },
  actorUserId: string,
  body: { scheduledAt?: unknown; timezone?: unknown; draftId?: unknown; pickClockSeconds?: unknown; pauseStartMinutes?: unknown; pauseEndMinutes?: unknown; rounds?: unknown },
  nowMs: number,
  /** A caller that says the change its own way (a public room filling, D3) posts this one chat line in place of the moved-draft and clock lines. */
  /** `draftCheck`: the Grand Prize draft warning's guard for a rounds change (updateDraftSetup's `check`). */
  /** `keeperDeadlineHold`: a commissioner's own Change Time; a start on or before the keeper deadline waits for his confirm (draftStartGuard.ts). `app`: the iPhone app's refusal words. */
  opts: { chatLine?: string; football?: boolean; draftCheck?: DraftSetupCheck; keeperDeadlineHold?: boolean; app?: boolean } = {},
) {
  // A football draft's time is checked against its window and backstop first (scheduleFbDraft, football playoff spec D3a).
  if (isFootballKind(league.kind) && !opts.football) throw bad("Football drafts are scheduled from the football league page.");
  const co: string[] = Array.isArray(league.settings?.commissioners?.co) ? league.settings.commissioners.co : [];
  if (!actsAsCommissioner(league, actorUserId) && !co.includes(actorUserId)) throw new DraftEngineError("bad_franchise", "Commissioner only");
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body ?? {}, k);
  const clockGiven = has("pickClockSeconds") && body.pickClockSeconds != null && body.pickClockSeconds !== "";
  const sleepGiven = has("pauseStartMinutes") || has("pauseEndMinutes");
  // Rounds change here too, through the draft settings owner (draftOrder.updateDraftSetup).
  const roundsGiven = has("rounds") && body.rounds != null && body.rounds !== "";
  if (!has("scheduledAt") && !clockGiven && !sleepGiven && !roundsGiven) throw bad("Nothing to change");
  const scheduledAt = has("scheduledAt") || (!clockGiven && !sleepGiven && !roundsGiven) ? parseNewStart(body.scheduledAt, nowMs) : null;
  const zone = parseZone(body.timezone);
  let clock: number | null = null;
  if (clockGiven) { const p = funClockProblem(body.pickClockSeconds); if (p) throw bad(p); clock = Number(body.pickClockSeconds); }
  const sleep = sleepGiven ? parseSleepWindow(body.pauseStartMinutes, body.pauseEndMinutes) : null;
  if (typeof sleep === "string") throw bad(sleep);
  // The league's latest draft (the one the Draft tab shows), or the one named.
  const [draft] = body.draftId
    ? await (db as any).select().from(hostedDrafts).where(and(eq(hostedDrafts.id, String(body.draftId)), eq(hostedDrafts.leagueId, league.id)))
    : await (db as any).select().from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, league.id), notSeededDraft(hostedDrafts.poolFilter))).orderBy(desc(hostedDrafts.createdAt)).limit(1);
  if (!draft) throw new DraftEngineError("not_found", "No draft to move");
  if (draft.status !== "scheduled") throw new DraftEngineError("invalid_state", "The draft has already started; its time cannot change");
  // An offline draft has no clock. Its time moves here like any draft's, though the
  // commissioner starts it; an auction held in person has no time either.
  const offline = isOfflineDraft(draft);
  if (offline && (clockGiven || sleepGiven)) throw bad("An offline draft has no pick clock.");
  if (offline && scheduledAt && (await isAuctionDraft(db, draft.id))) throw bad("An auction held in person has no start time.");
  // DRAFT-5: a startup draft moves to a time before the season's first scored day. A public room's draft
  // runs on FanRanked's own clock, with its Opening Day backstop (publicRooms.ts), so its fill is never refused here.
  if (scheduledAt && league.seasonYear != null && !isPublicRoom(league.settings)) {
    const late = startupDraftLateProblem({ kind: league.kind, mode: league.mode, seasonYear: league.seasonYear, settings: league.settings }, draft.type, scheduledAt);
    if (late) throw bad(late);
  }
  // A start moved to on or before the keeper deadline cuts keepers early: held for the commissioner's confirm.
  // An offline draft's time starts nothing (the commissioner does), so it never cuts keepers early.
  if (scheduledAt && opts.keeperDeadlineHold && !offline) await holdStartBeforeKeeperDeadline(db, league, { type: draft.type, scheduledAt }, { app: opts.app, nowMs });
  // DS6: a dynasty, keeper or redraft draft's clock and pause window pass the checks scheduling runs (validateDraftConfig
  // with its stored options) and keep the draft's mode: a slow draft never turns live here while it still sleeps
  // overnight or keeps Days Off. An auction's bid clock lives in its own settings, so its pick clock never changes here.
  const seasonDraft = isSeasonKind(league.kind) && !opts.football;
  if (seasonDraft && (clockGiven || sleepGiven)) {
    if (clockGiven && (await isAuctionDraft(db, draft.id))) throw bad("An auction's bid clock is set with the auction, so Change Time cannot change it.");
    const errs = validateDraftConfig({
      teamCount: Array.isArray(draft.draftOrder) ? draft.draftOrder.length : 0, rounds: Number(draft.rounds), mode: draft.mode as DraftMode,
      pickClockSeconds: clock ?? Number(draft.pickClockSeconds), pauseStartMinutes: sleep ? sleep.start : draft.pauseStartMinutes, pauseEndMinutes: sleep ? sleep.end : draft.pauseEndMinutes,
      thirdRoundReversal: !!draft.thirdRoundReversal, type: draft.type, options: draftOptionsOf(draft),
    });
    if (errs.length) throw bad(errs.join("; "));
  }
  if (roundsGiven && Number(body.rounds) !== Number(draft.rounds)) await updateDraftSetup(db, draft.id, { rounds: body.rounds }, actorUserId, nowMs, { check: opts.draftCheck });
  if (!scheduledAt && !clockGiven && !sleepGiven) {
    const [now] = await (db as any).select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
    return { draft: { id: now.id, scheduledAt: now.scheduledAt ? new Date(now.scheduledAt).toISOString() : null, timezone: now.timezone, status: now.status, mode: now.mode, rounds: now.rounds, pickClockSeconds: now.pickClockSeconds, pauseStartMinutes: now.pauseStartMinutes, pauseEndMinutes: now.pauseEndMinutes } };
  }
  const timezone = zone ?? draft.timezone ?? ET_ZONE;
  const patch: Record<string, unknown> = { timezone, updatedAt: new Date(nowMs) };
  if (scheduledAt) patch.scheduledAt = scheduledAt;
  if (clock != null) { patch.pickClockSeconds = clock; if (!seasonDraft) patch.mode = funDraftMode(clock); }
  if (sleep) { patch.pauseStartMinutes = sleep.start; patch.pauseEndMinutes = sleep.end; }
  const [row] = await (db as any).update(hostedDrafts).set(patch)
    .where(and(eq(hostedDrafts.id, draft.id), eq(hostedDrafts.status, "scheduled"))).returning();
  if (!row) throw new DraftEngineError("invalid_state", "The draft has already started; its time cannot change");
  if (scheduledAt) {
    // WP4 4.2: a new start time wipes the record of the start that failed, so the clock worker tries again.
    if (draftStartOf(league.settings).error) await clearDraftStartError(db, league.id, nowMs);
    // X01: the league's Draft key date moves with the draft.
    await recordDraftDate(db, league, { type: draft.type, scheduledAt: row.scheduledAt, timezone: row.timezone }, nowMs);
    // Each in its own savepoint: a caller's transaction (a public room filling, D3) survives a chat line or notice that fails.
    await (db as any).transaction((sp: any) => postSystemMessage(sp, league.id, opts.chatLine ?? `The commissioner moved the draft to ${whenLine(scheduledAt, timezone)}.`)).catch(() => {});
    await (db as any).transaction((sp: any) => enqueueDraftScheduled(sp, league, { id: row.id, scheduledAt: row.scheduledAt, mode: row.mode, rounds: row.rounds, format: (row as any).format ?? "snake" }))
      .catch((e: any) => console.warn("[hosted-fun] draft_scheduled notice:", e?.message ?? e));
  }
  const clockChanged = clock != null && clock !== draft.pickClockSeconds;
  const sleepChanged = !!sleep && (sleep.start !== draft.pauseStartMinutes || sleep.end !== draft.pauseEndMinutes);
  if ((clockChanged || sleepChanged) && !opts.chatLine) {
    const zoneAbbr = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "short" }).formatToParts(new Date(nowMs)).find((p) => p.type === "timeZoneName")?.value ?? "";
    const bits = [clockChanged ? `The pick clock is now ${perPick(row.pickClockSeconds)} per pick.` : "",
      sleepChanged ? (row.pauseStartMinutes == null ? "The clock no longer sleeps overnight." : `${sleepLabel(row.pauseStartMinutes, row.pauseEndMinutes, zoneAbbr)}.`) : ""].filter(Boolean);
    await postSystemMessage(db, league.id, bits.join(" ")).catch(() => {});
  }
  return { draft: { id: row.id, scheduledAt: row.scheduledAt ? new Date(row.scheduledAt).toISOString() : null, timezone: row.timezone, status: row.status, mode: row.mode, rounds: row.rounds, pickClockSeconds: row.pickClockSeconds, pauseStartMinutes: row.pauseStartMinutes, pauseEndMinutes: row.pauseEndMinutes } };
}

// ── Draft-time poll: use the winner (WP4 4.5) ────────────────────────────────

export interface PollApplied { closed: boolean; winner: string | null; applied: boolean; reason: string | null; poll: DraftPoll | null }

/** How a poll's winning time is applied: rescheduleDraft, or a kind's own scheduler (the football one checks its window first, D5). */
export type PollRescheduler = (db: HostedDb, league: any, actorUserId: string, body: { scheduledAt: string }, nowMs: number) => Promise<unknown>;

/**
 * Close the league's draft-time poll (if still open) and move the scheduled draft to the winning time through
 * rescheduleDraft, which posts the chat line and the draft_scheduled notice. Ties go to the earliest option
 * (pollWinner). With no scheduled draft to move, or a winning time already past, the poll still closes and the
 * chat says what won, so the commissioner can schedule by hand. Commissioner (or co-commissioner) only.
 */
export async function applyDraftPollWinner(
  db: HostedDb, league: { id: string; name: string; commissionerUserId: string; settings: any }, actorUserId: string, nowMs: number,
  opts: { reschedule?: PollRescheduler } = {},
): Promise<PollApplied> {
  const co: string[] = Array.isArray(league.settings?.commissioners?.co) ? league.settings.commissioners.co : [];
  if (!actsAsCommissioner(league, actorUserId) && !co.includes(actorUserId)) throw new DraftEngineError("bad_franchise", "Commissioner only");
  const poll: DraftPoll | undefined = league.settings?.draftPoll;
  if (!poll) throw new DraftEngineError("not_found", "There is no draft time poll.");
  const idx = pollWinner(poll);
  const winner = idx == null ? null : poll.options[idx];
  const closed = await closeDraftPoll(db, league.id, nowMs);
  if (!winner) {
    await postSystemMessage(db, league.id, "The draft time poll closed with no options to choose from.").catch(() => {});
    return { closed: true, winner: null, applied: false, reason: "no options", poll: closed };
  }
  const votes = Object.values(poll.votes ?? {}).filter((v) => v === idx).length;
  const fresh = { ...league, settings: { ...(league.settings ?? {}), draftPoll: closed } };
  try {
    await (opts.reschedule ?? rescheduleDraft)(db, fresh, actorUserId, { scheduledAt: winner }, nowMs);
    return { closed: true, winner, applied: true, reason: null, poll: closed };
  } catch (e) {
    const reason = e instanceof DraftEngineError ? e.message : String((e as any)?.message ?? e);
    const when = whenLine(new Date(winner), ET_ZONE);
    await postSystemMessage(db, league.id, `The draft time poll closed: ${when} won with ${votes} vote${votes === 1 ? "" : "s"}. The draft was not moved (${reason}); the commissioner schedules it by hand.`).catch(() => {});
    return { closed: true, winner, applied: false, reason, poll: closed };
  }
}

/**
 * The fun worker's step: every open poll past its closesAt closes. With autoApply the draft moves to the winner
 * (applyDraftPollWinner, acting as the commissioner); without it the chat hears the result and the commissioner
 * presses Use the Winner. A league's failure never stops the next league's poll. Football leagues' polls close from
 * the football tick instead (`football: true` with its scheduler, fb/draftTime.ts), never from the fun worker.
 */
export async function closeDuePolls(db: HostedDb, nowMs: number, opts: { football?: boolean; reschedule?: PollRescheduler } = {}): Promise<{ closed: number; applied: number }> {
  const out = { closed: 0, applied: 0 };
  for (const league of await duePolls(db, nowMs)) {
    if (isFootballKind(league.kind) !== !!opts.football) continue;
    try {
      const poll: DraftPoll = league.settings.draftPoll;
      if (poll.autoApply) {
        const r = await applyDraftPollWinner(db, league, league.commissionerUserId, nowMs, { reschedule: opts.reschedule });
        out.closed++;
        if (r.applied) out.applied++;
        continue;
      }
      await closeDraftPoll(db, league.id, nowMs);
      out.closed++;
      const idx = pollWinner(poll);
      if (idx != null) {
        const votes = Object.values(poll.votes ?? {}).filter((v) => v === idx).length;
        await postSystemMessage(db, league.id, `The draft time poll closed: ${whenLine(new Date(poll.options[idx]), ET_ZONE)} won with ${votes} vote${votes === 1 ? "" : "s"}. The commissioner can use it from the Draft tab.`).catch(() => {});
      }
    } catch (e: any) {
      if (String(e?.message ?? e).includes("does not exist")) throw e;
      console.warn(`[hosted-fun] draft poll ${league.id}:`, e?.message ?? e);
    }
  }
  return out;
}


// ── Cancel a scheduled draft (WP4 4.7) ──────────────────────────────────────

/**
 * Delete a draft that has not started: its row (the auction columns live on the same row), its queues, chat,
 * events and any pending notices (superseded), and put the league back in the state it had before the draft was
 * scheduled (settings.draftStart.priorState, else setup for a league left in predraft). Refused once the draft has
 * started or holds any selection (an offline draft's entered picks count). Pick rows from ensureStartupPicks stay:
 * they are league assets that may already have been traded, and the next startup draft reuses them. Commissioner
 * only (the route checks);
 */
export async function cancelScheduledDraft(
  db: HostedDb, league: { id: string; kind?: string | null; state?: string | null; settings: any }, draftId: string, actorUserId: string, nowMs: number,
  /** A caller that says it its own way (a public room closing, E2) posts this chat line in place of the cancelled-draft line. */
  opts: { chatLine?: string } = {},
) {
  // A football league holds one draft for its whole life (spec 2.12): clearing the time unschedules it, never a delete (D8).
  if (isFootballKind(league.kind)) throw new DraftEngineError("bad_kind", "A football league keeps its draft. Clear the draft time instead.");
  const out = await (db as any).transaction(async (tx: any) => {
    const [draft] = await tx.select().from(hostedDrafts).where(and(eq(hostedDrafts.id, draftId), eq(hostedDrafts.leagueId, league.id))).for("update");
    if (!draft) throw new DraftEngineError("not_found", "No draft to cancel");
    if (draft.status !== "scheduled") throw new DraftEngineError("bad_state", "Only a draft that has not started can be cancelled.");
    const [{ n }] = await tx.select({ n: sql<number>`count(*)` }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draftId));
    if (Number(n) > 0) throw new DraftEngineError("bad_state", "This draft already has picks on the board, so it cannot be cancelled. Undo them first.");
    const [lg] = await tx.select({ state: hostedLeagues.state, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, league.id)).for("update");
    const prior = priorStateFor(lg?.settings, lg?.state);
    await tx.update(hostedNotifications).set({ status: "superseded" }).where(and(eq(hostedNotifications.draftId, draftId), eq(hostedNotifications.status, "pending")));
    await tx.delete(hostedDraftQueues).where(eq(hostedDraftQueues.draftId, draftId));
    await tx.delete(hostedDraftChat).where(eq(hostedDraftChat.draftId, draftId));
    await tx.delete(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draftId));
    await tx.delete(hostedDrafts).where(eq(hostedDrafts.id, draftId));
    // Supplemental and reserve drafts never moved the league out of in_season; only a league the draft put in predraft moves back.
    const restore = lg?.state === "predraft" && prior !== "predraft";
    if (restore) await tx.update(hostedLeagues).set({ state: prior, updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, league.id));
    await tx.insert(hostedLeagueAudit).values({
      leagueId: league.id, actorUserId, action: "draft_cancelled",
      payload: { draftId, type: draft.type, mode: draft.mode, format: (draft as any).format ?? "snake", scheduledAt: draft.scheduledAt ? new Date(draft.scheduledAt).toISOString() : null, from: lg?.state ?? null, to: restore ? prior : lg?.state ?? null },
    });
    return { draft, restored: restore ? prior : null };
  });
  await clearDraftStartRecords(db, league.id, nowMs);
  // X01: the cancelled draft's day leaves the league's Key Dates (unless the date was changed since).
  await forgetDraftDate(db, league, out.draft, nowMs);
  const when = out.draft.scheduledAt ? ` set for ${whenLine(new Date(out.draft.scheduledAt), out.draft.timezone ?? ET_ZONE)}` : "";
  await postSystemMessage(db, league.id, opts.chatLine ?? `The commissioner cancelled the ${out.draft.mode === "offline" ? "offline draft" : "scheduled draft"}${when}. Rosters are unchanged.${out.restored ? " The league is back in setup." : ""}`).catch(() => {});
  return { cancelled: true, draftId, state: out.restored };
}
