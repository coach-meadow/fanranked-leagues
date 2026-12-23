import { test } from "node:test";
import assert from "node:assert/strict";
import { overlayTeamLog } from "./teamLogStints";
import { coalesceStints, stintsByRef, type Stint } from "./tradeHistoryStints";
import type { TeamLogSeason } from "./teamLog";

const row = (segs: TeamLogSeason["segs"]): TeamLogSeason => ({
  v: 1, season: 2018, source: "yahoo", window: { start: "2018-03-29", end: "2018-09-30" }, cursor: "2018-09-30", days: 186, complete: true,
  players: [{ ref: "y:1", name: "A", side: "H", mlbam: 1 }], owners: ["A", "B"], segs, calls: 0, updatedAt: "",
});
const st = (owner: string, from: string, to: string | null, extra: Partial<Stint> = {}): Stint => ({ ref: "y:1", owner, from, to, via: "carry", out: null, ...extra });

test("log holds replace the rebuilt stints inside the season and join the offseason ones", () => {
  // Rebuilt: A all along, traded to B on Jul 10 at 5pm. Log: A through Jul 10, B from Jul 11.
  const rebuilt = [st("A", "2017-10-02T00:00:00.000Z", "2018-07-10T21:00:00.000Z", { out: "trade", outKey: "tr.9" }), st("B", "2018-07-10T21:00:00.000Z", null, { via: "trade", inKey: "tr.9" })];
  const log = row([[0, 0, 0, 103, "a"], [0, 1, 104, 185, "b"]]);
  const out = stintsByRef(coalesceStints(overlayTeamLog(rebuilt, [{ row: log, through: "2018-09-30" }]))).get("y:1")!;
  assert.equal(out.length, 2);
  assert.equal(out[0].owner, "A");
  assert.equal(out[0].from, "2017-10-02T00:00:00.000Z");
  assert.equal(out[0].to, "2018-07-10T21:00:00.000Z");
  assert.equal(out[0].out, "trade");
  assert.equal(out[0].outKey, "tr.9");
  assert.equal(out[1].owner, "B");
  assert.equal(out[1].via, "trade");
  assert.equal(out[1].from, "2018-07-10T21:00:00.000Z");
  assert.equal(out[1].to, null);
});

test("a player the replay missed dropping ends when the log says", () => {
  const rebuilt = [st("A", "2018-03-29T00:00:00.000Z", null, { gap: "unrecorded_join" })];
  const log = row([[0, 0, 0, 40, "a"]]);
  const out = stintsByRef(coalesceStints(overlayTeamLog(rebuilt, [{ row: log, through: "2018-09-30" }]))).get("y:1")!;
  assert.equal(out.length, 2);
  assert.equal(out[0].to, "2018-05-09T00:00:00.000Z");
  assert.equal(out[0].out, "drop");
  assert.equal(out[0].gap, undefined);
  assert.equal(out[1].from, "2018-10-01T00:00:00.000Z");
});

test("a season in progress covers only through the last day read", () => {
  const rebuilt = [st("A", "2018-03-29T00:00:00.000Z", null)];
  const log = { ...row([[0, 0, 0, 50, "a"]]), complete: false, cursor: "2018-05-19" };
  const out = stintsByRef(coalesceStints(overlayTeamLog(rebuilt, [{ row: log, through: "2018-05-19" }]))).get("y:1")!;
  assert.equal(out.length, 1);
  assert.equal(out[0].to, null);
});

test("native seasons keep their own stints", () => {
  const rebuilt = [st("A", "2018-03-29T00:00:00.000Z", null)];
  const log = { ...row([[0, 1, 0, 185, "a"]]), source: "native" as const };
  assert.deepEqual(overlayTeamLog(rebuilt, [{ row: log, through: "2018-09-30" }]), rebuilt);
});
