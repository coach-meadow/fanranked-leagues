import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { addPlayer, dropPlayer } from "../rosterEngine";
import { resetSchemaProbe } from "../schemaProbe";
import { ownershipFor } from "./ownership";
import { hostedTransactions } from "../../../shared/models/hostedTransactions";

test("a queued drop counts as a drop of its player, not an add, and a claim as an add and a drop", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const [l] = await db.insert(hostedLeagues).values({ name: "Own Q", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "own-q", state: "in_season", settings: {} }).returning();
  const executedAt = new Date();
  await db.insert(hostedTransactions).values([
    { leagueId: l.id, kind: "waiver", status: "executed", payload: { playerId: "q-gone", dropPlayerId: "q-gone" }, executedAt },
    { leagueId: l.id, kind: "waiver", status: "executed", payload: { playerId: "q-in", dropPlayerId: "q-out" }, executedAt },
  ]);
  const own = await ownershipFor(db, ["q-gone", "q-in", "q-out"]);
  assert.equal(own.get("q-gone")?.addsWeek, 0);
  assert.equal(own.get("q-gone")?.dropsWeek, 1);
  assert.equal(own.get("q-in")?.addsWeek, 1);
  assert.equal(own.get("q-out")?.dropsWeek, 1);
});

test("ownership counts in-season leagues and this week's adds and drops (hardening plan 4.6)", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [l] = await db.insert(hostedLeagues).values({ name: `Own ${i}`, commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `own-${i}`, state: "in_season", settings: {} }).returning();
    ids.push(l.id);
  }
  const [closed] = await db.insert(hostedLeagues).values({ name: "Old", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: "own-old", state: "complete", settings: {} }).returning();
  const [f0] = await db.insert(hostedFranchises).values({ leagueId: ids[0], name: "A", userId: "u1", claimToken: "own-ct-0", draftPosition: 1 }).returning();
  const [f1] = await db.insert(hostedFranchises).values({ leagueId: ids[1], name: "B", userId: "u2", claimToken: "own-ct-1", draftPosition: 1 }).returning();
  const [fc] = await db.insert(hostedFranchises).values({ leagueId: closed.id, name: "C", userId: "u3", claimToken: "own-ct-2", draftPosition: 1 }).returning();
  await db.insert(hostedRosters).values([
    { leagueId: ids[0], franchiseId: f0.id, playerId: "own-p1", slot: "bench", acquiredVia: "draft" },
    { leagueId: closed.id, franchiseId: fc.id, playerId: "own-p1", slot: "bench", acquiredVia: "draft" },
    { leagueId: ids[1], franchiseId: f1.id, playerId: "own-p2", slot: "bench", acquiredVia: "draft" },
  ]);
  await addPlayer(db, ids[1], f1.id, "own-p1", { via: "free_agent", season: 2027 });
  await dropPlayer(db, ids[1], f1.id, "own-p2", 2027, "u2");
  const own = await ownershipFor(db, ["own-p1", "own-p2", "own-p3"]);
  assert.deepEqual(own.get("own-p1"), { rosteredPct: 100, addsWeek: 1, dropsWeek: 0 });
  assert.deepEqual(own.get("own-p2"), { rosteredPct: 0, addsWeek: 0, dropsWeek: 1 });
  assert.deepEqual(own.get("own-p3"), { rosteredPct: 0, addsWeek: 0, dropsWeek: 0 });
});

test("PD10: an admin test draft's league never counts in rostered percentages", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const [real] = await db.insert(hostedLeagues).values({ name: "Own Real", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "own-real", state: "in_season", settings: {} }).returning();
  const tests: string[] = [];
  for (let i = 0; i < 3; i++) {
    const [t] = await db.insert(hostedLeagues).values({ name: `Own Test ${i}`, commissionerUserId: "admin", teamCount: 2, seasonYear: 2027, inviteCode: `own-test-${i}`, state: "in_season", settings: { testDraft: { by: "admin", at: "2027-01-01T00:00:00Z" } } }).returning();
    tests.push(t.id);
  }
  const [fr] = await db.insert(hostedFranchises).values({ leagueId: real.id, name: "R", userId: "u1", claimToken: "own-real-ct", draftPosition: 1 }).returning();
  await db.insert(hostedRosters).values({ leagueId: real.id, franchiseId: fr.id, playerId: "own-t1", slot: "bench", acquiredVia: "draft" });
  for (const [i, id] of tests.entries()) {
    const [tf] = await db.insert(hostedFranchises).values({ leagueId: id, name: `Bot ${i}`, userId: null, claimToken: `own-test-ct-${i}`, draftPosition: 1 }).returning();
    await db.insert(hostedRosters).values({ leagueId: id, franchiseId: tf.id, playerId: "own-t2", slot: "bench", acquiredVia: "draft" });
  }
  const own = await ownershipFor(db, ["own-t1", "own-t2"]);
  assert.equal(own.get("own-t1")?.rosteredPct, 100, "one real league in season, and it rosters him");
  assert.equal(own.get("own-t2")?.rosteredPct, 0, "the test leagues' bot rosters do not count");
});
