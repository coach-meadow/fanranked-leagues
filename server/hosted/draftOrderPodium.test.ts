/**
 * LC-04: a commissioner's podium decision for last season orders the next draft. The decided top three
 * take places 1 to 3 in order, everyone else keeps their played order, by Reverse Standings and by the brackets alike.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedSeasonArchive } from "../../shared/models/hostedSeasonArchive";
import { basisDraftOrder, rankedFranchiseIds } from "./draftOrder";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 7100;

async function seed(db: any, orderBasis: "brackets" | "worst_first") {
  resetSchemaProbe();
  const tag = uniq++;
  const [league] = await db.insert(hostedLeagues).values({ name: "Podium League", commissionerUserId: "c", teamCount: 6, seasonYear: 2028, inviteCode: `pod-${tag}`, state: "predraft", settings: { draft: { orderBasis } } }).returning();
  const teams: any[] = [];
  for (let i = 0; i < 6; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `pu${tag}-${i}`, claimToken: `pod-ct-${tag}-${i}`, draftPosition: i + 1 }).returning();
    teams.push(f);
  }
  const [A, B, C, D, E, F] = teams.map((t) => t.id);
  // Played: A champion, B second, C third, D fourth (the four playoff teams); E and F missed, E the toilet bowl winner.
  await db.insert(hostedSeasonArchive).values({
    leagueId: league.id, season: 2027,
    standings: [A, B, C, D, E, F].map((id, i) => ({ rank: i + 1, franchiseId: id, name: `T${i + 1}` })),
    awards: { champion: A, runnerUp: B, playoffFinish: { [A]: 1, [B]: 2, [C]: 3, [D]: 4 }, toiletPlaces: { [E]: 1, [F]: 2 } },
  });
  // The commissioner decides the season: D champion, A second, E (who missed the playoffs) third.
  const team = (id: string, n: number) => ({ teamKey: id, franchiseId: id, name: `T${n}` });
  const settings = { draft: { orderBasis }, commishOverrides: { podiums: { 2027: { season: 2027, first: team(D, 4), second: team(A, 1), third: team(E, 5), reason: "Ruling", by: "c", at: "2027-11-01T00:00:00.000Z" } } } };
  const [lg] = await db.update(hostedLeagues).set({ settings }).where((await import("drizzle-orm")).eq(hostedLeagues.id, league.id)).returning();
  return { league: lg, ids: { A, B, C, D, E, F } };
}

test("Reverse Standings: last season's decided podium picks last, the rest in played order", async () => {
  const { db } = await createTestDb();
  const { league, ids: { A, B, C, D, E, F } } = await seed(db as any, "worst_first");
  const r = await rankedFranchiseIds(db as any, league.id, { league });
  assert.equal(r.source, "last_season");
  assert.deepEqual(r.ranked, [D, A, E, B, C, F]);
  const o = await basisDraftOrder(db as any, league, [A, B, C, D, E, F]);
  assert.deepEqual(o.order, [F, C, B, E, A, D]);
});

test("Bracket order: the decided champion picks last, a podium team that missed the playoffs leaves the toilet bowl", async () => {
  const { db } = await createTestDb();
  const { league, ids: { A, B, C, D, E, F } } = await seed(db as any, "brackets");
  const o = await basisDraftOrder(db as any, league, [A, B, C, D, E, F]);
  assert.equal(o.method, "brackets");
  // Missed the playoffs: F. Then the playoff teams worst first: C, B (played order), E, A, D (the podium, reversed).
  assert.deepEqual(o.order, [F, C, B, E, A, D]);
});
