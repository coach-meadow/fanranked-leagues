import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveMilbScoring, validateMilbScoring, milbToStatLine, milbOuts, rookieStatus } from "./milbScoring";

test("milb scoring settings, stat mapping by level and weight, innings to outs, rookie status", () => {
  assert.deepEqual(resolveMilbScoring({}), { enabled: false, levels: ["AAA", "AA"], weight: 1 });
  assert.deepEqual(resolveMilbScoring({ scoring: { milb: { enabled: true, levels: ["A+", "junk"], weight: 0.5 } } }), { enabled: true, levels: ["A+"], weight: 0.5 });
  assert.equal(validateMilbScoring({ enabled: true, levels: ["AAA"], weight: 1 }), null);
  assert.match(validateMilbScoring({ levels: ["Rookie"] }) ?? "", /AAA, AA/);
  assert.match(validateMilbScoring({ weight: 3 }) ?? "", /at most 2/);
  assert.equal(milbOuts({ outs: 37, ip: 12.3 }), 37, "stored outs win");
  assert.equal(milbOuts({ ip: 6.3 }), 19, "an older row's decimal innings: 6.3 is 19 outs, not 20 (ING-3)");
  assert.equal(milbOuts({ ip: 6.7 }), 20);
  assert.equal(milbOuts({ ip: 127.3 }), 382);
  assert.equal(milbOuts({ ip: 0 }), 0);
  assert.equal(milbOuts({}), 0);
  const rows = [
    { playerType: "hitter", level: "AAA", statsJson: { ab: 100, h: 30, doubles: 5, triples: 1, hr: 8, r: 20, rbi: 25, sb: 4, bb: 12, so: 30, hbp: 1, g: 30, pa: 115 } },
    { playerType: "hitter", level: "A", statsJson: { ab: 50, h: 20, hr: 3, r: 10, rbi: 10 } },
    { playerType: "pitcher", level: "AA", statsJson: { outs: 61, ip: 20.3, w: 2, sv: 1, so: 25, bb: 8, h: 15, er: 6, hr: 2, g: 5, gs: 4 } },
  ];
  const line = milbToStatLine(rows, { enabled: true, levels: ["AAA", "AA"], weight: 1 });
  assert.equal(line.HR, 8, "the A-ball line is not counted");
  assert.equal(line.AB, 100); assert.equal(line.H, 30); assert.equal(line.K_B, 30); assert.equal(line["2B"], 5);
  assert.equal(line.K_P, 25); assert.equal(line.OUTS, 61); assert.equal(line.ER, 6); assert.equal(line.H_P, 15); assert.equal(line.BB_P, 8);
  const half = milbToStatLine(rows, { enabled: true, levels: ["AAA"], weight: 0.5 });
  assert.equal(half.HR, 4); assert.equal(half.AB, 50); assert.equal(half.K_P, undefined);
  assert.equal(half.G, 30, "games played are a count of games, never weighted: the games cap reads them (NF-2)");
  const halfPitch = milbToStatLine(rows, { enabled: true, levels: ["AA"], weight: 0.5 });
  assert.equal(halfPitch.GS, 4, "starts are not weighted: the starts cap reads them");
  assert.equal(halfPitch.G_P, 5);
  assert.equal(halfPitch.K_P, 12.5, "counting stats still are");
  assert.equal(rookieStatus({ careerAb: 40, careerIp: 0, milbThisSeason: true, prospect: false }), true);
  assert.equal(rookieStatus({ careerAb: 200, careerIp: 0, milbThisSeason: true, prospect: true }), false);
  assert.equal(rookieStatus({ careerAb: null, careerIp: null, milbThisSeason: false, prospect: false }), false);
  assert.equal(rookieStatus({ careerAb: null, careerIp: null, milbThisSeason: false, prospect: true }), true);
});
