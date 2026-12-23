import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHECKS, TEST_DEFAULTS, TEST_LEAGUE_NOTICE_NOTE, TEST_ROUNDS_MAX, blankChecklist, evalClockExpiry, evalCompletion, evalNoDuplicates, evalNotices,
  evalPickOrder, evalQueuePick, evalRealtime, evalRejection, evalRosterLimits, isTestLeague, parseTestDraftSettings, pickTimings,
  type EventRow, type SelRow,
} from "./testDraft";
import { franchiseForPick } from "./draftMath";
import { autopickRuleFor } from "./draftLegality";
import { standardRosterSlots, slotLine } from "./setup";

test("isTestLeague: only an object under settings.testDraft marks a test league", () => {
  assert.equal(isTestLeague({ testDraft: { by: "a", at: "x", mode: "bots" } }), true);
  assert.equal(isTestLeague({ testDraft: true }), false);
  assert.equal(isTestLeague({}), false);
  assert.equal(isTestLeague(null), false);
  assert.equal(isTestLeague({ sandbox: { of: "x" } }), false);
});

test("parseTestDraftSettings: defaults per mode, the real clock floor, and refusals", () => {
  const bots = parseTestDraftSettings({});
  assert.ok("settings" in bots);
  assert.deepEqual(bots.settings, TEST_DEFAULTS.bots);
  const human = parseTestDraftSettings({ mode: "human", teams: "8", rounds: 3, clockSeconds: 45, order: "linear", preset: "dynasty_points" });
  assert.ok("settings" in human);
  assert.deepEqual(human.settings, { mode: "human", teams: 8, rounds: 3, clockSeconds: 45, order: "linear", preset: "dynasty_points" });
  // 10 seconds is below the live draft's real minimum: the test never special-cases the engine.
  assert.match((parseTestDraftSettings({ clockSeconds: 10 }) as any).error, /15/);
  assert.ok("error" in parseTestDraftSettings({ teams: 3 }));
  assert.ok("error" in parseTestDraftSettings({ teams: 17 }));
  assert.ok("error" in parseTestDraftSettings({ rounds: 1 }));
  assert.ok("error" in parseTestDraftSettings({ order: "auction" }));
  assert.ok("error" in parseTestDraftSettings({ preset: "toString" }));
  assert.ok("error" in parseTestDraftSettings({ mode: "spectator" }));
  // A human test of four teams has three bots: enough.
  assert.ok("settings" in parseTestDraftSettings({ mode: "human", teams: 4 }));
});

test("blankChecklist: every check, pending, in order", () => {
  const list = blankChecklist();
  assert.deepEqual(list.map((c) => c.key), CHECKS.map((c) => c.key));
  assert.ok(list.every((c) => c.status === "pending" && c.detail === null));
});

test("evalRejection: a refusal with the expected code passes; acceptance or another code fails", () => {
  assert.equal(evalRejection({ ok: false, code: "not_your_pick", message: "franchise is not on the clock" }, "not_your_pick").status, "pass");
  assert.equal(evalRejection({ ok: true }, "not_your_pick").status, "fail");
  assert.equal(evalRejection({ ok: false, code: "stale_pick", message: "x" }, "not_your_pick").status, "fail");
});

test("evalClockExpiry and evalQueuePick", () => {
  const sel: SelRow = { pickNo: 1, franchiseId: "a", playerId: "p1", madeBy: "autopick" };
  assert.equal(evalClockExpiry(sel, "p1", 1_000, 2_400).status, "pass");
  assert.match(evalClockExpiry(sel, "p1", 1_000, 2_400).detail, /1\.4s after/);
  assert.equal(evalClockExpiry(undefined, "p1", 1_000, null).status, "fail");
  assert.equal(evalClockExpiry({ ...sel, madeBy: "user" }, "p1", 1_000, 2_000).status, "fail");
  assert.equal(evalClockExpiry({ ...sel, playerId: "p9" }, "p1", 1_000, 2_000).status, "fail");
  assert.equal(evalClockExpiry(sel, "p1", 5_000, 2_000).status, "fail");
  assert.equal(evalQueuePick({ ...sel, pickNo: 2, playerId: "q1" }, "q1").status, "pass");
  assert.equal(evalQueuePick({ ...sel, pickNo: 2, playerId: "p2" }, "q1").status, "fail");
  assert.equal(evalQueuePick(undefined, "q1").status, "fail");
});

const ORDER = ["A", "B", "C"];
const shape = { draftOrder: ORDER, rounds: 2, order: "snake" as const };
const owner = (pn: number) => franchiseForPick(pn, ORDER, false, "snake");
const made = (seq: number, pickNo: number, playerId = `p${pickNo}`): EventRow => ({ seq, type: "pick_made", payload: { pickNo, franchiseId: owner(pickNo), playerId } });
const board = (n: number): SelRow[] => Array.from({ length: n }, (_, i) => ({ pickNo: i + 1, franchiseId: owner(i + 1), playerId: `p${i + 1}`, madeBy: "autopick" }));

test("evalPickOrder: snake order, an undo and its re-pick replay to the board", () => {
  const events: EventRow[] = [{ seq: 1, type: "draft_started", payload: {} }, made(2, 1), made(3, 2), made(4, 3), { seq: 5, type: "undo", payload: { pickNo: 3 } }, made(6, 3), made(7, 4), made(8, 5), made(9, 6)];
  assert.equal(evalPickOrder(events, board(6), shape).status, "pass");
  // Snake: pick 4 belongs to the last team.
  assert.equal(owner(4), "C");
});

test("evalPickOrder: a skipped pick, the wrong team, a bad undo, out-of-order events and a board that disagrees fail", () => {
  assert.equal(evalPickOrder([made(1, 1), made(2, 3)], board(2), shape).status, "fail");
  assert.equal(evalPickOrder([{ seq: 1, type: "pick_made", payload: { pickNo: 1, franchiseId: "B", playerId: "p1" } }], board(1), shape).status, "fail");
  assert.equal(evalPickOrder([made(1, 1), made(2, 2), { seq: 3, type: "undo", payload: { pickNo: 1 } }], board(1), shape).status, "fail");
  assert.equal(evalPickOrder([made(2, 1), made(1, 2)], board(2), shape).status, "fail");
  assert.equal(evalPickOrder([made(1, 1), made(2, 2)], board(1), shape).status, "fail");
  assert.equal(evalPickOrder([made(1, 1), made(2, 2, "zz")], board(2), shape).status, "fail");
});

test("evalPickOrder: linear order puts the first team first every round", () => {
  const lin = { ...shape, order: "linear" as const };
  const lo = (pn: number) => franchiseForPick(pn, ORDER, false, "linear");
  const ev = [1, 2, 3, 4].map((pn) => ({ seq: pn, type: "pick_made", payload: { pickNo: pn, franchiseId: lo(pn), playerId: `p${pn}` } }));
  const sel = [1, 2, 3, 4].map((pn) => ({ pickNo: pn, franchiseId: lo(pn), playerId: `p${pn}`, madeBy: "autopick" }));
  assert.equal(lo(4), "A");
  assert.equal(evalPickOrder(ev, sel, lin).status, "pass");
  assert.equal(evalPickOrder(ev, sel, shape).status, "fail");
});

test("evalNoDuplicates and evalRosterLimits", () => {
  assert.equal(evalNoDuplicates(board(6)).status, "pass");
  assert.equal(evalNoDuplicates([...board(2), { pickNo: 3, franchiseId: "C", playerId: "p1", madeBy: "autopick" }]).status, "fail");
  assert.equal(evalRosterLimits(board(6), ORDER, 2, true).status, "pass");
  assert.equal(evalRosterLimits(board(4), ORDER, 2, false).status, "pass");
  assert.equal(evalRosterLimits(board(4), ORDER, 2, true).status, "fail");
  assert.equal(evalRosterLimits([...board(6), { pickNo: 7, franchiseId: "A", playerId: "p7", madeBy: "autopick" }], ORDER, 2, false).status, "fail");
  assert.equal(evalRosterLimits([{ pickNo: 1, franchiseId: "Z", playerId: "p1", madeBy: "user" }], ORDER, 2, false).status, "fail");
});

test("evalRosterLimits under the roster fit: every autopick replays through the league's autopick rule (Nov 1 2026; DE8 Dec 6 2026)", () => {
  // A test league's roster: the dynasty standard, as a template league stores it.
  const settings = { roster: { slots: standardRosterSlots("dynasty") } };
  const rule = autopickRuleFor("dynasty", settings)!;
  assert.ok(rule, "a dynasty league with slots autopicks by the season roster fit");
  const line = slotLine(settings.roster.slots);
  const positions: Record<string, string[]> = { p1: ["C"], p2: ["SS"], p3: ["SP"], p4: ["OF"], p5: ["1B"], p6: ["RP"] };
  const fit = { rule, shape: line, factsOf: (id: string) => ({ positions: positions[id] ?? [], team: null }) };
  const ok = evalRosterLimits(board(6), ORDER, 2, true, fit);
  assert.equal(ok.status, "pass");
  assert.equal(ok.detail, `Every team has 2 picks, each fitting the roster (${line})`);
  // A roster with one catcher spot and nowhere else to sit: the second catcher one team takes breaks the fit.
  const tight = { roster: { slots: { C: 1, OF: 1 } } };
  const catchers = { rule: autopickRuleFor("dynasty", tight)!, shape: slotLine(tight.roster.slots), factsOf: () => ({ positions: ["C"], team: null }) };
  const broke = evalRosterLimits(board(6), ORDER, 2, true, catchers);
  assert.equal(broke.status, "fail");
  assert.match(broke.detail, /^Pick \d+ \(p\d\) broke the roster fit: No roster spot left for a C\./);
  // No fit (a league with no roster spots): the count alone, as before.
  assert.equal(evalRosterLimits(board(6), ORDER, 2, true).detail, "Every team has 2 picks");
  // The longest test draft fits the dynasty standard's bench and minors spots alone, so no pick needs the overflow.
  const std = standardRosterSlots("dynasty");
  assert.ok(TEST_ROUNDS_MAX <= std.BN + std.MiLB, `${TEST_ROUNDS_MAX} rounds, ${std.BN + std.MiLB} bench and minors spots`);
});

test("evalCompletion: complete, every pick made and every roster matching its picks", () => {
  const sel = board(6);
  const rosters = sel.map((s) => ({ franchiseId: s.franchiseId, playerId: s.playerId }));
  assert.equal(evalCompletion("complete", sel, rosters, ORDER, 2).status, "pass");
  assert.equal(evalCompletion("active", sel, rosters, ORDER, 2).status, "fail");
  assert.equal(evalCompletion("complete", sel.slice(0, 5), rosters, ORDER, 2).status, "fail");
  assert.equal(evalCompletion("complete", sel, rosters.slice(1), ORDER, 2).status, "fail");
  assert.equal(evalCompletion("complete", sel, [...rosters, { franchiseId: "A", playerId: "extra" }], ORDER, 2).status, "fail");
});

test("evalRealtime: two subscribers with the whole log pass; a gap, a missing subscriber or an error does not", () => {
  const log = [1, 2, 3, 4];
  assert.equal(evalRealtime([{ name: "A", seqs: [1, 2, 3, 4] }, { name: "B", seqs: [1, 2, 3, 4] }], log).status, "pass");
  assert.equal(evalRealtime([{ name: "A", seqs: [1, 2, 3, 4] }, { name: "B", seqs: [1, 3, 4] }], log).status, "fail");
  assert.equal(evalRealtime([{ name: "A", seqs: [1, 2, 3, 4] }, { name: "B", seqs: [2, 1, 3, 4] }], log).status, "fail");
  assert.equal(evalRealtime([{ name: "A", seqs: [1, 2, 3, 4] }], log).status, "skip");
  assert.equal(evalRealtime([{ name: "A", seqs: [1, 2, 3, 4] }, { name: "B", seqs: [], error: "The stream answered 403" }], log).status, "fail");
});

test("evalNotices: dropped and pending rows pass; any delivered row fails", () => {
  assert.equal(evalNotices([]).status, "pass");
  assert.equal(evalNotices([{ status: "sent", error: TEST_LEAGUE_NOTICE_NOTE }, { status: "pending", error: null }, { status: "superseded", error: null }]).status, "pass");
  assert.equal(evalNotices([{ status: "sent", error: null }]).status, "fail");
  assert.equal(evalNotices([{ status: "sent", error: "muted by member" }]).status, "fail");
  assert.equal(evalNotices([{ status: "sending", error: null }]).status, "fail");
});

test("pickTimings: seconds from each clock start to its pick", () => {
  const at = (s: number) => new Date(Date.UTC(2026, 9, 31, 12, 0, s)).toISOString();
  const t = pickTimings([
    { seq: 1, type: "clock_started", payload: { pickNo: 1 }, createdAt: at(0) },
    { seq: 2, type: "pick_made", payload: { pickNo: 1, madeBy: "autopick" }, createdAt: at(15) },
    { seq: 3, type: "clock_started", payload: { pickNo: 2 }, createdAt: at(15) },
    { seq: 4, type: "pick_made", payload: { pickNo: 2, madeBy: "autopick" }, createdAt: at(18) },
  ]);
  assert.deepEqual(t, [{ pickNo: 1, seconds: 15, madeBy: "autopick" }, { pickNo: 2, seconds: 3, madeBy: "autopick" }]);
});
