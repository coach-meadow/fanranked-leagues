import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { resetSchemaProbe } from "../schemaProbe";
import { moveProblem, rosterLimit, movesOpen, managerRosterMove, rosterChanged, ROSTER_CHANGED } from "./freeAgency";

test("rosterLimit: draftable spots when a shape is set, else rounds", () => {
  assert.equal(rosterLimit({ rosterSlots: { C: 1, OF: 3, SP: 4, BN: 2, IR: 1 }, rounds: 12 }), 10);
  assert.equal(rosterLimit({ rounds: 15 }), 15);
  assert.equal(rosterLimit({}), 10);
});

test("moveProblem: full roster blocks a bare add, add+drop passes, drop always passes", () => {
  assert.match(moveProblem(19, 19, true, false).problem ?? "", /full \(19 of 19\)/);
  assert.equal(moveProblem(19, 19, true, true).problem, null);
  assert.equal(moveProblem(19, 19, false, true).problem, null);
  assert.equal(moveProblem(15, 19, true, false).after, 16);
});

test("movesOpen defaults on and honors none", () => {
  assert.equal(movesOpen({}), true);
  assert.equal(movesOpen({ moves: "open" }), true);
  assert.equal(movesOpen({ moves: "none" }), false);
});

test("rosterChanged: any row added, removed or swapped since the checks ran", () => {
  assert.equal(rosterChanged(["1", "2"], ["2", "1"]), false);
  assert.equal(rosterChanged(["1", "2"], ["1", "2", "3"]), true);
  assert.equal(rosterChanged(["1", "2"], ["1"]), true);
  assert.equal(rosterChanged(["1", "2"], ["1", "3"]), true);
});

test("two adds sent at the same moment: the team's lock lets one through and refuses the other, so the roster limit holds", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('race-fa1','Free One','NYY','{OF}'), ('race-fa2','Free Two','NYY','{OF}'), ('race-own1','Owned One','BOS','{OF}'), ('race-own2','Owned Two','SEA','{OF}')`);
  const settings = { game: { kind: "playoff_draft", format: "points", rounds: 3, rosterSlots: { OF: 2, BN: 1 } }, waivers: { mode: "faab", postDropDays: 2, freeAgents: "instant" } };
  const [league] = await d.insert(hostedLeagues).values({ name: "Race", kind: "playoff_draft", mode: "postseason", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: "race-1", state: "in_season", settings }).returning();
  const [A] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "A", userId: "c", claimToken: "race-a", draftPosition: 1 }]).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: "race-own1", slot: "auto", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "race-own2", slot: "auto", acquiredVia: "draft" },
  ]);
  const t0 = Date.parse("2026-09-18T15:00:00-04:00");
  // One open spot (2 of 3): each add alone would pass the roster check.
  const results = await Promise.allSettled(["race-fa1", "race-fa2"].map((fa) => managerRosterMove(d, league, { id: A.id, name: "A" }, "c", { add: fa, drop: null, bid: null }, { nowMs: t0 } as any)));
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
  assert.equal(refused.reason.code, "conflict");
  assert.equal(refused.reason.message, ROSTER_CHANGED);
  const rows = await d.select().from(hostedRosters).where(eq(hostedRosters.franchiseId, A.id));
  assert.equal(rows.length, 3, "never over the limit");
  await client.close?.();
});
