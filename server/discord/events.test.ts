import { test } from "node:test";
import assert from "node:assert/strict";
import { desiredEvents, noonEastern } from "./events";

const now = Date.parse("2026-09-25T20:00:00Z");
const league = { name: "SCV Dynasty", seasonYear: 2026, mode: "season", state: "in_season", number: 7, settings: { playoffs: { teams: 4 }, rules: { roster: { offseason: { expandedMax: 40 } } }, calendar: { tradeDeadline: "2026-10-20", playoffsStart: "2026-10-05", keeperDeadline: "2026-09-01", cutDown: "2026-09-30" } } };

test("the next scheduled draft becomes a voice event in the Draft Room; a past draft and a past deadline are skipped", () => {
  const drafts = [
    { id: "old", status: "complete", scheduledAt: "2026-03-01T00:00:00Z", mode: "slow" },
    { id: "d2", status: "scheduled", scheduledAt: "2026-09-28T23:00:00Z", mode: "slow", rounds: 21 },
    { id: "d3", status: "scheduled", scheduledAt: "2026-10-28T23:00:00Z", mode: "live" },
  ];
  const ev = desiredEvents(league, drafts, "voice1", now);
  const draft = ev.find((e) => e.key === "draft")!;
  assert.equal(draft.voiceChannelId, "voice1");
  assert.equal(draft.name, "SCV Dynasty draft");
  assert.equal(draft.start.toISOString(), "2026-09-28T23:00:00.000Z");
  assert.match(draft.description, /Slow draft, 21 rounds/);
  const keys = ev.map((e) => e.key).sort();
  assert.deepEqual(keys, ["cutDown", "draft", "playoffsStart", "tradeDeadline"]); // keeperDeadline was Sep 1
  const td = ev.find((e) => e.key === "tradeDeadline")!;
  assert.equal(td.start.toISOString(), noonEastern("2026-10-20").toISOString());
  assert.equal(td.voiceChannelId, null);
  assert.match(td.location, /\/leagues\/fun\/7$/);
  assert.equal(td.name, "Trade Deadline: SCV Dynasty");
});

test("without a Draft Room the draft is an external event that links to the room; a finished league keeps only the draft", () => {
  const drafts = [{ id: "d2", status: "scheduled", scheduledAt: "2026-09-28T23:00:00Z", mode: "live" }];
  const ev = desiredEvents({ ...league, state: "done" }, drafts, null, now);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].voiceChannelId, null);
  assert.match(ev[0].location, /\/leagues\/draft\/d2$/);
  assert.equal(ev[0].end.getTime() - ev[0].start.getTime(), 180 * 60_000);
});

test("deadlines follow the parts of the season the league uses (X01): no keeper, playoff or trade events where they do not apply", () => {
  // Rosters expand in the offseason, so Cut-Down Day changes a limit.
  const settings = { rules: { roster: { offseason: { expandedMax: 40 } } }, calendar: { tradeDeadline: "2026-10-20", playoffsStart: "2026-10-05", keeperDeadline: "2026-10-01", cutDown: "2026-09-30" } };
  // A redraft league keeps no players, and with no playoff teams plays no bracket.
  const redraft = desiredEvents({ ...league, kind: "dynasty", leagueType: "redraft", settings }, [], null, now).map((e) => e.key).sort();
  assert.deepEqual(redraft, ["cutDown", "tradeDeadline"]);
  // A keeper league with keepers and a bracket gets both.
  const keeper = desiredEvents({ ...league, kind: "dynasty", leagueType: "keeper", settings: { ...settings, keepers: { count: 3 }, playoffs: { teams: 4 } } }, [], null, now).map((e) => e.key).sort();
  assert.deepEqual(keeper, ["cutDown", "keeperDeadline", "playoffsStart", "tradeDeadline"]);
  // Best ball is draft and hold: no trade deadline.
  const bestBall = desiredEvents({ ...league, kind: "dynasty", leagueType: "redraft", settings: { ...settings, bestBallLeague: { enabled: true } } }, [], null, now).map((e) => e.key);
  assert.equal(bestBall.includes("tradeDeadline"), false);
  // Rosters that never expand: the same limit on both sides of Cut-Down Day, so no event for it.
  const flat = desiredEvents({ ...league, kind: "dynasty", leagueType: "redraft", settings: { ...settings, rules: {} } }, [], null, now).map((e) => e.key).sort();
  assert.deepEqual(flat, ["tradeDeadline"]);
});
