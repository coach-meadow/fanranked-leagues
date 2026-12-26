import { test } from "node:test";
import assert from "node:assert/strict";
import {
  overallToRoundSlot,
  isReverseRound,
  franchiseForPick,
  totalPicks,
  localMinutesOfDay,
  isPausedAt,
  computePickDeadline,
  autopickChoice,
  validateDraftConfig,
  clockSecondsForRound,
  remainingClockSeconds,
  normalizeDraftOptions,
  roundsProblem,
  DRAFT_ROUNDS_MAX,
} from "./draftMath";

const ORDER = ["A", "B", "C", "D"]; // 4-team order for readable expectations

// ── overallToRoundSlot ──

test("overallToRoundSlot: first pick is round 1 slot 1", () => {
  assert.deepEqual(overallToRoundSlot(1, 4), { round: 1, slotInRound: 1 });
});

test("overallToRoundSlot: last pick of round 1 and first of round 2", () => {
  assert.deepEqual(overallToRoundSlot(4, 4), { round: 1, slotInRound: 4 });
  assert.deepEqual(overallToRoundSlot(5, 4), { round: 2, slotInRound: 1 });
});

test("overallToRoundSlot: deep round for a 12-team draft", () => {
  assert.deepEqual(overallToRoundSlot(276, 12), { round: 23, slotInRound: 12 });
});

test("overallToRoundSlot: rejects non-positive and fractional picks", () => {
  assert.throws(() => overallToRoundSlot(0, 12));
  assert.throws(() => overallToRoundSlot(1.5, 12));
});

// ── snake direction ──

test("standard snake: odd rounds forward, even rounds reverse", () => {
  assert.equal(isReverseRound(1, false), false);
  assert.equal(isReverseRound(2, false), true);
  assert.equal(isReverseRound(3, false), false);
  assert.equal(isReverseRound(4, false), true);
});

test("third-round reversal: F, R, R, F, R, F pattern", () => {
  assert.equal(isReverseRound(1, true), false);
  assert.equal(isReverseRound(2, true), true);
  assert.equal(isReverseRound(3, true), true);
  assert.equal(isReverseRound(4, true), false);
  assert.equal(isReverseRound(5, true), true);
  assert.equal(isReverseRound(6, true), false);
});

// ── franchiseForPick ──

test("franchiseForPick: standard snake round trip", () => {
  // R1: A B C D, R2: D C B A, R3: A B C D
  const picks = Array.from({ length: 12 }, (_, i) => franchiseForPick(i + 1, ORDER, false));
  assert.deepEqual(picks, ["A", "B", "C", "D", "D", "C", "B", "A", "A", "B", "C", "D"]);
});

test("franchiseForPick: third-round reversal gives the wheel a double at both ends", () => {
  // R1: A B C D, R2: D C B A, R3: D C B A, R4: A B C D
  const picks = Array.from({ length: 16 }, (_, i) => franchiseForPick(i + 1, ORDER, true));
  assert.deepEqual(picks, [
    "A", "B", "C", "D",
    "D", "C", "B", "A",
    "D", "C", "B", "A",
    "A", "B", "C", "D",
  ]);
});

test("totalPicks", () => {
  assert.equal(totalPicks(23, 12), 276);
});

// ── pause window math ──

test("isPausedAt: simple daytime window", () => {
  // pause 23:00 -> 08:00 (wraps midnight)
  assert.equal(isPausedAt(23 * 60, 23 * 60, 8 * 60), true);
  assert.equal(isPausedAt(2 * 60, 23 * 60, 8 * 60), true);
  assert.equal(isPausedAt(8 * 60, 23 * 60, 8 * 60), false); // end exclusive
  assert.equal(isPausedAt(12 * 60, 23 * 60, 8 * 60), false);
});

test("isPausedAt: non-wrapping window and degenerate zero-length window", () => {
  assert.equal(isPausedAt(90, 60, 120), true);
  assert.equal(isPausedAt(120, 60, 120), false);
  assert.equal(isPausedAt(500, 500, 500), false);
});

test("localMinutesOfDay: known instants in New York", () => {
  // 2026-07-15T16:00:00Z is noon EDT (UTC-4).
  const utc = Date.UTC(2026, 6, 15, 16, 0, 0);
  assert.equal(localMinutesOfDay(utc, "America/New_York"), 12 * 60);
  // 2026-01-15T17:00:00Z is noon EST (UTC-5).
  const winter = Date.UTC(2026, 0, 15, 17, 0, 0);
  assert.equal(localMinutesOfDay(winter, "America/New_York"), 12 * 60);
});

test("computePickDeadline: no pause window is plain addition", () => {
  const start = Date.UTC(2026, 6, 15, 16, 0, 0);
  assert.equal(
    computePickDeadline(start, 8 * 3600, null, null, "America/New_York"),
    start + 8 * 3600 * 1000,
  );
});

test("computePickDeadline: clock started before pause finishes after it, pause time excluded", () => {
  // Start at 21:00 EDT (2026-07-15T01:00:00Z next day? careful):
  // 2026-07-15 21:00 EDT == 2026-07-16T01:00:00Z.
  const start = Date.UTC(2026, 6, 16, 1, 0, 0);
  // 8h clock, pause 23:00-08:00. Active 21:00->23:00 = 2h burned, then paused
  // 9h until 08:00, then 6h more -> deadline 14:00 EDT = 18:00Z on Jul 16.
  const deadline = computePickDeadline(start, 8 * 3600, 23 * 60, 8 * 60, "America/New_York");
  assert.equal(deadline, Date.UTC(2026, 6, 16, 18, 0, 0));
});

test("computePickDeadline: clock started inside the pause window burns nothing until it opens", () => {
  // 2026-07-16 02:30 EDT == 06:30Z; pause 23:00-08:00 so clock starts at 08:00 EDT.
  const start = Date.UTC(2026, 6, 16, 6, 30, 0);
  const deadline = computePickDeadline(start, 3600, 23 * 60, 8 * 60, "America/New_York");
  // 1h after 08:00 EDT = 09:00 EDT = 13:00Z
  assert.equal(deadline, Date.UTC(2026, 6, 16, 13, 0, 0));
});

test("computePickDeadline: multi-day slow clock spans two pause windows", () => {
  // 30h clock starting 12:00 EDT Jul 16 (16:00Z), pause 23:00-08:00 (9h/day).
  // Active: 12:00->23:00 (11h), pause 9h, 08:00->23:00 (15h, total 26h), pause 9h,
  // then 4h more -> 12:00 EDT Jul 18 = 16:00Z.
  const start = Date.UTC(2026, 6, 16, 16, 0, 0);
  const deadline = computePickDeadline(start, 30 * 3600, 23 * 60, 8 * 60, "America/New_York");
  assert.equal(deadline, Date.UTC(2026, 6, 18, 16, 0, 0));
});

// ── autopick ──

test("autopickChoice: queue first, skipping taken", () => {
  const pick = autopickChoice({
    queue: ["p1", "p2", "p3"],
    taken: new Set(["p1"]),
    rankedPool: ["p9", "p2"],
  });
  assert.equal(pick, "p2");
});

test("autopickChoice: falls back to best available rank when queue exhausted", () => {
  const pick = autopickChoice({
    queue: ["p1"],
    taken: new Set(["p1", "p9"]),
    rankedPool: ["p9", "p7", "p8"],
  });
  assert.equal(pick, "p7");
});

test("autopickChoice: null when the pool is exhausted", () => {
  assert.equal(autopickChoice({ queue: [], taken: new Set(["x"]), rankedPool: ["x"] }), null);
});

// ── config validation ──

test("validateDraftConfig: accepts a sane slow draft", () => {
  assert.deepEqual(validateDraftConfig({
    teamCount: 12, rounds: 23, pickClockSeconds: 8 * 3600,
    mode: "slow", pauseStartMinutes: 23 * 60, pauseEndMinutes: 8 * 60,
  }), []);
});

test("validateDraftConfig: rejects live drafts with pause windows and silly clocks", () => {
  const errs = validateDraftConfig({
    teamCount: 12, rounds: 23, pickClockSeconds: 5,
    mode: "live", pauseStartMinutes: 23 * 60, pauseEndMinutes: 8 * 60,
  });
  assert.ok(errs.some((e) => e.includes("Pick Clock must be from 15 seconds to 15 minutes in a live draft")));
  assert.ok(errs.some((e) => e.includes("pause windows")));
});

test("validateDraftConfig: rejects a pause window covering nearly the whole day", () => {
  const errs = validateDraftConfig({
    teamCount: 12, rounds: 23, pickClockSeconds: 3600,
    mode: "slow", pauseStartMinutes: 0, pauseEndMinutes: 1230,
  });
  assert.ok(errs.some((e) => e.includes("20+")));
});

test("64-team draft: config accepted up to 64, snake order holds across the board", () => {
  const base = { rounds: 25, pickClockSeconds: 8 * 3600, mode: "slow" as const, pauseStartMinutes: null, pauseEndMinutes: null };
  assert.deepEqual(validateDraftConfig({ ...base, teamCount: 64 }), []);
  assert.ok(validateDraftConfig({ ...base, teamCount: 65 }).some((e) => /^Teams must be/.test(e)));
  const order = Array.from({ length: 64 }, (_, i) => `T${i + 1}`);
  assert.equal(totalPicks(25, 64), 1600);
  assert.deepEqual(overallToRoundSlot(64, 64), { round: 1, slotInRound: 64 });
  assert.deepEqual(overallToRoundSlot(65, 64), { round: 2, slotInRound: 1 });
  assert.equal(franchiseForPick(64, order, false), "T64");
  assert.equal(franchiseForPick(65, order, false), "T64");
  assert.equal(franchiseForPick(128, order, false), "T1");
  assert.equal(franchiseForPick(1600, order, false), "T64");
  const counts = new Map<string, number>();
  for (let p = 1; p <= 1600; p++) { const f = franchiseForPick(p, order, false); counts.set(f, (counts.get(f) ?? 0) + 1); }
  assert.ok([...counts.values()].every((n) => n === 25) && counts.size === 64);
});

// ── Draft room parity: linear order, round clocks, days off, remaining time ──

test("franchiseForPick: linear order repeats round one every round", () => {
  const picks = Array.from({ length: 12 }, (_, i) => franchiseForPick(i + 1, ORDER, false, "linear"));
  assert.deepEqual(picks, ["A", "B", "C", "D", "A", "B", "C", "D", "A", "B", "C", "D"]);
  // The default stays snake.
  assert.equal(franchiseForPick(5, ORDER, false), "D");
});

test("clockSecondsForRound: early rounds take the round clock, the rest the pick clock", () => {
  const rcs = [{ throughRound: 2, seconds: 8 * 3600 }];
  assert.equal(clockSecondsForRound(4 * 3600, rcs, 1), 8 * 3600);
  assert.equal(clockSecondsForRound(4 * 3600, rcs, 2), 8 * 3600);
  assert.equal(clockSecondsForRound(4 * 3600, rcs, 3), 4 * 3600);
  assert.equal(clockSecondsForRound(4 * 3600, null, 1), 4 * 3600);
});

test("computePickDeadline: a weekend day off freezes the clock for the whole day", () => {
  // Sat 2026-07-18 12:00 EDT (16:00Z), 8h clock, Saturday off: nothing burns until Sunday 00:00 EDT,
  // then 8h -> Sun 08:00 EDT = 12:00Z on Jul 19.
  const start = Date.UTC(2026, 6, 18, 16, 0, 0);
  const deadline = computePickDeadline(start, 8 * 3600, null, null, "America/New_York", [6]);
  assert.equal(deadline, Date.UTC(2026, 6, 19, 12, 0, 0));
});

test("computePickDeadline: days off stack with the overnight window", () => {
  // Fri 2026-07-17 21:00 EDT, 4h clock, pause 23:00-08:00, Sat + Sun off.
  // Burns 2h Fri 21:00->23:00, frozen through Sat and Sun, then Mon 08:00 + 2h = Mon 10:00 EDT = 14:00Z Jul 20.
  const start = Date.UTC(2026, 6, 18, 1, 0, 0);
  const deadline = computePickDeadline(start, 4 * 3600, 23 * 60, 8 * 60, "America/New_York", [0, 6]);
  assert.equal(deadline, Date.UTC(2026, 6, 20, 14, 0, 0));
});

test("remainingClockSeconds: inverse of computePickDeadline across a pause window", () => {
  const start = Date.UTC(2026, 6, 16, 1, 0, 0); // 21:00 EDT
  const deadline = computePickDeadline(start, 8 * 3600, 23 * 60, 8 * 60, "America/New_York");
  // One hour in, 7h of clock remain (the overnight pause is not clock time).
  assert.equal(remainingClockSeconds(start + 3600 * 1000, deadline, 23 * 60, 8 * 60, "America/New_York"), 7 * 3600);
  // Inside the pause window the whole remainder is still there.
  assert.equal(remainingClockSeconds(Date.UTC(2026, 6, 16, 6, 0, 0), deadline, 23 * 60, 8 * 60, "America/New_York"), 6 * 3600);
  assert.equal(remainingClockSeconds(deadline + 1, deadline, null, null, "America/New_York"), 0);
  assert.equal(remainingClockSeconds(start, start + 90_000, null, null, "America/New_York"), 90);
});

test("validateDraftConfig: options are checked against the rest of the config", () => {
  const base = { teamCount: 12, rounds: 23, pickClockSeconds: 4 * 3600, mode: "slow" as const, pauseStartMinutes: null, pauseEndMinutes: null };
  assert.deepEqual(validateDraftConfig({ ...base, options: { order: "linear", roundClocks: [{ throughRound: 2, seconds: 8 * 3600 }], pauseDays: [0, 6] } }), []);
  assert.ok(validateDraftConfig({ ...base, thirdRoundReversal: true, options: { order: "linear" } }).some((e) => e.includes("snake order")));
  assert.ok(validateDraftConfig({ ...base, options: { roundClocks: [{ throughRound: 23, seconds: 8 * 3600 }] } }).some((e) => e.includes("last round")));
  assert.ok(validateDraftConfig({ ...base, options: { roundClocks: [{ throughRound: 2, seconds: 60 }] } }).some((e) => e.includes("round clock")));
  assert.ok(validateDraftConfig({ ...base, options: { pauseDays: [0, 1, 2, 3, 4, 5, 6] } }).some((e) => e.includes("one day a week")));
  assert.ok(validateDraftConfig({ ...base, mode: "live", pickClockSeconds: 90, options: { pauseDays: [6] } }).some((e) => e.includes("days off")));
});

test("validateDraftConfig: a slow clock that could outlast the deadline walk is refused (DR-03)", () => {
  const base = { teamCount: 12, rounds: 23, mode: "slow" as const };
  const refused = validateDraftConfig({ ...base, pickClockSeconds: 48 * 3600, pauseStartMinutes: 0, pauseEndMinutes: 19 * 60, options: { pauseDays: [0, 1, 2, 3, 4, 5] } });
  assert.ok(refused.some((e) => e.includes("too long for the overnight pause")), refused.join("; "));
  // A round clock counts too.
  assert.ok(validateDraftConfig({ ...base, pickClockSeconds: 3600, pauseStartMinutes: null, pauseEndMinutes: null, options: { roundClocks: [{ throughRound: 2, seconds: 48 * 3600 }], pauseDays: [0, 1, 2, 3, 4, 5] } }).some((e) => e.includes("too long")));
  // Ordinary slow drafts still pass.
  assert.deepEqual(validateDraftConfig({ ...base, pickClockSeconds: 48 * 3600, pauseStartMinutes: 0, pauseEndMinutes: 19 * 60, options: {} }), []);
  assert.deepEqual(validateDraftConfig({ ...base, pickClockSeconds: 12 * 3600, pauseStartMinutes: 23 * 60, pauseEndMinutes: 8 * 60, options: { pauseDays: [0, 6] } }), []);
});

test("clock fit: every accepted long clock burns its whole time inside the walk (DR-03)", () => {
  const tz = "America/New_York";
  const cases = [
    { secs: 48 * 3600, ps: 0, pe: 19 * 60, days: [] as number[] },
    { secs: 48 * 3600, ps: null, pe: null, days: [1, 2, 3, 4, 5] },
    { secs: 24 * 3600, ps: 22 * 60, pe: 9 * 60, days: [0, 3, 6] },
  ];
  for (const c of cases) {
    assert.deepEqual(validateDraftConfig({ teamCount: 12, rounds: 23, mode: "slow", pickClockSeconds: c.secs, pauseStartMinutes: c.ps, pauseEndMinutes: c.pe, options: c.days.length ? { pauseDays: c.days } : {} }), [], JSON.stringify(c));
    for (let d = 0; d < 7; d++) {
      const start = Date.UTC(2026, 6, 12 + d, 4, 1); // just past midnight Eastern, each weekday
      const deadline = computePickDeadline(start, c.secs, c.ps, c.pe, tz, c.days);
      assert.equal(remainingClockSeconds(start, deadline, c.ps, c.pe, tz, c.days), c.secs, `${JSON.stringify(c)} from day ${d}`);
    }
  }
});

test("normalizeDraftOptions: keeps only the known keys and drops empty lists", () => {
  assert.deepEqual(normalizeDraftOptions({ order: "linear", roundClocks: [], pauseDays: ["6", 6, 9], instantPick: { x: true }, junk: 1 }), { order: "linear", pauseDays: [6] });
  assert.deepEqual(normalizeDraftOptions({ order: "snake" }), {});
  assert.deepEqual(normalizeDraftOptions(null), {});
});

test("validateDraftConfig: rounds and the pick clock are whole numbers (audit W004)", () => {
  const base = { teamCount: 12, rounds: 23, pickClockSeconds: 4 * 3600, mode: "slow" as const, pauseStartMinutes: null, pauseEndMinutes: null };
  assert.ok(validateDraftConfig({ ...base, rounds: 22.5 }).includes("Rounds must be a whole number from 1 to 40."));
  assert.ok(validateDraftConfig({ ...base, mode: "live", pickClockSeconds: 90.5 }).includes("The pick clock must be a whole number of seconds"));
  assert.ok(validateDraftConfig({ ...base, options: { roundClocks: [{ throughRound: 2, seconds: 3600.5 }] } }).some((e) => e.includes("whole number of seconds")));
  assert.deepEqual(validateDraftConfig(base), []);
});

test("one rounds limit (audit W116): 40 rounds pass, 41 do not, and the message names the field", () => {
  const base = { teamCount: 12, rounds: 40, pickClockSeconds: 4 * 3600, mode: "slow" as const, pauseStartMinutes: null, pauseEndMinutes: null };
  assert.deepEqual(validateDraftConfig(base), []);
  assert.deepEqual(validateDraftConfig({ ...base, rounds: 41 }), ["Rounds must be a whole number from 1 to 40."]);
  assert.equal(roundsProblem(DRAFT_ROUNDS_MAX), null);
  assert.equal(roundsProblem(2.5, "MiLB Draft Rounds"), "MiLB Draft Rounds must be a whole number from 1 to 40.");
  assert.equal(roundsProblem(45, "Roster Spots to Fill"), "Roster Spots to Fill must be a whole number from 1 to 40.");
  assert.ok(roundsProblem("5"), "a value that is not a number is refused");
});
