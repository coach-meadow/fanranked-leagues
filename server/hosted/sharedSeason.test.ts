/**
 * The screens that read a points or roto league's season share one computation (seasonReadCache.ts), while a read that
 * settles something (a final read, a draft's order) still computes its own.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedScoringEvents } from "../../shared/models/hostedScoring";
import { rankedFranchiseIds, standingsBasis } from "./draftOrder";
import { duesPayouts } from "./recap";
import { trophyCase } from "./fun/trophies";
import { bumpLeague, resetLeagueReadCache } from "./leagueReadCache";
import { resetSchemaProbe } from "./schemaProbe";

beforeEach(() => { resetSchemaProbe(); resetLeagueReadCache(); });

async function pointsLeague(d: any, code: string) {
  const [league] = await d.insert(hostedLeagues).values({ name: "Shared Season", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: code, state: "in_season", settings: { scoring: { format: "points", weights: { HR: 4 } } } }).returning();
  const [a] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `${code}-a`, draftPosition: 1 }).returning();
  const [b] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Beta", userId: "u2", claimToken: `${code}-b`, draftPosition: 2 }).returning();
  await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: a.id, playerId: `${code}-pa`, slot: "OF" }, { leagueId: league.id, franchiseId: b.id, playerId: `${code}-pb`, slot: "OF" }]);
  const homer = (playerId: string, n: number) => d.insert(hostedScoringEvents).values({ sourceEventKey: `${playerId}-${n}`, gameDate: "2027-05-03", gamePk: 1, playerId, stat: "HR", value: String(n) });
  return { league, a, b, homer: (side: "a" | "b", n: number) => homer(`${code}-p${side}`, n) };
}

test("a screen's order comes from the shared season until the league is written to; a settling read never does", async () => {
  const d: any = (await createTestDb()).db;
  const { league, a, b, homer } = await pointsLeague(d, "shr1");
  await homer("a", 1);
  const screen = async () => (await rankedFranchiseIds(d, league.id, { shared: true })).ranked;
  const settled = async () => (await rankedFranchiseIds(d, league.id)).ranked;
  assert.deepEqual(await screen(), [a.id, b.id]);
  await homer("b", 3);
  assert.deepEqual(await settled(), [b.id, a.id], "a draft's order counts the row just written");
  assert.deepEqual(await screen(), [a.id, b.id], "the screen answers from the shared copy");
  const final = await standingsBasis(d, league, { final: true, shared: true });
  assert.equal(final.format === "season" && (final.standings as any).standings[0].franchiseId, b.id, "a final read is never the shared copy");
  bumpLeague(league.id);
  assert.deepEqual(await screen(), [b.id, a.id], "a league write drops the copy");
});

test("the payouts and the trophy case agree with the shared season and leave it unchanged", async () => {
  const d: any = (await createTestDb()).db;
  const { league, b, homer } = await pointsLeague(d, "shr2");
  await homer("b", 2);
  const basis = await standingsBasis(d, league, { shared: true });
  const before = JSON.stringify(basis);
  assert.equal((await duesPayouts(d, league)).source, "standings");
  assert.ok((await trophyCase(d, league, b.id)).current.some((t) => t.key === "mostPoints"));
  assert.equal(JSON.stringify(basis), before);
});
