/** The Players screen's two-line row grid: rank, lead, the stats (rate stats 48px, counting stats growing), value. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { playersGrid } from "./playersGrid";

test("the dynasty sample's hitters: rank, H/AB, six counting stats that grow, three rate stats, the value", () => {
  const g = playersGrid(["R", "H", "2B", "HR", "RBI", "SB", "AVG", "OBP", "SLG"]);
  assert.equal(g, "40px 60px minmax(40px,1fr) minmax(40px,1fr) minmax(40px,1fr) minmax(40px,1fr) minmax(40px,1fr) minmax(40px,1fr) 48px 48px 48px 56px");
});

test("a rate stat in the middle of a pitcher's line is 48px where it sits", () => {
  assert.equal(playersGrid(["W", "ERA", "K_P"]), "40px 60px minmax(40px,1fr) 48px minmax(40px,1fr) 56px");
});

test("no categories leave the rank, the lead cell and the value", () => {
  assert.equal(playersGrid([]), "40px 60px 56px");
});

test("a long line never wraps: every category gets its own track", () => {
  const keys = ["R", "H", "2B", "3B", "HR", "RBI", "SB", "BB", "K_B", "AVG", "OBP", "SLG"];
  assert.equal(playersGrid(keys).split(" ").length, keys.length + 3);
});

test("a long head sets its track's least width; K% and BAA are rates", () => {
  assert.equal(playersGrid(["HR", "R_RBI", "KPCT"], { R_RBI: 71.4 }), "40px 60px minmax(40px,1fr) minmax(72px,1fr) 48px 56px");
  assert.equal(playersGrid(["OAVG"], { OAVG: 30 }), "40px 60px 48px 56px", "a head that fits keeps the track");
});
