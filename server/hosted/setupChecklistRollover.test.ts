import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { resetSchemaProbe } from "./schemaProbe";
import { setupChecklist } from "./leagueSetup";

// A league made on Fantasy Baseball Leagues that rolled over sits in predraft with its rosters. Last season's startup draft is not this
// season's draft: the checklist read it as "Draft complete." and offered no Open the Season, so a dynasty league that
// holds no rookie draft had no way into its new season.
const MAR_12 = Date.parse("2027-03-12T17:00:00Z");
const DEC_3 = Date.parse("2026-12-03T17:00:00Z");
let n = 0;
async function rolledOver(d: any, leagueType: string, extra: any = {}) {
  const [league] = await d.insert(hostedLeagues).values({ name: "Rolled", kind: "dynasty", leagueType, commissionerUserId: "owner", teamCount: 2, seasonYear: 2027, inviteCode: `ro-${n++}`, state: "predraft",
    settings: { scoring: { format: "roto_5x5" }, history: { closed: [], lastRollover: { season: 2026, at: "2026-11-10T12:00:00.000Z" } }, ...extra } }).returning();
  const franchises = await d.insert(hostedFranchises).values([0, 1].map((i) => ({ leagueId: league.id, name: `Team ${i + 1}`, userId: i ? "bob" : "owner", claimToken: `ro-${n++}`, draftPosition: i + 1 }))).returning();
  await Promise.all(franchises.map((f: any, i: number) => d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: f.id, playerId: `p-${league.id}-${i}`, slot: "bench" })));
  const [draft] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", status: "complete", rounds: 1, pickClockSeconds: 60, draftOrder: [], completedAt: new Date("2026-03-20T03:00:00Z") }).returning();
  return { league, franchises, drafts: [{ id: draft.id, status: "complete", type: "startup" }] };
}

test("checklist after a rollover: last season's draft is not this season's, and a dynasty league can open its season", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const dyn = await rolledOver(d, "dynasty");
  let c = await setupChecklist(d, dyn.league, dyn.franchises, dyn.drafts as any, DEC_3);
  const draftRow = c.items.find((i) => i.key === "draft")!;
  assert.equal(draftRow.done, false, "last season's startup draft does not count");
  assert.equal(draftRow.label, "Rookie Draft");
  assert.equal(draftRow.optional, true);
  assert.ok(c.items.some((i) => i.key === "start"), "the Open the Season row is there");
  c = await setupChecklist(d, dyn.league, dyn.franchises, dyn.drafts as any, MAR_12);
  assert.deepEqual(c.items.find((i) => i.key === "start")!.action, { kind: "open_season", unclaimed: 0, blocked: null });

  // A keeper league declares keepers, then drafts; last season's draft is not this season's.
  const kp = await rolledOver(d, "keeper", { keepers: { count: 3 } });
  c = await setupChecklist(d, kp.league, kp.franchises, kp.drafts as any, DEC_3);
  assert.deepEqual([c.items.find((i) => i.key === "draft")!.label, c.items.find((i) => i.key === "draft")!.done], ["Declare Keepers, Then Draft", false]);

  // A redraft league's rosters went back to the pool at the rollover: its Draft row is open again.
  const rd = await rolledOver(d, "redraft");
  await d.delete(hostedRosters);
  c = await setupChecklist(d, rd.league, rd.franchises, rd.drafts as any, DEC_3);
  assert.equal(c.items.find((i) => i.key === "draft")!.done, false);
  assert.equal(c.complete, false);
});
