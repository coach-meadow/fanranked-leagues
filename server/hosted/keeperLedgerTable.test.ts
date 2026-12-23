/**
 * The keeper ledger in its own table (migration 0134, Nov 16 2026): the first read copies the jsonb in, the cut closes
 * released players' rows and keeps their seasons, a player who leaves and comes back keeps his seasons in all, the
 * rollover rolls frozen rounds and prices, a Copies league's teams each keep their own entry, and the commissioner's
 * fix keeps the stored price. Without the table every path is the jsonb's, as before (keeperCuts.test.ts and the rest).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { applyKeeperCuts } from "./keeperCuts";
import { declareKeepers, rolloverSeason } from "./rollover";
import { keeperCostsFor, keeperFactsFor, keeperPricesFor, readLedger, recordDraftLedger, ledgerSnapshot, restoreLedger } from "./keeperLedger";
import { fixKeeperRecord, keeperRecords } from "./keeperRecords";
import { applyRosterImport } from "./rosterImport";
import { parseRosterImport } from "@shared/hosted/rosterImport";
import { auditLogText } from "@shared/hosted/auditText";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 1, 10, 12, 0, 0); // Feb 10 2027, before a March 1 deadline
let uniq = 13400;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };
const E = (round: number | null, kept: number, extra: any = {}) => ({ via: "draft", round, season: 2026, kept, keptTotal: kept, lockedRound: null, at: "2026-04-01T00:00:00Z", source: "draft", ...extra });
const ROUND = { count: 3, cost: { model: "draft_round", escalation: 1, floor: "not_keepable", undrafted: { kind: "fixed", round: 15 }, collision: "earlier" } };

async function seed(db: any, settings: any, teams = 2) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Ledger League", leagueType: "keeper", commissionerUserId: "c", teamCount: teams, seasonYear: 2027, inviteCode: `klt-${uniq++}`, state: "offseason", settings: { calendar: { keeperDeadline: "2027-03-01" }, ...settings } }).returning();
  const ids: string[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `u${i + 1}`, claimToken: `klt-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  return { league, ids };
}
const fresh = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const rosterOf = (db: any, id: string) => db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, id));
const ledgerRows = async (db: any, id: string) => {
  const r: any = await db.execute(sql`select * from hosted_keeper_ledger where league_id = ${id}::uuid order by at, created_at`);
  return (r.rows ?? r) as any[];
};
const put = (db: any, leagueId: string, franchiseId: string, playerId: string, via: string, at: string) =>
  db.insert(hostedRosters).values({ leagueId, franchiseId, playerId, slot: "bench", acquiredVia: via, acquiredAt: new Date(at) });

test("table: the first read copies the jsonb; the cut closes released rows; a player who left and came back keeps his seasons in all; rollover rolls", async () => {
  const { db } = await createTestDb({ keeperLedger: true });
  const d: any = db;
  const jsonb = { a: E(9, 0), b: E(14, 1), gone: E(3, 0), back: E(6, 2) };
  const { league, ids: [A] } = await seed(d, { keepers: { ...ROUND, years: { maxTotal: 4 } }, draft: { rounds: 20 }, keeperLedger: jsonb });
  await put(d, league.id, A, "a", "draft", "2026-04-01");
  await put(d, league.id, A, "b", "trade", "2026-07-01");
  await put(d, league.id, A, "gone", "draft", "2026-04-01");
  await put(d, league.id, A, "back", "waiver", "2026-08-01"); // dropped after his entry, picked up again
  let lg = await fresh(d, league.id);
  const costs = await keeperCostsFor(d, lg, await rosterOf(d, league.id));
  assert.deepEqual(costs.get("a")!.cost, { kind: "round", round: 9, plusNext: false }, "the same costs as the jsonb gave");
  assert.deepEqual(costs.get("b")!.cost, { kind: "round", round: 13, plusNext: false });
  assert.deepEqual(costs.get("back")!.cost, { kind: "round", round: 15, plusNext: false }, "re-added on waivers: a pickup");
  assert.deepEqual([costs.get("back")!.facts.kept, costs.get("back")!.facts.keptTotal], [0, 2], "a new stint: none in a row, his 2 seasons in all carry");
  let rows = await ledgerRows(d, league.id);
  assert.equal(rows.length, 4, "copied once, one row per player");
  assert.ok(rows.every((r) => r.active && r.franchise_id === A));
  await keeperFactsFor(d, lg, await rosterOf(d, league.id));
  assert.equal((await ledgerRows(d, league.id)).length, 4, "a league with rows is never copied again");

  await declareKeepers(d, lg, A, ["a", "b", "back"], NOW);
  const cut = await applyKeeperCuts(d, lg, "c", NOW, { reason: "test" });
  assert.deepEqual([cut.released, cut.kept], [1, 3]);
  lg = await fresh(d, league.id);
  assert.deepEqual(readLedger(lg.settings), jsonb, "the jsonb is left as it was copied");
  rows = await ledgerRows(d, league.id);
  const active = (pid: string) => rows.find((r) => r.player_id === pid && r.active);
  const gone = rows.find((r) => r.player_id === "gone")!;
  assert.deepEqual([gone.active, gone.left_at != null, Number(gone.kept_total)], [false, true, 0], "a released player's row stays, closed");
  assert.deepEqual([Number(active("a").kept), Number(active("a").locked_round), active("a").source], [1, 9, "lock"]);
  assert.deepEqual([Number(active("b").kept), Number(active("b").locked_round), Number(active("b").round)], [2, 13, 14]);
  assert.deepEqual([active("back").via, Number(active("back").kept), Number(active("back").kept_total), Number(active("back").locked_round)], ["waiver", 1, 3, 15], "his seasons in all count on");
  const oldBack = rows.find((r) => r.player_id === "back" && !r.active)!;
  assert.deepEqual([Number(oldBack.kept), Number(oldBack.kept_total)], [2, 2], "the earlier stint is kept as history");

  // Most Seasons in All (4): kept 3 in all now, this season's keep included, so one more keep is the last. The cut already counted this season, so next year's keep is still allowed and costs one round earlier.
  const facts = await keeperFactsFor(d, lg, await rosterOf(d, league.id));
  assert.equal(facts.get("back")!.keptTotal, 3);
  const backCost = (await keeperCostsFor(d, lg, await rosterOf(d, league.id))).get("back")!;
  assert.deepEqual(backCost.cost, { kind: "round", round: 15, plusNext: false }, "this draft: the round frozen at the cut");
  assert.deepEqual(backCost.nextCost, { kind: "round", round: 14, plusNext: false }, "next year: his last allowed keep, one round earlier");

  await rolloverSeason(d, league.id, "c", {}, NOW);
  rows = await ledgerRows(d, league.id);
  assert.ok(rows.filter((r) => r.active).every((r) => r.locked_round == null), "rollover clears the frozen rounds");
  assert.deepEqual(rows.filter((r) => r.active).map((r) => r.player_id).sort(), ["a", "b", "back"]);
  assert.deepEqual(await ledgerSnapshot(d, await fresh(d, league.id)).then((l) => Object.keys(l).sort()), ["a", "b", "back"], "a sandbox copy starts from the active rows");
});

test("table: a drafted player starts a new stint with his seasons in all; a keeper slot carries his row", async () => {
  const { db } = await createTestDb({ keeperLedger: true });
  const d: any = db;
  const { league, ids: [A, B] } = await seed(d, { keepers: ROUND, keeperLedger: { vet: E(5, 2), kept: E(4, 1) } });
  await put(d, league.id, A, "kept", "draft", "2026-04-01");
  const lg = await fresh(d, league.id);
  await keeperFactsFor(d, lg, await rosterOf(d, league.id)); // the copy: vet is on no roster, a team-less row
  await put(d, league.id, B, "vet", "draft", "2027-03-20");
  await d.transaction((tx: any) => recordDraftLedger(tx, lg, [{ playerId: "vet", round: 7, franchiseId: B }, { playerId: "kept", round: 3, madeBy: "keeper", franchiseId: A }], Date.UTC(2027, 2, 20)));
  const rows = await ledgerRows(d, league.id);
  const vet = rows.filter((r) => r.player_id === "vet");
  assert.equal(vet.length, 2);
  const now = vet.find((r) => r.active)!;
  assert.deepEqual([now.franchise_id, Number(now.round), Number(now.kept), Number(now.kept_total)], [B, 7, 0, 2]);
  const kept = rows.filter((r) => r.player_id === "kept");
  assert.equal(kept.length, 1, "a keeper slot rewrites his row");
  // His basis round (4) carries through the keeper draft; the slot he filled (3) does not.
  assert.deepEqual([kept[0].via, Number(kept[0].round), Number(kept[0].kept)], ["keeper", 4, 1]);
});

test("Fix Keeper Records: round, seasons and price, the price kept when not given, the commissioner log; refusals", async () => {
  for (const table of [false, true]) {
    const { db } = await createTestDb({ keeperLedger: table });
    const d: any = db;
    // A salary keeper league without a team cap prices keepers by the last price paid.
    const { league, ids: [A] } = await seed(d, { keepers: { count: 2, costType: "salary", raisePct: 10 }, keeperLedger: { p1: E(3, 0, { price: 20 }) } });
    await d.execute(`INSERT INTO players (id, name, team, positions) VALUES ('p1', 'Aaron Judge', 'NYY', ARRAY['OF']) ON CONFLICT DO NOTHING`);
    await put(d, league.id, A, "p1", "draft", "2026-04-01");
    const lg = await fresh(d, league.id);
    const read = await keeperRecords(d, lg);
    assert.deepEqual(read.fields, { round: false, price: true, priceNote: null });
    assert.deepEqual(read.players.map((p) => [p.name, p.teamName, p.price, p.priceField, p.line]), [["Aaron Judge", "Team 1", 20, "paid", "Kept 0 Seasons in a Row, 0 in All · Price Paid $20"]]);

    // The wipe this used to do: a fix of the seasons alone leaves the price.
    const one = await fixKeeperRecord(d, lg, { playerId: "p1", round: 3, kept: 1, keptTotal: 2 }, "c", NOW);
    assert.deepEqual([one.entry.kept, one.entry.keptTotal, one.entry.price, one.entry.source], [1, 2, 20, "commissioner"], `price kept (table ${table})`);
    const two = await fixKeeperRecord(d, lg, { playerId: "p1", round: 3, kept: 1, keptTotal: 2, price: 45, reason: "Bought for $45 on Fantrax" }, "c", NOW);
    assert.equal(two.entry.price, 45);
    assert.equal(two.record.line, "Kept 1 Season in a Row, 2 in All · Price Paid $45");
    const prices = await keeperPricesFor(d, await fresh(d, league.id), await rosterOf(d, league.id));
    assert.deepEqual([prices.get("p1")!.base, prices.get("p1")!.price], [45, 49.5], "the keeper price builds on the fixed price");
    const logs = (await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id))).filter((a: any) => a.action === "keeper_cost_set");
    assert.equal(logs.length, 2);
    const last = logs.find((a: any) => a.payload.price === 45);
    assert.equal(auditLogText(last.action, last.payload), "Keeper record fixed for Aaron Judge (Team 1): round 3, kept 1 season in a row and 2 in all, price paid $45 (Bought for $45 on Fantrax)");
    assert.deepEqual(last.payload.before, { round: 3, kept: 1, keptTotal: 2, price: 20 });

    assert.equal(await code(fixKeeperRecord(d, lg, { playerId: "nobody", round: null, kept: 0 }, "c", NOW)), "not_rostered");
    assert.equal(await code(fixKeeperRecord(d, lg, { playerId: "p1", round: 61, kept: 0 }, "c", NOW)), "bad_request");
    assert.equal(await code(fixKeeperRecord(d, lg, { playerId: "p1", round: null, kept: 3, keptTotal: 2 }, "c", NOW)), "bad_request");
    assert.equal(await code(fixKeeperRecord(d, lg, { playerId: "p1", round: null, kept: 0, price: 1.234 }, "c", NOW)), "bad_request");
  }
  // A pick league has no price to set.
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A] } = await seed(d, { keepers: ROUND });
  await put(d, league.id, A, "p1", "draft", "2026-04-01");
  assert.equal(await code(fixKeeperRecord(d, await fresh(d, league.id), { playerId: "p1", round: 4, kept: 0, price: 10 }, "c", NOW)), "bad_request");
  const ok = await fixKeeperRecord(d, await fresh(d, league.id), { playerId: "p1", round: 4, kept: 0 }, "c", NOW);
  assert.equal(ok.record.line, "Round 4 · Kept 0 Seasons in a Row, 0 in All");
});

test("after the cut froze a keeper price, the fix sets this season's keeper price", async () => {
  const { db } = await createTestDb({ keeperLedger: true });
  const d: any = db;
  const { league, ids: [A] } = await seed(d, { keepers: { count: 2, costType: "salary", raisePct: 10, cutSeason: 2027 }, keeperLedger: { p1: E(null, 1, { price: 20, lockedPrice: 22, source: "lock" }) } });
  await put(d, league.id, A, "p1", "draft", "2026-04-01");
  const lg = await fresh(d, league.id);
  assert.equal((await keeperRecords(d, lg)).players[0].priceField, "locked");
  const out = await fixKeeperRecord(d, lg, { playerId: "p1", round: null, kept: 1, price: 30 }, "c", NOW);
  assert.deepEqual([out.entry.price, out.entry.lockedPrice], [20, 30]);
  assert.deepEqual((await keeperPricesFor(d, await fresh(d, league.id), await rosterOf(d, league.id))).get("p1")!.price, 30);
});

test("Copies of Each Player: each team's copy has its own row; a fix names the team", async () => {
  const { db } = await createTestDb({ keeperLedger: true, copies: true });
  const d: any = db;
  const { league, ids: [A, B] } = await seed(d, { pool: { copies: 2 }, keepers: { count: 2 }, keeperLedger: { p: E(2, 1) } });
  await put(d, league.id, A, "p", "draft", "2026-04-01");
  await put(d, league.id, B, "p", "draft", "2026-04-01");
  const lg = await fresh(d, league.id);
  assert.equal(await code(fixKeeperRecord(d, lg, { playerId: "p", round: 2, kept: 3 }, "c", NOW)), "bad_request", "two teams hold him: name one");
  await fixKeeperRecord(d, lg, { playerId: "p", franchiseId: B, round: 2, kept: 3 }, "c", NOW);
  const rows = await ledgerRows(d, league.id);
  assert.equal(rows.length, 2);
  const kept = Object.fromEntries(rows.map((r) => [r.franchise_id, Number(r.kept)]));
  assert.deepEqual(kept, { [A]: 1, [B]: 3 }, "the fix touched only Team 2's copy");
  const read = await keeperRecords(d, lg);
  assert.deepEqual(read.players.map((p) => [p.franchiseId, p.kept]), [[A, 1], [B, 3]]);
});

test("spreadsheet import: a no-cap salary league keeps each salary as the price paid; rounds and seasons kept reach the ledger", async () => {
  for (const table of [false, true]) {
    const { db } = await createTestDb({ keeperLedger: table });
    const d: any = db;
    const { league, ids: [A, B] } = await seed(d, { keepers: { count: 2, costType: "salary", raisePct: 10 } });
    await d.execute(`INSERT INTO players (id, name, team, positions) VALUES ('witt', 'Bobby Witt Jr.', 'KC', ARRAY['SS']), ('jobe', 'Jackson Jobe', 'DET', ARRAY['SP']) ON CONFLICT DO NOTHING`);
    const sheet = parseRosterImport("Team,Player,Salary,Round,Seasons Kept\nTeam 1,Bobby Witt Jr.,45,1,2\nTeam 2,Jackson Jobe,,4,");
    const r = await applyRosterImport(d, league.id, sheet.rows, {}, "c", NOW);
    assert.deepEqual([r.added, r.contracts, r.keeperFacts], [2, 0, 2], `table ${table}`);
    const lg = await fresh(d, league.id);
    const roster = await rosterOf(d, league.id);
    const prices = await keeperPricesFor(d, lg, roster);
    assert.deepEqual([prices.get("witt")!.base, prices.get("witt")!.source], [45, "ledger"], "not the $1 minimum");
    assert.equal(prices.get("jobe")!.base, 1, "no salary on the sheet: the minimum, as before");
    const facts = await keeperFactsFor(d, lg, roster);
    assert.deepEqual([facts.get("witt")!.round, facts.get("witt")!.kept, facts.get("jobe")!.round, facts.get("jobe")!.kept], [1, 2, 4, 0]);
    assert.ok(A && B);
  }
});

test("restoreLedger: a saved ledger comes back with or without the table (Undo Keeper Cut)", async () => {
  for (const table of [false, true]) {
    const { db } = await createTestDb({ keeperLedger: table });
    const d: any = db;
    const { league, ids: [A] } = await seed(d, { keepers: ROUND, keeperLedger: { a: E(9, 0) } });
    await put(d, league.id, A, "a", "draft", "2026-04-01");
    let lg = await fresh(d, league.id);
    const saved = await ledgerSnapshot(d, lg);
    await d.transaction((tx: any) => recordDraftLedger(tx, lg, [{ playerId: "a", round: 2, franchiseId: A }], NOW));
    assert.equal((await keeperFactsFor(d, await fresh(d, league.id), await rosterOf(d, league.id))).get("a")!.round, 2);
    await d.transaction((tx: any) => restoreLedger(tx, lg, saved, {}, NOW));
    lg = await fresh(d, league.id);
    assert.equal((await keeperFactsFor(d, lg, await rosterOf(d, league.id))).get("a")!.round, 9, `table ${table}`);
  }
});
