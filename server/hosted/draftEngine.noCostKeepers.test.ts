/**
 * PD7: in a keeper league whose keepers cost nothing, a snake draft gives each team one pick fewer for
 * each player it keeps, taken from the team's last picks. The keepers sit in those slots from the start, the clock skips
 * them, and every team ends with keepers plus picks equal to the picks it held. Draft setup refuses rounds that leave a
 * team no room for its keepers.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, asc, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftEvents, hostedDraftPicks, hostedDraftChat } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { startDraft, applyPick, ownerForPick, runAutomatedDraft, undoLastPick, keepersOverPicksLine } from "./draftEngine";
import { createDraftForLeague } from "./draftSetup";
import { updateDraftSetup } from "./draftOrder";
import { resetSchemaProbe } from "./schemaProbe";
import { assignLastPickSlots, keepersFillLastPicks, keepersTakePicks, keeperRoundsProblem, keeperRuleSentences, mostKeptPerTeam, NO_COST_SNAKE_SENTENCE } from "@shared/hosted/keeperCost";

const NOW = Date.UTC(2027, 2, 10, 16, 0, 0);
const POOL = Array.from({ length: 80 }, (_, i) => `p${i + 1}`);
let uniq = 9600;
const NO_COST = { keepers: { count: 3, costType: "none", cutSeason: 2027 } };
const errText = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof Error ? e.message : String(e); } };

async function seed(db: any, opts: { teams?: number; rounds?: number; settings?: any; picks?: boolean; options?: any } = {}) {
  resetSchemaProbe();
  const teams = opts.teams ?? 3;
  const rounds = opts.rounds ?? 4;
  const [league] = await db.insert(hostedLeagues).values({ name: "No Cost", leagueType: "keeper", kind: "dynasty", commissionerUserId: "c", teamCount: teams, seasonYear: 2027, inviteCode: `nc-${uniq++}`, state: "predraft", settings: opts.settings ?? NO_COST }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `nc-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", rounds, pickClockSeconds: 3600, draftOrder: franchises.map((f) => f.id), poolFilter: { kind: "universe", ...(opts.options ? { options: opts.options } : {}) } }).returning();
  if (opts.picks) for (const f of franchises) for (let r = 1; r <= rounds; r++) await db.insert(hostedDraftPicks).values({ leagueId: league.id, season: 2027, round: r, originalFranchiseId: f.id, currentFranchiseId: f.id });
  return { league, franchises, ids: franchises.map((f) => f.id as string), draft };
}

const keep = (d: any, leagueId: string, franchiseId: string, ids: string[]) =>
  d.insert(hostedRosters).values(ids.map((playerId, i) => ({ leagueId, franchiseId, playerId, slot: "bench", keeper: false, acquiredVia: "draft", acquiredAt: new Date(NOW - 10_000 + i * 1000) })));
const trade = (d: any, round: number, from: string, to: string) => d.update(hostedDraftPicks).set({ currentFranchiseId: to }).where(and(eq(hostedDraftPicks.round, round), eq(hostedDraftPicks.originalFranchiseId, from)));
const row = async (d: any, id: string) => (await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, id)))[0];
const sels = (d: any, id: string) => d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, id)).orderBy(asc(hostedDraftSelections.pickNo));
const countsBy = (rows: any[], ids: string[]) => ids.map((id) => rows.filter((s) => s.franchiseId === id).length);
async function runToEnd(d: any, draftId: string) {
  let n = 100;
  for (let r = await row(d, draftId); r.status === "active" && n-- > 0; r = await row(d, draftId)) {
    const owner = await ownerForPick(d, r, r.currentPickNo);
    await applyPick(d, { draftId, pickNo: r.currentPickNo, playerId: `x${r.currentPickNo}`, franchiseId: owner.franchiseId, madeBy: "user" }, NOW);
  }
}

test("the seat rule: the last round the team holds first, then the one before it; traded and doubled rounds; too many", () => {
  assert.deepEqual(assignLastPickSlots([{ playerId: "a" }, { playerId: "b" }], 5).slots, [{ playerId: "b", round: 4 }, { playerId: "a", round: 5 }]);
  // Round 5 traded away, round 4 holds two picks.
  const held = new Map([[1, 1], [2, 1], [3, 1], [4, 2], [5, 0]]);
  assert.deepEqual(assignLastPickSlots([{ playerId: "a" }, { playerId: "b" }, { playerId: "c" }], 5, held).slots.map((s) => [s.playerId, s.round]), [["c", 3], ["a", 4], ["b", 4]]);
  const over = assignLastPickSlots([{ playerId: "a" }, { playerId: "b" }, { playerId: "c" }], 2);
  assert.deepEqual([over.slots.length, over.dropped], [2, ["c"]], "a keeper with no pick left is dropped, as under a pick cost");
  assert.equal(keepersFillLastPicks(NO_COST), true);
  assert.equal(keepersFillLastPicks({ keepers: { count: 3, costType: "salary" } }), false, "salary keepers are left as they were");
  assert.equal(keepersFillLastPicks({ keepers: { count: 0 } }), false);
  assert.equal(keepersTakePicks({ keepers: { count: 3, costType: "pick", cost: { model: "draft_round" } } }), true);
});

test("the rounds guard and the rules wording", () => {
  assert.match(keeperRoundsProblem(NO_COST, 2, "snake", 3) ?? "", /a team keeping 3 players needs at least 3 rounds\. Set Rounds to 3 or more, or lower Keepers per Team\./);
  assert.equal(keeperRoundsProblem(NO_COST, 3, "snake", 3), null, "every pick a keeper still fits");
  assert.equal(keeperRoundsProblem(NO_COST, 2, "auction", 3), null, "an auction counts keepers against its spots");
  assert.equal(keeperRoundsProblem(NO_COST, 2, "snake", 0), null, "a new league's first draft keeps nobody");
  assert.match(keeperRoundsProblem(NO_COST, 1, "snake", 2) ?? "", /a team keeping 2 players needs at least 2 rounds/, "the most any team can keep now");
  assert.deepEqual([mostKeptPerTeam(NO_COST, 0), mostKeptPerTeam(NO_COST, 2), mostKeptPerTeam(NO_COST, 23)], [0, 2, 3]);
  assert.ok(keeperRoundsProblem({ keepers: { count: 4, costType: "pick", cost: { model: "flat_rounds" } } }, 3, null, 4), "pick-cost keepers are guarded the same way");
  assert.equal(keeperRoundsProblem({ keepers: { count: 4, costType: "salary", salaryCap: { enabled: true } } }, 3, "snake", 4), null);
  assert.deepEqual(keeperRuleSentences(NO_COST).slice(0, 2), ["Kept players carry over at no cost.", NO_COST_SNAKE_SENTENCE]);
  assert.equal(keeperRuleSentences({ keepers: { count: 3, costType: "salary" } }).includes(NO_COST_SNAKE_SENTENCE), false);
  assert.equal(keepersOverPicksLine("T1", 5, 4), "T1 keeps 5 players but holds 4 picks in this draft, so one keeper takes no pick and the team makes no picks.");
});

test("No Cost keepers take each team's last picks at the start; the clock skips them and every team ends at its held picks", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids, draft } = await seed(d, { picks: true });
  const [A, B, C] = ids;
  await keep(d, league.id, A, ["a1", "a2"]);
  await keep(d, league.id, B, ["b1"]);
  await keep(d, league.id, C, ["c1"]);
  // B traded its round 4 pick to C: B's keeper sits in round 3, and C holds two round 4 picks (one keeper, one pick).
  await trade(d, 4, B, C);
  await startDraft(d, draft.id, NOW);
  const seated = (await sels(d, draft.id)).map((s: any) => [s.playerId, s.round, s.pickNo, s.madeBy]);
  // 3 teams: round 3 runs 7 A, 8 B, 9 C; round 4 runs 10 C, 11 B (now C's), 12 A.
  assert.deepEqual(seated, [["a2", 3, 7, "keeper"], ["b1", 3, 8, "keeper"], ["c1", 4, 10, "keeper"], ["a1", 4, 12, "keeper"]]);
  const loaded = (await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draft.id))).find((e: any) => e.type === "keepers_loaded");
  assert.deepEqual([loaded.payload.count, loaded.payload.model, loaded.payload.lastPicks, loaded.payload.dropped], [4, "none", true, []]);
  assert.equal((await row(d, draft.id)).currentPickNo, 1);
  // Through round 2, then pick 7 and 8 are keepers: pick 9 is next.
  for (let pn = 1; pn <= 6; pn++) { const r = await row(d, draft.id); await applyPick(d, { draftId: draft.id, pickNo: r.currentPickNo, playerId: `x${pn}`, madeBy: "commissioner" }, NOW); }
  assert.equal((await row(d, draft.id)).currentPickNo, 9, "the keeper slots at picks 7 and 8 are skipped");
  // Undo walks back to pick 6, never a keeper row.
  await undoLastPick(d, draft.id, "c", NOW);
  assert.equal((await row(d, draft.id)).currentPickNo, 6);
  await runToEnd(d, draft.id);
  const r = await row(d, draft.id);
  assert.equal(r.status, "complete", "the draft ends after the last open pick, the last slot a keeper's");
  const all = await sels(d, draft.id);
  assert.deepEqual(countsBy(all, ids), [4, 3, 5], "keepers plus picks equal the picks each team held");
  assert.deepEqual(countsBy(all.filter((s: any) => s.madeBy !== "keeper"), ids), [2, 2, 4]);
});

test("Equal Roster Size and Run Automated Draft agree with the keeper slots", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const one = await seed(d, { picks: true, options: { equalRosters: true } });
  await keep(d, one.league.id, one.ids[0], ["a1", "a2"]);
  await trade(d, 2, one.ids[1], one.ids[2]);
  await startDraft(d, one.draft.id, NOW);
  await runToEnd(d, one.draft.id);
  assert.deepEqual(countsBy(await sels(d, one.draft.id), one.ids), [4, 4, 4], "every team ends one player per round, keepers counted");

  const two = await seed(d);
  await keep(d, two.league.id, two.ids[1], ["b1", "b2", "b3"]);
  await runAutomatedDraft(d, two.draft.id, POOL, "c", NOW);
  const all = await sels(d, two.draft.id);
  assert.equal((await row(d, two.draft.id)).status, "complete");
  assert.deepEqual(all.filter((s: any) => s.madeBy === "keeper").map((s: any) => [s.playerId, s.round]), [["b3", 2], ["b2", 3], ["b1", 4]], "the same slots as a normal start");
  assert.deepEqual(countsBy(all, two.ids), [4, 4, 4]);
});

test("more keepers than picks: the extra keeper takes no pick and the room hears the numbers", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids, draft } = await seed(d, { rounds: 2 });
  await keep(d, league.id, ids[0], ["a1", "a2", "a3"]);
  await startDraft(d, draft.id, NOW);
  const all = await sels(d, draft.id);
  assert.deepEqual(all.map((s: any) => s.playerId), ["a2", "a1"], "two picks, two keepers seated");
  const loaded = (await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draft.id))).find((e: any) => e.type === "keepers_loaded");
  assert.deepEqual(loaded.payload.dropped, [{ franchiseId: ids[0], playerIds: ["a3"], held: 2 }]);
  const chat = await d.select().from(hostedDraftChat).where(eq(hostedDraftChat.draftId, draft.id));
  assert.ok(chat.some((m: any) => m.body === keepersOverPicksLine("T1", 3, 2)));
  assert.equal((await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).length, 3, "the extra keeper stays on the roster");
});

test("a draft already running keeps the slots it started with", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  // Started before the change: no keeper count then, so nothing was seated.
  const { league, ids, draft } = await seed(d, { settings: { keepers: { count: 0 } } });
  await keep(d, league.id, ids[0], ["a1"]);
  await startDraft(d, draft.id, NOW);
  await d.update(hostedLeagues).set({ settings: NO_COST }).where(eq(hostedLeagues.id, league.id));
  await runToEnd(d, draft.id);
  const all = await sels(d, draft.id);
  assert.equal(all.some((s: any) => s.madeBy === "keeper"), false);
  assert.deepEqual(countsBy(all, ids), [4, 4, 4], "every round runs, as the draft started");
});

test("draft setup refuses rounds that leave no room for the keepers; a cut below it is refused, a raise is not", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises, ids, draft } = await seed(d, { rounds: 2 });
  // One startup or rookie draft a season (DS5): each schedule below runs with no other such draft in the league.
  const made = await seed(d, { rounds: 2 });
  const clear = () => d.delete(hostedDrafts).where(eq(hostedDrafts.leagueId, made.league.id));
  const ctx = { league: { ...made.league, kind: "dynasty" }, franchises: made.franchises, actorUserId: "c" };
  await clear();
  assert.equal(await errText(createDraftForLeague(d, ctx, { mode: "slow", rounds: 2, draftOrder: made.ids, pickClockSeconds: 3600 })), null, "nobody is rostered yet, so nobody can be kept");
  await clear();
  await keep(d, made.league.id, made.ids[0], ["a1", "a2", "a3", "a4"]);
  assert.match(await errText(createDraftForLeague(d, ctx, { mode: "slow", rounds: 2, draftOrder: made.ids, pickClockSeconds: 3600 })) ?? "", /needs at least 3 rounds/);
  assert.equal(await errText(createDraftForLeague(d, ctx, { mode: "slow", rounds: 2, draftOrder: made.ids, pickClockSeconds: 3600, type: "rookie" })), null, "a rookie draft seats no keepers");
  await keep(d, league.id, ids[0], ["c1", "c2", "c3", "c4"]);
  // The seeded draft is already short (2 rounds): raising it to 3 goes through, cutting a 4-round draft to 2 does not.
  await updateDraftSetup(d, draft.id, { rounds: 3 }, "c", NOW);
  assert.equal((await row(d, draft.id)).rounds, 3);
  const other = await seed(d, { rounds: 4 });
  await keep(d, other.league.id, other.ids[1], ["b1", "b2", "b3"]);
  assert.match(await errText(updateDraftSetup(d, other.draft.id, { rounds: 2 }, "c", NOW)) ?? "", /needs at least 3 rounds/);
  await updateDraftSetup(d, other.draft.id, { rounds: 3 }, "c", NOW);
  assert.equal((await row(d, other.draft.id)).rounds, 3);
});
