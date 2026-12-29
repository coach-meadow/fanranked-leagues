/**
 * The keeper engine's Team Salary Cap through the existing engines: adds and waiver awards
 * against keepers.salaryCap, the drop penalty only for a kept player and only this season (cleared when
 * another team picks him up), cap space in trades on or off, a kept set over a Blocked cap refused, the
 * one raise at the keeper cut (rollover never raises), and the settings write refusing bad values.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts, hostedCapLedger } from "../../shared/models/hostedRosters";
import { addPlayer, dropPlayer, capSummary } from "./rosterEngine";
import { proposeTrade } from "./transactionEngine";
import { applyKeeperCuts } from "./keeperCuts";
import { declareKeepers, rolloverSeason } from "./rollover";
import { updateLeagueSettings } from "./leagueSettings";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";
import { eq } from "drizzle-orm";

const SEASON = 2027;
const NOW = Date.UTC(2027, 1, 10, 12, 0, 0);
let uniq = 9400;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };
const msg = async (p: Promise<any>) => { try { await p; return null; } catch (e: any) { return String(e?.message ?? e); } };

const CAP = { enabled: true, amount: 100, overCap: "blocked", dropPct: 50, minorsPct: 0, floor: 0, tradeSpace: true, carryover: { enabled: false, max: null }, ilReliefPct: 0 };
const KEEPERS = (cap: any = CAP, extra: any = {}) => ({ count: 3, costType: "salary", raisePct: 10, raiseRounding: "dollars", salaryCap: cap, ...extra });

async function seed(db: any, settings: any, state = "in_season", teams = 2) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Salary Keepers", leagueType: "keeper", commissionerUserId: "c", teamCount: teams, seasonYear: SEASON, inviteCode: `ksc-${uniq++}`, state, settings }).returning();
  const ids: string[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `u${i + 1}`, claimToken: `ksc-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  return { league, ids };
}
const fresh = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];

test("adds count against keepers.salaryCap: Blocked refuses an add the team cannot fit, Shown only lets it through", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { keepers: KEEPERS() });
  await addPlayer(d, league.id, ids[0], "p1", { salary: 70, season: SEASON });
  assert.equal(await code(addPlayer(d, league.id, ids[0], "p2", { salary: 40, season: SEASON })), "insufficient_cap");
  const [row] = await d.select().from(hostedContracts).where(eq(hostedContracts.playerId, "p1"));
  assert.deepEqual([Number(row.salary), Number(row.years), Number(row.startSeason)], [70, 1, SEASON], "one salary for the season");
  const shown = await seed(d, { keepers: KEEPERS({ ...CAP, overCap: "shown" }) });
  await addPlayer(d, shown.league.id, shown.ids[0], "s1", { salary: 70, season: SEASON });
  await addPlayer(d, shown.league.id, shown.ids[0], "s2", { salary: 40, season: SEASON });
  assert.equal((await capSummary(d, shown.league.id, shown.ids[0], SEASON)).room, -10);
});

test("dropping: no penalty for a player the team did not keep; a kept player costs half his salary this season, cleared when another team picks him up", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const ledger = { kept1: { via: "keeper", round: null, season: 2026, kept: 1, keptTotal: 1, lockedRound: null, at: "2026-03-01T00:00:00Z", source: "lock", price: 30 } };
  const { league, ids } = await seed(d, { keepers: KEEPERS(), keeperLedger: ledger, faab: { budget: 100 } });
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: ids[0], playerId: "kept1", slot: "bench", acquiredVia: "keeper", acquiredAt: new Date("2026-03-01") });
  await d.insert(hostedContracts).values({ leagueId: league.id, franchiseId: ids[0], playerId: "kept1", salary: "40", years: 1, startSeason: SEASON });
  await addPlayer(d, league.id, ids[0], "pickup", { salary: 10, season: SEASON });
  const free = await dropPlayer(d, league.id, ids[0], "pickup", SEASON);
  assert.deepEqual(free.deadMoney, {}, "not a kept player: free to drop");
  const kept = await dropPlayer(d, league.id, ids[0], "kept1", SEASON);
  assert.deepEqual(kept.deadMoney, { [SEASON]: 20 }, "half his salary, this season only");
  assert.equal((await capSummary(d, league.id, ids[0], SEASON)).deadCap, 20);
  await addPlayer(d, league.id, ids[1], "kept1", { salary: 5, season: SEASON });
  assert.equal((await capSummary(d, league.id, ids[0], SEASON)).deadCap, 0, "picked up by another team: the penalty clears");
  const rows = await d.select().from(hostedCapLedger).where(eq(hostedCapLedger.leagueId, league.id));
  assert.equal(rows.filter((r: any) => r.entryType === "dead_cleared").length, 1);
});

test("cap space in trades follows the league's switch", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { keepers: KEEPERS({ ...CAP, tradeSpace: false }), faab: { budget: 100 } });
  await addPlayer(d, league.id, ids[0], "a", { salary: 10, season: SEASON });
  await addPlayer(d, league.id, ids[1], "b", { salary: 10, season: SEASON });
  const assets = [{ from: ids[0], to: ids[1], kind: "player", playerId: "a" }, { from: ids[1], to: ids[0], kind: "player", playerId: "b" }, { from: ids[0], to: ids[1], kind: "cap_space", amount: 5 }];
  assert.match(String(await msg(proposeTrade(d, { leagueId: league.id, proposerFranchiseId: ids[0], assets: assets as any }))), /does not trade cap space/);
  const on = await seed(d, { keepers: KEEPERS(), faab: { budget: 100 } });
  await addPlayer(d, on.league.id, on.ids[0], "a", { salary: 10, season: SEASON });
  await addPlayer(d, on.league.id, on.ids[1], "b", { salary: 10, season: SEASON });
  const t = await proposeTrade(d, { leagueId: on.league.id, proposerFranchiseId: on.ids[0], assets: [{ from: on.ids[0], to: on.ids[1], kind: "player", playerId: "a" }, { from: on.ids[1], to: on.ids[0], kind: "player", playerId: "b" }, { from: on.ids[0], to: on.ids[1], kind: "cap_space", amount: 5 }] as any });
  assert.ok(t.id);
});

test("Cap Space Trade Limit: a trade that would move a team's cap past it is refused, counting the season's earlier ones", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { keepers: KEEPERS(), trades: { capSpaceLimit: 20 } });
  await addPlayer(d, league.id, ids[0], "a", { salary: 10, season: SEASON });
  await addPlayer(d, league.id, ids[1], "b", { salary: 10, season: SEASON });
  await d.insert(hostedCapLedger).values([
    { leagueId: league.id, franchiseId: ids[0], season: SEASON, amount: "15", entryType: "cap_trade_out" },
    { leagueId: league.id, franchiseId: ids[1], season: SEASON, amount: "15", entryType: "cap_trade_in" },
  ]);
  const deal = (amount: number) => proposeTrade(d, { leagueId: league.id, proposerFranchiseId: ids[0], assets: [
    { from: ids[0], to: ids[1], kind: "player", playerId: "a" }, { from: ids[1], to: ids[0], kind: "player", playerId: "b" }, { from: ids[0], to: ids[1], kind: "cap_space", amount }] as any });
  assert.match(String(await msg(deal(6))), /Team 1 would be \$21 down in cap space from trades for 2027\. The league's limit is \$20 either way/);
  assert.ok((await deal(5)).id, "up to the limit");
});

test("one raise at the keeper cut: flags set before rollover, rollover, then the cut raises the stored salary once and moves it to the new season", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { keepers: KEEPERS(), calendar: { keeperDeadline: "2028-03-01" } });
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: ids[0], playerId: "k1", slot: "bench", acquiredVia: "draft", acquiredAt: new Date("2027-03-01") },
    { leagueId: league.id, franchiseId: ids[0], playerId: "k2", slot: "bench", acquiredVia: "draft", acquiredAt: new Date("2027-03-01") },
  ]);
  await d.insert(hostedContracts).values([
    { leagueId: league.id, franchiseId: ids[0], playerId: "k1", salary: "20", years: 1, startSeason: SEASON },
    { leagueId: league.id, franchiseId: ids[0], playerId: "k2", salary: "4", years: 1, startSeason: SEASON },
  ]);
  let lg = await fresh(d, league.id);
  await declareKeepers(d, lg, ids[0], ["k1"], NOW);
  // force (COMM-5): NOW is before this season's last scored day; this test is about the keeper raise.
  await rolloverSeason(d, league.id, "c", { duesAmount: null, force: true }, NOW);
  let [c] = await d.select().from(hostedContracts).where(eq(hostedContracts.playerId, "k1"));
  assert.equal(Number(c.salary), 20, "rollover raises nobody");
  lg = await fresh(d, league.id);
  assert.equal(lg.seasonYear, SEASON + 1);
  // The kept player is still on the sheet in the new season, before the cut.
  assert.equal((await capSummary(d, league.id, ids[0], SEASON + 1)).salaries, 24);
  await declareKeepers(d, lg, ids[0], ["k1"], Date.UTC(2028, 1, 10));
  const cut = await applyKeeperCuts(d, lg, "c", Date.UTC(2028, 1, 10));
  assert.deepEqual([cut.kept, cut.released, cut.keptRaised], [1, 1, 1]);
  [c] = await d.select().from(hostedContracts).where(eq(hostedContracts.playerId, "k1"));
  assert.deepEqual([Number(c.salary), Number(c.startSeason)], [22, SEASON + 1], "$20 + 10% once, for the new season");
});

test("a kept set over a Blocked cap is refused at the declaration; Shown only allows it", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { keepers: KEEPERS({ ...CAP, amount: 50 }), calendar: { keeperDeadline: "2027-03-01" } }, "predraft");
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: ids[0], playerId: "a", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: ids[0], playerId: "b", slot: "bench", acquiredVia: "draft" },
  ]);
  await d.insert(hostedContracts).values([
    { leagueId: league.id, franchiseId: ids[0], playerId: "a", salary: "30", years: 1, startSeason: 2026 },
    { leagueId: league.id, franchiseId: ids[0], playerId: "b", salary: "20", years: 1, startSeason: 2026 },
  ]);
  const lg = await fresh(d, league.id);
  assert.equal(await msg(declareKeepers(d, lg, ids[0], ["a", "b"], NOW)), "Over the cap by $5. Keep fewer or cheaper players.", "$33 + $22 against $50");
  await declareKeepers(d, lg, ids[0], ["a"], NOW);
  const shown = await seed(d, { keepers: KEEPERS({ ...CAP, amount: 50, overCap: "shown" }), calendar: { keeperDeadline: "2027-03-01" } }, "predraft");
  await d.insert(hostedRosters).values([{ leagueId: shown.league.id, franchiseId: shown.ids[0], playerId: "a", slot: "bench", acquiredVia: "draft" }, { leagueId: shown.league.id, franchiseId: shown.ids[0], playerId: "b", slot: "bench", acquiredVia: "draft" }]);
  await d.insert(hostedContracts).values([{ leagueId: shown.league.id, franchiseId: shown.ids[0], playerId: "a", salary: "30", years: 1, startSeason: 2026 }, { leagueId: shown.league.id, franchiseId: shown.ids[0], playerId: "b", salary: "20", years: 1, startSeason: 2026 }]);
  await declareKeepers(d, await fresh(d, shown.league.id), shown.ids[0], ["a", "b"], NOW);
});

test("the Blocked cap check on declared keepers counts carried-over room and dead money (audit KE15)", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { keepers: KEEPERS({ ...CAP, amount: 50 }), calendar: { keeperDeadline: "2027-03-01" } }, "predraft");
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: ids[0], playerId: "a", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: ids[0], playerId: "b", slot: "bench", acquiredVia: "draft" },
  ]);
  await d.insert(hostedContracts).values([
    { leagueId: league.id, franchiseId: ids[0], playerId: "a", salary: "30", years: 1, startSeason: 2026 },
    { leagueId: league.id, franchiseId: ids[0], playerId: "b", salary: "20", years: 1, startSeason: 2026 },
  ]);
  // The rollover carried $5 of unused room into 2027: $33 + $22 fits $50 + $5.
  await d.insert(hostedCapLedger).values({ leagueId: league.id, franchiseId: ids[0], season: SEASON, entryType: "adjustment", amount: "5" });
  await declareKeepers(d, await fresh(d, league.id), ids[0], ["a", "b"], NOW);
  // $3 of dead money for 2027 takes its share back.
  await d.insert(hostedCapLedger).values({ leagueId: league.id, franchiseId: ids[0], season: SEASON, entryType: "dead_cap", amount: "3" });
  assert.equal(await msg(declareKeepers(d, await fresh(d, league.id), ids[0], ["a", "b"], NOW)), "Over the cap by $3. Keep fewer or cheaper players.");
});

test("the settings write refuses bad cap values and a cap without salary keepers", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league } = await seed(d, { keepers: { count: 3, costType: "pick", cost: { model: "draft_round" } } }, "predraft");
  assert.match(String(await msg(updateLeagueSettings(d, league.id, { keepers: { salaryCap: { enabled: true, amount: 200 } } } as any, "c"))), /needs keepers that cost a salary/);
  assert.match(String(await msg(updateLeagueSettings(d, league.id, { keepers: { costType: "salary", salaryCap: { enabled: true, amount: 200, dropPct: 150 } } } as any, "c"))), /Dropping a Kept Player/);
  const ok = await updateLeagueSettings(d, league.id, { keepers: { costType: "salary", salaryCap: { enabled: true, amount: 200 } } } as any, "c");
  assert.equal(ok.settings.keepers.salaryCap.amount, 200);
  assert.equal(ok.settings.keepers.count, 3, "the rest of the keepers section stays");
});
