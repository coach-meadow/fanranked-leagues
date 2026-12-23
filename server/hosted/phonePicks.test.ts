/**
 * Picks from phones in a draft held in a room: an offline draft takes a manager's
 * own pick from the website's room unless Picks Come From is Commissioner Only; Commissioner OKs Each keeps it waiting
 * for Put It In or Send Back. The app and other callers stay refused. Engine level, on the pglite test database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftEvents } from "../../shared/models/hostedLeagues";
import { startDraft, applyPick, sendPhonePick, answerPhonePick, enterPickAt } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";
import { draftOptionsOf } from "@shared/hosted/draftMath";
import { phoneView, type DraftPhoneRead } from "@shared/hosted/draftPhone";
import { loadDraftTvBoard } from "./draftTvBoard";

const NOW = Date.UTC(2027, 2, 7, 23, 0, 0);
const POOL = ["p1", "p2", "p3", "p4"];
let uniq = 7700;
const code = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

async function seed(room?: Record<string, unknown>, mode = "offline") {
  resetSchemaProbe();
  const { db: raw } = await createTestDb();
  const db = raw as any;
  const [league] = await db.insert(hostedLeagues).values({ name: "Room League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `phone-${uniq++}`, state: "predraft", settings: {} }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `u${i + 1}`, claimToken: `phone-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode, rounds: 2, pickClockSeconds: 3600, draftOrder: ids, poolFilter: { kind: "custom", playerIds: POOL, ...(room ? { options: { room } } : {}) } }).returning();
  await startDraft(db, draft.id, NOW);
  return { db, ids, draft };
}
const row = async (db: any, id: string) => (await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, id)))[0];
const picks = async (db: any, id: string) => (await db.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, id))).map((s: any) => [s.pickNo, s.playerId, s.madeBy]);
const pick = (draftId: string, franchiseId: string, playerId: string, pickNo = 1) => ({ draftId, pickNo, playerId, franchiseId, madeBy: "user" as const, madeByUserId: "u1" });

test("offline draft: a manager's phone pick goes straight in by default; the app's path is still refused", async () => {
  const { db, ids, draft } = await seed();
  assert.equal(await code(applyPick(db, pick(draft.id, ids[0], "p1"), NOW)), "offline_draft", "without the phone flag (the app, Discord) nothing changes");
  const out: any = await sendPhonePick(db, pick(draft.id, ids[0], "p1"), NOW);
  assert.equal(out.replayed, false);
  assert.deepEqual(await picks(db, draft.id), [[1, "p1", "user"]]);
  assert.equal((await row(db, draft.id)).currentPickNo, 2);
  assert.equal(await code(sendPhonePick(db, pick(draft.id, ids[0], "p2", 2), NOW)), "not_your_pick", "only the team on the clock");
  // The TV reads it as sent from the phone.
  const tv = await loadDraftTvBoard(db, draft.id, NOW);
  assert.ok(tv && tv.kind === "board");
  assert.equal(tv.selections[0].phone, true);
});

test("offline draft, Commissioner Only: the phone is refused and says so", async () => {
  const { db, ids, draft } = await seed({ source: "commish" });
  assert.equal(await code(sendPhonePick(db, pick(draft.id, ids[0], "p1"), NOW)), "commish_only");
  assert.deepEqual(await picks(db, draft.id), []);
});

test("offline draft, Commissioner OKs Each: the pick waits, Send Back clears it, Put It In makes it", async () => {
  const { db, ids, draft } = await seed({ phonePicks: "approve" });
  const sent: any = await sendPhonePick(db, pick(draft.id, ids[0], "p1"), NOW);
  assert.deepEqual(sent.pending, { pickNo: 1, franchiseId: ids[0], playerId: "p1", userId: "u1", at: NOW });
  assert.deepEqual(await picks(db, draft.id), [], "nothing on the board yet");
  // The manager's phone says Pick Sent; another team's phone does not name the player.
  const board = await loadDraftTvBoard(db, draft.id, NOW);
  assert.ok(board && board.kind === "board");
  const read = (mine: string, player: string | null): DraftPhoneRead => ({ board, mine, pending: { pickNo: 1, franchiseId: ids[0], player }, placeInSlot: false, passEnds: false });
  assert.deepEqual([phoneView(read(ids[0], "Player One")).mode, phoneView(read(ids[0], "Player One")).msgTitle], ["msg", "Pick Sent"]);
  assert.equal(phoneView(read(ids[1], null)).mode, "wait");
  // Send Back.
  assert.deepEqual(await answerPhonePick(db, { draftId: draft.id, put: false, actorUserId: "c" }, NOW), { sentBack: true, pickNo: 1 });
  assert.equal(draftOptionsOf(await row(db, draft.id)).room?.pending, undefined);
  assert.equal(await code(answerPhonePick(db, { draftId: draft.id, put: true, actorUserId: "c" }, NOW)), "no_pending");
  // Sent again, then Put It In: the manager's pick, as he sent it.
  await sendPhonePick(db, pick(draft.id, ids[0], "p2"), NOW);
  const put: any = await answerPhonePick(db, { draftId: draft.id, put: true, actorUserId: "c" }, NOW + 5);
  assert.equal(put.put, true);
  assert.deepEqual(await picks(db, draft.id), [[1, "p2", "user"]]);
  assert.equal((await row(db, draft.id)).currentPickNo, 2);
  const types = (await db.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draft.id))).map((e: any) => e.type);
  assert.deepEqual(types.filter((t: string) => t.startsWith("pick_")), ["pick_pending", "pick_sent_back", "pick_pending", "pick_approved", "pick_made"]);
});

test("Commissioner OKs Each: a pick the commissioner entered meanwhile leaves the waiting one stale", async () => {
  const { db, ids, draft } = await seed({ phonePicks: "approve" });
  await sendPhonePick(db, pick(draft.id, ids[0], "p1"), NOW);
  await enterPickAt(db, { draftId: draft.id, pickNo: 1, playerId: "p3", actorUserId: "c" }, NOW);
  assert.equal(await code(answerPhonePick(db, { draftId: draft.id, put: true, actorUserId: "c" }, NOW)), "no_pending");
  assert.deepEqual(await picks(db, draft.id), [[1, "p3", "commissioner"]]);
});

test("a live draft: the website's pick is the pick on the clock as ever, whatever the room settings", async () => {
  const { db, ids, draft } = await seed({ phonePicks: "approve" }, "live");
  const out: any = await sendPhonePick(db, pick(draft.id, ids[0], "p1"), NOW);
  assert.equal(out.replayed, false);
  assert.deepEqual(await picks(db, draft.id), [[1, "p1", "user"]]);
});
