/** The player page Game Log's ranges, Total row and per-game rates (gameLog.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { gameLogMonths, gameLogSum, gameLogTotals, gameLogView, orderedSpan } from "./gameLog";

const hit = (date: string, stats: Partial<Record<string, number>> = {}) => ({
  date,
  stats: { games: 1, pa: 0, ab: 0, hits: 0, doubles: 0, triples: 0, hr: 0, runs: 0, rbi: 0, sb: 0, cs: 0, bb: 0, so: 0, hbp: 0, sf: 0, tb: 0, ...stats } as Record<string, number>,
});
const pitch = (date: string, ip: number, er: number, h: number, bb: number, so: number) => ({ date, stats: { games: 1, ip, er, h, bb, so, hr: 0 } });

/** 35 games, Jun 1 to Jul 5, newest first; one hit every other game. */
const SEASON = Array.from({ length: 35 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 5, 1 + i)).toISOString().slice(0, 10);
  return hit(d, { pa: 4, ab: 4, hits: i % 2, tb: i % 2 });
}).reverse();

test("gameLogTotals: hitting counts summed, OBP counts SF and HBP", () => {
  const t = gameLogTotals([hit("2026-07-01", { pa: 4, ab: 3, hits: 2, hr: 1, tb: 5, bb: 1 }), hit("2026-07-02", { pa: 5, ab: 3, hits: 1, hbp: 1, sf: 1, so: 2, tb: 1 })], "hitting");
  assert.equal(t.games, 2);
  assert.equal(t.ab, 6);
  assert.equal(t.avg, 3 / 6);
  assert.equal(t.obp, (3 + 1 + 1) / (6 + 1 + 1 + 1));
  assert.equal(t.slg, 6 / 6);
  assert.equal(t.ops, (t.obp as number) + (t.slg as number));
});

test("gameLogTotals: innings summed in thirds, ERA and WHIP from outs", () => {
  const t = gameLogTotals([pitch("2026-07-01", 5 + 1 / 3, 2, 4, 1, 6), pitch("2026-07-06", 6 + 2 / 3, 1, 5, 2, 7)], "pitching");
  assert.equal(t.outs, 36);
  assert.equal(t.ip, 12);
  assert.equal(t.era, (3 * 27) / 36);
  assert.equal(t.whip, ((3 + 9) * 3) / 36);
});

test("gameLogView: Last 10, Last 30 and Season take the newest games; Total sums them", () => {
  const l10 = gameLogView(SEASON, "hitting", "last10");
  assert.equal(l10.games.length, 10);
  assert.equal(l10.games[0].game.date, "2026-07-05");
  assert.equal(l10.total.games, 10);
  assert.equal(l10.total.ab, 40);
  assert.equal(l10.total.hits, 5);
  assert.equal(l10.total.avg, 5 / 40);
  assert.equal(l10.span, null);
  assert.equal(gameLogView(SEASON, "hitting", "last30").games.length, 30);
  const all = gameLogView(SEASON, "hitting", "season");
  assert.equal(all.games.length, 35);
  assert.equal(all.total.hits, 17);
  assert.deepEqual(all.season, { first: "2026-06-01", last: "2026-07-05" });
});

test("gameLogView: each game carries its own rates (that game alone), a dash-worthy null with no at-bats", () => {
  const rows = [hit("2026-07-02", { pa: 1, hbp: 1 }), hit("2026-07-01", { pa: 5, ab: 3, hits: 1, doubles: 1, tb: 2, bb: 1, sf: 1 })];
  const v = gameLogView(rows, "hitting", "season");
  assert.equal(v.games[0].line.avg, null);
  assert.equal(v.games[0].line.slg, null);
  assert.equal(v.games[0].line.obp, 1);
  assert.equal(v.games[1].line.avg, 1 / 3);
  assert.equal(v.games[1].line.obp, 2 / 5);
  assert.equal(v.games[1].line.slg, 2 / 3);
});

test("gameLogView: Dates keeps the games inside the span, ends included; open ends run to the season's edges", () => {
  const v = gameLogView(SEASON, "hitting", "dates", { from: "2026-06-10", to: "2026-06-15" });
  assert.deepEqual(v.games.map((g) => g.game.date), ["2026-06-15", "2026-06-14", "2026-06-13", "2026-06-12", "2026-06-11", "2026-06-10"]);
  assert.equal(v.total.games, 6);
  assert.deepEqual(v.span, { from: "2026-06-10", to: "2026-06-15" });
  const open = gameLogView(SEASON, "hitting", "dates");
  assert.equal(open.games.length, 35);
  assert.deepEqual(open.span, { from: "2026-06-01", to: "2026-07-05" });
  assert.deepEqual(gameLogView(SEASON, "hitting", "dates", { from: "2026-07-01", to: null }).span, { from: "2026-07-01", to: "2026-07-05" });
});

test("gameLogView: dates picked backwards are swapped; a span with no games is empty", () => {
  const v = gameLogView(SEASON, "hitting", "dates", { from: "2026-06-15", to: "2026-06-10" });
  assert.equal(v.games.length, 6);
  assert.deepEqual(v.span, { from: "2026-06-10", to: "2026-06-15" });
  const none = gameLogView(SEASON, "hitting", "dates", { from: "2026-08-10", to: "2026-08-12" });
  assert.equal(none.games.length, 0);
  assert.equal(none.total.games, 0);
  assert.deepEqual(orderedSpan({ from: "2026-06-15", to: "2026-06-10" }), { from: "2026-06-10", to: "2026-06-15" });
  assert.deepEqual(orderedSpan({ from: "2026-06-15", to: null }), { from: "2026-06-15", to: null });
});

test("gameLogView: pitchers' Total sums innings in thirds with ERA and WHIP for the selection", () => {
  const rows = [pitch("2026-07-06", 6 + 2 / 3, 1, 5, 2, 7), pitch("2026-07-01", 5 + 1 / 3, 2, 4, 1, 6), pitch("2026-06-25", 0, 2, 2, 1, 0)];
  const v = gameLogView(rows, "pitching", "last10");
  assert.equal(v.total.ip, 12);
  assert.equal(v.total.era, (5 * 27) / 36);
  assert.equal(v.total.whip, ((4 + 11) * 3) / 36);
  assert.equal(v.games[0].line.era, 27 / 20);
  assert.equal(v.games[2].line.era, null);
});

test("gameLogView: a season with no games", () => {
  const v = gameLogView([] as ReturnType<typeof hit>[], "hitting", "dates");
  assert.equal(v.season, null);
  assert.equal(v.span, null);
  assert.equal(v.total.games, 0);
});

test("gameLogRecord: the club's wins and losses in the games shown, a game with no result in neither", async () => {
  const { gameLogRecord } = await import("./gameLog");
  assert.equal(gameLogRecord([{ game: { won: true } }, { game: { won: false } }, { game: { won: true } }, { game: { won: null } }]), "2-1");
  assert.equal(gameLogRecord([]), "0-0");
});

test("gameLogSum: each key summed across the games, innings in decimal thirds", () => {
  assert.deepEqual(gameLogSum([pitch("2026-07-01", 6 + 1 / 3, 2, 5, 1, 7), pitch("2026-07-06", 5 + 2 / 3, 3, 6, 2, 4)]), { games: 2, ip: 12, er: 5, h: 11, bb: 3, so: 11, hr: 0 });
  assert.deepEqual(gameLogSum([]), {});
});

test("gameLogMonths: newest month first, each month's games in the order given, labelled by name", () => {
  const rows = [hit("2026-05-02"), hit("2026-05-01"), hit("2026-04-30"), hit("2026-03-27")];
  const months = gameLogMonths(rows);
  assert.deepEqual(months.map((m) => [m.key, m.label, m.games.map((g) => g.date)]), [
    ["2026-05", "May", ["2026-05-02", "2026-05-01"]],
    ["2026-04", "April", ["2026-04-30"]],
    ["2026-03", "March", ["2026-03-27"]],
  ]);
  assert.deepEqual(gameLogMonths([{ date: "someday" }]), [], "a row with no ISO day is left out");
});
