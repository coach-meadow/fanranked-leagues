/**
 * Minors Players Keep Free on the database. The save (PUT /keepers through rollover.declareKeepers, and the engine's own check in setKeepers) lets a
 * team keep 10 players plus any number sitting in Minors spots, still refuses an 11th player off the Minors, and counts a
 * prospect on the bench. The keeper sheet's read says who keeps free, and the keeper reads carry the orange P and the
 * purple M beside each name.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { resetSchemaProbe } from "./schemaProbe";
import { setKeepers } from "./rosterEngine";
import { declareKeepers, keepersState } from "./rollover";
import { dynastyBoard } from "./dynastyBoard";
import type { DraftEngineError } from "./core/errors";

const NOW = Date.UTC(2027, 0, 15, 17);
const MLB = Array.from({ length: 11 }, (_, i) => `mlb${i}`);
const PROSPECTS = ["pro0", "pro1", "pro2"];

async function league() {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const [lg] = await db.insert(hostedLeagues).values({
    name: "Keep Free League", leagueType: "keeper", commissionerUserId: "commish", teamCount: 2, seasonYear: 2027, inviteCode: "keep-free-1", state: "offseason",
    settings: { keepers: { count: 10, minorsFree: true, minorsExempt: true, prospectSpots: 0 }, calendar: { keeperDeadline: "2027-03-01" } },
  }).returning();
  const [fa] = await db.insert(hostedFranchises).values({ leagueId: lg.id, name: "Alpha", userId: "u1", claimToken: "keep-free-ct-1", draftPosition: 1 }).returning();
  await db.insert(hostedFranchises).values({ leagueId: lg.id, name: "Bravo", userId: "u2", claimToken: "keep-free-ct-2", draftPosition: 2 });
  // The test database's players table is the slim one (testDb), so the rows go in by SQL, not the full model.
  const row = (id: string, prospect: boolean) => `('${id}', 'Player ${id}', '{OF}', ${prospect})`;
  await client.exec(`INSERT INTO players (id, name, positions, is_prospect) VALUES ${[...MLB.map((id) => row(id, false)), ...[...PROSPECTS, "bp0"].map((id) => row(id, true))].join(", ")}`);
  await db.insert(hostedRosters).values([
    ...MLB.map((playerId) => ({ leagueId: lg.id, franchiseId: fa.id, playerId, slot: "bench", acquiredVia: "draft" })),
    ...PROSPECTS.map((playerId) => ({ leagueId: lg.id, franchiseId: fa.id, playerId, slot: "minors", acquiredVia: "draft" })),
    { leagueId: lg.id, franchiseId: fa.id, playerId: "bp0", slot: "bench", acquiredVia: "draft" },
  ]);
  return { db, lg, fa };
}

const tooMany = (e: DraftEngineError) => e.code === "too_many_keepers";

test("Keep Free on: 10 MLB keepers plus every prospect in a Minors spot save; an 11th MLB keeper does not", async () => {
  const { db, lg, fa } = await league();
  const ten = MLB.slice(0, 10);
  await declareKeepers(db, lg, fa.id, [...ten, ...PROSPECTS], NOW, { commissioner: true });
  const kept = (await db.select().from(hostedRosters)).filter((r) => r.keeper).map((r) => r.playerId).sort();
  assert.deepEqual(kept, [...ten, ...PROSPECTS].sort(), "13 kept against a limit of 10");
  await assert.rejects(declareKeepers(db, lg, fa.id, [...MLB, ...PROSPECTS], NOW, { commissioner: true }), tooMany, "11 off the Minors");
  // The engine's own check, under the save, counts the same way.
  await setKeepers(db, lg.id, fa.id, [...ten, ...PROSPECTS], null, NOW);
  await assert.rejects(setKeepers(db, lg.id, fa.id, MLB, null, NOW), tooMany);
});

test("Keep Free on: a prospect on the bench uses a keeper spot", async () => {
  const { db, lg, fa } = await league();
  await assert.rejects(declareKeepers(db, lg, fa.id, [...MLB.slice(0, 10), "bp0"], NOW, { commissioner: true }), tooMany);
  await declareKeepers(db, lg, fa.id, [...MLB.slice(0, 9), "bp0", ...PROSPECTS], NOW, { commissioner: true });
});

test("the keeper sheet's read says who keeps free, and every keeper read carries the orange P", async () => {
  const { db, lg, fa } = await league();
  const st: any = await keepersState(db, lg, fa.id, NOW, { values: false });
  const row = (id: string) => st.players.find((p: any) => p.playerId === id);
  const flags = (id: string) => [!!row(id).minors, !!row(id).free, !!row(id).prospectMark, !!row(id).minorsMark];
  assert.deepEqual(flags("pro0"), [true, true, true, false]);
  assert.deepEqual(flags("bp0"), [false, false, true, false], "a benched prospect is marked but not free");
  assert.deepEqual(flags("mlb0"), [false, false, false, false]);
  const board: any = await dynastyBoard(db as any, lg, fa.id, NOW);
  const alpha = board.teams.find((t: any) => t.id === fa.id);
  assert.equal(alpha.players.find((p: any) => p.playerId === "pro1").prospectMark, true);
  assert.equal(alpha.players.find((p: any) => p.playerId === "mlb1").prospectMark, false);
});
