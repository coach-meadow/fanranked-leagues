/**Each team's color by draft position and manager, the room
 * settings, a pick's named spot, the picks the draft moved past (a pass, a full team), and an Until Rosters Are Full
 * draft's first rounds; the commissioner's Draft Room Settings. Engine level, on the pglite test database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftEvents } from "../../shared/models/hostedLeagues";
import { resetSchemaProbe } from "./schemaProbe";
import { loadDraftTvBoard } from "./draftTvBoard";
import { FRANCHISE_PALETTE } from "../../shared/hosted/franchiseColors";
import { replayLastPick, saveRoomSettings } from "./draftRoomSettings";
import { DraftEngineError } from "./core/errors";

const NOW = Date.UTC(2027, 2, 7, 23, 0, 0);

test("TV feed: colors by draft position, managers, room settings, named spots, a pass and a full team's skipped pick", async () => {
  resetSchemaProbe();
  const { db: raw } = await createTestDb();
  const db = raw as any;
  const [league] = await db.insert(hostedLeagues).values({ name: "TV League", commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: "tv-stage-1", state: "drafting", settings: { importedFrom: { teams: {} } } }).returning();
  const ids: string[] = [];
  // Draft positions run 3, 1, 2: the colors follow draft position, not insert order.
  for (const [i, pos] of [3, 1, 2].entries()) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i}`, userId: null, claimToken: `tvs-${i}`, draftPosition: pos }).returning();
    ids.push(f.id);
  }
  await db.update(hostedLeagues).set({ settings: { importedFrom: { teams: { [ids[0]]: { manager: "Niko" } } } } });
  const order = [ids[1], ids[2], ids[0]];
  const [draft] = await db.insert(hostedDrafts).values({
    leagueId: league.id, type: "startup", mode: "offline", status: "active", rounds: 3, pickClockSeconds: 3600, draftOrder: order, currentPickNo: 4,
    poolFilter: { kind: "custom", playerIds: ["p1", "p2"], options: { untilFull: true, passedOut: [ids[2]], pickSlots: { "1": "MiLB" }, room: { reveal: "instant", tv: "needs" } } },
  }).returning();
  await db.insert(hostedDraftSelections).values({ draftId: draft.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: ids[1], playerId: "p1", madeBy: "user" });
  let seq = 1;
  const ev = (type: string, payload: unknown) => db.insert(hostedDraftEvents).values({ draftId: draft.id, seq: seq++, type, payload });
  await ev("pick_passed", { pickNo: 2, franchiseId: ids[2], madeBy: "commissioner", endsDraft: true });
  await ev("picks_skipped", { picks: [{ pickNo: 3, franchiseId: ids[0], reason: "full" }] });
  // A skip the clock has come back to (an undo) is not one.
  await ev("picks_skipped", { picks: [{ pickNo: 5, franchiseId: ids[2], reason: "passed" }] });
  await ev("rounds_added", { rounds: 3 });

  const out = await loadDraftTvBoard(db, draft.id, NOW);
  assert.ok(out && out.kind === "board");
  assert.deepEqual(out.teams.map((t) => t.color), [FRANCHISE_PALETTE[0], FRANCHISE_PALETTE[1], FRANCHISE_PALETTE[2]], "draft positions 1, 2, 3");
  assert.equal(out.teams.find((t) => t.id === ids[0])?.manager, "Niko");
  assert.deepEqual([out.draft.room?.reveal, out.draft.room?.tv, out.draft.room?.source], ["instant", "needs", "phones"]);
  assert.deepEqual(out.draft.passedOut, [ids[2]]);
  assert.deepEqual(out.draft.skipped?.map((s) => [s.pickNo, s.reason]), [[2, "pass"], [3, "full"]]);
  assert.equal(out.draft.baseRounds, 2);
  const p1 = out.selections[0];
  assert.deepEqual([p1.slot, p1.phone, p1.by], ["MiLB", true, "user"], "a manager's own pick in an offline draft came from his phone");
});

test("Draft Room Settings: a save keeps the other choices; a bad choice is refused; Show Last Pick Again stamps the newest pick", async () => {
  resetSchemaProbe();
  const { db: raw } = await createTestDb();
  const db = raw as any;
  const [league] = await db.insert(hostedLeagues).values({ name: "Room League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "tv-stage-2", state: "drafting", settings: {} }).returning();
  const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Team", userId: null, claimToken: "tvs-room", draftPosition: 1 }).returning();
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "offline", status: "active", rounds: 2, pickClockSeconds: 3600, draftOrder: [f.id], poolFilter: { kind: "custom", playerIds: ["p1"], options: { untilFull: true } } }).returning();
  assert.deepEqual(await saveRoomSettings(db, draft.id, { reveal: "off" }), { source: "phones", phonePicks: "straight", reveal: "off", tv: "auto", replay: null });
  assert.equal((await saveRoomSettings(db, draft.id, { tv: "best" })).reveal, "off", "the earlier choice stays");
  await assert.rejects(saveRoomSettings(db, draft.id, { tv: "loud" }), (e: any) => e instanceof DraftEngineError && e.code === "bad_settings");
  await assert.rejects(replayLastPick(db, draft.id, NOW), (e: any) => e.code === "no_pick");
  await db.insert(hostedDraftSelections).values({ draftId: draft.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: f.id, playerId: "p1", madeBy: "commissioner" });
  assert.deepEqual(await replayLastPick(db, draft.id, NOW), { pickNo: 1 });
  const [row] = await db.select().from(hostedDrafts);
  assert.deepEqual(row.poolFilter.options.room, { reveal: "off", tv: "best", replay: { pickNo: 1, at: NOW } });
  assert.equal(row.poolFilter.options.untilFull, true, "the draft's other options are kept");
});
