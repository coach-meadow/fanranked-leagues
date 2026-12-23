/**
 * Public rooms (Best Ball 40 plan D3, Oct 15 2026): an admin creates a room from its template and every setting comes
 * from the template; the seat write that fills it marks it full, draws one draft order and schedules the draft for
 * 1 PM Eastern the next day, once, even when the last seats are taken at the same moment. A fill that fails gives the
 * seat back; a full room refuses leaves under its locks; a copy of a room is never a room. An Express room (D5) drafts
 * live at a minute a pick from 8 PM Eastern the next day, with no overnight pause. The admin lists rooms and closes one
 * before its draft (E2). The seat that fills a room opens the next one once it is saved, and a spawner that fails
 * never fails that join (E3).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, isNull } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedDrafts, hostedDraftEvents, hostedFranchises, hostedLeagues } from "../../shared/models/hostedLeagues";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { createHostedLeague } from "./leagueCreate";
import { afterSeatChange, afterSeatTaken, afterSeatSaved, leaveSeat, listRooms, closeRoom } from "./publicRooms";
import { cloneLeague } from "./renewClone";
import { listableLeagues } from "./openLeagues";
import { DraftEngineError } from "./core/errors";
import { takeSeat, setSeatTaken, setSeatSaved } from "./openSeats";
import { AppError } from "../middleware/asyncRoute";
import { runWithClock } from "../lib/clock";
import { resetSchemaProbe } from "./schemaProbe";
import { runByFanRanked } from "../../shared/hosted/siteHosted";
import { draftOptionsOf, autopilotThresholdOf } from "../../shared/hosted/draftMath";

process.env.ADMIN_EMAILS = "admin@example.com";
const ADMIN = { id: "admin", email: "admin@example.com" };
// Thu Dec 3 2026, 10 AM Eastern.
const NOW = Date.parse("2026-12-03T15:00:00Z");
const at = <T>(ms: number, fn: () => Promise<T>) => runWithClock(ms, fn);

async function room(db: any, body: any = {}) {
  return at(NOW, () => createHostedLeague(db, ADMIN, { room: { template: "best_ball_40" }, seasonYear: 2027, ...body }));
}
const draftOf = async (d: any, leagueId: string) => (await d.select().from(hostedDrafts).where(eq(hostedDrafts.leagueId, leagueId)))[0];
const openSeats = async (d: any, leagueId: string) => d.select().from(hostedFranchises).where(and(eq(hostedFranchises.leagueId, leagueId), isNull(hostedFranchises.userId)));

test("an admin's room is built from its template, whatever else the body sends", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises } = await room(db, { setup: { scoring: { format: "roto_5x5" } }, teamCount: 4, siteHosted: false, draft: { rounds: 3 } });
  const s: any = league.settings;
  assert.deepEqual([league.name, league.kind, league.leagueType, league.visibility, league.seasonYear, league.state, league.teamCount], ["Best Ball 40", "dynasty", "redraft", "public", 2027, "predraft", 12]);
  assert.equal(runByFanRanked(s), true);
  assert.deepEqual(s.room, { template: "best_ball_40" });
  assert.deepEqual([s.bestBallLeague.enabled, s.bestBallLeague.period, s.bestBallLeague.draftCaps.OF, s.rules.bestBall], [true, "week", 13, true]);
  assert.deepEqual([s.scoring.format, s.scoring.weights.SV, s.roster.slots.BN, s.rules.roster.twoWay, s.rules.eligibility.primaryOnly], ["points", 6, 16, "two", true]);
  assert.equal(franchises.length, 12);
  assert.equal(franchises.every((f: any) => f.userId === null), true, "Fantasy Baseball Leagues holds no team");
  const draft = await draftOf(d, league.id);
  assert.deepEqual([draft.type, draft.mode, draft.rounds, draft.pickClockSeconds, draft.pauseStartMinutes, draft.pauseEndMinutes, draft.timezone, draft.scheduledAt], ["startup", "slow", 40, 3600, 0, 540, "America/New_York", null]);
  assert.deepEqual(draftOptionsOf(draft), { roundClocks: [{ throughRound: 20, seconds: 7200 }], autopilotAfterMisses: 2, autodraftOpenTeams: true });
  assert.deepEqual([draft.poolFilter.board, draft.poolFilter.twoWay], ["season_long", "two"]);
});

test("only an admin opens a room, and only from a template Fantasy Baseball Leagues defines", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const refusal = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof AppError ? [e.status, e.message] : String(e); } };
  assert.deepEqual(await refusal(at(NOW, () => createHostedLeague(db, { id: "bob", email: "bob@example.com" }, { room: { template: "best_ball_40" }, name: "Mine" }))), [403, "Only an admin can open a room"]);
  assert.deepEqual(await refusal(at(NOW, () => createHostedLeague(db, ADMIN, { room: { template: "hasOwnProperty" } }))), [400, "That room template does not exist"]);
});

test("the last seat fills the room: one order draw, one chat line, the draft at 1 PM Eastern the next day", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  setSeatTaken(afterSeatTaken);
  try {
    const { league, franchises } = await room(db);
    for (const [i, f] of franchises.slice(0, 10).entries()) assert.equal(await at(NOW, () => takeSeat(d, { franchiseId: f.id, userId: `u${i}` })), true);
    assert.equal(await at(NOW, () => afterSeatChange(d, league.id)), "open");
    // The last two seats at the same moment, and two people racing for the very last one.
    const [a, b] = franchises.slice(10);
    const won = await at(NOW, () => Promise.all([takeSeat(d, { franchiseId: a.id, userId: "u10" }), takeSeat(d, { franchiseId: b.id, userId: "u11" }), takeSeat(d, { franchiseId: b.id, userId: "late" })]));
    assert.equal(won.filter(Boolean).length, 2);
    assert.equal((await openSeats(d, league.id)).length, 0);

    const [row] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
    assert.equal(row.settings.room.filledAt, new Date(NOW).toISOString());
    const draft = await draftOf(d, league.id);
    assert.equal(new Date(draft.scheduledAt).toISOString(), "2026-12-04T18:00:00.000Z");
    assert.equal(row.settings.calendar.draftDate, "2026-12-04", "the league's Draft key date moves with it");
    const draws = await d.select().from(hostedDraftEvents).where(and(eq(hostedDraftEvents.draftId, draft.id), eq(hostedDraftEvents.type, "order_set")));
    assert.equal(draws.length, 1);
    assert.equal(draws[0].payload.method, "random");
    assert.deepEqual([...draft.draftOrder].sort(), franchises.map((f: any) => f.id).sort());
    const chat = (await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id))).map((c: any) => c.body);
    assert.deepEqual(chat.filter((b: string) => b.startsWith("All 12 teams are in")), ["All 12 teams are in. The draft order is drawn, and the draft starts Fri, Dec 4, 2026, 1:00 PM ET: 2 hours a pick through round 20, then 1 hour."]);
    assert.equal(chat.some((b: string) => b.startsWith("The commissioner moved the draft")), false);

    // Any later call leaves a scheduled room alone.
    assert.equal(await at(NOW + 60_000, () => afterSeatChange(d, league.id)), "scheduled");
    assert.equal((await d.select().from(hostedDraftEvents).where(and(eq(hostedDraftEvents.draftId, draft.id), eq(hostedDraftEvents.type, "order_set")))).length, 1);
  } finally {
    setSeatTaken(null);
  }
});

test("a room that fills in March drafts on the faster clock; a league that is not a room is left alone", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises } = await room(db);
  for (const [i, f] of franchises.entries()) await takeSeat(d, { franchiseId: f.id, userId: `m${i}` });
  // Mon Mar 1 2027, 8 PM Eastern: the draft starts Tue Mar 2 at 1 PM.
  const march = Date.parse("2027-03-02T01:00:00Z");
  assert.equal(await at(march, () => afterSeatChange(d, league.id)), "filled");
  const draft = await draftOf(d, league.id);
  assert.equal(new Date(draft.scheduledAt).toISOString(), "2027-03-02T18:00:00.000Z");
  assert.equal(draft.pickClockSeconds, 1800);
  assert.deepEqual(draftOptionsOf(draft).roundClocks, [{ throughRound: 20, seconds: 3600 }]);

  const own = await at(NOW, () => createHostedLeague(db, ADMIN, { kind: "dynasty", name: "Own League", teamCount: 4, seasonYear: 2027 }));
  assert.equal(await afterSeatChange(d, own.league.id), "not_room");
});

test("a fill that fails gives the seat back, so the joiner's retry fills the room", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises } = await room(db);
  for (const [i, f] of franchises.slice(0, 11).entries()) await takeSeat(d, { franchiseId: f.id, userId: `m${i}` });
  const last = franchises[11];
  setSeatTaken(async () => { throw new Error("the fill failed"); });
  try {
    await assert.rejects(at(NOW, () => takeSeat(d, { franchiseId: last.id, userId: "late" })), /the fill failed/);
    assert.equal((await openSeats(d, league.id)).length, 1, "the seat is open again");
    setSeatTaken(afterSeatTaken);
    assert.equal(await at(NOW, () => takeSeat(d, { franchiseId: last.id, userId: "late" })), true);
    assert.ok((await draftOf(d, league.id)).scheduledAt, "the retry fills and schedules the room");
  } finally {
    setSeatTaken(null);
  }
});

test("a full room refuses a leave under its locks, even when a stale settings write dropped filledAt", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises } = await room(db);
  for (const [i, f] of franchises.slice(0, 11).entries()) await takeSeat(d, { franchiseId: f.id, userId: `m${i}` });
  // While it fills, a member may leave.
  assert.equal(await leaveSeat(d, league, franchises[0].id), null);
  assert.equal((await openSeats(d, league.id)).length, 2);
  for (const f of [franchises[0], franchises[11]]) await takeSeat(d, { franchiseId: f.id, userId: `n${f.id}` });
  assert.equal(await at(NOW, () => afterSeatChange(d, league.id)), "filled");
  // A logo upload from a read taken before the fill writes the old settings back: filledAt is gone, the draft's start is not.
  await d.update(hostedLeagues).set({ settings: league.settings }).where(eq(hostedLeagues.id, league.id));
  assert.equal(await leaveSeat(d, league, franchises[3].id), "This room is full and its draft is set, so its teams can't change.");
  assert.equal((await openSeats(d, league.id)).length, 0);
  assert.equal(await at(NOW + 60_000, () => afterSeatChange(d, league.id)), "scheduled", "no second order draw");
  // A league that is not a room just opens the seat.
  const own = await at(NOW, () => createHostedLeague(db, ADMIN, { kind: "dynasty", name: "Own League", teamCount: 4, seasonYear: 2027 }));
  const [mine] = await d.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, own.league.id));
  await d.update(hostedFranchises).set({ userId: "x" }).where(eq(hostedFranchises.id, mine.id));
  assert.equal(await leaveSeat(d, own.league, mine.id), null);
  assert.equal((await openSeats(d, own.league.id)).some((f: any) => f.id === mine.id), true);
});

test("a full room with no draft to start is not marked full; a copy of a room is never a room", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises } = await room(db);
  for (const [i, f] of franchises.entries()) await takeSeat(d, { franchiseId: f.id, userId: `m${i}` });
  const draft = await draftOf(d, league.id);
  // A room whose draft is under way (E2: drafting) is left alone; one with no draft at all is not marked full.
  await d.update(hostedDrafts).set({ status: "active" }).where(eq(hostedDrafts.id, draft.id));
  assert.equal(await at(NOW, () => afterSeatChange(d, league.id)), "scheduled");
  await d.delete(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(await at(NOW, () => afterSeatChange(d, league.id)), "no_draft");
  const [row] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(row.settings.room.filledAt, undefined, "not marked full");
  const copy = await at(NOW, () => cloneLeague(d, { ...row, settings: { ...row.settings, room: { template: "best_ball_40", filledAt: "2026-12-03T15:00:00.000Z" } } }, "admin", { name: "Room Copy" }));
  const [copied] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, copy.id));
  assert.equal(copied.settings.room, undefined);
});

test("an Express room drafts live, a minute a pick with no pause, from 8 PM Eastern the day after it fills", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises } = await at(NOW, () => createHostedLeague(db, ADMIN, { room: { template: "best_ball_40_express" }, seasonYear: 2027 }));
  assert.deepEqual([league.name, (league.settings as any).room.template, (league.settings as any).bestBallLeague.period], ["Best Ball 40 Express", "best_ball_40_express", "week"]);
  const made = await draftOf(d, league.id);
  assert.deepEqual([made.mode, made.rounds, made.pickClockSeconds, made.pauseStartMinutes, made.pauseEndMinutes], ["live", 40, 60, null, null]);
  assert.deepEqual(draftOptionsOf(made), { autopilotAfterMisses: 2, autodraftOpenTeams: true });
  assert.equal(autopilotThresholdOf(made), 2, "two missed picks in a row, not a live draft's first");
  for (const [i, f] of franchises.entries()) await takeSeat(d, { franchiseId: f.id, userId: `x${i}` });
  assert.equal(await at(NOW, () => afterSeatChange(d, league.id)), "filled");
  const draft = await draftOf(d, league.id);
  assert.equal(new Date(draft.scheduledAt).toISOString(), "2026-12-05T01:00:00.000Z", "Fri Dec 4 at 8 PM EST");
  assert.deepEqual([draft.mode, draft.pickClockSeconds, draft.pauseStartMinutes, draftOptionsOf(draft).roundClocks], ["live", 60, null, undefined]);
});

test("the admin lists rooms and closes one before its draft: off every listing, draft cancelled, joins refused", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const filling = await room(db, { name: "Filling Room" });
  const full = await room(db, { name: "Full Room" });
  await at(NOW, () => createHostedLeague(db, ADMIN, { kind: "dynasty", name: "Not a Room", teamCount: 4, seasonYear: 2027 }));
  await takeSeat(d, { franchiseId: filling.franchises[0].id, userId: "a1" });
  for (const [i, f] of full.franchises.entries()) await takeSeat(d, { franchiseId: f.id, userId: `b${i}` });
  await at(NOW, () => afterSeatChange(d, full.league.id));

  const rows = await listRooms(d);
  assert.deepEqual(rows.map((r) => [r.name, r.template, r.state, r.claimed, r.seats]), [["Full Room", "best_ball_40", "scheduled", 12, 12], ["Filling Room", "best_ball_40", "open", 1, 12]]);
  assert.equal(rows[0].draftAt, "2026-12-04T18:00:00.000Z");
  assert.equal(rows[1].draftAt, null);

  // Closing the full room cancels its scheduled draft and posts one line; closing again is a no-op.
  assert.deepEqual(await at(NOW, () => closeRoom(d, full.league.id, "admin")), { closed: true });
  assert.deepEqual(await at(NOW, () => closeRoom(d, full.league.id, "admin")), { closed: true, already: true });
  const [closed] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, full.league.id));
  assert.equal(closed.settings.room.closedAt, new Date(NOW).toISOString());
  assert.equal(await draftOf(d, full.league.id), undefined, "the scheduled draft is gone");
  assert.equal(closed.state, "setup");
  const chat = (await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, full.league.id))).map((c: any) => c.body);
  assert.equal(chat.filter((b: string) => b.startsWith("Fantasy Baseball Leagues closed this room")).length, 1);
  assert.equal(chat.some((b: string) => b.startsWith("The commissioner cancelled")), false);
  assert.equal(listableLeagues([closed]).length, 0, "a closed room leaves every public listing");
  assert.equal((await listRooms(d)).find((r) => r.id === full.league.id)?.state, "closed");
  assert.equal(await afterSeatChange(d, full.league.id), "closed", "a closed room never schedules again");

  // A room whose draft has started can't be closed.
  await d.update(hostedDrafts).set({ status: "active" }).where(eq(hostedDrafts.leagueId, filling.league.id));
  await assert.rejects(closeRoom(d, filling.league.id, "admin"), (e: any) => e instanceof DraftEngineError && e.message === "This room's draft has started, so it can't be closed.");
  await assert.rejects(closeRoom(d, filling.league.id.replace(/.$/, "0"), "admin"), (e: any) => e instanceof DraftEngineError);
});

test("the seat that fills a room opens the next one once it is saved; a spawner that fails never fails the join (E3)", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  await client.exec(`CREATE TABLE IF NOT EXISTS users (id VARCHAR PRIMARY KEY, email VARCHAR)`);
  await client.exec(`INSERT INTO users (id, email) VALUES ('admin', 'admin@example.com')`);
  const d: any = db;
  setSeatTaken(afterSeatTaken);
  setSeatSaved(afterSeatSaved);
  try {
    const first = await room(db, { name: "Best Ball 40 #1" });
    for (const [i, f] of first.franchises.slice(0, 11).entries()) assert.equal(await at(NOW, () => takeSeat(d, { franchiseId: f.id, userId: `p${i}` })), true);
    assert.equal((await listRooms(d)).length, 1, "a seat that does not fill the room opens nothing");
    assert.equal(await at(NOW, () => takeSeat(d, { franchiseId: first.franchises[11].id, userId: "p11" })), true);
    assert.deepEqual((await listRooms(d)).map((r) => `${r.name} ${r.state}`).sort(), ["Best Ball 40 #1 scheduled", "Best Ball 40 #2 open", "Best Ball 40 #3 open"]);

    // The spawner down: the last join still lands and the room still schedules; the job opens the next room later.
    setSeatSaved(async () => { throw new Error("the spawner is down"); });
    const second = (await listRooms(d)).find((r) => r.name === "Best Ball 40 #2")!;
    const seats = await openSeats(d, second.id);
    for (const [i, f] of seats.entries()) assert.equal(await at(NOW, () => takeSeat(d, { franchiseId: f.id, userId: `q${i}` })), true);
    assert.equal((await listRooms(d)).find((r) => r.id === second.id)?.state, "scheduled");
    assert.equal((await listRooms(d)).length, 3);
  } finally {
    setSeatTaken(null);
    setSeatSaved(null);
  }
});
