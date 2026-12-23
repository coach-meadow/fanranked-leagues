/**
 * Instant free agents and next-day adds: a claim league can add players nobody
 * dropped at once, and instant adds can take effect after midnight Eastern in submission order.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { managerRosterMove } from "./fun/freeAgency";
import { queueDynastyMove } from "./fun/dynastyMoves";
import { processInstantAdds } from "./transactionEngine";
import { runDueWaivers } from "./waiverEngine";
import { resolveWaiverSettings, instantAdds, nextDayAddAt, validateWaiverSettings, moveTiming, INSTANT_NOTE, DROP_NOTE } from "../../shared/hosted/waivers";
import { etDate } from "../../shared/hosted/etTime";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 20080;
const DAY = 86_400_000;

test("settings: instant free agents and next-day adds resolve, validate and default off", () => {
  const d = resolveWaiverSettings({}, "dynasty");
  assert.equal(d.freeAgents, "claim"); assert.equal(d.addEffective, "same_day"); assert.equal(instantAdds(d), false);
  const on = resolveWaiverSettings({ waivers: { mode: "faab", freeAgents: "instant", addEffective: "next_day" } }, "dynasty");
  assert.equal(instantAdds(on), true); assert.equal(on.addEffective, "next_day");
  assert.equal(instantAdds(resolveWaiverSettings({ waivers: { mode: "continual" } }, "dynasty")), true, "first come, first served always adds at once");
  assert.equal(validateWaiverSettings({ freeAgents: "maybe" }), "Players Not on Waivers must be claim at the run or add at once.");
  assert.equal(validateWaiverSettings({ addEffective: "tonight" }), "Instant Adds Take Effect must be right away or the next day.");
  assert.equal(validateWaiverSettings({ mode: "faab", freeAgents: "instant", addEffective: "next_day" }), null);
  const now = Date.parse("2026-09-18T20:00:00-04:00");
  const at = nextDayAddAt(now);
  assert.equal(etDate(at), "2026-09-19", "the next-day boundary lands on tomorrow's date");
  assert.ok(at > now && at - now < DAY, "and inside the next 24 hours");
});

async function seed(waivers: Record<string, unknown>) {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  const n = uniq++;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('fa${n}','Free Agent','NYY','{OF}'), ('own${n}','Owned One','BOS','{OF}'), ('own2${n}','Owned Two','SEA','{OF}')`);
  const settings = { game: { kind: "playoff_draft", format: "points", rounds: 3, rosterSlots: { OF: 2, BN: 1 } }, waivers: { mode: "faab", postDropDays: 2, ...waivers } };
  const [league] = await d.insert(hostedLeagues).values({ name: `Instant ${n}`, kind: "playoff_draft", mode: "postseason", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `ia-${n}`, state: "in_season", settings }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "A", userId: "c", claimToken: `ia-a-${n}`, draftPosition: 1 },
    { leagueId: league.id, name: "B", userId: "u2", claimToken: `ia-b-${n}`, draftPosition: 2 },
  ]).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: `own${n}`, slot: "auto", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: B.id, playerId: `own2${n}`, slot: "auto", acquiredVia: "draft" },
  ]);
  const rosterOf = async (playerId: string) => (await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, playerId))))[0] ?? null;
  return { d, client, league, A, B, n, fa: `fa${n}`, own: `own${n}`, rosterOf };
}

test("FAAB league, free agents at once: a player nobody dropped joins the roster the moment he is added", async () => {
  const { d, client, league, A, fa, rosterOf } = await seed({ freeAgents: "instant" });
  const t0 = Date.parse("2026-09-18T15:00:00-04:00");
  const r = await managerRosterMove(d, league, { id: A.id, name: "A" }, "c", { add: fa, drop: null, bid: null }, { nowMs: t0 } as any);
  assert.equal(r.claimed, undefined, "not a claim: " + JSON.stringify(r));
  assert.equal(r.added, fa);
  const row = await rosterOf(fa);
  assert.equal(row?.franchiseId, A.id, "on the roster now");
  assert.equal((await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id))).length, 0, "no claim row");
  await client.close?.();
});

test("FAAB league, claims for everyone (the default): the same add is a claim for the run", async () => {
  const { d, client, league, A, fa, rosterOf } = await seed({});
  const t0 = Date.parse("2026-09-18T15:00:00-04:00");
  const r = await managerRosterMove(d, league, { id: A.id, name: "A" }, "c", { add: fa, drop: null, bid: 0 }, { nowMs: t0 } as any);
  assert.equal(r.claimed, true);
  assert.equal(await rosterOf(fa), null, "waits for the run");
  await client.close?.();
});

test("same-day league: a move the manager marks effective tomorrow queues the add and the drop for the boundary", async () => {
  const { d, client, league, A, fa, own, rosterOf } = await seed({ freeAgents: "instant" });
  const t0 = Date.parse("2026-09-18T20:00:00-04:00");
  // His game has started (the lock is what makes a manager pick "effective tomorrow"); the engine takes the flag as the decision.
  const r = await managerRosterMove(d, league, { id: A.id, name: "A" }, "c", { add: fa, drop: own, bid: null, effective: "tomorrow" }, { nowMs: t0 } as any);
  assert.equal(r.instant, true); assert.equal(r.joinsOn, "2026-09-19");
  assert.equal((await rosterOf(own))?.franchiseId, A.id, "the drop plays for A tonight");
  assert.equal(await rosterOf(fa), null);
  const run = await runDueWaivers(d, nextDayAddAt(t0) + 60_000);
  assert.equal(run.awarded, 1, JSON.stringify(run));
  assert.equal((await rosterOf(fa))?.franchiseId, A.id); assert.equal(await rosterOf(own), null);
  await client.close?.();
});

test("next-day league: a drop with no add queues on its own row and runs at the boundary; anyone on the roster is droppable", async () => {
  const { d, client, league, A, own, rosterOf } = await seed({ freeAgents: "instant", addEffective: "next_day" });
  const t0 = Date.parse("2026-09-18T20:00:00-04:00");
  const r = await managerRosterMove(d, league, { id: A.id, name: "A" }, "c", { add: null, drop: own, bid: null }, { nowMs: t0 } as any);
  assert.equal(r.instant, true); assert.equal(r.dropped, null, "not gone yet");
  assert.equal((await rosterOf(own))?.franchiseId, A.id);
  const [row] = await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id));
  assert.equal(row.note, "instant-drop"); assert.equal(row.playerId, own); assert.equal(row.dropPlayerId, own);
  assert.equal((await runDueWaivers(d, t0 + 3_600_000)).awarded, 0);
  assert.equal((await runDueWaivers(d, nextDayAddAt(t0) + 60_000)).awarded, 1);
  assert.equal(await rosterOf(own), null, "gone at the boundary");
  const [after] = await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id));
  assert.equal(after.status, "won"); assert.equal(after.note, "dropped");
  await client.close?.();
});

test("next-day adds: the move queues, the drop stays until midnight Eastern, then it runs in click order on the waiver tick", async () => {
  const { d, client, league, A, B, fa, own, rosterOf } = await seed({ freeAgents: "instant", addEffective: "next_day" });
  const t0 = Date.parse("2026-09-18T15:00:00-04:00");
  // A adds the free agent for his own player; B tries the same free agent a minute later.
  const a = await managerRosterMove(d, league, { id: A.id, name: "A" }, "c", { add: fa, drop: own, bid: null }, { nowMs: t0 } as any);
  assert.equal(a.claimed, true); assert.equal(a.instant, true); assert.equal(a.joinsOn, "2026-09-19");
  assert.equal(await rosterOf(fa), null, "not on the roster yet");
  assert.equal((await rosterOf(own))?.franchiseId, A.id, "the drop plays for A until the boundary");
  const b = await managerRosterMove(d, league, { id: B.id, name: "B" }, "u2", { add: fa, drop: null, bid: null }, { nowMs: t0 + 60_000 } as any);
  assert.equal(b.instant, true);
  const claims = await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id));
  assert.equal(claims.length, 2); assert.ok(claims.every((c: any) => c.note === INSTANT_NOTE && Number(c.bid) === 0));
  // Before the boundary nothing is awarded: the league's own FAAB run may fire on this tick but skips the queued adds.
  const early = await runDueWaivers(d, t0 + 3 * 3_600_000);
  assert.equal(early.awarded, 0, JSON.stringify(early));
  assert.equal(await rosterOf(fa), null);
  assert.ok((await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id))).every((c: any) => c.status === "pending"), "queued adds untouched by the run");
  // After midnight Eastern the first click wins; the second goes invalid; the drop executes with the add.
  const run = await runDueWaivers(d, nextDayAddAt(t0) + 60_000);
  assert.equal(run.awarded, 1, JSON.stringify(run));
  assert.equal((await rosterOf(fa))?.franchiseId, A.id, "A clicked first");
  assert.equal((await rosterOf(fa))?.acquiredVia, "free_agent");
  assert.equal(await rosterOf(own), null, "A's drop went through at the boundary");
  const after = await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id));
  assert.deepEqual(after.map((c: any) => c.status).sort(), ["invalid", "won"]);
  await client.close?.();
});

test("moveTiming: one rule for the Playoff Draft engine and the dynasty route", () => {
  const claimLeague = resolveWaiverSettings({ waivers: { mode: "rolling" } }, "dynasty");
  const instantSame = resolveWaiverSettings({ waivers: { mode: "rolling", freeAgents: "instant", addEffective: "same_day" } }, "dynasty");
  const instantNext = resolveWaiverSettings({ waivers: { mode: "rolling", freeAgents: "instant", addEffective: "next_day" } }, "dynasty");
  assert.equal(moveTiming(claimLeague, { add: "a", held: false }), "claim", "claim at the run is the default");
  assert.equal(moveTiming(claimLeague, { add: null, held: false }), "now", "a plain drop never claims");
  assert.equal(moveTiming(instantSame, { add: "a", held: false }), "now", "Add at once, right away: the Nick Gonzales case");
  assert.equal(moveTiming(instantSame, { add: "a", held: true }), "claim", "the post-drop hold still claims");
  assert.equal(moveTiming(instantSame, { add: "a", held: false, effective: "tomorrow" }), "deferred", "a locked drop rides to the boundary");
  assert.equal(moveTiming(instantNext, { add: "a", held: false }), "deferred", "The next day queues every move");
  assert.equal(moveTiming(instantNext, { add: null, held: false }), "deferred", "including a drop on its own");
  assert.equal(moveTiming(claimLeague, { add: "a", held: true, isCommissioner: true }), "now", "a commissioner's move runs now");
});

async function seedDynasty(waivers: Record<string, unknown>) {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  const n = uniq++;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('fa${n}','Nick Gonzales','PIT','{2B}'), ('own${n}','TJ Rumfield','COL','{1B}'), ('own2${n}','Other Guy','SEA','{OF}')`);
  const settings = { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: { "1B": 1, BN: 1 } }, waivers: { mode: "rolling", postDropDays: 2, ...waivers } }; // two active spots, both taken
  const [league] = await d.insert(hostedLeagues).values({ name: `Dynasty ${n}`, kind: "dynasty", mode: "season", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `id-${n}`, state: "in_season", settings }).returning();
  const [A] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "A", userId: "c", claimToken: `id-a-${n}`, draftPosition: 1 }]).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: `own${n}`, slot: "1B", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: `own2${n}`, slot: "BN", acquiredVia: "draft" },
  ]);
  const rosterOf = async (playerId: string) => (await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, playerId))))[0] ?? null;
  return { d, client, league, A, fa: `fa${n}`, own: `own${n}`, rosterOf };
}

test("dynasty league, next-day adds: the move queues for the boundary and runs there in one piece", async () => {
  const { d, client, league, A, fa, own, rosterOf } = await seedDynasty({ freeAgents: "instant", addEffective: "next_day" });
  const t0 = Date.parse("2026-09-19T14:22:00-04:00");
  const q = await queueDynastyMove(d, league, { id: A.id, name: "A" }, { add: fa, drop: own }, t0);
  assert.equal(q.problem, null, String(q.problem));
  assert.equal(q.body?.joinsOn, "2026-09-20");
  const [row] = await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id));
  assert.equal(row.note, INSTANT_NOTE);
  assert.equal(row.dropPlayerId, own);
  assert.equal((await rosterOf(own))?.franchiseId, A.id, "TJ plays for A today");
  assert.equal(await rosterOf(fa), null, "Nick is not on the roster yet");
  // Before the boundary nothing happens; after it the add and the drop run together.
  assert.equal((await processInstantAdds(d, league.id, t0 + 3_600_000)).processed, 0);
  const r = await processInstantAdds(d, league.id, nextDayAddAt(t0) + 1);
  assert.equal(r.awarded, 1, JSON.stringify(r));
  assert.equal((await rosterOf(fa))?.franchiseId, A.id, "Nick joined");
  assert.equal(await rosterOf(own), null, "TJ left");
  await client.close?.();
});

test("dynasty league: a queued drop on its own, and a full roster still refuses the add", async () => {
  const { d, client, league, A, fa, own, rosterOf } = await seedDynasty({ freeAgents: "instant", addEffective: "same_day" });
  const t0 = Date.parse("2026-09-19T20:00:00-04:00");
  const drop = await queueDynastyMove(d, league, { id: A.id, name: "A" }, { drop: own }, t0);
  assert.equal(drop.problem, null);
  const [row] = await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id));
  assert.equal(row.note, DROP_NOTE);
  assert.equal(row.playerId, own);
  const full = await queueDynastyMove(d, league, { id: A.id, name: "A" }, { add: fa }, t0);
  assert.match(String(full.problem), /roster is full/);
  await processInstantAdds(d, league.id, nextDayAddAt(t0) + 1);
  assert.equal(await rosterOf(own), null, "the drop ran at the boundary");
  await client.close?.();
});
