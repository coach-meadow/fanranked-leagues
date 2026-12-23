import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { coverCrop, focalInCrop } from "./focalCrop";

describe("focal crop", () => {
  test("no point: plain centred cover", () => {
    // 3:2 source into a 1200x630 card: width-bound, 170px vertical overflow split evenly.
    const c = coverCrop(1200, 800, 1200, 630, null);
    assert.equal(c.scale, 1);
    assert.equal(c.offsetX, 0);
    assert.equal(c.offsetY, 85);
  });

  test("a point in the middle of the picture is centred in the box", () => {
    // Square box from a 3:2 source: height-bound, image 945 wide, overflow 315.
    const c = coverCrop(1200, 800, 630, 630, { x: 50, y: 50 });
    assert.equal(Math.round(c.width), 945);
    assert.equal(Math.round(c.offsetX), 158);
    assert.equal(c.offsetY, 0);
    assert.deepEqual(focalInCrop(1200, 800, 630, 630, { x: 50, y: 50 }), { x: 50, y: 50 });
  });

  test("a point near an edge slides as far as the picture allows, never past it", () => {
    // Point at 17% across on a tall box: centring would need a negative offset, so it clamps to 0.
    const c = coverCrop(1200, 800, 380, 530, { x: 17, y: 24 });
    assert.equal(c.offsetX, 0);
    // The point then sits left of centre in the box, but in view.
    const p = focalInCrop(1200, 800, 380, 530, { x: 17, y: 24 });
    assert.ok(p.x > 0 && p.x < 50, `x=${p.x}`);
    // A far-right point clamps at the other edge.
    const r = coverCrop(1200, 800, 380, 530, { x: 100, y: 50 });
    assert.equal(Math.round(r.offsetX), Math.round(r.width - 380));
  });

  test("the mapped point is where the social card shows it", () => {
    // Face at (50%, 15%) of a portrait 800x1200: scaled to 1200x1800, centring the
    // face would need offset 270-315 < 0, so it clamps to 0 and the face sits at 43%.
    assert.deepEqual(focalInCrop(800, 1200, 1200, 630, { x: 50, y: 15 }), { x: 50, y: 43 });
    // A face lower down IS centred: offset = 0.6*1800-315 = 765, face at 315/630 = 50%.
    assert.deepEqual(focalInCrop(800, 1200, 1200, 630, { x: 50, y: 60 }), { x: 50, y: 50 });
  });
});
