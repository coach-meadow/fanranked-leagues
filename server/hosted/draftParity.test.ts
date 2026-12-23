/**
 * Draft room parity: linear order, round clocks, resume with the time left,
 * pick-from-queue, the automated draft, pick trades on the clock, and reserve drafts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftEvents, hostedDraftPicks, hostedNotifications } from "../../shared/models/hostedLeagues";
import { ensureStartupPicks, generatePicks } from "./picks";
import { populateRostersFromDraft, reserveCaps, reserveSlotFor } from "./rosterEngine";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { startDraft, applyPick, expireCurrentPick, pickNoInRound, pauseDraft, resumeDraft, reassignClockAfterPickTrade, setQueue, runAutomatedDraft } from "./draftEngine";
import { resetSchemaProbe } from "./schemaProbe";
import { and, eq, asc } from "drizzle-orm";

const NOW = Date.UTC(2027, 2, 10, 16, 0, 0);
let uniq = 9700;

export async function seedParity(db: any, opts: { teams?: number; rounds?: number; settings?: any; options?: any; type?: string; pickClockSeconds?: number } = {}) {
  resetSchemaProbe();
  const teams = opts.teams ?? 4; const rounds = opts.rounds ?? 3;
  const [league] = await db.insert(hostedLeagues).values({ name: "Parity", leagueType: "keeper", commissionerUserId: "c", teamCount: teams, seasonYear: 2027, inviteCode: `dp-${uniq++}`, state: "predraft", settings: opts.settings ?? {} }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `dp-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  const poolFilter: any = { kind: "universe", ...(opts.options ? { options: opts.options } : {}) };
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: opts.type ?? "startup", mode: "slow", rounds, pickClockSeconds: opts.pickClockSeconds ?? 3600, draftOrder: franchises.map((f) => f.id), poolFilter }).returning();
  return { league, franchises, draft, ids: franchises.map((f) => f.id as string) };
}

test("linear order: every round runs in round one's order, on the clock and on the board", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seedParity(d, { options: { order: "linear" } });
  const r: any = await startDraft(d, draft.id, NOW);
  assert.equal(r.onClock, ids[0]);
  const seen: string[] = [];
  for (let pn = 1; pn <= 8; pn++) {
    const res: any = await applyPick(d, { draftId: draft.id, pickNo: pn, playerId: `p${pn}`, madeBy: "commissioner" }, NOW);
    seen.push(res.selection.franchiseId);
  }
  assert.deepEqual(seen, [...ids, ...ids], "round two repeats round one");
});

test("linear order: keeper slots land in the team's linear pick of that round", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const ledger = { k1: { via: "draft", round: 3, season: 2026, kept: 1, keptTotal: 1, lockedRound: 2, at: "2027-03-01T00:00:00Z", source: "lock" } };
  const settings = { keepers: { count: 3, cutSeason: 2027, cost: { model: "draft_round", escalation: 1, floor: "not_keepable", undrafted: { kind: "fixed", round: 3 }, collision: "earlier" } }, keeperLedger: ledger };
  const { league, draft, ids } = await seedParity(d, { settings, options: { order: "linear" } });
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: ids[0], playerId: "k1", slot: "bench", keeper: false, acquiredVia: "draft" });
  await startDraft(d, draft.id, NOW);
  const sels = await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id)).orderBy(asc(hostedDraftSelections.pickNo));
  assert.deepEqual(sels.map((s: any) => [s.playerId, s.pickNo, s.madeBy]), [["k1", 5, "keeper"]], "team 1 picks first in round two of a linear draft");
  assert.equal(pickNoInRound(ids[0], 2, ids, false, {}, new Set(), "linear"), 5);
  assert.equal(pickNoInRound(ids[0], 2, ids, false), 8, "the snake default is unchanged");
  const ev = await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draft.id)).orderBy(asc(hostedDraftEvents.seq));
  assert.ok(ev.some((e: any) => e.type === "keepers_loaded"));
});

test("round clocks: rounds one and two run on the long clock, round three on the pick clock", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft } = await seedParity(d, { teams: 2, rounds: 3, pickClockSeconds: 4 * 3600, options: { roundClocks: [{ throughRound: 2, seconds: 8 * 3600 }] } });
  const r: any = await startDraft(d, draft.id, NOW);
  assert.equal(r.deadline.getTime(), NOW + 8 * 3600 * 1000, "round one: 8 hours");
  let res: any;
  for (let pn = 1; pn <= 4; pn++) res = await applyPick(d, { draftId: draft.id, pickNo: pn, playerId: `p${pn}`, madeBy: "commissioner" }, NOW);
  assert.equal(res.advance.deadline.getTime(), NOW + 4 * 3600 * 1000, "round three: back to 4 hours");
  const [row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(row.currentPickNo, 5);
});

test("pause and resume: the pick gets back the time it had left, not a full clock", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft } = await seedParity(d, { teams: 2, rounds: 2, pickClockSeconds: 3600 });
  await startDraft(d, draft.id, NOW);
  const paused: any = await pauseDraft(d, draft.id, "c", NOW + 20 * 60_000);
  assert.equal(paused.remainingSeconds, 40 * 60);
  const later = NOW + 5 * 3600_000;
  await resumeDraft(d, draft.id, "c", later);
  const [row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(new Date(row.currentPickDeadline).getTime(), later + 40 * 60_000);
});

test("pick traded while on the clock: the new owner is on the clock and gets the notice", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seedParity(d, { teams: 3, rounds: 2 });
  await ensureStartupPicks(d, draft, 2027, "c");
  await startDraft(d, draft.id, NOW);
  const [pick] = await d.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, draft.leagueId), eq(hostedDraftPicks.round, 1), eq(hostedDraftPicks.originalFranchiseId, ids[0])));
  await d.update(hostedDraftPicks).set({ currentFranchiseId: ids[2] }).where(eq(hostedDraftPicks.id, pick.id));
  const out = await d.transaction((tx: any) => reassignClockAfterPickTrade(tx, draft.leagueId, [pick.id], NOW + 60_000));
  assert.equal(out.moved, 1);
  const pending = (await d.select().from(hostedNotifications).where(and(eq(hostedNotifications.draftId, draft.id), eq(hostedNotifications.status, "pending"))))
    .filter((n: any) => n.type === "on_the_clock" || n.type === "clock_warning"); // WP4 4.3: the draft_started rows stay
  assert.deepEqual([...new Set(pending.map((n: any) => n.userId))], ["u3"], "only the new owner has pending clock notices");
  assert.ok(pending.some((n: any) => n.type === "on_the_clock"));
  const ev = await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draft.id)).orderBy(asc(hostedDraftEvents.seq));
  assert.equal(ev[ev.length - 1].type, "pick_reassigned");
  // The new owner makes the pick; the old one cannot.
  const res: any = await applyPick(d, { draftId: draft.id, pickNo: 1, playerId: "p1", franchiseId: ids[2], madeBy: "user" }, NOW + 120_000);
  assert.equal(res.selection.franchiseId, ids[2]);
  // An unrelated pick id moves nothing.
  const none = await d.transaction((tx: any) => reassignClockAfterPickTrade(tx, draft.leagueId, [pick.id], NOW));
  assert.equal(none.moved, 0);
});

test("pick from my queue on the clock: the team drafts its top queued player the moment it is up", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seedParity(d, { teams: 3, rounds: 2 });
  await setQueue(d, draft.id, ids[1], ["q1", "q2"], [], true, true);
  const [row0] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.deepEqual(row0.poolFilter.options.instantPick, { [ids[1]]: true });
  await startDraft(d, draft.id, NOW);
  // Team 1 takes q1, so team 2 gets its next queued player at once; team 3 is on the clock.
  const r: any = await applyPick(d, { draftId: draft.id, pickNo: 1, playerId: "q1", franchiseId: ids[0], madeBy: "user" }, NOW);
  assert.equal(r.advance.onClock, ids[2]);
  const sels = await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id)).orderBy(asc(hostedDraftSelections.pickNo));
  assert.deepEqual(sels.map((s: any) => [s.pickNo, s.playerId, s.madeBy]), [[1, "q1", "user"], [2, "q2", "autopick"]]);
  // Pick 5 is team 2 again (snake); its queue is empty, so the clock runs.
  for (const pn of [3, 4]) await applyPick(d, { draftId: draft.id, pickNo: pn, playerId: `p${pn}`, madeBy: "commissioner" }, NOW);
  const [row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(row.currentPickNo, 5);
  // Turning it on while on the clock with a queue drafts right away.
  await setQueue(d, draft.id, ids[1], ["q9"], [], true, false);
  const out: any = await setQueue(d, draft.id, ids[1], ["q9"], [], true, true);
  assert.equal(out.picked, "q9");
  const [row2] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(row2.currentPickNo, 6);
});

// One switch: "Auto-Pick From My Queue" is the instant pick. The old switch off changes neither path.
test("the old Auto-Pick switch off: the instant pick still goes at once, and without it the clock runs and then takes the queue", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids } = await seedParity(d, { teams: 3, rounds: 1 });
  await setQueue(d, draft.id, ids[1], ["q1", "q2"], [], false, true);
  await setQueue(d, draft.id, ids[2], ["q3"], [], false);
  await startDraft(d, draft.id, NOW);
  // Team 1 picks; team 2 (instant pick on) drafts its top queued player at once; team 3 (instant pick off) is on the clock.
  const r: any = await applyPick(d, { draftId: draft.id, pickNo: 1, playerId: "p1", franchiseId: ids[0], madeBy: "user" }, NOW);
  assert.equal(r.advance.onClock, ids[2]);
  const picks = async () => (await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id)).orderBy(asc(hostedDraftSelections.pickNo))).map((s: any) => [s.pickNo, s.playerId, s.madeBy]);
  assert.deepEqual(await picks(), [[1, "p1", "user"], [2, "q1", "autopick"]]);
  // Team 3's clock runs out: its queued player goes, not the best available.
  const [row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  await expireCurrentPick(d, draft.id, ["b1", "b2"], new Date(row.currentPickDeadline).getTime() + 1);
  assert.deepEqual(await picks(), [[1, "p1", "user"], [2, "q1", "autopick"], [3, "q3", "autopick"]]);
});

test("automated draft: queues first, then best available, keepers honored, picks spent, rosters filled", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const ledger = { k1: { via: "draft", round: 3, season: 2026, kept: 1, keptTotal: 1, lockedRound: 2, at: "2027-03-01T00:00:00Z", source: "lock" } };
  const settings = { keepers: { count: 3, cutSeason: 2027, cost: { model: "draft_round", escalation: 1, floor: "not_keepable", undrafted: { kind: "fixed", round: 3 }, collision: "earlier" } }, keeperLedger: ledger };
  const { league, draft, ids } = await seedParity(d, { teams: 3, rounds: 2, settings });
  await ensureStartupPicks(d, draft, 2027, "c");
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: ids[0], playerId: "k1", slot: "bench", keeper: false, acquiredVia: "draft" });
  await setQueue(d, draft.id, ids[2], ["b5", "q1"], [], false);
  const ranked = ["b1", "b2", "b3", "b4", "b5", "b6", "b7"];
  const out: any = await runAutomatedDraft(d, draft.id, ranked, "c", NOW);
  assert.equal(out.completed, true);
  assert.equal(out.keepers, 1);
  assert.equal(out.made, 5);
  const sels = await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id)).orderBy(asc(hostedDraftSelections.pickNo));
  // Snake 3 teams: 1=T1 2=T2 3=T3 (queue: b5) 4=T3 (queue: q1) 5=T2 6=T1 (k1 keeper slot).
  assert.deepEqual(sels.map((s: any) => [s.pickNo, s.franchiseId === ids[0] ? "T1" : s.franchiseId === ids[1] ? "T2" : "T3", s.playerId, s.madeBy]), [
    [1, "T1", "b1", "autopick"], [2, "T2", "b2", "autopick"], [3, "T3", "b5", "autopick"], [4, "T3", "q1", "autopick"], [5, "T2", "b3", "autopick"], [6, "T1", "k1", "keeper"],
  ]);
  const [row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(row.status, "complete");
  const open = await d.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.leagueId, league.id));
  assert.ok(open.length > 0 && open.every((p: any) => p.usedByDraftId === draft.id), "every pick row is spent");
  const rosters = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.equal(rosters.length, 6, "five drafted players plus the keeper");
  const ev = await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draft.id)).orderBy(asc(hostedDraftEvents.seq));
  assert.equal(ev.filter((e: any) => e.type === "pick_made").length, 5);
  assert.equal(ev[ev.length - 1].type, "draft_completed");
  await assert.rejects(runAutomatedDraft(d, draft.id, ranked, "c", NOW), /not started/);
});

test("days off: a pick started Friday evening with weekends off runs out Monday", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft } = await seedParity(d, { teams: 2, rounds: 1, pickClockSeconds: 4 * 3600, options: { pauseDays: [0, 6] } });
  // Fri 2027-03-12 22:00 EST = Sat 03:00Z. Two hours burn Friday, the weekend is frozen, two more burn Monday from midnight.
  const fri = Date.UTC(2027, 2, 13, 3, 0, 0);
  const r: any = await startDraft(d, draft.id, fri);
  assert.equal(r.deadline.getTime(), Date.UTC(2027, 2, 15, 6, 0, 0), "Mon 02:00 EDT (DST starts Sunday)");
});

test("reserve draft: no pick rows used, the snake owner picks, and picks land in minors spots then the bench", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, draft, ids } = await seedParity(d, { teams: 2, rounds: 2, type: "reserve", settings: { game: { rosterSlots: { MiLB: 1 } } } });
  // The season's rookie pick rows exist; team 2 holds team 1's first-rounder. A reserve draft ignores them.
  await generatePicks(d, league.id, [2027], 2, "c");
  const [p1] = await d.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.round, 1), eq(hostedDraftPicks.originalFranchiseId, ids[0])));
  await d.update(hostedDraftPicks).set({ currentFranchiseId: ids[1] }).where(eq(hostedDraftPicks.id, p1.id));
  const r: any = await startDraft(d, draft.id, NOW);
  assert.equal(r.onClock, ids[0], "the reserve draft follows its own order, not the traded rookie pick");
  for (let pn = 1; pn <= 4; pn++) await applyPick(d, { draftId: draft.id, pickNo: pn, playerId: `m${pn}`, madeBy: "commissioner" }, NOW);
  const picks = await d.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.leagueId, league.id));
  assert.ok(picks.every((p: any) => p.usedByDraftId == null), "rookie pick rows stay unused");
  // WP8: the last pick filled the rosters; a second fill adds nothing.
  const res: any = await populateRostersFromDraft(d, draft.id);
  assert.equal(res.added, 0);
  const rows = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.equal(rows.length, 4);
  const slotOf = new Map(rows.map((x: any) => [x.playerId, x.slot]));
  // Team 1 drafted m1 and m4, team 2 m2 and m3: the first of each goes to the one minors spot.
  assert.deepEqual([slotOf.get("m1"), slotOf.get("m2"), slotOf.get("m3"), slotOf.get("m4")], ["minors", "minors", "bench", "bench"]);
});

test("reserve draft: MiLB first, then TAXI and NA where the player fits, then the bench", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const settings = { game: { rosterSlots: { MiLB: 1, TAXI: 1, NA: 1 } }, rules: { roster: { taxi: { rookiesOnly: false, ageMax: 25 } } } };
  const { league, draft } = await seedParity(d, { teams: 2, rounds: 3, type: "reserve", settings });
  // y*: 22 and on a club; o3: 30 with no club (off an active roster); o*: 30 on a club.
  await client.exec("INSERT INTO players (id, name, team, positions, is_prospect, level, age, birth_date) VALUES "
    + "('y1','Young One','NYY','{OF}',false,NULL,22,NULL), ('y4','Young Four','NYY','{OF}',false,NULL,22,NULL), ('y5','Young Five','NYY','{OF}',false,NULL,22,NULL), "
    + "('o2','Old Two','BOS','{C}',false,NULL,30,NULL), ('o3','Old Three','FA','{C}',false,NULL,30,NULL), ('o6','Old Six','BOS','{C}',false,NULL,30,NULL)");
  await startDraft(d, draft.id, NOW);
  const order = ["y1", "o2", "o3", "y4", "y5", "o6"]; // snake: T1 1,4,5; T2 2,3,6
  for (let pn = 1; pn <= 6; pn++) await applyPick(d, { draftId: draft.id, pickNo: pn, playerId: order[pn - 1], madeBy: "commissioner" }, NOW);
  await populateRostersFromDraft(d, draft.id);
  const rows = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const slotOf = Object.fromEntries(rows.map((x: any) => [x.playerId, x.slot]));
  assert.deepEqual(slotOf, { y1: "minors", y4: "TAXI", y5: "bench", o2: "minors", o3: "NA", o6: "bench" });
});

test("reserveSlotFor and reserveCaps: the order and both roster shapes", () => {
  assert.deepEqual(reserveCaps({ roster: { slots: { MiLB: 2, NA: 1 } } }), { minors: 2, taxi: 0, na: 1 }, "a dynasty league's roster.slots count");
  assert.deepEqual(reserveCaps({ game: { rosterSlots: { TAXI: 3 } } }), { minors: 0, taxi: 3, na: 0 });
  const caps = { minors: 1, taxi: 1, na: 1 };
  const held = { minors: 0, taxi: 0, na: 0 };
  assert.equal(reserveSlotFor(held, caps, { taxiOk: true, notActive: true }), "minors");
  assert.equal(reserveSlotFor(held, caps, { taxiOk: false, notActive: true }), "NA", "not taxi-eligible skips to NA");
  assert.equal(reserveSlotFor(held, caps, { taxiOk: true, notActive: false }), "TAXI");
  assert.equal(reserveSlotFor(held, caps, { taxiOk: true, notActive: true }), "bench", "every reserve spot is full");
  assert.equal(reserveSlotFor({ minors: 1, taxi: 0, na: 0 }, caps, undefined), "bench", "unknown fit never parks");
});

test("PD5: a rookie draft pick who qualifies takes an open minors spot, then TAXI where he fits, then the bench; held players count", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const settings = { game: { rosterSlots: { MiLB: 2, TAXI: 1 } }, rules: { roster: { taxi: { rookiesOnly: false, ageMax: 25 } } } };
  const { league, draft, ids } = await seedParity(d, { teams: 2, rounds: 3, type: "rookie", settings });
  // pr*: prospects who qualify for the minors spot (pr3 and pr4 are 20); vet: a 28-year-old first-year pro from overseas,
  // who does not; young: 22 and on a club, not a prospect.
  await client.exec("INSERT INTO players (id, name, team, positions, is_prospect, level, age, birth_date) VALUES "
    + "('pr1','Prospect One','NYY','{OF}',true,NULL,19,NULL), ('pr2','Prospect Two','NYY','{OF}',true,NULL,19,NULL), ('pr3','Prospect Three','NYY','{OF}',true,NULL,20,NULL), ('pr4','Prospect Four','NYY','{OF}',true,NULL,20,NULL), "
    + "('vet','Overseas Vet','LAD','{SP}',false,NULL,28,NULL), ('young','Young Arm','LAD','{SP}',false,NULL,22,NULL)");
  // Team 1 already holds a player in one of its two minors spots.
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: ids[0], playerId: "held", slot: "minors", acquiredVia: "draft" });
  await startDraft(d, draft.id, NOW);
  const order = ["pr1", "pr2", "vet", "pr3", "pr4", "young"]; // snake: T1 1,4,5; T2 2,3,6
  for (let pn = 1; pn <= 6; pn++) await applyPick(d, { draftId: draft.id, pickNo: pn, playerId: order[pn - 1], madeBy: "commissioner" }, NOW);
  await populateRostersFromDraft(d, draft.id);
  const rows = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const slotOf = Object.fromEntries(rows.filter((x: any) => x.playerId !== "held").map((x: any) => [x.playerId, x.slot]));
  // T1: pr1 takes the one open minors spot, pr3 the taxi spot, pr4 the bench. T2: pr2 a minors spot, vet the bench (no
  // minors spot for a player who does not qualify, too old for the taxi squad), young the taxi spot.
  assert.deepEqual(slotOf, { pr1: "minors", pr3: "TAXI", pr4: "bench", pr2: "minors", vet: "bench", young: "TAXI" });
});

test("PD5: a rookie draft in a league with no minors, taxi or NA spots seats every pick on the bench, as before", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const { league, draft } = await seedParity(d, { teams: 2, rounds: 1, type: "rookie", settings: { game: { rosterSlots: { OF: 3, BN: 2 } } } });
  await client.exec("INSERT INTO players (id, name, team, positions, is_prospect) VALUES ('q1','Q One','NYY','{OF}',true), ('q2','Q Two','NYY','{OF}',true)");
  await startDraft(d, draft.id, NOW);
  for (let pn = 1; pn <= 2; pn++) await applyPick(d, { draftId: draft.id, pickNo: pn, playerId: `q${pn}`, madeBy: "commissioner" }, NOW);
  await populateRostersFromDraft(d, draft.id);
  const rows = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.deepEqual(rows.map((x: any) => x.slot), ["bench", "bench"]);
});
