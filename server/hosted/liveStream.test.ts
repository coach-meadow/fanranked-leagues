import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createLiveBus } from "./liveBus";
import { createLiveStreams, type ScoresPayload } from "./liveStream";

/** A response that records what the route wrote. */
function fakeRes() {
  const r: any = new EventEmitter();
  r.statusCode = 200; r.headers = {} as Record<string, string>; r.chunks = [] as string[]; r.body = null; r.flushes = 0;
  r.status = (c: number) => { r.statusCode = c; return r; };
  r.json = (b: unknown) => { r.body = b; return r; };
  r.setHeader = (k: string, v: string) => { r.headers[k.toLowerCase()] = v; };
  r.flushHeaders = () => {};
  r.write = (c: string) => { r.chunks.push(c); return true; };
  r.flush = () => { r.flushes++; };
  r.events = () => r.chunks.filter((c: string) => c.startsWith("event: scores")).map((c: string) => JSON.parse(c.split("data: ")[1]));
  return r;
}
const fakeReq = () => new EventEmitter();

function setup(opts: { maxPerUser?: number } = {}) {
  const timers: (() => void)[] = [];
  // L1 rosters p1, L2 rosters p2.
  const bus = createLiveBus({
    resolveLeagues: async (playerIds, leagueIds) => {
      const own: Record<string, string> = { p1: "L1", p2: "L2" };
      const out = new Map<string, { playerIds: string[]; franchiseIds: string[] }>();
      for (const p of playerIds) { const l = own[p]; if (l && leagueIds.includes(l)) out.set(l, { playerIds: [p], franchiseIds: [`f-${p}`] }); }
      return out;
    },
    setTimer: (fn) => { timers.push(fn); return timers.length; },
    clearTimer: () => {},
  });
  const builds: string[] = [];
  const beats: (() => void)[] = [];
  const streams = createLiveStreams({
    bus,
    maxPerUser: opts.maxPerUser,
    buildPayload: async (leagueId, e): Promise<ScoresPayload> => {
      builds.push(leagueId);
      return { leagueId, dates: e.dates, franchiseIds: e.franchiseIds, scoreboard: { week: 3, matchups: [{ id: `m-${leagueId}` }] }, players: { [e.dates[0]]: Object.fromEntries(e.playerIds.map((p) => [p, { H: 2 }])) }, at: 0 };
    },
    setInterval: (fn) => { beats.push(fn); return beats.length; },
    clearInterval: () => {},
  });
  const fire = async () => { const t = timers.splice(0); for (const fn of t) fn(); await new Promise((r) => setImmediate(r)); };
  return { bus, streams, fire, builds, beats };
}

test("the stream sets SSE headers that proxies will not buffer, and says ready", () => {
  const { streams } = setup();
  const res = fakeRes();
  assert.equal(streams.open(fakeReq(), res, { leagueId: "L1", userId: "u1" }), true);
  assert.equal(res.headers["content-type"], "text/event-stream; charset=utf-8");
  assert.equal(res.headers["cache-control"], "no-cache, no-transform");
  assert.equal(res.headers["x-accel-buffering"], "no");
  assert.match(res.chunks[0], /^retry: 5000\nevent: ready\n/);
  assert.ok(res.flushes >= 1, "writes flush past compression");
});

test("a ledger change writes scores to the affected league's streams only", async () => {
  const { bus, streams, fire, builds } = setup();
  const a1 = fakeRes(), a2 = fakeRes(), b = fakeRes();
  streams.open(fakeReq(), a1, { leagueId: "L1", userId: "u1" });
  streams.open(fakeReq(), a2, { leagueId: "L1", userId: "u2" });
  streams.open(fakeReq(), b, { leagueId: "L2", userId: "u3" });
  await bus.publishLedgerChange({ date: "2026-09-26", playerIds: ["p1"] });
  await fire();
  assert.equal(a1.events().length, 1);
  assert.equal(a2.events().length, 1);
  assert.equal(b.events().length, 0);
  const e = a1.events()[0];
  assert.equal(e.leagueId, "L1");
  assert.deepEqual(e.scoreboard.matchups, [{ id: "m-L1" }]);
  assert.deepEqual(e.players, { "2026-09-26": { p1: { H: 2 } } });
  assert.deepEqual(builds, ["L1"], "one payload per league per push, shared by its streams");
});

test("a stream with its own view gets its cut of the push, built once and shared", async () => {
  const { bus, streams, fire, builds } = setup();
  const plain = fakeRes(), cut = fakeRes();
  streams.open(fakeReq(), plain, { leagueId: "L1", userId: "u1" });
  streams.open(fakeReq(), cut, { leagueId: "L1", userId: "u2", view: (p) => ({ ...p, scoreboard: { week: 9, matchups: [] } }) });
  await bus.publishLedgerChange({ date: "2026-09-26", playerIds: ["p1"] });
  await fire();
  assert.deepEqual(plain.events()[0].scoreboard.matchups, [{ id: "m-L1" }], "another viewer's cut does not reach this stream");
  assert.deepEqual(cut.events()[0].scoreboard, { week: 9, matchups: [] });
  assert.deepEqual(cut.events()[0].players, { "2026-09-26": { p1: { H: 2 } } });
  assert.deepEqual(builds, ["L1"]);
});

test("a view that answers null sends nothing for that push, and the stream stays open", async () => {
  const { bus, streams, fire } = setup();
  const res = fakeRes();
  let answer: unknown = null;
  streams.open(fakeReq(), res, { leagueId: "L1", userId: "u1", view: () => answer });
  await bus.publishLedgerChange({ date: "2026-07-10", playerIds: ["p1"] });
  await fire();
  assert.deepEqual(res.events(), []);
  answer = { ok: true };
  await bus.publishLedgerChange({ date: "2026-07-10", playerIds: ["p1"] });
  await fire();
  assert.deepEqual(res.events(), [{ ok: true }]);
});

test("a client that hung up before the stream opened leaves nothing behind", () => {
  const { bus, streams } = setup();
  const res = fakeRes();
  res.destroyed = true;
  assert.equal(streams.open(fakeReq(), res, { leagueId: "L1", userId: "u1" }), false);
  const dropped: any = fakeReq();
  dropped.socket = { destroyed: true };
  assert.equal(streams.open(dropped, fakeRes(), { leagueId: "L1", userId: "u1" }), false);
  assert.equal(streams.connections("u1"), 0, "no slot taken");
  assert.deepEqual(bus.subscribedLeagues(), [], "no bus listener");
  assert.deepEqual(res.chunks, [], "nothing written");
});

test("a view may be async, and one that resolves after the client left writes nothing", async () => {
  const { bus, streams, fire } = setup();
  const res = fakeRes();
  const req = fakeReq();
  let release: (v: unknown) => void = () => {};
  streams.open(req, res, { leagueId: "L1", userId: "u1", view: () => new Promise((r) => { release = r; }) });
  await bus.publishLedgerChange({ date: "2026-07-10", playerIds: ["p1"] });
  await fire();
  req.emit("close");
  release({ late: true });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(res.events(), []);
});

test("heartbeats keep the stream open", () => {
  const { streams, beats } = setup();
  const res = fakeRes();
  streams.open(fakeReq(), res, { leagueId: "L1", userId: "u1" });
  beats[0]();
  assert.equal(res.chunks.at(-1), ": ping\n\n");
});

test("a disconnect unsubscribes and frees the user's slot", async () => {
  const { bus, streams, fire } = setup();
  const req = fakeReq(), res = fakeRes();
  streams.open(req, res, { leagueId: "L1", userId: "u1" });
  assert.equal(streams.connections("u1"), 1);
  req.emit("close");
  assert.equal(streams.connections("u1"), 0);
  assert.deepEqual(bus.subscribedLeagues(), []);
  await bus.publishLedgerChange({ date: "2026-09-26", playerIds: ["p1"] });
  await fire();
  assert.equal(res.events().length, 0);
});

test("a user past the connection cap gets a 429", () => {
  const { streams } = setup({ maxPerUser: 2 });
  assert.equal(streams.open(fakeReq(), fakeRes(), { leagueId: "L1", userId: "u1" }), true);
  assert.equal(streams.open(fakeReq(), fakeRes(), { leagueId: "L2", userId: "u1" }), true);
  const third = fakeRes();
  assert.equal(streams.open(fakeReq(), third, { leagueId: "L1", userId: "u1" }), false);
  assert.equal(third.statusCode, 429);
  assert.equal(third.headers["content-type"], undefined);
  // Someone else is not affected.
  assert.equal(streams.open(fakeReq(), fakeRes(), { leagueId: "L1", userId: "u2" }), true);
});
