/**
 * Keeper customization at the cut and the rollover:
 * the ledger freezes each kept player's round and counts seasons, released players lose their entry,
 * late teams get the league's policy, the minimum fills by value, the inflation table sets the raise,
 * years limits and caps refuse a declaration, the commissioner declares after the deadline, and the
 * rollover clears frozen rounds.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftEvents } from "../../shared/models/hostedLeagues";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { applyKeeperCuts, setKeeperLedgerOverride } from "./keeperCuts";
import { launchDraft, prepareDraftStart } from "./draftLaunch";
import { cancelScheduledDraft } from "./fun/draftSchedule";
import { declareKeepers, rolloverSeason, rolloverPreview } from "./rollover";
import { readLedger, keeperCostsFor } from "./keeperLedger";
import { enterPickAt, runAutomatedDraft } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";
import { eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 1, 10, 12, 0, 0); // Feb 10 2027, before a March 1 deadline
let uniq = 8100;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };
const msg = async (p: Promise<any>) => { try { await p; return null; } catch (e: any) { return String(e?.message ?? e); } };

async function seed(db: any, settings: any, teams = 2) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Cut League", leagueType: "keeper", commissionerUserId: "c", teamCount: teams, seasonYear: 2027, inviteCode: `cut-${uniq++}`, state: "offseason", settings }).returning();
  const ids: string[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `u${i + 1}`, claimToken: `cut-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  return { league, ids };
}
const fresh = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const E = (round: number | null, kept: number, via = "draft") => ({ via, round, season: 2026, kept, keptTotal: kept, lockedRound: null, at: "2026-04-01T00:00:00Z", source: "draft" });
const ROUND = { count: 3, cost: { model: "draft_round", escalation: 1, floor: "not_keepable", undrafted: { kind: "fixed", round: 15 }, collision: "earlier" } };

test("the cut: frozen rounds and seasons kept in the ledger, released players pruned, a re-added player is a pickup", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const ledger = { a: E(9, 0), b: E(14, 1), gone: E(3, 0), back: E(6, 2) };
  const { league, ids } = await seed(d, { keepers: ROUND, draft: { rounds: 20 }, calendar: { keeperDeadline: "2027-03-01" }, keeperLedger: ledger });
  const [A] = ids;
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A, playerId: "a", slot: "bench", acquiredVia: "draft", acquiredAt: new Date("2026-04-01") },
    { leagueId: league.id, franchiseId: A, playerId: "b", slot: "bench", acquiredVia: "trade", acquiredAt: new Date("2026-07-01") },
    { leagueId: league.id, franchiseId: A, playerId: "gone", slot: "bench", acquiredVia: "draft", acquiredAt: new Date("2026-04-01") },
    { leagueId: league.id, franchiseId: A, playerId: "back", slot: "bench", acquiredVia: "waiver", acquiredAt: new Date("2026-08-01") },
  ]);
  let lg = await fresh(d, league.id);
  const costs = await keeperCostsFor(d, lg, await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)));
  assert.deepEqual(costs.get("a")!.cost, { kind: "round", round: 9, plusNext: false });
  assert.deepEqual(costs.get("b")!.cost, { kind: "round", round: 13, plusNext: false }, "traded-for player keeps his round, one earlier for the season kept");
  assert.deepEqual(costs.get("back")!.cost, { kind: "round", round: 15, plusNext: false }, "re-added on waivers after the entry: a pickup at the fixed round");
  assert.deepEqual(costs.get("back")!.nextCost, { kind: "round", round: 14, plusNext: false });
  await declareKeepers(d, lg, A, ["a", "b", "back"], NOW);
  const cut = await applyKeeperCuts(d, lg, "c", NOW, { reason: "test" });
  assert.deepEqual([cut.released, cut.kept, cut.lateFilled], [1, 3, []]);
  lg = await fresh(d, league.id);
  const led = readLedger(lg.settings);
  assert.equal(led.gone, undefined, "released players lose their entry");
  assert.deepEqual([led.a.kept, led.a.keptTotal, led.a.lockedRound, led.a.source], [1, 1, 9, "lock"]);
  assert.deepEqual([led.b.kept, led.b.lockedRound, led.b.round], [2, 13, 14], "the basis round stays; the frozen round is this draft's cost");
  assert.deepEqual([led.back.via, led.back.kept, led.back.lockedRound], ["waiver", 1, 15]);
  // Rollover clears the frozen rounds and keeps the counters.
  const r = await rolloverSeason(d, league.id, "c", {}, NOW);
  assert.equal(r.nextSeason, 2028);
  const after = readLedger((await fresh(d, league.id)).settings);
  assert.deepEqual([after.a.lockedRound, after.a.kept, after.b.kept], [null, 1, 2]);
});

test("late policy keep_top and the minimum fill by value; keep_last takes last season's keepers", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { keepers: { count: 2, min: 1, late: "keep_top" }, calendar: { keeperDeadline: "2027-03-01" }, playerValues: {} }, 3);
  const [A, B, C] = ids;
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A, playerId: "a1", slot: "bench" }, { leagueId: league.id, franchiseId: A, playerId: "a2", slot: "bench" }, { leagueId: league.id, franchiseId: A, playerId: "a3", slot: "bench" },
    { leagueId: league.id, franchiseId: B, playerId: "b1", slot: "bench" }, { leagueId: league.id, franchiseId: B, playerId: "b2", slot: "bench" },
    { leagueId: league.id, franchiseId: C, playerId: "c1", slot: "bench" }, { leagueId: league.id, franchiseId: C, playerId: "c2", slot: "bench" },
  ]);
  let lg = await fresh(d, league.id);
  await declareKeepers(d, lg, C, ["c1", "c2"], NOW); // declared in full
  // A declared nobody: keep_top fills two. B declared nobody either. (No player values in the test db: value ties, order by id.)
  const cut = await applyKeeperCuts(d, lg, "c", NOW);
  assert.deepEqual(cut.lateFilled.sort(), ["Team 1", "Team 2"]);
  assert.equal(cut.kept, 6); assert.equal(cut.released, 1);
  const rosters = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.equal(rosters.filter((r: any) => r.franchiseId === A).length, 2);
  assert.equal(rosters.filter((r: any) => r.franchiseId === B).length, 2);

  // keep_last: only last season's keepers (kept > 0 in the ledger) come back; the minimum then fills one more by value.
  const two = await seed(d, { keepers: { count: 3, min: 2, late: "keep_last" }, calendar: { keeperDeadline: "2027-03-01" }, keeperLedger: { x1: E(5, 1), x2: E(9, 0), x3: E(12, 0) } });
  const [X] = two.ids;
  await d.insert(hostedRosters).values([
    { leagueId: two.league.id, franchiseId: X, playerId: "x1", slot: "bench", acquiredVia: "draft" }, { leagueId: two.league.id, franchiseId: X, playerId: "x2", slot: "bench", acquiredVia: "draft" }, { leagueId: two.league.id, franchiseId: X, playerId: "x3", slot: "bench", acquiredVia: "draft" },
  ]);
  lg = await fresh(d, two.league.id);
  const cut2 = await applyKeeperCuts(d, lg, "c", NOW);
  assert.deepEqual(cut2.lateFilled, ["Team 1"]);
  const left = (await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, two.league.id))).map((r: any) => r.playerId).sort();
  assert.deepEqual(left, ["x1", "x2"], "x1 from last season, then one more to reach the minimum of 2");

  // keep_none with no minimum: today's behavior, everyone goes.
  const three = await seed(d, { keepers: { count: 2 }, calendar: { keeperDeadline: "2027-03-01" } });
  await d.insert(hostedRosters).values([{ leagueId: three.league.id, franchiseId: three.ids[0], playerId: "z1", slot: "bench" }]);
  const cut3 = await applyKeeperCuts(d, await fresh(d, three.league.id), "c", NOW);
  assert.deepEqual([cut3.released, cut3.kept, cut3.lateFilled], [1, 0, []]);
});

test("the inflation table sets the raise by seasons kept", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  // A cap without contracts: salaries exist, the cut still decides who stays.
  const { league, ids } = await seed(d, { keepers: { count: 3, raisePct: 10, inflation: [5, 20, 50] }, cap: { enabled: true, capAmount: 260, contracts: { enabled: false } }, calendar: { keeperDeadline: "2027-03-01" }, keeperLedger: { p0: E(5, 0), p1: E(6, 1), p9: E(7, 9) } });
  const [A] = ids;
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A, playerId: "p0", slot: "bench", acquiredVia: "draft" }, { leagueId: league.id, franchiseId: A, playerId: "p1", slot: "bench", acquiredVia: "draft" }, { leagueId: league.id, franchiseId: A, playerId: "p9", slot: "bench", acquiredVia: "draft" },
  ]);
  for (const pid of ["p0", "p1", "p9"]) await d.insert(hostedContracts).values({ leagueId: league.id, franchiseId: A, playerId: pid, salary: "100", years: 1, startSeason: 2027 });
  const lg = await fresh(d, league.id);
  await declareKeepers(d, lg, A, ["p0", "p1", "p9"], NOW);
  const cut = await applyKeeperCuts(d, lg, "c", NOW);
  assert.equal(cut.keptRaised, 3);
  const sal = Object.fromEntries((await d.select().from(hostedContracts).where(eq(hostedContracts.leagueId, league.id))).map((c: any) => [c.playerId, Number(c.salary)]));
  assert.deepEqual(sal, { p0: 105, p1: 120, p9: 150 }, "first keep +5%, second +20%, everything after +50%");
});

test("declarations: years limits, position caps and the first-round floor refuse; the commissioner declares after the deadline; the cost override", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { keepers: { ...ROUND, years: { maxConsecutive: 2 }, caps: { pitchers: 1 } }, calendar: { keeperDeadline: "2027-03-01" }, keeperLedger: { old: E(10, 2), top: E(1, 1), fine: E(8, 0), sp1: E(12, 0), sp2: E(13, 0) } });
  const [A] = ids;
  await d.execute(`INSERT INTO players (id, name, positions) VALUES ('sp1', 'Pitcher One', ARRAY['SP']), ('sp2', 'Pitcher Two', ARRAY['RP','SP']), ('fine', 'Fine Hitter', ARRAY['OF']), ('old', 'Old Hitter', ARRAY['1B']), ('top', 'Top Hitter', ARRAY['SS'])`);
  await d.insert(hostedRosters).values(["old", "top", "fine", "sp1", "sp2"].map((pid) => ({ leagueId: league.id, franchiseId: A, playerId: pid, slot: "bench", acquiredVia: "draft" })));
  let lg = await fresh(d, league.id);
  assert.match((await msg(declareKeepers(d, lg, A, ["old"], NOW)))!, /2 seasons in a row/);
  assert.match((await msg(declareKeepers(d, lg, A, ["top"], NOW)))!, /pass the first round/);
  assert.match((await msg(declareKeepers(d, lg, A, ["sp1", "sp2"], NOW)))!, /1 pitcher keeper/);
  await declareKeepers(d, lg, A, ["fine", "sp1"], NOW);
  const late = Date.UTC(2027, 2, 5);
  assert.equal(await code(declareKeepers(d, lg, A, ["fine"], late)), "keeper_deadline");
  await declareKeepers(d, lg, A, ["fine"], late, { commissioner: true });
  const flagged = (await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).filter((r: any) => r.keeper).map((r: any) => r.playerId);
  assert.deepEqual(flagged, ["fine"], "the commissioner's late declaration stands");
  // The commissioner sets a cost basis by hand: top is now a 4th-rounder kept once -> round 3, keepable again.
  await setKeeperLedgerOverride(d, lg, "top", { round: 4, kept: 1 }, "c", NOW);
  lg = await fresh(d, league.id);
  const costs = await keeperCostsFor(d, lg, await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)));
  assert.deepEqual(costs.get("top")!.cost, { kind: "round", round: 3, plusNext: false });
  assert.equal(readLedger(lg.settings).top.source, "commissioner");
  assert.equal(await code(setKeeperLedgerOverride(d, lg, "nobody", { round: 4, kept: 1 }, "c", NOW)), "not_rostered");
  assert.equal(await code(setKeeperLedgerOverride(d, lg, "top", { round: 99, kept: 1 }, "c", NOW)), "bad_request");
  const pv = await rolloverPreview(d, league.id);
  assert.equal(pv.keeperCostModel, "draft_round"); assert.equal(pv.keeperLate, "keep_none");
});

// WP4 4.7: the startup draft's cut runs when the draft starts, never when it is scheduled, so a cancelled draft releases nobody.
test("keeper cut at draft start: scheduling and cancelling release nobody; the start cuts once and seeds the keepers", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const ledger = { a: E(9, 0), b: E(14, 1), gone: E(3, 0), back: E(6, 2) };
  const { league, ids } = await seed(d, { keepers: ROUND, draft: { rounds: 20 }, calendar: { keeperDeadline: "2027-03-01" }, keeperLedger: ledger });
  const [A] = ids;
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A, playerId: "a", slot: "bench", acquiredVia: "draft", acquiredAt: new Date("2026-04-01") },
    { leagueId: league.id, franchiseId: A, playerId: "b", slot: "bench", acquiredVia: "trade", acquiredAt: new Date("2026-07-01") },
    { leagueId: league.id, franchiseId: A, playerId: "gone", slot: "bench", acquiredVia: "draft", acquiredAt: new Date("2026-04-01") },
    { leagueId: league.id, franchiseId: A, playerId: "back", slot: "bench", acquiredVia: "waiver", acquiredAt: new Date("2026-08-01") },
  ]);
  let lg = await fresh(d, league.id);
  await declareKeepers(d, lg, A, ["a", "b", "back"], NOW);
  const rosterIds = async () => (await d.select({ playerId: hostedRosters.playerId }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).map((r: any) => r.playerId).sort();
  const row = () => ({ leagueId: league.id, type: "startup", mode: "slow", rounds: 20, pickClockSeconds: 3600, draftOrder: ids, poolFilter: { kind: "unrostered", leagueId: league.id }, scheduledAt: new Date(NOW + 86_400_000) });

  // Scheduled, then cancelled: every player is still rostered and no season was cut.
  const [first] = await d.insert(hostedDrafts).values(row()).returning();
  lg = await fresh(d, league.id);
  assert.deepEqual(await rosterIds(), ["a", "b", "back", "gone"], "scheduling cuts nobody");
  await cancelScheduledDraft(d, lg, first.id, "c", NOW);
  assert.deepEqual(await rosterIds(), ["a", "b", "back", "gone"], "cancelling cuts nobody");
  lg = await fresh(d, league.id);
  assert.equal(lg.settings.keepers?.cutSeason, undefined);

  // Scheduled again and started: the cut runs now, the released player is gone, the keepers fill their rounds.
  const [second] = await d.insert(hostedDrafts).values(row()).returning();
  const started: any = await launchDraft(d, second.id, "c", NOW);
  assert.equal(started.completed, false);
  assert.deepEqual(await rosterIds(), ["a", "b", "back"], "the start released the player nobody kept");
  lg = await fresh(d, league.id);
  assert.equal(Number(lg.settings.keepers.cutSeason), 2027, "once-per-season guard stamped");
  const [dr] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, second.id));
  assert.equal(dr.status, "active");
  const keepers = await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, second.id));
  assert.deepEqual(keepers.filter((k: any) => k.madeBy === "keeper").map((k: any) => `${k.playerId}:${k.round}`).sort(), ["a:9", "b:13", "back:15"]);
  const chat = await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.ok(chat.some((c: any) => /Rostered players are off the draft board: 3 kept, 1 released\. 3 keepers fill their rounds\./.test(c.body)), chat.map((c: any) => c.body).join(" | "));
  // Another start path the same day cuts nothing more (applyKeeperCuts' guard).
  const again: any = await launchDraft(d, second.id, "c", NOW + 1000);
  assert.equal(again.alreadyActive, true);
  assert.deepEqual(await rosterIds(), ["a", "b", "back"]);
});

test("the first offline entry and Run Automated Draft start the draft the same way: the keeper cut first, and Run Automated Draft's waiting random order (DR11, DS2)", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const ledger = { a: E(9, 0), gone: E(3, 0) };
  const { league, ids } = await seed(d, { keepers: ROUND, draft: { rounds: 20 }, calendar: { keeperDeadline: "2027-03-01" }, keeperLedger: ledger });
  const [A] = ids;
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A, playerId: "a", slot: "bench", acquiredVia: "draft", acquiredAt: new Date("2026-04-01") },
    { leagueId: league.id, franchiseId: A, playerId: "gone", slot: "bench", acquiredVia: "draft", acquiredAt: new Date("2026-04-01") },
  ]);
  await declareKeepers(d, await fresh(d, league.id), A, ["a"], NOW);
  const rosterIds = async () => (await d.select({ playerId: hostedRosters.playerId }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).map((r: any) => r.playerId).sort();
  const randomDraws = async (draftId: string) => (await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draftId)))
    .filter((e: any) => e.type === "order_set" && e.payload?.method === "random").map((e: any) => e.payload.source);
  const [offline] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "offline", rounds: 20, pickClockSeconds: 3600, draftOrder: ids,
    poolFilter: { kind: "unrostered", leagueId: league.id, options: { orderDrawPending: true } } }).returning();

  // Offline, pick by pick: the first entry cuts the players nobody kept. An offline row still carrying a waiting draw
  // (made before DS2) keeps the seat order its board showed: the pick goes to the team it was entered for.
  await enterPickAt(d, { draftId: offline.id, pickNo: 1, playerId: "gone", actorUserId: "c" }, NOW);
  assert.deepEqual(await rosterIds(), ["a"], "the start released the player nobody kept");
  assert.deepEqual(await randomDraws(offline.id), [], "DS2: no draw at an offline draft's first entry");
  const [row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, offline.id));
  assert.equal(row.status, "active");
  assert.deepEqual(row.draftOrder, ids, "the seat order the board showed");

  // Run Automated Draft (the route's steps): the waiting random order is drawn before the run.
  const [auto] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "rookie", mode: "slow", rounds: 1, pickClockSeconds: 3600, draftOrder: ids,
    poolFilter: { kind: "custom", playerIds: ["x1", "x2"], options: { orderDrawPending: true } } }).returning();
  await prepareDraftStart(d, auto.id, "c", NOW);
  await runAutomatedDraft(d, auto.id, ["x1", "x2"], "c", NOW);
  assert.deepEqual(await randomDraws(auto.id), ["start"]);
  const [ran] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, auto.id));
  assert.equal(ran.status, "complete");
});
