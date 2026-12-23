/** The field's round by date: placeholder DS rows posted early must not read "DS round" before the Wild Card. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldOn, aliveTeams } from "./daySchedule";

const g = (pk: number, round: string, date: string, home: number, away: number) => ({ gamePk: pk, seriesRound: round, gameDate: date, homeTeamId: home, awayTeamId: away, status: "Scheduled" }) as any;
const WC = [g(1, "WC", "2026-09-29", 110, 111), g(2, "WC", "2026-09-29", 116, 117), g(3, "WC", "2026-09-29", 121, 133), g(4, "WC", "2026-09-29", 135, 143),
  g(5, "WC", "2026-09-30", 110, 111), g(6, "WC", "2026-10-01", 116, 117)];
const DS = [g(11, "DS", "2026-10-03", 114, 4614), g(12, "DS", "2026-10-03", 119, 4947), g(13, "DS", "2026-10-04", 147, 5528), g(14, "DS", "2026-10-04", 158, 5529)];
const ALL = [...WC, ...DS];
/** The mirror as of the end of `day`: games on or before it are Final ("started" reads games that have begun). */
const asOf = (day: string) => ALL.map((x) => (x.gameDate <= day ? { ...x, status: "Final" } : x));

test("before the first Wild Card game: no round, not started, even with DS placeholder rows mirrored", () => {
  assert.ok(aliveTeams(ALL).alive.size > 0, "the DS placeholder rows are in the mirror");
  const f = fieldOn(asOf("2026-09-28"), "2026-09-28");
  assert.equal(f.latestRound, null);
  assert.equal(f.started, false);
});

test("during the Wild Card: the round is WC", () => {
  for (const day of ["2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02"]) {
    const f = fieldOn(asOf(day), day);
    assert.equal(f.latestRound, "WC", day);
    assert.equal(f.started, true);
  }
  assert.equal(fieldOn(asOf("2026-09-29"), "2026-09-29").alive.size, 12, "every Wild Card club and bye club stays alive");
});

test("once the Division Series starts: the round is DS", () => {
  const f = fieldOn(asOf("2026-10-03"), "2026-10-03");
  assert.equal(f.latestRound, "DS");
  assert.equal(f.started, true);
});

test("no postseason rows: no round, not started", () => {
  assert.deepEqual(fieldOn([], "2026-10-05"), { alive: new Set(), latestRound: null, started: false });
});
