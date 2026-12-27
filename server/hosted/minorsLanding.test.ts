/**
 * Where a pickup lands: a won claim or an add at once on a player who fits the league's Minors rule
 * takes an open Minors spot first, then the bench. A full active roster with a Minors spot open takes him with no drop;
 * anyone else is still refused. Through the real move and run on an in-memory Postgres; the MLB feed is a stand-in.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { resetAvailabilityCache } from "./availability";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedDaySchedule } from "../../shared/models/hostedFun";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { dynastyRosterMove } from "./fun/rosterMove";
import { addLandingRead, rosterCeiling } from "./fun/dynastyMoves";
import { teamDayAnswer } from "./fun/teamDay";
import { runDueWaivers } from "./waiverEngine";
import { runWithClock } from "../lib/clock";
import { DEFAULT_RESERVE_ROSTER, addLandingSlot } from "../../shared/hosted/rosterSlots";

let uniq = 83000;
const et = (stamp: string) => Date.parse(`${stamp}:00-04:00`);
const NOW = et("2026-06-10T10:00"), RUN = et("2026-06-11T03:01");

/** Team A with `bench` of its 1 OF and 2 bench spots filled and `parked` of its 2 Minors spots; p1 to p3 are in Triple-A, v1 is a veteran. */
async function seed(o: { active?: number; parked?: number; waivers?: Record<string, unknown>; rules?: Record<string, unknown> } = {}) {
  resetSchemaProbe();
  resetAvailabilityCache();
  mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ teams: [], roster: [], dates: [], people: [] }), { status: 200, headers: { "content-type": "application/json" } }));
  const { db, client } = await createTestDb();
  const d: any = db;
  const n = uniq++;
  const id = (k: string) => `${k}-${n}`;
  await client.exec(`INSERT INTO players (id, name, team, positions, level, is_prospect) VALUES ${["p1", "p2", "p3", "m1", "m2"].map((k) => `('${id(k)}','Prospect ${k}','SEA','{OF}','AAA',true)`).join(", ")}, ${["v1", "a1", "a2", "a3", "b1"].map((k) => `('${id(k)}','Veteran ${k}','SEA','{OF}','MLB',false)`).join(", ")}`);
  const settings = { scoring: { format: "h2h_points" }, roster: { slots: { OF: 1, BN: 2, MiLB: 2 } }, rules: o.rules ?? {},
    waivers: { mode: "faab", freeAgents: "claim", runTime: "03:00", lastRunAt: new Date(et("2026-06-10T03:00")).toISOString(), ...(o.waivers ?? {}) } };
  const [league] = await d.insert(hostedLeagues).values({ name: `Minors ${n}`, kind: "dynasty", mode: "season", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `ml-${n}`, state: "in_season", settings }).returning();
  const [A, B] = await d.insert(hostedFranchises).values(["a", "b"].map((k, i) => ({ leagueId: league.id, name: k.toUpperCase(), userId: `u${k}`, claimToken: `ml-${k}-${n}`, draftPosition: i + 1 }))).returning();
  const hold = (f: any, p: string, slot: string) => ({ leagueId: league.id, franchiseId: f.id, playerId: id(p), slot, acquiredVia: "draft" });
  await d.insert(hostedRosters).values([
    ...["a1", "a2", "a3"].slice(0, o.active ?? 3).map((p, i) => hold(A, p, i ? "bench" : "OF")),
    ...["m1", "m2"].slice(0, o.parked ?? 0).map((p) => hold(A, p, "minors")), hold(B, "b1", "OF"),
  ]);
  const move = (add: string, m: { bid?: number; drop?: string } = {}) => dynastyRosterMove(d, league, { id: A.id, name: "A" }, "ua", { add: id(add), drop: m.drop ? id(m.drop) : null, bid: m.bid ?? 0 }, { byCommissioner: false });
  const slotOf = async (p: string) => (await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, id(p)))))[0]?.slot ?? null;
  const claimOf = async (p: string) => (await d.select().from(hostedWaiverClaims).where(and(eq(hostedWaiverClaims.leagueId, league.id), eq(hostedWaiverClaims.playerId, id(p)))))[0];
  return { d, client, league, A, B, id, move, slotOf, claimOf, done: async () => { mock.restoreAll(); resetAvailabilityCache(); await client.close?.(); } };
}

test("the landing rule: an open Minors spot for a player who fits, then the bench, then Reserve", () => {
  const slots = { OF: 1, BN: 2, MiLB: 2, RES: 1 };
  const at = (o: Partial<Parameters<typeof addLandingSlot>[0]>) => addLandingSlot({ slots, rows: [], limitFull: true, activeFits: true, minorsOk: true, ...o });
  assert.equal(at({ limitFull: false }), "minors");
  assert.equal(at({ limitFull: false, minorsOk: false }), "bench");
  assert.equal(at({ limitFull: false, rows: [{ slot: "minors" }, { slot: "minors" }] }), "bench", "Minors full, bench open");
  assert.equal(at({}), "minors");
  assert.equal(at({ limitFull: false, activeFits: false }), "minors");
  assert.equal(at({ minorsOk: false }), "RES");
  assert.equal(at({ rows: [{ slot: "minors" }, { slot: "MiLB" }] }), "RES", "both Minors spots taken");
  assert.equal(at({ reserve: DEFAULT_RESERVE_ROSTER.filter((k) => k !== "MiLB") }), "RES", "Minors that count as active are no way around the limit");
});

test("a waiver run with the active roster full: prospects fill the open Minors spots, then claims are refused", async () => {
  const s = await seed();
  await runWithClock(NOW, async () => { await s.move("p1", { bid: 9 }); await s.move("p2", { bid: 8 }); await s.move("p3", { bid: 7 }); await s.move("v1", { bid: 6 }); });
  await runWithClock(RUN, () => runDueWaivers(s.d, RUN));
  assert.deepEqual([await s.slotOf("p1"), await s.slotOf("p2"), await s.slotOf("p3"), await s.slotOf("v1")], ["minors", "minors", null, null]);
  for (const p of ["p3", "v1"]) { const c = await s.claimOf(p); assert.deepEqual([c.status, c.note], ["invalid", "roster full"]); }
  await s.done();
});

test("with an active spot open a prospect takes the open Minors spot, and the next one goes to the bench", async () => {
  const s = await seed({ active: 2, parked: 1 });
  await runWithClock(NOW, async () => { await s.move("p1", { bid: 9 }); await s.move("p2", { bid: 8 }); });
  await runWithClock(RUN, () => runDueWaivers(s.d, RUN));
  assert.deepEqual([await s.slotOf("p1"), await s.slotOf("p2")], ["minors", "bench"]);
  await s.done();
});

test("a claim that drops an active player still sends the prospect to the Minors, and a league that locks its Minors keeps the bench first", async () => {
  const s = await seed();
  await runWithClock(NOW, () => s.move("p1", { bid: 9, drop: "a3" }));
  await runWithClock(RUN, () => runDueWaivers(s.d, RUN));
  assert.deepEqual([await s.slotOf("p1"), await s.slotOf("a3")], ["minors", null]);
  await s.done();
  const l = await seed({ active: 2, rules: { roster: { minors: { locked: true } } } });
  await runWithClock(NOW, async () => { await l.move("p1", { bid: 9 }); await l.move("p2", { bid: 8 }); });
  await runWithClock(RUN, () => runDueWaivers(l.d, RUN));
  assert.deepEqual([await l.slotOf("p1"), await l.slotOf("p2")], ["bench", "minors"]);
  await l.done();
});

test("a claim that drops a Minors player gives the prospect that spot", async () => {
  const s = await seed({ parked: 2 });
  await runWithClock(NOW, () => s.move("p1", { bid: 9, drop: "m1" }));
  await runWithClock(RUN, () => runDueWaivers(s.d, RUN));
  assert.deepEqual([await s.slotOf("p1"), await s.slotOf("m1")], ["minors", null]);
  await s.done();
});

test("an add at once follows the same rule, and the add screens are told where he goes", async () => {
  const s = await seed({ parked: 1, waivers: { freeAgents: "instant" } });
  await runWithClock(NOW, async () => {
    assert.deepEqual(await addLandingRead(s.d, s.league, s.A.id, s.id("p1")), { slot: "minors" });
    assert.deepEqual(await addLandingRead(s.d, s.league, s.A.id, s.id("v1")), { slot: null });
    assert.deepEqual(await addLandingRead(s.d, s.league, s.B.id, s.id("p1")), { slot: "minors" });
    assert.deepEqual(await addLandingRead(s.d, s.league, s.B.id, s.id("v1")), { slot: "bench" });
    await assert.rejects(s.move("v1"), /full \(3 of 3\)/);
    const out: any = await s.move("p1");
    assert.equal(out.addedSlot, "minors");
    await assert.rejects(s.move("p2"), /full \(3 of 3\)/, "the last Minors spot is taken");
  });
  assert.equal(await s.slotOf("p1"), "minors");
  await s.done();
});

test("a league with no roster shape still refuses an add at its limit", async () => {
  const s = await seed({ waivers: { freeAgents: "instant" } });
  const { roster: _shape, ...rest } = s.league.settings;
  s.league.settings = rest;
  await s.d.update(hostedLeagues).set({ settings: s.league.settings }).where(eq(hostedLeagues.id, s.league.id));
  const max = rosterCeiling(s.league, NOW);
  await s.d.insert(hostedRosters).values(Array.from({ length: max - 3 }, (_, i) => ({ leagueId: s.league.id, franchiseId: s.A.id, playerId: s.id(`x${i}`), slot: "bench", acquiredVia: "draft" })));
  await runWithClock(NOW, async () => {
    assert.deepEqual(await addLandingRead(s.d, s.league, s.A.id, s.id("p1")), { slot: null });
    await assert.rejects(s.move("p1"), /full/);
  });
  await s.done();
});

test("a run in a locked week counts the prospects already won against the Minors spots", async () => {
  const s = await seed({ parked: 1, rules: { lineups: { cadence: "weekly", lock: "first_pitch" } }, waivers: { runDays: [5, 6, 0], lastRunAt: new Date(et("2026-06-08T03:00")).toISOString() } });
  await s.d.insert(hostedMatchups).values([["2026-06-08", "2026-06-14"], ["2026-06-15", "2026-06-21"]].map(([startsOn, endsOn], i) => ({ leagueId: s.league.id, week: 11 + i, startsOn, endsOn, franchiseA: s.A.id, franchiseB: s.B.id, status: "scheduled", seasonYear: 2026 })));
  await s.d.insert(hostedDaySchedule).values([["2026-06-08", 863101], ["2026-06-15", 863102]].map(([gameDate, gamePk]) => ({ gamePk, gameDate, homeTeamId: 111, awayTeamId: 147, startUtc: new Date(`${gameDate}T17:05:00Z`) })) as any).onConflictDoNothing();
  await runWithClock(NOW, async () => { await s.move("p1", { bid: 9 }); await s.move("p2", { bid: 8 }); });
  const FRI = et("2026-06-12T03:01"), MON = et("2026-06-15T00:06");
  await runWithClock(FRI, () => runDueWaivers(s.d, FRI));
  assert.equal((await s.claimOf("p2")).note, "roster full", "one Minors spot, already promised to the first");
  await runWithClock(MON, () => runDueWaivers(s.d, MON));
  assert.deepEqual([await s.slotOf("p1"), await s.slotOf("p2")], ["minors", null]);
  await s.done();
});

/** Team A's day view as its manager reads it: each player's spot and the tag of a move still waiting. */
async function dayRows(s: Awaited<ReturnType<typeof seed>>, date: string): Promise<Record<string, unknown[]>> {
  const m: any = { league: s.league, franchises: [s.A, s.B], owned: [s.A], mine: s.A, isCommissioner: false };
  const day: any = await teamDayAnswer(s.d, m, { date, franchiseId: s.A.id });
  return Object.fromEntries(day.hitters.map((p: any) => [p.playerId, [p.slot, p.pending]]));
}

test("a claim waiting on the run shows in the open Minors spot, on the roster its drop leaves", async () => {
  const s = await seed({ parked: 2 });
  await runWithClock(NOW, async () => {
    await s.move("p1", { bid: 9, drop: "m1" });
    await s.move("p2", { bid: 8, drop: "a3" });
    const next = await dayRows(s, "2026-06-11");
    assert.deepEqual([next[s.id("p1")], next[s.id("p2")]], [["MiLB", "claim"], ["BN", "claim"]]);
  });
  await s.done();
});

test("the next day's roster shows an add still waiting where it will land, and the run puts him there", async () => {
  const s = await seed({ active: 1, parked: 1, waivers: { freeAgents: "instant", addEffective: "next_day" } });
  const seats = (date: string) => dayRows(s, date);
  await runWithClock(NOW, async () => {
    for (const p of ["p1", "p2", "v1"]) { const out: any = await s.move(p); assert.equal(out.queued, true); }
    const today = await seats("2026-06-10"), next = await seats("2026-06-11");
    assert.equal(today[s.id("p1")], undefined, "not on the roster until the move runs");
    assert.deepEqual([next[s.id("p1")], next[s.id("p2")], next[s.id("v1")]], [["MiLB", "queued"], ["BN", "queued"], ["BN", "queued"]], "one open Minors spot, then the bench");
  });
  await runWithClock(RUN, () => runDueWaivers(s.d, RUN));
  assert.deepEqual([await s.slotOf("p1"), await s.slotOf("p2"), await s.slotOf("v1")], ["minors", "bench", "bench"]);
  await s.done();
});
