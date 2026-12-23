import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "events";
import { DRAFT_STREAMS_PER_USER_MAX, DRAFT_WAKE_DELAYS_MS, createDraftStreamHandler, draftStreamUser, pushHiddenUsers, wakeDraftStream } from "./draftStream";
import { mintDraftTicket, mintLiveTicket, verifyDraftTicket } from "./liveToken";

const env = { TOKEN_ENCRYPTION_KEY: "test-key" } as NodeJS.ProcessEnv;
const verify = (t: unknown, id: string) => verifyDraftTicket(t, id, Date.now(), env);

function fakeRes() {
  const res: any = new EventEmitter();
  res.statusCode = 0; res.headers = {} as Record<string, string>; res.chunks = [] as string[]; res.body = null; res.headersSent = false;
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: any) => { res.body = b; res.headersSent = true; return res; };
  res.setHeader = (k: string, v: string) => { res.headers[k.toLowerCase()] = v; };
  res.flushHeaders = () => { res.headersSent = true; };
  res.write = (c: string) => { res.chunks.push(c); return true; };
  return res;
}
function fakeReq(q: Record<string, string>, user?: { id: string }) {
  const req: any = new EventEmitter();
  req.params = { id: "draft-9" }; req.query = q; req.user = user;
  return req;
}

function handler(members: Record<string, boolean>, events: any[] = []) {
  const timers: unknown[] = [];
  const seen: { draftId: string; after: number }[] = [];
  const h = createDraftStreamHandler({
    loadMembership: async (draftId, userId) => (draftId === "draft-9" ? { draft: { id: draftId }, isMember: !!members[userId] } : null),
    eventsSince: async (draftId, after) => { seen.push({ draftId, after }); return events.filter((e) => e.seq > after); },
    verifyTicket: verify,
    setInterval: (fn) => { const t = { fn }; timers.push(t); return t; },
    clearInterval: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
  });
  return { h, timers, seen };
}

test("a valid draft ticket opens the stream: SSE headers, ready event, then events after the cursor", async () => {
  const { h, timers, seen } = handler({ "user-1": true }, [{ seq: 3, type: "pick_made" }, { seq: 4, type: "chat" }]);
  const { ticket } = mintDraftTicket("user-1", "draft-9", Date.now(), env);
  const req = fakeReq({ t: ticket, after: "3" }); const res = fakeRes();
  await h(req, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers["content-type"], /^text\/event-stream/);
  assert.equal(res.headers["x-accel-buffering"], "no");
  assert.match(res.chunks[0], /^retry: 5000\nevent: ready\ndata: \{"draftId":"draft-9","after":3\}\n\n$/);
  assert.equal(res.chunks.length, 2);
  assert.match(res.chunks[1], /^id: 4\nevent: chat\n/);
  assert.deepEqual(seen, [{ draftId: "draft-9", after: 3 }]);
  assert.equal(timers.length, 2); // poll + heartbeat
  req.emit("close");
  assert.equal(timers.length, 0);
});

test("no header and no ticket, an expired ticket or a live-scores ticket all get 401", async () => {
  const past = Date.now() - 10 * 60_000;
  for (const t of [undefined, mintDraftTicket("user-1", "draft-9", past, env).ticket, mintLiveTicket("user-1", "draft-9", Date.now(), env).ticket]) {
    const { h } = handler({ "user-1": true });
    const res = fakeRes();
    await h(fakeReq(t ? { t } : {}), res);
    assert.equal(res.statusCode, 401);
    assert.equal(res.headers["content-type"], undefined);
  }
});

test("a ticket for another draft is refused; a non-member is 403", async () => {
  const other = mintDraftTicket("user-1", "draft-8", Date.now(), env).ticket;
  let { h } = handler({ "user-1": true });
  let res = fakeRes();
  await h(fakeReq({ t: other }), res);
  assert.equal(res.statusCode, 401);

  ({ h } = handler({}));
  res = fakeRes();
  await h(fakeReq({ t: mintDraftTicket("user-2", "draft-9", Date.now(), env).ticket }), res);
  assert.equal(res.statusCode, 403);
});

test("a bearer-authenticated request still opens the stream without a ticket", async () => {
  const { h } = handler({ "user-1": true });
  const res = fakeRes();
  await h(fakeReq({}, { id: "user-1" }), res);
  assert.equal(res.statusCode, 200);
  assert.match(res.chunks[0], /event: ready/);
  assert.equal(draftStreamUser(fakeReq({ t: "junk" }, { id: "user-1" }), "draft-9", verify), "user-1");
});

// ── One poll per draft (speed build, Oct 3 2026) ─────────────────────────────

function roomHandler(log: any[]) {
  const timers: { fn: () => void; ms: number }[] = [];
  const reads: number[] = [];
  let fail = false;
  const h = createDraftStreamHandler({
    loadMembership: async (draftId) => ({ draft: { id: draftId }, isMember: true }),
    eventsSince: async (_draftId, after) => { reads.push(after); if (fail) throw new Error("db down"); return log.filter((e) => e.seq > after); },
    setInterval: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearInterval: (t) => { const i = timers.indexOf(t as any); if (i >= 0) timers.splice(i, 1); },
  });
  const polls = () => timers.filter((t) => t.ms === 1_500);
  const tick = async () => { for (const t of polls()) t.fn(); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); };
  return { h, timers, reads, polls, tick, setFail: (v: boolean) => { fail = v; } };
}
const seqs = (res: any) => res.chunks.filter((c: string) => c.startsWith("id: ")).map((c: string) => Number(/^id: (\d+)/.exec(c)![1]));

test("two viewers with different cursors share one poll and each gets only what is past its own cursor", async () => {
  const log: any[] = [{ seq: 1, type: "pick_made" }, { seq: 2, type: "pick_made" }, { seq: 3, type: "chat" }];
  const r = roomHandler(log);
  const a = fakeRes(), b = fakeRes();
  await r.h(fakeReq({ after: "1" }, { id: "u1" }), a);
  await r.h(fakeReq({ after: "3" }, { id: "u2" }), b);
  assert.deepEqual(seqs(a), [2, 3]);
  assert.deepEqual(seqs(b), []);
  assert.equal(r.polls().length, 1, "one poll for the room, not one per viewer");
  r.reads.length = 0;
  log.push({ seq: 4, type: "pick_made" });
  await r.tick();
  assert.deepEqual(seqs(a), [2, 3, 4]);
  assert.deepEqual(seqs(b), [4]);
  assert.deepEqual(r.reads, [3], "caught-up viewers share one read per tick");
});

test("a late joiner replays from its cursor on connect, then rides the room's poll", async () => {
  const log: any[] = [{ seq: 1, type: "pick_made" }, { seq: 2, type: "pick_made" }];
  const r = roomHandler(log);
  const early = fakeRes();
  await r.h(fakeReq({ after: "2" }, { id: "u1" }), early);
  log.push({ seq: 3, type: "pick_made" });
  await r.tick();
  const late = fakeRes();
  await r.h(fakeReq({}, { id: "u2" }), late);
  assert.deepEqual(seqs(late), [1, 2, 3], "reconnect with no cursor replays the whole log");
  log.push({ seq: 4, type: "chat" });
  await r.tick();
  assert.deepEqual(seqs(early), [3, 4]);
  assert.deepEqual(seqs(late), [1, 2, 3, 4]);
  assert.equal(r.polls().length, 1);
});

test("the poll stops when the last viewer leaves and restarts with the next", async () => {
  const r = roomHandler([]);
  const qa = fakeReq({}, { id: "u1" }), qb = fakeReq({}, { id: "u2" });
  await r.h(qa, fakeRes());
  await r.h(qb, fakeRes());
  assert.equal(r.polls().length, 1);
  qa.emit("close");
  assert.equal(r.polls().length, 1, "still one viewer");
  qb.emit("close");
  assert.equal(r.polls().length, 0, "no viewers, no poll");
  assert.equal(r.timers.length, 0, "heartbeats stopped too");
  await r.h(fakeReq({}, { id: "u3" }), fakeRes());
  assert.equal(r.polls().length, 1);
});

test("a failed poll keeps every viewer subscribed; the next tick delivers", async () => {
  const log: any[] = [];
  const r = roomHandler(log);
  const a = fakeRes(), b = fakeRes();
  await r.h(fakeReq({}, { id: "u1" }), a);
  await r.h(fakeReq({}, { id: "u2" }), b);
  log.push({ seq: 1, type: "pick_made" });
  r.setFail(true);
  const err = console.error; console.error = () => {};
  try { await r.tick(); } finally { console.error = err; }
  assert.deepEqual(seqs(a), []);
  r.setFail(false);
  await r.tick();
  assert.deepEqual(seqs(a), [1]);
  assert.deepEqual(seqs(b), [1]);
});

test("a viewer whose socket throws on write does not stop the others", async () => {
  const log: any[] = [];
  const r = roomHandler(log);
  const dead = fakeRes(), live = fakeRes();
  await r.h(fakeReq({}, { id: "u1" }), dead);
  await r.h(fakeReq({}, { id: "u2" }), live);
  dead.write = () => { throw new Error("EPIPE"); };
  log.push({ seq: 1, type: "pick_made" });
  await r.tick();
  assert.deepEqual(seqs(live), [1]);
});

/** A room whose poll never fires, so everything delivered here came from a wake. `run` fires the next wake timer. */
function wakeRoom(log: any[]) {
  const later: { fn: () => void; ms: number }[] = [];
  const reads: number[] = [];
  const h = createDraftStreamHandler({
    loadMembership: async (draftId) => ({ draft: { id: draftId }, isMember: true }),
    eventsSince: async (_draftId, after) => { reads.push(after); return log.filter((e) => e.seq > after); },
    setInterval: (fn, ms) => ({ fn, ms }),
    clearInterval: () => {},
    setTimeout: (fn, ms) => { const t = { fn, ms }; later.push(t); return t; },
    clearTimeout: (t) => { const i = later.indexOf(t as any); if (i >= 0) later.splice(i, 1); },
  });
  const run = async (): Promise<number | null> => {
    const t = later.shift();
    if (!t) return null;
    t.fn();
    for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
    return t.ms;
  };
  return { h, later, reads, run };
}

test("a wake delivers a committed event on its first read, with no poll", async () => {
  const log: any[] = [];
  const r = wakeRoom(log);
  const a = fakeRes(), b = fakeRes();
  await r.h(fakeReq({}, { id: "u1" }), a);
  await r.h(fakeReq({}, { id: "u2" }), b);
  r.reads.length = 0;
  log.push({ seq: 1, type: "pick_made" });
  wakeDraftStream("draft-9", 1);
  assert.equal(await r.run(), DRAFT_WAKE_DELAYS_MS[0]);
  assert.deepEqual(seqs(a), [1]);
  assert.deepEqual(seqs(b), [1]);
  assert.deepEqual(r.reads, [0], "one read for the whole room");
  assert.equal(r.later.length, 0, "caught up, so the wake stops");
});

test("a wake inside the transaction reads again until the commit lands, then stops", async () => {
  const log: any[] = [];
  const r = wakeRoom(log);
  const a = fakeRes();
  await r.h(fakeReq({}, { id: "u1" }), a);
  r.reads.length = 0;
  wakeDraftStream("draft-9", 1); // not committed yet
  assert.equal(await r.run(), 25);
  assert.equal(await r.run(), 50);
  assert.deepEqual(seqs(a), []);
  log.push({ seq: 1, type: "pick_made" }); // the commit
  assert.equal(await r.run(), 100);
  assert.deepEqual(seqs(a), [1]);
  assert.equal(r.later.length, 0);
  assert.equal(r.reads.length, 3);
});

test("the next event of the same pick starts the wake over and arrives with it", async () => {
  const log: any[] = [];
  const r = wakeRoom(log);
  const a = fakeRes();
  await r.h(fakeReq({}, { id: "u1" }), a);
  wakeDraftStream("draft-9", 1);
  await r.run();
  await r.run();
  wakeDraftStream("draft-9", 2); // clock_started, in the same transaction
  log.push({ seq: 1, type: "pick_made" }, { seq: 2, type: "clock_started" });
  assert.equal(await r.run(), 25);
  assert.deepEqual(seqs(a), [1, 2]);
  assert.equal(r.later.length, 0);
});

test("a write that rolled back gives up after the last delay and leaves the poll to it", async () => {
  const r = wakeRoom([]);
  const a = fakeRes();
  await r.h(fakeReq({}, { id: "u1" }), a);
  r.reads.length = 0;
  wakeDraftStream("draft-9", 7);
  const delays: (number | null)[] = [];
  for (let d = await r.run(); d != null; d = await r.run()) delays.push(d);
  assert.deepEqual(delays, [...DRAFT_WAKE_DELAYS_MS]);
  assert.equal(r.reads.length, DRAFT_WAKE_DELAYS_MS.length);
});

test("a wake for a draft with no open room does nothing, and the last viewer leaving cancels one under way", async () => {
  const r = wakeRoom([]);
  wakeDraftStream("no-room", 1);
  assert.equal(r.later.length, 0);
  const res = fakeRes(), req = fakeReq({}, { id: "u1" });
  await r.h(req, res);
  wakeDraftStream("draft-9", 1);
  assert.equal(r.later.length, 1);
  req.emit("close");
  assert.equal(r.later.length, 0);
});

// ── Blocks (chat safety, Nov 6 2026) ─────────────────────────────────────────

function blockHandler(log: any[], blocks: Record<string, string[]>) {
  const timers: { fn: () => void; ms: number }[] = [];
  const reads: number[] = [];
  const opened: string[] = [];
  const h = createDraftStreamHandler({
    loadMembership: async (draftId) => ({ draft: { id: draftId }, isMember: true }),
    eventsSince: async (_draftId, after) => { reads.push(after); return log.filter((e) => e.seq > after); },
    hiddenUsers: async (userId) => { opened.push(userId); return new Set(blocks[userId] ?? []); },
    setInterval: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearInterval: (t) => { const i = timers.indexOf(t as any); if (i >= 0) timers.splice(i, 1); },
  });
  const tick = async () => { for (const t of timers.filter((x) => x.ms === 1_500)) t.fn(); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); };
  return { h, reads, opened, tick };
}
const chatLine = (seq: number, userId: string, body: string) => ({ seq, type: "chat", payload: { userId, body } });
const events = (res: any) => res.chunks.filter((c: string) => c.startsWith("id: ")).map((c: string) => /^id: \d+\nevent: (\S+)/.exec(c)![1]);

test("a blocked line reaches the blocker masked, on the replay and on the shared poll, and nobody else's stream changes", async () => {
  const log: any[] = [chatLine(1, "bad", "old words"), { seq: 2, type: "pick_made", payload: {} }];
  const r = blockHandler(log, { blocker: ["bad"] });
  const blocker = fakeRes(), other = fakeRes();
  const blockerReq = fakeReq({ after: "0" }, { id: "blocker" }), otherReq = fakeReq({ after: "0" }, { id: "other" });
  await r.h(blockerReq, blocker);
  await r.h(otherReq, other);
  assert.deepEqual(r.opened, ["blocker", "other"], "read once, as the stream opens");
  assert.deepEqual(events(blocker), ["chat_hidden", "pick_made"]);
  assert.deepEqual(events(other), ["chat", "pick_made"]);
  r.reads.length = 0;
  log.push(chatLine(3, "bad", "new words"), chatLine(4, "good", "fine"));
  await r.tick();
  assert.deepEqual(r.reads, [2], "the room's poll is still one read");
  assert.deepEqual(events(blocker), ["chat_hidden", "pick_made", "chat_hidden", "chat"]);
  assert.deepEqual(seqs(blocker), [1, 2, 3, 4], "no number skipped");
  assert.ok(!blocker.chunks.join("").includes("words"));
  assert.ok(other.chunks.join("").includes("new words"));
  blockerReq.emit("close"); otherReq.emit("close");
});

test("a block or unblock changes an open stream from its next event, and only that user's", async () => {
  const log: any[] = [];
  const r = blockHandler(log, {});
  const me = fakeRes(), you = fakeRes();
  const meReq = fakeReq({ after: "0" }, { id: "me" }), youReq = fakeReq({ after: "0" }, { id: "you" });
  await r.h(meReq, me);
  await r.h(youReq, you);
  log.push(chatLine(1, "bad", "one"));
  await r.tick();
  pushHiddenUsers("me", new Set(["bad"]));
  log.push(chatLine(2, "bad", "two"));
  await r.tick();
  pushHiddenUsers("me", new Set());
  log.push(chatLine(3, "bad", "three"));
  await r.tick();
  assert.deepEqual(events(me), ["chat", "chat_hidden", "chat"]);
  assert.deepEqual(events(you), ["chat", "chat", "chat"]);
  meReq.emit("close"); youReq.emit("close");
  assert.doesNotThrow(() => pushHiddenUsers("me", new Set()), "a closed stream is forgotten");
});

// ── A heartbeat the page can see, and a member check (DC6, DC12, Nov 22 2026) ─

function beatHandler(members: Record<string, boolean>) {
  const timers: { fn: () => void; ms: number }[] = [];
  const h = createDraftStreamHandler({
    loadMembership: async (draftId, userId) => ({ draft: { id: draftId }, isMember: !!members[userId] }),
    eventsSince: async () => [],
    verifyTicket: verify,
    memberCheckBeats: 2,
    setInterval: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearInterval: (t) => { const i = timers.indexOf(t as any); if (i >= 0) timers.splice(i, 1); },
  });
  const beat = async () => { for (const t of timers.filter((x) => x.ms === 25_000)) t.fn(); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); };
  return { h, timers, beat };
}

test("DC6: a ticket stream's heartbeat is a named ping the browser hears; a bearer stream keeps the comment", async () => {
  const r = beatHandler({ "user-1": true });
  const web = fakeRes();
  await r.h(fakeReq({ t: mintDraftTicket("user-1", "draft-9", Date.now(), env).ticket }), web);
  const app = fakeRes();
  await r.h(fakeReq({}, { id: "user-1" }), app);
  await r.beat();
  assert.equal(web.chunks.at(-1), "event: ping\ndata: {}\n\n");
  assert.equal(app.chunks.at(-1), ": ping\n\n");
});

test("DC12: a manager removed from the league loses the open stream at the next member check", async () => {
  const members: Record<string, boolean> = { "user-1": true, "user-2": true };
  const r = beatHandler(members);
  const gone = fakeRes(); let ended = false; gone.end = () => { ended = true; };
  const stays = fakeRes(); let stayEnded = false; stays.end = () => { stayEnded = true; };
  await r.h(fakeReq({}, { id: "user-1" }), gone);
  await r.h(fakeReq({}, { id: "user-2" }), stays);
  members["user-1"] = false;
  await r.beat();
  assert.equal(ended, false, "checked only every memberCheckBeats heartbeats");
  await r.beat();
  assert.equal(ended, true, "the removed manager's stream ends");
  assert.equal(stayEnded, false, "a member's stream stays open");
  const before = gone.chunks.length;
  await r.beat();
  assert.equal(gone.chunks.length, before, "nothing more is written to it");
  assert.equal(r.timers.filter((t) => t.ms === 25_000).length, 1, "only the member's heartbeat is left");
});

function boundsHandler(opts: { latest?: number; membership?: () => Promise<any> } = {}) {
  const timers: { fn: () => void; ms: number }[] = [];
  const reads: number[] = [];
  const h = createDraftStreamHandler({
    loadMembership: opts.membership ?? (async (draftId) => ({ draft: { id: draftId }, isMember: true })),
    eventsSince: async (_draftId, after) => { reads.push(after); return []; },
    latestSeq: opts.latest == null ? undefined : async () => opts.latest!,
    setInterval: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearInterval: (t) => { const i = timers.indexOf(t as any); if (i >= 0) timers.splice(i, 1); },
  });
  return { h, timers, reads };
}

test("a stream whose client left during the membership read never joins the room", async () => {
  let res: any = null;
  const r = boundsHandler({ membership: async () => { res.emit("close"); return { draft: { id: "draft-9" }, isMember: true }; } });
  res = fakeRes();
  await r.h(fakeReq({}, { id: "u1" }), res);
  assert.equal(r.timers.length, 0, "no poll and no heartbeat");
  assert.deepEqual(res.chunks, [], "nothing was written to it");
});

test("a cursor past the draft's newest event reads from there, and a bad cursor reads from the start", async () => {
  const r = boundsHandler({ latest: 12 });
  const a = fakeRes(), b = fakeRes(), c = fakeRes();
  await r.h(fakeReq({ after: "999999999" }, { id: "u1" }), a);
  await r.h(fakeReq({ after: "-5" }, { id: "u2" }), b);
  await r.h(fakeReq({ after: "7.9" }, { id: "u3" }), c);
  assert.deepEqual(r.reads, [12, 0, 7]);
  assert.match(a.chunks[0], /"after":12/);
});

test("one user holds at most DRAFT_STREAMS_PER_USER_MAX streams in a draft; another closes the oldest", async () => {
  const r = boundsHandler();
  const mine: any[] = [];
  for (let i = 0; i < DRAFT_STREAMS_PER_USER_MAX + 2; i++) {
    const res = fakeRes(); res.ended = false; res.end = () => { res.ended = true; };
    await r.h(fakeReq({}, { id: "u1" }), res);
    mine.push(res);
  }
  const other = fakeRes(); other.end = () => { other.ended = true; };
  await r.h(fakeReq({}, { id: "u2" }), other);
  assert.deepEqual(mine.map((x) => x.ended), [true, true, ...Array(DRAFT_STREAMS_PER_USER_MAX).fill(false)], "the two oldest were closed");
  assert.equal(other.ended, undefined, "another user's stream is untouched");
  const heartbeats = r.timers.filter((t) => t.ms !== 1_500).length;
  assert.equal(heartbeats, DRAFT_STREAMS_PER_USER_MAX + 1, "a closed stream stops its heartbeat");
});
