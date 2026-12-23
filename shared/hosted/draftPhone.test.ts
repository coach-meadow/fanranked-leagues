/** A manager's phone in a draft held in a room: what it shows in each state. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { franchiseForPick } from "./draftMath";
import { roomSettingsOf } from "./draftRoomSettings";
import type { DraftTvBoardData } from "./draftTvBoard";
import { bestForMe, openSpotsLine, phoneView, sendLabel, spotsForPlayer, type DraftPhoneRead } from "./draftPhone";

const TEAMS = ["A", "B", "C"].map((id) => ({ id, name: `Team ${id}`, manager: `Mgr ${id}` }));
const ORDER = TEAMS.map((t) => t.id);
const slots = Array.from({ length: 9 }, (_, i) => { const o = franchiseForPick(i + 1, ORDER, false, "snake"); return { pickNo: i + 1, originalId: o, ownerId: o }; });

function read(over: Partial<DraftTvBoardData["draft"]> = {}, extra: Partial<DraftPhoneRead> = {}, room = {}): DraftPhoneRead {
  const board: DraftTvBoardData = {
    kind: "board", league: { name: "SCV", seasonYear: 2027, kind: "dynasty" },
    draft: { id: "d", type: "startup", mode: "offline", status: "active", rounds: 3, currentPickNo: 2, deadline: null, scheduledAt: null, room: roomSettingsOf(room), ...over },
    teams: TEAMS, slots, selections: [{ pickNo: 1, franchiseId: "A", name: "Bobby Witt Jr.", positions: ["SS"], mlb: "KC", keeper: false, at: 1 }],
    bestValue: null, serverNow: 0,
    needs: [{ franchiseId: "C", open: [{ key: "C", n: 1 }, { key: "OF", n: 2 }], minors: 2 }],
    best: [{ id: "1", name: "Cal Raleigh", positions: ["C"], mlb: "SEA", prospect: false }, { id: "2", name: "Aaron Judge", positions: ["OF"], mlb: "NYY", prospect: false }, { id: "3", name: "Pete Alonso", positions: ["1B"], mlb: "NYM", prospect: false }],
  };
  return { board, mine: "C", pending: null, placeInSlot: true, passEnds: true, ...extra };
}

test("waiting: the team on the clock, your next pick and how far away, your open spots, the best for you", () => {
  const v = phoneView(read());
  assert.equal(v.mode, "wait");
  assert.equal(v.head, "Draft Room · Pick 1.02");
  assert.equal(v.team, "Team C · Mgr C");
  assert.deepEqual([v.clockKicker, v.clockTeam], ["On the Clock Now · Pick 1.02", "Team B · Mgr B"]);
  assert.equal(v.next, "Pick 1.03 · 1 pick away");
  assert.equal(v.open, "C · OF ×2 · MiLB ×2 (optional)");
  assert.deepEqual(bestForMe(read()).map((b) => b.name), ["Cal Raleigh", "Aaron Judge"], "a first baseman fits no open spot");
  assert.equal(phoneView(read({ currentPickNo: 1 }, { board: { ...read().board, selections: [] } })).next, "Pick 1.03 · 2 picks away");
});

test("on the clock: the pick screen; the spots a player fits, MiLB optional for a prospect; the Send words", () => {
  const r = read({ currentPickNo: 3 }, { board: { ...read().board, selections: [...read().board.selections, { pickNo: 2, franchiseId: "B", name: "X Y", positions: ["P"], mlb: null, keeper: false, at: 2 }] } });
  assert.equal(phoneView(r).mode, "pick");
  assert.deepEqual(spotsForPlayer({ positions: ["C", "1B"], prospect: true }, { spots: ["C", "OF", "OF"], minors: 2 }), ["C", "MiLB"]);
  assert.equal(openSpotsLine({ spots: [], minors: 0 }), "Roster full");
  assert.equal(sendLabel(r, "Raleigh", "C"), "Send Pick: Raleigh to C");
  assert.equal(sendLabel(read({}, {}, { phonePicks: "approve" }), "Raleigh", null), "Send to Commissioner: Raleigh");
  assert.equal(sendLabel(r, null, null), "Choose a Player");
});

test("messages: commissioner only, paused, pick sent, out of the draft, complete", () => {
  const onClock = (over = {}, extra = {}, room = {}) => phoneView(read({ currentPickNo: 3, ...over }, { ...extra, board: { ...read({ currentPickNo: 3, ...over }, {}, room).board, selections: [...read().board.selections, { pickNo: 2, franchiseId: "B", name: "X Y", positions: ["P"], mlb: null, keeper: false, at: 2 }] } }, room));
  assert.equal(onClock({}, {}, { source: "commish" }).msg, "This draft takes picks from the commissioner only. Call out your pick in the room.");
  assert.equal(onClock({ status: "paused" }).msgTitle, "Draft Paused");
  assert.deepEqual([onClock({}, { pending: { pickNo: 3, franchiseId: "C", player: "Cal Raleigh" } }).msgTitle, onClock({}, { pending: { pickNo: 3, franchiseId: "C", player: "Cal Raleigh" } }).msg], ["Pick Sent", "Cal Raleigh. Waiting for the commissioner to OK it."]);
  const out = phoneView(read({ passedOut: ["C"], skipped: [{ pickNo: 3, franchiseId: "C", reason: "pass", at: 1 }], currentPickNo: 4 }));
  assert.deepEqual([out.msgTitle, out.msg], ["You Are Out of the Draft", "You passed at pick 1.03. The commissioner can put you back in."]);
  assert.equal(phoneView(read({ status: "complete" })).msgTitle, "Draft Complete");
  assert.match(phoneView(read({}, {}, { source: "commish" })).waitNote, /commissioner only/);
});
