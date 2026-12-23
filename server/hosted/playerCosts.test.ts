/**
 * The keeper costs' flow into the league's views: keeperLedger.playerCostsFor, the one read of what
 * each player costs, and the payloads built on it (the Team Rosters board, the keeper panel, the trade roster, the
 * Players list's owner salary and the team's cap line).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { playerCostsFor, ownerSalaryCells } from "./keeperLedger";
import { dynastyBoard } from "./dynastyBoard";
import { keepersState, rolloverSeason } from "./rollover";
import { tradeRoster } from "./tradeRoster";
import { capSheets } from "./contracts";
import { capRoomLine } from "../../shared/hosted/contracts";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 1, 10, 12, 0, 0); // Feb 10 2027
const AT = "2026-03-01T00:00:00.000Z";
let uniq = 9600;
const CAP = { enabled: true, amount: 260, overCap: "shown" };
const ledger = (round: number | null, kept: number, extra: any = {}) => ({ via: kept > 0 ? "keeper" : "draft", round, season: 2026, kept, keptTotal: kept, lockedRound: null, at: AT, source: "draft", ...extra });

async function seed(db: any, settings: any, leagueType = "keeper") {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Cost League", leagueType, commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `cost-${uniq++}`, state: "offseason", settings: { calendar: { keeperDeadline: "2027-03-01" }, ...settings } }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `u${i + 1}`, claimToken: `cost-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  return { league, ids };
}
async function roster(db: any, league: any, franchiseId: string, playerId: string, salary: number | null, via = "draft") {
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId, playerId, slot: "bench", acquiredVia: via, acquiredAt: new Date(AT) });
  if (salary != null) await db.insert(hostedContracts).values({ leagueId: league.id, franchiseId, playerId, salary: String(salary), years: 1, startSeason: 2027 });
}
const rowsOf = (db: any, id: string) => db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, id));
const fresh = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];

test("salary cap on: the contract salary, seasons kept and the raised keeper price", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A] } = await seed(d, { keepers: { count: 2, costType: "salary", raisePct: 10, salaryCap: CAP }, keeperLedger: { p1: ledger(null, 1) } });
  await roster(d, league, A, "p1", 52);
  await roster(d, league, A, "p2", 8);
  await roster(d, league, A, "p3", null);
  const costs = await playerCostsFor(d, league, await rowsOf(d, league.id));
  const p1 = costs.get("p1")!;
  assert.deepEqual([p1.salary, p1.kept, p1.price?.price], [52, 1, 57.2]);
  assert.deepEqual(p1.view, { kind: "salary", cell: "$52", label: "Salary $52", line: "Salary $52 · Kept 1 Season", keep: "$57.20" });
  assert.equal(costs.get("p2")!.view?.line, "Salary $8");
  assert.equal(costs.get("p3")!.view, null, "no salary on the books, nothing to show");
});

test("salary cap off: the last price paid is this season's salary", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A] } = await seed(d, { keepers: { count: 2, costType: "salary", raisePct: 10 }, keeperLedger: { p1: ledger(3, 0, { price: 20 }) } });
  await roster(d, league, A, "p1", null);
  await roster(d, league, A, "p2", null, "free_agent");
  const costs = await playerCostsFor(d, league, await rowsOf(d, league.id));
  assert.deepEqual([costs.get("p1")!.salary, costs.get("p1")!.view?.cell, costs.get("p1")!.view?.keep], [20, "$20", "$22"]);
  assert.equal(costs.get("p2")!.salary, 1, "a pickup nobody paid for starts at the price minimum");
});

test("a pick cost: the keeper round, with the seasons kept", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A] } = await seed(d, { keepers: { count: 2, costType: "pick", cost: { model: "draft_round", escalation: 1 } }, keeperLedger: { p1: ledger(14, 0), p2: ledger(10, 1) } });
  await roster(d, league, A, "p1", null);
  await roster(d, league, A, "p2", null);
  const costs = await playerCostsFor(d, league, await rowsOf(d, league.id));
  assert.deepEqual(costs.get("p1")!.view, { kind: "pick", cell: "Rd 14", label: "Keeper Cost Rd 14", line: "Keeper Cost Rd 14", keep: "Rd 14" });
  assert.equal(costs.get("p2")!.view?.line, "Keeper Cost Rd 9 · Kept 1 Season");
  assert.equal(costs.get("p1")!.salary, null);
});

test("a league whose keepers cost nothing shows nothing, and the board leaves its cost column off", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A] } = await seed(d, { keepers: { count: 0, costType: "none" } }, "dynasty");
  await roster(d, league, A, "p1", null);
  assert.equal((await playerCostsFor(d, league, await rowsOf(d, league.id))).size, 0);
  const board = await dynastyBoard(d, league, A);
  assert.equal(board.keepers.costHead, null);
  assert.equal(board.teams[0].players[0].costCell, null);
});

test("a dynasty league that keeps everyone at a salary: Team Rosters fills its salaries, and the release panel prices each player", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A, B] } = await seed(d, { keepers: { count: 0, costType: "salary", raisePct: 10, salaryCap: CAP } }, "dynasty");
  for (const pid of ["p1", "p2"]) await roster(d, league, A, pid, 100);
  await roster(d, league, B, "p9", 30);
  const board = await dynastyBoard(d, league, A);
  assert.equal(board.keepers.costHead, "Salary");
  const p1 = board.teams.find((t) => t.id === A)!.players.find((p) => p.playerId === "p1")!;
  assert.deepEqual([p1.salary, p1.costCell, p1.price, p1.nextPrice], [100, "$100", 110, 121]);
  assert.equal(board.teams.find((t) => t.id === B)!.players[0].costCell, "$30", "every team's salaries");
  // The rollover opens the release window: each player shows his salary after the one raise; a signing keeps his.
  await rolloverSeason(d, league.id, "c", {}, NOW);
  const lg = await fresh(d, league.id);
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: A, playerId: "rookie", slot: "bench", acquiredVia: "draft", acquiredAt: new Date(NOW + 86_400_000) });
  await d.insert(hostedContracts).values({ leagueId: league.id, franchiseId: A, playerId: "rookie", salary: "5", years: 1, startSeason: 2028 });
  const st = await keepersState(d, lg, A, NOW);
  assert.equal(st.mode, "release");
  assert.deepEqual(Object.fromEntries(st.players.map((p: any) => [p.playerId, [p.keeper, p.cost, !!p.signed]])), { p1: [true, "$110", false], p2: [true, "$110", false], rookie: [true, "$5", true] });
});

test("the trade roster and the Players list carry each player's salary; the team page's cap line", async () => {
  const { db } = await createTestDb({ copies: true });
  const d: any = db;
  const { league, ids: [A, B] } = await seed(d, { keepers: { count: 2, costType: "salary", salaryCap: CAP } });
  await roster(d, league, A, "p1", 52);
  await roster(d, league, A, "p2", 8);
  await roster(d, league, B, "p2", null); // a second copy (contracts are one per player)
  const tr = await tradeRoster(d, league, A);
  assert.equal(tr.costHead, "Salary");
  assert.deepEqual(Object.fromEntries(tr.players.map((p) => [p.playerId, p.cost?.cell])), { p1: "$52", p2: "$8" });
  // The Players list: the owner's salary, except for a player two teams hold as copies.
  const cells = await ownerSalaryCells(d, league, await rowsOf(d, league.id), ["p1", "p2", "fa"]);
  assert.deepEqual(Object.fromEntries(cells), { p1: "$52" });
  // A pick league's Players list shows no owner salary.
  const pick = await seed(d, { keepers: { count: 2, costType: "pick", cost: { model: "draft_round" } } });
  await roster(d, pick.league, pick.ids[0], "p1", null);
  assert.equal((await ownerSalaryCells(d, pick.league, await rowsOf(d, pick.league.id), ["p1"])).size, 0);
  // The team page's cap line, from the cap sheet's numbers.
  const { sheets } = await capSheets(d, league.id, 2027, A);
  assert.equal(capRoomLine(sheets[0]), "Used $60 of $260 · $200 Room");
});
