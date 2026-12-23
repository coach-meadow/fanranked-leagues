/**
 * Draft Setup's run rules: Until Rosters Are Full, a full team's picks
 * skipped, a pass that ends a team's draft and the commissioner putting it back in, a pick into a named roster spot,
 * Minors picks left out of a full roster, and the season's leftover pick rows spent with the draft.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { asc, eq, isNull } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftEvents, hostedDraftPicks, hostedDraftChat } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { startDraft, applyPick, ownerForPick, passPick, putTeamBackIn, runAutomatedDraft } from "./draftEngine";
import { resetSchemaProbe } from "./schemaProbe";
import { draftOptionsOf } from "@shared/hosted/draftMath";

const NOW = Date.UTC(2027, 2, 10, 16, 0, 0);
let uniq = 7700;
// Full at 3 (C, OF, BN); IL and MiLB spots never count. Keepers cost salary, so they sit on rosters and take no pick.
const SETTINGS = { keepers: { count: 3, costType: "salary" }, roster: { slots: { C: 1, OF: 1, BN: 1, IL: 1, MiLB: 2 } } };
const errText = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof Error ? e.message : String(e); } };

async function seed(db: any, opts: { rounds?: number; options?: any; settings?: any; pickRounds?: number } = {}) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Until Full", leagueType: "keeper", kind: "dynasty", commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `uf-${uniq++}`, state: "predraft", settings: opts.settings ?? SETTINGS }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < 3; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `uf-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  const rounds = opts.rounds ?? 1;
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", rounds, pickClockSeconds: 3600, draftOrder: franchises.map((f) => f.id), poolFilter: { kind: "universe", ...(opts.options ? { options: opts.options } : {}) } }).returning();
  for (const f of franchises) for (let r = 1; r <= (opts.pickRounds ?? 0); r++) await db.insert(hostedDraftPicks).values({ leagueId: league.id, season: 2027, round: r, originalFranchiseId: f.id, currentFranchiseId: f.id });
  return { league, ids: franchises.map((f) => f.id as string), draft };
}

const keep = (d: any, leagueId: string, franchiseId: string, ids: string[], slot = "bench") =>
  d.insert(hostedRosters).values(ids.map((playerId, i) => ({ leagueId, franchiseId, playerId, slot, keeper: true, acquiredVia: "draft", acquiredAt: new Date(NOW - 10_000 + i * 1000) })));
const row = async (d: any, id: string) => (await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, id)))[0];
const sels = (d: any, id: string) => d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, id)).orderBy(asc(hostedDraftSelections.pickNo));
const pickers = async (d: any, id: string): Promise<string[]> => (await sels(d, id)).map((s: any) => s.franchiseId as string);
async function pickNow(d: any, draftId: string, extra: { slot?: string } = {}) {
  const r = await row(d, draftId);
  const owner = await ownerForPick(d, r, r.currentPickNo);
  return applyPick(d, { draftId, pickNo: r.currentPickNo, playerId: `x${r.currentPickNo}`, franchiseId: owner.franchiseId, madeBy: "user", ...extra }, NOW);
}
async function runToEnd(d: any, draftId: string) {
  for (let n = 100, r = await row(d, draftId); r.status === "active" && n-- > 0; r = await row(d, draftId)) await pickNow(d, draftId);
}

test("Until Rosters Are Full: rounds are added for the teams with open spots, full teams are skipped, keepers take no pick", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids, draft } = await seed(d, { options: { untilFull: true }, pickRounds: 5 });
  const [A, B, C] = ids;
  await keep(d, league.id, A, ["a1"]);
  await keep(d, league.id, C, ["c1", "c2"]);
  await keep(d, league.id, C, ["c3"], "minors"); // a Minors spot never counts toward full
  await startDraft(d, draft.id, NOW);
  assert.equal((await sels(d, draft.id)).length, 0, "keepers that take no pick: nobody is seated on a pick");
  const base = draftOptionsOf(await row(d, draft.id)).fillBase;
  assert.deepEqual(base, { fullAt: 3, held: { [A]: 1, [B]: 0, [C]: 2 } });
  await runToEnd(d, draft.id);
  const r = await row(d, draft.id);
  assert.equal(r.status, "complete");
  // Round 1: A, B, C (C is full). Round 2 snakes back: B, A (C skipped; A is full). Round 3: B.
  assert.deepEqual(await pickers(d, draft.id), [A, B, C, B, A, B]);
  assert.equal(r.rounds, 3, "two rounds added to the one the draft was set with");
  const skipped = (await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draft.id))).filter((e: any) => e.type === "picks_skipped").flatMap((e: any) => e.payload.picks);
  assert.ok(skipped.length >= 2 && skipped.every((p: any) => p.reason === "full"));
  const unspent = await d.select().from(hostedDraftPicks).where(isNull(hostedDraftPicks.usedByDraftId));
  assert.equal(unspent.length, 0, "rounds 4 and 5, never reached, are spent with the draft");
});

test("a pass ends the team's draft; the commissioner puts it back in and its next pick comes up", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { ids, draft } = await seed(d, { rounds: 3, options: { passEnds: true } });
  const [A, B, C] = ids;
  await startDraft(d, draft.id, NOW);
  await pickNow(d, draft.id); // 1 A
  assert.equal(await errText(passPick(d, { draftId: draft.id, pickNo: 2, franchiseId: A, madeBy: "user" }, NOW)), "franchise is not on the clock");
  await passPick(d, { draftId: draft.id, pickNo: 2, franchiseId: B, madeBy: "user" }, NOW); // B is out
  assert.deepEqual(draftOptionsOf(await row(d, draft.id)).passedOut, [B]);
  const chat = await d.select().from(hostedDraftChat).where(eq(hostedDraftChat.draftId, draft.id));
  assert.ok(chat.some((m: any) => m.body === "T2 passed. The rest of its picks are skipped unless the commissioner puts the team back in."));
  await pickNow(d, draft.id); // 3 C
  await pickNow(d, draft.id); // 4 C (round 2 snakes back)
  assert.equal((await row(d, draft.id)).currentPickNo, 6, "B's pick 5 is skipped");
  await putTeamBackIn(d, { draftId: draft.id, franchiseId: B, actorUserId: "c" }, NOW);
  assert.equal(await errText(putTeamBackIn(d, { draftId: draft.id, franchiseId: B, actorUserId: "c" }, NOW)), "That team has not passed, so it is still in the draft.");
  await runToEnd(d, draft.id);
  // 6 A, then round 3: 7 A, 8 B (back in), 9 C.
  assert.deepEqual(await pickers(d, draft.id), [A, C, C, A, A, B, C]);
  assert.equal((await row(d, draft.id)).status, "complete");
});

test("a draft that did not opt in: a manager still may not pass outside a supplemental draft", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { ids, draft } = await seed(d, { rounds: 2 });
  await startDraft(d, draft.id, NOW);
  assert.equal(draftOptionsOf(await row(d, draft.id)).fillBase, undefined, "no run rule, no start counts");
  assert.equal(await errText(passPick(d, { draftId: draft.id, pickNo: 1, franchiseId: ids[0], madeBy: "user" }, NOW)), "only supplemental drafts allow a pass");
  await runToEnd(d, draft.id);
  assert.equal((await sels(d, draft.id)).length, 6, "every pick of both rounds is made");
});

test("Into a Roster Spot: the pick lands in the spot named; a used spot, a spot he does not fit and a reserve spot are refused", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`INSERT INTO players (id, name, team, positions, mlbam_id) VALUES ('x1', 'Catcher One', 'SEA', ARRAY['C'], NULL), ('x2', 'Outfielder Two', 'NYY', ARRAY['OF'], NULL), ('x3', 'Catcher Three', 'LAD', ARRAY['C'], NULL)`);
  const { league, ids, draft } = await seed(d, { rounds: 4, options: { placeInSlot: true, skipFull: true } });
  const [A, B, C] = ids;
  await keep(d, league.id, A, ["a1"]); // seated on the bench
  await startDraft(d, draft.id, NOW);
  assert.deepEqual(draftOptionsOf(await row(d, draft.id)).fillBase?.seats?.[A], { BN: 1 });
  assert.equal(await errText(pickNow(d, draft.id, { slot: "BN" })), "No BN spot is open on this roster.");
  assert.equal(await errText(pickNow(d, draft.id, { slot: "IL" })), "Pick a roster spot for this player.");
  assert.equal(await errText(pickNow(d, draft.id, { slot: "OF" })), "This player does not fit the OF spot.");
  await pickNow(d, draft.id, { slot: "C" }); // 1 A: x1 at C
  assert.equal((await d.select().from(hostedRosters).where(eq(hostedRosters.playerId, "x1")))[0]?.slot, "C");
  assert.equal(draftOptionsOf(await row(d, draft.id)).pickSlots?.["1"], "C");
  await pickNow(d, draft.id, { slot: "OF" }); // 2 B: x2 at OF
  await pickNow(d, draft.id, { slot: "BN" }); // 3 C: x3 on the bench
  assert.equal((await d.select().from(hostedRosters).where(eq(hostedRosters.playerId, "x3")))[0]?.slot, "bench");
  await runToEnd(d, draft.id); // no spot named: the server places each pick
  // A is full after one more pick (keeper + C + 1); B and C after two more.
  const made = await pickers(d, draft.id);
  assert.deepEqual([A, B, C].map((id) => made.filter((x) => x === id).length), [2, 3, 3]);
});

test("Into a Roster Spot with no spot sent: the server places each pick, a starting spot he fits, then the bench, then Minors", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`INSERT INTO players (id, name, team, positions, mlbam_id) VALUES ('x1', 'Catcher One', 'SEA', ARRAY['C'], NULL), ('x2', 'Catcher Two', 'NYY', ARRAY['C'], NULL), ('x3', 'Outfielder Three', 'LAD', ARRAY['OF'], NULL), ('x4', 'Catcher Four', 'SEA', ARRAY['C'], NULL), ('x5', 'Catcher Five', 'NYY', ARRAY['C'], NULL)`);
  const { draft } = await seed(d, { rounds: 2, options: { placeInSlot: true } });
  await startDraft(d, draft.id, NOW);
  for (let i = 0; i < 4; i++) await pickNow(d, draft.id); // A x1, B x2, C x3, C x4 (snake)
  const slots = draftOptionsOf(await row(d, draft.id)).pickSlots ?? {};
  assert.deepEqual([slots["1"], slots["2"], slots["3"], slots["4"]], ["C", "C", "OF", "C"], "each to the starting spot he fits");
  await pickNow(d, draft.id); // 5 B: x5, a catcher whose C spot is taken: the bench
  assert.equal(draftOptionsOf(await row(d, draft.id)).pickSlots?.["5"], "BN");
  assert.equal((await d.select().from(hostedRosters).where(eq(hostedRosters.playerId, "x5")))[0]?.slot, "bench");
});

test("Keepers Use Draft Picks: Yes (unset) seats No Cost keepers in the last picks; No seats none and fills no pick with them", async () => {
  const noCost = (usePicks?: boolean) => ({ keepers: { count: 3, costType: "none", ...(usePicks === undefined ? {} : { usePicks }) }, roster: { slots: { C: 1, OF: 1, BN: 1, IL: 1, MiLB: 2 } } });
  for (const usePicks of [undefined, false]) {
    const { db } = await createTestDb();
    const d: any = db;
    const { league, ids, draft } = await seed(d, { rounds: 3, settings: noCost(usePicks) });
    await keep(d, league.id, ids[0], ["a1", "a2"]);
    await startDraft(d, draft.id, NOW);
    const kept = (await sels(d, draft.id)).filter((s: any) => s.madeBy === "keeper");
    if (usePicks === undefined) assert.deepEqual(kept.map((s: any) => [s.round, s.playerId]).sort(), [[2, "a2"], [3, "a1"]], "Yes: the team's last two picks, as before");
    else {
      assert.equal(kept.length, 0, "No: no keeper sits in a pick");
      await runToEnd(d, draft.id);
      const all = await sels(d, draft.id);
      assert.equal(all.length, 9, "every one of the 9 picks is a new player");
      assert.ok(all.every((s: any) => s.madeBy !== "keeper" && !["a1", "a2"].includes(s.playerId)), "no pick is filled with a keeper");
    }
  }
});

test("a pick made again where an undone pick sat drops that pick's old spot, so the new one counts on its own", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft } = await seed(d, { rounds: 2, options: { skipFull: true } });
  await startDraft(d, draft.id, NOW);
  // Pick 1 had gone to a Minors spot and was undone: its spot is still on the draft.
  const { saveDraftOptions } = await import("./draftOptions");
  await saveDraftOptions(d, draft.id, { pickSlots: { "1": "MiLB" } });
  await pickNow(d, draft.id);
  assert.equal(draftOptionsOf(await row(d, draft.id)).pickSlots?.["1"], undefined);
});

test("Run Automated Draft follows the run rules too", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids, draft } = await seed(d, { options: { untilFull: true } });
  await keep(d, league.id, ids[2], ["c1", "c2", "c3"]); // C is full before the draft
  await runAutomatedDraft(d, draft.id, Array.from({ length: 40 }, (_, i) => `p${i + 1}`), "c", NOW);
  const made = await pickers(d, draft.id);
  assert.equal((await row(d, draft.id)).status, "complete");
  assert.deepEqual(ids.map((id) => made.filter((x) => x === id).length), [3, 3, 0]);
});
