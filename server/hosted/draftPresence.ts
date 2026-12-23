/**
 * Who is in the draft room. A manager is in the room
 * while their draft stream (draftStream.ts) is open, or for 30 seconds after their last /events poll (the room
 * polls every 5 s when the stream is down or cannot open). A dropped stream counts as gone the moment its socket
 * closes; the stream's 25 s heartbeat write is what surfaces a silently dead socket.
 *
 * In-process on purpose, like liveBus.ts: Railway runs one Express instance and every stream and poll lands on
 * it. A second instance would need these marks shared (Postgres or Redis) behind the same calls.
 *
 * The draft engine reads it too (Pick at Once for Managers Not in the Room, Nov 17 2026), through roomRoll: a wider
 * reading than the card's, because a wrong "away" there makes a pick for someone who is at the keyboard. A manager
 * whose last stream closed in the last PRESENCE_LINGER_MS still counts (a reload, a dropped connection), so does one
 * the iPhone app just made a draft-room request for (`seen`: the app may refetch the room instead of holding a stream),
 * and for PRESENCE_SETTLE_MS after the process starts the answer is "cannot say", since no room has reconnected yet.
 */
import { teamManagerIds } from "../../shared/hosted/coManagers";
import { autoDraftOf, autoPickOf, type AutoDraftWhy, type AutoPickWhy, type DraftOptions } from "../../shared/hosted/draftMath";

export const PRESENCE_POLL_TTL_MS = 30_000;
/** How long after a manager's last stream closes, or after their last draft-room request, the engine still counts them in the room. */
export const PRESENCE_LINGER_MS = 30_000;
/** How long after the process starts the engine is told presence is not known yet (rooms reconnect within seconds). */
export const PRESENCE_SETTLE_MS = 60_000;

export interface DraftPresence {
  /** A stream opened for this user in this draft; call the returned function when it closes. */
  open(draftId: string, userId: string): () => void;
  /** An /events poll from this user: present for PRESENCE_POLL_TTL_MS after it. */
  touch(draftId: string, userId: string, nowMs?: number): void;
  /** Users in the room now. */
  present(draftId: string, nowMs?: number): Set<string>;
  /** A draft-room request from this user that is not the room's own poll (the app's reads and writes): it counts toward `recent`, never toward `present`. */
  seen(draftId: string, userId: string, nowMs?: number): void;
  /** Users in the room now, and those seen or whose last stream closed within `lingerMs`: who the engine does not pick for. */
  recent(draftId: string, nowMs?: number, lingerMs?: number): Set<string>;
}

export function createDraftPresence(ttlMs: number = PRESENCE_POLL_TTL_MS, now: () => number = Date.now): DraftPresence {
  const streams = new Map<string, Map<string, number>>(); // draft -> user -> open streams
  const polls = new Map<string, Map<string, number>>(); // draft -> user -> last poll ms
  const lastHere = new Map<string, Map<string, number>>(); // draft -> user -> when their last stream closed or they were last seen, ms
  const mark = (draftId: string, userId: string, at: number) => {
    const m = lastHere.get(draftId) ?? new Map<string, number>();
    lastHere.set(draftId, m);
    m.set(userId, Math.max(at, m.get(userId) ?? 0));
  };
  const present = (draftId: string, nowMs: number = now()): Set<string> => {
    const out = new Set<string>(streams.get(draftId)?.keys() ?? []);
    const m = polls.get(draftId);
    if (m) {
      for (const [u, at] of Array.from(m.entries())) {
        if (nowMs - at <= ttlMs) out.add(u);
        else m.delete(u);
      }
      if (m.size === 0) polls.delete(draftId);
    }
    return out;
  };
  return {
    open(draftId, userId) {
      const m = streams.get(draftId) ?? new Map<string, number>();
      streams.set(draftId, m);
      m.set(userId, (m.get(userId) ?? 0) + 1);
      let done = false;
      return () => {
        if (done) return;
        done = true;
        const n = (m.get(userId) ?? 1) - 1;
        if (n <= 0) m.delete(userId); else m.set(userId, n);
        if (m.size === 0 && streams.get(draftId) === m) streams.delete(draftId);
        if (n <= 0) mark(draftId, userId, now());
      };
    },
    touch(draftId, userId, nowMs = now()) {
      const m = polls.get(draftId) ?? new Map<string, number>();
      polls.set(draftId, m);
      m.set(userId, nowMs);
    },
    present,
    seen(draftId, userId, nowMs = now()) { mark(draftId, userId, nowMs); },
    recent(draftId, nowMs = now(), lingerMs = PRESENCE_LINGER_MS) {
      const out = present(draftId, nowMs);
      const m = lastHere.get(draftId);
      if (m) {
        for (const [u, at] of Array.from(m.entries())) {
          if (nowMs - at <= lingerMs) out.add(u);
          else m.delete(u);
        }
        if (m.size === 0) lastHere.delete(draftId);
      }
      return out;
    },
  };
}

/** The one registry the routes share. */
export const draftPresence = createDraftPresence();

/**
 * Who is in a draft's room as the draft engine reads it (draftEngine.ts setDraftRoomPresence): the registry's `recent`,
 * or null while it cannot say, for PRESENCE_SETTLE_MS after `since` (when this process started tracking). The routes set
 * it at boot, so a deploy in the middle of a live draft never reads a room that has not reconnected as empty.
 */
export function roomRoll(p: DraftPresence = draftPresence, since: number = Date.now(), now: () => number = Date.now): (draftId: string) => ReadonlySet<string> | null {
  return (draftId) => (now() - since < PRESENCE_SETTLE_MS ? null : p.recent(draftId, now()));
}

export interface RoomTeam {
  franchiseId: string; name: string; manager: string | null; claimed: boolean; present: boolean;
  /** On Auto-Draft, and why (draftMath autoDraftOf): the room's green loop beside the team. */
  autoDraft: AutoDraftWhy | null;
  /** On auto-pick, and why (draftMath autoPickOf): Auto-Draft, or Auto-Pick From My Queue ("queue"). The loop reads this. */
  autoPick: AutoPickWhy | null;
}

/** The draft's teams in draft order (every league team when the order is not set yet), each marked present when
 *  its manager (or a co-manager) is in the room (a manager with several teams is present for all of them), and on
 *  Auto-Draft when the draft says so. Pure. */
export function roomTeams(
  order: readonly string[] | null | undefined,
  franchises: readonly { id: string; name: string; userId?: string | null; coManagerUserIds?: readonly string[] | null }[],
  managers: Map<string, string | null>,
  present: Set<string>,
  /** The draft, for who is on Auto-Draft; left out, no team is. */
  draft?: { poolFilter?: unknown; options?: DraftOptions | null } | null,
): RoomTeam[] {
  const byId = new Map(franchises.map((f) => [f.id, f]));
  const inOrder = (order ?? []).filter((id) => byId.has(id));
  const ids = inOrder.length ? inOrder : franchises.map((f) => f.id);
  return ids.map((id) => {
    const f = byId.get(id)!;
    return { franchiseId: id, name: f.name, manager: managers.get(id) ?? null, claimed: !!f.userId, present: teamManagerIds(f).some((u) => present.has(u)), autoDraft: draft ? autoDraftOf(draft, f) : null, autoPick: draft ? autoPickOf(draft, f) : null }; // owner or a co-manager in the room
  });
}
