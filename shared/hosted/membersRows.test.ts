import { test } from "node:test";
import assert from "node:assert/strict";
import { activityOf, buildMemberRows, distinctManagers, memberHealth, seatActions, seatsLine, sortNote, teamInitials } from "./membersRows";

const F = [
  { id: "a", name: "Big Poppi Only Pulls", userId: "u1", manager: "Chad Slipka", joinedAt: "2026-09-20T10:00:00Z" },
  { id: "b", name: "Team 2", userId: null, manager: null, joinedAt: "2026-09-20T09:00:00Z" },
  { id: "c", name: "T2theG", userId: "u9", manager: "Todd Gerhard", joinedAt: "2026-09-19T10:00:00Z" },
  { id: "d", name: "The Duke", userId: "u4", manager: "Mike Dugan", joinedAt: "2026-09-21T10:00:00Z" },
];

test("teamInitials: two letters from the team name, punctuation skipped", () => {
  assert.equal(teamInitials("Big Poppi Only Pulls"), "BP");
  assert.equal(teamInitials("Mrnak"), "M");
  assert.equal(teamInitials("the 'Duke'"), "TD");
  assert.equal(teamInitials(""), "");
  assert.equal(teamInitials("Ángeles Unidos"), "ÁU");
  assert.equal(teamInitials("東京 Giants"), "東G");
  assert.deepEqual(["Team 1", "Team 10", "Team 12", "Team 2026"].map(teamInitials), ["T1", "T10", "T12", "T2"]);
});

test("buildMemberRows: no draft in a draft league keeps seat order (draft_position), open seats in place", () => {
  const rows = buildMemberRows({ franchises: F });
  assert.deepEqual(rows.map((r) => r.id), ["a", "b", "c", "d"]);
  assert.deepEqual(rows.map((r) => r.n), [1, 2, 3, 4]);
  assert.ok(rows.every((r) => r.pick === null));
});

test("buildMemberRows: a pick pool sorts by join date, open seats last, # is join order and no pick", () => {
  const rows = buildMemberRows({ franchises: F, fallback: "join" });
  assert.deepEqual(rows.map((r) => r.id), ["c", "a", "d", "b"]);
  assert.deepEqual(rows.map((r) => r.n), [1, 2, 3, 4]);
  assert.ok(rows.every((r) => r.pick === null));
});

test("buildMemberRows: a scheduled draft sorts by draft order, # and Pick are the slot", () => {
  const rows = buildMemberRows({ franchises: F, draftOrder: ["d", "b", "a", "c"] });
  assert.deepEqual(rows.map((r) => r.id), ["d", "b", "a", "c"]);
  assert.deepEqual(rows.map((r) => r.n), [1, 2, 3, 4]);
  assert.deepEqual(rows.map((r) => r.pick), ["Pick 1", "Pick 2", "Pick 3", "Pick 4"]);
});

test("buildMemberRows: a team missing from the draft order follows it, with no pick", () => {
  const rows = buildMemberRows({ franchises: F, draftOrder: ["d", "a", "ghost"], fallback: "join" });
  assert.deepEqual(rows.map((r) => r.id), ["d", "a", "c", "b"]);
  assert.deepEqual(rows.map((r) => r.pick), ["Pick 1", "Pick 2", null, null]);
  assert.deepEqual(rows.map((r) => r.n), [1, 2, 3, 4]);
});

test("buildMemberRows: role chips, You, and the open seat", () => {
  const rows = buildMemberRows({ franchises: F, commissionerUserId: "u9", coCommissioners: ["u4"], myFranchiseIds: ["c", null] });
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by.c.role, "Commissioner");
  assert.equal(by.c.you, true);
  assert.equal(by.d.role, "Co-Commissioner");
  assert.equal(by.a.role, null);
  assert.equal(by.a.you, false);
  assert.equal(by.b.open, true);
  assert.equal(by.b.team, "Open team");
  assert.equal(by.b.manager, null);
  assert.equal(by.b.initials, "");
  assert.equal(by.a.initials, "BP");
  assert.equal(by.a.manager, "Chad Slipka");
});

test("buildMemberRows: a missing join date falls back to the meta order (draft_position)", () => {
  const rows = buildMemberRows({ franchises: [
    { id: "x", name: "X", userId: "u1" },
    { id: "y", name: "Y", userId: "u2" },
    { id: "z", name: "Z", userId: "u3", joinedAt: "2026-09-01T00:00:00Z" },
  ], fallback: "join" });
  assert.deepEqual(rows.map((r) => r.id), ["z", "x", "y"]);
});

test("seatsLine", () => {
  assert.equal(seatsLine(F), "3 of 4 teams claimed");
  assert.equal(seatsLine([{ userId: "u" }]), "1 of 1 team claimed");
});

test("sortNote says the rule that applies", () => {
  assert.equal(sortNote(true), "Rows sort by draft order once the draft is scheduled, else by seat order.");
  assert.equal(sortNote(false), "Rows sort by join date.");
});

test("distinctManagers: one person with two teams counts once, open seats not at all", () => {
  assert.equal(distinctManagers([{ userId: "u1" }, { userId: "u1" }, { userId: "u2" }, { userId: null }]), 2);
});

test("activity: inside a week, inside a month, older, never", () => {
  const now = Date.parse("2026-10-03T12:00:00Z");
  assert.equal(activityOf("2026-10-03T09:00:00Z", now), "week");
  assert.equal(activityOf("2026-09-26T12:00:00Z", now), "week");
  assert.equal(activityOf("2026-09-21T12:00:00Z", now), "month");
  assert.equal(activityOf("2026-08-01T12:00:00Z", now), "older");
  assert.equal(activityOf(null, now), "never");
  assert.equal(activityOf("garbage", now), "never");
});

test("member health: claimed split into active and quiet, open seats, keepers set only in keeper leagues", () => {
  const now = Date.parse("2026-10-03T12:00:00Z");
  const seats = [
    { userId: "jd", lastActiveAt: "2026-10-03T11:58:00Z", keepersKept: 3 },
    { userId: "ben", lastActiveAt: "2026-10-03T09:00:00Z", keepersKept: 0 },
    { userId: "dj", lastActiveAt: "2026-09-21T12:00:00Z" },
    { userId: null }, { userId: null },
  ];
  assert.deepEqual(memberHealth(seats, true, now), { total: 5, claimed: 3, active: 2, quiet: 1, open: 2, keepersSet: 1 });
  assert.equal(memberHealth(seats, false, now).keepersSet, null);
});

test("seatActions: the owner hands over and names co-commissioners; a co-commissioner steps down from their own row", () => {
  const base = { commissionerUserId: "boss", coCommissioners: ["co1"], viewerUserId: "boss", isOwner: true };
  assert.deepEqual(seatActions({ ...base, seatUserId: null }), [], "an open seat has no menu");
  assert.deepEqual(seatActions({ ...base, seatUserId: "boss" }), [], "nothing on the owner's own seat");
  assert.deepEqual(seatActions({ ...base, seatUserId: "u2" }).map((a) => a.label), ["Make Commissioner", "Make Co-Commissioner", "Open the Team", "Remove From the League"]);
  assert.deepEqual(seatActions({ ...base, seatUserId: "co1" }).map((a) => a.key), ["makeCommissioner", "coCommissioner", "openTeam", "remove"]);
  assert.equal(seatActions({ ...base, seatUserId: "co1" })[1].label, "Remove Co-Commissioner");
  assert.equal(seatActions({ ...base, seatUserId: "u2" })[2].rule, true, "a divider above Open the Team after the owner's items");
  const co = { ...base, viewerUserId: "co1", isOwner: false };
  assert.deepEqual(seatActions({ ...co, seatUserId: "co1" }).map((a) => a.key), ["stepDown", "openTeam", "remove"]);
  assert.deepEqual(seatActions({ ...co, seatUserId: "u2" }), [{ key: "openTeam", label: "Open the Team", confirm: true }, { key: "remove", label: "Remove From the League", danger: true, confirm: true }]);
});
