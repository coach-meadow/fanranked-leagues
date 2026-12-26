import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { hostedTrades } from "../../../shared/models/hostedTransactions";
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

test("copies of each player: dropping your copy closes only offers for your copy, never another team's", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  // Production's index since migration 0090: a team holds a player once, and copies may sit on several teams.
  await client.exec(`DROP INDEX IF EXISTS hosted_rosters_player_idx`);
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('cp-star','Shared Star','NYY','{OF}'), ('cp-b','Bench B','BOS','{OF}'), ('cp-c','Bench C','SEA','{OF}')`);
  const settings = { game: { kind: "playoff_draft", format: "points", rounds: 3, rosterSlots: { OF: 2, BN: 1 } }, pool: { copies: 2 }, waivers: { mode: "faab", postDropDays: 2, freeAgents: "instant" } };
  const [league] = await d.insert(hostedLeagues).values({ name: "Copies", kind: "playoff_draft", mode: "postseason", commissionerUserId: "ua", teamCount: 3, seasonYear: 2026, inviteCode: "copies-1", state: "in_season", settings }).returning();
  const [A, B, C] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "A", userId: "ua", claimToken: "cp-a", draftPosition: 1 },
    { leagueId: league.id, name: "B", userId: "ub", claimToken: "cp-b", draftPosition: 2 },
    { leagueId: league.id, name: "C", userId: "uc", claimToken: "cp-c", draftPosition: 3 },
  ]).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: "cp-star", slot: "auto", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: B.id, playerId: "cp-star", slot: "auto", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: C.id, playerId: "cp-c", slot: "auto", acquiredVia: "draft" },
  ]);
  // B offers its own copy of the star to C; A's offer sends A's copy to C.
  const [theirs, mine] = await d.insert(hostedTrades).values([
    { leagueId: league.id, proposerFranchiseId: B.id, status: "offered", payload: { assets: [{ kind: "player", playerId: "cp-star", from: B.id, to: C.id }, { kind: "player", playerId: "cp-c", from: C.id, to: B.id }], thread: [] }, acceptances: [B.id] },
    { leagueId: league.id, proposerFranchiseId: A.id, status: "offered", payload: { assets: [{ kind: "player", playerId: "cp-star", from: A.id, to: C.id }, { kind: "player", playerId: "cp-c", from: C.id, to: A.id }], thread: [] }, acceptances: [A.id] },
  ]).returning();
  await managerRosterMove(d, league, { id: A.id, name: "A" }, "ua", { add: null, drop: "cp-star", bid: null }, { nowMs: Date.parse("2026-09-18T15:00:00-04:00") } as any);
  const status = async (id: string) => (await d.select().from(hostedTrades).where(eq(hostedTrades.id, id)))[0].status;
  assert.equal(await status(theirs.id), "offered", "B's offer of its own copy stays open");
  assert.notEqual(await status(mine.id), "offered", "A's offer of the copy it dropped closes");
  await client.close?.();
});
