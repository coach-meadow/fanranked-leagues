/**
 * Rosters fill pick by pick. A startup or rookie
 * draft of a dynasty league puts each pick on his team's roster the moment it is made, in his Minors spot when he meets
 * the league's minors rule (rosterEngine.fillDraftPick). The fill at the draft's end adds none of those picks, so a
 * player traded or dropped during the draft stays where he went; an undo takes the row off; a seat swap leaves each
 * row with the team that made the pick; a pick placed on the bench for want of a fact is judged again at the end.
 * Run with --experimental-test-module-mocks (as the hosted suite is).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { players } from "../../shared/models/players";
import { startDraft, applyPick, undoLastPick, expireCurrentPick, swapDraftSeats } from "./draftEngine";
import { fillsRosterAtPick } from "./rosterEngine";
import { draftOptionsOf } from "../../shared/hosted/draftMath";

// No network: statsapi answers empty at once, so the 40-man map never loads and a pick's facts come from the database.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, init?: any) => (String(url?.url ?? url).includes("statsapi.mlb.com")
  ? new Response("{}", { status: 200, headers: { "content-type": "application/json" } })
  : realFetch(url, init))) as typeof fetch;

const NOW = Date.UTC(2026, 11, 11, 19, 0, 0);
let uniq = 7700;
const MLB = ["fp-1", "fp-2", "fp-3", "fp-4", "fp-5", "fp-6"];
const PROSPECTS = ["fp-p1", "fp-p2"];
/** A prospect with an MLB id: his 40-man status is not in memory at the pick, so he waits on the bench for the end. */
const PROSPECT_WITH_ID = "fp-p3";

async function seed(db: any, opts: { rounds?: number; settings?: any; copies?: number } = {}) {
  const settings = { roster: { slots: { C: 1, OF: 2, BN: 2, MiLB: 1 } }, ...(opts.copies ? { pool: { copies: opts.copies } } : {}), ...(opts.settings ?? {}) };
  const [league] = await db.insert(hostedLeagues).values({
    name: "Fill by Pick", kind: "dynasty", mode: "season", commissionerUserId: "commish", teamCount: 2, seasonYear: 2027,
    inviteCode: `fbp-${uniq++}`, state: "predraft", settings,
  }).returning();
  const teams: any[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `user-${i + 1}`, claimToken: `fbp-ct-${uniq++}`, draftPosition: i + 1 }).returning();
    teams.push(f);
  }
  const pool = [...MLB, ...PROSPECTS, PROSPECT_WITH_ID];
  const [draft] = await db.insert(hostedDrafts).values({
    leagueId: league.id, type: "startup", mode: "slow", rounds: opts.rounds ?? 3, pickClockSeconds: 3600,
    draftOrder: teams.map((f) => f.id), poolFilter: { kind: "custom", playerIds: pool }, status: "scheduled",
  }).returning();
  return { league, a: teams[0], b: teams[1], draft, pool };
}

async function seedPlayers(db: any) {
  const have = await db.select({ id: players.id }).from(players).where(eq(players.id, MLB[0]));
  if (have.length) return;
  // Raw SQL: the test schema has the columns the hosted reads use, not every column of the model.
  const row = (id: string, name: string, prospect: boolean, level: string, mlbam: string | null) =>
    sql`(${id}, ${name}, 'NYY', ${prospect ? "{SS}" : "{OF}"}, ${prospect}, ${level}, ${prospect ? 20 : 28}, ${mlbam})`;
  const rows = [
    ...MLB.map((id, i) => row(id, `Major ${i + 1}`, false, "MLB", null)),
    ...PROSPECTS.map((id, i) => row(id, `Prospect ${i + 1}`, true, "AA", null)),
    row(PROSPECT_WITH_ID, "Prospect Three", true, "AA", "990001"),
  ];
  await db.execute(sql`INSERT INTO players (id, name, team, positions, is_prospect, level, age, mlbam_id) VALUES ${sql.join(rows, sql`, `)}`);
}

const rowsOf = async (db: any, leagueId: string) => (await db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId)))
  .map((r: any) => ({ fid: String(r.franchiseId), pid: String(r.playerId), slot: String(r.slot), via: r.acquiredVia }))
  .sort((x: any, y: any) => x.pid.localeCompare(y.pid));
const draftOf = async (db: any, id: string) => (await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, id)))[0];
const pick = (db: any, draftId: string, pickNo: number, playerId: string, franchiseId: string, at: number, by: "user" | "commissioner" = "user") =>
  applyPick(db, { draftId, pickNo, playerId, franchiseId, madeBy: by, ...(by === "commissioner" ? { madeByUserId: "commish" } : {}) } as any, at);

test("each pick goes onto its team's roster as it is made: a manager's pick, a Force Pick and a clock autopick; a prospect takes the MiLB spot, the next one the bench", async () => {
  const { db } = await createTestDb();
  await seedPlayers(db);
  const { league, a, b, draft } = await seed(db);
  await startDraft(db, draft.id, NOW);
  // Snake: 1 A, 2 B, 3 B, 4 A, 5 A, 6 B.
  await pick(db, draft.id, 1, PROSPECTS[0], a.id, NOW + 1000);
  assert.deepEqual(await rowsOf(db, league.id), [{ fid: a.id, pid: PROSPECTS[0], slot: "minors", via: "draft" }], "on the roster at once, in the MiLB spot");
  assert.equal(draftOptionsOf(await draftOf(db, draft.id)).rosterFillFrom, 1);
  await pick(db, draft.id, 2, MLB[0], b.id, NOW + 2000, "commissioner");
  // Pick 3: B's clock runs out; the ranked pool's best left goes in by autopick.
  const r3 = await expireCurrentPick(db, draft.id, [MLB[1], MLB[2]], NOW + 3600_000 + 5000, { legal: null });
  assert.equal((r3 as any).skipped, undefined);
  await pick(db, draft.id, 4, PROSPECTS[1], a.id, NOW + 3600_000 + 6000);
  assert.deepEqual(await rowsOf(db, league.id), [
    { fid: b.id, pid: MLB[0], slot: "bench", via: "draft" },
    { fid: b.id, pid: MLB[1], slot: "bench", via: "draft" },
    { fid: a.id, pid: PROSPECTS[0], slot: "minors", via: "draft" },
    { fid: a.id, pid: PROSPECTS[1], slot: "bench", via: "draft" },
  ], "the Force Pick and the autopick land too; A's one MiLB spot is taken, so its second prospect goes to the bench");
  const [lg] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(lg.state, "drafting", "rows during the draft do not open the season");
});

test("undo during the draft takes the row off; a player dropped during the draft refuses its undo and is never put back; a traded one stays with his new team", async () => {
  const { db } = await createTestDb();
  await seedPlayers(db);
  const { league, a, b, draft } = await seed(db, { rounds: 2 });
  await startDraft(db, draft.id, NOW);
  await pick(db, draft.id, 1, MLB[0], a.id, NOW + 1000);
  await pick(db, draft.id, 2, MLB[1], b.id, NOW + 2000);
  await undoLastPick(db, draft.id, "commish", NOW + 3000);
  assert.deepEqual((await rowsOf(db, league.id)).map((r: any) => r.pid), [MLB[0]], "the undone pick's player is off B's roster");
  await pick(db, draft.id, 2, MLB[2], b.id, NOW + 4000);
  await pick(db, draft.id, 3, MLB[3], b.id, NOW + 5000);
  // B drops MLB[3] during the draft; the undo of pick 3 is then refused (SD3) rather than giving B a second player.
  await db.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, MLB[3])));
  await assert.rejects(undoLastPick(db, draft.id, "commish", NOW + 6000), (e: any) => e.code === "player_moved");
  // A trades MLB[0] to B during the draft.
  await db.update(hostedRosters).set({ franchiseId: b.id }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, MLB[0])));
  await pick(db, draft.id, 4, MLB[4], a.id, NOW + 7000);
  const [done] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(done.status, "complete");
  assert.deepEqual((await rowsOf(db, league.id)).map((r: any) => `${r.fid === a.id ? "A" : "B"}:${r.pid}`), [`B:${MLB[0]}`, `B:${MLB[2]}`, `A:${MLB[4]}`],
    "the dropped player stays off, the traded one stays with B, nobody holds a player twice");
  const audit = (await db.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id))).map((x: any) => x.action);
  assert.ok(audit.includes("draft_filled"), "the hand-off ran");
  assert.equal(audit.includes("draft_picks_skipped"), false, "no pick is reported as missing its roster");
});

test("undo after the draft completed still takes the row off and the re-made pick lands at the pick", async () => {
  const { db } = await createTestDb();
  await seedPlayers(db);
  const { league, a, b, draft } = await seed(db, { rounds: 1 });
  await startDraft(db, draft.id, NOW);
  await pick(db, draft.id, 1, MLB[0], a.id, NOW + 1000);
  await pick(db, draft.id, 2, MLB[1], b.id, NOW + 2000);
  assert.equal((await draftOf(db, draft.id)).status, "complete");
  await undoLastPick(db, draft.id, "commish", NOW + 3000);
  assert.deepEqual((await rowsOf(db, league.id)).map((r: any) => r.pid), [MLB[0]]);
  await pick(db, draft.id, 2, MLB[2], b.id, NOW + 4000);
  assert.deepEqual((await rowsOf(db, league.id)).map((r: any) => r.pid), [MLB[0], MLB[2]]);
});

test("a seat swap during the draft: each row stays with the team that made its pick, and the next pick lands with its new seat", async () => {
  const { db } = await createTestDb();
  await seedPlayers(db);
  const { league, a, b, draft } = await seed(db, { rounds: 3 });
  await startDraft(db, draft.id, NOW);
  await pick(db, draft.id, 1, MLB[0], a.id, NOW + 1000);
  await pick(db, draft.id, 2, MLB[1], b.id, NOW + 2000);
  // Round 2 has no pick yet, so the swap splits no round. Order [B, A]: round 2 runs A then B.
  await swapDraftSeats(db, draft.id, a.id, b.id, "commish", NOW + 3000);
  await pick(db, draft.id, 3, MLB[2], a.id, NOW + 4000);
  assert.deepEqual((await rowsOf(db, league.id)).map((r: any) => `${r.fid === a.id ? "A" : "B"}:${r.pid}`), [`A:${MLB[0]}`, `B:${MLB[1]}`, `A:${MLB[2]}`]);
});

test("taken: a pick on a roster cannot be drafted again; with two copies the other team may take him once, never the same team twice", async () => {
  const { db } = await createTestDb({ copies: true });
  await seedPlayers(db);
  const one = await seed(db, { rounds: 1 });
  await startDraft(db, one.draft.id, NOW);
  await pick(db, one.draft.id, 1, MLB[0], one.a.id, NOW + 1000);
  await assert.rejects(pick(db, one.draft.id, 2, MLB[0], one.b.id, NOW + 2000), (e: any) => e.code === "player_taken");
  const two = await seed(db, { rounds: 2, copies: 2 });
  await startDraft(db, two.draft.id, NOW);
  await pick(db, two.draft.id, 1, MLB[0], two.a.id, NOW + 1000);
  await pick(db, two.draft.id, 2, MLB[0], two.b.id, NOW + 2000);
  await assert.rejects(pick(db, two.draft.id, 3, MLB[0], two.b.id, NOW + 3000), (e: any) => e.code === "player_taken");
  assert.deepEqual((await rowsOf(db, two.league.id)).map((r: any) => r.fid).sort(), [two.a.id, two.b.id].sort(), "one row per team, no double count");
});

test("a prospect whose 40-man status is not in memory waits on the bench, and the end of the draft moves him to his MiLB spot", async () => {
  const { db } = await createTestDb();
  await seedPlayers(db);
  const { league, a, b, draft } = await seed(db, { rounds: 1 });
  await startDraft(db, draft.id, NOW);
  await pick(db, draft.id, 1, PROSPECT_WITH_ID, a.id, NOW + 1000);
  assert.deepEqual((await rowsOf(db, league.id)).map((r: any) => [r.pid, r.slot]), [[PROSPECT_WITH_ID, "bench"]]);
  assert.deepEqual(draftOptionsOf(await draftOf(db, draft.id)).rosterSettle, [1]);
  await pick(db, draft.id, 2, MLB[0], b.id, NOW + 2000);
  assert.deepEqual((await rowsOf(db, league.id)).map((r: any) => [r.pid, r.slot]), [[MLB[0], "bench"], [PROSPECT_WITH_ID, "minors"]], "judged again at the end with the full read");
});

test("which drafts fill at the pick: a dynasty startup or rookie snake draft before the season; the rest at the draft's end", () => {
  const lg = { kind: "dynasty", state: "drafting", settings: {} };
  assert.equal(fillsRosterAtPick({ type: "startup", mode: "slow" }, lg), true);
  assert.equal(fillsRosterAtPick({ type: "rookie", mode: "live" }, { ...lg, state: "offseason" }), true);
  assert.equal(fillsRosterAtPick({ type: "startup", mode: "slow" }, { ...lg, kind: null }), true, "an old league with no kind is a dynasty league");
  assert.equal(fillsRosterAtPick({ type: "supplemental", mode: "slow" }, lg), false);
  assert.equal(fillsRosterAtPick({ type: "reserve", mode: "slow" }, lg), false);
  assert.equal(fillsRosterAtPick({ type: "startup", mode: "offline" }, lg), false);
  assert.equal(fillsRosterAtPick({ type: "rookie", mode: "slow" }, { ...lg, state: "in_season" }), false);
  assert.equal(fillsRosterAtPick({ type: "startup", mode: "slow" }, { ...lg, settings: { cap: { enabled: true, total: 260 } } }), false, "a cap league signs contracts at the end");
  assert.equal(fillsRosterAtPick({ type: "startup", mode: "slow" }, { ...lg, settings: { bestBallLeague: { enabled: true } } }), false);
  assert.equal(fillsRosterAtPick({ type: "startup", mode: "slow" }, { ...lg, kind: "playoff_draft" }), false);
  assert.equal(fillsRosterAtPick({ type: "startup", mode: "slow" }, { ...lg, kind: "long_ball" }), false);
});
