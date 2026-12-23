/**
 * The Active Roster Cap through the engines: a 23-man active roster and a 17-man reserve under a $350
 * Active Roster Cap and a $500 team cap, both held at once. An add refused by one cap and allowed by the other, a move
 * up from a reserve spot refused and a swap that stays under, a trade, IL relief and the Minors share counting on the
 * team cap only, the setting off, and the settings write.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { addPlayer, capSummary } from "./rosterEngine";
import { capCheckTrade } from "./transactionEngine";
import { rosterMoveCapProblem } from "./capMoves";
import { updateLeagueSettings } from "./leagueSettings";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";
import { capRoomLine } from "../../shared/hosted/contracts";
import { eq } from "drizzle-orm";

const SEASON = 2027;
let uniq = 9700;
const failure = async (p: Promise<any>) => { try { await p; return null; } catch (e: any) { return { code: e instanceof DraftEngineError ? e.code : null, message: String(e?.message ?? e) }; } };

// Minors and Taxi count in full on the team cap; the IL counts half.
const CAP = { enabled: true, amount: 500, activeCap: 350, overCap: "blocked", dropPct: 0, minorsPct: 100, floor: 0, tradeSpace: true, carryover: { enabled: false, max: null }, ilReliefPct: 50 };
const KEEPERS = (cap: any = CAP) => ({ costType: "salary", salaryCap: cap });

async function seed(db: any, settings: any) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Active Cap", leagueType: "keeper", commissionerUserId: "c", teamCount: 2, seasonYear: SEASON, inviteCode: `arc-${uniq++}`, state: "in_season", settings }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `u${i + 1}`, claimToken: `arc-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  return { league, ids };
}

async function hold(db: any, leagueId: string, franchiseId: string, playerId: string, slot: string, salary: number) {
  await db.insert(hostedRosters).values({ leagueId, franchiseId, playerId, slot, acquiredVia: "draft", acquiredAt: new Date("2027-03-01") });
  await db.insert(hostedContracts).values({ leagueId, franchiseId, playerId, salary: String(salary), years: 1, startSeason: SEASON });
}

/**
 * Team 1: 23 active (a0 at $20, 22 at $14: $328) and 17 in reserve spots (10 Minors and 5 Taxi at $5, 2 on the IL at
 * $20 counting half): $423 on the team cap. Team 2: 23 active at $10 ($230) and 17 Minors at $15 ($255): $485.
 */
async function fortyMan(db: any, leagueId: string, ids: string[]) {
  await hold(db, leagueId, ids[0], "a0", "bench", 20);
  for (let i = 1; i < 23; i++) await hold(db, leagueId, ids[0], `a${i}`, "bench", 14);
  for (let i = 0; i < 10; i++) await hold(db, leagueId, ids[0], `m${i}`, "minors", 5);
  for (let i = 0; i < 5; i++) await hold(db, leagueId, ids[0], `t${i}`, "TAXI", 5);
  for (let i = 0; i < 2; i++) await hold(db, leagueId, ids[0], `i${i}`, "il", 20);
  for (let i = 0; i < 23; i++) await hold(db, leagueId, ids[1], `b${i}`, "bench", 10);
  for (let i = 0; i < 17; i++) await hold(db, leagueId, ids[1], `r${i}`, "minors", 15);
}

test("a 23+17 league under a $350 Active Roster Cap and a $500 team cap: both books, and the line that shows them", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { keepers: KEEPERS() });
  await fortyMan(d, league.id, ids);
  const a = (await capSummary(d, league.id, ids[0], SEASON)).sheet!;
  assert.deepEqual([a.used, a.room, a.irCredit], [423, 77, 20], "IL relief and the reserve salaries are the team cap's");
  assert.deepEqual(a.active, { used: 328, cap: 350, room: 22 }, "only the 23 active players count, each in full");
  assert.equal(capRoomLine(a), "Active $328 / $350 · Total $423 / $500");
  const b = (await capSummary(d, league.id, ids[1], SEASON)).sheet!;
  assert.deepEqual([b.used, b.active], [485, { used: 230, cap: 350, room: 120 }]);
});

test("an add refused by the Active Roster Cap but allowed by the team cap, and the reverse", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { keepers: KEEPERS() });
  await fortyMan(d, league.id, ids);
  // Team 1 has $77 of team cap room but $22 of active room: a $25 pickup lands on the bench and breaks the active cap.
  const active = await failure(addPlayer(d, league.id, ids[0], "fa1", { salary: 25, season: SEASON }));
  assert.equal(active?.code, "insufficient_cap");
  assert.equal(active?.message, "This move puts your Active Roster at $353 of the $350 Active Roster Cap, $3 over. Move a player to a reserve spot or drop one first.");
  await addPlayer(d, league.id, ids[0], "fa2", { salary: 20, season: SEASON });
  assert.deepEqual((await capSummary(d, league.id, ids[0], SEASON)).sheet!.active, { used: 348, cap: 350, room: 2 });
  // Team 2 has $120 of active room but $15 of team cap room: the team cap refuses and says so.
  const total = await failure(addPlayer(d, league.id, ids[1], "fa3", { salary: 20, season: SEASON }));
  assert.equal(total?.code, "insufficient_cap");
  assert.match(total!.message, /\$5 over the Team Salary Cap/);
  // A commissioner's add signs at the same gate, as the team cap's does.
  assert.equal((await failure(addPlayer(d, league.id, ids[0], "fa4", { salary: 5, season: SEASON, byCommissioner: true, actorUserId: "c" })))?.code, "insufficient_cap");
});

test("a move up from a reserve spot is refused over the Active Roster Cap; a swap that stays under goes through", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { keepers: KEEPERS() });
  await fortyMan(d, league.id, ids);
  await addPlayer(d, league.id, ids[0], "fa2", { salary: 20, season: SEASON });
  // Active $348: the $20 player back from the IL would make it $368. The team cap ($443 + $10 of lost relief) has room.
  assert.equal(await rosterMoveCapProblem(d, league, ids[0], { i0: "bench" }), "This move puts your Active Roster at $368 of the $350 Active Roster Cap, $18 over. Move a player to a reserve spot or drop one first.");
  assert.equal(await rosterMoveCapProblem(d, league, ids[0], { i0: "bench", a0: "minors" }), null, "a $20 player down for a $20 player up");
  // Parking a player never breaks the active cap.
  assert.equal(await rosterMoveCapProblem(d, league, ids[0], { a1: "minors" }), null);
});

test("a trade must leave both teams under both caps", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { keepers: KEEPERS() });
  await fortyMan(d, league.id, ids);
  // Team 1 ($328 active) takes a $10 active player and a $15 Minors player for a $5 Minors player: both land on its bench.
  const deal = [{ from: ids[1], to: ids[0], kind: "player", playerId: "b0" }, { from: ids[1], to: ids[0], kind: "player", playerId: "r0" }, { from: ids[0], to: ids[1], kind: "player", playerId: "m0" }];
  await assert.rejects(d.transaction((tx: any) => capCheckTrade(tx, league.id, deal as any)), (e: any) => e.code === "cap_over" && e.message === "Team 1 would be $3 over the $350 Active Roster Cap");
  // An active player for an active player: Team 1 sends $14 and takes $10.
  const even = [{ from: ids[1], to: ids[0], kind: "player", playerId: "b0" }, { from: ids[0], to: ids[1], kind: "player", playerId: "a1" }];
  const ok = await d.transaction((tx: any) => capCheckTrade(tx, league.id, even as any));
  assert.deepEqual(ok.problems, []);
});

test("off, the league plays as before: no active books, the one-cap line, and the team cap alone refuses", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { activeCap: _off, ...oldCap } = CAP;
  const { league, ids } = await seed(d, { keepers: KEEPERS(oldCap) });
  await fortyMan(d, league.id, ids);
  const a = (await capSummary(d, league.id, ids[0], SEASON)).sheet!;
  assert.equal(a.active, undefined);
  assert.equal(capRoomLine(a), "Used $423 of $500 · $77 Room");
  await addPlayer(d, league.id, ids[0], "fa1", { salary: 60, season: SEASON });
  // $483 plus $20 of lost IL relief is $503: the team cap's own words, as before.
  assert.equal(await rosterMoveCapProblem(d, league, ids[0], { i0: "bench", i1: "bench" }), "That move would put the team $3 over the cap. This league blocks moves that go over the cap, so make room under the cap first.");
  assert.equal(await rosterMoveCapProblem(d, league, ids[0], { i0: "bench" }), null);
});

test("the settings write: set, cleared, never above the team cap, and a bad amount refused", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { activeCap: _off, ...oldCap } = CAP;
  const { league } = await seed(d, { keepers: KEEPERS(oldCap) });
  await updateLeagueSettings(d, league.id, { keepers: { costType: "salary", salaryCap: { ...oldCap, activeCap: 350 } } } as any, "c");
  assert.equal((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].settings.keepers.salaryCap.activeCap, 350);
  assert.match(String(await failure(updateLeagueSettings(d, league.id, { keepers: { costType: "salary", salaryCap: { ...oldCap, activeCap: 600 } } } as any, "c")).then((f) => f?.message)), /cannot be above the Team Salary Cap/);
  assert.match(String(await failure(updateLeagueSettings(d, league.id, { keepers: { costType: "salary", salaryCap: { ...oldCap, activeCap: -5 } } } as any, "c")).then((f) => f?.message)), /Active Roster Cap must be blank/);
  await updateLeagueSettings(d, league.id, { keepers: { costType: "salary", salaryCap: { ...oldCap, activeCap: null } } } as any, "c");
  assert.equal((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].settings.keepers.salaryCap.activeCap, null);
});
