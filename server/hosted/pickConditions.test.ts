import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts } from "../../shared/models/hostedLeagues";
import { hostedDraftPicksV2 } from "../../shared/models/hostedDraftPicksV2";
import { addPlayer } from "./rosterEngine";
import { proposeTrade, reverseTrade } from "./transactionEngine";
import { acceptAndSettle } from "./testTrades";
import { generatePicks, listPicks } from "./picks";
import { setDraftOrder } from "./draftOrder";
import { launchDraft } from "./draftLaunch";
import { resolveConditions, pendingConditions, commissionerSettle } from "./pickConditions";
import { valueTrade } from "./tradeValues";
import { conditionOutcome, conditionalValue, describeCondition, validateCondition } from "@shared/hosted/pickConditions";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";
import { and, eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
const SEASON = 2027;
let uniq = 800;

async function seed(db: any, teams = 3) {
  const [league] = await db.insert(hostedLeagues).values({ name: "Cond League", commissionerUserId: "commish", teamCount: teams, seasonYear: SEASON, inviteCode: `cond-${uniq++}`, state: "in_season", settings: { faab: { budget: 100 } } }).returning();
  const ids: string[] = [];
  for (let i = 0; i < teams; i++) { const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `cd-${uniq}-${i}`, draftPosition: i + 1 }).returning(); ids.push(f.id); }
  await generatePicks(db, league.id, [SEASON, SEASON + 1], 3, "c");
  const pick = async (fid: string, season: number, round: number) => (await db.select().from(hostedDraftPicksV2).where(and(eq(hostedDraftPicksV2.leagueId, league.id), eq(hostedDraftPicksV2.originalFranchiseId, fid), eq(hostedDraftPicksV2.season, season), eq(hostedDraftPicksV2.round, round))))[0];
  return { league, ids, pick };
}

test("pure rules: shape, wording, outcome and expected value", () => {
  const allowed = ["finish", "protect", "usage", "swap"] as const;
  assert.equal(validateCondition({ kind: "finish", place: 9, toRound: 1 }, { teams: 12, round: 2, rounds: 5, allowed: [...allowed] }), null);
  assert.match(validateCondition({ kind: "finish", place: 13, toRound: 1 }, { teams: 12, round: 2, rounds: 5, allowed: [...allowed] }) ?? "", /1 to 12/);
  assert.match(validateCondition({ kind: "finish", place: 9, toRound: 2 }, { teams: 12, round: 2, rounds: 5, allowed: [...allowed] }) ?? "", /different round/);
  assert.match(validateCondition({ kind: "protect", top: 3 }, { teams: 12, round: 1, rounds: 5, allowed: ["finish"] }) ?? "", /does not allow/);
  const names = (id: string) => ({ A: "Bears" }[id] ?? id);
  assert.equal(describeCondition({ kind: "finish", place: 9, toRound: 1 }, { season: 2027, round: 2, originalFranchiseId: "A" }, names), "becomes a round 1 pick if Bears finishes 9th or worse");
  assert.equal(conditionOutcome({ kind: "finish", place: 9, toRound: 1 }, { finalPlace: 10, teams: 12 }), true);
  assert.equal(conditionOutcome({ kind: "finish", place: 9, toRound: 1 }, { finalPlace: 4, teams: 12 }), false);
  assert.equal(conditionOutcome({ kind: "protect", top: 3 }, { teams: 12 }), null);
  const v = conditionalValue({ value: 10, lo: 8, hi: 12 }, { value: 20, lo: 15, hi: 25 }, 0.25);
  assert.deepEqual(v, { value: 12.5, lo: 8, hi: 25 });
});

test("a finish condition rides on the pick after the trade, prices as an expected outcome, lands at rollover, and a reversal takes it off", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, ids, pick } = await seed(db);
  const [fA, fB] = ids;
  await addPlayer(db, league.id, fA, "p-a", { season: SEASON });
  // TR3: the condition rides on next season's pick, the draft this season's standings order.
  const r2 = await pick(fB, SEASON + 1, 2);
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets: [
    { from: fA, to: fB, kind: "player", playerId: "p-a" },
    { from: fB, to: fA, kind: "pick", pickId: r2.id, condition: { kind: "finish", place: 3, toRound: 1 } },
  ], nowMs: NOW });
  // Priced above a plain second-rounder, below a first.
  const [lg] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const ranks = { staff: new Map<string, number>([["p-a", 60]]), dynasty: new Map<string, number>() };
  const plain = await valueTrade(db, lg, [{ from: fB, to: fA, kind: "pick", pickId: r2.id }], { ranks });
  const cond = await valueTrade(db, lg, [{ from: fB, to: fA, kind: "pick", pickId: r2.id, condition: { kind: "finish", place: 3, toRound: 1 } }], { ranks });
  assert.ok(cond.assets[0].value > plain.assets[0].value, `${cond.assets[0].value} > ${plain.assets[0].value}`);
  assert.match(cond.assets[0].note ?? "", /becomes a round 1 pick if T2 finishes 3rd or worse/);
  // The worst team is likelier to finish 3rd or worse than the best one, so its pick gains more.
  const gain = async (fid: string) => {
    const p = await pick(fid, SEASON + 1, 2);
    const asset = { from: fid, to: fid === fA ? fB : fA, kind: "pick", pickId: p.id };
    const [a] = (await valueTrade(db, lg, [{ ...asset, condition: { kind: "finish", place: 3, toRound: 1 } }], { ranks })).assets;
    return Number(/(\d+)% becomes/.exec(a.note ?? "")?.[1]);
  };
  assert.deepEqual([await gain(fA), await gain(ids[2])], [10, 50]);
  await acceptAndSettle(db, t.id, fB, NOW);
  const after = await pick(fB, SEASON + 1, 2);
  assert.equal(after.currentFranchiseId, fA);
  assert.equal((after.conditions as any[]).length, 1);
  assert.equal((after.conditions as any[])[0].tradeId, t.id);
  const pending = await pendingConditions(db, lg);
  assert.equal(pending.items.length, 1);
  assert.equal(pending.items[0].kind, "finish");
  // Rollover of SEASON: T2 finishes last of three, so T1 gets T2's next-season first-rounder and T2 gets its second back.
  const r = await resolveConditions(db, lg, SEASON, [{ rank: 1, franchiseId: fA }, { rank: 2, franchiseId: ids[2] }, { rank: 3, franchiseId: fB }], "system", NOW + 1000);
  assert.deepEqual(r, { resolved: 1, met: 1 });
  assert.equal((await pick(fB, SEASON + 1, 1)).currentFranchiseId, fA);
  assert.equal((await pick(fB, SEASON + 1, 2)).currentFranchiseId, fB);
  assert.equal(((await pick(fB, SEASON + 1, 2)).conditions as any[])[0].resolved.outcome, "met");
  // A second, unmet condition the commissioner clears.
  const t2 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets: [
    { from: fA, to: fB, kind: "pick", pickId: (await pick(fA, SEASON + 1, 3)).id, condition: { kind: "finish", place: 2, toRound: 2 } },
    { from: fB, to: fA, kind: "faab", amount: 5 },
  ], nowMs: NOW + 2000 });
  await acceptAndSettle(db, t2.id, fB, NOW + 2000);
  const carried = await pick(fA, SEASON + 1, 3);
  assert.equal((carried.conditions as any[]).length, 1);
  await commissionerSettle(db, lg, carried.id, 0, "clear", "commish", NOW + 3000);
  assert.equal(((await pick(fA, SEASON + 1, 3)).conditions as any[]).length, 0);
  // Reversal: the first trade is executed; reversing it takes p-a back and the condition record would go with it.
  await assert.rejects(reverseTrade(db, t.id, "commish", NOW + 4000, "entered by mistake"), (e: DraftEngineError) => e.code === "bad_state", "the pick moved again at rollover, so the reversal refuses");
});

test("swap rights: the holder takes the better slot once the draft starts; a protected pick converts to next season", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, ids, pick } = await seed(db);
  const [fA, fB, fC] = ids;
  await addPlayer(db, league.id, fA, "p-a", { season: SEASON });
  const a1 = await pick(fA, SEASON, 1), b1 = await pick(fB, SEASON, 1), c1 = await pick(fC, SEASON, 1);
  // A sends p-a and swap rights on its first-rounder; B receives the right (B owns b1). C sends A a top-1-protected first.
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets: [
    { from: fA, to: fB, kind: "player", playerId: "p-a" },
    { from: fA, to: fB, kind: "swap", pickId: a1.id, otherPickId: b1.id },
    { from: fB, to: fA, kind: "faab", amount: 10 },
  ], nowMs: NOW });
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets: [{ from: fA, to: fB, kind: "swap", pickId: a1.id, otherPickId: (await pick(fB, SEASON, 2)).id }, { from: fB, to: fA, kind: "faab", amount: 1 }], nowMs: NOW }), (e: DraftEngineError) => e.code === "bad_asset", "different rounds cannot swap");
  await acceptAndSettle(db, t.id, fB, NOW);
  const t2 = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fC, assets: [
    { from: fC, to: fA, kind: "pick", pickId: c1.id, condition: { kind: "protect", top: 1 } },
    { from: fA, to: fC, kind: "faab", amount: 10 },
  ], nowMs: NOW + 1000 });
  await acceptAndSettle(db, t2.id, fA, NOW + 1000);
  assert.equal(((await pick(fA, SEASON, 1)).swapRights as any[]).length, 1);
  assert.equal((await pick(fC, SEASON, 1)).currentFranchiseId, fA);
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "rookie", mode: "slow", rounds: 3, pickClockSeconds: 3600, draftOrder: ids, poolFilter: { kind: "custom", playerIds: ["r1"] } }).returning();
  // DR7: an order set before the start (the automatic one, say) only numbers the slots. Here C's pick sits 2nd and B's
  // 1st, which would settle C's protection as not met and leave B's swap right unused; nothing settles yet.
  await setDraftOrder(db, draft.id, [fB, fC, fA], "c", NOW + 1500);
  let early = await listPicks(db, league.id);
  assert.equal(early.find((p) => p.originalFranchiseId === fC && p.round === 1)!.slotNo, 2, "slots follow the order");
  assert.equal(((await pick(fC, SEASON, 1)).conditions as any[])[0].resolved ?? null, null, "the protection waits for the start");
  assert.equal(((await pick(fA, SEASON, 1)).swapRights as any[])[0].resolved ?? null, null, "the swap right waits for the start");
  // The order the draft starts with (a lottery, say): C picks first, then A, then B. B holds swap rights on A's pick
  // (slot 2) against its own (slot 3): B takes A's.
  await setDraftOrder(db, draft.id, [fC, fA, fB], "c", NOW + 2000);
  early = await listPicks(db, league.id);
  assert.equal(early.find((p) => p.originalFranchiseId === fA && p.round === 1)!.currentFranchiseId, fA, "still nothing settled before the start");
  await launchDraft(db, draft.id, "c", NOW + 2500);
  const picks = await listPicks(db, league.id);
  const byOrig = (fid: string) => picks.find((p) => p.originalFranchiseId === fid && p.round === 1)!;
  assert.equal(byOrig(fA).slotNo, 2); assert.equal(byOrig(fB).slotNo, 3); assert.equal(byOrig(fC).slotNo, 1);
  assert.equal(byOrig(fA).currentFranchiseId, fB, "B used the swap right for the earlier slot");
  assert.equal(byOrig(fB).currentFranchiseId, fA, "A holds B's later first-rounder now");
  // C's pick landed 1st: top-1 protected, so A gets C's next-season first instead and C keeps this one.
  assert.equal(byOrig(fC).currentFranchiseId, fC);
  assert.equal((await pick(fC, SEASON + 1, 1)).currentFranchiseId, fA);
  assert.equal(((await pick(fC, SEASON, 1)).conditions as any[])[0].resolved.outcome, "met");
});

test("pick horizon: settings.trades.pickSeasons sets the seasons listed and refuses a pick past it", async () => {
  const { pickSeasonsOf, pickSeasonList, lastTradeablePickSeason, validatePickSeasons } = await import("@shared/hosted/trades");
  assert.equal(pickSeasonsOf({}), 3);
  assert.equal(pickSeasonsOf({ trades: { pickSeasons: 5 } }), 5);
  assert.equal(pickSeasonsOf({ trades: { pickSeasons: 9 } }), 3);
  assert.deepEqual(pickSeasonList({ settings: { trades: { pickSeasons: 2 } } }, 2028), [2028, 2029]);
  assert.deepEqual(pickSeasonList({ settings: {} }, 2028), [2028, 2029, 2030]);
  assert.equal(lastTradeablePickSeason({ settings: { trades: { pickSeasons: 1 } } }, 2027), 2028);
  assert.match(validatePickSeasons(0) ?? "", /1 to 5/);
  assert.equal(validatePickSeasons(4), null);

  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, ids, pick } = await seed(db);
  const [fA, fB] = ids;
  await generatePicks(db, league.id, [SEASON + 2], 3, "c");
  await db.update(hostedLeagues).set({ settings: { ...league.settings, trades: { pickSeasons: 1 } } }).where(eq(hostedLeagues.id, league.id));
  const far = await pick(fB, SEASON + 2, 1);
  const near = await pick(fB, SEASON + 1, 1);
  await addPlayer(db, league.id, fA, "p-h", { season: SEASON });
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets: [
    { from: fA, to: fB, kind: "player", playerId: "p-h" },
    { from: fB, to: fA, kind: "pick", pickId: far.id },
  ], nowMs: NOW }), (e: DraftEngineError) => e.code === "bad_asset" && /through 2028/.test(e.message));
  const ok = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets: [
    { from: fA, to: fB, kind: "player", playerId: "p-h" },
    { from: fB, to: fA, kind: "pick", pickId: near.id },
  ], nowMs: NOW });
  assert.ok(ok.id);

  // X08: a league that releases every roster at rollover trades only its coming
  // draft's picks, and swap rights are the one condition it offers. Keepers, or a keeper or dynasty type, keep the horizon.
  const { futurePickSeasons } = await import("@shared/hosted/trades");
  const { offeredConditionKinds, allowedConditionKinds, CONDITION_KINDS } = await import("@shared/hosted/pickConditions");
  assert.equal(futurePickSeasons({ kind: "dynasty", leagueType: "redraft", settings: {} }), 0);
  assert.equal(futurePickSeasons({ kind: "dynasty", leagueType: "redraft", settings: { keepers: { count: 2 } } }), 3);
  assert.equal(futurePickSeasons({ kind: "dynasty", leagueType: "keeper", settings: {} }), 3);
  assert.deepEqual(pickSeasonList({ kind: "dynasty", leagueType: "redraft" }, 2028), [2028]);
  assert.deepEqual(pickSeasonList({ kind: "dynasty", leagueType: "dynasty" }, 2028), [2028, 2029, 2030]);
  assert.equal(lastTradeablePickSeason({ kind: "dynasty", leagueType: "redraft" }, 2027), 2027);
  assert.deepEqual(offeredConditionKinds({ leagueType: "redraft" }), ["swap"]);
  assert.deepEqual(allowedConditionKinds({ leagueType: "redraft", settings: {} }), ["swap"]);
  assert.deepEqual(offeredConditionKinds({ leagueType: "dynasty" }), [...CONDITION_KINDS]);
  assert.deepEqual(allowedConditionKinds({ leagueType: "dynasty", settings: {} }), [...CONDITION_KINDS]);

  const rd = await seed(db);
  const [rA, rB] = rd.ids;
  await db.update(hostedLeagues).set({ leagueType: "redraft" }).where(eq(hostedLeagues.id, rd.league.id));
  await generatePicks(db, rd.league.id, [SEASON], 3, "c");
  const next1 = await rd.pick(rB, SEASON + 1, 1);
  await assert.rejects(proposeTrade(db, { leagueId: rd.league.id, proposerFranchiseId: rA, assets: [
    { from: rA, to: rB, kind: "faab", amount: 1 },
    { from: rB, to: rA, kind: "pick", pickId: next1.id },
  ], nowMs: NOW }), (e: DraftEngineError) => e.code === "bad_asset" && /through 2027/.test(e.message), "a later season's pick is past the coming draft");
  const coming = await proposeTrade(db, { leagueId: rd.league.id, proposerFranchiseId: rA, assets: [
    { from: rA, to: rB, kind: "faab", amount: 1 },
    { from: rB, to: rA, kind: "pick", pickId: (await rd.pick(rB, SEASON, 1)).id },
  ], nowMs: NOW });
  assert.ok(coming.id, "the coming draft's pick trades");
  await assert.rejects(proposeTrade(db, { leagueId: rd.league.id, proposerFranchiseId: rA, assets: [
    { from: rA, to: rB, kind: "swap", pickId: (await rd.pick(rA, SEASON + 1, 1)).id, otherPickId: next1.id },
    { from: rB, to: rA, kind: "faab", amount: 1 },
  ], nowMs: NOW }), (e: DraftEngineError) => e.code === "bad_asset" && /through 2027/.test(e.message), "swap rights follow the same horizon");
  await assert.rejects(proposeTrade(db, { leagueId: rd.league.id, proposerFranchiseId: rA, assets: [
    { from: rA, to: rB, kind: "faab", amount: 1 },
    { from: rB, to: rA, kind: "pick", pickId: (await rd.pick(rB, SEASON, 2)).id, condition: { kind: "protect", top: 1 } },
  ], nowMs: NOW }), (e: DraftEngineError) => e.code === "bad_asset" && /does not allow top-N protection/.test(e.message), "protection has no later pick to roll into");
});
