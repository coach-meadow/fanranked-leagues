/**
 * Weekend waivers with a weekly lineup lock: a league that names its Run Days decides claims on those
 * days while the week is locked, and the players join when the next week opens (shared/hosted/waivers.ts
 * runsInLockedWeek). Through the real move, run and landing on an in-memory Postgres.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedDaySchedule } from "../../shared/models/hostedFun";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { cancelWaiverClaim, capRoomForBid, editWaiverClaim, faabRemaining } from "./transactionEngine";
import { dynastyRosterMove } from "./fun/rosterMove";
import { runDueWaivers } from "./waiverEngine";
import { moveBudget } from "./legality";
import { runWithClock } from "../lib/clock";
import { WON_NOTE, claimKindOf, lockedWeekRunText, resolveWaiverSettings, runsInLockedWeek } from "../../shared/hosted/waivers";

let uniq = 61000;
/** An Eastern clock time in June 2026 (daylight time). Jun 8 and Jun 15 are Mondays; both weeks lock at 1:05 PM. */
const et = (stamp: string) => Date.parse(`${stamp}:00-04:00`);
const at = <T>(ms: number, fn: () => Promise<T>): Promise<T> => runWithClock(ms, fn);
const WED = et("2026-06-10T10:00"), FRI_RUN = et("2026-06-12T03:01"), SAT_RUN = et("2026-06-13T03:01"), MON_OPEN = et("2026-06-15T00:06");

/** Three teams with one player each and room for `bn` more, FAAB, claims decided Friday, Saturday and Sunday. */
async function seed(opts: { bn?: number; rules?: Record<string, unknown>; extra?: Record<string, unknown>; runDays?: number[] } = {}) {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  const n = uniq++;
  const id = (k: string) => `${k}${n}`;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ${["fa1", "fa2", "fa3", "a1", "b1", "c1"].map((k) => `('${id(k)}','Player ${k}','SEA','{OF}')`).join(", ")}`);
  const settings = { scoring: { format: "h2h_points" }, roster: { slots: { OF: 1, BN: opts.bn ?? 3 } }, rules: { lineups: { cadence: "weekly", lock: "first_pitch" }, ...(opts.rules ?? {}) },
    waivers: { mode: "faab", runDays: opts.runDays ?? [5, 6, 0], runTime: "03:00", postDropDays: 0, lastRunAt: new Date(et("2026-06-08T03:00")).toISOString() }, ...(opts.extra ?? {}) };
  const [league] = await d.insert(hostedLeagues).values({ name: `Weekend ${n}`, kind: "dynasty", mode: "season", commissionerUserId: "c", teamCount: 3, seasonYear: 2026, inviteCode: `ww-${n}`, state: "in_season", settings }).returning();
  const [A, B, C] = await d.insert(hostedFranchises).values(["a", "b", "c"].map((k, i) => ({ leagueId: league.id, name: k.toUpperCase(), userId: `u${k}`, claimToken: `ww-${k}-${n}`, draftPosition: i + 1 }))).returning();
  await d.insert(hostedRosters).values([[A, "a1"], [B, "b1"], [C, "c1"]].map(([f, p]: any) => ({ leagueId: league.id, franchiseId: f.id, playerId: id(p), slot: "OF", acquiredVia: "draft" })));
  await d.insert(hostedMatchups).values([
    { leagueId: league.id, week: 11, startsOn: "2026-06-08", endsOn: "2026-06-14", franchiseA: A.id, franchiseB: B.id, status: "scheduled", seasonYear: 2026 },
    { leagueId: league.id, week: 12, startsOn: "2026-06-15", endsOn: "2026-06-21", franchiseA: B.id, franchiseB: C.id, status: "scheduled", seasonYear: 2026 },
  ]);
  await d.insert(hostedDaySchedule).values([
    { gamePk: 862101, gameDate: "2026-06-08", homeTeamId: 111, awayTeamId: 147, startUtc: new Date("2026-06-08T17:05:00Z") },
    { gamePk: 862102, gameDate: "2026-06-15", homeTeamId: 111, awayTeamId: 147, startUtc: new Date("2026-06-15T17:05:00Z") },
  ]).onConflictDoNothing();
  const fresh = async () => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  const move = async (f: any, add: string, o: { bid?: number; drop?: string } = {}) => dynastyRosterMove(d, await fresh(), { id: f.id, name: f.name }, f.userId, { add: id(add), drop: o.drop ? id(o.drop) : null, bid: o.bid ?? 0 }, { byCommissioner: false }) as Promise<any>;
  const claimOf = async (f: any, p: string) => ((await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id))) as any[]).find((c) => c.franchiseId === f.id && c.playerId === id(p));
  const owner = async (p: string) => (await d.select({ f: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, id(p)))))[0]?.f ?? null;
  const run = (ms: number) => at(ms, () => runDueWaivers(d, ms));
  const actor = (f: any, isCommissioner = false) => ({ franchiseIds: f ? [f.id] : [], isCommissioner, userId: f?.userId ?? "c" });
  return { d, client, league, A, B, C, id, fresh, move, claimOf, owner, run, actor };
}

test("a claim made Wednesday is decided and charged Friday, and the player joins Monday", async () => {
  const s = await seed();
  await at(WED, async () => {
    const a = await s.move(s.A, "fa1", { bid: 12, drop: "a1" });
    assert.equal(a.processAt, new Date(et("2026-06-12T03:00")).toISOString(), "Friday's run decides it");
    await s.move(s.B, "fa1", { bid: 5 });
  });
  await s.run(FRI_RUN);
  const won = await s.claimOf(s.A, "fa1");
  assert.deepEqual([won.status, won.note, new Date(won.processAfter).getTime()], ["pending", WON_NOTE, et("2026-06-15T00:05")]);
  assert.equal(claimKindOf(won.note), "queued_add", "the app reads it as a queued add");
  assert.equal((await s.claimOf(s.B, "fa1")).status, "lost");
  assert.equal(await s.owner("fa1"), null, "not on a roster during the locked week");
  assert.equal(await s.owner("a1"), s.A.id, "his drop still plays this week");
  assert.equal(await faabRemaining(s.d, s.league.id, s.A.id), 88);
  const [note] = await s.d.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, s.league.id), eq(hostedNotifications.type, "waiver_won")));
  assert.equal(note.payload.joinsOn, "2026-06-15");
  // Nobody else can claim him between the run and Monday.
  await assert.rejects(at(et("2026-06-12T12:00"), () => s.move(s.C, "fa1", { bid: 50 })), /was won on waivers and joins his new team/);
  await s.run(SAT_RUN);
  assert.equal(await s.owner("fa1"), null);
  await s.run(MON_OPEN);
  assert.equal(await s.owner("fa1"), s.A.id);
  assert.equal(await s.owner("a1"), null, "the drop left with him");
  assert.equal((await s.claimOf(s.A, "fa1")).status, "won");
  assert.equal(await faabRemaining(s.d, s.league.id, s.A.id), 88, "charged once");
  await s.client.close?.();
});

test("wins already waiting take their roster spots, drops and adds before they land", async () => {
  // One open spot. fa1 takes it on Friday, so fa2 needs a drop and fa3 cannot reuse the drop fa2 used.
  const s = await seed({ bn: 1 });
  await at(WED, async () => {
    await s.move(s.A, "fa1", { bid: 9 });
    await s.move(s.A, "fa2", { bid: 8, drop: "a1" });
    await s.move(s.A, "fa3", { bid: 7, drop: "a1" });
  });
  await s.run(FRI_RUN);
  assert.equal((await s.claimOf(s.A, "fa1")).note, WON_NOTE);
  assert.equal((await s.claimOf(s.A, "fa2")).note, WON_NOTE);
  assert.deepEqual([(await s.claimOf(s.A, "fa3")).status, (await s.claimOf(s.A, "fa3")).note], ["invalid", "drop player already leaves in another move"]);
  await at(et("2026-06-12T12:00"), () => s.move(s.A, "fa3", { bid: 1 }));
  await s.run(SAT_RUN);
  assert.equal((await s.claimOf(s.A, "fa1")).note, WON_NOTE, "a later run leaves a settled claim alone");
  await s.run(MON_OPEN);
  assert.deepEqual([await s.owner("fa1"), await s.owner("fa2"), await s.owner("fa3"), await s.owner("a1")], [s.A.id, s.A.id, null, null]);
  assert.equal(await faabRemaining(s.d, s.league.id, s.A.id), 83);
  await s.client.close?.();
});

test("Adds per Season counts a won claim from the run, and Adds per Week counts it in the week he joins", async () => {
  const s = await seed({ rules: { transactions: { seasonLimit: 1, weeklyLimit: 1 } } });
  await at(WED, async () => { await s.move(s.A, "fa1", { bid: 9 }); await s.move(s.A, "fa2", { bid: 8 }); });
  await s.run(FRI_RUN);
  assert.equal((await s.claimOf(s.A, "fa1")).note, WON_NOTE);
  assert.equal((await s.claimOf(s.A, "fa2")).status, "skipped", "the one add is spoken for");
  const now = await moveBudget(s.d, await s.fresh(), s.A.id, FRI_RUN);
  assert.deepEqual([now.weekUsed, now.seasonUsed], [0, 1]);
  await s.run(MON_OPEN);
  const next = await moveBudget(s.d, await s.fresh(), s.A.id, MON_OPEN);
  assert.deepEqual([next.weekUsed, next.seasonUsed], [1, 1], "counted once");
  await s.client.close?.();
});

test("a won claim is settled for its manager; the commissioner can take it back, and the FAAB returns", async () => {
  const s = await seed();
  await at(WED, () => s.move(s.A, "fa1", { bid: 12 }));
  await s.run(FRI_RUN);
  const claimId = (await s.claimOf(s.A, "fa1")).id;
  const base = { leagueId: s.league.id, claimId };
  await assert.rejects(cancelWaiverClaim(s.d, { ...base, actor: s.actor(s.A) }), /already won this claim/);
  await assert.rejects(editWaiverClaim(s.d, { ...base, actor: s.actor(s.A), bid: 1 }), /already won this claim/);
  await cancelWaiverClaim(s.d, { ...base, actor: s.actor(null, true), nowMs: SAT_RUN });
  assert.equal(await faabRemaining(s.d, s.league.id, s.A.id), 100);
  await s.run(MON_OPEN);
  assert.equal(await s.owner("fa1"), null);
  await s.client.close?.();
});

test("a win with no room left when the week opens is refused and refunded; a traded drop with room still joins", async () => {
  const s = await seed({ bn: 0 });
  await at(WED, async () => { await s.move(s.A, "fa1", { bid: 12, drop: "a1" }); await s.move(s.B, "fa2", { bid: 6, drop: "b1" }); });
  await s.run(FRI_RUN);
  // A's drop leaves another way and a different player takes the only spot; B's drop leaves and nobody comes back.
  await s.d.update(hostedRosters).set({ playerId: s.id("fa3") }).where(and(eq(hostedRosters.leagueId, s.league.id), eq(hostedRosters.playerId, s.id("a1"))));
  await s.d.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, s.league.id), eq(hostedRosters.playerId, s.id("b1"))));
  await s.run(MON_OPEN);
  assert.deepEqual([(await s.claimOf(s.A, "fa1")).status, await s.owner("fa1")], ["invalid", null]);
  assert.equal(await faabRemaining(s.d, s.league.id, s.A.id), 100, "refunded");
  assert.equal(await s.owner("fa2"), s.B.id);
  assert.equal(await faabRemaining(s.d, s.league.id, s.B.id), 94);
  await s.client.close?.();
});

test("a contract league's won claims take cap room from the run", async () => {
  const s = await seed({ extra: { cap: { enabled: true, capAmount: 20, capUnit: "$", salarySource: "faab", enforcement: { mode: "hard" }, waiverBidsFrom: "cap_room" } } });
  const before = await capRoomForBid(s.d, await s.fresh(), s.A.id);
  if (before > 0) {
    await at(WED, () => s.move(s.A, "fa1", { bid: 12 }));
    await s.run(FRI_RUN);
    assert.equal((await s.claimOf(s.A, "fa1")).note, WON_NOTE);
    assert.equal(await capRoomForBid(s.d, await s.fresh(), s.A.id), before - 12);
    await s.run(MON_OPEN);
    assert.equal(await s.owner("fa1"), s.A.id);
    assert.equal(await capRoomForBid(s.d, await s.fresh(), s.A.id), before - 12);
  } else assert.fail("the cap config did not take");
  await s.client.close?.();
});

test("only a league that names its Run Days decides claims in a locked week", () => {
  const on = (runDays: number[], mode = "faab") => runsInLockedWeek(resolveWaiverSettings({ waivers: { mode, runDays } }, "dynasty"));
  assert.deepEqual([on([5, 6, 0]), on([1]), on([]), on([0, 1, 2, 3, 4, 5, 6]), on([5], "continual")], [true, true, false, false, false]);
});

test("the rules say what a team gets back when a player it won no longer fits", () => {
  const text = (waivers: object) => lockedWeekRunText(resolveWaiverSettings({ waivers: { runDays: [5, 6, 0], ...waivers } }, "dynasty"));
  assert.match(text({ mode: "faab" }), /; his bid is returned\.$/);
  assert.match(text({ mode: "rolling" }), /; the waiver priority used on him is not returned\.$/);
  assert.match(text({ mode: "faab", freeAgentSystem: "rolling" }), /; a bid is returned, waiver priority is not\.$/);
  assert.match(text({ mode: "reverse_standings" }), /goes back to the pool\.$/);
});
