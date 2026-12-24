import { test } from "node:test";
import assert from "node:assert/strict";
import { along, spreadDots } from "./leagueMapPlot";

const box = { left: 0, right: 360, top: 24, bottom: 192 };

test("twenty crowded dots end up apart and inside the box, the same way every time", () => {
  const dots = Array.from({ length: 20 }, (_, i) => ({ x: 160 + (i % 4) * 6, y: 90 + (i % 5) * 4, r: i ? 13 : 16 }));
  const out = spreadDots(dots, box);
  out.forEach((a, i) => {
    assert.ok(a.x >= a.r - 0.01 && a.x <= 360 - a.r + 0.01 && a.y >= 24 + a.r - 0.01 && a.y <= 192 - a.r + 0.01);
    out.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > a.r + b.r - 1, "no dot covers another"));
  });
  assert.deepEqual(spreadDots(dots, box), out);
});

test("dots with room stay where their numbers put them, and level teams sit in the middle", () => {
  const dots = [{ x: 50, y: 60, r: 13 }, { x: 200, y: 150, r: 13 }];
  assert.deepEqual(spreadDots(dots, box), dots);
  assert.equal(along(26, [25, 27], 0, 100), 50);
  assert.equal(along(26, [26, 26], 0, 100), 50);
});
