/**
 * Draft room stream (FR-DFT-7 realtime; ticket auth Sep 26 2026): the handler
 * behind GET /api/hosted/drafts/:id/stream.
 *
 * Before this, the route sat behind isAuthenticated, which only sees a user
 * when the request carries "Authorization: Bearer". EventSource cannot send
 * that header, so every connect got a 401 and the client retried every
 * 2.5 seconds for as long as the room was open. Now the client first POSTs
 * /api/hosted/drafts/:id/stream/ticket (a normal bearer request) for a
 * two-minute draft ticket (liveToken.ts, purpose "draft") and opens
 * /stream?t=<ticket>&after=<seq>. A request that does carry a bearer (a
 * server-side client, curl) still works without a ticket.
 *
 * Sequence-numbered: ?after=<seq> on reconnect misses nothing. Each
 * connection replays from its own cursor when it opens; after that one
 * 1.5 s poll per draft serves every connection in the room. The poll reads once per
 * distinct cursor, and every connection in a room shares one cursor once it
 * has caught up, so a room costs one query per tick. Swap the poll for
 * LISTEN/NOTIFY behind this same handler if it ever shows up in profiles.
 *
 * Wake: waiting for that poll put 0.75 s on average between a
 * pick and every room seeing it. The engines now call wakeDraftStream as they
 * write an event, and the room reads it right away. They call it inside the
 * transaction, so the first read can come before the commit: the room reads
 * again on DRAFT_WAKE_DELAYS_MS until its streams have the event, then stops.
 * A write that rolled back wakes nothing past the last delay, and the poll
 * stays as the safety net (a deploy overlap's other instance, a wake that gave
 * up on a slow commit).
 *
 * Blocks: a stream reads who its user blocked as it
 * opens, and a block or unblock pushes the new list to that user's open
 * streams (pushHiddenUsers). Each stream masks those lines on its own write;
 * the room's shared read stays one query.
 */
import { maskBlockedEvent } from "@shared/hosted/chatSafety";
import { verifyDraftTicket } from "./liveToken";
import { trackSseStream } from "../lib/sseRegistry";

export const DRAFT_STREAM_POLL_MS = 1_500;
export const DRAFT_STREAM_HEARTBEAT_MS = 25_000;
/**
 * Every this many heartbeats (about three minutes) the stream checks its user is still in the league, and ends when
 * not (DC12, Nov 22 2026): a manager removed mid-draft stops getting picks and chat without waiting for a reconnect.
 */
export const DRAFT_STREAM_MEMBER_CHECK_BEATS = 7;
/** How long after a wake the room reads, then waits again while the commit has not landed: 25 ms to 775 ms in all. */
export const DRAFT_WAKE_DELAYS_MS: readonly number[] = [25, 50, 100, 200, 400];
/**
 * The most streams one user holds open in one draft's room (tabs, a phone, a commissioner's second window). Opening
 * another closes that user's oldest, so held-open streams (each one more read per tick at a cursor of its own) stay
 * bounded however many a ticket opens.
 */
export const DRAFT_STREAMS_PER_USER_MAX = 8;

let wakeRooms: ((draftId: string, seq: number) => void) | null = null;
/** An event was just written: the draft's open streams read it now instead of on the next poll. Nothing happens with no room open. */
export function wakeDraftStream(draftId: string, seq: number): void { wakeRooms?.(draftId, seq); }

let queueRooms: ((draftId: string, franchiseId: string, saveId: string | null) => void) | null = null;
/**
 * A team's draft queue was saved, from anywhere (the website, the app, Queue from Board), and committed (DC1, Nov 22
 * 2026). The team's own website rooms on this server hear `queue_saved` at once and read their queue again through the
 * draft detail. The signal names the team and, for a website save, the save's own id (so the room that made it knows
 * its echo), never the queue, the switches or the watch list. It goes only to ticket streams whose user runs that team
 * (owner or co-manager), never to a bearer stream (the app), a spectator or an admin viewing, and it is not written to
 * the draft's event log. In memory only: a room on another server instance does not hear it and catches up on its next
 * read of the draft (back on the page, a full read after picks, or any event that reads the detail again).
 */
export function signalQueueSaved(draftId: string, franchiseId: string, saveId?: string | null): void { queueRooms?.(draftId, franchiseId, saveId ?? null); }

const NO_ONE: ReadonlySet<string> = new Set();
const hiddenWatchers = new Map<string, Set<(hidden: ReadonlySet<string>) => void>>();

/** This user's blocks changed: their open streams use the new list from the next event on. */
export function pushHiddenUsers(userId: string, hidden: ReadonlySet<string>): void {
  hiddenWatchers.get(userId)?.forEach((apply) => apply(hidden));
}

function watchHiddenUsers(userId: string, apply: (hidden: ReadonlySet<string>) => void): () => void {
  const mine = hiddenWatchers.get(userId) ?? new Set();
  hiddenWatchers.set(userId, mine.add(apply));
  return () => { mine.delete(apply); if (!mine.size) hiddenWatchers.delete(userId); };
}

export interface DraftStreamDeps {
  /** The draft and whether this user is a member of its league; null when the draft does not exist. */
  /** `claim.va` is the signed admin context from the ticket (draftAccess.ts), absent for a bearer or a plain ticket. */
  loadMembership: (draftId: string, userId: string, claim?: { va?: string }) => Promise<{ draft: { id: string }; isMember: boolean; /** The user's own teams here, co-managed ones included (queue_saved). */ owned?: readonly { id: string }[] } | null>;
  eventsSince: (draftId: string, afterSeq: number) => Promise<any[]>;
  /** The draft's newest event (latestEventSeq): a cursor past it is read from there, so it shares the room's read. */
  latestSeq?: (draftId: string) => Promise<number>;
  verifyTicket?: (ticket: unknown, draftId: string) => { userId: string; va?: string } | null;
  /** Presence (draftPresence.ts): called once the stream is up; the returned function runs when it closes. */
  onOpen?: (draftId: string, userId: string) => () => void;
  /** Who this user blocked (chatSafety.ts): their chat lines reach this stream masked. Read as the stream opens. */
  hiddenUsers?: (userId: string) => Promise<ReadonlySet<string>>;
  pollMs?: number;
  heartbeatMs?: number;
  /** Heartbeats between membership checks (DRAFT_STREAM_MEMBER_CHECK_BEATS). */
  memberCheckBeats?: number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (t: unknown) => void;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
}

/** Who is opening the stream: the bearer user when the header was sent, else the ticket's user. */
export function draftStreamUser(req: any, draftId: string, verify: (t: unknown, id: string) => { userId: string } | null = verifyDraftTicket): string | null {
  return draftStreamClaim(req, draftId, verify)?.userId ?? null;
}

/** The stream's user plus the ticket's signed admin context (`va`), when a ticket opened it. */
export function draftStreamClaim(req: any, draftId: string, verify: (t: unknown, id: string) => { userId: string; va?: string } | null = verifyDraftTicket): { userId: string; va?: string } | null {
  if (req.user?.id) return { userId: req.user.id };
  return verify(req.query?.t, draftId) ?? null;
}

/** One open stream as the room's poll sees it: where it has read up to and how to send it a chunk. */
interface Subscriber {
  cursor: number;
  write: (chunk: string) => void;
  /** Its own replay is running; the room's poll leaves it alone until that finishes. */
  busy: boolean;
  /** Whose chat lines this stream's user blocked. */
  hidden?: ReadonlySet<string>;
  /** The teams whose queue_saved this stream hears: its user's own teams, on a website (ticket) stream only. */
  teams?: ReadonlySet<string>;
  /** Whose stream it is (DRAFT_STREAMS_PER_USER_MAX), and how the room closes it when the same user opens one too many. */
  userId?: string;
  close?: () => void;
}

/** One draft's open streams: the poll, and the wake on top of it. */
interface Room {
  subs: Set<Subscriber>;
  timer: unknown;
  busy: boolean;
  /** The newest event a wake announced. */
  wanted: number;
  /** Which of DRAFT_WAKE_DELAYS_MS comes next. */
  wakeTry: number;
  wakeTimer: unknown;
}

/** Send a subscriber the events past its cursor, in order, moving the cursor as each goes out. */
function deliver(sub: Subscriber, events: any[]): void {
  for (const ev of events) {
    if (!(Number(ev.seq) > sub.cursor)) continue;
    sub.cursor = ev.seq;
    const shown = maskBlockedEvent(ev, sub.hidden ?? NO_ONE);
    sub.write(`id: ${ev.seq}\nevent: ${shown.type}\ndata: ${JSON.stringify(shown)}\n\n`);
  }
}

/**
 * One poll per draft, fanned out to every open stream of that draft. The poll starts with the room's first
 * stream and stops when the last one leaves. Each tick reads once per distinct cursor (a room that has caught
 * up shares one), so a stream that reconnected far behind catches up on its own read without holding the rest
 * back. A failed read is logged and the streams stay open for the next tick; a write never blocks (a dead
 * socket's write is swallowed and its close handler unsubscribes it).
 */
export function createDraftRooms(
  eventsSince: (draftId: string, afterSeq: number) => Promise<any[]>,
  pollMs: number,
  every: (fn: () => void, ms: number) => unknown,
  stop: (t: unknown) => void,
  later: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms),
  cancel: (t: unknown) => void = (t) => clearTimeout(t as any),
) {
  const rooms = new Map<string, Room>();

  const tick = async (draftId: string) => {
    const room = rooms.get(draftId);
    if (!room || room.busy) return;
    room.busy = true;
    try {
      const byCursor = new Map<number, Subscriber[]>();
      for (const sub of Array.from(room.subs)) {
        if (sub.busy) continue;
        const list = byCursor.get(sub.cursor);
        if (list) list.push(sub); else byCursor.set(sub.cursor, [sub]);
      }
      for (const [cursor, subs] of Array.from(byCursor.entries())) {
        let events: any[];
        try { events = await eventsSince(draftId, cursor); } catch (err) {
          console.error("[hosted] draft stream poll error:", err);
          continue;
        }
        for (const sub of subs) if (room.subs.has(sub) && !sub.busy) deliver(sub, events);
      }
    } finally { room.busy = false; }
  };

  /** A stream the room can read for is still short of the event it was woken for. */
  const behind = (room: Room) => Array.from(room.subs).some((sub) => !sub.busy && sub.cursor < room.wanted);

  const armWake = (draftId: string, room: Room) => {
    if (room.wakeTimer != null || room.wakeTry >= DRAFT_WAKE_DELAYS_MS.length) return;
    room.wakeTimer = later(() => {
      room.wakeTimer = null;
      room.wakeTry++;
      void tick(draftId).then(() => { if (rooms.get(draftId) === room && behind(room)) armWake(draftId, room); });
    }, DRAFT_WAKE_DELAYS_MS[room.wakeTry]);
  };

  return {
    /** A team's queue was saved: tell that team's own streams in this draft, with nothing of the queue in it. */
    queueSaved(draftId: string, franchiseId: string, saveId: string | null): void {
      const room = rooms.get(draftId);
      if (!room) return;
      const frame = `event: queue_saved\ndata: ${JSON.stringify(saveId ? { franchiseId, saveId } : { franchiseId })}\n\n`;
      for (const sub of Array.from(room.subs)) if (sub.teams?.has(franchiseId)) sub.write(frame);
    },
    /** An event was written: read it now, and again while its commit has not landed. */
    wake(draftId: string, seq: number): void {
      const room = rooms.get(draftId);
      if (!room) return;
      room.wanted = Math.max(room.wanted, seq);
      // A longer wait under way gives way to the first delay: a pick's next event usually comes just before its commit.
      if (room.wakeTimer != null && room.wakeTry > 0) { cancel(room.wakeTimer); room.wakeTimer = null; }
      room.wakeTry = 0;
      armWake(draftId, room);
    },
    /** Add a stream to its draft's room (starting the poll on the first); returns the leave function. */
    join(draftId: string, sub: Subscriber): () => void {
      let room = rooms.get(draftId);
      if (!room) {
        room = { subs: new Set(), timer: null, busy: false, wanted: 0, wakeTry: 0, wakeTimer: null };
        rooms.set(draftId, room);
        room.timer = every(() => { void tick(draftId); }, pollMs);
      }
      // One user's streams past the limit: the oldest (a Set keeps the order they joined) is closed.
      if (sub.userId != null) {
        const same = Array.from(room.subs).filter((s) => s.userId === sub.userId);
        for (const old of same.slice(0, Math.max(0, same.length - DRAFT_STREAMS_PER_USER_MAX + 1))) {
          room.subs.delete(old);
          try { old.close?.(); } catch { /* socket gone */ }
        }
      }
      room.subs.add(sub);
      const mine = room;
      return () => {
        if (!mine.subs.delete(sub)) return;
        if (mine.subs.size === 0) {
          stop(mine.timer);
          if (mine.wakeTimer != null) { cancel(mine.wakeTimer); mine.wakeTimer = null; }
          if (rooms.get(draftId) === mine) rooms.delete(draftId);
        }
      };
    },
    /** Test hooks: run one tick now; how many rooms are polling. */
    tick,
    size: () => rooms.size,
  };
}

export function createDraftStreamHandler(deps: DraftStreamDeps) {
  const verify = deps.verifyTicket ?? verifyDraftTicket;
  const pollMs = deps.pollMs ?? DRAFT_STREAM_POLL_MS;
  const heartbeatMs = deps.heartbeatMs ?? DRAFT_STREAM_HEARTBEAT_MS;
  const checkBeats = Math.max(1, deps.memberCheckBeats ?? DRAFT_STREAM_MEMBER_CHECK_BEATS);
  const every = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const stop = deps.clearInterval ?? ((t) => clearInterval(t as any));
  const rooms = createDraftRooms(deps.eventsSince, pollMs, every, stop, deps.setTimeout, deps.clearTimeout);
  wakeRooms = rooms.wake;
  queueRooms = rooms.queueSaved;

  return async function draftStream(req: any, res: any) {
    try {
      const draftId = String(req.params.id);
      const claim = draftStreamClaim(req, draftId, verify);
      if (!claim) return res.status(401).json({ error: "Draft stream ticket expired" });
      // A client that leaves while the reads below run has closed already, and a close is not sent again: such a stream
      // never joins the room, or it would stay subscribed, polled and present until the server restarts.
      let gone = false;
      const markGone = () => { gone = true; };
      res.on?.("close", markGone);
      const dm = claim.va ? await deps.loadMembership(draftId, claim.userId, { va: claim.va }) : await deps.loadMembership(draftId, claim.userId);
      if (!dm) return res.status(404).json({ error: "Draft not found" });
      if (!dm.isMember) return res.status(403).json({ error: "Not a member" });
      // A whole, non-negative cursor no later than the draft's newest event, so it meets the room's read once caught up.
      let cursor = Math.max(0, Math.floor(Number(req.query?.after) || 0));
      if (cursor > 0 && deps.latestSeq) {
        try { cursor = Math.min(cursor, await deps.latestSeq(dm.draft.id)); } catch { /* keep the cursor sent */ }
      }
      res.off?.("close", markGone);
      if (gone) return;

      res.status(200);
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders?.();
      trackSseStream(res); // shutdown ends it; the browser reconnects to the new instance

      let closed = false;
      const write = (chunk: string) => {
        if (closed) return;
        try { res.write(chunk); res.flush?.(); } catch { /* socket gone; close handler cleans up */ }
      };
      // retry: the browser's own delay if the socket drops; the client takes over with a fresh ticket anyway.
      write(`retry: 5000\nevent: ready\ndata: ${JSON.stringify({ draftId: dm.draft.id, after: cursor })}\n\n`);

      const sub: Subscriber = { cursor, write, busy: true, userId: claim.userId };
      // queue_saved (DC1): a website stream of a member running teams here, never the app's bearer stream or an admin viewing.
      const teamsOf = (m: { owned?: readonly { id: string }[] } | null) => (req.user?.id || claim.va ? undefined : new Set((m?.owned ?? []).map((f) => f.id)));
      sub.teams = teamsOf(dm);
      // Replay from this connection's own cursor first (Last-Event-ID semantics), then ride the room's poll.
      // The room's poll skips a connection while its replay runs, so nothing is written twice or out of order.
      const unsubscribe = rooms.join(dm.draft.id, sub);
      // Keep intermediaries from closing an idle stream. A browser's EventSource never shows a comment line to the page,
      // so a stream opened with a ticket (the website's room) gets a named ping it can time out on (DC6, Nov 22 2026);
      // a bearer stream (the app, a server-side client) keeps the comment it has always had.
      const ping = req.user?.id ? ": ping\n\n" : "event: ping\ndata: {}\n\n";
      let beats = 0;
      const heartbeat = every(() => {
        write(ping);
        if (++beats % checkBeats === 0) void stillMember();
      }, heartbeatMs);
      // DC12: a member removed from the league (or a draft deleted) loses the stream at the next check. A failed read
      // leaves it open for the next one.
      const stillMember = async () => {
        let again: { isMember: boolean; owned?: readonly { id: string }[] } | null;
        try { again = claim.va ? await deps.loadMembership(draftId, claim.userId, { va: claim.va }) : await deps.loadMembership(draftId, claim.userId); } catch { return; }
        if (closed) return;
        if (again && again.isMember) { sub.teams = teamsOf(again); return; }
        cleanup();
        try { res.end?.(); } catch { /* socket gone */ }
      };
      let leave: (() => void) | null = null;
      try { leave = deps.onOpen?.(dm.draft.id, claim.userId) ?? null; } catch { /* presence never blocks the stream */ }
      const unwatch = watchHiddenUsers(claim.userId, (hidden) => { sub.hidden = hidden; });
      const cleanup = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        unwatch();
        stop(heartbeat);
        try { leave?.(); } catch { /* ignore */ }
      };
      req.on?.("close", cleanup);
      res.on?.("close", cleanup);
      // Closed by the room when this user opens one stream too many (DRAFT_STREAMS_PER_USER_MAX).
      sub.close = () => { cleanup(); try { res.end?.(); } catch { /* socket gone */ } };
      try {
        // The room's poll waits on `busy`, so no line goes out before this list is in.
        sub.hidden = await deps.hiddenUsers?.(claim.userId);
        deliver(sub, await deps.eventsSince(dm.draft.id, sub.cursor));
      } catch (err) {
        console.error("[hosted] draft stream poll error:", err);
      } finally { sub.busy = false; }
    } catch (err) {
      console.error("[hosted] draft stream error:", err);
      if (!res.headersSent) res.status(500).json({ error: "Draft stream unavailable" });
    }
  };
}
