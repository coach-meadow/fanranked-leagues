import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections } from "../../../shared/models/hostedLeagues";
import { resetSchemaProbe } from "../schemaProbe";
import { draftGrades, isKeeperSlot } from "./draftGrades";

let uniq = 0;

async function seed(db: any, teams = 2) {
  uniq++;
  const [league] = await db.insert(hostedLeagues).values({ name: "Grades League", commissionerUserId: "c", teamCount: teams, seasonYear: 2027, inviteCode: `dg-${uniq}`, state: "in_season", kind: "dynasty", leagueType: "keeper", settings: {} } as any).returning();
  const names = ["Aces", "Bats", "Cards"];
  const fr: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: names[i], userId: `u${i}`, claimToken: `dg-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    fr.push(f);
  }
  return { league, fr };
}

const ranks = { staff: new Map([["r-1", 1], ["r-2", 2], ["r-3", 3], ["r-4", 4], ["star", 1]]), dynasty: new Map<string, number>() };

test("PD9: keepers and forfeited slots are left out of the grades and out of the field", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, fr: [a, b] } = await seed(db);
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", status: "complete", rounds: 3, pickClockSeconds: 3600, draftOrder: [a.id, b.id] } as any).returning();
  // Aces kept the board's best player in round 3 (pick 5); Bats' round 3 pick was a "round 1 plus next" forfeit.
  await db.insert(hostedDraftSelections).values([
    { draftId: draft.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: a.id, playerId: "r-4" },
    { draftId: draft.id, pickNo: 2, round: 1, slotInRound: 2, franchiseId: b.id, playerId: "r-1" },
    { draftId: draft.id, pickNo: 3, round: 2, slotInRound: 1, franchiseId: b.id, playerId: "r-3" },
    { draftId: draft.id, pickNo: 4, round: 2, slotInRound: 2, franchiseId: a.id, playerId: "r-2" },
    { draftId: draft.id, pickNo: 5, round: 3, slotInRound: 1, franchiseId: a.id, playerId: "star", madeBy: "keeper" },
    { draftId: draft.id, pickNo: 6, round: 3, slotInRound: 2, franchiseId: b.id, playerId: `forfeit:${b.id}:3`, madeBy: "keeper" },
  ] as any);
  const g = await draftGrades(db as any, league, draft, { ranks });
  assert.deepEqual(g.picks.map((p) => p.pickNo), [1, 2, 3, 4], "the keeper and the forfeit get no grade");
  // The field is the four real picks, so the grades match the same four picks in a draft with no keepers.
  assert.equal(g.picks.find((p) => p.pickNo === 1)?.surplus, -3);
  assert.equal(g.picks.find((p) => p.pickNo === 4)?.surplus, 2);
  const aces = g.teams.find((t) => t.name === "Aces")!;
  assert.equal(aces.picks, 2, "the keeper is not one of Aces' picks");
  assert.notEqual(aces.best?.playerId, "star", "a keeper is never Best Value");
  assert.equal(g.teams[0].name, "Bats", "the kept star does not lift Aces");
  assert.equal(isKeeperSlot({ madeBy: "user", playerId: "forfeit:x:p4" }), true);
  assert.equal(isKeeperSlot({ madeBy: "user", playerId: "r-1" }), false);
});

test("PD9: a pick after keeper slots is measured at its place among the picks", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, fr: [a, b] } = await seed(db);
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", status: "complete", rounds: 3, pickClockSeconds: 3600, draftOrder: [a.id, b.id] } as any).returning();
  // No-cost keepers fill each team's last round; here the first round is all keepers and the picks follow.
  await db.insert(hostedDraftSelections).values([
    { draftId: draft.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: a.id, playerId: "k-1", madeBy: "keeper" },
    { draftId: draft.id, pickNo: 2, round: 1, slotInRound: 2, franchiseId: b.id, playerId: "k-2", madeBy: "keeper" },
    { draftId: draft.id, pickNo: 3, round: 2, slotInRound: 1, franchiseId: b.id, playerId: "r-1" },
    { draftId: draft.id, pickNo: 4, round: 2, slotInRound: 2, franchiseId: a.id, playerId: "r-2" },
  ] as any);
  const g = await draftGrades(db as any, league, draft, { ranks });
  assert.deepEqual(g.picks.map((p) => [p.pickNo, p.surplus, p.grade]), [[3, 0, "C"], [4, 0, "C"]], "each player went where the board had him");
});

test("PD9: a team whose every slot was a keeper has no grade and nothing reads NaN", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, fr: [a, b] } = await seed(db);
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", status: "complete", rounds: 1, pickClockSeconds: 3600, draftOrder: [a.id, b.id] } as any).returning();
  await db.insert(hostedDraftSelections).values([
    { draftId: draft.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: a.id, playerId: "k-1", madeBy: "keeper" },
    { draftId: draft.id, pickNo: 2, round: 1, slotInRound: 2, franchiseId: b.id, playerId: "r-1" },
  ] as any);
  const g = await draftGrades(db as any, league, draft, { ranks });
  assert.deepEqual(g.teams.map((t) => t.name), ["Bats"], "Aces made no pick, so it has no grade");
  for (const t of g.teams) assert.ok(Number.isFinite(t.score));
  for (const p of g.picks) assert.ok(Number.isFinite(p.surplus));
  // Every slot a keeper: no picks, no teams.
  const [draft2] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", status: "complete", rounds: 1, pickClockSeconds: 3600, draftOrder: [a.id, b.id] } as any).returning();
  await db.insert(hostedDraftSelections).values([
    { draftId: draft2.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: a.id, playerId: "k-1", madeBy: "keeper" },
    { draftId: draft2.id, pickNo: 2, round: 1, slotInRound: 2, franchiseId: b.id, playerId: "k-2", madeBy: "keeper" },
  ] as any);
  const g2 = await draftGrades(db as any, league, draft2, { ranks });
  assert.deepEqual([g2.picks.length, g2.teams.length], [0, 0]);
});
