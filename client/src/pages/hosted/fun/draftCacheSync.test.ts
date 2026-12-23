/**
 * The draft room's cache sync (draft room overhaul #8) against a real QueryClient: a small model server answers the
 * detail and pool reads and counts them, writes the events a draft writes, and the tests check that the cached copies
 * equal the server's after each step, with the reads each path costs. The patch itself is checked against the real
 * engine in server/hosted/draftEventPatch.test.ts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { franchiseForDraftPick } from "@shared/hosted/draftMath";
import { pickMadePayload, type DraftEvent } from "@shared/hosted/draftEventPatch";
import { createDraftCacheSync, FLUSH_MS, PICK_SETTLE_MS, POOL_REFETCH_MS, RECONCILE_MS, type SyncClock } from "./draftCacheSync";

const ID = "d1";
const DETAIL = `/api/hosted/drafts/${ID}`;
const POOL = `/api/hosted/drafts/${ID}/pool`;
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

function fakeClock(): SyncClock & { advance(ms: number): Promise<void> } {
  let t = 1_000_000;
  let n = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimeout(fn, ms) { const id = ++n; timers.set(id, { at: t + Math.max(0, ms), fn }); return id; },
    clearTimeout(id) { timers.delete(id as number); },
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        let next: [number, { at: number; fn: () => void }] | null = null;
        for (const e of Array.from(timers)) if (e[1].at <= end && (!next || e[1].at < next[1].at)) next = e;
        if (!next) break;
        timers.delete(next[0]);
        t = Math.max(t, next[1].at);
        next[1].fn();
        await settle();
      }
      t = end;
      await settle();
    },
  };
}

/** A snake draft as the server would read it, its events, and how often the room read it. */
function modelServer(opts: { teams?: number; rounds?: number; eventSeq?: boolean; auction?: boolean; myTeams?: number } = {}) {
  const teams = Array.from({ length: opts.teams ?? 4 }, (_, i) => `T${i + 1}`);
  const rounds = opts.rounds ?? 3;
  const board = Array.from({ length: teams.length * rounds + 8 }, (_, i) => `p${i + 1}`);
  const deadline = (pn: number) => new Date(Date.UTC(2027, 2, 10, 16, 0, pn)).toISOString();
  const s = {
    seq: 0, status: "active", picks: [] as { playerId: string; id: string; createdAt: string; franchiseId: string }[],
    detailReads: 0, poolReads: 0, detailGate: null as Promise<void> | null, poolGate: null as Promise<void> | null,
  };
  const draftRow = () => ({ id: ID, leagueId: "L", status: s.status, mode: "live", type: "startup", rounds, currentPickNo: s.picks.length + 1, currentPickDeadline: deadline(s.picks.length + 1), draftOrder: teams, thirdRoundReversal: false, poolFilter: { kind: "universe" } });
  const row = (i: number) => {
    const p = s.picks[i];
    const pn = i + 1;
    return { id: p.id, draftId: ID, pickNo: pn, round: Math.ceil(pn / teams.length), slotInRound: ((pn - 1) % teams.length) + 1, franchiseId: p.franchiseId, playerId: p.playerId, madeBy: "autopick", madeByUserId: null, createdAt: p.createdAt };
  };
  const name = (id: string) => `Player ${id}`;
  // The first player on the board is a college player: his pool row and the detail's row both say where he plays.
  const club = (id: string) => (id === "p1" ? { team: "FA", club: "Vanderbilt" } : { team: "SEA" });
  const detail = () => json({
    ...(opts.eventSeq === false ? {} : { eventSeq: s.seq }),
    draft: draftRow(), selections: s.picks.map((_, i) => row(i)),
    franchises: teams.map((id, i) => ({ id, name: `Team ${i + 1}`, userId: `u${i + 1}`, draftPosition: i + 1 })),
    myFranchiseId: teams[0], myFranchiseIds: teams.slice(0, opts.myTeams ?? 1), isCommissioner: false,
    onClockFranchiseId: franchiseForDraftPick(s.picks.length + 1, draftRow()), pickOwners: {}, pickRows: {},
    playersById: Object.fromEntries(s.picks.map((p) => [p.playerId, { id: p.playerId, name: name(p.playerId), ...club(p.playerId), positions: ["OF"] }])),
    myQueue: null, auction: opts.auction ? { format: "auction", lot: null } : null, league: { id: "L", name: "Model", kind: "dynasty", copies: 1 },
  });
  const pool = () => {
    const taken = new Set(s.picks.map((p) => p.playerId));
    const pickedRanks: Record<string, number> = {};
    for (const id of Array.from(taken)) pickedRanks[id] = board.indexOf(id) + 1;
    return json({ players: board.filter((id) => !taken.has(id)).map((id) => ({ id, rank: board.indexOf(id) + 1, name: name(id), ...club(id), positions: ["OF"] })), poolSize: board.length, takenCount: taken.size, pickedTags: {}, pickedRanks, pickedAges: {} });
  };
  const emit = (type: string, payload: any = {}): DraftEvent => ({ seq: ++s.seq, type, payload });
  const clockEvent = () => emit("clock_started", { pickNo: s.picks.length + 1, franchiseId: franchiseForDraftPick(s.picks.length + 1, draftRow()), deadline: deadline(s.picks.length + 1) });
  return {
    s, detail, pool, emit, teams,
    /** The best player left goes to the team on the clock: pick_made, then the next clock. */
    pick(): DraftEvent[] {
      const pn = s.picks.length + 1;
      const taken = new Set(s.picks.map((p) => p.playerId));
      s.picks.push({ playerId: board.find((id) => !taken.has(id))!, id: `sel-${pn}-${s.seq}`, createdAt: new Date(Date.UTC(2027, 2, 10, 16, 0, pn, 500)).toISOString(), franchiseId: franchiseForDraftPick(pn, draftRow()) });
      return [emit("pick_made", pickMadePayload(row(pn - 1))), clockEvent()];
    },
    undo(): DraftEvent[] {
      const i = s.picks.length - 1;
      const r = row(i);
      s.picks.pop();
      return [emit("undo", { pickNo: r.pickNo, playerId: r.playerId, by: "c", selectionId: r.id, franchiseId: r.franchiseId }), clockEvent()];
    },
  };
}

async function setup(server: ReturnType<typeof modelServer>) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false, staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false,
        queryFn: async ({ queryKey }) => {
          const k = String(queryKey[0]);
          if (k === DETAIL) { server.s.detailReads++; const snap = server.detail(); if (server.s.detailGate) await server.s.detailGate; return snap; }
          if (k.startsWith(POOL)) { server.s.poolReads++; const snap = server.pool(); if (server.s.poolGate) await server.s.poolGate; return snap; }
          throw new Error(`no route for ${k}`);
        },
      },
    },
  });
  // The room's two queries, active as they are while the room is open.
  const watching = [new QueryObserver(qc, { queryKey: [DETAIL] }).subscribe(() => {}), new QueryObserver(qc, { queryKey: [POOL] }).subscribe(() => {})];
  await settle();
  const clock = fakeClock();
  const sync = createDraftCacheSync(qc, ID, clock);
  const stop = sync.start();
  const reads = { detail: server.s.detailReads, pool: server.s.poolReads };
  /** Hand the room events, let the flush run and any read land. */
  const deliver = async (events: DraftEvent[]) => {
    for (const e of events) sync.receive(e);
    await clock.advance(FLUSH_MS);
    await settle();
    await clock.advance(0);
  };
  const since = () => ({ detail: server.s.detailReads - reads.detail, pool: server.s.poolReads - reads.pool });
  const done = () => { stop(); for (const w of watching) w(); qc.clear(); };
  const noSeq = (x: any) => { const { eventSeq: _s, ...rest } = x ?? {}; return json(rest); };
  const matches = (label: string) => {
    assert.deepEqual(noSeq(qc.getQueryData([DETAIL])), noSeq(server.detail()), `detail: ${label}`);
    assert.deepEqual(json(qc.getQueryData([POOL])), server.pool(), `pool: ${label}`);
  };
  return { qc, clock, sync, deliver, since, done, matches };
}

test("a pick and the next clock patch the detail and the pool in place, with no reads", async () => {
  const server = modelServer();
  const room = await setup(server);
  const before = room.qc.getQueryData<any>([DETAIL]);
  await room.deliver(server.pick());
  room.matches("after one pick");
  assert.deepEqual(room.since(), { detail: 0, pool: 0 });
  const after = room.qc.getQueryData<any>([DETAIL]);
  assert.equal(after.franchises, before.franchises, "untouched parts keep their identity");
  assert.equal(after.playersById.p1.club, "Vanderbilt", "a college player's club comes off his pool row onto the detail's row");
  for (let i = 0; i < 4; i++) await room.deliver(server.pick());
  assert.equal("club" in room.qc.getQueryData<any>([DETAIL]).playersById.p2, false, "no club field for anyone else");
  room.matches("after five picks");
  assert.deepEqual(room.since(), { detail: 0, pool: 0 });
  room.done();
});

/** Twelve teams on the two-second auto-draft clock: reads per pick for one open room. */
async function burst(opts: { eventSeq?: boolean }) {
  const server = modelServer({ teams: 12, rounds: 2, eventSeq: opts.eventSeq });
  const room = await setup(server);
  const picks = 24;
  for (let i = 0; i < picks; i++) {
    await room.deliver(server.pick());
    await room.clock.advance(2_000 - FLUSH_MS);
    await settle();
  }
  await room.clock.advance(5_000);
  await settle();
  room.matches("after the burst");
  const r = room.since();
  room.done();
  return { detailPerPick: r.detail / picks, poolPerPick: r.pool / picks };
}

test("a 12-team room on a two-second clock: detail and pool reads per pick", async () => {
  const patched = await burst({});
  const refetching = await burst({ eventSeq: false });
  // Patched: only the reconcile every RECONCILE_PICKS picks reads (2 of 24), and only the detail. A server without
  // eventSeq refetches the detail once per pick (before Nov 2 2026 each of pick_made and clock_started did) and the pool
  // once per 3 s.
  assert.ok(patched.detailPerPick <= 0.1, `patched detail reads per pick ${patched.detailPerPick}`);
  assert.equal(patched.poolPerPick, 0);
  assert.equal(refetching.detailPerPick, 1);
  assert.ok(refetching.poolPerPick < 1 && refetching.poolPerPick > 0.5, `refetching pool reads per pick ${refetching.poolPerPick}`);
});

test("a structural event reads the detail again, and the picks after it patch on top", async () => {
  const server = modelServer();
  const room = await setup(server);
  await room.deliver([server.emit("seat_reassigned", { franchiseA: "T1", franchiseB: "T2" })]);
  assert.equal(room.since().detail, 1);
  await room.deliver(server.pick());
  room.matches("pick after the refetch");
  assert.equal(room.since().detail, 1);
  for (const type of ["paused", "resumed", "clock_set", "settings_changed", "order_set", "draft_reset", "auto_draft", "picks_traded", "something_new"]) {
    const n = room.since().detail;
    await room.deliver([server.emit(type)]);
    assert.equal(room.since().detail, n + 1, type);
  }
  room.done();
});

test("a skipped event number reads the detail again", async () => {
  const server = modelServer();
  const room = await setup(server);
  server.emit("picks_traded", { pickNos: [5] }); // a type the stream does not carry: the room never sees it
  await room.deliver(server.pick());
  assert.equal(room.since().detail, 1);
  room.matches("after the gap");
  room.done();
});

test("an older pick event without its row reads the detail and the pool again", async () => {
  const server = modelServer();
  const room = await setup(server);
  const [made, clock] = server.pick();
  const { id: _id, createdAt: _c, madeByUserId: _m, ...old } = made.payload;
  await room.deliver([{ ...made, payload: old }, clock]);
  assert.deepEqual(room.since(), { detail: 1, pool: 1 });
  room.matches("after the refetch");
  room.done();
});

test("events that land while a read is under way apply on top of it when it lands", async () => {
  const server = modelServer();
  const room = await setup(server);
  let release!: () => void;
  server.s.detailGate = new Promise<void>((r) => { release = r; });
  await room.deliver([server.emit("seat_reassigned")]); // the read starts here and sees the log up to this event
  await room.deliver(server.pick()); // these land while the read is out
  assert.equal(room.since().detail, 1, "no second read while one is under way");
  server.s.detailGate = null;
  release();
  await settle();
  await room.clock.advance(0);
  await settle();
  room.matches("the pick applied on top of the older read");
  assert.equal(room.since().detail, 1);
  room.done();
});

test("undos read the pool at most once per three seconds, the detail not at all", async () => {
  const server = modelServer();
  const room = await setup(server);
  for (let i = 0; i < 4; i++) await room.deliver(server.pick());
  for (let i = 0; i < 3; i++) { await room.deliver(server.undo()); await room.clock.advance(200); }
  assert.deepEqual(room.since(), { detail: 0, pool: 1 }, "the first at once");
  await room.clock.advance(3_000);
  await settle();
  assert.deepEqual(room.since(), { detail: 0, pool: 2 }, "one more at the end of the burst");
  room.matches("after the undos");
  room.done();
});

for (const [label, opts] of [["an auction", { auction: true }], ["a server without eventSeq", { eventSeq: false }], ["a manager with several teams", { myTeams: 2 }]] as const) {
  test(`${label} refetches the detail once per batch of events and the pool after a pick`, async () => {
    const server = modelServer(opts);
    const room = await setup(server);
    await room.deliver(server.pick());
    assert.deepEqual(room.since(), { detail: 1, pool: 1 });
    await room.deliver([server.emit("chat", { body: "hi" })]);
    assert.deepEqual(room.since(), { detail: 1, pool: 1 }, "a chat line reads nothing");
    room.matches("after the refetch");
    room.done();
  });
}

test("a replay of events the detail holds reads nothing at once, then at most once per three seconds until caught up", async () => {
  const server = modelServer();
  const history = [server.emit("draft_started"), ...server.pick(), ...server.pick(), server.emit("chat", { body: "gm" })];
  const room = await setup(server);
  // The stream replays from the start; the detail already holds all of it.
  await room.deliver(history.slice(0, 3));
  assert.equal(room.since().detail, 0, "nothing at once");
  const fresh = server.pick(); // made while the replay runs
  await room.clock.advance(3_000);
  await settle();
  await room.clock.advance(0);
  assert.equal(room.since().detail, 1, "one read while behind");
  room.matches("the pick made during the replay shows");
  await room.deliver([...history.slice(3), ...fresh]);
  await room.clock.advance(6_000);
  await settle();
  assert.equal(room.since().detail, 1, "caught up: no more reads");
  room.done();
});

test("chat moves the room's place in the log without touching the cache", async () => {
  const server = modelServer();
  const room = await setup(server);
  const before = room.qc.getQueryData([DETAIL]);
  await room.deliver([server.emit("chat", { body: "a" }), server.emit("reaction", { key: "k" })]);
  assert.equal(room.qc.getQueryData([DETAIL]), before);
  await room.deliver(server.pick());
  room.matches("a pick after chat patches");
  assert.equal(room.sync.state().version, server.s.seq);
  assert.deepEqual(room.since(), { detail: 0, pool: 0 });
  room.done();
});

test("a slow draft reads the detail again on the first pick five minutes after the last read, never the pool", async () => {
  const server = modelServer();
  const room = await setup(server);
  await room.clock.advance(RECONCILE_MS + 1_000);
  await room.deliver(server.pick());
  assert.deepEqual(room.since(), { detail: 1, pool: 0 });
  await room.deliver(server.pick());
  assert.deepEqual(room.since(), { detail: 1, pool: 0 }, "the next pick right after patches");
  room.matches("after the reconcile");
  room.done();
});

test("a room of real managers, a pick every 45 seconds, reads nothing per pick", async () => {
  const server = modelServer({ teams: 12, rounds: 3 });
  const room = await setup(server);
  for (let i = 0; i < 6; i++) {
    await room.clock.advance(45_000);
    await room.deliver(server.pick());
  }
  assert.deepEqual(room.since(), { detail: 0, pool: 0 });
  room.matches("after six picks");
  room.done();
});

test("a pick this room made lets go when its events land, with no reads", async () => {
  const server = modelServer();
  const room = await setup(server);
  const pickNo = server.detail().draft.currentPickNo!;
  let done = 0;
  room.sync.settlePick(pickNo, () => { done++; });
  assert.equal(done, 0, "still on the pick");
  await room.deliver(server.pick());
  assert.equal(done, 1);
  await room.clock.advance(PICK_SETTLE_MS * 2);
  assert.equal(done, 1, "lets go once");
  assert.deepEqual(room.since(), { detail: 0, pool: 0 });
  room.done();
});

test("a pick whose events beat the POST lets go at once", async () => {
  const server = modelServer();
  const room = await setup(server);
  const pickNo = server.detail().draft.currentPickNo!;
  await room.deliver(server.pick());
  let done = 0;
  room.sync.settlePick(pickNo, () => { done++; });
  assert.equal(done, 1);
  assert.deepEqual(room.since(), { detail: 0, pool: 0 });
  room.done();
});

test("a pick whose events never come reads the draft and the pool, then lets go", async () => {
  const server = modelServer();
  const room = await setup(server);
  const pickNo = server.detail().draft.currentPickNo!;
  server.pick(); // The server has it; the stream is down, so the room never hears.
  let done = 0;
  room.sync.settlePick(pickNo, () => { done++; });
  await room.clock.advance(PICK_SETTLE_MS - 1);
  assert.equal(done, 0);
  await room.clock.advance(1);
  await settle();
  assert.equal(done, 1);
  assert.deepEqual(room.since(), { detail: 1, pool: 1 });
  room.matches("after the read");
  room.done();
});

test("a room closing while a pick settles drops the wait", async () => {
  const server = modelServer();
  const room = await setup(server);
  let done = 0;
  room.sync.settlePick(server.detail().draft.currentPickNo!, () => { done++; });
  const { clock, since } = room;
  room.done();
  await clock.advance(PICK_SETTLE_MS * 2);
  assert.equal(done, 0);
  assert.deepEqual(since(), { detail: 0, pool: 0 });
});

test("a pool read that left before a pick and lands after it: the pick comes off again", async () => {
  const server = modelServer();
  const room = await setup(server);
  let release!: () => void;
  server.s.poolGate = new Promise<void>((r) => { release = r; });
  void room.qc.invalidateQueries({ queryKey: [POOL] }); // the room's own refresh, say
  await settle();
  await room.deliver(server.pick());
  server.s.poolGate = null;
  release();
  await settle();
  await room.clock.advance(0);
  await settle();
  room.matches("the stale pool read lost the drafted player again");
  room.done();
});

test("the start and a keeper load read the pool again: a keeper cut at the start changes who is on the board (DRV2)", async () => {
  const server = modelServer();
  const room = await setup(server);
  await room.deliver([server.emit("draft_started", { by: "c" })]);
  assert.deepEqual(room.since(), { detail: 1, pool: 1 }, "one read of each at the start");
  await room.clock.advance(POOL_REFETCH_MS);
  await room.deliver([server.emit("keepers_loaded", { count: 3 })]);
  assert.deepEqual(room.since(), { detail: 2, pool: 2 });
  // An event that leaves the board alone still reads only the detail.
  await room.clock.advance(POOL_REFETCH_MS);
  await room.deliver([server.emit("paused")]);
  assert.deepEqual(room.since(), { detail: 3, pool: 2 });
  room.done();
});
