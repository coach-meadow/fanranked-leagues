/**
 * Free agents on their own system, and open pickups after the run, through the real engines on an
 * in-memory Postgres: the add and claim path the website, Discord and the app share (dynastyRosterMove), the run
 * (runLeagueWaivers, processWaivers) and the reads (waiverInfo, pickupClock, nextLineupLockAfter).
 *
 * The first test is a league that stores none of the new settings: its claim rows and its run are what they were.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { cancelWaiverClaim, editWaiverClaim, faabRemaining, processWaivers, submitWaiverClaim } from "./transactionEngine";
import { dynastyRosterMove } from "./fun/rosterMove";
import { pickupClock, playersOnWaivers, runDueWaivers, runLeagueWaivers, setWaiverOrder, waiverInfo } from "./waiverEngine";
import { waiversRead } from "./waiversRead";
import { patchLeagueSettings } from "./leagueSettings";
import { nextLineupLockAfter } from "./weeklyRoster";
import { resetSchemaProbe } from "./schemaProbe";
import { runWithClock } from "../lib/clock";
import { FREE_AGENT_NOTE, RUN_PENDING_MESSAGE, resolveWaiverSettings } from "../../shared/hosted/waivers";

let uniq = 91000;
/** An Eastern clock time in June 2026 (daylight time). Jun 14 is a Sunday. */
const et = (stamp: string) => Date.parse(`${stamp}:00-04:00`);
const SAT = et("2026-06-13T10:00");
const SUN_RUN = et("2026-06-14T03:00");
const at = <T>(ms: number, fn: () => Promise<T>): Promise<T> => runWithClock(ms, fn);

/**
 * A dynasty league of three teams with room to add. A drafted first, so the rolling list and the FAAB tie-break start
 * C, B, A. Runs are Sundays at 3:00 AM Eastern. `w1` was dropped Thursday noon: with a two-day hold he is on waivers
 * until Saturday noon, so a claim on him is decided at Sunday's run.
 */
async function seed(waivers: Record<string, unknown>, rules: Record<string, unknown> = {}) {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  const n = uniq++;
  const id = (k: string) => `${k}${n}`;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ${["fa1", "fa2", "fa3", "fa4", "w1", "a1", "b1", "c1"].map((k) => `('${id(k)}','Player ${k}','NYY','{OF}')`).join(", ")}`);
  const settings = { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: { "1B": 1, OF: 1, BN: 4 } }, rules, waivers: { runDays: [0], runTime: "03:00", postDropDays: 2, ...waivers } };
  const [league] = await d.insert(hostedLeagues).values({ name: `Systems ${n}`, kind: "dynasty", mode: "season", commissionerUserId: "c", teamCount: 3, seasonYear: 2026, inviteCode: `fs-${n}`, state: "in_season", settings }).returning();
  const [A, B, C] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "A", userId: "ua", claimToken: `fs-a-${n}`, draftPosition: 1 },
    { leagueId: league.id, name: "B", userId: "ub", claimToken: `fs-b-${n}`, draftPosition: 2 },
    { leagueId: league.id, name: "C", userId: "uc", claimToken: `fs-c-${n}`, draftPosition: 3 },
  ]).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: id("a1"), slot: "1B", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: B.id, playerId: id("b1"), slot: "1B", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: C.id, playerId: id("c1"), slot: "1B", acquiredVia: "draft" },
  ]);
  const drop = (playerId: string, whenMs: number) => d.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "ua", action: "roster_drop", payload: { playerId, franchiseId: A.id }, createdAt: new Date(whenMs) });
  await drop(id("w1"), et("2026-06-11T12:00"));
  const fresh = async () => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  /** The move the website's Players list, Discord's /claim and the app's add all make. */
  const move = async (f: any, add: string, bid?: number) => dynastyRosterMove(d, await fresh(), { id: f.id, name: f.name }, f.userId, { add: id(add), drop: null, bid }, { byCommissioner: false }) as Promise<any>;
  const claims = async () => (await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id))) as any[];
  const claimOf = async (f: any, player: string) => (await claims()).find((c) => c.franchiseId === f.id && c.playerId === id(player));
  const owner = async (player: string) => (await d.select({ f: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, id(player)))))[0]?.f ?? null;
  const lost = async (f: any) => (await d.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "waiver_lost"))) as any[])
    .filter((x) => x.userId === f.userId).map((x) => ({ player: x.payload?.playerId, mode: x.payload?.mode })).sort((x, y) => String(x.player).localeCompare(String(y.player)));
  return { d, client, league, A, B, C, id, fresh, move, claims, claimOf, owner, lost, drop };
}

test("one system for both, as before: no marker on the rows, the highest bid wins, a win under rolling moves the team down", async () => {
  // FAAB, free agents wait for the run (the dynasty default): the new keys are not stored.
  const s = await seed({ mode: "faab" });
  await at(SAT, async () => {
    assert.equal((await s.move(s.A, "fa1", 10)).claimed, true);
    assert.equal((await s.move(s.B, "fa1", 30)).claimed, true);
    assert.equal((await s.move(s.C, "w1", 4)).claimed, true);
  });
  for (const c of await s.claims()) assert.equal(c.note, null, "a league on one system writes its claim rows as it always did");
  assert.equal(Number((await s.claimOf(s.C, "w1")).bid), 4, "a claim on a player on waivers is a bid in a FAAB league");
  const run = await at(SUN_RUN + 60_000, async () => runLeagueWaivers(s.d, await s.fresh(), SUN_RUN + 60_000));
  assert.deepEqual(run.awarded, [{ playerId: s.id("fa1"), franchiseId: s.B.id, bid: 30 }, { playerId: s.id("w1"), franchiseId: s.C.id, bid: 4 }], "the run answers as it did: no system on an award");
  assert.equal(await faabRemaining(s.d, s.league.id, s.B.id), 70);
  assert.deepEqual(await s.lost(s.A), [{ player: s.id("fa1"), mode: "faab" }]);
  assert.equal((await s.fresh()).settings.waiverOrder, undefined, "a FAAB league keeps no rolling list");
  await s.client.close?.();

  // Rolling priority for everything: every award rolls the list, as before.
  const r = await seed({ mode: "rolling" });
  await at(SAT, async () => { await r.move(r.C, "fa1"); await r.move(r.B, "fa2"); await r.move(r.A, "fa1", 99); });
  for (const c of await r.claims()) { assert.equal(c.note, null); assert.equal(Number(c.bid), 0, "no bid outside FAAB"); }
  await at(SUN_RUN + 60_000, async () => runLeagueWaivers(r.d, await r.fresh(), SUN_RUN + 60_000));
  assert.equal(await r.owner("fa1"), r.C.id);
  assert.equal(await r.owner("fa2"), r.B.id);
  assert.deepEqual((await r.fresh()).settings.waiverOrder, [r.A.id, r.C.id, r.B.id]);
  await r.client.close?.();
});

test("two systems: free agents by FAAB, players on waivers by the rolling list, in one run", async () => {
  const s = await seed({ mode: "rolling", freeAgents: "claim", freeAgentSystem: "faab" });
  await at(SAT, async () => {
    // w1 is on waivers: the list decides, and a bid sent with the claim is not a bid.
    assert.equal((await s.move(s.A, "w1", 50)).claimed, true);
    assert.equal((await s.move(s.C, "w1")).claimed, true);
    // fa1 and fa2 are free agents: bids.
    await s.move(s.A, "fa1", 10);
    await s.move(s.B, "fa1", 30);
    await s.move(s.C, "fa2", 5);
  });
  assert.deepEqual([(await s.claimOf(s.A, "w1")).note, Number((await s.claimOf(s.A, "w1")).bid)], [null, 0]);
  assert.deepEqual([(await s.claimOf(s.B, "fa1")).note, Number((await s.claimOf(s.B, "fa1")).bid)], [FREE_AGENT_NOTE, 30]);
  // A FAAB minimum bid holds for a free agent claim and not for a waiver claim.
  await patchLeagueSettings(s.d, s.league.id, (x: any) => ({ ...x, waivers: { ...x.waivers, minBid: 2 } }));
  await at(SAT, async () => {
    await assert.rejects(s.move(s.B, "fa3", 1), /Bids start at \$2/);
    assert.equal((await s.move(s.B, "fa3", 2)).claimed, true);
  });

  // The Waivers list tells each claim's system, and counts only the FAAB pool's bids.
  await patchLeagueSettings(s.d, s.league.id, (x: any) => ({ ...x, waivers: { ...x.waivers, showHighBids: true } }));
  const lg = await s.fresh();
  const read = await at(SAT, () => waiversRead(s.d, { league: lg, franchises: [s.A, s.B, s.C], mine: s.A, owned: [s.A], isCommissioner: false } as any));
  assert.deepEqual(Object.keys(read.highBids ?? {}).sort(), [s.id("fa1"), s.id("fa2"), s.id("fa3")].sort(), "no $0 high bid on the player the list decides");
  assert.equal(read.waivers?.systemsLine, "Waivers: Rolling priority · Free agents: FAAB");
  assert.deepEqual(read.waivers?.freeAgents, { how: "claim", system: "faab", runsAt: new Date(SUN_RUN).toISOString(), openUntil: null });
  assert.equal(read.waivers?.freeAgentPriority, null, "FAAB keeps no order to print");
  assert.deepEqual(read.waivers?.priority, [s.C.id, s.B.id, s.A.id]);

  const run = await at(SUN_RUN + 60_000, async () => runLeagueWaivers(s.d, await s.fresh(), SUN_RUN + 60_000));
  // Players on waivers are decided first, by the list (C is first on it); then free agents, by the bids.
  assert.deepEqual(run.awarded.map((a) => [a.playerId, a.franchiseId, a.bid, a.system]), [
    [s.id("w1"), s.C.id, 0, "rolling"], [s.id("fa1"), s.B.id, 30, "faab"], [s.id("fa2"), s.C.id, 5, "faab"], [s.id("fa3"), s.B.id, 2, "faab"],
  ]);
  // FAAB is spent on free agents only; the waiver win cost nothing.
  assert.deepEqual([await faabRemaining(s.d, s.league.id, s.A.id), await faabRemaining(s.d, s.league.id, s.B.id), await faabRemaining(s.d, s.league.id, s.C.id)], [100, 68, 95]);
  // Only the waiver win moved its team down the list: B's two FAAB wins left it where it was.
  assert.deepEqual((await s.fresh()).settings.waiverOrder, [s.B.id, s.A.id, s.C.id]);
  // Each loss is told in its own system's words: outranked for w1, outbid for fa1.
  assert.deepEqual(await s.lost(s.A), [{ player: s.id("fa1"), mode: "faab" }, { player: s.id("w1"), mode: "rolling" }].sort((x, y) => x.player.localeCompare(y.player)));
  for (const c of await s.claims()) assert.notEqual(c.note, FREE_AGENT_NOTE, "the marker is gone once the run writes its result");
  await s.client.close?.();
});

test("two systems the other way: free agents by the rolling list, players on waivers by FAAB", async () => {
  const s = await seed({ mode: "faab", freeAgents: "claim", freeAgentSystem: "rolling" });
  await at(SAT, async () => {
    await s.move(s.A, "fa1", 40); // no bid on a free agent here: the list decides
    await s.move(s.C, "fa1");
    await s.move(s.A, "w1", 20);
    await s.move(s.B, "w1", 5);
  });
  assert.deepEqual([(await s.claimOf(s.A, "fa1")).note, Number((await s.claimOf(s.A, "fa1")).bid)], [FREE_AGENT_NOTE, 0]);
  assert.deepEqual([(await s.claimOf(s.A, "w1")).note, Number((await s.claimOf(s.A, "w1")).bid)], [null, 20]);
  const info = await at(SAT, async () => waiverInfo(s.d, await s.fresh(), SAT));
  assert.deepEqual(info.freeAgentPriority, [s.C.id, s.B.id, s.A.id], "the free agent order prints, since the waiver mode keeps none");
  // The commissioner may set the list in a league whose free agents alone roll it.
  assert.deepEqual(await setWaiverOrder(s.d, await s.fresh(), { preset: "reverse_draft" }, "c", SAT), [s.C.id, s.B.id, s.A.id]);

  const run = await at(SUN_RUN + 60_000, async () => runLeagueWaivers(s.d, await s.fresh(), SUN_RUN + 60_000));
  assert.deepEqual(run.awarded.map((a) => [a.playerId, a.franchiseId, a.bid, a.system]), [[s.id("w1"), s.A.id, 20, "faab"], [s.id("fa1"), s.C.id, 0, "rolling"]]);
  assert.deepEqual([await faabRemaining(s.d, s.league.id, s.A.id), await faabRemaining(s.d, s.league.id, s.C.id)], [80, 100]);
  assert.deepEqual((await s.fresh()).settings.waiverOrder, [s.B.id, s.A.id, s.C.id], "the free agent win rolled the list; the FAAB win did not");
  await s.client.close?.();
});

test("two systems: a claim group and a team's add limit count across both pools", async () => {
  const s = await seed({ mode: "rolling", freeAgents: "claim", freeAgentSystem: "faab" });
  await at(SAT, async () => { await s.move(s.C, "w1"); await s.move(s.C, "fa2", 5); await s.move(s.B, "fa2", 1); });
  const w = await s.claimOf(s.C, "w1");
  const f = await s.claimOf(s.C, "fa2");
  // C wants one of the two: the waiver win fills the group, so its bid on fa2 is passed over and B's lower bid wins him.
  await patchLeagueSettings(s.d, s.league.id, (x: any) => ({ ...x, claimGroups: { [s.C.id]: [{ id: "g1", name: "One of two", claimIds: [w.id, f.id], maxAdds: 1 }] } }));
  await at(SUN_RUN + 60_000, async () => runLeagueWaivers(s.d, await s.fresh(), SUN_RUN + 60_000));
  assert.equal(await s.owner("w1"), s.C.id);
  assert.equal((await s.claimOf(s.C, "fa2")).status, "skipped");
  assert.equal(await s.owner("fa2"), s.B.id);
  assert.equal(await faabRemaining(s.d, s.league.id, s.C.id), 100, "a skipped bid spends nothing");
  await s.client.close?.();

  // Adds per Week at 1: the waiver win uses the one add, so the same team's free agent bid is skipped at the run.
  const t = await seed({ mode: "rolling", freeAgents: "claim", freeAgentSystem: "faab" }, { transactions: { weeklyLimit: 1 } });
  await at(SAT, async () => {
    await submitWaiverClaim(t.d, { leagueId: t.league.id, franchiseId: t.C.id, playerId: t.id("w1"), bid: 0, processAfterMs: SUN_RUN, pool: "waivers" });
    await submitWaiverClaim(t.d, { leagueId: t.league.id, franchiseId: t.C.id, playerId: t.id("fa2"), bid: 5, processAfterMs: SUN_RUN, pool: "free_agents" });
  });
  await at(SUN_RUN + 60_000, async () => runLeagueWaivers(t.d, await t.fresh(), SUN_RUN + 60_000));
  assert.equal(await t.owner("w1"), t.C.id, "the waiver pool is decided first");
  assert.equal((await t.claimOf(t.C, "fa2")).status, "skipped", "one add this week, whichever pool it came from");
  assert.equal(await t.owner("fa2"), null);
  assert.equal(await faabRemaining(t.d, t.league.id, t.C.id), 100);
  await t.client.close?.();
});

test("two systems: editing a claim keeps its pool, a cancelled claim keeps no marker, and processWaivers takes one order or two", async () => {
  const s = await seed({ mode: "rolling", freeAgents: "claim", freeAgentSystem: "faab" });
  await at(SAT, async () => { await s.move(s.A, "fa1", 10); await s.move(s.B, "fa1", 12); await s.move(s.B, "fa4", 3); });
  const a = await s.claimOf(s.A, "fa1");
  const actor = { franchiseIds: [s.A.id], isCommissioner: false, userId: "ua" };
  const edited = await at(SAT, () => editWaiverClaim(s.d, { leagueId: s.league.id, claimId: a.id, actor, bid: 25 }));
  assert.deepEqual([edited.note, Number(edited.bid)], [FREE_AGENT_NOTE, 25], "still a free agent claim, with its new bid");
  const b4 = await s.claimOf(s.B, "fa4");
  const cancelled = await at(SAT, () => cancelWaiverClaim(s.d, { leagueId: s.league.id, claimId: b4.id, actor: { franchiseIds: [s.B.id], isCommissioner: false, userId: "ub" }, nowMs: SAT }));
  assert.deepEqual([cancelled.status, cancelled.note], ["cancelled", null]);
  // The commissioner's hand-made order is one list for both pools.
  const run = await at(SUN_RUN + 60_000, () => processWaivers(s.d, s.league.id, [s.A.id, s.B.id, s.C.id], SUN_RUN + 60_000));
  assert.deepEqual(run.awarded.map((x) => [x.playerId, x.franchiseId, x.bid, x.system]), [[s.id("fa1"), s.A.id, 25, "faab"]]);
  await s.client.close?.();
});

test("open pickups: bids until the run, then first come, first served until the window ends, from the same add path", async () => {
  const s = await seed({ mode: "faab", freeAgents: "claim", openPickups: true, openUntil: "weekday", openUntilDay: 2, openUntilTime: "12:00" });
  // Saturday: a free agent is a bid for Sunday's run.
  assert.equal((await at(SAT, () => s.move(s.A, "fa1", 10))).claimed, true);
  assert.equal((await at(SAT, async () => waiverInfo(s.d, await s.fresh(), SAT))).freeAgents.how, "claim");

  // Thirty seconds past the run's time, before the run has decided A's bid: pickups are not open yet.
  const early = SUN_RUN + 30_000;
  assert.deepEqual(await at(early, async () => pickupClock(s.d, await s.fresh(), early)), { nowMs: early, lockAfterOpenMs: null, runPending: true });
  await assert.rejects(at(early, () => s.move(s.B, "fa2", 1)), (e: any) => { assert.equal(e.message, RUN_PENDING_MESSAGE); assert.equal(e.code, "run_pending"); return true; });
  assert.equal(await s.owner("fa2"), null);
  assert.equal((await s.claims()).length, 1, "the refused add left no claim behind");

  // The run decides the bids.
  assert.deepEqual(await at(SUN_RUN + 60_000, () => runDueWaivers(s.d, SUN_RUN + 60_000)), { leagues: 1, awarded: 1 });
  assert.equal(await s.owner("fa1"), s.A.id);

  // Now anyone left is a plain add: on the roster at once, no bid, no claim row, no FAAB spent.
  const open = SUN_RUN + 2 * 60_000;
  const info = await at(open, async () => waiverInfo(s.d, await s.fresh(), open));
  assert.deepEqual(info.freeAgents, { how: "add", system: "faab", runsAt: null, openUntil: new Date(et("2026-06-16T12:00")).toISOString() });
  assert.equal(info.openPickups?.open, true);
  assert.equal(info.openPickups?.line, "Open pickups: free agents are first come, first served until Tue 12:00 PM ET.");
  const added = await at(open, () => s.move(s.B, "fa2", 7));
  assert.equal(added.added, s.id("fa2"));
  assert.equal(await s.owner("fa2"), s.B.id);
  assert.equal(await faabRemaining(s.d, s.league.id, s.B.id), 100);
  assert.equal((await s.claims()).filter((c) => c.status === "pending").length, 0);

  // A player dropped during the window goes on waivers and is still a claim.
  await s.drop(s.id("fa4"), et("2026-06-14T08:00"));
  const sunday = et("2026-06-14T09:00");
  assert.ok((await playersOnWaivers(s.d, await s.fresh(), sunday)).has(s.id("fa4")));
  const heldClaim = await at(sunday, () => s.move(s.C, "fa4", 3));
  assert.equal(heldClaim.claimed, true);
  assert.equal((await s.claimOf(s.C, "fa4")).note, null);

  // Wednesday: the window closed Tuesday at noon, so a free agent is a bid for next Sunday.
  const wed = et("2026-06-17T09:00");
  const later = await at(wed, () => s.move(s.A, "fa3", 4));
  assert.equal(later.claimed, true);
  assert.equal(later.processAt, new Date(et("2026-06-21T03:00")).toISOString());
  assert.equal(await s.owner("fa3"), null);
  assert.equal((await at(wed, async () => waiverInfo(s.d, await s.fresh(), wed))).openPickups?.line, "Free agents are claims at the run. Open pickups start after the run Sun 3:00 AM ET.");
  await s.client.close?.();
});

test("open pickups: a league without the switch never opens, whatever the clock says", async () => {
  const s = await seed({ mode: "faab", freeAgents: "claim" });
  const open = SUN_RUN + 2 * 60_000;
  assert.deepEqual(await at(open, async () => pickupClock(s.d, await s.fresh(), open)), { nowMs: open }, "nothing is read for a league without open pickups");
  const info = await at(open, async () => waiverInfo(s.d, await s.fresh(), open));
  assert.equal(info.openPickups, null);
  assert.equal(info.freeAgents.how, "claim");
  assert.equal((await at(open, () => s.move(s.B, "fa2", 7))).claimed, true);
  assert.equal(await s.owner("fa2"), null);
  await s.client.close?.();
});

test("the next lineup lock: a daily league's first game day, a fixed lock hour, and a weekly league's next week", async () => {
  const s = await seed({ mode: "faab" });
  const lg = await s.fresh();
  // First pitch each day at 1:05 PM Eastern; no games on Monday the 15th.
  const firstPitch = async (date: string) => (date === "2026-06-15" ? null : et(`${date}T13:05`));
  assert.equal(await nextLineupLockAfter(s.d, lg, SUN_RUN, { firstPitch }), et("2026-06-14T13:05"));
  assert.equal(await nextLineupLockAfter(s.d, lg, et("2026-06-14T13:05"), { firstPitch }), et("2026-06-16T13:05"), "strictly after, and a day with no game locks nothing");
  const fixed = { ...lg, settings: { ...lg.settings, rules: { lineups: { cadence: "daily", lock: "12:00" } } } };
  assert.equal(await nextLineupLockAfter(s.d, fixed, SUN_RUN, { firstPitch }), et("2026-06-14T12:00"));
  assert.equal(await nextLineupLockAfter(s.d, lg, SUN_RUN, { firstPitch: async () => null }), null, "no games on the schedule");

  // A weekly league: this week locked last Monday, so the next lock is next Monday's.
  const weekly = { ...lg, settings: { ...lg.settings, rules: { lineups: { cadence: "weekly", lock: "first_pitch" } } } };
  await s.d.insert(hostedMatchups).values([
    { leagueId: lg.id, week: 11, startsOn: "2026-06-08", endsOn: "2026-06-14", franchiseA: s.A.id, franchiseB: s.B.id, status: "scheduled", seasonYear: 2026 },
    { leagueId: lg.id, week: 12, startsOn: "2026-06-15", endsOn: "2026-06-21", franchiseA: s.B.id, franchiseB: s.C.id, status: "scheduled", seasonYear: 2026 },
  ]);
  const lockAt = async (_rules: unknown, startsOn: string) => et(`${startsOn}T13:05`);
  assert.equal(await nextLineupLockAfter(s.d, weekly, SUN_RUN, { lockAt }), et("2026-06-15T13:05"));
  assert.equal(await nextLineupLockAfter(s.d, weekly, et("2026-06-15T13:05"), { lockAt }), null, "no later week on the schedule");
  assert.equal(resolveWaiverSettings(lg.settings, "dynasty").openPickups, false);
  await s.client.close?.();
});

test("two systems on one list: rolling waivers and FAAB free agents whose ties go by priority roll the same list, and both pools' wins are saved", async () => {
  const s = await seed({ mode: "rolling", freeAgents: "claim", freeAgentSystem: "faab", bidTieBreak: "priority" });
  // The list starts C, B, A. C wins w1 on waivers and drops to the bottom: B, A, C. Then A and C tie at $5 on fa1:
  // A is ahead of C on the list as the waiver pool left it, wins him, and drops to the bottom: B, C, A.
  await at(SAT, async () => {
    await s.move(s.C, "w1");
    await s.move(s.A, "fa1", 5);
    await s.move(s.C, "fa1", 5);
  });
  const run = await at(SUN_RUN + 60_000, async () => runLeagueWaivers(s.d, await s.fresh(), SUN_RUN + 60_000));
  assert.deepEqual(run.awarded.map((a) => [a.playerId, a.franchiseId]), [[s.id("w1"), s.C.id], [s.id("fa1"), s.A.id]]);
  assert.deepEqual((await s.fresh()).settings.waiverOrder, [s.B.id, s.C.id, s.A.id], "the free agent win rolled the list too");
  await s.client.close?.();
});
