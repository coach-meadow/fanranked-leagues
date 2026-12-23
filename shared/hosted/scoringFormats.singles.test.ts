import { test } from "node:test";
import assert from "node:assert/strict";
import { pointsScore, h2hPoints, sumStatLines } from "./scoringFormats";

// Singles score at the league's 1B weight. The ledger has no
// 1B stat (the box score gives H, 2B, 3B, HR), so points derive it.
test("a 3-hit day with a double and a homer scores one single at weight 1", () => {
  assert.equal(pointsScore({ H: 3, "2B": 1, HR: 1 }, { "1B": 1 }), 1);
  assert.equal(pointsScore({ H: 3, "2B": 1, HR: 1 }, { "1B": 1, "2B": 2, HR: 4 }), 7);
});

test("a stored 1B (withSingles, imported lines) still wins over the derivation", () => {
  assert.equal(pointsScore({ H: 3, "2B": 1, HR: 1, "1B": 1 }, { "1B": 2 }), 2);
});

test("a pitcher-only line scores no singles", () => {
  assert.equal(pointsScore({ OUTS: 18, H_P: 5, K_P: 7 }, { "1B": 1, IP: 3, K_P: 1 }), 25);
});

test("team totals summed from several ledger lines derive singles once, and h2h points use them", () => {
  const a = sumStatLines([{ H: 2, "2B": 1 }, { H: 1 }]);
  const b = { H: 1, HR: 1 };
  const r = h2hPoints(a, b, { "1B": 1, "2B": 2, HR: 4 });
  // Without singles this read 2 to 4, a loss; with them it is a 4-4 tie.
  assert.deepEqual(r, { a: 4, b: 4, winner: "tie" });
});
