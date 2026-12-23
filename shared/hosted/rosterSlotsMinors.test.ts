import { test } from "node:test";
import assert from "node:assert/strict";
import { slotEligible, ineligibleReason } from "./rosterSlots";

test("MiLB spot: prospects and players in the minors fit; everyone else does not", () => {
  assert.equal(slotEligible({ positions: ["2B"], prospect: true }, "MiLB"), true);
  assert.equal(slotEligible({ positions: ["2B"], inMinors: true }, "MiLB"), true);
  assert.equal(slotEligible({ positions: ["2B"] }, "MiLB"), false);
  assert.match(ineligibleReason({ positions: ["2B"] }, "MiLB") ?? "", /players in the minors/);
  assert.equal(ineligibleReason({ positions: ["2B"], inMinors: true }, "MiLB"), null);
});
