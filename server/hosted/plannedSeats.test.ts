import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { resetSchemaProbe } from "./schemaProbe";
import { plannedSeat, savePlannedSeat, clearPlannedSeats, applyPlannedSeat, currentRows, dropFromPlans } from "./dayLineups";
import { and, eq } from "drizzle-orm";

const SLOTS = { C: 1, OF: 1, BN: 2, IR: 1 };

async function seed(db: any) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Plan League", commissionerUserId: "c", teamCount: 2, kind: "dynasty", seasonYear: 2027, inviteCode: "plan-1", state: "in_season", settings: { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: SLOTS } } }).returning();
  const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Planners", userId: "u1", claimToken: "plan-ct-1", draftPosition: 1 }).returning();
  for (const [playerId, slot] of [["p1", "C"], ["p2", "OF"], ["p3", "bench"], ["p4", "bench"]]) await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: f.id, playerId, slot, acquiredVia: "draft" });
  return { league, franchise: f };
}

test("a seat planned for a day ahead is stored apart, read back, applied when the day comes, and cleared by copy forward (hardening plan 4.3)", async () => {
  const { db } = await createTestDb();
  const { league, franchise } = await seed(db);
  assert.equal(await plannedSeat(db, franchise.id, "2027-06-02"), null);
  await savePlannedSeat(db, league.id, franchise.id, "2027-06-02", { p1: "BN", p3: "C", p2: "OF", p4: "BN" });
  await savePlannedSeat(db, league.id, franchise.id, "2027-06-03", { p1: "C", p2: "BN", p4: "OF", p3: "BN" });
  assert.deepEqual(await plannedSeat(db, franchise.id, "2027-06-02"), { p1: "BN", p3: "C", p2: "OF", p4: "BN" });
  // The roster itself did not move.
  const before = Object.fromEntries((await currentRows(db, league.id, franchise.id)).map((r) => [r.playerId, r.slot]));
  assert.equal(before.p1, "C");
  // The day arrives: the plan becomes the seating and the plan row goes.
  assert.equal(await applyPlannedSeat(db, league, franchise.id, "2027-06-02"), true);
  const after = Object.fromEntries((await currentRows(db, league.id, franchise.id)).map((r) => [r.playerId, r.slot]));
  assert.equal(after.p3, "C");
  assert.ok(["BN", "bench"].includes(String(after.p1)), `p1 sits on the bench, stored as ${after.p1}`);
  assert.equal(await plannedSeat(db, franchise.id, "2027-06-02"), null);
  assert.equal(await applyPlannedSeat(db, league, franchise.id, "2027-06-02"), false);
  // Copy today forward clears what is still ahead.
  assert.equal(await clearPlannedSeats(db, franchise.id, "2027-06-03"), 1);
  assert.equal(await plannedSeat(db, franchise.id, "2027-06-03"), null);
});

test("LU6: a plan saved before an IL move never undoes it, and a plan that lands re-checks reserve spots and room", async () => {
  const { db, client } = await createTestDb();
  const { league, franchise } = await seed(db);
  await client.exec(`INSERT INTO players (id, name, team, positions, injury_status) VALUES ('p1','One','NYY','{C}',NULL), ('p2','Two','NYY','{OF}',NULL), ('p3','Three','NYY','{OF}',NULL), ('p4','Four','NYY','{OF}',NULL), ('p5','Five','NYY','{OF}',NULL), ('hurt','Hurt','NYY','{OF}',NULL)`);
  const slot = async (id: string) => (await currentRows(db, league.id, franchise.id)).find((r) => r.playerId === id)?.slot;
  const move = (id: string, to: string) => db.update(hostedRosters).set({ slot: to }).where(and(eq(hostedRosters.franchiseId, franchise.id), eq(hostedRosters.playerId, id)));
  // (b) Saved while Hurt sat on the IL; he is healthy and activated since. The plan never sends a healthy player back.
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: franchise.id, playerId: "hurt", slot: "bench", acquiredVia: "draft" });
  await savePlannedSeat(db, league.id, franchise.id, "2027-06-02", { p1: "C", p2: "OF", p3: "BN", p4: "BN", hurt: "IR" });
  await applyPlannedSeat(db, league, franchise.id, "2027-06-02");
  assert.equal(await slot("hurt"), "bench", "he does not fit the IL spot now");
  // (a) Saved while Three sat on the bench; he went on the IL since and the active roster is full. No activation without room.
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: franchise.id, playerId: "p5", slot: "bench", acquiredVia: "draft" });
  await savePlannedSeat(db, league.id, franchise.id, "2027-06-03", { p1: "C", p2: "OF", p3: "BN", p4: "BN", p5: "BN" });
  await move("p3", "il");
  await move("hurt", "il");
  await applyPlannedSeat(db, league, franchise.id, "2027-06-03");
  assert.equal(await slot("p3"), "il", "every active spot is taken, so he stays parked");
  // The park itself takes him out of every later plan, so the plan leaves him where the park put him.
  await savePlannedSeat(db, league.id, franchise.id, "2027-06-04", { p1: "C", p2: "OF", p3: "BN", p4: "BN" });
  assert.equal(await dropFromPlans(db, franchise.id, ["p3"], "2027-06-04"), 1);
  assert.deepEqual(await plannedSeat(db, franchise.id, "2027-06-04"), { p1: "C", p2: "OF", p4: "BN" });
});

test("RS-04: a planned IL swap lands whole: the player back from the IL and the one going on it trade places", async () => {
  const { db, client } = await createTestDb();
  const { league, franchise } = await seed(db);
  // Back is healthy and parked on the only IL spot; Four went on the IL. The active roster (C, OF, two bench) is full.
  await client.exec(`INSERT INTO players (id, name, team, positions, injury_status) VALUES ('p1','One','NYY','{C}',NULL), ('p2','Two','NYY','{OF}',NULL), ('p3','Three','NYY','{OF}',NULL), ('p4','Four','NYY','{OF}','10-Day IL'), ('back','Back','NYY','{OF}',NULL)`);
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: franchise.id, playerId: "back", slot: "il", acquiredVia: "draft" });
  // The swap the lineup move saves for tomorrow: Four into the IL spot, Back into his bench seat.
  await savePlannedSeat(db, league.id, franchise.id, "2027-06-02", { p1: "C", p2: "OF", p3: "BN", p4: "IR", back: "BN" });
  await applyPlannedSeat(db, league, franchise.id, "2027-06-02");
  const after = Object.fromEntries((await currentRows(db, league.id, franchise.id)).map((r) => [r.playerId, r.slot]));
  assert.equal(after.p4, "il", "Four takes the IL spot Back leaves");
  assert.ok(["BN", "bench"].includes(String(after.back)), `Back is active again, stored as ${after.back}`);
});
