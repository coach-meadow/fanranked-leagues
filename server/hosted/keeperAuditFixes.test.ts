/** *   KE1  a keeper in his last allowed season is seated at the round the cut froze (the cut already counted him);
 *   KE2  a kept player's round escalates in a straight line from the round he was drafted in (14, 13, 12, 11);
 *   KE3  a dropped player picked up by another team starts over as a pickup, so a later trade carries no old record;
 *   KE6  a trade clears the keeper flag, and the lock trims a declared set that breaks the rules;
 *   KE9  the nightly cut skips a keeper deadline from a season already under way;
 *   KE14 the cut prices pick costs for the scheduled draft's length;
 *   KE16 a free agent added after the cut is not seated as a keeper.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq, asc, and } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { startDraft } from "./draftEngine";
import { addPlayer } from "./rosterEngine";
import { keeperCostsFor, keeperFactsFor, lockLedger, recordDraftLedger } from "./keeperLedger";
import { proposeTrade, acceptTrade, processTradeWindows } from "./transactionEngine";
import { applyKeeperCuts, runKeeperDeadlineCuts, pastSeasonDeadline } from "./keeperCuts";
import { runWithClock } from "../lib/clock";
import { resetSchemaProbe } from "./schemaProbe";
import { heldAtCut } from "@shared/hosted/keeperCost";

const NOW = Date.UTC(2027, 2, 10, 16, 0, 0);
const KE6_NOW = Date.UTC(2027, 0, 12, 16, 0, 0); // January, before the March 1 deadline
let uniq = 21100;
const MODES = [{ name: "jsonb", keeperLedger: false }, { name: "table", keeperLedger: true }] as const;

async function seed(db: any, settings: any, opts: { teams?: number; rounds?: number; state?: string } = {}) {
  resetSchemaProbe();
  const teams = opts.teams ?? 2;
  const [league] = await db.insert(hostedLeagues).values({ name: "Audit Keepers", leagueType: "keeper", commissionerUserId: "c", teamCount: teams, seasonYear: 2027, inviteCode: `kaf-${uniq++}`, state: opts.state ?? "predraft", settings }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `kaf-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", rounds: opts.rounds ?? 6, pickClockSeconds: 3600, draftOrder: franchises.map((f) => f.id), poolFilter: { kind: "universe" } }).returning();
  return { league, franchises, draft };
}
const fresh = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const rosterOf = (db: any, id: string) => db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, id));
const COST = (extra: any = {}) => ({ model: "draft_round", escalation: 1, floor: "not_keepable", undrafted: { kind: "fixed", round: 6 }, collision: "earlier", ...extra });
// A ledger entry as the cut leaves it: seasons kept already counting this season, the round frozen for this draft.
const locked = (round: number, kept: number, lockedRound: number) => ({ via: "draft", round, season: 2026, kept, keptTotal: kept, lockedRound, at: "2027-03-01T00:00:00Z", source: "lock" });

for (const mode of MODES) {
  test(`KE1 (${mode.name}): a keeper in his last allowed season fills the round the cut froze; Round 1 + next spends no extra pick when the cut charged round 1`, async () => {
    const { db } = await createTestDb({ keeperLedger: mode.keeperLedger });
    const d: any = db;
    // Most Seasons in a Row 1: "last" was kept for the first time at this cut (kept 0 -> 1), round 5 frozen.
    const { league, franchises, draft } = await seed(d, { keepers: { count: 2, cutSeason: 2027, years: { maxConsecutive: 1 }, cost: COST() }, keeperLedger: { last: locked(5, 1, 5) } });
    await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: franchises[0].id, playerId: "last", slot: "bench", keeper: false, acquiredVia: "draft", acquiredAt: new Date("2026-04-01") }]);
    const costs = await keeperCostsFor(d, await fresh(d, league.id), await rosterOf(d, league.id));
    assert.deepEqual(costs.get("last")!.cost, { kind: "round", round: 5, plusNext: false }, "this draft: the frozen round, not Not Keepable");
    assert.equal(costs.get("last")!.nextCost.kind, "not_keepable", "next year he has used his one season");
    await startDraft(d, draft.id, NOW);
    const sels = await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id));
    assert.deepEqual(sels.map((s: any) => [s.playerId, s.round, s.madeBy]), [["last", 5, "keeper"]], "he costs his round-5 pick");

    // Round 1 + next: a round-1 player kept for the first time costs round 1 alone.
    const one = await seed(d, { keepers: { count: 2, cutSeason: 2027, cost: COST({ floor: "round_one_plus_next" }) }, keeperLedger: { ace: locked(1, 1, 1) } });
    await d.insert(hostedRosters).values([{ leagueId: one.league.id, franchiseId: one.franchises[0].id, playerId: "ace", slot: "bench", keeper: false, acquiredVia: "draft", acquiredAt: new Date("2026-04-01") }]);
    await startDraft(d, one.draft.id, NOW);
    const aceSels = await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, one.draft.id)).orderBy(asc(hostedDraftSelections.pickNo));
    assert.deepEqual(aceSels.map((s: any) => [s.playerId, s.round]), [["ace", 1]], "no forfeited round 2");
  });

  test(`KE2 (${mode.name}): a 14th-round pick costs 14, 13, 12, then 11 over four keeps`, async () => {
    const { db } = await createTestDb({ keeperLedger: mode.keeperLedger });
    const d: any = db;
    const { league, franchises } = await seed(d, { keepers: { count: 2, cost: COST({ undrafted: { kind: "fixed", round: 20 } }) }, draft: { rounds: 20 } }, { rounds: 20 });
    const A = franchises[0].id;
    await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A, playerId: "p", slot: "bench", acquiredVia: "draft", acquiredAt: new Date("2026-03-20") }]);
    await recordDraftLedger(d, await fresh(d, league.id), [{ playerId: "p", round: 14, madeBy: "user", franchiseId: A }], Date.UTC(2026, 2, 21));
    const charged: number[] = [];
    for (let i = 0; i < 4; i++) {
      const lg = await fresh(d, league.id);
      const rows = await rosterOf(d, league.id);
      const facts = await keeperFactsFor(d, lg, rows);
      const cost = (await keeperCostsFor(d, lg, rows)).get("p")!.cost;
      assert.equal(cost.kind, "round");
      const round = (cost as any).round as number;
      charged.push(round);
      // The cut freezes the round, then the keeper draft seats him in it.
      await lockLedger(d, lg, [{ playerId: "p", facts: facts.get("p")!, cost }], ["p"], Date.UTC(2027 + i, 2, 2));
      await recordDraftLedger(d, await fresh(d, league.id), [{ playerId: "p", round, madeBy: "keeper", franchiseId: A }], Date.UTC(2027 + i, 2, 20));
    }
    assert.deepEqual(charged, [14, 13, 12, 11]);
  });

  test(`KE3 (${mode.name}): a player dropped, picked up and then traded reaches the new team as a pickup`, async () => {
    const { db } = await createTestDb({ keeperLedger: mode.keeperLedger });
    const d: any = db;
    const { league, franchises } = await seed(d, { keepers: { count: 2, cost: COST() }, draft: { rounds: 6 }, keeperLedger: { p: { via: "draft", round: 3, season: 2026, kept: 2, keptTotal: 2, lockedRound: null, at: "2026-04-01T00:00:00Z", source: "draft", price: 40 } } }, { teams: 3, state: "in_season" });
    const [A, B, C] = franchises.map((f) => f.id);
    await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A, playerId: "p", slot: "bench", acquiredVia: "draft", acquiredAt: new Date("2026-03-20") }]);
    let facts = await keeperFactsFor(d, await fresh(d, league.id), await rosterOf(d, league.id));
    assert.deepEqual([facts.get("p")!.round, facts.get("p")!.kept], [3, 2], "team A's own record");
    // A drops him; B picks him up (the commissioner seats him so no waiver window applies).
    await d.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p")));
    await addPlayer(d, league.id, B, "p", { season: 2027, via: "waiver", byCommissioner: true, actorUserId: "c" });
    // B trades him to C: the trade rewrites the row as a trade, as executeTradeTx does.
    await d.update(hostedRosters).set({ franchiseId: C, acquiredVia: "trade", acquiredAt: new Date(Date.now() + 120_000) }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p")));
    const lg = await fresh(d, league.id);
    facts = await keeperFactsFor(d, lg, await rosterOf(d, league.id));
    assert.deepEqual([facts.get("p")!.via, facts.get("p")!.round, facts.get("p")!.kept], ["pickup", null, 0], "C sees a pickup, not A's round and seasons");
    assert.deepEqual((await keeperCostsFor(d, lg, await rosterOf(d, league.id))).get("p")!.cost, { kind: "round", round: 6, plusNext: false }, "the pickup round");
  });
}

test("KE6: a traded player arrives undeclared, and the lock trims a team over the keeper count", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises } = await seed(d, { keepers: { count: 2 }, trades: { review: "none" }, calendar: { keeperDeadline: "2027-03-01" } }, { state: "offseason" });
  const [A, B] = franchises.map((f) => f.id);
  const row = (franchiseId: string, playerId: string, keeper: boolean, at: string) => ({ leagueId: league.id, franchiseId, playerId, slot: "bench", keeper, acquiredVia: "draft", acquiredAt: new Date(at) });
  await d.insert(hostedRosters).values([row(A, "x", true, "2026-04-01"), row(A, "a2", true, "2026-04-02"), row(B, "b1", true, "2026-04-01"), row(B, "b2", true, "2026-04-02"), row(B, "b3", false, "2026-04-03")]);
  const t = await runWithClock(KE6_NOW, () => proposeTrade(d, { leagueId: league.id, proposerFranchiseId: A, assets: [{ from: A, to: B, kind: "player", playerId: "x" }, { from: B, to: A, kind: "player", playerId: "b3" }] as any, nowMs: KE6_NOW } as any));
  await runWithClock(KE6_NOW + 1000, () => acceptTrade(d, t.id, B, KE6_NOW + 1000));
  await runWithClock(KE6_NOW + 86_400_000, () => processTradeWindows(d, league.id, KE6_NOW + 86_400_000));
  const flags = new Map<string, any>((await rosterOf(d, league.id)).map((r: any) => [r.playerId, r]));
  assert.equal(flags.get("x").franchiseId, B, "the trade went through");
  assert.equal(flags.get("x").keeper, false, "the receiving team never declared him");
  assert.equal(flags.get("b3").keeper, false);

  // The commissioner lowers the count to 1 after both teams declared 2: each team keeps one at the lock.
  const lg = await fresh(d, league.id);
  await d.update(hostedLeagues).set({ settings: { ...lg.settings, keepers: { count: 1 } } }).where(eq(hostedLeagues.id, league.id));
  await d.update(hostedRosters).set({ keeper: true }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "b3")));
  const cut = await applyKeeperCuts(d, await fresh(d, league.id), "c", KE6_NOW + 2 * 86_400_000, { reason: "test" });
  const left = await rosterOf(d, league.id);
  assert.deepEqual([A, B].map((fid) => left.filter((r: any) => r.franchiseId === fid).length), [1, 1], "one keeper per team");
  assert.equal(cut.kept, 2);
});

test("KE9: turning keepers on after the season, before the rollover, cuts nobody that night; a deadline before this season's Opening Day still cuts", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  // The 2026 season is over; the league is still in 2026 (offseason) and the commissioner just set Keepers per Team.
  const NOV = Date.UTC(2026, 10, 20, 12, 0, 0);
  const { league, franchises } = await seed(d, { keepers: { count: 2 } }, { state: "offseason" });
  await d.update(hostedLeagues).set({ seasonYear: 2026 }).where(eq(hostedLeagues.id, league.id));
  await d.insert(hostedRosters).values([1, 2, 3].map((i) => ({ leagueId: league.id, franchiseId: franchises[0].id, playerId: `n${i}`, slot: "bench", acquiredVia: "draft", acquiredAt: new Date("2026-03-10") })));
  const r = await runKeeperDeadlineCuts(d, NOV);
  assert.equal(r.cut, 0, "the 2026 deadline (Mar 1) is a past season's");
  assert.equal((await rosterOf(d, league.id)).length, 3, "nobody released");
  assert.equal(pastSeasonDeadline({ deadline: "2026-03-01", openingDay: "2026-03-25" }, "2026-11-20"), true);
  assert.equal(pastSeasonDeadline({ deadline: "2027-03-01", openingDay: "2027-03-25" }, "2027-03-02"), false, "after the rollover the deadline is next season's");
  assert.equal(pastSeasonDeadline({ deadline: "2027-04-05", openingDay: "2027-03-25" }, "2027-04-06"), false, "a deadline set after Opening Day is the commissioner's choice");

  // After the rollover (2027, predraft), the day after the March 1 deadline cuts as before.
  const next = await seed(d, { keepers: { count: 2 }, calendar: { keeperDeadline: "2027-03-01" } }, { state: "predraft" });
  await d.insert(hostedRosters).values([1, 2, 3].map((i) => ({ leagueId: next.league.id, franchiseId: next.franchises[0].id, playerId: `m${i}`, slot: "bench", acquiredVia: "draft", acquiredAt: new Date("2026-03-10") })));
  // KE1: the team saved an empty list on purpose; a team nobody saved for would hold the lock (keeperHold.test.ts).
  await d.update(hostedLeagues).set({ settings: { keepers: { count: 2, savedTeams: { [next.franchises[0].id]: 2027 } }, calendar: { keeperDeadline: "2027-03-01" } } }).where(eq(hostedLeagues.id, next.league.id));
  const r2 = await runKeeperDeadlineCuts(d, Date.UTC(2027, 2, 2, 12, 0, 0));
  assert.ok(r2.cut >= 1, "the 2027 deadline cuts");
  assert.equal((await rosterOf(d, next.league.id)).length, 0, "keep none: a team that saved nobody keeps nobody");
});

for (const mode of MODES) {
  test(`KE14 (${mode.name}): the cut prices pick costs for the scheduled draft's length, not 23 rounds`, async () => {
    const { db } = await createTestDb({ keeperLedger: mode.keeperLedger });
    const d: any = db;
    const { league, franchises } = await seed(d, { keepers: { count: 2, cost: COST({ escalation: 0, undrafted: { kind: "last_round" } }) }, calendar: { keeperDeadline: "2027-03-01" }, keeperLedger: { late: { via: "draft", round: 26, season: 2026, kept: 0, keptTotal: 0, lockedRound: null, at: "2026-04-01T00:00:00Z", source: "draft" } } }, { rounds: 28, state: "predraft" });
    const A = franchises[0].id;
    await d.insert(hostedRosters).values([
      { leagueId: league.id, franchiseId: A, playerId: "late", slot: "bench", keeper: true, acquiredVia: "draft", acquiredAt: new Date("2026-03-20") },
      { leagueId: league.id, franchiseId: A, playerId: "fa", slot: "bench", keeper: true, acquiredVia: "free_agent", acquiredAt: new Date("2026-06-20") },
    ]);
    const before = await keeperCostsFor(d, await fresh(d, league.id), await rosterOf(d, league.id));
    assert.deepEqual(before.get("late")!.cost, { kind: "round", round: 26, plusNext: false }, "the desk reads the scheduled draft too");
    await applyKeeperCuts(d, await fresh(d, league.id), "c", KE6_NOW, { reason: "test" });
    const costs = await keeperCostsFor(d, await fresh(d, league.id), await rosterOf(d, league.id));
    assert.deepEqual([costs.get("late")!.facts.lockedRound, costs.get("fa")!.facts.lockedRound], [26, 28], "round 26 stays 26; a pickup costs the last of 28 rounds");
  });
}

test("KE16: a free agent added between the cut and the draft is not seated as a keeper; a player traded since the cut still is", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises, draft } = await seed(d, { keepers: { count: 2, cutSeason: 2027, cutAt: "2027-03-02T05:00:00.000Z", cost: COST() }, keeperLedger: { k: locked(3, 1, 3), t: locked(4, 1, 4) } });
  const [A, B] = franchises.map((f) => f.id);
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A, playerId: "k", slot: "bench", keeper: false, acquiredVia: "draft", acquiredAt: new Date("2026-03-20") },
    { leagueId: league.id, franchiseId: B, playerId: "t", slot: "bench", keeper: false, acquiredVia: "trade", acquiredAt: new Date("2027-03-05") },
    { leagueId: league.id, franchiseId: A, playerId: "fa", slot: "bench", keeper: false, acquiredVia: "free_agent", acquiredAt: new Date("2027-03-06") },
  ]);
  await startDraft(d, draft.id, NOW);
  const sels = await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id)).orderBy(asc(hostedDraftSelections.pickNo));
  assert.deepEqual(sels.map((s: any) => [s.playerId, s.round]).sort(), [["k", 3], ["t", 4]]);
  assert.equal(heldAtCut({ acquiredVia: "commissioner", acquiredAt: "2027-03-06T00:00:00Z" }, "2027-03-02T05:00:00.000Z"), false);
  assert.equal(heldAtCut({ acquiredVia: "waiver", acquiredAt: "2027-02-20T00:00:00Z" }, "2027-03-02T05:00:00.000Z"), true, "added before the cut and kept");
});
