import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { listThreads, thread, createThread, reply, vote, pinThread, removePost } from "./board";
import { resetSchemaProbe } from "./schemaProbe";
import { DraftEngineError } from "./core/errors";

let uniq = 9980;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };
const A = { userId: "u1", displayName: "Alpha", isCommissioner: false };
const C = { userId: "c", displayName: "Commissioner", isCommissioner: true };

test("board: threads, replies, polls with single and multi votes, pin, remove, permissions", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Board League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `brd-${uniq++}`, state: "in_season", settings: {} }).returning();
  assert.equal((await listThreads(d, league.id, "u1")).on, true);
  assert.equal(await code(createThread(d, league.id, A, { title: "", body: "" })), "bad_post");
  const t1 = await createThread(d, league.id, A, { title: "Deadline deals", body: "Who is selling?" });
  const now = Date.parse("2027-06-01T12:00:00Z");
  const t2 = await createThread(d, league.id, C, { title: "", body: "", poll: { question: "Expand to 14 teams?", options: ["Yes", "No", "Later"], multi: false, closesAt: "2027-07-01T00:00:00Z" } });
  assert.equal(t2.title, "Expand to 14 teams?", "a poll-only thread takes the question as its title");
  await reply(d, league.id, t1.id, C, { body: "Not me." });
  assert.equal(await code(reply(d, league.id, t1.id, A, { body: "x", poll: { question: "q", options: ["a", "b"] } })), "bad_post");
  const list = await listThreads(d, league.id, "u1", now);
  assert.equal(list.threads.length, 2);
  assert.equal(list.threads[0].id, t1.id, "the replied thread is newest activity");
  assert.equal(list.threads[0].replies, 1);
  // Votes: single choice replaces, closed polls refuse.
  await vote(d, league.id, t2.id, "u1", 0, now);
  await vote(d, league.id, t2.id, "u2", 0, now);
  const v = await vote(d, league.id, t2.id, "u1", 1, now);
  assert.deepEqual(v!.tally.counts, [1, 1, 0]); assert.deepEqual(v!.tally.mine, [1]);
  assert.equal(await code(vote(d, league.id, t2.id, "u1", 7, now)), "bad_option");
  assert.equal(await code(vote(d, league.id, t2.id, "u1", 0, Date.parse("2027-08-01T00:00:00Z"))), "closed");
  const multi = await createThread(d, league.id, A, { title: "Which nights work?", body: "", poll: { question: "Draft nights", options: ["Mon", "Tue", "Wed"], multi: true } });
  await vote(d, league.id, multi.id, "u1", 0, now); await vote(d, league.id, multi.id, "u1", 2, now);
  const m1 = await vote(d, league.id, multi.id, "u1", 0, now);
  assert.deepEqual(m1!.tally.mine, [2], "multi polls toggle");
  // Pin puts a thread first; only the commissioner pins.
  assert.equal(await code(pinThread(d, league.id, t2.id, true, A)), "not_allowed");
  await pinThread(d, league.id, t2.id, true, C);
  const pinned = await listThreads(d, league.id, "u1", now);
  assert.equal(pinned.threads[0].id, t2.id); assert.equal(pinned.threads[0].pinned, true);
  const full = await thread(d, league.id, t1.id, "u1", now);
  assert.equal(full.replies.length, 1); assert.equal(full.replies[0].displayName, "Commissioner");
  // Remove: author or commissioner; a thread takes its replies and votes with it.
  assert.equal(await code(removePost(d, league.id, t1.id, { userId: "u2", displayName: null, isCommissioner: false })), "not_allowed");
  await removePost(d, league.id, t1.id, A);
  assert.equal(await code(thread(d, league.id, t1.id, "u1", now)), "not_found");
  await removePost(d, league.id, t2.id, C);
  assert.equal((await listThreads(d, league.id, "u1", now)).threads.length, 1);
});
