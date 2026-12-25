/** Public Game Log tab payload (playerGameLog.ts): newest-first rows and last-10 / last-30 / season totals. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { gameLogTotals, playerGameLogOf, getGameLog, type GameLogRow } from "./playerGameLog";

const hit = (date: string, stats: Partial<Record<string, number>>): GameLogRow => ({
  date,
  gamePk: null,
  opp: "SEA",
  home: true,
  won: null,
  stats: { games: 1, pa: 0, ab: 0, hits: 0, doubles: 0, triples: 0, hr: 0, runs: 0, rbi: 0, sb: 0, cs: 0, bb: 0, so: 0, hbp: 0, sf: 0, tb: 0, ...stats } as Record<string, number>,
});

test("hitting totals: counts summed, OBP counts SF and HBP", () => {
  const rows = [
    hit("2026-07-01", { pa: 4, ab: 3, hits: 2, hr: 1, tb: 5, bb: 1 }),
    hit("2026-07-02", { pa: 5, ab: 3, hits: 1, hbp: 1, sf: 1, so: 2, tb: 1 }),
  ];
  const t = gameLogTotals(rows, "hitting");
  assert.equal(t.games, 2);
  assert.equal(t.ab, 6);
  assert.equal(t.hits, 3);
  assert.equal(t.avg, 3 / 6);
  assert.equal(t.obp, (3 + 1 + 1) / (6 + 1 + 1 + 1));
  assert.equal(t.slg, 6 / 6);
  assert.equal(t.ops, (t.obp as number) + (t.slg as number));
});

test("pitching totals: innings summed in thirds, ERA and WHIP from outs", () => {
  const p = (ip: number, er: number, h: number, bb: number, so: number): GameLogRow => ({ date: "2026-07-01", gamePk: null, opp: null, home: false, won: null, stats: { games: 1, ip, er, h, bb, so } });
  const t = gameLogTotals([p(5 + 1 / 3, 2, 4, 1, 6), p(6 + 2 / 3, 1, 5, 2, 7)], "pitching");
  assert.equal(t.outs, 36);
  assert.equal(t.ip, 12);
  assert.equal(t.era, (3 * 27) / 36);
  assert.equal(t.whip, ((3 + 9) * 3) / 36);
});

test("playerGameLogOf: newest first, last 10 / last 30 / season windows", () => {
  const rows = Array.from({ length: 35 }, (_, i) => hit(`2026-${String(5 + Math.floor(i / 28)).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`, { pa: 4, ab: 4, hits: i % 2 }));
  const log = playerGameLogOf(2026, "hitting", rows);
  assert.equal(log.rows[0].date, rows[34].date);
  assert.equal(log.totals.last10.games, 10);
  assert.equal(log.totals.last30.games, 30);
  assert.equal(log.totals.season.games, 35);
  assert.equal(log.totals.season.hits, 17);
  assert.equal(rows[0].date, "2026-05-01"); // input untouched
});

test("getGameLog maps the statsapi splits (one fetch per key)", async () => {
  // An id no other test uses: game logs are cached, and test files share a process.
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return { stats: [{ splits: [{ date: "2026-07-02", isHome: false, game: { gamePk: 9 }, stat: { plateAppearances: 4, atBats: 3, hits: 1, homeRuns: 1, sacFlies: 1 } }] }] };
  };
  const a = await getGameLog(2026, 999107, "hitting", fetcher);
  await getGameLog(2026, 999107, "hitting", fetcher);
  assert.equal(calls, 1);
  assert.equal(a[0].stats.sf, 1);
  assert.equal(a[0].stats.tb, 4);
});

test("getGameLog keeps MLB's box summary and a pitcher's decision", async () => {
  const hitting = await getGameLog(2026, 999101, "hitting", async () => ({
    stats: [{ splits: [{ date: "2026-07-31", isHome: true, stat: { summary: "2-4 | HR, 2 RBI", atBats: 4, hits: 2, homeRuns: 1 } }] }],
  }));
  assert.equal(hitting[0].summary, "2-4 | HR, 2 RBI");
  assert.equal(hitting[0].decision, null);
  const pitching = await getGameLog(2026, 999102, "pitching", async () => ({
    stats: [{ splits: [
      { date: "2026-07-01", stat: { inningsPitched: "1.0", saves: 1 } },
      { date: "2026-07-02", stat: { inningsPitched: "6.0", wins: 1 } },
      { date: "2026-07-03", stat: { inningsPitched: "0.2", holds: 1 } },
      { date: "2026-07-04", stat: { inningsPitched: "2.0" } },
    ] }],
  }));
  assert.deepEqual(pitching.map((r) => r.decision), ["SV", "W", "HLD", null]);
  assert.equal(pitching[0].summary, null);
});
