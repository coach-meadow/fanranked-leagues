/**
 * V1 acceptance (task #17, PRD Section 12 / D12): full-scale draft
 * simulations at real league dimensions, exercising every god-mode path
 * mid-draft.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import {
  hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftEvents,
} from "../../shared/models/hostedLeagues";
import {
  startDraft, applyPick, expireCurrentPick, pauseDraft, resumeDraft,
  undoLastPick, swapDraftSeats, setQueue, eventsSince,
} from "./draftEngine";
import { tickExpiredDrafts } from "./clockWorker";
import { franchiseForPick, totalPicks } from "./draftMath";
import { asc, eq } from "drizzle-orm";

const NOW = Date.UTC(2026, 9, 25, 16, 0, 0);
const BIG_POOL = Array.from({ length: 900 }, (_, i) => `p-${i + 1}`);

let uniq = 0;
async function seedLeague(db: any, opts: {
  name: string; teams: number; settings?: any; leagueType?: string;
}) {
  const [league] = await db.insert(hostedLeagues).values({
    name: opts.name,
    leagueType: opts.leagueType ?? "dynasty",
    commissionerUserId: "commish",
    teamCount: opts.teams,
    seasonYear: 2027,
    inviteCode: `acc-${uniq++}`,
    state: "predraft",
    settings: opts.settings ?? {},
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < opts.teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({
      leagueId: league.id, name: `Club ${i + 1}`, userId: `mgr-${i + 1}`,
      claimToken: `acc-ct-${uniq}-${i}`, draftPosition: i + 1,
    }).returning();
    franchises.push(f);
  }
  return { league, franchises };
}

async function seedDraft(db: any, league: any, franchises: any[], over: Partial<any> = {}) {
  const [draft] = await db.insert(hostedDrafts).values({
    leagueId: league.id,
    type: "startup",
    mode: "slow",
    rounds: 23,
    pickClockSeconds: 8 * 3600,
    pauseStartMinutes: 23 * 60,
    pauseEndMinutes: 8 * 60,
    draftOrder: franchises.map((f) => f.id),
    poolFilter: { kind: "universe" },
    ...over,
  }).returning();
  return draft;
}

test("ACCEPTANCE: 12-team x 23-round slow draft with pause, undo, and seat swap mid-draft", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seedLeague(db, { name: "Acceptance Dynasty", teams: 12 });
  const draft = await seedDraft(db, league, franchises, { thirdRoundReversal: true });
  await startDraft(db, draft.id, NOW);

  // Managers queue players so expiries exercise queue-autopick too.
  await setQueue(db, draft.id, franchises[3].id, ["p-500", "p-501"], [], true);

  const total = totalPicks(23, 12); // 276
  let now = NOW;
  let pick = 1;
  let undoDrillDone = false;
  while (pick <= total) {
    const [row] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
    assert.equal(row.status, "active");
    assert.equal(row.currentPickNo, pick);
    const onClock = franchiseForPick(pick, row.draftOrder as string[], row.thirdRoundReversal);

    // God-mode drills at fixed points.
    if (pick === 30) {
      await pauseDraft(db, draft.id, "commish", now);
      await assert.rejects(applyPick(db, { draftId: draft.id, pickNo: pick, playerId: "p-999", franchiseId: onClock, madeBy: "user" }, now));
      now += 2 * 3600 * 1000;
      await resumeDraft(db, draft.id, "commish", now);
    }
    if (pick === 60 && !undoDrillDone) {
      // Wrong player drafted, commissioner fixes it. Runs exactly once so the
      // pick can be re-made normally on the next loop pass.
      undoDrillDone = true;
      await applyPick(db, { draftId: draft.id, pickNo: pick, playerId: `p-${600}`, franchiseId: onClock, madeBy: "user" }, now);
      await undoLastPick(db, draft.id, "commish", now + 1000);
      now += 2000;
      continue; // same pick number comes around again
    }
    if (pick === 100) {
      const [d100] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
      const order = d100.draftOrder as string[];
      // Mid-round 9, which the third-round reversal runs from the last seat (picks 97-99 made): two seats that both still
      // have to pick this round (SD1: a seat that has picked and one that has not would give one team two picks).
      await swapDraftSeats(db, draft.id, order[4], order[5], "commish", now);
    }

    if (pick % 7 === 0) {
      const [r] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
      now = new Date(r.currentPickDeadline!).getTime() + 1;
      await expireCurrentPick(db, draft.id, BIG_POOL, now);
    } else {
      now += 30_000;
      const [r] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
      const oc = franchiseForPick(pick, r.draftOrder as string[], r.thirdRoundReversal);
      await applyPick(db, { draftId: draft.id, pickNo: pick, playerId: `p-${pick}`, franchiseId: oc, madeBy: "user" }, now);
    }
    pick++;
  }

  const [done] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(done.status, "complete");
  const sels = await db.select().from(hostedDraftSelections).orderBy(asc(hostedDraftSelections.pickNo));
  assert.equal(sels.length, total);

  // Integrity: every selection matches order math against the FINAL order,
  // no duplicate players, contiguous event log ending in completion.
  const seen = new Set<string>();
  for (const s of sels) {
    assert.ok(!seen.has(s.playerId), `duplicate player ${s.playerId}`);
    seen.add(s.playerId);
    if (s.pickNo > 100) {
      assert.equal(s.franchiseId, franchiseForPick(s.pickNo, done.draftOrder as string[], done.thirdRoundReversal));
    }
  }
  for (const f of franchises) assert.equal(sels.filter((s: any) => s.franchiseId === f.id).length, 23, "every team drafts one player a round");
  const events = await eventsSince(db, draft.id, 0, 2000);
  const seqs = events.map((e: any) => e.seq);
  assert.deepEqual(seqs, Array.from({ length: seqs.length }, (_, i) => i + 1), "event log has gaps");
  assert.equal(events[events.length - 1].type, "draft_completed");
});

test("ACCEPTANCE: live draft (90s clock) drains via clock worker like a real room", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seedLeague(db, { name: "Live Night Draft", teams: 8 });
  const draft = await seedDraft(db, league, franchises, {
    mode: "live", rounds: 5, pickClockSeconds: 90, pauseStartMinutes: null, pauseEndMinutes: null,
  });
  await startDraft(db, draft.id, NOW);

  const total = totalPicks(5, 8); // 40
  let now = NOW;
  let made = 0;
  // Half the room drafts actively; the other half times out to the worker.
  for (let pick = 1; pick <= total; pick++) {
    const [r] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
    const onClock = franchiseForPick(pick, r.draftOrder as string[], r.thirdRoundReversal);
    const idx = (r.draftOrder as string[]).indexOf(onClock);
    if (idx % 2 === 0) {
      now += 20_000;
      await applyPick(db, { draftId: draft.id, pickNo: pick, playerId: `p-${300 + pick}`, franchiseId: onClock, madeBy: "user" }, now);
      made++;
    } else {
      now = new Date(r.currentPickDeadline!).getTime() + 1;
      const tick = await tickExpiredDrafts(db, async () => BIG_POOL, now);
      assert.equal(tick.expired, 1);
    }
  }
  const [done] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(done.status, "complete");
  const sels = await db.select().from(hostedDraftSelections);
  assert.equal(sels.length, total);
  assert.ok(made >= total / 2 - 1);
});

test("ACCEPTANCE D12 fixture: 10-team H2H league (SCB shape) runs a 4-round FYPD rookie draft on a custom class pool", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seedLeague(db, {
    name: "SCB College Dynasty (fixture)", teams: 10,
    settings: { scoring: { format: "h2h_categories", categories: ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K", "ERA", "WHIP"] } },
  });
  const rookieClass = Array.from({ length: 60 }, (_, i) => `fypd-${i + 1}`);
  const draft = await seedDraft(db, league, franchises, {
    type: "rookie", rounds: 4, poolFilter: { kind: "custom", playerIds: rookieClass },
  });
  await startDraft(db, draft.id, NOW);
  const inPool = (id: string) => rookieClass.includes(id);

  const total = totalPicks(4, 10);
  let now = NOW;
  for (let pick = 1; pick <= total; pick++) {
    const [r] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
    const onClock = franchiseForPick(pick, r.draftOrder as string[], r.thirdRoundReversal);
    // Out-of-class player is rejected; class player accepted.
    await assert.rejects(
      applyPick(db, { draftId: draft.id, pickNo: pick, playerId: "p-1", franchiseId: onClock, madeBy: "user", isInPool: inPool }, now),
      (e: any) => e.code === "not_in_pool",
    );
    now += 10_000;
    await applyPick(db, { draftId: draft.id, pickNo: pick, playerId: rookieClass[pick - 1], franchiseId: onClock, madeBy: "user", isInPool: inPool }, now);
  }
  const [done] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(done.status, "complete");
});

test("ACCEPTANCE D12 fixture: 30-team points league (OWEN shape) drafts without order or scale defects", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seedLeague(db, {
    name: "OWEN_FBB Invitational (fixture)", teams: 30,
    settings: { scoring: { format: "h2h_points" } },
  });
  assert.equal(franchises.length, 30);
  const draft = await seedDraft(db, league, franchises, { rounds: 5, pauseStartMinutes: null, pauseEndMinutes: null });
  await startDraft(db, draft.id, NOW);

  const total = totalPicks(5, 30); // 150
  let now = NOW;
  for (let pick = 1; pick <= total; pick++) {
    const [r] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
    const onClock = franchiseForPick(pick, r.draftOrder as string[], r.thirdRoundReversal);
    now += 5_000;
    await applyPick(db, { draftId: draft.id, pickNo: pick, playerId: `p-${pick}`, franchiseId: onClock, madeBy: "user" }, now);
  }
  const [done] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(done.status, "complete");
  const sels = await db.select().from(hostedDraftSelections);
  assert.equal(sels.length, total);
  // Snake integrity across a 30-wide board: round 2 must be a strict reversal of round 1.
  const r1 = sels.filter((s: any) => s.round === 1).sort((a: any, b: any) => a.pickNo - b.pickNo).map((s: any) => s.franchiseId);
  const r2 = sels.filter((s: any) => s.round === 2).sort((a: any, b: any) => a.pickNo - b.pickNo).map((s: any) => s.franchiseId);
  assert.deepEqual(r2, [...r1].reverse());
});
