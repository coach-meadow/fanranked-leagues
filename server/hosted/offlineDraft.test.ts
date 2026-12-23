import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftEvents, hostedDraftQueues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { enterOfflineResults, finishDraft } from "./offlineDraft";
import { startDraft, passPick, expireCurrentPick, applyPick } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import { ensureRostersFromDraft } from "./draftRosters";
import { dropPlayer } from "./rosterEngine";
import { resetSchemaProbe } from "./schemaProbe";
import { eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 2, 1, 12, 0, 0);
let uniq = 6100;
const POOL = new Set(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]);
const inPool = (id: string) => POOL.has(id);
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

async function seed(db: any, type = "startup", rounds = 2, state = "predraft") {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Off League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `off-${uniq++}`, state, settings: {} }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: i === 0 ? "Big Sticks" : "The Long Haul", abbrev: i === 0 ? "BS" : "TLH", userId: `u${i + 1}`, claimToken: `off-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type, mode: "slow", rounds, pickClockSeconds: 3600, draftOrder: ids, poolFilter: { kind: "custom", playerIds: Array.from(POOL) } }).returning();
  return { league, ids, draft };
}

test("offline entry: dry run matches names and teams, picks apply in order, finish closes open picks, rosters fill once", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const { league, ids, draft } = await seed(d);
  // The test db carries a slim players table (since Sep 3), so the pool ids must exist there to resolve.
  // Names share nothing with the pasted ids, so each line resolves by id. A wrong team on a line is caught before anything is written.
  await client.exec(`INSERT INTO players (id, name) VALUES ${Array.from(POOL).map((id, i) => `('${id}', 'Hitter Number ${i + 1}')`).join(", ")}`);
  const dry = await enterOfflineResults(d, { draftId: draft.id, text: "p1, Big Sticks\np2, TLH\nnobody\np3, Nowhere FC", dryRun: true, actorUserId: "c", isInPool: inPool }, NOW);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.rows.length, 4);
  assert.equal(dry.rows[1].franchiseId, ids[1], "abbreviation matches a team");
  assert.match(dry.problems.join("|"), /no player named nobody/);
  assert.match(dry.problems.join("|"), /no team named Nowhere FC/);
  let [row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(row.status, "scheduled", "dry run writes nothing");

  const bad = await enterOfflineResults(d, { draftId: draft.id, text: "p1, The Long Haul", actorUserId: "c", isInPool: inPool }, NOW);
  assert.equal(bad.applied, 0);
  assert.match(bad.problems.join("|"), /belongs to another team/);
  [row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(row.status, "active", "the draft started so the pick could be checked");

  const ok = await enterOfflineResults(d, { draftId: draft.id, text: "1. p1\n2) p2, The Long Haul\np3", actorUserId: "c", isInPool: inPool }, NOW);
  assert.equal(ok.applied, 3);
  assert.equal(ok.problems.length, 0);
  assert.equal(ok.finished, false);
  const sel = await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id));
  assert.deepEqual(sel.sort((a: any, b: any) => a.pickNo - b.pickNo).map((s: any) => [s.pickNo, s.playerId, s.madeBy]), [[1, "p1", "commissioner"], [2, "p2", "commissioner"], [3, "p3", "commissioner"]]);
  assert.equal(sel.find((s: any) => s.pickNo === 3).franchiseId, ids[1], "snake: pick 3 is the second team again");

  const fin = await enterOfflineResults(d, { draftId: draft.id, text: "", finish: true, actorUserId: "c", isInPool: inPool }, NOW);
  assert.equal(fin.finished, true);
  [row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(row.status, "complete");
  assert.equal(row.currentPickNo, null);
  assert.equal(await code(enterOfflineResults(d, { draftId: draft.id, text: "p4", actorUserId: "c", isInPool: inPool }, NOW)), "bad_state");

  // WP8: the finish fills dynasty rosters once per complete draft and opens the season; the fun meta's call finds it done.
  let rosters = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.equal(rosters.length, 3);
  const [lg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(lg.state, "in_season");
  const r1 = await ensureRostersFromDraft(d, { id: league.id, state: "predraft", kind: "dynasty", commissionerUserId: "c" });
  assert.equal(r1.populated, false, "already filled at the finish; a stale state on the caller's row is harmless");
  await dropPlayer(d, league.id, ids[0], "p1", 2027);
  const r2 = await ensureRostersFromDraft(d, { id: league.id, state: "in_season", kind: "dynasty", commissionerUserId: "c" });
  assert.equal(r2.populated, false, "already filled: a dropped player is not put back");
  rosters = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.equal(rosters.length, 2);
  const marks = await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  assert.equal(marks.filter((m: any) => m.action === "draft_filled").length, 1);
});

test("supplemental draft: teams pass, the clock passes for a team with nothing queued, a queued player still goes", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { ids, draft } = await seed(d, "supplemental", 1, "in_season");
  await startDraft(d, draft.id, NOW);
  assert.equal(await code(passPick(d, { draftId: draft.id, pickNo: 1, franchiseId: ids[1], madeBy: "user" }, NOW)), "not_your_pick");
  const p = await passPick(d, { draftId: draft.id, pickNo: 1, franchiseId: ids[0], madeBy: "user" }, NOW);
  assert.equal((p as any).onClock, ids[1]);
  await d.insert(hostedDraftQueues).values({ draftId: draft.id, franchiseId: ids[1], queue: ["p7"], watchlist: [] });
  const x = await expireCurrentPick(d, draft.id, ["p1", "p2"], NOW + 3600_000 + 1);
  assert.equal((x as any).completed, true, "one round: the queued pick closes the draft");
  const sel = await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id));
  assert.deepEqual(sel.map((s: any) => [s.pickNo, s.playerId, s.madeBy]), [[2, "p7", "autopick"]]);
  const events = await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draft.id));
  assert.equal(events.filter((e: any) => e.type === "pick_passed").length, 1);

  // A snake draft does not let a manager pass, but the commissioner can.
  const s2 = await seed(d, "startup", 1, "predraft");
  await startDraft(d, s2.draft.id, NOW);
  assert.equal(await code(passPick(d, { draftId: s2.draft.id, pickNo: 1, franchiseId: s2.ids[0], madeBy: "user" }, NOW)), "no_pass");
  await passPick(d, { draftId: s2.draft.id, pickNo: 1, madeBy: "commissioner" }, NOW);
  await applyPick(d, { draftId: s2.draft.id, pickNo: 2, playerId: "p8", madeBy: "commissioner", isInPool: inPool }, NOW);
  const early = await seed(d, "startup", 3, "predraft");
  await startDraft(d, early.draft.id, NOW);
  assert.equal(await code(finishDraft(d, early.draft.id, "c", NOW)), null);
  const [er] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, early.draft.id));
  assert.equal(er.status, "complete");
  // Supplemental expiry with nothing queued passes rather than forcing a player.
  const s3 = await seed(d, "supplemental", 1, "in_season");
  await startDraft(d, s3.draft.id, NOW);
  const y = await expireCurrentPick(d, s3.draft.id, ["p1"], NOW + 3600_000 + 1);
  assert.equal((y as any).completed, false);
  assert.equal((y as any).onClock, s3.ids[1]);
  const none = await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, s3.draft.id));
  assert.equal(none.length, 0);
  // Queue or pass, whatever the old Auto-Pick switch says: a queued player goes with the switch off.
  await d.insert(hostedDraftQueues).values({ draftId: s3.draft.id, franchiseId: s3.ids[1], queue: ["p7"], watchlist: [], autopickEnabled: false });
  const [s3row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, s3.draft.id));
  await expireCurrentPick(d, s3.draft.id, ["p1"], new Date(s3row.currentPickDeadline).getTime() + 1);
  const queued = await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, s3.draft.id));
  assert.deepEqual(queued.map((s: any) => [s.pickNo, s.playerId, s.madeBy]), [[2, "p7", "autopick"]]);
});

test("offline matcher scoped to the pool (football, D6): a namesake outside the pool never makes a line ambiguous", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const { league } = await seed(d);
  await client.exec(`INSERT INTO players (id, name) VALUES ('p1', 'Josh Allen'), ('mlb-ja', 'Josh Allen')`);
  const { resolveOfflineRows } = await import("./offlineDraft");
  const rows = [{ line: 1, player: "Josh Allen", team: "BS" }] as any;
  const whole = await resolveOfflineRows(d, league.id, rows, inPool);
  assert.match(whole[0].problem ?? "", /2 players named Josh Allen/);
  const scoped = await resolveOfflineRows(d, league.id, rows, inPool, Array.from(POOL));
  assert.equal(scoped[0].problem, null);
  assert.equal(scoped[0].playerId, "p1");
});

test("PD8: the check flags a player named twice or already drafted; a refused line becomes a problem line and the audit row is written", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const { league, ids, draft } = await seed(d, "startup", 3);
  await client.exec(`INSERT INTO players (id, name) VALUES ${Array.from(POOL).map((id, i) => `('${id}', 'Hitter Number ${i + 1}')`).join(", ")}`);
  await startDraft(d, draft.id, NOW);
  await enterOfflineResults(d, { draftId: draft.id, text: "p1", actorUserId: "c", isInPool: inPool }, NOW);
  // Line 3 repeats line 1, and line 4 names a player already on the board: the check says so and writes nothing.
  const dry = await enterOfflineResults(d, { draftId: draft.id, text: "p2\np3\np2\np1", dryRun: true, actorUserId: "c", isInPool: inPool }, NOW);
  assert.deepEqual(dry.problems, ["line 3: Hitter Number 2 is on line 1 too", "line 4: Hitter Number 1 is already drafted"]);
  const refused = await enterOfflineResults(d, { draftId: draft.id, text: "p2\np3\np2", actorUserId: "c", isInPool: inPool }, NOW);
  assert.equal(refused.applied, 0);
  assert.deepEqual(refused.problems, ["line 3: Hitter Number 2 is on line 1 too"]);
  assert.equal((await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id))).length, 1, "nothing written past the check");

  // A line the engine still refuses (here a player another team took on a roster since the check) stops the entry there.
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: ids[1], playerId: "p4", slot: "bench", acquiredVia: "free_agent" });
  const out = await enterOfflineResults(d, { draftId: draft.id, text: "p2\np3\np4\np5", actorUserId: "c", isInPool: inPool }, NOW);
  assert.equal(out.applied, 2);
  assert.deepEqual(out.problems, ["line 3: Hitter Number 4: player already drafted. The 2 picks before it went in."]);
  const audit = await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  const entry = audit.filter((a: any) => a.action === "draft_offline_entry").pop();
  assert.deepEqual([entry.payload.applied, entry.payload.problems], [2, out.problems]);
});

test("DC13: a paused draft says to resume it, in the check and before any pick is written", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const { draft } = await seed(d);
  await client.exec(`INSERT INTO players (id, name) VALUES ${Array.from(POOL).map((id, i) => `('${id}', 'Hitter Number ${i + 1}')`).join(", ")}`);
  await startDraft(d, draft.id, NOW);
  await d.update(hostedDrafts).set({ status: "paused" }).where(eq(hostedDrafts.id, draft.id));
  const dry = await enterOfflineResults(d, { draftId: draft.id, text: "p1\np2", dryRun: true, actorUserId: "c", isInPool: inPool }, NOW);
  assert.deepEqual(dry.problems, ["The draft is paused. Resume the draft to enter picks."]);
  const out = await enterOfflineResults(d, { draftId: draft.id, text: "p1\np2", actorUserId: "c", isInPool: inPool }, NOW);
  assert.equal(out.applied, 0);
  assert.deepEqual(out.problems, ["The draft is paused. Resume the draft to enter picks."]);
});
