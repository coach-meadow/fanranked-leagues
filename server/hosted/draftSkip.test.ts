/**
 * Skip the Pick When the Clock Expires (Fantrax parity, Nov 6 2026). The rule in one line: a missed clock leaves the pick
 * owed, the team makes it any time, the board's end gives each owed pick one more clock, and a second miss autopicks,
 * so a draft always finishes and hands off the way any other does.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, asc, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftEvents, hostedDraftPicks, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import {
  startDraft, applyPick, expireCurrentPick, undoLastPick, passPick, pauseDraft, resumeDraft, setAutoDraft,
  makeOwedPick, autoFillOwedPick, forfeitOwedPick, ownerForPick,
} from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import { finishDraft } from "./offlineDraft";
import { updateDraftSetup } from "./draftOrder";
import { resetSchemaProbe } from "./schemaProbe";
import { autopilotThresholdOf, normalizeDraftOptions, owedPickLine, owedPicksOf, skipOnExpiryOffered, skippedPickLine, undoTargetOf, validateDraftOptions } from "@shared/hosted/draftMath";
import { funFormatProblem } from "@shared/hosted/funDraftClock";
import { draftRuleRows } from "@shared/hosted/rulesSummary";
import { defaultDraftPlan, draftRequestOf, minorsDraftRequestOf } from "@shared/hosted/setup";

const NOW = Date.UTC(2027, 2, 10, 16, 0, 0);
const POOL = Array.from({ length: 80 }, (_, i) => `p${i + 1}`);
let uniq = 7300;
const code = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

async function seed(db: any, opts: { teams?: number; rounds?: number; mode?: "slow" | "live"; clock?: number; skip?: boolean; options?: any; type?: string; picks?: boolean; open?: number; settings?: any } = {}) {
  resetSchemaProbe();
  const teams = opts.teams ?? 3;
  const rounds = opts.rounds ?? 2;
  const [league] = await db.insert(hostedLeagues).values({ name: "Skip", leagueType: "dynasty", commissionerUserId: "c", teamCount: teams, seasonYear: 2027, inviteCode: `sk-${uniq++}`, state: "predraft", settings: opts.settings ?? {} }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: i === opts.open ? null : `u${i + 1}`, claimToken: `sk-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  const options = { ...(opts.skip === false ? {} : { skipOnExpiry: true }), ...(opts.options ?? {}) };
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: opts.type ?? "startup", mode: opts.mode ?? "slow", rounds, pickClockSeconds: opts.clock ?? 3600, draftOrder: franchises.map((f) => f.id), poolFilter: { kind: "universe", options } }).returning();
  if (opts.picks) for (const f of franchises) for (let r = 1; r <= rounds; r++) await db.insert(hostedDraftPicks).values({ leagueId: league.id, season: 2027, round: r, originalFranchiseId: f.id, currentFranchiseId: f.id });
  return { league, franchises, ids: franchises.map((f) => f.id as string), draft };
}

const row = async (d: any, id: string) => (await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, id)))[0];
const sels = (d: any, id: string) => d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, id)).orderBy(asc(hostedDraftSelections.pickNo));
const events = async (d: any, id: string) => (await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, id)).orderBy(asc(hostedDraftEvents.seq))) as any[];
/** The clock runs out on the pick that is up. */
const expire = async (d: any, id: string) => { const r = await row(d, id); return expireCurrentPick(d, id, POOL, new Date(r.currentPickDeadline).getTime() + 1); };
const pickAs = (d: any, id: string, pickNo: number, playerId: string, franchiseId: string, at = NOW) => applyPick(d, { draftId: id, pickNo, playerId, franchiseId, madeBy: "user" }, at);

test("off by default: a missed clock autopicks and nothing is owed", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft } = await seed(d, { skip: false });
  await startDraft(d, draft.id, NOW);
  await expire(d, draft.id);
  assert.equal((await sels(d, draft.id)).length, 1, "the clock picked");
  assert.equal(owedPicksOf(await row(d, draft.id)).length, 0);
  assert.equal((await events(d, draft.id)).some((e) => e.type === "pick_skipped"), false);
  assert.deepEqual(draftRuleRows({ type: "startup", format: "snake", options: {} }), []);
  assert.deepEqual(draftRequestOf({ ...defaultDraftPlan("dynasty", { C: 1 }, 12), key: "slow_snake", splitMinors: false }), { ...draftRequestOf({ ...defaultDraftPlan("dynasty", { C: 1 }, 12), key: "slow_snake", splitMinors: false, skipOnExpiry: false })! });
  assert.equal(draftRequestOf({ ...defaultDraftPlan("dynasty", { C: 1 }, 12), key: "slow_snake", splitMinors: false })!.options, undefined);
  assert.equal(autopilotThresholdOf({ pickClockSeconds: 90 }), 1, "a live draft's first miss still sets auto-draft");
});

test("a missed clock leaves the pick owed: no player, the next team up on a full clock, the room told", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids, league } = await seed(d);
  await startDraft(d, draft.id, NOW);
  const r0 = await row(d, draft.id);
  await expire(d, draft.id);
  const r1 = await row(d, draft.id);
  assert.deepEqual(owedPicksOf(r1), [1]);
  assert.equal(r1.currentPickNo, 2);
  assert.equal(new Date(r1.currentPickDeadline).getTime() - new Date(r0.currentPickDeadline).getTime(), 3600_000 + 1, "the next team gets a full clock from the skip");
  assert.equal((await sels(d, draft.id)).length, 0, "nothing was drafted for them");
  const ev = await events(d, draft.id);
  assert.deepEqual(ev.find((e) => e.type === "pick_skipped").payload, { pickNo: 1, franchiseId: ids[0] });
  assert.equal(ev.find((e) => e.type === "chat").payload.body, skippedPickLine("T1", "1.01"));
  // A slow draft stays a draft: no league state moved.
  assert.equal((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].state, "drafting");
});

test("the skipped team makes its pick any time, with no clock, and the pick on the clock carries on", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d, { picks: true });
  await startDraft(d, draft.id, NOW);
  await expire(d, draft.id);
  await pickAs(d, draft.id, 2, "p2", ids[1]);
  const before = await row(d, draft.id);
  assert.equal(before.currentPickNo, 3);

  const make = (pickNo: number, playerId: string, team: string) => makeOwedPick(d, { draftId: draft.id, pickNo, playerId, franchiseIds: [team], madeBy: "user", madeByUserId: "u" }, NOW);
  assert.equal(await code(make(1, "p9", ids[1])), "not_your_pick", "another team's owed pick");
  assert.equal(await code(make(3, "p9", ids[0])), "not_owed", "a pick on the clock is not owed");
  assert.equal(await code(make(1, "p2", ids[0])), "player_taken");
  await pauseDraft(d, draft.id, "c", NOW);
  assert.equal(await code(make(1, "p9", ids[0])), "bad_state", "a paused draft waits");
  await resumeDraft(d, draft.id, "c", NOW);
  const resumed = await row(d, draft.id);

  const made: any = await make(1, "p9", ids[0]);
  assert.equal(made.selection.pickNo, 1);
  assert.equal(made.selection.franchiseId, ids[0]);
  assert.equal(made.selection.madeBy, "user");
  assert.equal(made.advance, null, "the clock never noticed");
  const after = await row(d, draft.id);
  assert.equal(after.currentPickNo, 3);
  assert.equal(new Date(after.currentPickDeadline).getTime(), new Date(resumed.currentPickDeadline).getTime());
  assert.deepEqual(owedPicksOf(after), []);
  // The pick row is spent only once the pick is made.
  const [own] = await d.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.round, 1), eq(hostedDraftPicks.originalFranchiseId, ids[0])));
  assert.equal(own.usedByDraftId, draft.id);
  assert.equal(await code(make(1, "p10", ids[0])), "not_owed", "it is made now");
});

test("the board's end brings each owed pick up once more, lowest first, and a second miss autopicks; the draft then hands off", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids, league } = await seed(d, { rounds: 2 });
  await startDraft(d, draft.id, NOW);
  await expire(d, draft.id); // pick 1 skipped
  await pickAs(d, draft.id, 2, "p2", ids[1]);
  await expire(d, draft.id); // pick 3 skipped
  await pickAs(d, draft.id, 4, "p4", ids[2]);
  await pickAs(d, draft.id, 5, "p5", ids[1]);
  const lastMan = await pickAs(d, draft.id, 6, "p6", ids[0]);
  assert.equal((lastMan as any).advance.completed, false, "picks are still owed");
  let r = await row(d, draft.id);
  assert.equal(r.status, "active");
  assert.equal(r.currentPickNo, 1, "the lowest owed pick is up");
  assert.ok(new Date(r.currentPickDeadline).getTime() > NOW, "on the normal clock");
  assert.equal((await events(d, draft.id)).filter((e) => e.type === "clock_started").at(-1).payload.pickNo, 1);

  await expire(d, draft.id); // second miss: autopick, not another skip
  const made = await sels(d, draft.id);
  assert.equal(made.find((s: any) => s.pickNo === 1).madeBy, "autopick");
  r = await row(d, draft.id);
  assert.equal(r.currentPickNo, 3, "the next owed pick follows");
  assert.deepEqual(owedPicksOf(r), [3]);

  // Its owner comes back for it the ordinary way, and that pick ends the draft.
  const last: any = await pickAs(d, draft.id, 3, "p3", ids[2]);
  assert.equal(last.advance.completed, true);
  r = await row(d, draft.id);
  assert.equal(r.status, "complete");
  assert.equal(r.currentPickNo, null);
  assert.deepEqual(owedPicksOf(r), []);
  const ev = await events(d, draft.id);
  assert.equal(ev.filter((e) => e.type === "draft_completed").length, 1);
  // The hand-off a slow draft's end always fires: rosters filled once, the league into its season.
  const rosters = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.equal(rosters.length, 6, "every pick is on a roster");
  const filled = await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "draft_filled")));
  assert.equal(filled.length, 1);
  assert.equal((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].state, "in_season");
});

test("a draft where nobody ever picks still finishes: at most two clocks a pick, and the rosters fill", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, league } = await seed(d, { teams: 4, rounds: 3 });
  await startDraft(d, draft.id, NOW);
  let clocks = 0;
  for (; clocks < 40 && (await row(d, draft.id)).status === "active"; clocks++) await expire(d, draft.id);
  assert.equal((await row(d, draft.id)).status, "complete");
  assert.equal(clocks, 24, "12 skips, then 12 last clocks");
  assert.equal((await sels(d, draft.id)).length, 12);
  assert.equal((await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).length, 12);
});

test("the pool running out on a last clock ends the draft rather than spinning", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d, { teams: 2, rounds: 1 });
  await startDraft(d, draft.id, NOW);
  await expire(d, draft.id);
  await pickAs(d, draft.id, 2, "p2", ids[1]);
  const r0 = await row(d, draft.id);
  assert.equal(r0.currentPickNo, 1);
  await expireCurrentPick(d, draft.id, ["p2"], new Date(r0.currentPickDeadline).getTime() + 1);
  const r1 = await row(d, draft.id);
  assert.equal(r1.status, "complete");
  assert.deepEqual(owedPicksOf(r1), []);
});

test("the commissioner resolves an owed pick three ways, before or on its last clock", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids, league } = await seed(d, { teams: 3, rounds: 2 });
  await startDraft(d, draft.id, NOW);
  await expire(d, draft.id); // 1 owed
  await expire(d, draft.id); // 2 owed
  await expire(d, draft.id); // 3 owed

  // For a named player.
  const named: any = await makeOwedPick(d, { draftId: draft.id, pickNo: 1, playerId: "p7", madeBy: "commissioner", madeByUserId: "c" }, NOW);
  assert.equal(named.selection.franchiseId, ids[0], "the owner gets him");
  assert.equal(named.selection.madeBy, "commissioner");

  // As the clock would: the queue, then the best player left.
  const auto: any = await autoFillOwedPick(d, { draftId: draft.id, pickNo: 2, rankedPool: POOL, actorUserId: "c" }, NOW);
  assert.equal(auto.selection.playerId, "p1");
  assert.equal(auto.selection.madeBy, "autopick");
  assert.equal(auto.selection.franchiseId, ids[1]);
  assert.equal(await code(autoFillOwedPick(d, { draftId: draft.id, pickNo: 3, rankedPool: [], actorUserId: "c" }, NOW)), "no_player");

  // Forfeited: spent, with nobody in it, and the board and the rosters see that.
  const out: any = await forfeitOwedPick(d, { draftId: draft.id, pickNo: 3, actorUserId: "c" }, NOW);
  assert.equal(out.forfeited, true);
  const spent = (await sels(d, draft.id)).find((s: any) => s.pickNo === 3);
  assert.match(spent.playerId, /^forfeit:/);
  assert.equal(spent.madeBy, "keeper");
  assert.deepEqual(owedPicksOf(await row(d, draft.id)), []);
  assert.equal(await code(forfeitOwedPick(d, { draftId: draft.id, pickNo: 3, actorUserId: "c" }, NOW)), "not_owed");

  // Round two runs; a skip on its last pick comes straight back up, and forfeiting it there ends the draft.
  await pickAs(d, draft.id, 4, "p4", ids[2]);
  await pickAs(d, draft.id, 5, "p5", ids[1]);
  await expire(d, draft.id);
  assert.equal((await row(d, draft.id)).currentPickNo, 6, "the last pick is on its last clock");
  await forfeitOwedPick(d, { draftId: draft.id, pickNo: 6, actorUserId: "c" }, NOW);
  assert.equal((await row(d, draft.id)).status, "complete", "a forfeit on the last clock moves the draft on");
  const rosters = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.equal(rosters.length, 4, "forfeited picks fill no roster");
  assert.equal(rosters.some((x: any) => String(x.playerId).startsWith("forfeit:")), false);
});

test("a commissioner pass spends the pick, so the end of the board never brings it back", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d, { teams: 2, rounds: 1 });
  await startDraft(d, draft.id, NOW);
  await passPick(d, { draftId: draft.id, pickNo: 1, madeBy: "commissioner" }, NOW);
  await pickAs(d, draft.id, 2, "p2", ids[1]);
  const r = await row(d, draft.id);
  assert.equal(r.status, "complete");
  assert.match((await sels(d, draft.id))[0].playerId, /^forfeit:/);
});

test("a traded owed pick goes with its row: the team holding it now makes it", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d, { picks: true });
  await d.update(hostedDraftPicks).set({ currentFranchiseId: ids[2] }).where(and(eq(hostedDraftPicks.round, 1), eq(hostedDraftPicks.originalFranchiseId, ids[0])));
  await startDraft(d, draft.id, NOW);
  await expire(d, draft.id);
  // Traded again after the skip.
  await d.update(hostedDraftPicks).set({ currentFranchiseId: ids[1] }).where(and(eq(hostedDraftPicks.round, 1), eq(hostedDraftPicks.originalFranchiseId, ids[0])));
  const r = await row(d, draft.id);
  assert.equal((await ownerForPick(d, r, 1)).franchiseId, ids[1]);
  const make = (team: string) => makeOwedPick(d, { draftId: draft.id, pickNo: 1, playerId: "p3", franchiseIds: [team], madeBy: "user" }, NOW);
  assert.equal(await code(make(ids[2])), "not_your_pick", "the team that held it when it was skipped no longer does");
  const made: any = await make(ids[1]);
  assert.equal(made.selection.franchiseId, ids[1]);
});

test("keeper slots stay out of it: the clock walks past them and the end of the board only asks for what is owed", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids, league } = await seed(d, { teams: 2, rounds: 2, settings: { keepers: { count: 3, cutSeason: 2027, cost: { model: "draft_round", escalation: 1, floor: "not_keepable", undrafted: { kind: "fixed", round: 2 }, collision: "earlier" } }, keeperLedger: { kept: { via: "draft", round: 2, season: 2026, kept: 1, keptTotal: 1, lockedRound: 2, at: "2027-03-01T00:00:00Z", source: "lock" } } } });
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: ids[1], playerId: "kept", slot: "bench", keeper: true, acquiredVia: "draft", acquiredAt: new Date("2026-04-01") });
  await startDraft(d, draft.id, NOW);
  // Team 2's keeper sits in its round 2 pick, pick 3 of the snake.
  assert.deepEqual((await sels(d, draft.id)).map((s: any) => [s.playerId, s.pickNo]), [["kept", 3]]);
  await expire(d, draft.id); // pick 1 owed
  await pickAs(d, draft.id, 2, "p2", ids[1]);
  assert.equal((await row(d, draft.id)).currentPickNo, 4, "past the keeper");
  await pickAs(d, draft.id, 4, "p4", ids[0]);
  assert.equal((await row(d, draft.id)).currentPickNo, 1, "the owed pick, not the keeper's");
  await pickAs(d, draft.id, 1, "p1", ids[0]);
  assert.equal((await row(d, draft.id)).status, "complete");
});

test("an open seat and a team on auto-draft pick as they always do", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seed(d, { open: 0 });
  await setAutoDraft(d, draft.id, ids[1], true, NOW);
  await startDraft(d, draft.id, NOW);
  await expire(d, draft.id); // open seat
  await expire(d, draft.id); // chosen auto-draft
  const made = await sels(d, draft.id);
  assert.deepEqual(made.map((s: any) => [s.pickNo, s.madeBy]), [[1, "autopick"], [2, "autopick"]]);
  assert.deepEqual(owedPicksOf(await row(d, draft.id)), []);
  await expire(d, draft.id); // a manager with neither is skipped
  assert.deepEqual(owedPicksOf(await row(d, draft.id)), [3]);
});

test("a live draft skips too and never goes to auto-draft on its own; a threshold the league set still does", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const live = await seed(d, { mode: "live", clock: 90, teams: 2, rounds: 3 });
  assert.equal(autopilotThresholdOf(live.draft), null);
  await startDraft(d, live.draft.id, NOW);
  await expire(d, live.draft.id);
  assert.deepEqual(owedPicksOf(await row(d, live.draft.id)), [1]);
  assert.equal((await events(d, live.draft.id)).some((e) => e.type === "auto_draft"), false);

  const set = await seed(d, { teams: 2, rounds: 4, options: { autopilotAfterMisses: 2 } });
  await startDraft(d, set.draft.id, NOW);
  await expire(d, set.draft.id); // T1, 1 of 2
  await pickAs(d, set.draft.id, 2, "p2", set.ids[1]);
  await pickAs(d, set.draft.id, 3, "p3", set.ids[1]);
  await expire(d, set.draft.id); // T1, 2 of 2: skipped, and on auto-draft from here
  const r = await row(d, set.draft.id);
  assert.deepEqual(owedPicksOf(r), [1, 4]);
  assert.equal(r.poolFilter.options.autoDraft[set.ids[0]], "missed");
  // The manager's own make-up pick is back at the keyboard, as a pick on the clock is.
  await makeOwedPick(d, { draftId: set.draft.id, pickNo: 1, playerId: "p1", franchiseIds: [set.ids[0]], madeBy: "user" }, NOW);
  assert.equal((await row(d, set.draft.id)).poolFilter.options.autoDraft, undefined);
});

test("Undo: a make-up pick goes back to owed and the clock stays; going back past a skip brings it up in order", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids, league } = await seed(d, { teams: 3, rounds: 1 });
  await startDraft(d, draft.id, NOW);
  await expire(d, draft.id); // pick 1 owed
  await pickAs(d, draft.id, 2, "p2", ids[1]);
  await makeOwedPick(d, { draftId: draft.id, pickNo: 1, playerId: "p1", franchiseIds: [ids[0]], madeBy: "user" }, NOW);
  const before = await row(d, draft.id);
  assert.equal(before.currentPickNo, 3);

  await undoLastPick(d, draft.id, "c", NOW);
  let r = await row(d, draft.id);
  assert.equal(r.currentPickNo, 3, "the clock did not move");
  assert.equal(new Date(r.currentPickDeadline).getTime(), new Date(before.currentPickDeadline).getTime());
  assert.deepEqual(owedPicksOf(r), [1], "the pick is owed again");
  assert.equal((await sels(d, draft.id)).some((s: any) => s.pickNo === 1), false);

  // Undo again: pick 2 goes back on the clock and pick 1 stays owed behind it.
  await undoLastPick(d, draft.id, "c", NOW);
  r = await row(d, draft.id);
  assert.equal(r.currentPickNo, 2);
  assert.deepEqual(owedPicksOf(r), [1]);

  // Undo past a skip: a pick made before it goes back on the clock and the skipped pick comes up again in order.
  const two = await seed(d, { teams: 3, rounds: 1 });
  await startDraft(d, two.draft.id, NOW);
  await pickAs(d, two.draft.id, 1, "p1", two.ids[0]);
  await expire(d, two.draft.id); // pick 2 owed
  await undoLastPick(d, two.draft.id, "c", NOW);
  r = await row(d, two.draft.id);
  assert.equal(r.currentPickNo, 1);
  assert.deepEqual(owedPicksOf(r), []);
  await pickAs(d, two.draft.id, 1, "p1", two.ids[0]);
  assert.equal((await row(d, two.draft.id)).currentPickNo, 2, "pick 2 is a fresh pick again");
  await expire(d, two.draft.id);
  assert.deepEqual(owedPicksOf(await row(d, two.draft.id)), [2], "and may skip again");

  // After the draft: Undo takes the pick made last, reopens the draft and it finishes again.
  await pickAs(d, draft.id, 2, "p2", ids[1]);
  await pickAs(d, draft.id, 3, "p3", ids[2]);
  await pickAs(d, draft.id, 1, "p1", ids[0]); // last clock
  assert.equal((await row(d, draft.id)).status, "complete");
  await undoLastPick(d, draft.id, "c", NOW);
  r = await row(d, draft.id);
  assert.equal(r.status, "active");
  assert.equal(r.currentPickNo, 1);
  assert.equal((await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p1")))).length, 0, "his roster row came off");
  await pickAs(d, draft.id, 1, "p9", ids[0]);
  assert.equal((await row(d, draft.id)).status, "complete");
  assert.equal((await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "p9")))).length, 1, "the re-made pick filled the roster");
});

test("Finish Draft Now ends what is owed: those picks stay empty and the draft hands off", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids, league } = await seed(d);
  await startDraft(d, draft.id, NOW);
  await expire(d, draft.id);
  await pickAs(d, draft.id, 2, "p2", ids[1]);
  await finishDraft(d, draft.id, "c", NOW);
  const r = await row(d, draft.id);
  assert.equal(r.status, "complete");
  assert.deepEqual(owedPicksOf(r), []);
  assert.equal((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].state, "in_season");
});

test("Undo's pick, and where the option is offered", () => {
  const rows = [{ pickNo: 5, madeBy: "user", createdAt: "2027-03-10T10:00:00Z" }, { pickNo: 2, madeBy: "user", createdAt: "2027-03-10T11:00:00Z" }, { pickNo: 9, madeBy: "keeper", createdAt: "2027-03-10T12:00:00Z" }];
  assert.equal(undoTargetOf(rows, { options: {} })?.pickNo, 5, "off: the last pick on the board");
  assert.equal(undoTargetOf(rows, { options: { skipOnExpiry: true } })?.pickNo, 2, "on: the pick made last");
  assert.equal(undoTargetOf([], {}), null);

  assert.equal(skipOnExpiryOffered({ mode: "slow", type: "startup" }, false), true);
  assert.equal(skipOnExpiryOffered({ mode: "live", type: "rookie" }, false), true);
  assert.equal(skipOnExpiryOffered({ mode: "slow", type: "startup" }, true), false, "not an auction");
  assert.equal(skipOnExpiryOffered({ mode: "offline", type: "startup" }, false), false);
  assert.equal(skipOnExpiryOffered({ mode: "slow", type: "supplemental" }, false), false);
  assert.equal(skipOnExpiryOffered({ mode: "slow", type: "reserve" }, false), false);

  const c = { rounds: 10, mode: "slow" as const };
  assert.deepEqual(validateDraftOptions({ skipOnExpiry: true }, c), []);
  assert.deepEqual(validateDraftOptions({ skipOnExpiry: true }, { ...c, type: "rookie" }), []);
  assert.match(validateDraftOptions({ skipOnExpiry: true }, { ...c, type: "supplemental" }).join(), /startup and rookie/);
  assert.match(validateDraftOptions({ skipOnExpiry: true }, { ...c, mode: "offline" }).join(), /no clock/);
  assert.deepEqual(normalizeDraftOptions({ skipOnExpiry: true, owedPicks: [1, 2] }), { skipOnExpiry: true }, "the owed list is the engine's, never the client's");
  assert.deepEqual(normalizeDraftOptions({ skipOnExpiry: false }), {});
  assert.match(funFormatProblem({ options: { skipOnExpiry: true } }, "long_ball") ?? "", /Skipped picks are for/);
  assert.equal(owedPickLine(["3.05"]), "You owe pick 3.05. Draft a player any time to make it.");
  assert.equal(owedPickLine(["3.05", "7.01"]), "You owe 2 picks, starting with 3.05. Draft a player any time to make it.");
});

test("settings: Draft Settings switches it before the start; the plan sends it; the Rules page says it", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft } = await seed(d, { skip: false });
  const on: any = await updateDraftSetup(d, draft.id, { skipOnExpiry: true }, "c", NOW);
  assert.equal(on.draft.poolFilter.options.skipOnExpiry, true);
  const off: any = await updateDraftSetup(d, draft.id, { skipOnExpiry: false }, "c", NOW);
  assert.equal(off.draft.poolFilter.options.skipOnExpiry, undefined);
  await startDraft(d, draft.id, NOW);
  assert.equal(await code(updateDraftSetup(d, draft.id, { skipOnExpiry: true }, "c", NOW)), "bad_state");
  const supp = await seed(d, { skip: false, type: "supplemental" });
  assert.equal(await code(updateDraftSetup(d, supp.draft.id, { skipOnExpiry: true }, "c", NOW)), "bad_request");

  const plan = { ...defaultDraftPlan("dynasty", { C: 1 }, 12), key: "slow_snake" as const, splitMinors: true, skipOnExpiry: true };
  assert.deepEqual(draftRequestOf(plan)!.options, { skipOnExpiry: true });
  assert.equal(draftRequestOf({ ...plan, key: "auction" })!.options, undefined, "an auction has no pick clock to skip");
  assert.equal((minorsDraftRequestOf(plan, 4)!.options as any)?.skipOnExpiry, undefined, "the MiLB draft stays as it was");

  const [rule] = draftRuleRows({ type: "startup", format: "snake", options: { skipOnExpiry: true } });
  assert.equal(rule.label, "Skip the Pick When the Clock Expires");
  assert.match(rule.value, /can make that pick any time/);
  assert.deepEqual(draftRuleRows({ type: "startup", format: "auction", options: { skipOnExpiry: true } }), []);
});
