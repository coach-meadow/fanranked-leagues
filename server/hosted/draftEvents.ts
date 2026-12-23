import { siteName } from "../../league-site/identity";
/**
 * A draft's event log and its row locks: every change to a draft is written here under the next number, which open
 * rooms, the Discord mirror and a replay all read. Also the refusals a draft write answers with.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { hostedDrafts, hostedDraftChat, hostedDraftEvents, type HostedDraft } from "../../shared/models/hostedLeagues";
import { fieldAt } from "@shared/hosted/jsonRead";
import { wakeDraftStream } from "./draftStream";
import type { HostedDb } from "./core/db";
import { DraftEngineError, err } from "./core/errors";

/**
 * Every write to a draft takes its row lock first, so a manual pick, the clock's
 * autopick and a chat line landing in the same instant run one after another: the later one reads
 * the committed state (the pick already made, the next event number) instead of colliding on the
 * (draft_id, pick_no) or (draft_id, seq) unique index. Postgres re-reads the newest row version
 * after the wait, so a pick that lost the race sees the clock has moved and fails cleanly.
 */
export async function loadDraft(tx: HostedDb, draftId: string): Promise<HostedDraft> {
  const [draft]: HostedDraft[] = await tx.select().from(hostedDrafts).where(eq(hostedDrafts.id, draftId)).for("update");
  if (!draft) throw err("not_found", `draft ${draftId} not found`);
  return draft;
}

/** Take the draft's row lock inside a transaction (a no-op when this transaction already holds it). */
export async function lockDraftRow(tx: HostedDb, draftId: string): Promise<void> {
  await tx.select({ id: hostedDrafts.id }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId)).for("update");
}

/**
 * Take the row lock of every draft of a league that can still spend a pick (scheduled, active or paused), in id order
 * (SD4). A trade that moves picks takes them before it checks its pick rows, as every pick takes its draft's lock before
 * it marks its pick row used: a pick made in the same instant then lands first (the trade sees the pick spent and is
 * refused) or waits for the trade, and the two can no longer cross or deadlock.
 */
export async function lockLeagueDraftRows(tx: HostedDb, leagueId: string): Promise<void> {
  await tx.select({ id: hostedDrafts.id }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, leagueId), inArray(hostedDrafts.status, ["scheduled", "active", "paused"])))
    .orderBy(asc(hostedDrafts.id)).for("update");
}

/** What a pick that lost a race says: the room refreshes and shows the pick that was made. */
export const PICK_RACE_MESSAGE = "That pick was just made. Refreshing.";

/**
 * HTTP status and body for a draft engine failure, or null when the error is not one of ours.
 * A stale pick (the clock moved on) and a unique-index collision on a pick (Postgres 23505) are
 * both a race the caller lost, never a server fault: 409 with the friendly line.
 */
export function draftErrorResponse(e: unknown): { status: number; body: { error: string; code: string } } | null {
  if (e instanceof DraftEngineError) {
    if (e.code === "stale_pick") return { status: 409, body: { error: PICK_RACE_MESSAGE, code: e.code } };
    const status = e.code === "not_found" ? 404
      : e.code === "not_your_pick" || e.code === "bad_franchise" ? 403
      : e.code === "dues_stripe_unconfigured" ? 503
      : e.code === "team_locked" || e.code === "move_off" ? 423
      : 409;
    return { status, body: { error: e.message, code: e.code } };
  }
  // Only a collision on the draft's picks or events is a lost race; other unique indexes keep their own handling.
  const pg = fieldAt(e, "cause", "code") ? fieldAt(e, "cause") : e;
  const where = `${fieldAt(pg, "table") ?? ""} ${fieldAt(pg, "constraint") ?? ""}`;
  if (fieldAt(pg, "code") === "23505" && /hosted_draft_(selections|events)|hosted_selections_|hosted_events_seq/.test(where)) return { status: 409, body: { error: PICK_RACE_MESSAGE, code: "pick_race" } };
  return null;
}

/** The next event number in a draft, with the draft row held so two writers never take the same one. */
export async function nextEventSeq(tx: HostedDb, draftId: string): Promise<number> {
  // Chat and every other event writer serialize on the draft row too, so two events never take the same number.
  await lockDraftRow(tx, draftId);
  return (await latestEventSeq(tx, draftId)) + 1;
}

export async function appendEvent(tx: HostedDb, draftId: string, type: string, payload: unknown) {
  const seq = await nextEventSeq(tx, draftId);
  await tx.insert(hostedDraftEvents).values({ draftId, seq, type, payload });
  scheduleDraftMirror(draftId);
  wakeDraftStream(draftId, seq);
  return seq;
}

// ── Discord mirror ─────────────────────────────────────────────
// The bot boot hands over the real database; without it (tests, no Discord) nothing is scheduled.
// The mirror runs a moment after the transaction so it reads committed rows, and one timer per
// draft coalesces a burst (a pick plus the next clock start) into one post.
let mirrorDb: HostedDb | null = null;

const mirrorTimers = new Map<string, NodeJS.Timeout>();
export function setDraftMirrorDb(db: HostedDb | null): void { mirrorDb = db; }

function scheduleDraftMirror(draftId: string): void {
  if (!mirrorDb) return;
  const prev = mirrorTimers.get(draftId);
  if (prev) clearTimeout(prev);
  const t = setTimeout(() => {
    mirrorTimers.delete(draftId);
    import("../discord/draftFeed").then((m) => m.afterDraftChange(mirrorDb!, draftId)).catch(() => undefined);
  }, 1500);
  t.unref?.();
  mirrorTimers.set(draftId, t);
}

/** A FanRanked line in the draft room's chat, streamed to the room like any message. */
export async function postSystemLine(tx: HostedDb, draftId: string, body: string, nowMs: number): Promise<void> {
  const [msg] = await tx.insert(hostedDraftChat).values({ draftId, userId: "system", body }).returning();
  await appendEvent(tx, draftId, "chat", { messageId: msg.id, userId: "system", displayName: `${siteName()}`, body, source: "site", at: new Date(nowMs).toISOString() });
}

/** Ordered event feed since a sequence number (reconnect-safe realtime). */
export async function eventsSince(db: HostedDb, draftId: string, afterSeq: number, limit = 200) {
  return db
    .select()
    .from(hostedDraftEvents)
    .where(and(eq(hostedDraftEvents.draftId, draftId), sql`${hostedDraftEvents.seq} > ${afterSeq}`))
    .orderBy(asc(hostedDraftEvents.seq))
    .limit(limit);
}

/**
 * The draft's last event number, 0 before any (draft room overhaul #8). The draft detail reads it before anything else,
 * so everything it reads after is at least that new, and a room patches its copy from the next event on.
 */
export async function latestEventSeq(db: HostedDb, draftId: string): Promise<number> {
  const [row] = await db
    .select({ max: sql<number>`coalesce(max(${hostedDraftEvents.seq}), 0)` })
    .from(hostedDraftEvents)
    .where(eq(hostedDraftEvents.draftId, draftId));
  return Number(row?.max ?? 0);
}
