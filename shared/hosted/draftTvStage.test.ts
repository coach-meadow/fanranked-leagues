/**
 * The TV board's stage: the board in pick order with each team's soft colors, the
 * clock card's states, the rail, and The Pick Is In (suspense keeps a pick hidden; Right Away and Off).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { franchiseForPick } from "./draftMath";
import { franchiseSoftColors } from "./franchiseColors";
import { roomSettingsOf } from "./draftRoomSettings";
import type { DraftTvBoardData, TvSelection, TvSlot } from "./draftTvBoard";
import {
  announcePhase, announceView, clockCard, headerStatus, justPicked, lastNameSize, newAnnouncements, railPanels, scheduleQueue, splitPlayerName, stageBoard,
  stageView, upNext, GREEN, NAVY, ORANGE, RED, SHOW_MS, SUSPENSE_MS,
} from "./draftTvStage";

const COLORS = ["#2563EB", "#FACC15", "#16A34A", "#DC2626"];
const TEAMS = ["A", "B", "C", "D"].map((id, i) => ({ id, name: `Team ${id}`, manager: `Mgr ${id}`, color: COLORS[i] }));
const ORDER = TEAMS.map((t) => t.id);
const NOW = 1_000_000;
function slots(rounds: number, traded: Record<number, string> = {}): TvSlot[] {
  return Array.from({ length: rounds * ORDER.length }, (_, i) => {
    const originalId = franchiseForPick(i + 1, ORDER, false, "snake");
    return { pickNo: i + 1, originalId, ownerId: traded[i + 1] ?? originalId };
  });
}
const sel = (pickNo: number, franchiseId: string, name: string, extra: Partial<TvSelection> = {}): TvSelection =>
  ({ pickNo, franchiseId, name, positions: ["SS"], mlb: "KC", keeper: false, at: NOW - 60_000 + pickNo, ...extra });

function data(over: Partial<DraftTvBoardData["draft"]> = {}, sels: TvSelection[] = [sel(1, "A", "Bobby Witt Jr.", { slot: "SS" }), sel(2, "B", "Cam Smith", { slot: "MiLB", phone: true, by: "user" })]): DraftTvBoardData {
  return {
    kind: "board",
    league: { name: "SCV Dynasty", seasonYear: 2027, kind: "dynasty" },
    draft: { id: "d1", type: "startup", mode: "offline", status: "active", rounds: 3, currentPickNo: 3, deadline: null, scheduledAt: null, room: roomSettingsOf(null), ...over },
    teams: TEAMS,
    slots: slots(3, { 6: "A" }),
    selections: sels,
    bestValue: null,
    serverNow: NOW,
  };
}

test("names: a suffix stays with the last name; long last names get smaller", () => {
  assert.deepEqual(splitPlayerName("Eric Booth Jr."), { first: "Eric", last: "Booth Jr." });
  assert.deepEqual(splitPlayerName("Cam Smith"), { first: "Cam", last: "Smith" });
  assert.ok(lastNameSize("Smith") > lastNameSize("Cholowsky"));
  assert.equal(lastNameSize("Ng"), 34, "capped at 34");
});

test("board: each round in pick order, made picks with their spot, the clock and the next pick", () => {
  const b = stageBoard(data());
  // Snake: round 2 reads 2.01 to 2.04 left to right, and 2.01 is Team D's pick.
  assert.deepEqual(b.rows[1].cells.map((c) => c.label), ["2.01", "2.02", "2.03", "2.04"]);
  assert.equal(b.rows[1].cells[0].ownerId, "D");
  const witt = b.byPick.get(1)!;
  assert.equal(witt.kind, "pick");
  assert.equal(witt.big, "Witt Jr.");
  assert.equal(witt.small, "Team A");
  assert.deepEqual([witt.chip, witt.chipKind], ["SS", "slot"]);
  assert.deepEqual([b.byPick.get(2)!.chip, b.byPick.get(2)!.chipKind], ["MiLB", "milb"]);
  assert.equal(b.clock?.pickNo, 3);
  assert.deepEqual([b.byPick.get(3)!.kind, b.byPick.get(3)!.chip], ["clock", "On Clock"]);
  assert.deepEqual([b.byPick.get(4)!.kind, b.byPick.get(4)!.chip], ["next", "Next"]);
  // A coming pick shows the team that holds it and its manager; 2.02 (pick 6) was traded to Team A.
  const traded = b.byPick.get(6)!;
  assert.deepEqual([traded.ownerId, traded.originalId, traded.traded, traded.big, traded.small], ["A", "C", true, "Team A", "Mgr A"]);
  assert.equal(b.made, 2);
  assert.equal(b.total, 12);
});

test("board: a pass, a team out for the rest of the draft, a full team's skipped pick, and a paused clock", () => {
  const d = data({ currentPickNo: 5, status: "paused", passedOut: ["C"], skipped: [{ pickNo: 3, franchiseId: "C", reason: "pass", at: NOW - 5000 }, { pickNo: 4, franchiseId: "D", reason: "full", at: NOW - 4000 }] });
  const b = stageBoard(d);
  assert.deepEqual([b.byPick.get(3)!.kind, b.byPick.get(3)!.big], ["pass", "Passed"]);
  assert.deepEqual([b.byPick.get(4)!.kind, b.byPick.get(4)!.small], ["full", "Full, skipped"]);
  // Team C's later pick (3.03) is out.
  assert.deepEqual([b.byPick.get(11)!.kind, b.byPick.get(11)!.small], ["out", "Out, passed"]);
  assert.equal(b.clock?.pickNo, 5);
  assert.equal(b.byPick.get(5)!.chip, "Paused");
  assert.equal(headerStatus(d, b).status, "Paused");
  const card = clockCard(d, b, NOW);
  assert.deepEqual([card.big, card.band], ["Paused", ORANGE]);
  assert.match(railPanels(d, b).find((p) => p.key === "notes")!.rows.find((r) => r.a === "Teams out")!.b, /Team C/);
  // Just Picked lists the pass with the picks, newest first.
  const jp = justPicked(d, b, null, 3);
  assert.deepEqual(jp.map((x) => x.kind), ["pass", "pick", "pick"]);
});

test("clock card: offline counts since the last pick in green; live turns red at 15 seconds; before the start is navy", () => {
  const off = data();
  const card = clockCard(off, stageBoard(off), NOW);
  assert.equal(card.band, GREEN);
  assert.equal(card.big, "0:59", "since pick 2 went in");
  assert.equal(card.via, "Manager: Mgr C");
  assert.deepEqual(card.soft, franchiseSoftColors(COLORS[2]), "the team on the clock's soft wash");
  const live = data({ mode: "live", deadline: new Date(NOW + 12_000).toISOString() });
  assert.deepEqual([clockCard(live, stageBoard(live), NOW).big, clockCard(live, stageBoard(live), NOW).band], ["0:12", RED]);
  const lots = data({ mode: "live", deadline: new Date(NOW + 70_000).toISOString() });
  assert.equal(clockCard(lots, stageBoard(lots), NOW).band, GREEN);
  const before = data({ status: "scheduled", currentPickNo: null, scheduledAt: "2027-03-08T00:00:00Z", timezone: "America/New_York" }, []);
  const c = clockCard(before, stageBoard(before), NOW);
  assert.deepEqual([c.label.startsWith("First Pick"), c.big, c.small, c.band], [true, "7:00 PM", "Sun, Mar 7 · Eastern", NAVY]);
  assert.equal(headerStatus(before, stageBoard(before)).status, "Starts Sun, Mar 7 · 7:00 PM ET");
});

test("up next: the coming picks with their holders, via a traded pick", () => {
  const b = stageBoard(data());
  const next = upNext(b, 4);
  assert.deepEqual(next.map((n) => [n.cell.label, n.note]), [["1.04", "next"], ["2.01", "2 away"], ["2.02", "3 away"], ["2.03", "4 away"]]);
  assert.equal(next[2].cell.traded, true);
});

test("until rosters are full: rounds past the first ones say If needed, and the count is about", () => {
  const d = data({ baseRounds: 2 });
  const b = stageBoard(d);
  assert.deepEqual(b.rows.map((r) => r.ifNeeded), [false, false, true]);
  assert.match(headerStatus(d, b).line, /of about 12 picks in · Until Rosters Are Full/);
});

test("until rosters are full: a team's picks past its open spots show as skipped, and the count adds the spots no round reaches yet", () => {
  const open = (id: string, n: number) => ({ franchiseId: id, open: n ? [{ key: "BN", n }] : [], minors: 2 });
  const d = { ...data({ baseRounds: 2 }), needs: [open("A", 1), open("B", 0), open("C", 5), open("D", 2)] };
  const b = stageBoard(d);
  assert.deepEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((pn) => b.byPick.get(pn)!.kind), ["clock", "next", "open", "open", "full", "full", "full", "full", "open", "full"]);
  assert.equal(b.byPick.get(7)!.small, "Full, skipped");
  assert.equal(b.total, 10, "2 made, 5 still on the board, 3 more of Team C's spots in rounds to come");
});

test("the pick is in: suspense hides the pick on the board and in Just Picked, then shows the player", () => {
  const d = data();
  const b = stageBoard(d, { hidden: 2 });
  assert.deepEqual([b.byPick.get(2)!.kind, b.byPick.get(2)!.big, b.byPick.get(2)!.small], ["hidden", "Pick Is In", "Team B"]);
  assert.ok(!justPicked(d, b, 2).some((j) => j.cell.pickNo === 2), "not in Just Picked while hidden");
  const a = { key: "pick:2", kind: "pick" as const, pickNo: 2, startedAt: 0, suspense: true };
  assert.equal(announcePhase(a, 100), "wait");
  assert.equal(announcePhase(a, SUSPENSE_MS + 10), "show");
  assert.equal(announcePhase(a, SUSPENSE_MS + SHOW_MS + 1), null);
  assert.equal(announcePhase({ ...a, suspense: false }, 100), "show");
  const v = announceView(d, stageBoard(d), a)!;
  assert.deepEqual([v.no, v.team, v.first, v.last, v.source], ["Pick 1.02", "Team B", "Cam", "Smith", "Sent from Mgr B’s phone"]);
  assert.deepEqual(v.tags.map((t) => [t.text, t.tone]), [["Sent from Mgr B’s Phone", "navy"], ["SS · KC", "plain"], ["To MiLB", "milb"]]);
});

test("announcements: only fresh picks the TV has not seen; a pass never waits; Off shows none; Show Last Pick Again", () => {
  const d = data({}, [sel(1, "A", "Bobby Witt Jr."), sel(2, "B", "Cam Smith", { at: NOW - 1000 })]);
  const seen = new Set(["pick:1:" + (NOW - 60_000 + 1)]);
  const a = newAnnouncements(d, seen, 5, 0);
  assert.deepEqual(a.map((x) => [x.pickNo, x.suspense]), [[2, true]]);
  const stale = data({}, [sel(2, "B", "Cam Smith", { at: NOW - 60_000 })]);
  assert.deepEqual(newAnnouncements(stale, new Set(), 5, 0), [], "a pick from long ago lands quietly");
  const pass = data({ skipped: [{ pickNo: 3, franchiseId: "C", reason: "pass", at: NOW - 500 }] }, []);
  assert.deepEqual(newAnnouncements(pass, new Set(), 5, 0).map((x) => [x.kind, x.suspense]), [["pass", false]]);
  const off = data({ room: { ...roomSettingsOf(null), reveal: "off" } }, [sel(2, "B", "Cam Smith", { at: NOW - 1000 })]);
  assert.deepEqual(newAnnouncements(off, new Set(), 5, 0), []);
  const instant = data({ room: { ...roomSettingsOf(null), reveal: "instant" } }, [sel(2, "B", "Cam Smith", { at: NOW - 1000 })]);
  assert.equal(newAnnouncements(instant, new Set(), 5, 0)[0].suspense, false);
  const replay = data({ room: { ...roomSettingsOf(null), replay: { pickNo: 1, at: NOW - 200 } } });
  const seenAll = new Set(["pick:1:" + (NOW - 60_000 + 1), "pick:2:" + (NOW - 60_000 + 2)]);
  assert.deepEqual(newAnnouncements(replay, seenAll, 5, 0).map((x) => x.pickNo), [1]);
  assert.deepEqual(newAnnouncements(replay, seenAll, 5, NOW - 200), [], "a replay the TV already showed");
  // Two at once play one after the other.
  const q = scheduleQueue([{ key: "a", kind: "pick", pickNo: 1, startedAt: 0, suspense: true }, { key: "b", kind: "pick", pickNo: 2, startedAt: 0, suspense: false }]);
  assert.equal(q[1].startedAt, SUSPENSE_MS + SHOW_MS);
});

test("pinned views: TV Shows picks the view; one with nothing to show falls back to the board", () => {
  const needs = data({ room: { ...roomSettingsOf(null), tv: "needs" } });
  assert.equal(stageView(needs), "board", "no needs in the feed");
  assert.equal(stageView({ ...needs, needs: [{ franchiseId: "A", open: [{ key: "C", n: 1 }], minors: 2 }] }), "needs");
  assert.equal(stageView({ ...data({ room: { ...roomSettingsOf(null), tv: "best" } }), best: [{ id: "1", name: "X", positions: ["C"], mlb: null, prospect: false }] }), "best");
  const panels = railPanels({ ...data(), needs: [{ franchiseId: "C", open: [{ key: "C", n: 1 }, { key: "BN", n: 3 }], minors: 2 }] }, stageBoard(data()));
  assert.deepEqual(panels[0].rows, [{ a: "C", b: "1 open" }, { a: "BN", b: "3 open" }, { a: "MiLB", b: "2 open (optional)" }]);
  assert.equal(panels[0].title, "Needs: Team C");
});
