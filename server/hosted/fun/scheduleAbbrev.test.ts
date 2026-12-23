import { test } from "node:test";
import assert from "node:assert/strict";
import { parseScheduleGames, refreshDaySchedule, scheduleAbbrev, ABBREV_MAX } from "./daySchedule";
import { tickStep } from "./funWorker";

// The Sep 2026 Wild Card feed: an undecided slot is placeholder club 4614 named "HOU/TEX" (7 chars; the columns are varchar(6)).
const wcBlob = { dates: [{ date: "2026-09-29", games: [
  { gamePk: 900001, gameType: "F", gameDate: "2026-09-29T17:08:00Z", status: { detailedState: "Scheduled" },
    teams: { home: { team: { id: 141, abbreviation: "TOR" } }, away: { team: { id: 4614, abbreviation: "HOU/TEX" } } } },
  { gamePk: 900002, gameType: "F", gameDate: "2026-09-29T21:08:00Z", status: { detailedState: "Scheduled" },
    teams: { home: { team: { id: 147, abbreviation: "NYY" } }, away: { team: { id: 4615, abbreviation: "AL6" } } } },
] }] };

test("schedule abbrev: a placeholder longer than the column becomes TBD; fitting values pass through", () => {
  assert.equal(scheduleAbbrev(4614, "HOU/TEX"), "TBD");
  assert.equal(scheduleAbbrev(4615, "AL6"), "AL6");
  assert.equal(scheduleAbbrev(147, "NYY"), "NYY");
  assert.equal(scheduleAbbrev(147, "NEWYORKY"), "NYY"); // a real club falls back to its canonical abbreviation
  assert.equal(scheduleAbbrev(147, undefined), "NYY");
  assert.equal(scheduleAbbrev(4614, undefined), null);
});

test("parse: every stored abbreviation fits varchar(6)", () => {
  const games = parseScheduleGames(wcBlob);
  assert.equal(games.length, 2);
  assert.equal(games[0].awayAbbrev, "TBD");
  assert.equal(games[0].homeAbbrev, "TOR");
  for (const g of games) for (const a of [g.homeAbbrev, g.awayAbbrev]) assert.ok(a == null || a.length <= ABBREV_MAX, `${a} too long`);
});

test("refresh: one row the database rejects is skipped, the rest are written", async () => {
  const writes: number[] = [];
  const fakeDb = {
    insert: () => ({
      // The whole window goes in one statement first; like Postgres, a bad
      // row fails that statement, and the per-game fallback skips just it.
      values: (v: any) => ({
        onConflictDoUpdate: async () => {
          const rows: any[] = Array.isArray(v) ? v : [v];
          if (rows.some((r) => r.gamePk === 900001)) throw Object.assign(new Error("value too long for type character varying(6)"), { code: "22001" });
          writes.push(...rows.map((r) => r.gamePk));
        },
      }),
    }),
  };
  const n = await refreshDaySchedule(fakeDb as any, "2026-09-29", "2026-09-29", async () => wcBlob);
  assert.equal(n, 1);
  assert.deepEqual(writes, [900002]);
});

test("refresh: a missing table still propagates so the worker can disable itself", async () => {
  const fakeDb = { insert: () => ({ values: () => ({ onConflictDoUpdate: async () => { throw new Error('relation "hosted_day_schedule" does not exist'); } }) }) };
  await assert.rejects(refreshDaySchedule(fakeDb as any, "2026-09-29", "2026-09-29", async () => wcBlob), /does not exist/);
});

test("tick steps: a failing step is logged and later steps still run", async () => {
  const failed: string[] = [];
  const ran: string[] = [];
  const a = await tickStep("schedule", failed, async () => { throw new Error("value too long for type character varying(6)"); }, 0);
  const b = await tickStep("pick reminders", failed, async () => { ran.push("pick reminders"); return { notified: 2 }; }, { notified: 0 });
  const c = await tickStep("lock picks", failed, async () => { ran.push("lock picks"); return 5; }, 0);
  assert.equal(a, 0);
  assert.deepEqual(b, { notified: 2 });
  assert.equal(c, 5);
  assert.deepEqual(ran, ["pick reminders", "lock picks"]);
  assert.deepEqual(failed, ["schedule"]);
});

test("tick steps: a missing table is not swallowed", async () => {
  await assert.rejects(tickStep("schedule", [], async () => { throw new Error('relation "x" does not exist'); }, 0), /does not exist/);
});
