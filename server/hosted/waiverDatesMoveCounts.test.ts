/**
 * Waiver Dates and Move Counts, through the real engines on an in-memory Postgres: the add and claim
 * path the website, Discord's /claim and the app share (dynastyRosterMove), the waiver run (runLeagueWaivers), the reads
 * (playersOnWaivers, waiverHolds, moveBudget) and the commissioner's save and undo, with the activity log and chat.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { dynastyRosterMove } from "./fun/rosterMove";
import { playersOnWaivers, runLeagueWaivers, waiverHolds } from "./waiverEngine";
import { addKindProblem, assertMoveAllowed, moveBudget } from "./legality";
import { addMoveCountAdjustment, clearWaiverOverride, overridesView, setWaiverOverride, teamMoveCounts, undoMoveCountAdjustment, waiverDateStatus } from "./commishOverrides";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";
import { runWithClock } from "../lib/clock";
import { claimRunsAt, resolveWaiverSettings } from "../../shared/hosted/waivers";

let uniq = 93000;
/** An Eastern clock time in June 2026. Jun 13 is a Saturday; runs are every day at 3:00 AM Eastern. */
const et = (stamp: string) => Date.parse(`${stamp}:00-04:00`);
const SAT = et("2026-06-13T10:00");
const at = <T>(ms: number, fn: () => Promise<T>): Promise<T> => runWithClock(ms, fn);
const code = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

/**
 * A dynasty league of three teams. `w1` was dropped Friday noon: with a two-day hold he is on waivers until Sunday
 * noon, so a claim on him is decided at Monday's 3:00 AM run.
 */
async function seed(waivers: Record<string, unknown>, rules: Record<string, unknown> = {}) {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  const n = uniq++;
  const id = (k: string) => `${k}${n}`;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ${["fa1", "fa2", "fa3", "w1", "a1", "b1", "c1"].map((k) => `('${id(k)}','Player ${k}','NYY','{OF}')`).join(", ")}`);
  const settings = { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: { "1B": 1, OF: 1, BN: 4 } }, rules, waivers: { runDays: [], runTime: "03:00", postDropDays: 2, ...waivers } };
  const [league] = await d.insert(hostedLeagues).values({ name: `Dates ${n}`, kind: "dynasty", mode: "season", commissionerUserId: "c", teamCount: 3, seasonYear: 2026, inviteCode: `wd-${n}`, state: "in_season", settings }).returning();
  const [A, B, C] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "A", userId: "ua", claimToken: `wd-a-${n}`, draftPosition: 1 },
    { leagueId: league.id, name: "B", userId: "ub", claimToken: `wd-b-${n}`, draftPosition: 2 },
    { leagueId: league.id, name: "C", userId: "uc", claimToken: `wd-c-${n}`, draftPosition: 3 },
  ]).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: id("a1"), slot: "1B", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: B.id, playerId: id("b1"), slot: "1B", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: C.id, playerId: id("c1"), slot: "1B", acquiredVia: "draft" },
  ]);
  const drop = (playerId: string, whenMs: number) => d.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "ua", action: "roster_drop", payload: { playerId, franchiseId: A.id }, createdAt: new Date(whenMs) });
  await drop(id("w1"), et("2026-06-12T12:00"));
  const fresh = async () => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  /** The move the website's Players list, Discord's /claim and the app's add all make. */
  const move = async (f: any, add: string, bid?: number) => dynastyRosterMove(d, await fresh(), { id: f.id, name: f.name }, f.userId, { add: id(add), drop: null, bid }, { byCommissioner: false }) as Promise<any>;
  const claimsOn = async (player: string) => (await d.select().from(hostedWaiverClaims).where(and(eq(hostedWaiverClaims.leagueId, league.id), eq(hostedWaiverClaims.playerId, id(player)), eq(hostedWaiverClaims.status, "pending")))) as any[];
  const owner = async (player: string) => (await d.select({ f: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, id(player)))))[0]?.f ?? null;
  const held = async (ms: number) => playersOnWaivers(d, await fresh(), ms);
  const audits = async (action: string) => (await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, action)))) as any[];
  const chat = async () => ((await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id))) as any[]).map((r) => String(r.body));
  return { d, client, league, A, B, C, id, fresh, move, claimsOn, owner, held, drop, audits, chat };
}

const MODES = ["rolling", "faab", "reverse_standings", "continual"] as const;

for (const mode of MODES) {
  test(`${mode}: a waiver date clears a player, holds a free agent until a time, and undo puts both back`, async () => {
    // Free agents add at once, so a player off waivers is an add and one on them is a claim, in every mode.
    const s = await seed({ mode, freeAgents: "instant" });
    const ws = resolveWaiverSettings((await s.fresh()).settings, "dynasty");
    const hold = et("2026-06-14T12:00");
    assert.equal((await s.held(SAT)).get(s.id("w1")), hold, "on waivers by the league's own hold");

    // Clear w1 to a free agent now: every read says so, and the next team to add him gets him at once.
    await at(SAT, () => setWaiverOverride(s.d, s.league.id, "c", { playerId: s.id("w1"), clear: true, reason: "Released in error" }));
    assert.equal((await s.held(SAT)).has(s.id("w1")), false);
    const holds = await waiverHolds(s.d, await s.fresh(), SAT);
    assert.ok(holds.waiversSet.includes(s.id("w1")), "marked as the commissioner's");
    assert.equal((await at(SAT, async () => waiverDateStatus(s.d, await s.fresh(), s.id("w1")))).status, "A free agent");
    const added = await at(SAT, () => s.move(s.B, "w1"));
    assert.equal(added.added, s.id("w1"), `${mode}: the add is instant`);
    assert.equal(await s.owner("w1"), s.B.id);

    // Put free agent fa1 on waivers until Tuesday noon: an add is a claim, decided by the first run after that time.
    const until = et("2026-06-16T12:00");
    await at(SAT, () => setWaiverOverride(s.d, s.league.id, "c", { playerId: s.id("fa1"), until: new Date(until).toISOString(), reason: "Cut in error" }));
    assert.equal((await s.held(SAT)).get(s.id("fa1")), until);
    const claim = await at(SAT, () => s.move(s.C, "fa1", 1));
    assert.equal(claim.claimed, true, `${mode}: a claim, not an add`);
    const [row] = await s.claimsOn("fa1");
    assert.equal(new Date(row.processAfter).getTime(), claimRunsAt(ws, SAT, until));

    // Undo: he is a free agent again, and the claim already in on him moves to the first run from now.
    await at(SAT + 60_000, () => clearWaiverOverride(s.d, s.league.id, "c", s.id("fa1")));
    assert.equal((await s.held(SAT + 60_000)).has(s.id("fa1")), false);
    const [moved] = await s.claimsOn("fa1");
    assert.equal(new Date(moved.processAfter).getTime(), claimRunsAt(ws, SAT + 60_000, null), "the claim moved with him");

    // Every change is in the activity log with its reason, and in league chat.
    assert.deepEqual((await s.audits("waiver_date_set")).map((a) => a.payload.reason).sort(), ["Cut in error", "Released in error"]);
    assert.equal((await s.audits("waiver_date_undone")).length, 1);
    const lines = await s.chat();
    assert.ok(lines.some((l) => l.startsWith(`Waivers set by the commissioner: Player w1, free agent now (Released in error)`)), lines.join("\n"));
    assert.ok(lines.some((l) => /undid the waiver date on Player fa1\. He is a free agent/.test(l)), lines.join("\n"));
    await s.client.close?.();
  });
}

test("pending claims on a player cleared to a free agent are decided at the next run, and an add of him joins them", async () => {
  const s = await seed({ mode: "faab", freeAgents: "instant" });
  // C claims w1 while he is on waivers: decided at Monday's run, the first after his hold.
  assert.equal((await at(SAT, () => s.move(s.C, "w1", 5))).claimed, true);
  assert.equal(new Date((await s.claimsOn("w1"))[0].processAfter).getTime(), et("2026-06-15T03:00"));
  await at(SAT, () => setWaiverOverride(s.d, s.league.id, "c", { playerId: s.id("w1"), clear: true, reason: "Released in error" }));
  // The claim moves to the next run, Sunday 3:00 AM, and says so in chat.
  assert.equal(new Date((await s.claimsOn("w1"))[0].processAfter).getTime(), et("2026-06-14T03:00"));
  assert.ok((await s.chat()).some((l) => l.includes("The claim already in on him is decided at the next waiver run.")));
  // B's add is a claim beside it (WA1), not an add that jumps the bid.
  assert.equal((await at(SAT, () => s.move(s.B, "w1", 9))).claimed, true);
  const run = await at(et("2026-06-14T03:01"), async () => runLeagueWaivers(s.d, await s.fresh(), et("2026-06-14T03:01")));
  assert.deepEqual(run.awarded.map((a) => [a.playerId, a.franchiseId]), [[s.id("w1"), s.B.id]], "the higher bid wins at the next run");
  await s.client.close?.();
});

test("a drop after a waiver date starts the league's own hold again, and a rostered player takes no date", async () => {
  const s = await seed({ mode: "rolling", freeAgents: "instant" });
  await at(SAT, () => setWaiverOverride(s.d, s.league.id, "c", { playerId: s.id("w1"), clear: true, reason: "Released in error" }));
  const later = et("2026-06-13T18:00");
  await s.drop(s.id("w1"), later);
  assert.equal((await s.held(later + 1000)).get(s.id("w1")), later + 2 * 86_400_000, "the new drop's hold");
  assert.equal(await code(at(SAT, () => setWaiverOverride(s.d, s.league.id, "c", { playerId: s.id("b1"), clear: true, reason: "Nope nope" }))), "invalid", "b1 is on a team");
  assert.equal(await code(at(SAT, () => setWaiverOverride(s.d, s.league.id, "c", { playerId: s.id("fa2"), clear: true, reason: "Nope nope" }))), "bad_request", "fa2 is not on waivers");
  await s.client.close?.();
});

test("Move Counts: a team's used adds move in every path that reads them, and undo takes the change back", async () => {
  const s = await seed({ mode: "faab", freeAgents: "instant" }, { transactions: { weeklyLimit: 1 } });
  // The website, the app and Discord add through dynastyRosterMove; the limit reads moveBudget.
  assert.equal((await at(SAT, () => s.move(s.B, "fa1"))).added, s.id("fa1"));
  assert.equal(await code(at(SAT, () => s.move(s.B, "fa2"))), "limit");
  assert.equal((await moveBudget(s.d, await s.fresh(), s.B.id, SAT)).weekLeft, 0);

  const adj = await at(SAT, () => addMoveCountAdjustment(s.d, s.league.id, "c", { franchiseId: s.B.id, counter: "adds", window: "week", amount: -1, reason: "Lock bug" }));
  const budget = await moveBudget(s.d, await s.fresh(), s.B.id, SAT);
  assert.deepEqual([budget.weekUsed, budget.weekLeft], [0, 1], "the app and the Players list read what is left");
  assert.equal((await at(SAT, async () => teamMoveCounts(s.d, await s.fresh(), s.B.id))).counts[0].used, 0);
  assert.equal((await at(SAT, () => s.move(s.B, "fa2"))).added, s.id("fa2"));
  // A count cannot be given back below none used.
  assert.equal(await code(at(SAT, () => addMoveCountAdjustment(s.d, s.league.id, "c", { franchiseId: s.A.id, counter: "adds", window: "week", amount: -1, reason: "Lock bug" }))), "bad_request");
  // A season count the league does not limit is refused.
  assert.equal(await code(at(SAT, () => addMoveCountAdjustment(s.d, s.league.id, "c", { franchiseId: s.B.id, counter: "adds", window: "season", amount: 1, reason: "Lock bug" }))), "bad_request");

  await at(SAT, () => undoMoveCountAdjustment(s.d, s.league.id, "c", adj.id));
  assert.equal((await moveBudget(s.d, await s.fresh(), s.B.id, SAT)).weekUsed, 2);
  assert.equal(await code(at(SAT, () => s.move(s.B, "fa3"))), "limit");
  // A commissioner's own add for the team still passes, logged as an override, as before.
  assert.equal(await code(assertMoveAllowed(s.d, await s.fresh(), s.B.id, { nowMs: SAT, isCommissioner: true, actorUserId: "c", overrideReason: "Injury" })), null);

  assert.deepEqual((await s.audits("move_count_adjusted")).map((a) => [a.payload.change, a.payload.reason]), [["B: 1 add given back this week", "Lock bug"]]);
  assert.equal((await s.audits("move_count_undone")).length, 1);
  const lines = await s.chat();
  assert.ok(lines.includes("Commissioner change to move counts: B: 1 add given back this week (Lock bug)."), lines.join("\n"));
  assert.ok(lines.includes("The commissioner undid a change to move counts: B: 1 add given back this week."), lines.join("\n"));
  await s.client.close?.();
});

test("Move Counts: the waiver run reads a claims count the commissioner moved", async () => {
  const s = await seed({ mode: "faab" }, { transactions: { claimWeeklyLimit: 1 } });
  // B's claim is in; then one claim is counted against B, so the run finds it over the limit.
  assert.equal((await at(SAT, () => s.move(s.B, "fa1", 3))).claimed, true);
  await at(SAT, () => addMoveCountAdjustment(s.d, s.league.id, "c", { franchiseId: s.B.id, counter: "claims", window: "week", amount: 1, reason: "Won one by hand" }));
  assert.match(String(await addKindProblem(s.d, await s.fresh(), s.B.id, "claim", SAT)), /claim/);
  assert.equal(await code(at(SAT, () => s.move(s.B, "fa2", 3))), "limit", "a new claim is refused at once");
  const run1 = await at(et("2026-06-14T03:01"), async () => runLeagueWaivers(s.d, await s.fresh(), et("2026-06-14T03:01")));
  assert.equal(run1.awarded.length, 0, "the run skips it at the limit");
  // Undo: the next claim is won.
  const view = await at(SAT, async () => overridesView(s.d, await s.fresh()));
  assert.equal(view.moveCounts.list.length, 1);
  await at(SAT, () => undoMoveCountAdjustment(s.d, s.league.id, "c", view.moveCounts.list[0].id));
  assert.equal((await at(et("2026-06-14T04:00"), () => s.move(s.B, "fa2", 3))).claimed, true);
  const run2 = await at(et("2026-06-15T03:01"), async () => runLeagueWaivers(s.d, await s.fresh(), et("2026-06-15T03:01")));
  assert.deepEqual(run2.awarded.map((a) => a.playerId), [s.id("fa2")]);
  await s.client.close?.();
});

test("Move Counts is refused where the league has no add limits", async () => {
  const s = await seed({ mode: "faab" });
  assert.equal(await code(at(SAT, () => addMoveCountAdjustment(s.d, s.league.id, "c", { franchiseId: s.B.id, counter: "adds", window: "week", amount: 1, reason: "Lock bug" }))), "invalid");
  assert.match(String((await overridesView(s.d, await s.fresh())).moveCounts.refused), /no add limits/);
  await s.client.close?.();
});
