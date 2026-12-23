import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import {
  hostedLeagues,
  hostedFranchises,
  hostedDrafts,
  hostedDraftSelections,
  hostedDraftEvents,
  hostedDraftQueues,
  hostedNotifications,
} from "../../shared/models/hostedLeagues";
import {
  startDraft,
  applyPick,
  expireCurrentPick,
  pauseDraft,
  resumeDraft,
  undoLastPick,
  swapDraftSeats,
  setQueue,
  eventsSince,
} from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import { franchiseForPick, totalPicks } from "./draftMath";
import { finishDraft } from "./offlineDraft";
import { eq, asc, and } from "drizzle-orm";

const NOW = Date.UTC(2026, 9, 20, 16, 0, 0); // 2026-10-20 12:00 EDT — draft season

/** Seed a league + N franchises + a scheduled draft; returns ids. */
async function seedDraft(db: any, opts?: Partial<{
  teams: number; rounds: number; mode: "slow" | "live"; clock: number;
  trr: boolean; pauseStart: number | null; pauseEnd: number | null;
}>) {
  const teams = opts?.teams ?? 4;
  const rounds = opts?.rounds ?? 3;
  const [league] = await db.insert(hostedLeagues).values({
    name: "Test League",
    commissionerUserId: "commish",
    teamCount: teams,
    seasonYear: 2027,
    inviteCode: `inv-${Math.abs(teams * 7919 + rounds)}`,
    state: "predraft",
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({
      leagueId: league.id,
      name: `Team ${i + 1}`,
      userId: `user-${i + 1}`,
      claimToken: `claim-${league.id.slice(0, 4)}-${i}`,
      draftPosition: i + 1,
    }).returning();
    franchises.push(f);
  }
  const [draft] = await db.insert(hostedDrafts).values({
    leagueId: league.id,
    type: "startup",
    mode: opts?.mode ?? "slow",
    rounds,
    thirdRoundReversal: opts?.trr ?? false,
    pickClockSeconds: opts?.clock ?? 8 * 3600,
    pauseStartMinutes: opts?.pauseStart ?? null,
    pauseEndMinutes: opts?.pauseEnd ?? null,
    draftOrder: franchises.map((f) => f.id),
    poolFilter: { kind: "universe" },
  }).returning();
  return { league, franchises, draft };
}

const POOL = Array.from({ length: 200 }, (_, i) => `player-${i + 1}`);

test("startDraft: activates, puts pick 1 on the clock, queues notification", async () => {
  const { db } = await createTestDb();
  const { draft, franchises } = await seedDraft(db);
  const res: any = await startDraft(db, draft.id, NOW);
  assert.equal(res.completed, false);
  assert.equal(res.onClock, franchises[0].id);

  const [row] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(row.status, "active");
  assert.equal(row.currentPickNo, 1);
  assert.ok(row.currentPickDeadline instanceof Date);
  assert.equal(row.currentPickDeadline!.getTime(), NOW + 8 * 3600 * 1000);

  const notifs = await db.select().from(hostedNotifications);
  const clock = notifs.filter((n: any) => n.type !== "draft_started");
  // A slow draft also emails "You're on the clock" to a manager with no push.
  assert.deepEqual(clock.map((n: any) => n.type).sort(), ["clock_warning", "on_the_clock", "slow_clock_email"]);
  assert.deepEqual([...new Set(clock.map((n: any) => n.userId))], ["user-1"]);
  // WP4 4.3: every seated manager hears the draft started, once.
  assert.deepEqual(notifs.filter((n: any) => n.type === "draft_started").map((n: any) => n.userId).sort(), ["user-1", "user-2", "user-3", "user-4"]);

  // Idempotent restart
  const again: any = await startDraft(db, draft.id, NOW);
  assert.equal(again.alreadyActive, true);
  assert.equal((await db.select().from(hostedNotifications).where(eq(hostedNotifications.type, "draft_started"))).length, 4, "a retried start sends nothing new");
});

// WP4 4.3 and 4.9: lifecycle notices reach every seated manager except the actor, once per draft, type and pick;
// an early finish supersedes the open pick's clock notices.
test("lifecycle notices: pause and resume skip the actor and dedupe per pick; completion notifies once and leaves no clock notice pending", async () => {
  const { db } = await createTestDb();
  const { draft, franchises } = await seedDraft(db, { teams: 2, rounds: 1 });
  const rowsOf = async (type: string) => db.select().from(hostedNotifications).where(and(eq(hostedNotifications.draftId, draft.id), eq(hostedNotifications.type, type)));
  await startDraft(db, draft.id, NOW);
  assert.deepEqual((await rowsOf("draft_started")).map((n: any) => n.userId).sort(), ["user-1", "user-2"]);

  // Manager 1 (also the one on the clock) pauses: only manager 2 hears it.
  await pauseDraft(db, draft.id, "user-1", NOW + 1000);
  let paused = await rowsOf("draft_paused");
  assert.deepEqual(paused.map((n: any) => n.userId), ["user-2"]);
  assert.equal((paused[0].payload as any).pickNo, 1);
  assert.equal((paused[0].payload as any).url, `/leagues/draft/${draft.id}`);
  // The commissioner (no seat) resumes: both managers hear it.
  await resumeDraft(db, draft.id, "commish", NOW + 2000);
  assert.deepEqual((await rowsOf("draft_resumed")).map((n: any) => n.userId).sort(), ["user-1", "user-2"]);
  // Paused again at the same pick: manager 2 already heard about this pick, so nothing new for them.
  await pauseDraft(db, draft.id, "user-1", NOW + 3000);
  paused = await rowsOf("draft_paused");
  assert.deepEqual(paused.map((n: any) => n.userId), ["user-2"], "same pick, same manager: no second row");
  await resumeDraft(db, draft.id, "commish", NOW + 4000);
  assert.equal((await rowsOf("draft_resumed")).length, 2, "same pick: no second resume row");

  // Pick 1 goes in; a pause at pick 2 is news again.
  await applyPick(db, { draftId: draft.id, pickNo: 1, playerId: "player-1", franchiseId: franchises[0].id, madeBy: "user" }, NOW + 5000);
  await pauseDraft(db, draft.id, "commish", NOW + 6000);
  paused = await rowsOf("draft_paused");
  assert.deepEqual(paused.map((n: any) => `${n.userId}:${n.payload.pickNo}`).sort(), ["user-1:2", "user-2:1", "user-2:2"]);
  await resumeDraft(db, draft.id, "commish", NOW + 7000);

  // The commissioner finishes early (offlineDraft.finishDraft): pick 2's clock notices are superseded, both managers hear it once.
  const pendingClock = async () => (await db.select().from(hostedNotifications).where(and(eq(hostedNotifications.draftId, draft.id), eq(hostedNotifications.status, "pending"))))
    .filter((n: any) => n.type === "on_the_clock" || n.type === "clock_warning");
  assert.ok((await pendingClock()).length > 0, "pick 2 has clock notices pending before the finish");
  await finishDraft(db, draft.id, "commish", NOW + 8000);
  assert.equal((await pendingClock()).length, 0, "WP4 4.9: no clock warning fires after the draft ends");
  assert.deepEqual((await rowsOf("draft_complete")).map((n: any) => n.userId).sort(), ["user-1", "user-2"]);
  assert.equal(((await finishDraft(db, draft.id, "commish", NOW + 9000)) as any).alreadyComplete, true);
  assert.equal((await rowsOf("draft_complete")).length, 2, "a second finish sends nothing new");
});

test("applyPick: happy path advances the clock to the snake's next franchise", async () => {
  const { db } = await createTestDb();
  const { draft, franchises } = await seedDraft(db);
  await startDraft(db, draft.id, NOW);

  const r1: any = await applyPick(db, {
    draftId: draft.id, pickNo: 1, playerId: "player-1",
    franchiseId: franchises[0].id, madeBy: "user", madeByUserId: "user-1",
  }, NOW + 1000);
  assert.equal(r1.replayed, false);
  assert.equal(r1.advance.onClock, franchises[1].id);

  // Replay of the same pick is a no-op success (FR-DFT-7)
  const replay: any = await applyPick(db, {
    draftId: draft.id, pickNo: 1, playerId: "player-1",
    franchiseId: franchises[0].id, madeBy: "user",
  }, NOW + 2000);
  assert.equal(replay.replayed, true);
});

test("applyPick: another team's request for a pick already made with the same player is stale, never a replay", async () => {
  const { db } = await createTestDb();
  const { draft, franchises } = await seedDraft(db);
  await startDraft(db, draft.id, NOW);
  const [A, B] = franchises.map((f) => String(f.id));
  const pick1 = { draftId: draft.id, pickNo: 1, playerId: "player-1", madeBy: "user" as const };
  await applyPick(db, { ...pick1, franchiseId: A, madeByUserId: "user-1" }, NOW + 1000);

  // The lost race: team B's manager named the same player for pick 1 a moment after team A's pick landed.
  await assert.rejects(
    applyPick(db, { ...pick1, franchiseId: B, madeByUserId: "user-2" }, NOW + 2000),
    (e: { code?: string }) => e.code === "stale_pick",
  );
  await assert.rejects(applyPick(db, { ...pick1, franchiseId: B }, NOW + 2000), (e: { code?: string }) => e.code === "stale_pick");
  assert.equal((await db.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id))).length, 1);

  // The pick's own team still replays (a co-manager's retry too), and so does the member who entered it with his
  // other team on the clock, and the commissioner's Force Pick of the player already there.
  assert.equal((await applyPick(db, { ...pick1, franchiseId: A, madeByUserId: "co-manager" }, NOW + 3000)).replayed, true);
  assert.equal((await applyPick(db, { ...pick1, franchiseId: B, madeByUserId: "user-1" }, NOW + 3000)).replayed, true);
  assert.equal((await applyPick(db, { ...pick1, madeBy: "commissioner", madeByUserId: "commish" }, NOW + 3000)).replayed, true);
});

test("applyPick: rejects off-clock franchise, taken player, out-of-pool player", async () => {
  const { db } = await createTestDb();
  const { draft, franchises } = await seedDraft(db);
  await startDraft(db, draft.id, NOW);

  await assert.rejects(
    applyPick(db, { draftId: draft.id, pickNo: 1, playerId: "player-9", franchiseId: franchises[2].id, madeBy: "user" }, NOW),
    (e: DraftEngineError) => e.code === "not_your_pick",
  );
  await applyPick(db, { draftId: draft.id, pickNo: 1, playerId: "player-1", franchiseId: franchises[0].id, madeBy: "user" }, NOW);
  await assert.rejects(
    applyPick(db, { draftId: draft.id, pickNo: 2, playerId: "player-1", franchiseId: franchises[1].id, madeBy: "user" }, NOW),
    (e: DraftEngineError) => e.code === "player_taken",
  );
  await assert.rejects(
    applyPick(db, {
      draftId: draft.id, pickNo: 2, playerId: "not-in-pool", franchiseId: franchises[1].id, madeBy: "user",
      isInPool: (id) => id.startsWith("player-"),
    }, NOW),
    (e: DraftEngineError) => e.code === "not_in_pool",
  );
  await assert.rejects(
    applyPick(db, { draftId: draft.id, pickNo: 7, playerId: "player-3", franchiseId: franchises[1].id, madeBy: "user" }, NOW),
    (e: DraftEngineError) => e.code === "stale_pick",
  );
});

test("expireCurrentPick: autopicks from queue, then best available; respects unexpired clocks", async () => {
  const { db } = await createTestDb();
  const { draft, franchises } = await seedDraft(db);
  await startDraft(db, draft.id, NOW);
  await setQueue(db, draft.id, franchises[0].id, ["player-42", "player-43"], [], true);

  // Clock not expired yet -> skip
  const early: any = await expireCurrentPick(db, draft.id, POOL, NOW + 1000);
  assert.equal(early.skipped, true);

  // Expired -> queue pick
  const afterDeadline = NOW + 8 * 3600 * 1000 + 1;
  const r: any = await expireCurrentPick(db, draft.id, POOL, afterDeadline);
  assert.equal(r.completed, false);
  const sels = await db.select().from(hostedDraftSelections);
  assert.equal(sels.length, 1);
  assert.equal(sels[0].playerId, "player-42");
  assert.equal(sels[0].madeBy, "autopick");

  // Next franchise has no queue -> best available (player-1)
  const deadline2 = (await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id)))[0].currentPickDeadline;
  const r2: any = await expireCurrentPick(db, draft.id, POOL, new Date(deadline2!).getTime() + 1);
  assert.equal(r2.completed, false);
  const sels2 = await db.select().from(hostedDraftSelections).orderBy(asc(hostedDraftSelections.pickNo));
  assert.equal(sels2[1].playerId, "player-1");
});

// "it should always pick from your queue if there is a queue." The old "Auto-pick from my queue" switch
// (autopickEnabled) is still saved for the app, and no pick reads it.
test("expireCurrentPick: a missed clock takes the queue first whatever the old Auto-Pick switch says", async () => {
  const { db } = await createTestDb();
  const { draft, franchises } = await seedDraft(db);
  await startDraft(db, draft.id, NOW);
  await setQueue(db, draft.id, franchises[0].id, ["player-42", "player-43"], [], false);

  const r: any = await expireCurrentPick(db, draft.id, POOL, NOW + 8 * 3600 * 1000 + 1);
  assert.equal(r.completed, false);
  const sels = await db.select().from(hostedDraftSelections);
  assert.equal(sels.length, 1);
  assert.equal(sels[0].playerId, "player-42", "the switch is off and the queued player still goes");
  assert.equal(sels[0].madeBy, "autopick");
  const [row] = await db.select().from(hostedDraftQueues).where(and(eq(hostedDraftQueues.draftId, draft.id), eq(hostedDraftQueues.franchiseId, franchises[0].id)));
  assert.equal(row.autopickEnabled, false, "the switch is kept as saved: the app still reads it");

  // The switch on reads the queue the same way.
  await setQueue(db, draft.id, franchises[1].id, ["player-77"], [], true);
  const deadline2 = (await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id)))[0].currentPickDeadline;
  await expireCurrentPick(db, draft.id, POOL, new Date(deadline2!).getTime() + 1);
  const sels2 = await db.select().from(hostedDraftSelections).orderBy(asc(hostedDraftSelections.pickNo));
  assert.equal(sels2[1].playerId, "player-77");

  // A queue with nobody left on the board (switch off) falls to the best available, as an empty queue does.
  await setQueue(db, draft.id, franchises[2].id, ["player-42"], [], false);
  const deadline3 = (await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id)))[0].currentPickDeadline;
  await expireCurrentPick(db, draft.id, POOL, new Date(deadline3!).getTime() + 1);
  const sels3 = await db.select().from(hostedDraftSelections).orderBy(asc(hostedDraftSelections.pickNo));
  assert.equal(sels3[2].playerId, "player-1");
});

test("pause/resume: paused drafts reject picks; resume hands back the time left", async () => {
  const { db } = await createTestDb();
  const { draft, franchises } = await seedDraft(db);
  await startDraft(db, draft.id, NOW);
  await pauseDraft(db, draft.id, "commish", NOW + 5000);

  await assert.rejects(
    applyPick(db, { draftId: draft.id, pickNo: 1, playerId: "player-1", franchiseId: franchises[0].id, madeBy: "user" }, NOW + 6000),
    (e: DraftEngineError) => e.code === "bad_state",
  );

  const resumeAt = NOW + 3600 * 1000;
  await resumeDraft(db, draft.id, "commish", resumeAt);
  const [row] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(row.status, "active");
  // Paused 5 seconds into an 8-hour clock.
  assert.equal(row.currentPickDeadline!.getTime(), resumeAt + (8 * 3600 - 5) * 1000);
});

test("undoLastPick: reopens the pick and the same player can be redrafted", async () => {
  const { db } = await createTestDb();
  const { draft, franchises } = await seedDraft(db);
  await startDraft(db, draft.id, NOW);
  await applyPick(db, { draftId: draft.id, pickNo: 1, playerId: "player-1", franchiseId: franchises[0].id, madeBy: "user" }, NOW);
  await applyPick(db, { draftId: draft.id, pickNo: 2, playerId: "player-2", franchiseId: franchises[1].id, madeBy: "user" }, NOW);

  const undo: any = await undoLastPick(db, draft.id, "commish", NOW + 9000);
  assert.equal(undo.completed, false);
  assert.equal(undo.onClock, franchises[1].id);
  const sels = await db.select().from(hostedDraftSelections);
  assert.equal(sels.length, 1);

  // player-2 is available again
  await applyPick(db, { draftId: draft.id, pickNo: 2, playerId: "player-2", franchiseId: franchises[1].id, madeBy: "user" }, NOW + 10000);
});

test("swapDraftSeats: order changes and future on-clock computation follows", async () => {
  const { db } = await createTestDb();
  const { draft, franchises } = await seedDraft(db);
  await startDraft(db, draft.id, NOW);
  const res: any = await swapDraftSeats(db, draft.id, franchises[0].id, franchises[3].id, "commish", NOW);
  assert.equal(res.order[0], franchises[3].id);
  assert.equal(franchiseForPick(1, res.order, false), franchises[3].id);
});

test("full 4x3 draft simulation: mixed user picks + expiries completes with correct board", async () => {
  const { db } = await createTestDb();
  const { draft, franchises } = await seedDraft(db, { teams: 4, rounds: 3 });
  await startDraft(db, draft.id, NOW);
  const total = totalPicks(3, 4);

  let now = NOW;
  for (let pick = 1; pick <= total; pick++) {
    const [row] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
    assert.equal(row.currentPickNo, pick);
    const onClock = franchiseForPick(pick, row.draftOrder as string[], row.thirdRoundReversal);
    if (pick % 3 === 0) {
      now = new Date(row.currentPickDeadline!).getTime() + 1;
      await expireCurrentPick(db, draft.id, POOL, now);
    } else {
      now += 60_000;
      await applyPick(db, {
        draftId: draft.id, pickNo: pick, playerId: `player-${100 + pick}`,
        franchiseId: onClock, madeBy: "user",
      }, now);
    }
  }

  const [done] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(done.status, "complete");
  assert.equal(done.currentPickNo, null);
  const sels = await db.select().from(hostedDraftSelections).orderBy(asc(hostedDraftSelections.pickNo));
  assert.equal(sels.length, total);
  // Snake integrity: each selection's franchise matches the math
  for (const s of sels) {
    assert.equal(s.franchiseId, franchiseForPick(s.pickNo, done.draftOrder as string[], done.thirdRoundReversal));
  }
  // Event log is a contiguous 1..N sequence
  const events = await eventsSince(db, draft.id, 0, 500);
  const seqs = events.map((e: any) => e.seq);
  assert.deepEqual(seqs, Array.from({ length: seqs.length }, (_, i) => i + 1));
  assert.equal(events[events.length - 1].type, "draft_completed");
  // WP4 4.3: the natural finish tells every seated manager once.
  const complete = await db.select().from(hostedNotifications).where(and(eq(hostedNotifications.draftId, draft.id), eq(hostedNotifications.type, "draft_complete")));
  assert.deepEqual(complete.map((n: any) => n.userId).sort(), ["user-1", "user-2", "user-3", "user-4"]);
  assert.equal((complete[0].payload as any).totalPicks, total);
});

test("eventsSince: resumes from a cursor without gaps", async () => {
  const { db } = await createTestDb();
  const { draft, franchises } = await seedDraft(db);
  await startDraft(db, draft.id, NOW);
  await applyPick(db, { draftId: draft.id, pickNo: 1, playerId: "player-1", franchiseId: franchises[0].id, madeBy: "user" }, NOW);
  const first = await eventsSince(db, draft.id, 0);
  const cursor = first[1].seq;
  const rest = await eventsSince(db, draft.id, cursor);
  assert.equal(rest[0].seq, cursor + 1);
});
