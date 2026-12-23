/**
 * The draft room's small rules for keeping in step with the server, pulled out of
 * useDraftRoom (FunDraftRoom.tsx) so the tests read them without a browser:
 *
 *   - DC1, DC11: a queue save carries only what the manager changed and the team whose queue the room shows, never a
 *     watch list (the app's), so it never writes an old copy over a newer one.
 *   - DC5: the classic room's pick confirm keeps the pick it opened on, and whether that was the manager's own pick or
 *     a commissioner's pick for the team on the clock.
 *   - DC6: a stream that has sent nothing for STREAM_SILENCE_MS (the server pings every 25 seconds) counts as dead, and
 *     a room that was out of sight for STREAM_AWAY_MS opens a fresh one when it is back.
 *   - DC8: the device clock's distance from the server's, read once per room from a response's Date header.
 *   - DC9: the chat list and the stream's replay of old chat events merge in time order, and a replayed line older than
 *     the first list (outside its newest 500) stays out.
 *   - DC1: the stream's queue_saved signal (a team's queue was saved somewhere) makes the room read its queue again,
 *     unless it is for another team or the echo of this room's own save.
 */

/** What the manager changed in the queue, the Auto-Pick switch or Pick From My Queue. */
export interface QueueChange { queue?: string[]; autopickEnabled?: boolean; instantPick?: boolean }

/**
 * The body of PUT /api/hosted/drafts/:id/queue for one change: only its fields, the team the room shows, and the save's
 * own id (`saveId`), which comes back in queue_saved so this room knows its echo.
 */
export function queueSaveBody(change: QueueChange, opts: { franchiseId: string | null; auction: boolean; saveId?: string }): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (change.queue) body.queue = change.queue;
  if (change.autopickEnabled != null) body.autopickEnabled = change.autopickEnabled;
  // An auction has no Pick From My Queue.
  if (change.instantPick != null && !opts.auction) body.instantPick = change.instantPick;
  if (opts.franchiseId) body.franchiseId = opts.franchiseId;
  if (opts.saveId) body.saveId = opts.saveId;
  return body;
}

/** A fresh id for one queue save. */
export function newSaveId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** How many of its own save ids a room remembers, to know their echoes. */
export const OWN_SAVES_KEPT = 20;

/** The stream's queue_saved signal: only the team whose queue was saved, and the website save's id when it had one. */
export interface QueueSavedSignal { franchiseId?: unknown; saveId?: unknown }

/**
 * What the room does with queue_saved: "reread" its queue (the draft detail) when the signal is for the team it shows
 * and is not the echo of one of its own saves (`ownSaves`); else "ignore". A manager with two teams acts only in the
 * room showing the team that was saved.
 */
export function queueSignalAction(signal: QueueSavedSignal | null | undefined, room: { team: string | null; ownSaves: readonly string[] }): "reread" | "ignore" {
  if (!signal || !room.team || signal.franchiseId !== room.team) return "ignore";
  if (typeof signal.saveId === "string" && room.ownSaves.includes(signal.saveId)) return "ignore";
  return "reread";
}

/** The pick a classic room's confirm opened on: its number, the route it goes through, and the team it is for. */
export interface PickAsk { pickNo: number; force: boolean; forTeam: string | null }

/** Read when the confirm opens; null with no pick on the clock. A pick that is not the caller's own is a force pick. */
export function pickAskOf(x: { currentPickNo: number | null | undefined; myTurn: boolean; forTeam: string | null }): PickAsk | null {
  if (x.currentPickNo == null) return null;
  return { pickNo: x.currentPickNo, force: !x.myTurn, forTeam: x.forTeam };
}

/** The request for a confirmed pick: the pick the confirm opened on, whatever is on the clock now. */
export function pickRequestOf(ask: PickAsk, playerId: string): { path: "pick" | "force-pick"; body: { pickNo: number; playerId: string } } {
  return { path: ask.force ? "force-pick" : "pick", body: { pickNo: ask.pickNo, playerId } };
}

/**
 * The server pings an open stream every 25 seconds; this long with no frame at all (one missed ping and some slack) and
 * the room reconnects. Forty seconds, checked every five: a stream that died with no
 * error left a room up to 75 seconds behind, longer than a one minute pick clock, so a manager could come on the clock
 * and time out without the room ever showing it.
 */
export const STREAM_SILENCE_MS = 40_000;
/** How often the room checks. */
export const STREAM_WATCH_MS = 5_000;

export const streamIsSilent = (lastFrameMs: number, nowMs: number): boolean => nowMs - lastFrameMs >= STREAM_SILENCE_MS;

/** Out of sight this long (a locked phone, another app, another tab) and the room opens a fresh stream when it is back. */
export const STREAM_AWAY_MS = 10_000;

/**
 * Does a room coming back into view open a fresh stream? A phone that slept or changed networks often holds a dead
 * socket that reports no error, and the silence check alone would leave the room behind for most of a pick clock. A
 * fresh stream asks for the events after the last one the room has, so nothing is shown twice. A glance at another tab
 * (under STREAM_AWAY_MS) keeps the stream it has. `hiddenAtMs`: when the page left view, null when it never did.
 */
export const streamReopensOnReturn = (hiddenAtMs: number | null, nowMs: number): boolean => hiddenAtMs != null && nowMs - hiddenAtMs >= STREAM_AWAY_MS;

/**
 * How far the server's clock is ahead of this device's, from a response's Date header and the device's clock before
 * and after the request; 0 when the header is missing or the two are within two seconds (the header only has whole
 * seconds, so +500 ms puts it in the middle of its second).
 */
export function clockSkewMs(dateHeader: string | null | undefined, sentMs: number, receivedMs: number): number {
  const server = Date.parse(dateHeader ?? "");
  if (!Number.isFinite(server)) return 0;
  const skew = server + 500 - (sentMs + receivedMs) / 2;
  return Math.abs(skew) >= 2000 ? skew : 0;
}

/** A chat line as the room holds it: the /chat list's rows, or a chat event's payload with its id. */
export interface RoomChatLine { id?: string; createdAt?: string; at?: string }

const timeOf = (m: RoomChatLine): number => { const t = Date.parse(m.createdAt ?? m.at ?? ""); return Number.isFinite(t) ? t : Infinity; };

/** The oldest line of a chat list: a replayed line from before it was cut off the list. Null for an empty list. */
export function chatCutoff(list: readonly RoomChatLine[]): number | null {
  let min = Infinity;
  for (const m of list) min = Math.min(min, timeOf(m));
  return Number.isFinite(min) ? min : null;
}

/**
 * The room's chat once a list lands: the list, plus every line the room already has that the list does not (a line the
 * stream brought while the list was loading), in time order. Lines older than the list are left out.
 */
export function mergeChatList<T extends RoomChatLine>(current: readonly T[], list: readonly T[]): T[] {
  const cutoff = chatCutoff(list);
  const ids = new Set(list.map((m) => m.id).filter(Boolean));
  const extra = current.filter((m) => !(m.id && ids.has(m.id)) && (cutoff == null || timeOf(m) >= cutoff));
  if (!extra.length) return [...list];
  // A stable sort: lines with the same time keep the order they came in.
  return [...list, ...extra].map((m, i) => ({ m, i })).sort((a, b) => timeOf(a.m) - timeOf(b.m) || a.i - b.i).map((x) => x.m);
}

/**
 * The room's chat after one chat event. A line already listed stays once; with the first list in (`cutoff` set), a
 * replayed line older than the list stays out, so a long chat never comes back out of order or counted as unread.
 */
export function addChatEvent<T extends RoomChatLine>(current: T[], msg: T, cutoff: number | null | undefined): T[] {
  if (msg.id && current.some((m) => m.id === msg.id)) return current;
  if (cutoff != null && timeOf(msg) < cutoff) return current;
  return [...current, msg];
}
