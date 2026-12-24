import test from "node:test";
import assert from "node:assert/strict";
import { evenStatWidth, oneWayShade, twoWayShade } from "./leagueStats";

const measure = (t: string, _w: string, px: number) => t.length * px * 0.5;

test("every stat column takes the width of the widest header or value", () => {
  assert.equal(evenStatWidth(["R", "SLG"], [["1", "1.000"], ["12", ".561"]], { measure, min: 0 }), Math.ceil(5 * 13 * 0.5) + 16);
  assert.equal(evenStatWidth(["R"], [["1", null]], { measure }), 44, "never super narrow");
});

test("shades run red to clear to green", () => {
  assert.equal(twoWayShade(1), "rgba(47,125,50,0.300)");
  assert.equal(twoWayShade(0), "rgba(180,35,24,0.300)");
  assert.equal(twoWayShade(0.5), "rgba(47,125,50,0.000)");
  assert.equal(twoWayShade(0.25), "rgba(180,35,24,0.150)");
  assert.equal(oneWayShade(0), undefined);
  assert.equal(oneWayShade(2), oneWayShade(1));
});
