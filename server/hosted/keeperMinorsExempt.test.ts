/**
 * Minors Keepers Skip Raises and Season Limits (keepers.minorsExempt, Dec 5 2026, a league coming from Fantrax) over the
 * pglite test database, in the shape of that league: a team salary cap, keepers.costType "salary", a $3 flat raise and
 * 3 seasons in a row. With the switch on, a keeper in a Minors spot keeps his price, the seasons limit does not stop
 * him, and the cut does not add to his seasons kept; a regular keeper still takes +$3 and is stopped. With it off,
 * every keeper is priced and limited as before.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { keeperCostsFor, keeperPricesFor, ledgerSnapshot } from "./keeperLedger";
import { applyKeeperCuts, keeperSetProblemFor } from "./keeperCuts";
import { resetSchemaProbe } from "./schemaProbe";
import { and, eq } from "drizzle-orm";

const SEASON = 2027;
const CUT = Date.UTC(2027, 1, 10, 12, 0, 0);
const AT = "2026-04-01T00:00:00.000Z";
let uniq = 9700;
const CAP = { enabled: true, amount: 400, overCap: "blocked", dropPct: 0, minorsPct: 100, floor: 0, tradeSpace: true, carryover: { enabled: false, max: null }, ilReliefPct: 0 };
const entry = (kept: number) => ({ via: kept > 0 ? "keeper" : "draft", round: null, season: 2026, kept, keptTotal: kept, lockedRound: null, at: AT, source: kept > 0 ? "lock" : "draft" });

// reg and pro were kept 3 seasons in a row already; reg2 and pro2 never. pro and pro2 sit in a Minors spot.
const PLAYERS = [
  { id: "reg", slot: "bench", salary: 10, kept: 3 },
  { id: "pro", slot: "MiLB", salary: 5, kept: 3 },
  { id: "reg2", slot: "bench", salary: 10, kept: 0 },
  { id: "pro2", slot: "MiLB", salary: 4, kept: 0 },
];

async function seed(minorsExempt: boolean | undefined) {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const keepers = { count: 10, costType: "salary", raiseFlat: 3, years: { maxConsecutive: 3 }, salaryCap: CAP, ...(minorsExempt === undefined ? {} : { minorsExempt }) };
  const keeperLedger = Object.fromEntries(PLAYERS.map((p) => [p.id, entry(p.kept)]));
  const [league] = await d.insert(hostedLeagues).values({ name: "Minors Keepers", leagueType: "keeper", commissionerUserId: "c", teamCount: 2, seasonYear: SEASON, inviteCode: `kme-${uniq++}`, state: "predraft", settings: { keepers, keeperLedger, calendar: { keeperDeadline: "2027-03-01" } } }).returning();
  const [team] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Team 1", userId: "u1", claimToken: `kme-ct-${uniq}`, draftPosition: 1 }).returning();
  await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Team 2", userId: "u2", claimToken: `kme-ct2-${uniq}`, draftPosition: 2 });
  await d.insert(hostedRosters).values(PLAYERS.map((p) => ({ leagueId: league.id, franchiseId: team.id, playerId: p.id, slot: p.slot, acquiredVia: "draft", acquiredAt: new Date("2026-03-20") })));
  await d.insert(hostedContracts).values(PLAYERS.map((p) => ({ leagueId: league.id, franchiseId: team.id, playerId: p.id, salary: String(p.salary), years: 1, startSeason: SEASON })));
  const rows = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  return { d, league, team: String(team.id), rows };
}

const fresh = async (d: any, id: string) => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];

test("on: a Minors-spot keeper keeps his price and the 3-season limit does not stop him; a regular keeper takes +$3 and is stopped", async () => {
  const { d, league, team, rows } = await seed(true);
  const costs = await keeperCostsFor(d, league, rows);
  assert.equal(costs.get("reg")!.cost.kind, "not_keepable", "a regular keeper 3 seasons in a row is stopped");
  assert.equal(costs.get("pro")!.cost.kind, "none", "a Minors keeper is not stopped by the limit");
  const prices = await keeperPricesFor(d, league, rows);
  assert.deepEqual(["reg", "pro", "reg2", "pro2"].map((id) => prices.get(id)!.price), [13, 5, 13, 4], "+$3 on the active roster, unchanged in the Minors");
  assert.equal(prices.get("pro2")!.parts?.minors, true);
  assert.equal(await keeperSetProblemFor(d, league, team, ["pro", "pro2", "reg2"]), null, "the declare check lets him through");
  assert.match((await keeperSetProblemFor(d, league, team, ["reg"]))!, /3 seasons in a row/);

  // The cut: reg2 and pro2 kept. pro2's salary stays $4 and his keep adds no season, so his clock has not started.
  await d.update(hostedRosters).set({ keeper: true }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, team)));
  await d.update(hostedRosters).set({ keeper: false }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "reg")));
  const cut = await applyKeeperCuts(d, await fresh(d, league.id), "c", CUT);
  assert.deepEqual([cut.kept, cut.released], [3, 1]);
  const salaries = new Map((await d.select().from(hostedContracts).where(eq(hostedContracts.leagueId, league.id))).map((c: any) => [String(c.playerId), Number(c.salary)]));
  assert.deepEqual(["pro", "reg2", "pro2"].map((id) => salaries.get(id)), [5, 13, 4]);
  const ledger = await ledgerSnapshot(d, await fresh(d, league.id));
  assert.deepEqual(["pro", "reg2", "pro2"].map((id) => [ledger[id].kept, ledger[id].keptTotal]), [[3, 3], [1, 1], [0, 0]]);
});

for (const [name, setting] of [["off", false], ["never set", undefined]] as const) {
  test(`${name}: every keeper takes +$3 and the 3-season limit stops the Minors keeper too, as before`, async () => {
    const { d, league, team, rows } = await seed(setting);
    const costs = await keeperCostsFor(d, league, rows);
    assert.deepEqual(["reg", "pro"].map((id) => costs.get(id)!.cost.kind), ["not_keepable", "not_keepable"]);
    const prices = await keeperPricesFor(d, league, rows);
    assert.deepEqual(["reg", "pro", "reg2", "pro2"].map((id) => prices.get(id)!.price), [13, 8, 13, 7]);
    assert.equal(prices.get("pro2")!.parts?.minors, undefined);
    assert.match((await keeperSetProblemFor(d, league, team, ["pro"]))!, /3 seasons in a row/);

    await d.update(hostedRosters).set({ keeper: true }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, team)));
    await d.update(hostedRosters).set({ keeper: false }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, team), eq(hostedRosters.playerId, "reg")));
    await d.update(hostedRosters).set({ keeper: false }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, team), eq(hostedRosters.playerId, "pro")));
    await applyKeeperCuts(d, await fresh(d, league.id), "c", CUT);
    const salaries = new Map((await d.select().from(hostedContracts).where(eq(hostedContracts.leagueId, league.id))).map((c: any) => [String(c.playerId), Number(c.salary)]));
    assert.deepEqual(["reg2", "pro2"].map((id) => salaries.get(id)), [13, 7]);
    const ledger = await ledgerSnapshot(d, await fresh(d, league.id));
    assert.deepEqual(["reg2", "pro2"].map((id) => [ledger[id].kept, ledger[id].keptTotal]), [[1, 1], [1, 1]]);
  });
}
