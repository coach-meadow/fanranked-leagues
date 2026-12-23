/**
 * Optimistic cache updates for the hosted league pages (speed pass, Sep 26 2026).
 *
 * A tap changes the cached data at once; the request follows; a refusal puts
 * the snapshot back and the toast carries the server's sentence; either way
 * the touched keys refetch after, so the server stays the source of truth.
 *
 * Everything below `patchQueries` is a pure function over a cached payload and
 * is unit tested in optimistic.test.ts. Each returns the input unchanged when
 * there is nothing to do, so an unrelated cache entry keeps its identity.
 */
import type { QueryClient, QueryKey } from "@tanstack/react-query";

export type Snapshot = Array<[QueryKey, unknown]>;
export type KeyMatch = (key: string) => boolean;

const filtersFor = (match: KeyMatch) => ({ predicate: (q: { queryKey: QueryKey }) => match(String(q.queryKey[0] ?? "")) });

/** Stop in-flight reads of the matching keys, remember them, and patch each cached value. */
export async function patchQueries<T>(qc: QueryClient, match: KeyMatch, patch: (old: T) => T): Promise<Snapshot> {
  const filters = filtersFor(match);
  await qc.cancelQueries(filters);
  const snap = qc.getQueriesData(filters) as Snapshot;
  for (const [k, old] of snap) {
    if (old === undefined || old === null) continue;
    const next = patch(old as T);
    if (next !== old) qc.setQueryData(k, next);
  }
  return snap;
}

/** Put snapshots back, the latest patch undone first. */
export function restoreSnapshots(qc: QueryClient, snaps: Snapshot[]): void {
  for (const snap of [...snaps].reverse()) for (const [k, v] of snap) qc.setQueryData(k, v);
}

/** An exact-key matcher. */
export const exactKey = (key: string): KeyMatch => (k) => k === key;
/** A path matcher that also takes the path with a query string. */
export const pathKey = (path: string): KeyMatch => (k) => k === path || k.startsWith(path + "?");

// ── Lineup (team-day payload) ────────────────────────────────────────────────

interface DayPlayer { playerId: string; slot?: string | null; [k: string]: unknown }
interface DayPayload { hitters?: DayPlayer[]; pitchers?: DayPlayer[]; roster?: { count?: number; [k: string]: unknown } | null; [k: string]: unknown }

/**
 * A seat move as the server plans it for the plain cases: the mover takes the
 * target seat and a displaced player takes the mover's old seat (a swap).
 * "auto" is the server's own pick, so the cache waits for it.
 */
export function moveSeat<T extends DayPayload>(day: T, playerId: string, slot: string, displace?: string | null): T {
  if (!day || slot === "auto") return day;
  const all = [...(day.hitters ?? []), ...(day.pitchers ?? [])];
  const mover = all.find((p) => p.playerId === playerId);
  if (!mover || (mover.slot === slot && !displace)) return day;
  const from = mover.slot ?? "BN";
  const other = displace && displace !== playerId ? all.find((p) => p.playerId === displace) : null;
  const seat = (p: DayPlayer): DayPlayer =>
    p.playerId === playerId ? { ...p, slot } : other && p.playerId === other.playerId ? { ...p, slot: from } : p;
  return {
    ...day,
    ...(day.hitters ? { hitters: day.hitters.map(seat) } : {}),
    ...(day.pitchers ? { pitchers: day.pitchers.map(seat) } : {}),
  };
}

/** A player leaves the roster today: his row goes and the roster count falls by one. */
export function dropFromDay<T extends DayPayload>(day: T, playerId: string): T {
  if (!day) return day;
  const has = (list?: DayPlayer[]) => (list ?? []).some((p) => p.playerId === playerId);
  if (!has(day.hitters) && !has(day.pitchers)) return day;
  const without = (list?: DayPlayer[]) => list?.filter((p) => p.playerId !== playerId);
  return {
    ...day,
    ...(day.hitters ? { hitters: without(day.hitters) } : {}),
    ...(day.pitchers ? { pitchers: without(day.pitchers) } : {}),
    ...(day.roster && typeof day.roster.count === "number" ? { roster: { ...day.roster, count: Math.max(0, day.roster.count - 1) } } : {}),
  };
}

// ── Players board (available payload) ────────────────────────────────────────

interface BoardPayload { players?: Array<{ id: string; [k: string]: unknown }>; roster?: { count?: number; [k: string]: unknown } | null; [k: string]: unknown }

/**
 * An added free agent leaves the free-agent lists; the roster count moves by
 * one in, less one when a drop goes with him.
 */
export function takeFromBoard<T extends BoardPayload>(board: T, playerId: string, dropped = false): T {
  if (!board || !Array.isArray(board.players) || !board.players.some((p) => p.id === playerId)) return board;
  const count = board.roster && typeof board.roster.count === "number" ? board.roster.count + (dropped ? 0 : 1) : null;
  // A paged board also carries the match count.
  const total = typeof board.total === "number" ? { total: Math.max(0, board.total - 1) } : {};
  return { ...board, players: board.players.filter((p) => p.id !== playerId), ...total, ...(count != null ? { roster: { ...board.roster, count } } : {}) };
}

/** True for a players-board key that lists free agents only. */
export const isFreeAgentBoardKey = (leaguePath: string) => (k: string) =>
  k.startsWith(`${leaguePath}/fun/available?`) && /[?&]scope=fa(&|$)/.test(k);

// ── Waivers payload ──────────────────────────────────────────────────────────

interface WaiversPayload { claims?: any[]; playersById?: Record<string, any>; waivers?: { claimOrder?: Record<string, string[]>; [k: string]: unknown } | null; [k: string]: unknown }

/** My pending claims in a new order. */
export function reorderClaims<T extends WaiversPayload>(data: T, franchiseId: string, ids: string[]): T {
  if (!data || !data.waivers) return data;
  return { ...data, waivers: { ...data.waivers, claimOrder: { ...(data.waivers.claimOrder ?? {}), [franchiseId]: [...ids] } } };
}

/** A just-submitted claim shows as pending at the foot of my list until the server's copy replaces it. */
export function addPendingClaim<T extends WaiversPayload>(data: T, claim: { franchiseId: string; playerId: string; playerName?: string; bid?: number; dropPlayerId?: string | null; dropName?: string | null }, now = new Date()): T {
  if (!data) return data;
  const id = `optimistic:${claim.playerId}`;
  if ((data.claims ?? []).some((c) => c.id === id)) return data;
  const row = { id, franchiseId: claim.franchiseId, playerId: claim.playerId, bid: claim.bid ?? 0, dropPlayerId: claim.dropPlayerId ?? null, status: "pending", createdAt: now.toISOString(), optimistic: true };
  const names = { ...(data.playersById ?? {}) };
  if (claim.playerName && !names[claim.playerId]) names[claim.playerId] = { name: claim.playerName };
  if (claim.dropPlayerId && claim.dropName && !names[claim.dropPlayerId]) names[claim.dropPlayerId] = { name: claim.dropName };
  return { ...data, claims: [...(data.claims ?? []), row], playersById: names };
}

// ── Chat payload ─────────────────────────────────────────────────────────────

interface ChatPayload { messages?: any[]; [k: string]: unknown }

/** My message at the foot of the chat, marked pending until the refetch brings the real one. */
export function appendChatMessage<T extends ChatPayload>(data: T | undefined, msg: { userId: string | null; displayName: string | null; body: string }, now = new Date()): T {
  const base = (data ?? { messages: [] }) as T;
  const row = { id: `optimistic:${now.getTime()}`, userId: msg.userId ?? "me", displayName: msg.displayName, body: msg.body, createdAt: now.toISOString(), pending: true };
  return { ...base, messages: [...(base.messages ?? []), row] };
}

/** The name I post under: my last message's, else none (the row reads "Manager" until the refetch). */
export function myDisplayName(messages: Array<{ userId: string; displayName: string | null }> | undefined, userId: string | null): string | null {
  if (!userId) return null;
  for (let i = (messages ?? []).length - 1; i >= 0; i--) if (messages![i].userId === userId) return messages![i].displayName ?? null;
  return null;
}

// ── Trade block payload ──────────────────────────────────────────────────────

interface BlockPayload { blocks?: Record<string, any>; playersById?: Record<string, any>; [k: string]: unknown }

/** My block as I saved it, with names for the players so the row reads right before the refetch. */
export function setTradeBlock<T extends BlockPayload>(data: T | undefined, franchiseId: string, block: { players: string[]; wants: string; note: string }, names: Record<string, string> = {}): T {
  const base = (data ?? {}) as T;
  const byId = { ...(base.playersById ?? {}) };
  for (const id of block.players) if (!byId[id] && names[id]) byId[id] = { name: names[id] };
  return { ...base, blocks: { ...(base.blocks ?? {}), [franchiseId]: { ...(base.blocks?.[franchiseId] ?? {}), ...block } }, playersById: byId };
}

// ── Player notes payload ─────────────────────────────────────────────────────

interface NotesPayload { mine: { text: string; at: string } | null; league: Array<{ id: string; text: string; [k: string]: unknown }>; [k: string]: unknown }

/** A notes save as the server will store it: my note set or cleared, a league note edited or deleted. */
export function applyNoteSave<T extends NotesPayload>(data: T, body: { scope: "mine" | "league"; text: string; noteId?: string }, now = new Date()): T {
  if (!data) return data;
  const text = body.text.trim();
  if (body.scope === "mine") return { ...data, mine: text ? { text, at: now.toISOString() } : null };
  if (!body.noteId) return data; // a new league note needs the server's id and author; the refetch brings it
  return { ...data, league: text ? data.league.map((n) => (n.id === body.noteId ? { ...n, text } : n)) : data.league.filter((n) => n.id !== body.noteId) };
}
