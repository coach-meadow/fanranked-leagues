import { test } from "node:test";
import assert from "node:assert/strict";
import { activityView } from "./activityView";
import { ilClearedLine } from "./rules";

const TEAMS = ["Pay the Tolle", "SPRING it in hER", "Alec Bohm's legal counsel", "Pay"];

test("IL return reads as player news", () => {
  assert.deepEqual(activityView("system", "Braxton Ashcraft is off the injured list. 2 days to activate him before the engine does.", TEAMS),
    { type: "il", player: { name: "Braxton Ashcraft" }, sixty: false });
  assert.deepEqual(activityView("system", "Luis Robert Jr. is off the 60-day injured list. 1 day to activate him before the engine does.", TEAMS),
    { type: "il", player: { name: "Luis Robert Jr." }, sixty: true });
  // The wording since Dec 4 2026 (rules.ts ilClearedLine) reads the same way.
  assert.deepEqual(activityView("system", ilClearedLine("Nick Kurtz", 2, false), TEAMS), { type: "il", player: { name: "Nick Kurtz" }, sixty: false });
  assert.deepEqual(activityView("system", ilClearedLine("Luis Robert Jr.", 1, true), TEAMS), { type: "il", player: { name: "Luis Robert Jr." }, sixty: true });
});

test("commissioner edit splits adds and drops", () => {
  const v = activityView("system", "The commissioner edited Pay the Tolle: added Max Muncy, dropped Max Muncy.", TEAMS);
  assert.deepEqual(v, { type: "move", team: "Pay the Tolle", byCommissioner: true, adds: [{ name: "Max Muncy" }], drops: [{ name: "Max Muncy" }], note: null });
  const retro = activityView("system", "The commissioner edited Pay the Tolle, effective Oct 2: added Max Fried. Finished weeks from that date are re-scored.", TEAMS);
  assert.equal(retro.type === "move" && retro.note, "Effective Oct 2");
});

test("free agent moves use the longest matching team name", () => {
  assert.deepEqual(activityView("system", "Pay the Tolle added Max Fried and dropped Shane Bieber.", TEAMS),
    { type: "move", team: "Pay the Tolle", byCommissioner: false, adds: [{ name: "Max Fried" }], drops: [{ name: "Shane Bieber" }], note: null });
  const later = activityView("system", "Pay the Tolle added Max Fried for Shane Bieber; the move takes effect 2026-10-29.", TEAMS);
  assert.equal(later.type === "move" && later.note, "Takes effect 2026-10-29");
});

test("joins and open seats are team news", () => {
  assert.deepEqual(activityView("system", "SPRING it in hER is now an open seat.", TEAMS), { type: "team", team: "SPRING it in hER", rest: "is now an open seat." });
  assert.deepEqual(activityView("system", "Alec Bohm's legal counsel joined the league.", TEAMS), { type: "team", team: "Alec Bohm's legal counsel", rest: "joined the league." });
});

test("settings and audit rows are league housekeeping; unknown lines stay plain", () => {
  assert.deepEqual(activityView("system", "The commissioner updated league settings: setup.", TEAMS), { type: "league", text: "Settings updated: Setup" });
  assert.deepEqual(activityView("audit", "Commissioner note pinned", TEAMS), { type: "league", text: "Commissioner note pinned" });
  assert.deepEqual(activityView("system", "Playoff round 2 is set.", TEAMS), { type: "plain", text: "Playoff round 2 is set." });
  assert.deepEqual(activityView("pick", "Pay the Tolle: Max Fried +12 pts (2026-10-02)", TEAMS), { type: "plain", text: "Pay the Tolle: Max Fried +12 pts (2026-10-02)" });
});

test("activityBadge: the Activity card's chips, moved from LeagueStrip.tsx", async () => {
  const { activityBadge } = await import("./activityView");
  assert.equal(activityBadge({ type: "il", player: { name: "A" }, sixty: true }), "Back From 60-Day IL");
  assert.equal(activityBadge({ type: "il", player: { name: "A" } }), "Back From IL");
  assert.equal(activityBadge({ type: "move", team: "T", byCommissioner: false, adds: [], drops: [] }), "Roster Move");
  assert.equal(activityBadge({ type: "league", text: "x" }), null);
});

test("dropRepeats: one event written twice reads once; the same line days apart stays (Nov 14 2026)", async () => {
  const { dropRepeats } = await import("./activityView");
  const il = "Braxton Ashcraft is off the injured list. 2 days to activate him before the engine does.";
  const rows = [
    { at: "2026-11-09T18:30:00.412Z", kind: "system", text: il },
    { at: "2026-11-09T18:30:00.405Z", kind: "system", text: il },
    { at: "2026-11-09T18:29:59.000Z", kind: "audit", text: il },
    { at: "2026-11-09T18:00:00.000Z", kind: "system", text: "Pay joined the league." },
    { at: "2026-10-20T12:00:00.000Z", kind: "system", text: il },
  ];
  assert.deepEqual(dropRepeats(rows).map((r) => r.at), ["2026-11-09T18:30:00.412Z", "2026-11-09T18:29:59.000Z", "2026-11-09T18:00:00.000Z", "2026-10-20T12:00:00.000Z"]);
  assert.deepEqual(dropRepeats([]), []);
});
