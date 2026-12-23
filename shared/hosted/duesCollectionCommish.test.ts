import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TREASURY_PARTNER_NAME, DUES_COLLECT_CHOICES, DUES_AMOUNT_HINT, collectsLabel, collectionFields, needsCollectionChoice,
} from "./duesCollection";

test("the two collection choices: the commissioner first, then the treasury partner by its one name", () => {
  assert.deepEqual(DUES_COLLECT_CHOICES.map((c) => c.key), ["self", "partner"]);
  assert.equal(DUES_COLLECT_CHOICES[1].label, TREASURY_PARTNER_NAME);
});

test("review and help copy follows the choice", () => {
  assert.equal(DUES_AMOUNT_HINT, "0 means no dues.", "who collects is said once, under Collect Dues With");
});

test("collectionFields: partner keeps a trimmed link, an empty link is left out, self drops it", () => {
  assert.deepEqual(collectionFields("partner", "  https://pay.example.com/l/1 "), { collect: "partner", partnerUrl: "https://pay.example.com/l/1" });
  assert.deepEqual(collectionFields("partner", "  "), { collect: "partner" });
  assert.deepEqual(collectionFields("self", "https://pay.example.com/l/1"), { collect: "self" });
});

test("collectsLabel and needsCollectionChoice read the saved dues", () => {
  assert.equal(collectsLabel({ dues: { amount: 100, collect: "partner" } }), "Partner");
  assert.equal(collectsLabel({ dues: { amount: 100 } }), "You");
  assert.equal(needsCollectionChoice({ dues: { amount: 100 } }), true);
  assert.equal(needsCollectionChoice({ dues: { amount: 100, collect: "self" } }), false);
  assert.equal(needsCollectionChoice({ dues: { amount: 0 } }), false);
  assert.equal(needsCollectionChoice({}), false);
});
