/** Room Chat's feed: picks merged with messages and the room's moments, and notes only from real data. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { liveBoardState, type LiveBoardInput } from "./liveDraftState";
import { buildRoomFeed, filterFeed, initialsOf, latestPickTarget, type FeedItem, type FeedPick, type RoomFeedInput } from "./roomFeed";

// Two teams, snake: 1.01 Aces, 1.02 Bats, 2.01 Bats, 2.02 Aces, 3.01 Aces, 3.02 Bats. The viewer runs Aces.
const order = ["fa", "fb"];
const franchises = [{ id: "fa", name: "Aces", userId: "u-a" }, { id: "fb", name: "Bats", userId: "u-b" }];
const config = { mode: "startup", sport: "baseball", teams: 2, rounds: 3, order: "snake", userTeams: [0], slots: { BN: 3 }, seed: 1, teamNames: ["Aces", "Bats"] } as LiveBoardInput["config"];
const POS: Record<string, string[]> = { c1: ["C"], c2: ["C"], c3: ["C"], c4: ["C"], o1: ["OF"], o2: ["OF"], s1: ["SP"], s2: ["SP"] };
const pool = Object.entries(POS).map(([id, positions], i) => ({ id, rank: i + 1, name: `Player ${id.toUpperCase()}`, positions, team: id === "c1" ? "KC" : undefined }));
const T0 = Date.parse("2026-11-01T20:00:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const sel = (pickNo: number, franchiseId: string, playerId: string, min: number, madeBy = "user") =>
  ({ id: `00000000-0000-4000-8000-00000000000${pickNo}`, pickNo, round: Math.ceil(pickNo / 2), slotInRound: ((pickNo - 1) % 2) + 1, franchiseId, playerId, madeBy, createdAt: at(min) });

function feed(selections: ReturnType<typeof sel>[], over: Partial<RoomFeedInput> = {}, currentPickNo: number | null = selections.length + 1): FeedItem[] {
  const board = liveBoardState({ config, order, selections, currentPickNo, complete: false, pool, known: () => undefined, fallbackPosition: "UTIL" });
  return buildRoomFeed({
    board, selections, franchises, order, managers: new Map([["fa", "Jordan"], ["fb", "Mike"]]), myIds: ["fa"],
    messages: [], roomLog: [], joins: [], status: "active", onClock: currentPickNo ? { franchiseId: currentPickNo % 4 === 0 || currentPickNo % 4 === 1 ? "fa" : "fb", pickNo: currentPickNo } : null,
    fills: null, reactions: null, me: "u-a", ...over,
  });
}
const picks = (items: FeedItem[]) => items.filter((it): it is FeedPick => it.kind === "pick");
const line = (it: FeedItem) => it.kind === "pick" ? `pick ${it.label} ${it.team} took ${it.player}` : it.kind === "message" ? `msg ${it.name}: ${it.text}` : `-- ${it.text}`;

test("picks, messages and the room's lines merge by time, newest last", () => {
  const items = feed([sel(1, "fa", "c1", 1), sel(2, "fb", "o1", 3), sel(3, "fb", "s1", 5)], {
    messages: [
      { id: "m1", userId: "u-b", body: "Catchers are thin", createdAt: at(2) },
      { id: "m2", userId: "u-a", body: "Had to", at: at(4) },
      { id: "m3", userId: "u-b", body: "Clock is running", createdAt: at(6) },
    ],
    roomLog: [{ seq: 9, type: "paused", at: at(4.5) }, { seq: 10, type: "resumed", at: at(4.7) }],
    joins: [{ franchiseId: "fb", at: T0 + 30_000 }],
  });
  assert.deepEqual(items.map(line), [
    "-- Mike From Bats Joined",
    "-- Round 1",
    "pick 1.01 You took Player C1",
    "msg Mike: Catchers are thin",
    "pick 1.02 Bats took Player O1",
    "msg Jordan: Had to",
    "-- Draft Paused",
    "-- Draft Resumed",
    "-- Round 2",
    "pick 2.01 Bats took Player S1",
    "msg Mike: Clock is running",
    "-- You're on the Clock · 2.02",
  ]);
  const ps = picks(items);
  assert.deepEqual(ps.map((p) => p.latest), [false, false, true], "only the newest pick is the latest");
  assert.deepEqual(ps.map((p) => p.mine), [true, false, false]);
  assert.equal(latestPickTarget(items)?.id, ps[2].target?.id);
  const m = items.find((it) => it.kind === "message" && it.text === "Catchers are thin");
  assert.equal(m?.kind === "message" && `${m.name} · ${m.team} · ${m.initials} · ${m.color}`, "Mike · Bats · MI · 1");
});

test("another team on the clock reads in navy without the pick; a finished draft ends on Draft Complete", () => {
  const busy = feed([sel(1, "fa", "c1", 1)]);
  const clock = busy[busy.length - 1];
  assert.deepEqual(clock.kind === "divider" && [clock.text, clock.tone], ["Bats Is on the Clock", "navy"]);
  const done = feed([sel(1, "fa", "c1", 1)], { status: "complete", onClock: null }, null);
  assert.equal(line(done[done.length - 1]), "-- Draft Complete");
  const paused = feed([sel(1, "fa", "c1", 1)], { status: "paused" });
  assert.ok(!paused.some((it) => it.key === "d:clock"), "no clock line while paused");
  const before = feed([], { status: "scheduled", onClock: null }, null);
  assert.deepEqual(before, [], "nothing before the first pick or message");
});

test("notes come only from data the room has: no roster shape, no Fills; a lone pick, no note", () => {
  const ps = picks(feed([sel(1, "fa", "c1", 1), sel(2, "fb", "o1", 2)]));
  assert.deepEqual(ps.map((p) => p.note), [null, null]);
});

test("your own pick in a startup draft with a roster shape says the slot it fills, bench once the slot is taken", () => {
  const fills = { slots: { C: 1, OF: 1, BN: 2 }, custom: [] };
  // Aces: 1.01 C, 2.02 OF, 3.01 C (the bench). Bats' picks never get a Fills note.
  const ps = picks(feed([sel(1, "fa", "c1", 1), sel(2, "fb", "o1", 2), sel(3, "fb", "s1", 3), sel(4, "fa", "o2", 4), sel(5, "fa", "c2", 5)], { fills }));
  assert.deepEqual(ps.map((p) => p.note && `${p.note.text} (${p.note.tone})`), [
    "Fills C (mine)",
    null,
    "Back-to-back picks for Bats (plain)",
    "Fills OF (mine)",
    "Fills BN (mine)",
  ]);
});

test("a positional run reads by the room's run rule: the third straight catcher, not the second", () => {
  const ps = picks(feed([sel(1, "fa", "c1", 1), sel(2, "fb", "c2", 2), sel(3, "fb", "c3", 3), sel(4, "fa", "c4", 4)]));
  assert.deepEqual(ps.map((p) => p.note && `${p.note.text} (${p.note.tone})`), [
    null,
    null,
    "Catcher run · 3 straight (run)",
    "Catcher run · 4 straight (run)",
  ]);
});

test("back-to-back picks at the turn; a passed pick in between is not back to back", () => {
  const turn = picks(feed([sel(1, "fa", "o1", 1), sel(2, "fb", "c1", 2), sel(3, "fb", "s1", 3), sel(4, "fa", "o2", 4), sel(5, "fa", "s2", 5)]));
  assert.deepEqual(turn.map((p) => p.note?.text ?? null), [null, null, "Back-to-back picks for Bats", null, "Back-to-back picks for you"]);
  // Pick 2 passed (no selection): Bats' 2.01 follows a pass, not its own pick.
  const passed = picks(feed([sel(1, "fa", "o1", 1), sel(3, "fb", "s1", 3)], {}, 4));
  assert.deepEqual(passed.map((p) => [p.label, p.note]), [["1.01", null], ["2.01", null]]);
});

test("picks keep draft order: a keeper seeded at the start shows when the draft reaches it", () => {
  const items = feed([sel(1, "fa", "o1", 1), sel(2, "fb", "s1", 2), sel(3, "fb", "c1", 0, "keeper")], {
    messages: [{ id: "m1", userId: "u-a", body: "Early", createdAt: at(1.5) }],
  });
  // The keeper's own time is the start; it takes the time of the pick before it, and its round's line stays between them.
  assert.deepEqual(items.map(line), [
    "-- Round 1", "pick 1.01 You took Player O1", "msg Jordan: Early", "pick 1.02 Bats took Player S1",
    "-- Round 2", "pick 2.01 Bats took Player C1", "-- You're on the Clock · 2.02",
  ]);
});

test("reactions: none while off; chips in the set's order with yours marked once on", () => {
  const s = [sel(1, "fa", "c1", 1)];
  const msg = { id: "11111111-1111-4111-8111-111111111111", userId: "u-b", body: "Nice", createdAt: at(2) };
  const off = feed(s, { messages: [msg] });
  assert.ok(off.every((it) => it.kind === "divider" || it.reactions.length === 0));
  const on = feed(s, {
    messages: [msg],
    reactions: { [`pick:${s[0].id}`]: { "\u{1F62C}": ["u-b"], "\u{1F525}": ["u-a", "u-b"] }, [`message:${msg.id}`]: { "\u{1F602}": ["u-a"] } },
  });
  const p = picks(on)[0];
  assert.deepEqual(p.reactions, [{ emoji: "\u{1F525}", count: 2, mine: true }, { emoji: "\u{1F62C}", count: 1, mine: false }]);
  assert.deepEqual(p.target, { kind: "pick", id: s[0].id });
  const m = on.find((it) => it.kind === "message");
  assert.deepEqual(m?.kind === "message" && m.reactions, [{ emoji: "\u{1F602}", count: 1, mine: true }]);
});

test("who wrote it: Fantasy Baseball Leagues's lines, a manager with no name shows the team, the commissioner without a team", () => {
  const items = feed([], {
    managers: new Map([["fa", null], ["fb", "Mike"]]),
    messages: [
      { id: "a", userId: "system", displayName: "Fantasy Baseball Leagues", body: "Draft started with 2 teams.", createdAt: at(0) },
      { id: "b", userId: "u-a", body: "Hello", createdAt: at(1) },
      { id: "c", userId: "commish", displayName: "Commissioner", body: "Five minutes", createdAt: at(2) },
    ],
    onClock: null,
  }, null);
  assert.deepEqual(items.map((it) => it.kind === "message" && [it.name, it.team, it.initials, it.color, it.system]), [
    ["Fantasy Baseball Leagues", null, "FR", -1, true],
    ["Aces", null, "AC", 0, false],
    ["Commissioner", null, "CO", 2, false],
  ]);
});

test("the All / Chat / Picks switch", () => {
  const items = feed([sel(1, "fa", "c1", 1)], {
    messages: [{ id: "m1", userId: "u-b", body: "Hi", createdAt: at(2) }],
    roomLog: [{ seq: 3, type: "paused", at: at(3) }],
    joins: [{ franchiseId: "fb", at: T0 }],
  });
  assert.equal(filterFeed(items, "all").length, items.length);
  assert.deepEqual(filterFeed(items, "chat").map(line), ["msg Mike: Hi"]);
  assert.deepEqual(filterFeed(items, "picks").map(line), ["-- Round 1", "pick 1.01 You took Player C1", "-- Bats Is on the Clock"]);
});

test("initials", () => {
  assert.equal(initialsOf("Mike"), "MI");
  assert.equal(initialsOf("Dana Ruiz"), "DR");
  assert.equal(initialsOf("  #1 Sluggers "), "1S");
  assert.equal(initialsOf(""), "?");
});

test("a pick carries the player's club for his tag; none on file reads null", () => {
  const [known, unknown] = picks(feed([sel(1, "fa", "c1", 1), sel(2, "fb", "o1", 3)]));
  assert.equal(known.club, "KC");
  assert.equal(unknown.club, null);
});
