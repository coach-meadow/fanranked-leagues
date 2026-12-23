/**
 * A dynasty league that keeps every player at a salary: no cut in the startup season; at rollover every
 * player is marked kept and the release deadline opens; a manager unchecks the players to release; the deadline cut
 * releases them (no dead money: their contract goes with them) and raises every kept salary once.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { applyKeeperCuts, keeperCutState } from "./keeperCuts";
import { declareKeepers, keepersState, rolloverSeason } from "./rollover";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 1, 10, 12, 0, 0); // Feb 10 2027
let uniq = 9400;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };
const SALARY = { count: 0, costType: "salary", raisePct: 10, salaryCap: { enabled: true, amount: 260, overCap: "shown" } };

async function seed(db: any, keepers: any, leagueType = "dynasty") {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Release League", leagueType, commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `rel-${uniq++}`, state: "offseason", settings: { keepers, calendar: { keeperDeadline: "2027-03-01" } } }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `u${i + 1}`, claimToken: `rel-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  const [A] = ids;
  for (const pid of ["p1", "p2", "p3"]) {
    await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: A, playerId: pid, slot: "bench", acquiredVia: "draft" });
    await db.insert(hostedContracts).values({ leagueId: league.id, franchiseId: A, playerId: pid, salary: "100", years: 1, startSeason: 2027 });
  }
  return { league, ids };
}
const fresh = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const rows = async (db: any, id: string) => db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, id));
const salaries = async (db: any, id: string) => Object.fromEntries((await db.select().from(hostedContracts).where(eq(hostedContracts.leagueId, id))).map((c: any) => [c.playerId, [Number(c.salary), Number(c.startSeason)]]));

test("dynasty salaries: no cut in the startup season, so the draft prices are never raised in it", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league } = await seed(d, SALARY);
  const st = keeperCutState(await fresh(d, league.id), await rows(d, league.id));
  assert.deepEqual([st.kind, st.applies], ["releases", false]);
  assert.equal(await code(applyKeeperCuts(d, await fresh(d, league.id), "c", NOW)), "no_keepers");
});

test("dynasty salaries: rollover keeps everyone and opens releases; the deadline cut releases the unchecked and raises the rest", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, SALARY);
  const [A] = ids;
  await rolloverSeason(d, league.id, "c", {}, NOW);
  let lg = await fresh(d, league.id);
  assert.equal(lg.seasonYear, 2028);
  assert.equal(lg.settings.keepers.releaseSeason, 2028);
  assert.ok((await rows(d, league.id)).every((r: any) => r.keeper === true), "every player starts kept");
  const open = await keepersState(d, lg, A, NOW);
  assert.deepEqual([open.mode, open.open, open.count], ["release", true, 0]);
  // The manager releases p3 by sending the players he keeps.
  await declareKeepers(d, lg, A, ["p1", "p2"], NOW);
  const cut = await applyKeeperCuts(d, lg, "c", NOW, { reason: "test" });
  assert.deepEqual([cut.released, cut.kept, cut.keptRaised], [1, 2, 2]);
  assert.deepEqual((await rows(d, league.id)).map((r: any) => r.playerId).sort(), ["p1", "p2"]);
  assert.deepEqual(await salaries(d, league.id), { p1: [110, 2028], p2: [110, 2028] }, "+10% once, for the new season; the released player's salary is gone");
  lg = await fresh(d, league.id);
  assert.equal(lg.settings.keepers.cutSeason, 2028);
  // Once a season: closed after the cut, and a second cut changes nothing.
  assert.equal((await keepersState(d, lg, A, NOW)).open, false);
  assert.equal((await applyKeeperCuts(d, lg, "c", NOW)).already, true);
  assert.deepEqual(await salaries(d, league.id), { p1: [110, 2028], p2: [110, 2028] });
});

test("dynasty salaries: a player added after the rollover (a rookie pick, a pickup) is kept at his signing salary, never released or raised", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, SALARY);
  const [A] = ids;
  await rolloverSeason(d, league.id, "c", {}, NOW);
  let lg = await fresh(d, league.id);
  assert.ok(lg.settings.keepers.releaseOpenedAt, "the window opens at the rollover");
  // A rookie drafted after the rollover: his row starts unflagged.
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: A, playerId: "rookie", slot: "bench", acquiredVia: "draft", acquiredAt: new Date(NOW + 86_400_000) });
  await d.insert(hostedContracts).values({ leagueId: league.id, franchiseId: A, playerId: "rookie", salary: "5", years: 1, startSeason: 2028 });
  const st = await keepersState(d, lg, A, NOW);
  assert.deepEqual(st.players.find((p: any) => p.playerId === "rookie"), { playerId: "rookie", keeper: true, name: "rookie", cost: "$5", signed: true });
  // The manager keeps p1 and p2 only; the rookie is not in the list.
  await declareKeepers(d, lg, A, ["p1", "p2"], NOW);
  lg = await fresh(d, league.id);
  const cut = await applyKeeperCuts(d, lg, "c", NOW + 2 * 86_400_000);
  assert.deepEqual([cut.released, cut.keptRaised], [1, 2]);
  assert.deepEqual((await rows(d, league.id)).map((r: any) => r.playerId).sort(), ["p1", "p2", "rookie"]);
  assert.deepEqual(await salaries(d, league.id), { p1: [110, 2028], p2: [110, 2028], rookie: [5, 2028] }, "the rookie keeps the salary he signed for");
});

test("a dynasty league with a keeper count still declares keepers (the SCV College rule)", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league } = await seed(d, { count: 25, prospectSpots: 5 });
  const st = keeperCutState(await fresh(d, league.id), await rows(d, league.id));
  assert.deepEqual([st.kind, st.applies], ["keepers", true]);
  await rolloverSeason(d, league.id, "c", {}, NOW);
  assert.ok((await rows(d, league.id)).every((r: any) => r.keeper === false), "declarations start empty");
  assert.equal((await fresh(d, league.id)).settings.keepers.releaseSeason, undefined);
});

test("a dynasty league with no cost has no cut and no release deadline", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { count: 0, costType: "none" });
  await rolloverSeason(d, league.id, "c", {}, NOW);
  const lg = await fresh(d, league.id);
  const st = keeperCutState(lg, await rows(d, league.id));
  assert.deepEqual([st.kind, st.applies], [null, false]);
  assert.equal(await code(declareKeepers(d, lg, ids[0], ["p1"], NOW)), "no_keepers");
});
