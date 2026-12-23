/**
 * Scheduling rules createDraftForLeague and rescheduleDraft enforce for a full-season league:
 *  - DRAFT-2: in the offseason a startup, rookie or MLB-only draft waits for the rollover (409, the league stays in the
 *    offseason so Rollover still works); supplemental and MiLB drafts are still allowed.
 *  - DRAFT-5: a startup draft is set, or moved, to a time before the season's first scored day.
 * Runs on the pglite test database; nothing reads the ranked board before these refusals.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { generatePicks, seasonPickRounds, tradedRoundLeftOut } from "./picks";
import { updateDraftSetup } from "./draftOrder";
import { createDraftForLeague, DraftSetupError, settleStartupPoolAtStart } from "./draftSetup";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedDraftsV2 } from "../../shared/models/hostedDraftsV2";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { cancelScheduledDraft, rescheduleDraft } from "./fun/draftSchedule";
import { DraftEngineError } from "./core/errors";
import type { HostedDb } from "./core/db";
import { resetSchemaProbe } from "./schemaProbe";
import { resolveCalendar } from "../../shared/hosted/calendar";
import { shiftIsoDay } from "../../shared/hosted/etTime";
import { clampRoundClocks, draftOptionsOf, offseasonDraftProblem, startupDraftLateProblem, usesPickRows } from "../../shared/hosted/draftMath";
import { runWithClock } from "../lib/clock";
import { leagueStartupRounds } from "../../shared/hosted/setup";

let uniq = 7300;
async function seed(state: string, settings: any = {}) {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Rule League", kind: "dynasty", leagueType: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `ds-${uniq++}`, state, settings }).returning();
  const franchises = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "A", userId: "c", claimToken: `ds-a-${uniq}`, draftPosition: 1 },
    { leagueId: league.id, name: "B", userId: "u2", claimToken: `ds-b-${uniq}`, draftPosition: 2 },
  ]).returning();
  return { d, hdb: db as unknown as HostedDb, league, franchises };
}
const ROLL_FIRST = "Roll the league over to 2028 first (Settings › Offseason › Season Rollover), then schedule the rookie draft.";
const refusal = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof DraftSetupError ? { status: e.status, message: e.message } : e instanceof DraftEngineError ? { status: 0, message: e.message } : { status: -1, message: String(e) }; } };

test("DRAFT-2: an offseason full-season league refuses a startup, rookie or MLB-only draft and stays in the offseason", async () => {
  const { d, hdb, league, franchises } = await seed("offseason");
  const ctx = { league, franchises, actorUserId: "c" };
  for (const body of [{ type: "rookie", rounds: 3, mode: "slow" }, { type: "startup", rounds: 3, mode: "slow" }, { type: "startup", mlbOnly: true, rounds: 3, mode: "slow" }]) {
    assert.deepEqual(await refusal(createDraftForLeague(hdb, ctx, body)), { status: 409, message: ROLL_FIRST }, JSON.stringify(body));
  }
  const [lg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(lg.state, "offseason", "the league is not moved to predraft, so the rollover stays open");
  assert.equal((await d.select().from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id))).length, 0, "no draft row is written");
  // A supplemental draft is still allowed in the offseason, and leaves the state alone.
  const { draft } = await createDraftForLeague(hdb, ctx, { type: "supplemental", rounds: 1, mode: "slow" });
  assert.equal(draft.type, "supplemental");
  const [after] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(after.state, "offseason");
});

test("DRAFT-5: a startup draft is refused on or after the first scored day; the day before is fine", async () => {
  const { hdb, league, franchises } = await seed("predraft");
  const openingDay = resolveCalendar(undefined, 2027).openingDay;
  const ctx = { league, franchises, actorUserId: "c" };
  // Pinned well before the season, so the times below stay in the future whenever this runs (DS1 refuses a past start).
  await runWithClock(Date.parse(`${shiftIsoDay(openingDay, -60)}T12:00:00Z`), async () => {
    const late = await refusal(createDraftForLeague(hdb, ctx, { type: "startup", rounds: 3, mode: "slow", scheduledAt: `${openingDay}T23:00:00Z` }));
    assert.equal(late?.status, 400);
    assert.match(late!.message, /^The draft must start before scoring begins on /);
    const { draft } = await createDraftForLeague(hdb, ctx, { type: "startup", rounds: 3, mode: "slow", scheduledAt: `${shiftIsoDay(openingDay, -1)}T23:00:00Z` });
    assert.equal(draft.type, "startup");
  });
  // A rookie draft (a later season's) is not held to it, and neither is a draft started by hand.
  assert.equal(startupDraftLateProblem(league, "rookie", `${openingDay}T23:00:00Z`), null);
  assert.equal(startupDraftLateProblem(league, "startup", null), null);
  // The league's own calendar wins over the default.
  assert.match(startupDraftLateProblem({ ...league, settings: { calendar: { openingDay: "2027-03-01" } } }, "startup", "2027-03-05T23:00:00Z")!, /before scoring begins/);
});

test("DRAFT-5: Change Time cannot move a startup draft onto or past the first scored day", async () => {
  const { d, league, franchises } = await seed("predraft");
  const openingDay = resolveCalendar(undefined, 2027).openingDay;
  const [draft] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", rounds: 3, mode: "slow", pickClockSeconds: 3600, draftOrder: franchises.map((f: any) => f.id), poolFilter: { kind: "universe" }, scheduledAt: new Date(`${shiftIsoDay(openingDay, -10)}T23:00:00Z`) }).returning();
  const now = Date.parse(`${shiftIsoDay(openingDay, -30)}T12:00:00Z`);
  const moved = await refusal(rescheduleDraft(d, league, "c", { draftId: draft.id, scheduledAt: `${shiftIsoDay(openingDay, 2)}T23:00:00Z` }, now));
  assert.match(moved!.message, /^The draft must start before scoring begins on /);
  const ok = await rescheduleDraft(d, league, "c", { draftId: draft.id, scheduledAt: `${shiftIsoDay(openingDay, -2)}T23:00:00Z` }, now);
  assert.equal(ok.draft.scheduledAt, new Date(`${shiftIsoDay(openingDay, -2)}T23:00:00Z`).toISOString());
});

test("DS1: a draft set for a time that has passed, or less than a minute out, is refused; nothing is written", async () => {
  const { d, hdb, league, franchises } = await seed("predraft");
  const ctx = { league, franchises, actorUserId: "c" };
  const now = Date.parse("2027-01-15T12:00:00Z");
  for (const [at, why] of [["2026-03-20T23:00:00Z", "last year's date"], [new Date(now - 60_000).toISOString(), "a minute ago"], [new Date(now + 30_000).toISOString(), "30 seconds out"]]) {
    const refused = await runWithClock(now, () => refusal(createDraftForLeague(hdb, ctx, { type: "startup", rounds: 3, mode: "slow", scheduledAt: at })));
    assert.deepEqual(refused, { status: 400, message: "Pick a start time in the future" }, why);
  }
  assert.equal((await d.select().from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id))).length, 0, "no draft row");
  assert.equal((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].state, "predraft");
  // Two minutes out, or no start time at all (start by hand), is fine.
  const { draft } = await runWithClock(now, () => createDraftForLeague(hdb, ctx, { type: "startup", rounds: 3, mode: "slow", scheduledAt: new Date(now + 120_000).toISOString() }));
  assert.equal(new Date(draft.scheduledAt).getTime(), now + 120_000);
  const later = await runWithClock(now, () => createDraftForLeague(hdb, ctx, { type: "supplemental", rounds: 1, mode: "slow" }));
  assert.equal(later.draft.scheduledAt, null);
});

test("DS3: a rookie draft, a rookie rounds cut and a new startup draft never leave out a traded pick row of the season", async () => {
  const { d, hdb, league, franchises } = await seed("predraft");
  const ctx = { league, franchises, actorUserId: "c" };
  const [A, B] = franchises.map((f: any) => f.id);
  // Rookie Draft Rounds 7 when the picks were made; Team A's round 6 pick went to Team B.
  await generatePicks(hdb, league.id, [2027], 7, "c");
  await d.update(hostedDraftPicks).set({ currentFranchiseId: B }).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.round, 6), eq(hostedDraftPicks.originalFranchiseId, A)));
  assert.equal(await seasonPickRounds(hdb, league.id, 2027), 7, "the rookie form starts at the season's last pick-row round");
  assert.equal(await tradedRoundLeftOut(hdb, league.id, 2027, 5), 6);
  assert.deepEqual(await refusal(createDraftForLeague(hdb, ctx, { type: "rookie", rounds: 5, mode: "slow", pickClockSeconds: 3600 })),
    { status: 400, message: "A round 6 pick of this season was traded, so the draft needs at least 6 rounds. Add rounds or undo the trade first." });
  const { draft } = await createDraftForLeague(hdb, ctx, { type: "rookie", rounds: 7, mode: "slow", pickClockSeconds: 3600 });
  // Cutting to 6 leaves out only untraded round 7 rows (they stay as they are); cutting to 5 would leave out the traded pick.
  await updateDraftSetup(hdb, draft.id, { rounds: 6 }, "c", Date.parse("2027-01-15T12:00:00Z"));
  const cut = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(cut[0].rounds, 6);
  assert.equal((await d.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.round, 7)))).length, 2, "the untraded round 7 rows stay");
  const refused = await refusal(updateDraftSetup(hdb, draft.id, { rounds: 5 }, "c", Date.parse("2027-01-15T12:00:00Z")));
  assert.equal(refused?.message, "A round 6 pick was traded, so that round cannot be cut. Undo the trade first.");
  // A startup draft made after one was cancelled: the pick rows survived, so a shorter one is refused the same way.
  await d.delete(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal((await refusal(createDraftForLeague(hdb, ctx, { type: "startup", rounds: 4, mode: "slow", pickClockSeconds: 3600 })))?.status, 400);
  const startup = await createDraftForLeague(hdb, ctx, { type: "startup", rounds: 6, mode: "slow", pickClockSeconds: 3600 });
  assert.equal(startup.draft.rounds, 6);
});

test("DS4: every full-season startup draft drafts from the unrostered pool, and one stored on the universe pool switches at the start", async () => {
  const { d, hdb, league, franchises } = await seed("predraft");
  const ctx = { league, franchises, actorUserId: "c" };
  const chatLines = async () => (await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id))).map((c: any) => c.body);
  const offBoard = "Players already on a roster are off the draft board.";
  // Made before anyone is rostered (the wizard's draft): the unrostered pool, marked whole, and no roster line.
  const { draft } = await createDraftForLeague(hdb, ctx, { type: "startup", rounds: 3, mode: "slow", pickClockSeconds: 3600 });
  assert.equal(draft.poolFilter.kind, "unrostered");
  assert.equal(draft.poolFilter.leagueId, league.id);
  assert.equal(draft.poolFilter.wholePool, true);
  assert.ok(!(await chatLines()).includes(offBoard), "nobody is rostered yet");
  // A draft made before the fix stores the universe pool; nothing changes while rosters stay empty.
  const [old] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", rounds: 3, pickClockSeconds: 3600, draftOrder: franchises.map((f: any) => f.id), poolFilter: { kind: "universe", twoWay: "one", options: { order: "linear" } } }).returning();
  assert.equal(await settleStartupPoolAtStart(hdb, old.id), false);
  // A keeper put on Team A by hand before the start: at the start both drafts leave rostered players off the board.
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: franchises[0].id, playerId: "kept-1", slot: "bench", acquiredVia: "import", acquiredAt: new Date("2027-01-10") });
  assert.equal(await settleStartupPoolAtStart(hdb, old.id), true);
  const [oldNow] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, old.id));
  assert.deepEqual(oldNow.poolFilter, { kind: "unrostered", leagueId: league.id, twoWay: "one", options: { order: "linear" } }, "the rest of the frozen filter stays");
  assert.equal(await settleStartupPoolAtStart(hdb, draft.id), true);
  const [madeNow] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(madeNow.poolFilter.kind, "unrostered");
  assert.equal(madeNow.poolFilter.wholePool, undefined, "no longer the whole pool");
  assert.ok((await chatLines()).includes(offBoard), "the chat line follows real rosters");
  assert.equal(await settleStartupPoolAtStart(hdb, draft.id), false, "once");
});

test("DS6: Change Time keeps a season draft's style and runs the scheduling checks on its clock and pause; an auction keeps its clock", async () => {
  const { d, league, franchises } = await seed("predraft");
  const now = Date.parse("2027-01-15T12:00:00Z");
  const order = franchises.map((f: any) => f.id);
  const [slow] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", rounds: 3, mode: "slow", pickClockSeconds: 8 * 3600, pauseStartMinutes: 1380, pauseEndMinutes: 480, draftOrder: order, poolFilter: { kind: "unrostered", leagueId: league.id, options: { pauseDays: [0] } } }).returning();
  // A slow draft with a pause window and Days Off cannot become a 2-minute live draft from the app.
  const live = await refusal(rescheduleDraft(d, league, "c", { draftId: slow.id, pickClockSeconds: 120 }, now));
  assert.equal(live?.message, "Pick Clock must be from 15 minutes to 48 hours in a slow draft");
  const [still] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, slow.id));
  assert.deepEqual([still.mode, still.pickClockSeconds], ["slow", 8 * 3600]);
  // A clock the style allows goes through, and the draft stays slow.
  const ok = await rescheduleDraft(d, league, "c", { draftId: slow.id, pickClockSeconds: 4 * 3600 }, now);
  assert.deepEqual([ok.draft.mode, ok.draft.pickClockSeconds], ["slow", 4 * 3600]);
  // A live season draft cannot take a pause window here, as scheduling refuses one.
  const [liveDraft] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", rounds: 3, mode: "live", pickClockSeconds: 90, draftOrder: order, poolFilter: { kind: "unrostered", leagueId: league.id } }).returning();
  assert.equal((await refusal(rescheduleDraft(d, league, "c", { draftId: liveDraft.id, pauseStartMinutes: 1380, pauseEndMinutes: 480 }, now)))?.message, "live drafts do not support pause windows");
  // An auction's bid clock is its own: Change Time refuses a pick clock for it.
  await d.update(hostedDrafts).set({ status: "complete" }).where(eq(hostedDrafts.id, liveDraft.id));
  const [auction] = await d.insert(hostedDraftsV2).values({ leagueId: league.id, type: "startup", rounds: 3, mode: "slow", pickClockSeconds: 8 * 3600, draftOrder: order, poolFilter: { kind: "unrostered", leagueId: league.id }, format: "auction", auction: { budget: 260, minBid: 1, bidClockSeconds: 8 * 3600, nominationClockSeconds: 8 * 3600 } }).returning();
  assert.equal((await refusal(rescheduleDraft(d, league, "c", { draftId: auction.id, pickClockSeconds: 4 * 3600 }, now)))?.message, "An auction's bid clock is set with the auction, so Change Time cannot change it.");
});

test("DS8: a full-season startup draft sent no rounds fills the league's draftable roster spots, custom spots included", async () => {
  const roster = { slots: { C: 1, OF: 3, SP: 2, BN: 2, IL: 2, MiLB: 3 }, customSlots: [{ key: "X1", label: "Flex", eligible: ["OF", "C"], count: 2 }] };
  const { hdb, league, franchises } = await seed("predraft", { roster });
  const ctx = { league, franchises, actorUserId: "c" };
  assert.equal(leagueStartupRounds(league.settings), 10, "8 draftable spots and 2 custom ones; IL and MiLB spots are not drafted");
  const { draft } = await createDraftForLeague(hdb, ctx, { type: "startup", mode: "slow", pickClockSeconds: 3600 });
  assert.equal(draft.rounds, 10);
  // Rounds sent win, and the other draft types keep their own defaults.
  assert.equal((await createDraftForLeague(hdb, ctx, { type: "supplemental", mode: "slow", pickClockSeconds: 3600 })).draft.rounds, 1);
  assert.equal(leagueStartupRounds({}), 23, "a league with no roster yet");
});

test("DS11: the Draft key date is the draft's own day in its time zone, and a cancel takes that same day off", async () => {
  const { d, hdb, league, franchises } = await seed("predraft");
  const ctx = { league, franchises, actorUserId: "c" };
  const now = Date.parse("2027-01-15T12:00:00Z");
  const keyDate = async () => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].settings?.calendar?.draftDate;
  // 9:30 PM Pacific on Mar 1 is already Mar 2 in the East.
  const { draft } = await runWithClock(now, () => createDraftForLeague(hdb, ctx, { type: "startup", rounds: 3, mode: "slow", pickClockSeconds: 3600, timezone: "America/Los_Angeles", scheduledAt: "2027-03-02T05:30:00Z" }));
  assert.equal(await keyDate(), "2027-03-01");
  await rescheduleDraft(d, league, "c", { draftId: draft.id, scheduledAt: "2027-03-03T05:30:00Z" }, now);
  assert.equal(await keyDate(), "2027-03-02", "moved with the draft, still in its zone");
  await cancelScheduledDraft(d, league, draft.id, "c", now);
  assert.equal(await keyDate(), undefined, "the cancel finds the day the schedule wrote");
});

test("DS11: cutting rounds below Clock by Round brings the early-round clock in instead of refusing the cut", async () => {
  const { d, hdb, league, franchises } = await seed("predraft");
  const order = franchises.map((f: any) => f.id);
  const [draft] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", rounds: 6, mode: "slow", pickClockSeconds: 3600, draftOrder: order, poolFilter: { kind: "unrostered", leagueId: league.id, options: { roundClocks: [{ throughRound: 4, seconds: 8 * 3600 }] } } }).returning();
  const now = Date.parse("2027-01-15T12:00:00Z");
  const out = await updateDraftSetup(hdb, draft.id, { rounds: 4 }, "c", now);
  assert.equal(out.draft.rounds, 4);
  assert.deepEqual(draftOptionsOf(out.draft).roundClocks, [{ throughRound: 3, seconds: 8 * 3600 }], "rounds 1 to 3 keep the early clock");
  const one = await updateDraftSetup(hdb, draft.id, { rounds: 1 }, "c", now);
  assert.equal(draftOptionsOf(one.draft).roundClocks, undefined, "no round left before the last: the early clock goes");
  assert.deepEqual(clampRoundClocks([{ throughRound: 2, seconds: 60 }, { throughRound: 5, seconds: 90 }], 3), [{ throughRound: 2, seconds: 60 }], "two landing on one round keep the first");
  assert.deepEqual(clampRoundClocks([{ throughRound: 2, seconds: 60 }], 10), [{ throughRound: 2, seconds: 60 }]);
});

test("AU4: scheduling a startup auction saves its minimum bid and increment to the league's settings, where the blind Free-Agent Auction reads them", async () => {
  const { d, hdb, league, franchises } = await seed("predraft", { calendar: { openingDay: "2027-03-25" }, draft: { rounds: 23 }, note: "kept" });
  const { draft } = await createDraftForLeague(hdb, { league, franchises, actorUserId: "c" }, { type: "startup", format: "auction", rounds: 3, mode: "live", auction: { budget: 260, minBid: 2, increment: 5 } });
  assert.ok(draft);
  const [lg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual(lg.settings.draft, { rounds: 23, auction: { minBid: 2, increment: 5 } });
  assert.equal(lg.settings.note, "kept", "nothing else in the settings changes");
});

test("DS5: a second draft on the season's pick rows is refused; the paired MiLB, a supplemental or auction draft, a cancelled draft and another season's never block", async () => {
  const { d, hdb, league, franchises } = await seed("predraft");
  const ctx = { league, franchises, actorUserId: "c" };
  const now = Date.parse("2027-01-15T12:00:00Z");
  const body = (type: string, extra: any = {}) => ({ type, rounds: 3, mode: "slow", pickClockSeconds: 3600, ...extra });
  const drafts = async () => (await d.select().from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id))).length;
  const { draft: startup } = await createDraftForLeague(hdb, ctx, body("startup"));
  // A rookie draft, a second startup (an Offseason Draft is one) or an offline one would share the startup's rows.
  assert.deepEqual(await refusal(createDraftForLeague(hdb, ctx, body("rookie"))), { status: 409, message: "The 2027 startup draft already uses this season's draft picks, so a rookie draft cannot run in 2027: both would use the same picks. Cancel the startup draft first, or schedule this draft after the rollover to 2028." });
  assert.deepEqual(await refusal(createDraftForLeague(hdb, ctx, body("startup"))), { status: 409, message: "The 2027 startup draft already uses this season's draft picks, so a second startup draft cannot run in 2027: both would use the same picks. Cancel the startup draft first, or schedule this draft after the rollover to 2028." });
  assert.equal((await refusal(createDraftForLeague(hdb, ctx, body("rookie", { mode: "offline" }))))?.status, 409);
  assert.equal(await drafts(), 1, "nothing written");
  // A supplemental draft has no pick rows of its own; neither has a MiLB draft (the wizard's split pair) or an auction.
  assert.equal((await createDraftForLeague(hdb, ctx, body("supplemental", { rounds: 1 }))).draft.type, "supplemental");
  assert.equal(usesPickRows({ seasonKind: true, type: "reserve", format: "snake" }), false);
  assert.equal(usesPickRows({ seasonKind: true, type: "startup", format: "auction" }), false);
  assert.equal(usesPickRows({ seasonKind: false, type: "startup", format: "snake" }), false, "a fun kind makes no pick rows");
  assert.equal(usesPickRows({ seasonKind: true, type: "rookie", format: "snake" }), true);

  // Cancelled: the startup's pick rows stay behind unspent, and they do not block the rookie draft.
  await cancelScheduledDraft(d, league, startup.id, "c", now);
  assert.ok((await d.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.leagueId, league.id))).length > 0, "the cancelled draft's rows are still there");
  const { draft: rookie } = await createDraftForLeague(hdb, ctx, body("rookie"));
  // Finished, having spent this season's rows: still this season's pick-row draft, with no cancel to offer.
  await d.update(hostedDrafts).set({ status: "complete" }).where(eq(hostedDrafts.id, rookie.id));
  await d.update(hostedDraftPicks).set({ usedByDraftId: rookie.id }).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.season, 2027)));
  assert.deepEqual(await refusal(createDraftForLeague(hdb, ctx, body("startup"))), { status: 409, message: "The 2027 rookie draft already uses this season's draft picks, so a startup draft cannot run in 2027: both would use the same picks. Schedule this draft after the rollover to 2028." });
  // A finished draft whose rows are last season's (rolled over since) is another season's draft.
  await d.update(hostedDraftPicks).set({ season: 2026 }).where(eq(hostedDraftPicks.usedByDraftId, rookie.id));
  assert.equal((await createDraftForLeague(hdb, ctx, body("startup"))).draft.type, "startup");

  // An auction startup reads no pick rows, so a snake rookie draft beside it is fine.
  const other = await seed("predraft");
  const octx = { league: other.league, franchises: other.franchises, actorUserId: "c" };
  await createDraftForLeague(other.hdb, octx, { type: "startup", format: "auction", rounds: 3, mode: "live", auction: { budget: 260, minBid: 1, increment: 1 } });
  assert.equal((await createDraftForLeague(other.hdb, octx, body("rookie"))).draft.type, "rookie");
});

test("LS6: Schedule Draft refuses a startup draft in a format the keeper cost cannot be charged in, whatever format the last draft had", async () => {
  const SCHED_PICK = "This league's keepers cost draft picks, and an auction has no picks to give up. Schedule a snake draft, or change the keeper cost in Settings › Offseason › Keepers first.";
  const SCHED_SALARY = "This league's keepers cost a salary, and a snake draft has no auction budget for it to come off. Schedule an auction, or turn on Team Salary Cap or change the keeper cost in Settings › Offseason › Keepers first.";
  const auction = { type: "startup", format: "auction", rounds: 3, mode: "live", auction: { budget: 260, minBid: 1, increment: 1 } };
  const snake = { type: "startup", rounds: 3, mode: "slow", pickClockSeconds: 3600 };
  const keeperLeague = async (keepers: any, leagueType = "keeper") => {
    const s = await seed("predraft", { keepers });
    await s.d.update(hostedLeagues).set({ leagueType }).where(eq(hostedLeagues.id, s.league.id));
    return { ...s, ctx: { league: { ...s.league, leagueType }, franchises: s.franchises, actorUserId: "c" } };
  };
  // Pick costs: an auction is refused and nothing is written; a snake draft schedules.
  const pick = await keeperLeague({ count: 3, costType: "pick" });
  assert.deepEqual(await refusal(createDraftForLeague(pick.hdb, pick.ctx, auction)), { status: 400, message: SCHED_PICK });
  assert.equal((await pick.d.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.leagueId, pick.league.id))).length, 0);
  assert.equal((await createDraftForLeague(pick.hdb, pick.ctx, snake)).draft.type, "startup");
  // A salary with no team cap: a snake draft is refused, an auction schedules.
  const salary = await keeperLeague({ count: 3, costType: "salary" });
  assert.deepEqual(await refusal(createDraftForLeague(salary.hdb, salary.ctx, snake)), { status: 400, message: SCHED_SALARY });
  assert.ok((await createDraftForLeague(salary.hdb, salary.ctx, auction)).draft);
  // A league whose last startup draft was a finished auction, now with pick costs (saved before the check, or after the
  // auction finished): another auction is refused with both ways out named; a snake draft schedules. (Was the W035
  // same-format exemption; the lead's follow-up on Nov 22 2026 made Schedule Draft the gate.)
  const old = await keeperLeague({ count: 3, costType: "pick" });
  await old.d.insert(hostedDraftsV2).values({ leagueId: old.league.id, type: "startup", mode: "live", status: "complete", rounds: 3, pickClockSeconds: 60, draftOrder: old.franchises.map((f: any) => f.id), poolFilter: { kind: "unrostered", leagueId: old.league.id }, format: "auction", auction: { budget: 260, minBid: 1 } });
  assert.deepEqual(await refusal(createDraftForLeague(old.hdb, old.ctx, auction)), { status: 400, message: SCHED_PICK });
  assert.equal((await createDraftForLeague(old.hdb, old.ctx, snake)).draft.type, "startup");
  // The mirror: a finished snake draft, now salaries with no cap: a snake draft is refused, an auction schedules.
  const mirror = await keeperLeague({ count: 3, costType: "salary" });
  await mirror.d.insert(hostedDraftsV2).values({ leagueId: mirror.league.id, type: "startup", mode: "slow", status: "complete", rounds: 3, pickClockSeconds: 3600, draftOrder: mirror.franchises.map((f: any) => f.id), poolFilter: { kind: "unrostered", leagueId: mirror.league.id }, format: "snake" });
  assert.deepEqual(await refusal(createDraftForLeague(mirror.hdb, mirror.ctx, snake)), { status: 400, message: SCHED_SALARY });
  assert.ok((await createDraftForLeague(mirror.hdb, mirror.ctx, auction)).draft);
  // A redraft league that keeps nobody is not checked.
  const redraft = await keeperLeague({ count: 0, costType: "pick" }, "redraft");
  assert.ok((await createDraftForLeague(redraft.hdb, redraft.ctx, auction)).draft);
});

// DE2, DS3, DR3: a keep-3 league's draft was ranked by the dynasty board with no
// way to choose. The Schedule form sends Rank Players By; with nothing sent the default is unchanged.
test("Rank Players By: a full-season draft freezes the board the commissioner picked; with none sent, the league's default", async () => {
  const { hdb, league, franchises } = await seed("setup");
  // A keeper league keeping 5 or fewer drafts off the season-long board unless he picks Dynasty; one keeping 6 stays on the dynasty board.
  const keep = (count: number) => ({ league: { ...league, leagueType: "keeper", settings: { keepers: { count } } }, franchises, actorUserId: "c" });
  const make = (count: number, body: any) => createDraftForLeague(hdb, keep(count), { type: "startup", rounds: 3, mode: "slow", pickClockSeconds: 3600, ...body });
  const drop = (r: { draft: any }) => hdb.delete(hostedDrafts).where(eq(hostedDrafts.id, r.draft.id));
  const chosen = await make(6, { board: "season_long" });
  assert.equal(chosen.draft.poolFilter.board, "season_long");
  await drop(chosen);
  const deep = await make(6, {});
  assert.equal(deep.draft.poolFilter.board, undefined, "a keeper league keeping 6: the dynasty board");
  await drop(deep);
  const shallow = await make(3, {});
  assert.equal(shallow.draft.poolFilter.board, "season_long", "a keeper league keeping 3: the season-long board");
  await drop(shallow);
  const picked = await make(3, { board: "dynasty" });
  assert.equal(picked.draft.poolFilter.board, undefined, "his Dynasty choice wins over the default");
  await drop(picked);
  const smuggled = await make(6, { poolFilter: { board: "season_long" } });
  assert.equal(smuggled.draft.poolFilter.board, undefined, "only the field of its own, never the pool filter's");
  await drop(smuggled);
  const dynasty = await createDraftForLeague(hdb, { league: { ...league, settings: { keepers: { count: 3 } } }, franchises, actorUserId: "c" }, { type: "startup", rounds: 3, mode: "slow", pickClockSeconds: 3600 });
  assert.equal(dynasty.draft.poolFilter.board, undefined, "a dynasty league stays on the dynasty board");
  await drop(dynasty);
  const redraft = await createDraftForLeague(hdb, { league: { ...league, leagueType: "redraft" }, franchises, actorUserId: "c" }, { type: "startup", rounds: 3, mode: "slow", pickClockSeconds: 3600, board: "dynasty" });
  assert.equal(redraft.draft.poolFilter.board, undefined, "a redraft league may pick Dynasty too");
});

test("a draft's options come only from the checked options, never from the body's poolFilter; pick seasons count once", async () => {
  const { d, hdb, league, franchises } = await seed("predraft");
  const ctx = { league, franchises, actorUserId: "c" };
  const { draft } = await createDraftForLeague(hdb, ctx, { type: "supplemental", rounds: 1, mode: "slow", poolFilter: { kind: "universe", options: { roundClocks: [{ throughRound: 40, seconds: 1e12 }], pauseDays: [1] } } });
  const [row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(row.poolFilter.kind, "universe");
  assert.equal(row.poolFilter.options, undefined, "the body's unchecked options are not stored");
  assert.deepEqual(draftOptionsOf(row), draftOptionsOf({ poolFilter: {} } as any));
  const r = await generatePicks(hdb, league.id, Array.from({ length: 10_000 }, () => 2028), 2, "c");
  assert.equal(r.total, 2 * franchises.length, "a season sent many times is made once");
});
