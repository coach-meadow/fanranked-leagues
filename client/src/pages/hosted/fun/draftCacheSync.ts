/**
 * The draft room's cache sync (draft room overhaul #8, Nov 2 2026). Every stream event goes through here, and the room
 * keeps its cached draft detail and pool in step with the server without reading either again on every pick.
 *
 *   - The detail says where its read sits in the event log (`eventSeq`). Events past that number are applied to the
 *     cached copy in order (shared/hosted/draftEventPatch.ts): a pick, the next clock, an undo. A pick also comes off
 *     every cached pool copy in place, and after any full read (of the detail or a pool) the detail's picks come off a
 *     pool that still lists them. Chat and reactions only move the room's place in the log.
 *   - The full detail is read again on any other event (seats, settings, order, keepers, start, finish, pause, resume,
 *     Set Clock, auto-draft, passes, trades, any type the patch does not name), on a skipped event number, and on any
 *     event the patch is unsure of. A read already under way is left to land; the events after it apply on top.
 *   - The detail is read again after RECONCILE_PICKS patched picks, or on the first patched pick RECONCILE_MS after the
 *     last read, so anything a pick changes that no event says catches up. The pool is not: a pick only takes its player
 *     off, and any pick the patches missed comes off it after that read (stripPools).
 *   - Pool reads the room still needs (an undo, a pick the pool patch is unsure of) come at most once per
 *     POOL_REFETCH_MS: the first at once, one more at the end of a burst.
 *   - A pick this room makes comes back on the stream like anyone else's, so it costs no read (settlePick). The room
 *     reads the draft again only if its events have not landed after PICK_SETTLE_MS, a stream that is down.
 *   - While the stream replays events the cached detail already holds (opening a room mid-draft), the detail is read
 *     again at most once per CATCH_UP_MS, so a pick made meanwhile shows before the replay reaches it.
 *   - Rooms the patch never covers (auctions, offline drafts, managers with several teams, a server without
 *     `eventSeq`) refetch the detail once per batch of events and the pool after a pick, undo or reset, as before.
 *
 * Framework-free (a QueryClient and a clock), so the tests drive it directly; useDraftCacheSync puts it in a room.
 */
import { useEffect, useRef } from "react";
import { notifyManager, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { applyDraftEvent, poolAfterPick, roomPatchBlock, DETAIL_SILENT_EVENTS, type DraftEvent, type PatchableDetail, type PlayerInfo, type PoolBody, type PoolRoom } from "@shared/hosted/draftEventPatch";
import { isFootballKind } from "@shared/hosted/funRules";

/** The draft detail's query key (the URL is the key, lib/queryClient.ts). */
export const draftDetailKey = (id: string): QueryKey => [`/api/hosted/drafts/${id}`];
/** Every copy of the draft's pool query, scoped or not (not pool-stats). */
export const isPoolKey = (id: string) => (q: { queryKey: readonly unknown[] }) => {
  const k = String(q.queryKey[0] ?? "");
  return k === `/api/hosted/drafts/${id}/pool` || k.startsWith(`/api/hosted/drafts/${id}/pool?`);
};

export const POOL_REFETCH_MS = 3_000;
export const CATCH_UP_MS = 3_000;
export const RECONCILE_PICKS = 10;
/** Five minutes: picks in a room of real managers run 30 seconds or more apart, so a shorter wait read the draft again on every pick, in every browser. */
export const RECONCILE_MS = 5 * 60_000;
/** How long a pick this room made waits for its own events before the room reads the draft again. */
export const PICK_SETTLE_MS = 2_500;
/** Events that arrive together (a pick and the next clock) land as one cache write. */
export const FLUSH_MS = 25;
/** Events kept past the last full read, to apply again on top of a read that was already under way. */
const BUFFER_CAP = 400;
/**
 * The events after which a room reloads its pool when it cannot patch it. The start and a
 * keeper load change who is on the board too: a keeper league's cut can run as the draft starts, which puts
 * every player who was not kept back in the pool, and a room already open kept its list from before the cut until
 * someone drafted a player it had never listed.
 */
const POOL_EVENTS = new Set(["pick_made", "undo", "draft_reset", "draft_started", "keepers_loaded"]);

export interface SyncClock { now(): number; setTimeout(fn: () => void, ms: number): unknown; clearTimeout(t: unknown): void }
const realClock: SyncClock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

export interface DraftCacheSync {
  /** One stream or poll event, in order (the room drops repeats before this). */
  receive(e: DraftEvent): void;
  /** Watch the query cache for full reads; returns the stop function. */
  start(): () => void;
  /** This room just made pick `pickNo`: `done` runs once the cached detail has moved off it, or after a read when its events never came. */
  settlePick(pickNo: number, done: () => void): void;
  /** Apply what is waiting now (tests; the timer does it in a room). */
  flush(): void;
  /** Where the cached detail sits in the event log, and what is waiting (tests). */
  state(): { version: number | null; serverSeq: number; lastSeen: number; buffered: number; patchedPicks: number };
}

/** One call now, then at most one per `ms`; calls in between fold into one at the end of the window. */
function throttle(clock: SyncClock, ms: number, fn: () => void) {
  let last = -Infinity;
  let timer: unknown = null;
  const fire = () => { timer = null; last = clock.now(); fn(); };
  return {
    run() {
      if (timer != null) return;
      const wait = last + ms - clock.now();
      if (wait <= 0) fire(); else timer = clock.setTimeout(fire, wait);
    },
    /** Start the window now (a read just landed). */
    mark() { last = clock.now(); },
    cancel() { if (timer != null) clock.clearTimeout(timer); timer = null; },
  };
}

/** The pool patch's view of the room, from its detail. */
function poolRoomOf(d: any): PoolRoom {
  return { outside: isFootballKind(d?.league?.kind), myFranchiseId: d?.myFranchiseId ?? null, copies: typeof d?.league?.copies === "number" ? d.league.copies : null };
}

export function createDraftCacheSync(qc: QueryClient, draftId: string, clock: SyncClock = realClock): DraftCacheSync {
  const key = draftDetailKey(draftId);
  const poolKey = isPoolKey(draftId);
  const isDetailKey = (k: readonly unknown[]) => k.length === 1 && k[0] === key[0];
  const buffer = new Map<number, DraftEvent>();
  /** Every player the room's pool reads have listed: name, team and positions (and `club`, for a player no MLB club holds) for the detail's playersById. */
  const known = new Map<string, PlayerInfo | false>();
  let lastSeen = 0;
  /** The eventSeq of the last full detail read; buffered events at or below it are in the cache already. */
  let serverSeq = -1;
  /** The cached detail's place in the event log (the last read plus what was applied since); null before a read. */
  let version: number | null = null;
  /** The first read's number: what the stream replays up to it is history the room opened with, pool included. */
  let openedSeq: number | null = null;
  let readAt = 0;
  let patchedPicks = 0;
  /** A full detail read landed since the last flush: its picks come off the cached pools (see stripPools). */
  let stripDue = false;
  let flushTimer: unknown = null;
  const stripTimers = new Set<unknown>();
  /** The pick this room made, while its events are on the way. */
  let settling: { pickNo: number; done: () => void; timer: unknown } | null = null;

  const cached = () => qc.getQueryData<PatchableDetail & Record<string, any>>(key);
  const detailFetching = () => qc.isFetching({ queryKey: key, exact: true }) > 0;
  /** Read the detail again, unless a read is under way (its landing applies the events after it). */
  const refetchDetail = () => { if (!detailFetching()) void qc.invalidateQueries({ queryKey: key, exact: true }); };
  const poolRefetch = throttle(clock, POOL_REFETCH_MS, () => { void qc.invalidateQueries({ predicate: poolKey }); });
  const catchUp = throttle(clock, CATCH_UP_MS, () => { if (lastSeen < serverSeq) refetchDetail(); });

  const schedule = (ms: number) => { if (flushTimer == null) flushTimer = clock.setTimeout(flush, ms); };

  /** A full detail read landed (or was already cached when the room opened). */
  function adoptRead(d: any) {
    readAt = clock.now(); patchedPicks = 0; catchUp.mark(); stripDue = true;
    const seq = typeof d?.eventSeq === "number" ? d.eventSeq : null;
    if (seq == null) { version = null; serverSeq = -1; return; }
    // A read behind the last one means the log started over: nothing waiting belongs to it.
    if (seq < serverSeq) { buffer.clear(); openedSeq = null; }
    serverSeq = seq; version = seq;
    if (openedSeq == null) openedSeq = seq;
    for (const s of Array.from(buffer.keys())) if (s <= seq) buffer.delete(s);
  }

  function learnPool(data: any) {
    for (const r of data?.players ?? []) {
      if (!r || typeof r.id !== "string") continue;
      // A row named by its id has no players row, so the detail lists nothing for him.
      known.set(r.id, r.name === r.id ? false : { name: r.name ?? null, team: r.team ?? null, positions: Array.isArray(r.positions) ? r.positions : null, ...(r.club ? { club: r.club } : {}) });
    }
  }

  /**
   * The detail's picks off a cached pool that still lists them: a pool read that left before a pick and landed after
   * it, or a detail read that took in picks whose events then arrive at or below its number (a catch-up or structural
   * read), so they never patch the pool themselves. Unsure (an outside game's pick of the room's own team, copies): refetch.
   */
  function stripPool(k: QueryKey) {
    const d = cached();
    const pool = qc.getQueryData<PoolBody>(k);
    if (!d || !pool?.players || roomPatchBlock(d)) return;
    const ids = new Set(pool.players.map((r) => r.id));
    const room = poolRoomOf(d);
    let next: PoolBody | null = pool;
    for (const s of d.selections as readonly { playerId: string; franchiseId?: string }[]) {
      if (!next) break;
      if (ids.has(s.playerId)) next = poolAfterPick(next, { playerId: s.playerId, franchiseId: String(s.franchiseId ?? "") }, room);
    }
    if (!next) poolRefetch.run();
    else if (next !== pool) qc.setQueryData(k, next);
  }
  const stripPools = () => { for (const q of qc.getQueryCache().findAll({ predicate: poolKey })) stripPool(q.queryKey); };

  const movedOff = (pickNo: number) => cached()?.draft?.currentPickNo !== pickNo;
  function checkSettled() {
    if (!settling || !movedOff(settling.pickNo)) return;
    const { done, timer } = settling;
    settling = null;
    clock.clearTimeout(timer);
    done();
  }

  function flush() {
    if (flushTimer != null) { clock.clearTimeout(flushTimer); flushTimer = null; }
    const cur = cached();
    // No detail yet: the first read applies what is waiting when it lands.
    if (!cur) { if (buffer.size && !detailFetching()) refetchDetail(); return; }
    const block = roomPatchBlock(cur);
    if (!block && version == null) adoptRead(cur);
    if (block || version == null) {
      stripDue = false;
      let detail = false, pool = false;
      for (const e of Array.from(buffer.values())) {
        if (!DETAIL_SILENT_EVENTS.has(e.type)) detail = true;
        if (POOL_EVENTS.has(e.type)) pool = true;
      }
      buffer.clear();
      if (detail) void qc.invalidateQueries({ queryKey: key, exact: true });
      if (pool) poolRefetch.run();
      return;
    }

    for (const s of Array.from(buffer.keys())) if (s <= serverSeq) buffer.delete(s);
    let next = cur;
    let v = version;
    let refetch: string | null = null;
    const picks: { playerId: string; franchiseId: string }[] = [];
    let undone = false;
    for (let e = buffer.get(v + 1); e; e = buffer.get(v + 1)) {
      const r = applyDraftEvent(next, e, (id) => known.get(id));
      if (!r.ok) { refetch = r.reason; break; }
      next = r.detail;
      v = e.seq;
      if (e.type === "pick_made") picks.push({ playerId: String(e.payload?.playerId), franchiseId: String(e.payload?.franchiseId) });
      else if (e.type === "undo") undone = true;
    }
    version = v;

    let poolUnsure = false;
    if (next !== cur || picks.length) {
      const pools = picks.length ? qc.getQueriesData<PoolBody>({ predicate: poolKey }) : [];
      const room = poolRoomOf(next);
      // One render for the detail and every pool copy.
      notifyManager.batch(() => {
        if (next !== cur) qc.setQueryData(key, next);
        for (const [k, data] of pools) {
          if (!data?.players) continue;
          let p: PoolBody | null = data;
          for (const pick of picks) { if (!p) break; p = poolAfterPick(p, pick, room); }
          if (!p) poolUnsure = true;
          else if (p !== data) qc.setQueryData(k, p);
        }
      });
    }
    patchedPicks += picks.length;
    if (stripDue) { stripDue = false; stripPools(); }

    // Past what was applied: a skipped number (a type the stream does not carry) or an event that needs a full read.
    const waiting = Array.from(buffer.values()).filter((e) => e.seq > v);
    if (refetch || lastSeen > v) {
      refetchDetail();
      if (!refetch || waiting.some((e) => POOL_EVENTS.has(e.type))) poolRefetch.run();
    } else if (picks.length && (patchedPicks >= RECONCILE_PICKS || clock.now() - readAt >= RECONCILE_MS)) {
      refetchDetail();
    }
    if (undone || poolUnsure) poolRefetch.run();
  }

  return {
    receive(e) {
      if (!e || typeof e.seq !== "number") return;
      if (e.seq > lastSeen) lastSeen = e.seq;
      // The cached detail already holds it: the stream is replaying (a room opened mid-draft), or a read took it in
      // first. Its picks came off the pool with that read (stripPools); a player put back by an undo or a reset since
      // the room opened needs the pool read again.
      if (e.seq <= serverSeq) {
        catchUp.run();
        if ((e.type === "undo" || e.type === "draft_reset") && openedSeq != null && e.seq > openedSeq) poolRefetch.run();
        return;
      }
      buffer.set(e.seq, e);
      if (buffer.size > BUFFER_CAP) buffer.delete(Math.min(...Array.from(buffer.keys())));
      schedule(FLUSH_MS);
    },
    start() {
      const st = qc.getQueryState<any>(key);
      if (st?.data) adoptRead(st.data);
      for (const [, data] of qc.getQueriesData({ predicate: poolKey })) learnPool(data);
      const unsubscribe = qc.getQueryCache().subscribe((ev) => {
        if (ev.type !== "updated" || ev.action.type !== "success") return;
        const k = ev.query.queryKey;
        if (isDetailKey(k)) checkSettled();
        if ((ev.action as { manual?: boolean }).manual) return;
        if (isDetailKey(k)) { adoptRead(ev.query.state.data); schedule(0); }
        else if (poolKey(ev.query)) {
          learnPool(ev.query.state.data);
          const t = clock.setTimeout(() => { stripTimers.delete(t); stripPool(k); }, 0);
          stripTimers.add(t);
        }
      });
      if (buffer.size) schedule(0);
      return () => {
        unsubscribe();
        if (flushTimer != null) { clock.clearTimeout(flushTimer); flushTimer = null; }
        for (const t of Array.from(stripTimers)) clock.clearTimeout(t);
        stripTimers.clear();
        if (settling) { clock.clearTimeout(settling.timer); settling = null; }
        poolRefetch.cancel();
        catchUp.cancel();
      };
    },
    settlePick(pickNo, done) {
      if (settling) clock.clearTimeout(settling.timer);
      settling = null;
      // The stream can beat the POST's own response.
      if (movedOff(pickNo)) { done(); return; }
      settling = {
        pickNo, done,
        timer: clock.setTimeout(() => {
          settling = null;
          void qc.invalidateQueries({ queryKey: key, exact: true });
          void qc.invalidateQueries({ predicate: poolKey });
          done();
        }, PICK_SETTLE_MS),
      };
    },
    flush,
    state: () => ({ version, serverSeq, lastSeen, buffered: buffer.size, patchedPicks }),
  };
}

/** The room's cache sync for one draft, watching the query cache while the room is open. */
export function useDraftCacheSync(draftId: string): DraftCacheSync {
  const qc = useQueryClient();
  const holder = useRef<{ id: string; qc: QueryClient; sync: DraftCacheSync } | null>(null);
  if (!holder.current || holder.current.id !== draftId || holder.current.qc !== qc) holder.current = { id: draftId, qc, sync: createDraftCacheSync(qc, draftId) };
  const sync = holder.current.sync;
  useEffect(() => sync.start(), [sync]);
  return sync;
}
