/**
 * Reversal at Any Round (Fantrax parity, Nov 6 2026): the rule, the third-round column that stays as it is, and the
 * places that compute draft order from a draft row: the board, the pick rows, traded picks, keeper seats and the room.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, asc, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { startDraft, applyPick, ownerForPick, pickNoInRound, picksHeldByRound, pickOwnersFor, swapDraftSeats } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import { listPicks } from "./picks";
import { createDraftForLeague } from "./draftSetup";
import { updateDraftSetup } from "./draftOrder";
import { resetSchemaProbe } from "./schemaProbe";
import { franchiseForDraftPick, franchiseForPick, isReverseRound, normalizeDraftOptions, orderLineOf, reversalRoundChoices, reversalRoundOf, reversalText, roomOrderOf, storedReversal, validateDraftOptions } from "@shared/hosted/draftMath";
import { reversalOrder, teamOnClock } from "@shared/mockDraft/order";
import { draftRuleLine, draftRuleRows } from "@shared/hosted/rulesSummary";
import { draftRequestOf, defaultDraftPlan, minorsDraftRequestOf, planReversalRound } from "@shared/hosted/setup";
import { funFormatProblem } from "@shared/hosted/funDraftClock";

const NOW = Date.UTC(2027, 2, 10, 16, 0, 0);
const ORDER = ["A", "B", "C", "D"];
let uniq = 7100;
const code = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };
const directions = (reversal: number | boolean | null, rounds: number) => Array.from({ length: rounds }, (_, i) => (isReverseRound(i + 1, reversal) ? "R" : "F")).join("");

async function seed(db: any, opts: { settings?: any; rounds?: number; trr?: boolean; options?: any; picks?: boolean } = {}) {
  resetSchemaProbe();
  const rounds = opts.rounds ?? 6;
  const [league] = await db.insert(hostedLeagues).values({ name: "Reversal", leagueType: "keeper", commissionerUserId: "c", teamCount: 4, seasonYear: 2027, inviteCode: `rv-${uniq++}`, state: "predraft", settings: opts.settings ?? {} }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < 4; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `rv-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", rounds, thirdRoundReversal: !!opts.trr, pickClockSeconds: 3600, draftOrder: franchises.map((f) => f.id), poolFilter: { kind: "universe", ...(opts.options ? { options: opts.options } : {}) } }).returning();
  if (opts.picks) for (const f of franchises) for (let r = 1; r <= rounds; r++) await db.insert(hostedDraftPicks).values({ leagueId: league.id, season: 2027, round: r, originalFranchiseId: f.id, currentFranchiseId: f.id });
  return { league, franchises, ids: franchises.map((f) => f.id as string), draft };
}

test("the reversal round repeats the direction of the round before it, then the snake goes on", () => {
  assert.equal(directions(null, 8), "FRFRFRFR", "no reversal is a plain snake");
  assert.equal(directions(false, 8), "FRFRFRFR");
  assert.equal(directions(true, 8), "FRRFRFRF", "true is the third round, the rule it always was");
  assert.equal(directions(3, 8), "FRRFRFRF");
  assert.equal(directions(2, 6), "FFRFRF", "round 2 repeats round 1");
  assert.equal(directions(5, 8), "FRFRRFRF", "round 5 repeats round 4");
  assert.equal(directions(8, 8), "FRFRFRFF", "the last round may be the one");
});

test("a third-round reversal row keeps reading as round 3 with no data change; off by default", () => {
  assert.equal(reversalRoundOf({ thirdRoundReversal: true, poolFilter: { kind: "universe" } }), 3);
  assert.equal(reversalRoundOf({ thirdRoundReversal: false, poolFilter: { kind: "universe" } }), null);
  assert.equal(reversalRoundOf({}), null);
  assert.equal(roomOrderOf({ thirdRoundReversal: true }), "3rr");
  assert.equal(roomOrderOf({ thirdRoundReversal: false }), "snake");
  assert.equal(roomOrderOf({ options: { order: "linear" } }), "linear");
  assert.equal(orderLineOf({ thirdRoundReversal: true }), "Snake with third-round reversal");
  assert.equal(orderLineOf({}), "Snake");
  // Not a round: the row's own word stands.
  assert.equal(reversalRoundOf({ thirdRoundReversal: true, options: { reversalRound: 1 } }), 3);
});

test("every order function agrees: the engine, the room's teamOnClock and the row's own pick owner", () => {
  for (const round of [2, 3, 4, 7]) {
    const row = { draftOrder: ORDER, thirdRoundReversal: round === 3, poolFilter: { options: round === 3 ? {} : { reversalRound: round } } };
    assert.equal(roomOrderOf(row), reversalOrder(round));
    for (let pn = 1; pn <= 40; pn++) {
      const byRow = franchiseForDraftPick(pn, row);
      assert.equal(byRow, franchiseForPick(pn, ORDER, round));
      assert.equal(byRow, ORDER[teamOnClock(pn, 4, roomOrderOf(row))], `round ${round}, pick ${pn}`);
    }
  }
  // The classic room order reads the same as it did.
  assert.deepEqual(Array.from({ length: 12 }, (_, i) => ORDER[teamOnClock(i + 1, 4, "3rr")]), ["A", "B", "C", "D", "D", "C", "B", "A", "D", "C", "B", "A"]);
});

test("stored form: round 3 stays on the column, any other round in the options", () => {
  assert.deepEqual(storedReversal(null), { thirdRoundReversal: false });
  assert.deepEqual(storedReversal(3), { thirdRoundReversal: true });
  assert.deepEqual(storedReversal(5), { thirdRoundReversal: false, reversalRound: 5 });
  assert.deepEqual(reversalRoundChoices(4), [2, 3, 4]);
  assert.deepEqual(reversalRoundChoices(1), []);
  assert.equal(reversalText(3), "third-round reversal");
  assert.equal(reversalText(5), "round 5 reversal");
});

test("validation: a whole round of a snake draft, and only one", () => {
  const c = { rounds: 10, mode: "slow" as const };
  assert.deepEqual(validateDraftOptions({ reversalRound: 5 }, c), []);
  assert.deepEqual(validateDraftOptions({}, c), []);
  assert.match(validateDraftOptions({ reversalRound: 1 }, c).join(), /Reversal Round must be a whole number from 2 to 10/);
  assert.match(validateDraftOptions({ reversalRound: 11 }, c).join(), /Reversal Round must be a whole number/);
  assert.match(validateDraftOptions({ reversalRound: 2.5 }, c).join(), /Reversal Round must be a whole number/);
  assert.match(validateDraftOptions({ reversalRound: 5, order: "linear" }, c).join(), /needs a snake order/);
  assert.match(validateDraftOptions({ reversalRound: 5 }, { ...c, thirdRoundReversal: true }).join(), /takes one round/);
  assert.deepEqual(normalizeDraftOptions({ reversalRound: "5" }), { reversalRound: 5 });
  assert.deepEqual(normalizeDraftOptions({ reversalRound: "" }), {});
  assert.deepEqual(normalizeDraftOptions({}), {});
});

test("a fun kind's draft stays a plain snake", () => {
  assert.match(funFormatProblem({ options: { reversalRound: 5 } }, "long_ball") ?? "", /plain snake/);
  assert.match(funFormatProblem({ options: { reversalRound: 5 } }, "playoff_draft") ?? "", /plain snake/);
});

test("setup plan: the round rides in the options, round 3 on the column, an old plan keeps its switch", () => {
  const plan = { ...defaultDraftPlan("keeper", { C: 1 }, 12), key: "slow_snake" as const, rounds: 20 };
  assert.equal(planReversalRound(plan), null);
  const off = draftRequestOf(plan)!;
  assert.equal(off.thirdRoundReversal, false);
  assert.equal(off.options, undefined, "off leaves no options behind");
  const five = draftRequestOf({ ...plan, reversalRound: 5 })!;
  assert.equal(five.thirdRoundReversal, false);
  assert.deepEqual(five.options, { reversalRound: 5 });
  const three = draftRequestOf({ ...plan, reversalRound: 3 })!;
  assert.equal(three.thirdRoundReversal, true);
  assert.equal(three.options, undefined);
  const old = draftRequestOf({ ...plan, thirdRoundReversal: true })!;
  assert.equal(old.thirdRoundReversal, true, "a plan saved before the field keeps its reversal");
  assert.equal(draftRequestOf({ ...plan, reversalRound: 5, order: "linear" })!.thirdRoundReversal, false);
  assert.deepEqual(draftRequestOf({ ...plan, reversalRound: 5, order: "linear" })!.options, { order: "linear" }, "linear drops it");
  const auction = draftRequestOf({ ...plan, key: "auction", reversalRound: 5 })!;
  assert.equal(auction.thirdRoundReversal, false);
  assert.equal(auction.options, undefined, "an auction has no rounds to reverse");
  assert.equal((minorsDraftRequestOf({ ...plan, reversalRound: 5, splitMinors: true }, 4)!.options as any)?.reversalRound, undefined, "the MiLB draft's rounds differ, so its order stays plain");
});

test("the Rules page and the invite name the round", () => {
  const options = { reversalRound: 5 };
  assert.deepEqual(draftRuleRows({ type: "startup", format: "snake", options }), [{ label: "Draft Order", value: "Snake with a round 5 reversal." }]);
  assert.equal(draftRuleLine({ type: "startup", format: "snake", options })?.value, "Round 5 reversal");
  assert.deepEqual(draftRuleRows({ type: "startup", format: "snake", thirdRoundReversal: true, options: {} }), [{ label: "Draft Order", value: "Snake with a third-round reversal." }]);
  assert.equal(draftRuleLine({ type: "startup", format: "snake", thirdRoundReversal: true })?.value, "Third-round reversal");
  assert.deepEqual(draftRuleRows({ type: "startup", format: "snake", options: {} }), [], "a plain snake lists nothing");
  assert.deepEqual(draftRuleRows({ type: "startup", format: "auction", options }), [], "an auction has no reversal");
});

test("scheduling stores it, the board follows it, and a traded pick and a keeper land on the right pick", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const rules = { keepers: { count: 3, cutSeason: 2027, cost: { model: "draft_round", escalation: 1, floor: "not_keepable", undrafted: { kind: "fixed", round: 5 }, collision: "earlier" } }, keeperLedger: { kept: { via: "draft", round: 5, season: 2026, kept: 1, keptTotal: 1, lockedRound: 5, at: "2027-03-01T00:00:00Z", source: "lock" } } };
  const { league, franchises, ids } = await seed(d, { settings: rules, rounds: 2 });
  await d.delete(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
  const made = await createDraftForLeague(d, { league: { ...league, kind: "dynasty" }, franchises, actorUserId: "c" }, { mode: "slow", rounds: 6, draftOrder: ids, pickClockSeconds: 3600, options: { reversalRound: 4 } });
  const draft = made.draft;
  assert.equal(draft.thirdRoundReversal, false);
  assert.equal(draft.poolFilter.options.reversalRound, 4);
  assert.equal(reversalRoundOf(draft), 4);
  // Directions F R F F R F: round 4 runs forward, as round 3 does, and team 1 picks first in both.
  assert.equal(franchiseForDraftPick(9, draft), ids[0], "round 3 starts with team 1");
  assert.equal(franchiseForDraftPick(13, draft), ids[0], "round 4 repeats round 3");
  assert.equal(franchiseForDraftPick(17, draft), ids[3], "round 5 reverses");

  // The startup picks are rows with slot numbers by the reversed order; trade team 1's round 4 pick to team 2.
  await d.update(hostedDraftPicks).set({ currentFranchiseId: ids[1] }).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.round, 4), eq(hostedDraftPicks.originalFranchiseId, ids[0])));
  const traded = await pickOwnersFor(d, draft);
  assert.deepEqual(traded[13], { franchiseId: ids[1], originalFranchiseId: ids[0] }, "the trade lands on the pick the reversal puts first in round 4");
  assert.equal((await ownerForPick(d, draft, 13)).franchiseId, ids[1]);
  assert.equal(pickNoInRound(ids[1], 4, ids, 4, traded), 14, "team 2 still makes its own round 4 pick");
  assert.deepEqual([...picksHeldByRound(ids[1], 6, ids, 4, traded).entries()].find(([r]) => r === 4), [4, 2]);
  assert.deepEqual([...picksHeldByRound(ids[0], 6, ids, 4, traded).entries()].find(([r]) => r === 4), [4, 0]);

  // A keeper who costs round 5 sits in team 3's round 5 pick, which the reversal makes pick 18.
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: ids[2], playerId: "kept", slot: "bench", keeper: true, acquiredVia: "draft", acquiredAt: new Date("2026-04-01") });
  await startDraft(d, draft.id, NOW);
  const seats = await d.select().from(hostedDraftSelections).where(and(eq(hostedDraftSelections.draftId, draft.id), eq(hostedDraftSelections.madeBy, "keeper"))).orderBy(asc(hostedDraftSelections.pickNo));
  assert.deepEqual(seats.map((s: any) => [s.playerId, s.pickNo, s.round]), [["kept", 18, 5]]);
  // DR8: the keeper's pick row is spent, so no trade can move it mid-draft; the team's other picks stay live.
  const usedBy = async (round: number) => (await d.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.round, round), eq(hostedDraftPicks.originalFranchiseId, ids[2]))))[0].usedByDraftId;
  assert.equal(await usedBy(5), draft.id);
  assert.equal(await usedBy(4), null);
  // DR14: with a keeper in his pick, a seat swap would hand that pick to the other team, so it is refused.
  assert.equal(await code(swapDraftSeats(d, draft.id, ids[2], ids[3], "c", NOW)), "bad_state");
  // Picks run on the reversed board.
  const [row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal((await ownerForPick(d, row, row.currentPickNo)).franchiseId, ids[0]);
  await applyPick(d, { draftId: draft.id, pickNo: 1, playerId: "p1", franchiseId: ids[0], madeBy: "user" }, NOW);
});

test("a request for round 3 lands on the column; a draft left alone is unchanged", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises, ids } = await seed(d);
  await d.delete(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
  const body = { mode: "slow", rounds: 6, draftOrder: ids, pickClockSeconds: 3600 };
  const three = (await createDraftForLeague(d, { league: { ...league, kind: "dynasty" }, franchises, actorUserId: "c" }, { ...body, options: { reversalRound: 3 } })).draft;
  assert.equal(three.thirdRoundReversal, true);
  assert.equal(three.poolFilter.options?.reversalRound, undefined);
  // DS5: one startup draft a season on the pick rows, so the second is made in place of the first.
  await d.delete(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
  const plain = (await createDraftForLeague(d, { league: { ...league, kind: "dynasty" }, franchises, actorUserId: "c" }, body)).draft;
  assert.equal(plain.thirdRoundReversal, false);
  assert.equal(plain.poolFilter.options, undefined, "off by default: nothing lands in the row");
});

test("Draft Settings moves the round before the start and refuses what the draft cannot do", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d, { rounds: 6, picks: true });
  const five: any = await updateDraftSetup(d, draft.id, { reversalRound: 5 }, "c", NOW);
  assert.equal(five.draft.poolFilter.options.reversalRound, 5);
  assert.equal(five.draft.thirdRoundReversal, false);
  assert.equal(franchiseForDraftPick(17, five.draft), ids[3], "round 5 repeats round 4");

  const three: any = await updateDraftSetup(d, draft.id, { reversalRound: 3 }, "c", NOW);
  assert.equal(three.draft.thirdRoundReversal, true);
  assert.equal(three.draft.poolFilter.options?.reversalRound, undefined, "round 3 goes back to the column");

  const off: any = await updateDraftSetup(d, draft.id, { reversalRound: null }, "c", NOW);
  assert.equal(off.draft.thirdRoundReversal, false);
  assert.equal(reversalRoundOf(off.draft), null);

  // The old body still works.
  const trr: any = await updateDraftSetup(d, draft.id, { thirdRoundReversal: true }, "c", NOW);
  assert.equal(reversalRoundOf(trr.draft), 3);

  assert.equal(await code(updateDraftSetup(d, draft.id, { reversalRound: 7 }, "c", NOW)), "bad_request", "past the last round");
  await updateDraftSetup(d, draft.id, { reversalRound: 6 }, "c", NOW);
  assert.equal(await code(updateDraftSetup(d, draft.id, { rounds: 5 }, "c", NOW)), "bad_request", "cutting the round it sits in");
  assert.equal(await code(updateDraftSetup(d, draft.id, { order: "linear" }, "c", NOW)), "bad_request", "a linear draft has nothing to reverse");
  const lin: any = await updateDraftSetup(d, draft.id, { order: "linear", reversalRound: null }, "c", NOW);
  assert.equal(reversalRoundOf(lin.draft), null);

  await updateDraftSetup(d, draft.id, { order: "snake", reversalRound: 4 }, "c", NOW);
  await startDraft(d, draft.id, NOW);
  assert.equal(await code(updateDraftSetup(d, draft.id, { reversalRound: 5 }, "c", NOW)), "bad_state", "it locks with the draft");
});

test("a seat swap moves the season's pick slots with the seats (DR14)", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids, draft } = await seed(d, { rounds: 2, picks: true });
  await swapDraftSeats(d, draft.id, ids[0], ids[3], "c", NOW);
  const slot = async (fid: string, round: number) => (await listPicks(d, league.id)).find((p) => p.originalFranchiseId === fid && p.round === round)!.slotNo;
  assert.deepEqual([await slot(ids[3], 1), await slot(ids[0], 1), await slot(ids[3], 2), await slot(ids[0], 2)], [1, 4, 4, 1]);
});
