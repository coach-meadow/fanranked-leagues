/**
 * Offline drafts: a draft held elsewhere. No clock, no autopick, no reminders; the
 * commissioner enters the results pick by pick into any slot (or by paste). Also the rounds edit on a
 * draft that has not started. Engine level, on the pglite test database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftEvents, hostedDraftPicks, hostedNotifications } from "../../shared/models/hostedLeagues";
import { startDraft, applyPick, expireCurrentPick, enterPickAt, clearPickAt, undoLastPick, pauseDraft, runAutomatedDraft } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import { tickExpiredDrafts, tickScheduledStarts } from "./clockWorker";
import { enterOfflineResults, finishDraft } from "./offlineDraft";
import { updateDraftSetup } from "./draftOrder";
import { ensureStartupPicks } from "./picks";
import { enqueueDraftReminders, enqueueDraftScheduled } from "./fun/onboarding";
import { resetSchemaProbe } from "./schemaProbe";
import { validateDraftConfig, isOfflineDraft, roundsProblem } from "@shared/hosted/draftMath";

const NOW = Date.UTC(2027, 1, 20, 18, 0, 0);
const POOL = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10"];
const inPool = (id: string) => POOL.includes(id);
let uniq = 9100;
const code = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

async function seed(db: any, opts: { mode?: string; rounds?: number; type?: string; startupPicks?: boolean } = {}) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Offline League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `ofm-${uniq++}`, state: "predraft", settings: {} }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: i === 0 ? "Big Sticks" : "The Long Haul", userId: `u${i + 1}`, claimToken: `ofm-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: opts.type ?? "startup", mode: opts.mode ?? "offline", rounds: opts.rounds ?? 2, pickClockSeconds: 8 * 3600, draftOrder: ids, poolFilter: { kind: "custom", playerIds: POOL } }).returning();
  if (opts.startupPicks) await ensureStartupPicks(db, { ...draft, draftOrder: ids }, 2027, "c");
  return { league, ids, draft };
}
const draftRow = async (db: any, id: string) => (await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, id)))[0];
const board = async (db: any, id: string) => (await db.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, id))).sort((a: any, b: any) => a.pickNo - b.pickNo).map((s: any) => [s.pickNo, s.playerId, s.franchiseId]);

test("offline style: the config validates without a clock, refuses a pause window, and is recognised", () => {
  assert.deepEqual(validateDraftConfig({ teamCount: 12, rounds: 23, pickClockSeconds: 8 * 3600, mode: "offline", pauseStartMinutes: null, pauseEndMinutes: null }), []);
  // Any clock number is fine (nothing runs), but a pause window or days off make no sense.
  assert.deepEqual(validateDraftConfig({ teamCount: 12, rounds: 23, pickClockSeconds: 1, mode: "offline", pauseStartMinutes: null, pauseEndMinutes: null }), []);
  assert.match(validateDraftConfig({ teamCount: 12, rounds: 23, pickClockSeconds: 3600, mode: "offline", pauseStartMinutes: 1380, pauseEndMinutes: 480 }).join("|"), /no clock to pause/);
  assert.match(validateDraftConfig({ teamCount: 12, rounds: 23, pickClockSeconds: 3600, mode: "offline", pauseStartMinutes: null, pauseEndMinutes: null, options: { pauseDays: [0] } }).join("|"), /no clock/);
  assert.equal(isOfflineDraft({ mode: "offline" }), true);
  assert.equal(isOfflineDraft({ mode: "slow" }), false);
  assert.equal(roundsProblem(1), null);
  assert.equal(roundsProblem(40), null);
  assert.ok(roundsProblem(0));
  assert.ok(roundsProblem(41));
  assert.ok(roundsProblem(2.5));
});

test("offline draft: never auto-starts, runs no clock, autopicks nothing and sends no clock or schedule notices", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft } = await seed(d);
  // Even with a start time in the past (it should never have one), the scheduled-start tick leaves it alone.
  await d.update(hostedDrafts).set({ scheduledAt: new Date(NOW - 60_000) }).where(eq(hostedDrafts.id, draft.id));
  const starts = await tickScheduledStarts(d, NOW);
  assert.equal(starts.started, 0);
  assert.equal((await draftRow(d, draft.id)).status, "scheduled");
  // The reminder and schedule notices skip it too.
  await d.update(hostedDrafts).set({ scheduledAt: new Date(NOW + 30 * 60_000) }).where(eq(hostedDrafts.id, draft.id));
  assert.equal((await enqueueDraftReminders(d, NOW)).notified, 0);
  assert.equal((await enqueueDraftScheduled(d, { id: draft.leagueId, name: "Offline League" }, { id: draft.id, scheduledAt: new Date(NOW + 30 * 60_000), mode: "offline" })).notified, 0);
  await d.update(hostedDrafts).set({ scheduledAt: null }).where(eq(hostedDrafts.id, draft.id));

  // The engine start (the first entered pick does this) opens pick 1 with no deadline.
  await startDraft(d, draft.id, NOW);
  const row = await draftRow(d, draft.id);
  assert.equal(row.status, "active");
  assert.equal(row.currentPickNo, 1);
  assert.equal(row.currentPickDeadline, null);
  const events = await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draft.id));
  assert.equal(events.filter((e: any) => e.type === "clock_started").length, 0, "nobody is put on a clock");
  const notes = await d.select().from(hostedNotifications).where(eq(hostedNotifications.draftId, draft.id));
  assert.equal(notes.length, 0, "no on-the-clock or warning notices");

  // A day later the clock worker still finds nothing to expire, and a direct expiry is a no-op.
  const tick = await tickExpiredDrafts(d, async () => POOL, NOW + 86_400_000);
  assert.equal(tick.expired, 0);
  assert.deepEqual(await expireCurrentPick(d, draft.id, POOL, NOW + 86_400_000), { skipped: true });
  assert.equal((await board(d, draft.id)).length, 0);

  // Managers do not pick in an offline draft; pause and the automated draft do not apply.
  assert.equal(await code(applyPick(d, { draftId: draft.id, pickNo: 1, playerId: "p1", franchiseId: row.draftOrder[0], madeBy: "user", isInPool: inPool }, NOW)), "offline_draft");
  assert.equal(await code(pauseDraft(d, draft.id, "c", NOW)), "offline_draft");
  const fresh = await seed(d);
  assert.equal(await code(runAutomatedDraft(d, fresh.draft.id, POOL, "c", NOW)), "offline_draft");

  // The commissioner's pick on the current slot moves the pointer with no deadline and no notice.
  await applyPick(d, { draftId: draft.id, pickNo: 1, playerId: "p1", madeBy: "commissioner", madeByUserId: "c", isInPool: inPool }, NOW);
  const after = await draftRow(d, draft.id);
  assert.equal(after.currentPickNo, 2);
  assert.equal(after.currentPickDeadline, null);
  assert.equal((await d.select().from(hostedNotifications).where(eq(hostedNotifications.draftId, draft.id))).length, 0);
});

test("pick by pick: any slot in any order, a traded slot goes to its current owner, clear and replace, last slot completes", async () => {
  const { db, client } = await createTestDb();
  // The paste path resolves names through the slim players table, so the pool ids must exist there.
  await client.exec(`INSERT INTO players (id, name) VALUES ${POOL.map((id, i) => `('${id}', 'Offline Player ${i + 1}')`).join(", ")}`);
  const d: any = db;
  const { draft, ids, league } = await seed(d, { rounds: 2, startupPicks: true });
  // Big Sticks sends its round-2 pick (overall pick 4 in a two-team snake) to The Long Haul.
  await d.update(hostedDraftPicks).set({ currentFranchiseId: ids[1] })
    .where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.season, 2027), eq(hostedDraftPicks.round, 2), eq(hostedDraftPicks.originalFranchiseId, ids[0])));

  // The first entry starts the draft; pick 4 first, out of order.
  const a: any = await enterPickAt(d, { draftId: draft.id, pickNo: 4, playerId: "p4", actorUserId: "c", isInPool: inPool }, NOW);
  assert.equal(a.selection.franchiseId, ids[1], "the traded slot is credited to the team that holds it now");
  let row = await draftRow(d, draft.id);
  assert.equal(row.status, "active");
  assert.equal(row.currentPickNo, 1, "the pointer stays on the first open pick");
  const [used] = await d.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.round, 2), eq(hostedDraftPicks.originalFranchiseId, ids[0])));
  assert.equal(used.usedByDraftId, draft.id, "the pick row is spent like a room pick");

  // A filled slot is refused unless replacing; the same player again is a replay.
  assert.equal(await code(enterPickAt(d, { draftId: draft.id, pickNo: 4, playerId: "p5", actorUserId: "c", isInPool: inPool }, NOW)), "slot_filled");
  assert.equal(((await enterPickAt(d, { draftId: draft.id, pickNo: 4, playerId: "p4", actorUserId: "c", isInPool: inPool }, NOW)) as any).replayed, true);
  // A player already on the board, or outside the pool, is refused.
  assert.equal(await code(enterPickAt(d, { draftId: draft.id, pickNo: 2, playerId: "p4", actorUserId: "c", isInPool: inPool }, NOW)), "player_taken");
  assert.equal(await code(enterPickAt(d, { draftId: draft.id, pickNo: 2, playerId: "zzz", actorUserId: "c", isInPool: inPool }, NOW)), "not_in_pool");
  assert.equal(await code(enterPickAt(d, { draftId: draft.id, pickNo: 9, playerId: "p9", actorUserId: "c", isInPool: inPool }, NOW)), "bad_request");

  // Replace swaps the wrong entry out.
  await enterPickAt(d, { draftId: draft.id, pickNo: 4, playerId: "p6", replace: true, actorUserId: "c", isInPool: inPool }, NOW);
  assert.deepEqual(await board(d, draft.id), [[4, "p6", ids[1]]]);

  // Filling pick 1 moves the pointer to the next open pick (2), skipping nothing yet.
  await enterPickAt(d, { draftId: draft.id, pickNo: 1, playerId: "p1", actorUserId: "c", isInPool: inPool }, NOW);
  assert.equal((await draftRow(d, draft.id)).currentPickNo, 2);
  await enterPickAt(d, { draftId: draft.id, pickNo: 2, playerId: "p2", actorUserId: "c", isInPool: inPool }, NOW);
  assert.equal((await draftRow(d, draft.id)).currentPickNo, 3, "pick 4 is already in, so 3 is the first open");

  // Clear pick 1: the pointer goes back to it.
  const cl: any = await clearPickAt(d, { draftId: draft.id, pickNo: 1, actorUserId: "c" }, NOW);
  assert.equal(cl.playerId, "p1");
  assert.equal((await draftRow(d, draft.id)).currentPickNo, 1);
  assert.equal(await code(clearPickAt(d, { draftId: draft.id, pickNo: 1, actorUserId: "c" }, NOW)), "nothing_to_undo");

  // Paste still works on the same board: it fills from the first open pick and skips filled ones.
  const paste = await enterOfflineResults(d, { draftId: draft.id, text: "p1\np3", actorUserId: "c", isInPool: inPool }, NOW);
  assert.deepEqual(paste.problems, []);
  assert.equal(paste.applied, 2);
  row = await draftRow(d, draft.id);
  assert.equal(row.status, "complete", "the last open slot completes the draft");
  assert.deepEqual(await board(d, draft.id), [[1, "p1", ids[0]], [2, "p2", ids[1]], [3, "p3", ids[1]], [4, "p6", ids[1]]]);
  assert.equal(await code(enterPickAt(d, { draftId: draft.id, pickNo: 1, playerId: "p7", replace: true, actorUserId: "c", isInPool: inPool }, NOW)), "bad_state");

  // Undo reopens the draft at the first open pick, still with no clock.
  await undoLastPick(d, draft.id, "c", NOW);
  row = await draftRow(d, draft.id);
  assert.equal(row.status, "active");
  assert.equal(row.currentPickNo, 4);
  assert.equal(row.currentPickDeadline, null);

  // Finish closes it with the open pick left empty.
  assert.equal(((await finishDraft(d, draft.id, "c", NOW)) as any).finished, true);
  assert.equal((await draftRow(d, draft.id)).status, "complete");

  // Pick-by-pick is only for offline drafts.
  const slow = await seed(d, { mode: "slow" });
  assert.equal(await code(enterPickAt(d, { draftId: slow.draft.id, pickNo: 2, playerId: "p2", actorUserId: "c", isInPool: inPool }, NOW)), "not_offline");
  assert.equal((await draftRow(d, slow.draft.id)).status, "scheduled", "a refused entry does not start a slow draft");
});

test("rounds edit before the start: 1 to 40, pick rows follow, a traded round cannot be cut, locked once started", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { draft, ids, league } = await seed(d, { rounds: 3, startupPicks: true, mode: "slow" });
  const rowsFor = async () => (await d.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.season, 2027)))).length;
  assert.equal(await rowsFor(), 6);

  assert.equal(await code(updateDraftSetup(d, draft.id, { rounds: 0 }, "c", NOW)), "bad_request");
  assert.equal(await code(updateDraftSetup(d, draft.id, { rounds: 41 }, "c", NOW)), "bad_request");

  const up: any = await updateDraftSetup(d, draft.id, { rounds: 5 }, "c", NOW);
  assert.equal(up.draft.rounds, 5);
  assert.equal(await rowsFor(), 10, "new rounds get their pick rows");

  // A traded round-4 pick blocks cutting round 4; cutting only round 5 is fine.
  await d.update(hostedDraftPicks).set({ currentFranchiseId: ids[1] })
    .where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.season, 2027), eq(hostedDraftPicks.round, 4), eq(hostedDraftPicks.originalFranchiseId, ids[0])));
  assert.equal(await code(updateDraftSetup(d, draft.id, { rounds: 3 }, "c", NOW)), "pick_traded");
  await updateDraftSetup(d, draft.id, { rounds: 4 }, "c", NOW);
  assert.equal(await rowsFor(), 8);

  // Order kind and third-round reversal change too; linear with reversal is refused.
  assert.equal(await code(updateDraftSetup(d, draft.id, { order: "linear", thirdRoundReversal: true }, "c", NOW)), "bad_request");
  const lin: any = await updateDraftSetup(d, draft.id, { order: "linear" }, "c", NOW);
  assert.equal(lin.draft.poolFilter.options.order, "linear");
  const back: any = await updateDraftSetup(d, draft.id, { order: "snake", thirdRoundReversal: true }, "c", NOW);
  assert.equal(back.draft.thirdRoundReversal, true);
  assert.equal(back.draft.poolFilter.options?.order, undefined);
  const ev = await d.select().from(hostedDraftEvents).where(and(eq(hostedDraftEvents.draftId, draft.id), eq(hostedDraftEvents.type, "settings_changed")));
  assert.equal(ev.length, 4);

  // Once the draft starts the settings lock.
  await startDraft(d, draft.id, NOW);
  assert.equal(await code(updateDraftSetup(d, draft.id, { rounds: 6 }, "c", NOW)), "bad_state");
});

test("an in-person auction (Nov 24 2026): Schedule the Draft makes an offline auction, and its chat line says how it is entered", async () => {
  const { createDraftForLeague, inPersonDraftLine } = await import("./draftSetup");
  const { hostedDraftsV2 } = await import("../../shared/models/hostedDraftsV2");
  const { hostedLeagueChat } = await import("../../shared/models/hostedLeagueChat");
  const { db } = await createTestDb();
  const d: any = db;
  const s = await seed(d);
  const [league] = await d.update(hostedLeagues).set({ kind: "dynasty", state: "setup" }).where(eq(hostedLeagues.id, s.league.id)).returning();
  const franchises = await d.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const { draft, format } = await createDraftForLeague(d, { league, franchises, actorUserId: "c" }, { mode: "offline", type: "startup", rounds: 3, format: "auction", auction: { budget: 260, minBid: 1 }, scheduledAt: null });
  assert.equal(format, "auction");
  assert.equal(draft.mode, "offline");
  assert.equal(draft.scheduledAt, null, "no start time");
  const [v2] = await d.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draft.id));
  assert.deepEqual([v2.format, v2.auction?.budget, v2.auction?.minBid], ["auction", 260, 1]);
  const chat = await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.ok(chat.some((m: any) => String(m.body ?? m.text ?? "").includes(inPersonDraftLine("auction", 3))), "the chat says it is held in person");
  assert.match(inPersonDraftLine("auction", 29), /In-person auction set up: 29 roster spots per team/);
  assert.match(inPersonDraftLine("snake", 23), /^Offline draft set up: 23 rounds/);
});
