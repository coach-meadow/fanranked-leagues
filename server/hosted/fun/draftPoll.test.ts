/** WP4 4.5: the draft-time poll closes on time, and Use the Winner moves the scheduled draft. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedNotifications } from "../../../shared/models/hostedLeagues";
import { hostedLeagueChat } from "../../../shared/models/hostedLeagueChat";
import { setDraftPoll, voteDraftPoll, pollTally, pollWinner, duePolls } from "./onboarding";
import { applyDraftPollWinner, closeDuePolls } from "./draftSchedule";
import { resetSchemaProbe } from "../schemaProbe";
import { eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 2, 1, 16, 0, 0);
const H = 3_600_000;
const T = (hours: number) => new Date(NOW + hours * H).toISOString();
let uniq = 7300;

async function seed(db: any, opts: { draft?: boolean } = { draft: true }) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: `Poll ${uniq}`, commissionerUserId: "host", teamCount: 3, seasonYear: 2027, inviteCode: `poll-${uniq++}`, kind: "long_ball", state: "predraft", settings: {} }).returning();
  const ids: string[] = [];
  for (const [i, u] of ["host", "bob", "cal"].entries()) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: u, claimToken: `poll-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  const draft = opts.draft
    ? (await db.insert(hostedDrafts).values({ leagueId: league.id, rounds: 2, mode: "live", pickClockSeconds: 60, draftOrder: ids, poolFilter: { kind: "universe" }, scheduledAt: new Date(NOW + 240 * H), timezone: "America/New_York" }).returning())[0]
    : null;
  return { league, ids, draft };
}
const fresh = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const chat = (db: any, id: string) => db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, id));

test("pollWinner: most votes wins, ties go to the earliest option, the tally's leader agrees", () => {
  const poll = { options: [T(72), T(48), T(96)], votes: { a: 0, b: 2 }, createdAt: T(0) };
  assert.equal(pollWinner(poll), 0, "0 and 2 tie at one vote; option 0 (72h) is earlier than option 2 (96h)");
  assert.equal(pollTally(poll)!.leader, 0);
  assert.equal(pollWinner({ ...poll, votes: {} }), 1, "no votes: every option ties, the earliest wins");
  assert.equal(pollWinner({ ...poll, votes: { a: 2, b: 2, c: 0 } }), 2);
  assert.equal(pollWinner({ options: [], votes: {}, createdAt: T(0) }), null);
});

test("worker close: a poll past closesAt closes; with autoApply the draft moves to the winner through rescheduleDraft", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const auto = await seed(d);
  const manual = await seed(d);
  const open = await seed(d);
  await setDraftPoll(db, auto.league, "host", [T(72), T(48)], { closesAt: T(2), autoApply: true });
  await setDraftPoll(db, manual.league, "host", [T(72), T(48)], { closesAt: T(2) });
  await setDraftPoll(db, open.league, "host", [T(72), T(48)]);
  let l = await fresh(d, auto.league.id);
  assert.equal(l.settings.draftPoll.autoApply, true);
  assert.equal(l.settings.draftPoll.closesAt, T(2));
  await voteDraftPoll(db, l, "bob", 0);
  l = await fresh(d, auto.league.id);
  await voteDraftPoll(db, l, "cal", 0);

  // Not due yet: nothing closes.
  assert.deepEqual(await duePolls(db, NOW + H), []);
  assert.deepEqual(await closeDuePolls(db, NOW + H), { closed: 0, applied: 0 });

  const r = await closeDuePolls(db, NOW + 2 * H + 1);
  assert.deepEqual(r, { closed: 2, applied: 1 });
  l = await fresh(d, auto.league.id);
  assert.ok(l.settings.draftPoll.closedAt, "closedAt is set");
  const [moved] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, auto.draft!.id));
  assert.equal(new Date(moved.scheduledAt).toISOString(), T(72), "the draft moved to the winning time");
  const lines = (await chat(d, auto.league.id)).map((c: any) => c.body);
  assert.ok(lines.some((b: string) => /moved the draft to/.test(b)), `rescheduleDraft posted the chat line: ${lines.join(" | ")}`);
  const notices = await d.select().from(hostedNotifications).where(eq(hostedNotifications.draftId, auto.draft!.id));
  assert.equal(notices.filter((n: any) => n.type === "draft_scheduled").length, 3, "every seated manager hears the new time");

  // The manual poll closed with its result in chat and the draft untouched.
  l = await fresh(d, manual.league.id);
  assert.ok(l.settings.draftPoll.closedAt);
  const [still] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, manual.draft!.id));
  assert.equal(new Date(still.scheduledAt).getTime(), NOW + 240 * H);
  assert.ok((await chat(d, manual.league.id)).some((c: any) => /poll closed: .* won with 0 votes\. The commissioner can use it/.test(c.body)));
  // The poll with no close time stays open.
  l = await fresh(d, open.league.id);
  assert.equal(l.settings.draftPoll.closedAt, null);
  // A second tick finds nothing due.
  assert.deepEqual(await closeDuePolls(db, NOW + 3 * H), { closed: 0, applied: 0 });
  // Voting on a closed poll is refused.
  await assert.rejects(voteDraftPoll(db, await fresh(d, auto.league.id), "bob", 1), (e: any) => e.code === "bad_state");
});

test("Use the Winner by hand: commissioner only; closes the poll and moves the draft; with no draft it closes and says so", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const s = await seed(d);
  await setDraftPoll(db, s.league, "host", [T(96), T(48), T(72)]);
  let l = await fresh(d, s.league.id);
  await voteDraftPoll(db, l, "bob", 2);
  l = await fresh(d, s.league.id);
  await assert.rejects(applyDraftPollWinner(db, l, "bob", NOW), (e: any) => e.code === "bad_franchise");
  const r = await applyDraftPollWinner(db, l, "host", NOW);
  assert.deepEqual({ closed: r.closed, applied: r.applied, winner: r.winner, reason: r.reason }, { closed: true, applied: true, winner: T(72), reason: null });
  const [moved] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, s.draft!.id));
  assert.equal(new Date(moved.scheduledAt).toISOString(), T(72));
  l = await fresh(d, s.league.id);
  assert.ok(l.settings.draftPoll.closedAt);
  assert.equal(pollTally(l.settings.draftPoll)!.leader, 2);

  // Co-commissioners may use it too; a poll whose winner is already past closes without moving the draft.
  const past = await seed(d);
  await d.update(hostedLeagues).set({ settings: { commissioners: { co: ["cal"] } } }).where(eq(hostedLeagues.id, past.league.id));
  l = await fresh(d, past.league.id);
  await setDraftPoll(db, l, "host", [T(-5), T(-3)]);
  l = await fresh(d, past.league.id);
  const r2 = await applyDraftPollWinner(db, l, "cal", NOW);
  assert.equal(r2.applied, false);
  assert.match(String(r2.reason), /future/);
  assert.ok((await chat(d, past.league.id)).some((c: any) => /The draft was not moved/.test(c.body)));

  // No scheduled draft at all: the poll closes, the chat names the winner, the commissioner schedules by hand.
  const none = await seed(d, { draft: false });
  await setDraftPoll(db, none.league, "host", [T(48), T(72)]);
  l = await fresh(d, none.league.id);
  const r3 = await applyDraftPollWinner(db, l, "host", NOW);
  assert.deepEqual({ applied: r3.applied, winner: r3.winner }, { applied: false, winner: T(48) });
  assert.match(String(r3.reason), /No draft to move/);
  l = await fresh(d, none.league.id);
  assert.ok(l.settings.draftPoll.closedAt);
  await assert.rejects(applyDraftPollWinner(db, { ...l, settings: {} }, "host", NOW), (e: any) => e.code === "not_found");
});
