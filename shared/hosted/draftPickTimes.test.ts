import { test } from "node:test";
import assert from "node:assert/strict";
import { clockStopsOf, pickClockOf, pickClockView, pickTimeText, pickTurnsOf, runningSeconds, type ClockWindow } from "./draftPickTimes";

// Sat Dec 12 2026 in New York is EST (UTC-5): 8:00 PM ET is 01:00Z on Dec 13. Overnight pause 11 PM to 8 AM ET.
const ET: ClockWindow = { pauseStartMinutes: 23 * 60, pauseEndMinutes: 8 * 60, timezone: "America/New_York" };
const NO_PAUSE: ClockWindow = { pauseStartMinutes: null, pauseEndMinutes: null, timezone: "America/New_York" };
const z = (day: number, h: number, m = 0) => Date.UTC(2026, 11, day, h, m, 0);
const START = z(13, 1); // 8:00 PM ET Dec 12

test("pickTimeText: seconds under a minute, minutes under an hour, then hours and minutes", () => {
  assert.equal(pickTimeText(0), "0s");
  assert.equal(pickTimeText(38), "38s");
  assert.equal(pickTimeText(240), "4m");
  assert.equal(pickTimeText(12 * 60 + 59), "12m");
  assert.equal(pickTimeText(3600), "1h 0m");
  assert.equal(pickTimeText(72 * 60), "1h 12m");
  assert.equal(pickTimeText(26 * 3600 + 5 * 60), "26h 5m");
});

test("the first pick's time runs from the draft's start", () => {
  const clock = pickClockOf({ startedAt: START, turns: [{ pickNo: 1, franchiseId: "A", endedAt: z(13, 1, 30) }], window: ET });
  assert.deepEqual(clock.picks, [{ pickNo: 1, franchiseId: "A", seconds: 1800 }]);
  assert.deepEqual(clock.teams, [{ franchiseId: "A", picks: 1, totalSeconds: 1800, averageSeconds: 1800 }]);
});

test("a pick that crosses the overnight pause counts only the hours the clock ran", () => {
  // Pick 1 at 8:30 PM ET; pick 2 at 8:15 AM ET the next morning: 8:30 PM to 11 PM (2h 30m) plus 8:00 to 8:15 AM.
  const clock = pickClockOf({
    startedAt: START,
    turns: [{ pickNo: 1, franchiseId: "A", endedAt: z(13, 1, 30) }, { pickNo: 2, franchiseId: "B", endedAt: z(13, 13, 15) }],
    window: ET,
  });
  assert.equal(clock.picks[1].seconds, 2.5 * 3600 + 15 * 60);
  assert.equal(pickTimeText(clock.picks[1].seconds), "2h 45m");
  // Without a pause window the same pick is the plain wall-clock gap.
  assert.equal(runningSeconds(z(13, 1, 30), z(13, 13, 15), NO_PAUSE), 11.75 * 3600);
});

test("a draft that starts inside the pause burns nothing until 8 AM", () => {
  const clock = pickClockOf({ startedAt: z(13, 5), turns: [{ pickNo: 1, franchiseId: "A", endedAt: z(13, 13, 4) }], window: ET });
  assert.equal(clock.picks[0].seconds, 4 * 60);
});

test("keepers are left out and the next pick's clock runs from the last pick made", () => {
  const selections = [
    { pickNo: 1, franchiseId: "A", madeBy: "user", createdAt: new Date(z(13, 1, 30)) },
    { pickNo: 2, franchiseId: "B", madeBy: "autopick", createdAt: new Date(z(13, 13, 15)).toISOString() },
    // Keepers are seated the moment the draft starts: no clock, no turn.
    { pickNo: 3, franchiseId: "C", madeBy: "keeper", createdAt: new Date(START) },
    { pickNo: 4, franchiseId: "A", madeBy: "commissioner", createdAt: z(13, 13, 45) },
  ];
  const turns = pickTurnsOf(selections, []);
  assert.deepEqual(turns.map((t) => t.pickNo).sort(), [1, 2, 4]);
  const clock = pickClockOf({ startedAt: START, turns, window: ET });
  assert.deepEqual(clock.picks.map((p) => [p.pickNo, p.seconds]), [[1, 1800], [2, 9900], [4, 1800]]);
  assert.equal(clock.teams.find((t) => t.franchiseId === "C"), undefined);
});

test("averages and totals per team, slowest average first", () => {
  const turns = [
    { pickNo: 1, franchiseId: "A", endedAt: z(13, 1, 10) }, // 10m
    { pickNo: 2, franchiseId: "B", endedAt: z(13, 1, 40) }, // 30m
    { pickNo: 3, franchiseId: "B", endedAt: z(13, 1, 41) }, // 1m
    { pickNo: 4, franchiseId: "A", endedAt: z(13, 2, 11) }, // 30m
    { pickNo: 5, franchiseId: "C", endedAt: z(13, 2, 11) + 38_000 }, // 38s
  ];
  const clock = pickClockOf({ startedAt: START, turns, window: ET });
  assert.deepEqual(clock.teams, [
    { franchiseId: "A", picks: 2, totalSeconds: 2400, averageSeconds: 1200 },
    { franchiseId: "B", picks: 2, totalSeconds: 1860, averageSeconds: 930 },
    { franchiseId: "C", picks: 1, totalSeconds: 38, averageSeconds: 38 },
  ]);
  const view = pickClockView(clock, new Map([["A", "Aces"], ["B", "Bombers"]]), new Set(["B"]))!;
  assert.deepEqual(view.teams.map((t) => [t.name, t.mine, t.picks, t.average, t.total]), [
    ["Aces", false, 2, "20m", "40m"],
    ["Bombers", true, 2, "15m", "31m"],
    ["Team", false, 1, "38s", "38s"],
  ]);
  assert.equal(view.byPick[5], "38s");
  assert.equal(view.byPick[2], "30m");
});

test("time the commissioner had the draft paused does not count", () => {
  const events = [
    { type: "paused", payload: {}, createdAt: new Date(z(13, 1, 10)) },
    { type: "chat", payload: {}, createdAt: new Date(z(13, 1, 15)) },
    { type: "resumed", payload: {}, createdAt: new Date(z(13, 1, 30)) },
  ];
  const stops = clockStopsOf(events);
  assert.deepEqual(stops, [{ from: z(13, 1, 10), to: z(13, 1, 30) }]);
  const clock = pickClockOf({ startedAt: START, turns: [{ pickNo: 1, franchiseId: "A", endedAt: z(13, 1, 45) }], window: ET, stops });
  assert.equal(clock.picks[0].seconds, 25 * 60);
  // A pause still open stops the clock to the end.
  assert.deepEqual(clockStopsOf([{ type: "paused", payload: {}, createdAt: z(13, 2) }]), [{ from: z(13, 2), to: null }]);
  assert.equal(runningSeconds(z(13, 1, 50), z(13, 3), ET, [{ from: z(13, 2), to: null }]), 10 * 60);
});

test("a commissioner pause overlapping the overnight pause is not taken off twice", () => {
  // Paused 10:30 PM to 8:30 AM ET; the pick runs 10 PM to 9 AM: 10 to 10:30 PM and 8:30 to 9 AM count.
  const stops = [{ from: z(13, 3, 30), to: z(13, 13, 30) }];
  assert.equal(runningSeconds(z(13, 3), z(13, 14), ET, stops), 60 * 60);
});

test("a skipped pick ends its turn when the clock ran out; the owed pick made later is not a second turn", () => {
  const selections = [
    { pickNo: 1, franchiseId: "A", madeBy: "user", createdAt: z(13, 1, 20) },
    { pickNo: 3, franchiseId: "C", madeBy: "user", createdAt: z(13, 3, 30) },
    // B's owed pick, made with no clock after C's.
    { pickNo: 2, franchiseId: "B", madeBy: "user", createdAt: z(13, 4) },
  ];
  const events = [{ type: "pick_skipped", payload: { pickNo: 2, franchiseId: "B" }, createdAt: z(13, 3, 20) }];
  const clock = pickClockOf({ startedAt: START, turns: pickTurnsOf(selections, events, START), window: ET });
  assert.deepEqual(clock.picks.map((p) => [p.pickNo, p.franchiseId, p.seconds]), [[1, "A", 1200], [2, "B", 2 * 3600], [3, "C", 600]]);
});

test("events from before the draft's start are ignored, and nothing counts before it starts", () => {
  const events = [{ type: "pick_passed", payload: { pickNo: 1, franchiseId: "A" }, createdAt: z(12, 1) }];
  const turns = pickTurnsOf([{ pickNo: 1, franchiseId: "A", madeBy: "user", createdAt: z(13, 1, 5) }], events, START);
  assert.deepEqual(turns, [{ pickNo: 1, franchiseId: "A", endedAt: z(13, 1, 5) }]);
  assert.deepEqual(pickClockOf({ startedAt: null, turns, window: ET }), { picks: [], teams: [] });
  assert.equal(pickClockView({ picks: [], teams: [] }, new Map(), new Set()), null);
});
