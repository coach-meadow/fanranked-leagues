import { test } from "node:test";
import assert from "node:assert/strict";
import { applyDraftEvent, pickMadePayload, poolAfterPick, roomPatchBlock, type PatchableDetail, type PoolBody, type PlayerLookup } from "./draftEventPatch";

const ORDER = ["A", "B", "C", "D"];
const sel = (pickNo: number, playerId: string, franchiseId: string, id = `s${pickNo}`) => ({
  id, draftId: "d1", pickNo, round: Math.ceil(pickNo / 4), slotInRound: ((pickNo - 1) % 4) + 1, franchiseId, playerId,
  madeBy: "user", madeByUserId: null, createdAt: `2027-03-10T16:00:0${pickNo % 10}.000Z`,
});
/** A detail as the route sends it; `over` replaces whole fields (pick rows and owners carry their other columns too). */
const detail = (over: Record<string, any> = {}): PatchableDetail & Record<string, any> => ({
  eventSeq: 10,
  draft: { id: "d1", status: "active", mode: "live", currentPickNo: 3, currentPickDeadline: "2027-03-10T16:01:00.000Z", draftOrder: ORDER, thirdRoundReversal: false, poolFilter: { kind: "universe" } },
  selections: [sel(1, "p1", "A"), sel(2, "p2", "B")],
  onClockFranchiseId: "C",
  myFranchiseIds: ["A"],
  pickOwners: {},
  pickRows: {},
  playersById: { p1: { id: "p1", name: "One", team: "NYY", positions: ["SS"] }, p2: { id: "p2", name: "Two", team: "BOS", positions: ["OF"] } },
  auction: null,
  ...over,
});
const names: PlayerLookup = (id) => (id === "nobody" ? undefined : id === "bare" ? false : { name: `Name ${id}`, team: "SEA", positions: ["C"] });
const made = (pickNo: number, playerId: string, franchiseId: string, extra: any = {}) => ({ seq: 11, type: "pick_made", payload: { ...pickMadePayload({ ...sel(pickNo, playerId, franchiseId), createdAt: new Date(`2027-03-10T16:00:3${pickNo % 10}.000Z`) }), ...extra } });

test("pickMadePayload carries the whole selection row, the time as ISO text", () => {
  const p = pickMadePayload({ id: "x", pickNo: 5, round: 2, slotInRound: 1, franchiseId: "D", playerId: "p9", madeBy: "autopick", madeByUserId: null, createdAt: new Date("2027-03-10T16:00:00.123Z") });
  assert.deepEqual(p, { pickNo: 5, round: 2, slotInRound: 1, franchiseId: "D", playerId: "p9", madeBy: "autopick", id: "x", madeByUserId: null, createdAt: "2027-03-10T16:00:00.123Z" });
});

test("a pick goes on the board in pick order with its name, and a spent pick row is stamped", () => {
  const before = detail({ pickRows: { 3: { pickId: "r3", franchiseId: "C", originalFranchiseId: "C", used: false }, 4: { pickId: "r4", franchiseId: "D", originalFranchiseId: "D", used: false } } });
  const r = applyDraftEvent(before, made(3, "p3", "C"), names);
  assert.ok(r.ok);
  const after = r.detail;
  assert.deepEqual(after.selections.map((s) => s.pickNo), [1, 2, 3]);
  assert.deepEqual(after.selections[2], { id: "s3", draftId: "d1", pickNo: 3, round: 1, slotInRound: 3, franchiseId: "C", playerId: "p3", madeBy: "user", madeByUserId: null, createdAt: "2027-03-10T16:00:33.000Z" });
  assert.deepEqual(after.playersById!.p3, { id: "p3", name: "Name p3", team: "SEA", positions: ["C"] });
  assert.equal((after.pickRows as any)[3].used, true);
  assert.equal((after.pickRows as any)[4], (before.pickRows as any)[4], "other pick rows keep their identity");
  assert.equal(after.draft, before.draft, "the clock waits for clock_started");
  assert.equal(before.selections.length, 2, "the cached copy is not mutated");
  // A pick slotted before a later one (a keeper row already sits at pick 6) keeps the list in order.
  const withKeeper = detail({ selections: [sel(1, "p1", "A"), sel(2, "p2", "B"), { ...sel(6, "k1", "C"), madeBy: "keeper" }] });
  const r2 = applyDraftEvent(withKeeper, made(3, "p3", "C"), names);
  assert.ok(r2.ok);
  assert.deepEqual(r2.detail.selections.map((s) => s.pickNo), [1, 2, 3, 6]);
});

test("a drafted player's club (where a player no MLB club holds plays) rides onto the detail's row; no field without one", () => {
  const college = applyDraftEvent(detail(), made(3, "c1", "C"), () => ({ name: "College Bat", team: "FA", positions: ["SS"], club: "Vanderbilt" }));
  assert.ok(college.ok);
  assert.deepEqual(college.detail.playersById!.c1, { id: "c1", name: "College Bat", team: "FA", positions: ["SS"], club: "Vanderbilt" });
  const plain = applyDraftEvent(detail(), made(3, "p3", "C"), () => ({ name: "Free Agent", team: "FA", positions: ["OF"], club: null }));
  assert.ok(plain.ok);
  assert.deepEqual(plain.detail.playersById!.p3, { id: "p3", name: "Free Agent", team: "FA", positions: ["OF"] });
});

test("the same pick again changes nothing; another player in a filled slot asks for a refetch", () => {
  const before = detail();
  const again = applyDraftEvent(before, { seq: 11, type: "pick_made", payload: pickMadePayload({ ...sel(2, "p2", "B"), createdAt: new Date() }) }, names);
  assert.ok(again.ok);
  assert.equal(again.detail, before);
  const other = applyDraftEvent(before, made(2, "p7", "B", { id: "zz" }), names);
  assert.equal(other.ok, false);
});

test("an older pick event without the selection row, or a player the room cannot name, asks for a refetch", () => {
  const old = { seq: 11, type: "pick_made", payload: { pickNo: 3, round: 1, slotInRound: 3, franchiseId: "C", playerId: "p3", madeBy: "user" } };
  assert.equal(applyDraftEvent(detail(), old, names).ok, false);
  assert.equal(applyDraftEvent(detail(), made(3, "nobody", "C"), names).ok, false);
  // A pool row named by its id has no players row: the detail names nobody for him either.
  const bare = applyDraftEvent(detail(), made(3, "bare", "C"), names);
  assert.ok(bare.ok);
  assert.equal("bare" in bare.detail.playersById!, false);
  assert.equal(bare.detail.selections.length, 3);
});

test("clock_started moves the pick, the deadline and the team on the clock", () => {
  const r = applyDraftEvent(detail(), { seq: 11, type: "clock_started", payload: { pickNo: 4, franchiseId: "D", deadline: "2027-03-10T16:02:00.000Z" } }, names);
  assert.ok(r.ok);
  assert.equal(r.detail.draft.currentPickNo, 4);
  assert.equal(r.detail.draft.currentPickDeadline, "2027-03-10T16:02:00.000Z");
  assert.equal(r.detail.onClockFranchiseId, "D");
  // Snake: pick 5 is D's (round 2 runs backwards).
  assert.ok(applyDraftEvent(detail(), { seq: 11, type: "clock_started", payload: { pickNo: 5, franchiseId: "D", deadline: "x" } }, names).ok);
});

test("a traded pick comes up for its owner; a team the room does not have holding it asks for a refetch", () => {
  const traded = detail({ pickOwners: { 4: { franchiseId: "B", originalFranchiseId: "D" } } });
  assert.ok(applyDraftEvent(traded, { seq: 11, type: "clock_started", payload: { pickNo: 4, franchiseId: "B", deadline: "x" } }, names).ok);
  assert.equal(applyDraftEvent(traded, { seq: 11, type: "clock_started", payload: { pickNo: 4, franchiseId: "D", deadline: "x" } }, names).ok, false);
  // A trade the room never heard about: the pick comes up for someone the snake does not name.
  assert.equal(applyDraftEvent(detail(), { seq: 11, type: "clock_started", payload: { pickNo: 4, franchiseId: "A", deadline: "x" } }, names).ok, false);
});

test("undo takes the pick off and its name with it; the pick row stays spent", () => {
  const before = detail({ pickRows: { 2: { pickId: "r2", franchiseId: "B", originalFranchiseId: "B", used: true } } });
  const r = applyDraftEvent(before, { seq: 11, type: "undo", payload: { pickNo: 2, playerId: "p2", selectionId: "s2", franchiseId: "B" } }, names);
  assert.ok(r.ok);
  assert.deepEqual(r.detail.selections.map((s) => s.pickNo), [1]);
  assert.equal("p2" in r.detail.playersById!, false);
  assert.equal((r.detail.pickRows as any)[2].used, true);
  // Already off: nothing to do. Another player in that slot: refetch.
  const gone = applyDraftEvent(r.detail, { seq: 12, type: "undo", payload: { pickNo: 2, playerId: "p2" } }, names);
  assert.ok(gone.ok);
  assert.equal(gone.detail, r.detail);
  assert.equal(applyDraftEvent(before, { seq: 11, type: "undo", payload: { pickNo: 2, playerId: "p9" } }, names).ok, false);
  assert.equal(applyDraftEvent(before, { seq: 11, type: "undo", payload: { pickNo: 2, playerId: "p2", selectionId: "other" } }, names).ok, false);
  // An older undo without the selection id still matches on the player.
  assert.ok(applyDraftEvent(before, { seq: 11, type: "undo", payload: { pickNo: 2, playerId: "p2", by: "c" } }, names).ok);
});

test("chat and reactions leave the detail as it is; every other event asks for a refetch", () => {
  const d = detail();
  for (const type of ["chat", "reaction", "chat_hidden", "chat_removed"]) {
    const r = applyDraftEvent(d, { seq: 11, type, payload: {} }, names);
    assert.ok(r.ok);
    assert.equal(r.detail, d);
  }
  for (const type of ["seat_reassigned", "settings_changed", "draft_reset", "order_set", "keepers_loaded", "draft_started", "draft_completed", "paused", "resumed", "clock_set", "clock_extended", "auto_draft", "pick_passed", "pick_reassigned", "picks_traded", "nomination_open", "lot_opened", "bid", "something_new"]) {
    assert.equal(applyDraftEvent(d, { seq: 11, type, payload: {} }, names).ok, false, type);
  }
});

test("pick events on a draft the room has paused, complete or not started ask for a refetch", () => {
  for (const status of ["paused", "complete", "scheduled"]) {
    const d = detail({ draft: { ...detail().draft, status } });
    assert.equal(applyDraftEvent(d, made(3, "p3", "C"), names).ok, false, status);
    assert.equal(applyDraftEvent(d, { seq: 11, type: "undo", payload: { pickNo: 2, playerId: "p2" } }, names).ok, false, status);
    assert.equal(applyDraftEvent(d, { seq: 11, type: "clock_started", payload: { pickNo: 3, franchiseId: "C", deadline: "x" } }, names).ok, false, status);
  }
});

test("rooms the patch never covers", () => {
  assert.equal(roomPatchBlock(detail()), null);
  assert.equal(roomPatchBlock(null), "the detail has not loaded");
  assert.match(String(roomPatchBlock(detail({ eventSeq: undefined }))), /event number/);
  assert.match(String(roomPatchBlock(detail({ auction: { format: "auction" } }))), /auction/);
  assert.match(String(roomPatchBlock(detail({ draft: { ...detail().draft, mode: "offline" } }))), /offline/);
  assert.match(String(roomPatchBlock(detail({ myFranchiseIds: ["A", "B"] }))), /several teams/);
  assert.equal(roomPatchBlock(detail({ myFranchiseIds: [] })), null, "a spectator patches");
});

test("poolAfterPick: unsure cases leave the pool to a refetch", () => {
  const pool = { players: [{ id: "a", rank: 1, name: "A" }, { id: "b", rank: 2, name: "B" }], takenCount: 0, pickedTags: {}, pickedRanks: {}, pickedAges: {} };
  const base = { outside: false, myFranchiseId: "A", copies: 1 };
  assert.equal(poolAfterPick(pool, { playerId: "a", franchiseId: "B" }, { ...base, copies: 2 }), null, "copies of each player");
  assert.equal(poolAfterPick(pool, { playerId: "a", franchiseId: "B" }, { ...base, copies: null }), null, "copies unknown");
  assert.equal(poolAfterPick(pool, { playerId: "zz", franchiseId: "B" }, base), null, "not in the rows and not drafted (a scope hides him)");
  const fb = { players: [{ id: "a", rank: 1 }, { id: "b", rank: 2 }], fbTeam: null, takenCount: 0, pickedTags: {} };
  assert.equal(poolAfterPick(fb, { playerId: "a", franchiseId: "A" }, { outside: true, myFranchiseId: "A", copies: 1 }), null, "my own football pick changes my chips");
  assert.equal(poolAfterPick(fb, { playerId: "zz", franchiseId: "B" }, { outside: true, myFranchiseId: "A", copies: 1 }), fb, "a football pool lists everyone left");
});

test("poolAfterPick: a drafted player's market ADP moves to pickedAdp with his rank, as GET /pool sends it", () => {
  const pool: PoolBody = { players: [{ id: "a", rank: 1, name: "A", adp: 3.4 }, { id: "b", rank: 2, name: "B" }], takenCount: 0, pickedTags: {}, pickedRanks: {}, pickedAges: {} };
  const room = { outside: false, myFranchiseId: "A", copies: 1 };
  const after = poolAfterPick(pool, { playerId: "a", franchiseId: "B" }, room)!;
  assert.deepEqual(after.pickedAdp, { a: 3.4 });
  assert.deepEqual(after.pickedRanks, { a: 1 });
  assert.equal("pickedAdp" in poolAfterPick(pool, { playerId: "b", franchiseId: "B" }, room)!, false, "no ADP, no map");
});
