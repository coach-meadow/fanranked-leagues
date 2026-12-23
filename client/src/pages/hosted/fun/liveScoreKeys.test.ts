import test from "node:test";
import assert from "node:assert/strict";
import { liveKeyAction, liveInterval, LIVE_FALLBACK_MS, oadDayLive } from "./liveScoreKeys";
import { registerLeagueAlias } from "./leagueKeys";

const L = "0f3e1c2a-1111-4222-8333-444455556666";
const today = "2026-09-26";
const dates = [today];

test("the scoreboard is patched from the push, under either league id", () => {
  registerLeagueAlias(L, 2600099);
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/scoreboard`, L, dates, today), "patch_scoreboard");
  assert.equal(liveKeyAction(`/api/hosted/leagues/2600099/scoreboard`, L, dates, today), "patch_scoreboard");
});

test("matchup recap and detail, standings and today's day view refetch", () => {
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/matchups/m1/recap`, L, dates, today), "refetch");
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/matchups/m1/detail`, L, dates, today), "refetch");
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/standings`, L, dates, today), "refetch");
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/team-day`, L, dates, today), "refetch");
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/team-day?date=${today}&franchiseId=f1`, L, dates, today), "refetch");
});

test("other days, previews, other leagues and unrelated keys are left alone", () => {
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/team-day?date=2026-09-20`, L, dates, today), null);
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/matchups/m1/preview`, L, dates, today), null);
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/matchups`, L, dates, today), null);
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/chat`, L, dates, today), null);
  assert.equal(liveKeyAction(`/api/hosted/leagues/other/scoreboard`, L, dates, today), null);
});

test("a range view refetches when a changed day falls inside it", () => {
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/team-day?date=${today}&span=7`, L, ["2026-09-25"], today), "refetch");
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/team-day?date=2026-09-20&span=season`, L, dates, today), null);
});

test("a projected period or a past season never refetches on a live score", () => {
  for (const proj of ["today", "n7", "ros"]) assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/team-day?date=${today}&proj=${proj}`, L, dates, today), null, proj);
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/team-day?date=${today}&span=2025&franchiseId=f1`, L, dates, today), null);
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/team-day?date=${today}&span=14`, L, dates, today), "refetch", "a stats window still does");
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/team-day?date=${today}&span=season`, L, dates, today), "refetch");
});

test("polling slows to the fallback only while connected", () => {
  assert.equal(liveInterval(false, 60_000), 60_000);
  assert.equal(liveInterval(true, 60_000), LIVE_FALLBACK_MS);
});

test("One and Done: standings refetch, and the day views for a changed date only", () => {
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/standings`, L, dates, today), "refetch");
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/day/${today}`, L, dates, today), "refetch");
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/day/${today}/league`, L, dates, today), "refetch");
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/day/2026-09-27`, L, dates, today), null);
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/day/${today}/pick`, L, dates, today), null);
  assert.equal(liveKeyAction(`/api/hosted/leagues/${L}/fun/board?date=${today}&slot=H`, L, dates, today), null);
});

test("One and Done: a day is live while a game is on or a locked pick waits on its final", () => {
  assert.equal(oadDayLive(undefined), false);
  assert.equal(oadDayLive({ games: [{ live: false }], picks: [{ status: "pending" }] }), false);
  assert.equal(oadDayLive({ games: [{ live: true }], picks: [] }), true);
  assert.equal(oadDayLive({ games: [{ live: false }], picks: [{ status: "locked" }] }), true);
  assert.equal(oadDayLive({ games: [], picks: [{ status: "scored" }] }), false);
});

test("games poll: every minute with a game live or starting within the hour, one wake-up before that, none when all are final", async () => {
  const { gamesPollMs, GAMES_POLL_MS } = await import("./liveScoreKeys");
  const now = Date.parse("2026-10-03T16:00:00Z");
  const at = (h: number) => new Date(now + h * 3_600_000).toISOString();
  assert.equal(gamesPollMs(undefined, now), GAMES_POLL_MS, "no answer yet");
  assert.equal(gamesPollMs([{ live: true, start: at(-1) }], now), GAMES_POLL_MS);
  assert.equal(gamesPollMs([{ start: at(0.5) }], now), GAMES_POLL_MS, "first pitch inside the hour");
  assert.equal(gamesPollMs([{ start: at(-0.2) }], now), GAMES_POLL_MS, "past its start, not live yet (a delay)");
  assert.equal(gamesPollMs([{ start: null }], now), GAMES_POLL_MS, "no start time");
  assert.equal(gamesPollMs([{ start: at(4) }, { start: at(6) }], now), 3 * 3_600_000, "wakes an hour before the next first pitch");
  assert.equal(gamesPollMs([{ start: at(1.005) }], now), GAMES_POLL_MS, "never shorter than the minute");
  assert.equal(gamesPollMs([{ final: true, start: at(-4) }, { final: true, start: at(-1) }], now), false);
  assert.equal(gamesPollMs([], now), false, "no games today");
  assert.equal(gamesPollMs([{ final: true, start: at(-5) }, { start: at(-7) }], now), false, "a postponed game long past its start does not keep the poll");
});
