/**
 * Equal Roster Size After the Draft (Fantrax parity, Nov 6 2026): every team finishes with one player per round. A team
 * that reaches that number gives up each pick it still holds, as the pick comes up, to the team furthest short.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, asc, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftEvents, hostedDraftPicks, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { startDraft, applyPick, expireCurrentPick, makeOwedPick, ownerForPick, pickOwnersFor, runAutomatedDraft, undoLastPick } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import { createDraftForLeague } from "./draftSetup";
import { updateDraftSetup } from "./draftOrder";
import { resetSchemaProbe } from "./schemaProbe";
import { equalRosterLine, equalRosterReceiver, equalRostersOffered, normalizeDraftOptions, validateDraftOptions } from "@shared/hosted/draftMath";
import { funFormatProblem } from "@shared/hosted/funDraftClock";
import { draftRuleRows } from "@shared/hosted/rulesSummary";
import { defaultDraftPlan, draftRequestOf, minorsDraftRequestOf } from "@shared/hosted/setup";

const NOW = Date.UTC(2027, 2, 10, 16, 0, 0);
const POOL = Array.from({ length: 80 }, (_, i) => `p${i + 1}`);
let uniq = 7500;
const code = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

async function seed(db: any, opts: { teams?: number; rounds?: number; equal?: boolean; options?: any; settings?: any; picks?: boolean } = {}) {
  resetSchemaProbe();
  const teams = opts.teams ?? 3;
  const rounds = opts.rounds ?? 3;
  const [league] = await db.insert(hostedLeagues).values({ name: "Equal", leagueType: "dynasty", commissionerUserId: "c", teamCount: teams, seasonYear: 2027, inviteCode: `eq-${uniq++}`, state: "predraft", settings: opts.settings ?? {} }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `eq-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  const options = { ...(opts.equal === false ? {} : { equalRosters: true }), ...(opts.options ?? {}) };
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", rounds, pickClockSeconds: 3600, draftOrder: franchises.map((f) => f.id), poolFilter: { kind: "universe", options } }).returning();
  if (opts.picks !== false) for (const f of franchises) for (let r = 1; r <= rounds; r++) await db.insert(hostedDraftPicks).values({ leagueId: league.id, season: 2027, round: r, originalFranchiseId: f.id, currentFranchiseId: f.id });
  return { league, franchises, ids: franchises.map((f) => f.id as string), draft };
}

const trade = (d: any, round: number, from: string, to: string) => d.update(hostedDraftPicks).set({ currentFranchiseId: to }).where(and(eq(hostedDraftPicks.round, round), eq(hostedDraftPicks.originalFranchiseId, from)));
const row = async (d: any, id: string) => (await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, id)))[0];
const sels = (d: any, id: string) => d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, id)).orderBy(asc(hostedDraftSelections.pickNo));
const countsBy = (rows: any[], ids: string[]) => ids.map((id) => rows.filter((s) => s.franchiseId === id).length);
/** Every pick left, made by whoever holds it when it comes up. */
async function runToEnd(d: any, draftId: string) {
  let n = 100;
  for (let r = await row(d, draftId); r.status === "active" && n-- > 0; r = await row(d, draftId)) {
    const owner = await ownerForPick(d, r, r.currentPickNo);
    await applyPick(d, { draftId, pickNo: r.currentPickNo, playerId: `x${r.currentPickNo}`, franchiseId: owner.franchiseId, madeBy: "user" }, NOW);
  }
}

test("who takes the pick: nobody until the owner is full, then the team furthest short, the earliest on a tie", () => {
  const order = ["A", "B", "C"];
  const at = (owner: string, filled: Record<string, number>, open: Record<string, number>) => equalRosterReceiver({ owner, rounds: 5, order, filled, open });
  assert.equal(at("A", { A: 4, B: 3, C: 3 }, { A: 2, B: 1, C: 2 }), null, "A still needs a player");
  assert.equal(at("A", { A: 5, B: 3, C: 3 }, { A: 1, B: 1, C: 2 }), "B", "B holds 4, C holds 5");
  assert.equal(at("A", { A: 5, B: 3, C: 2 }, { A: 2, B: 1, C: 1 }), "C", "C is shorter");
  assert.equal(at("A", { A: 5, B: 3, C: 3 }, { A: 1, B: 1, C: 1 }), "B", "a tie goes to the earlier team");
  assert.equal(at("A", { A: 5, B: 5, C: 5 }, { A: 1 }), null, "no one short: the pick stays and the draft goes on");
});

test("off by default: a team that bought picks keeps them and rosters end uneven", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d, { equal: false });
  await trade(d, 3, ids[0], ids[1]);
  await startDraft(d, draft.id, NOW);
  await runToEnd(d, draft.id);
  assert.deepEqual(countsBy(await sels(d, draft.id), ids), [2, 4, 3], "the trade stands");
  assert.equal((await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draft.id))).some((e: any) => e.type === "pick_reassigned"), false);
  assert.deepEqual(draftRuleRows({ type: "startup", format: "snake", options: {} }), []);
});

test("every team ends with one player per round: the team with an extra pick gives up its last one", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids, league } = await seed(d);
  await trade(d, 3, ids[0], ids[1]); // T1's round 3 pick goes to T2, so T2 holds 4 and T1 holds 2.
  await startDraft(d, draft.id, NOW);
  await runToEnd(d, draft.id);
  const made = await sels(d, draft.id);
  assert.deepEqual(countsBy(made, ids), [3, 3, 3], "equal to the rounds");
  assert.equal((await row(d, draft.id)).status, "complete");
  // The snake's picks 7, 8 and 9: T1's (T2 holds it), T2's and T3's. T2 fills up on pick 7, so pick 8 goes to T1.
  assert.equal(made.find((s: any) => s.pickNo === 7).franchiseId, ids[1], "T2 keeps the bought pick while it needs a player");
  assert.equal(made.find((s: any) => s.pickNo === 8).franchiseId, ids[0], "T2 is full, so its last pick goes to the short team");
  const rows = await d.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.round, 3), eq(hostedDraftPicks.originalFranchiseId, ids[1])));
  assert.equal(rows[0].currentFranchiseId, ids[0], "the pick row moved, so the board shows it traded");
  const ev = await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draft.id)).orderBy(asc(hostedDraftEvents.seq));
  assert.deepEqual(ev.find((e: any) => e.type === "pick_reassigned").payload, { pickNo: 8, franchiseId: ids[0], originalFranchiseId: ids[1], from: ids[1], reason: "equal_rosters" });
  assert.ok(ev.some((e: any) => e.type === "chat" && e.payload.body === equalRosterLine("T2", "T1", "3.02", 3)));
  const audit = await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "draft_pick_balanced")));
  assert.equal(audit.length, 1);
  assert.equal((await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).length, 9, "rosters fill from the board");
});

test("a pick traded during the draft counts: the balance runs as each pick comes up", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d);
  await startDraft(d, draft.id, NOW);
  for (let pn = 1; pn <= 4; pn++) { const r = await row(d, draft.id); await applyPick(d, { draftId: draft.id, pickNo: pn, playerId: `x${pn}`, franchiseId: (await ownerForPick(d, r, pn)).franchiseId, madeBy: "user" }, NOW); }
  await trade(d, 3, ids[2], ids[0]);
  await runToEnd(d, draft.id);
  assert.deepEqual(countsBy(await sels(d, draft.id), ids), [3, 3, 3]);
});

test("nothing moves when no picks changed hands", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d);
  await startDraft(d, draft.id, NOW);
  await runToEnd(d, draft.id);
  assert.deepEqual(countsBy(await sels(d, draft.id), ids), [3, 3, 3]);
  assert.deepEqual(await pickOwnersFor(d, draft), {});
});

test("keepers count: a seated keeper is one of the team's players, wherever his pick was traded to", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const settings = { keepers: { count: 3, cutSeason: 2027, cost: { model: "draft_round", escalation: 1, floor: "not_keepable", undrafted: { kind: "fixed", round: 2 }, collision: "earlier" } }, keeperLedger: { kept: { via: "draft", round: 2, season: 2026, kept: 1, keptTotal: 1, lockedRound: 2, at: "2027-03-01T00:00:00Z", source: "lock" } } };
  const { draft, ids, league } = await seed(d, { settings });
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: ids[1], playerId: "kept", slot: "bench", keeper: true, acquiredVia: "draft", acquiredAt: new Date("2026-04-01") });
  // T2 buys T3's round 3 pick and keeps a player in its own round 2 pick: 3 picks of its own, 1 bought, 1 of them a keeper.
  await trade(d, 3, ids[2], ids[1]);
  await startDraft(d, draft.id, NOW);
  await runToEnd(d, draft.id);
  const made = await sels(d, draft.id);
  assert.equal(made.find((s: any) => s.playerId === "kept").madeBy, "keeper");
  assert.deepEqual(countsBy(made, ids), [3, 3, 3], "T2 stops at three with its keeper, and T3 is made whole");
});

test("a team short of picks by more than one gets each late pick that comes free", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d, { teams: 2, rounds: 4 });
  await trade(d, 2, ids[0], ids[1]);
  await trade(d, 3, ids[0], ids[1]);
  await startDraft(d, draft.id, NOW);
  await runToEnd(d, draft.id);
  assert.deepEqual(countsBy(await sels(d, draft.id), ids), [4, 4]);
});

test("an automated draft holds to it too", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d);
  await trade(d, 3, ids[0], ids[1]);
  await runAutomatedDraft(d, draft.id, POOL, "c", NOW);
  assert.deepEqual(countsBy(await sels(d, draft.id), ids), [3, 3, 3]);
});

test("Undo leaves it whole: a moved pick stays moved and rosters still end equal", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d);
  await trade(d, 3, ids[0], ids[1]);
  await startDraft(d, draft.id, NOW);
  await runToEnd(d, draft.id);
  await undoLastPick(d, draft.id, "c", NOW);
  await undoLastPick(d, draft.id, "c", NOW);
  await undoLastPick(d, draft.id, "c", NOW);
  await runToEnd(d, draft.id);
  assert.deepEqual(countsBy(await sels(d, draft.id), ids), [3, 3, 3]);
});

test("with skipped picks: a full team cannot make an owed pick, and it reaches a short team on its last clock", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d, { teams: 2, rounds: 2, options: { skipOnExpiry: true } });
  await trade(d, 1, ids[1], ids[0]); // T1 holds picks 1, 2 and 4; T2 holds only pick 3.
  await startDraft(d, draft.id, NOW);
  const expire = async () => { const r = await row(d, draft.id); await expireCurrentPick(d, draft.id, POOL, new Date(r.currentPickDeadline).getTime() + 1); };
  await expire(); // pick 1 skipped: T1 owes it
  await applyPick(d, { draftId: draft.id, pickNo: 2, playerId: "x2", franchiseId: ids[0], madeBy: "user" }, NOW);
  await applyPick(d, { draftId: draft.id, pickNo: 3, playerId: "x3", franchiseId: ids[1], madeBy: "user" }, NOW);
  await applyPick(d, { draftId: draft.id, pickNo: 4, playerId: "x4", franchiseId: ids[0], madeBy: "user" }, NOW);
  // T1 has two players, the rounds, and owes pick 1; T2 has one. Its last clock goes to T2.
  const r = await row(d, draft.id);
  assert.equal(r.currentPickNo, 1);
  assert.equal((await ownerForPick(d, r, 1)).franchiseId, ids[1]);
  await applyPick(d, { draftId: draft.id, pickNo: 1, playerId: "x1", franchiseId: ids[1], madeBy: "user" }, NOW);
  assert.equal((await row(d, draft.id)).status, "complete");
  assert.deepEqual(countsBy(await sels(d, draft.id), ids), [2, 2]);

  // T1 buys T2's round 2 pick: T1 holds picks 1, 3, 4 and 5, T2 holds 2 and 6. T1 skips pick 1 and then fills up.
  const two = await seed(d, { teams: 2, rounds: 3, options: { skipOnExpiry: true } });
  await trade(d, 2, two.ids[1], two.ids[0]);
  await startDraft(d, two.draft.id, NOW);
  const r0 = await row(d, two.draft.id);
  await expireCurrentPick(d, two.draft.id, POOL, new Date(r0.currentPickDeadline).getTime() + 1);
  await applyPick(d, { draftId: two.draft.id, pickNo: 2, playerId: "x2", franchiseId: two.ids[1], madeBy: "user" }, NOW);
  for (const pn of [3, 4, 5]) await applyPick(d, { draftId: two.draft.id, pickNo: pn, playerId: `x${pn}`, franchiseId: two.ids[0], madeBy: "user" }, NOW);
  assert.equal((await row(d, two.draft.id)).currentPickNo, 6);
  const makeUp = () => makeOwedPick(d, { draftId: two.draft.id, pickNo: 1, playerId: "x9", franchiseIds: [two.ids[0]], madeBy: "user" }, NOW);
  assert.equal(await code(makeUp()), "roster_full", "T1 has three players");
  assert.equal((await ownerForPick(d, await row(d, two.draft.id), 1)).franchiseId, two.ids[0], "a refused pick moves nothing");
  // The commissioner's make-up goes to the team that needs the player.
  const made: any = await makeOwedPick(d, { draftId: two.draft.id, pickNo: 1, playerId: "x9", madeBy: "commissioner" }, NOW);
  assert.equal(made.selection.franchiseId, two.ids[1]);
  await applyPick(d, { draftId: two.draft.id, pickNo: 6, playerId: "x6", franchiseId: two.ids[1], madeBy: "user" }, NOW);
  assert.deepEqual(countsBy(await sels(d, two.draft.id), two.ids), [3, 3]);
  assert.equal((await row(d, two.draft.id)).status, "complete");
});

test("where it is offered, and what the settings do with it", async () => {
  assert.equal(equalRostersOffered({ type: "startup", mode: "slow" }, false), true);
  assert.equal(equalRostersOffered({ type: "startup", mode: "live" }, false), true);
  assert.equal(equalRostersOffered({ type: "startup", mode: "slow" }, true), false, "an auction fills every team's spots");
  assert.equal(equalRostersOffered({ type: "startup", mode: "offline" }, false), false);
  assert.equal(equalRostersOffered({ type: "rookie", mode: "slow" }, false), false);
  assert.equal(equalRostersOffered({ type: "supplemental", mode: "slow" }, false), false);
  assert.equal(equalRostersOffered({ type: "reserve", mode: "slow" }, false), false);

  const c = { rounds: 10, mode: "slow" as const };
  assert.deepEqual(validateDraftOptions({ equalRosters: true }, c), []);
  assert.match(validateDraftOptions({ equalRosters: true }, { ...c, type: "rookie" }).join(), /startup drafts/);
  assert.match(validateDraftOptions({ equalRosters: true }, { ...c, mode: "offline" }).join(), /startup drafts/);
  assert.deepEqual(normalizeDraftOptions({ equalRosters: true }), { equalRosters: true });
  assert.deepEqual(normalizeDraftOptions({ equalRosters: "yes" }), {});
  assert.match(funFormatProblem({ options: { equalRosters: true } }, "playoff_draft") ?? "", /trade no picks/);

  const plan = { ...defaultDraftPlan("dynasty", { C: 1 }, 12), key: "slow_snake" as const, splitMinors: true, equalRosters: true };
  assert.deepEqual(draftRequestOf(plan)!.options, { equalRosters: true });
  assert.equal(draftRequestOf({ ...plan, key: "auction" })!.options, undefined);
  assert.equal((minorsDraftRequestOf(plan, 4)!.options as any)?.equalRosters, undefined);
  assert.equal(draftRequestOf({ ...plan, equalRosters: undefined })!.options, undefined, "off by default");

  const [rule] = draftRuleRows({ type: "startup", format: "snake", options: { equalRosters: true } });
  assert.equal(rule.label, "Equal Roster Size After the Draft");
  assert.match(rule.value, /one player per round/);
  assert.deepEqual(draftRuleRows({ type: "startup", format: "auction", options: { equalRosters: true } }), []);

  const { db } = await createTestDb();
  const d: any = db;
  const { draft, league, franchises, ids } = await seed(d, { equal: false });
  const on: any = await updateDraftSetup(d, draft.id, { equalRosters: true }, "c", NOW);
  assert.equal(on.draft.poolFilter.options.equalRosters, true);
  const off: any = await updateDraftSetup(d, draft.id, { equalRosters: false }, "c", NOW);
  assert.equal(off.draft.poolFilter.options.equalRosters, undefined);
  await d.delete(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
  const made = await createDraftForLeague(d, { league: { ...league, kind: "dynasty" }, franchises, actorUserId: "c" }, { mode: "slow", rounds: 6, draftOrder: ids, pickClockSeconds: 3600, options: { equalRosters: true } });
  assert.equal(made.draft.poolFilter.options.equalRosters, true);
  assert.equal(await code(createDraftForLeague(d, { league: { ...league, kind: "dynasty" }, franchises, actorUserId: "c" }, { mode: "slow", type: "rookie", rounds: 2, draftOrder: ids, pickClockSeconds: 3600, options: { equalRosters: true } })), "draft_setup");
});
