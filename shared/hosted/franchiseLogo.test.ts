import { test } from "node:test";
import assert from "node:assert/strict";
import { franchiseLogo } from "./franchiseLogo";

test("franchiseLogo reads settings.logos by team, null when missing or empty", () => {
  const s = { logos: { a: "https://img/a.png", b: "" } };
  assert.equal(franchiseLogo(s, "a"), "https://img/a.png");
  assert.equal(franchiseLogo(s, "b"), null);
  assert.equal(franchiseLogo(s, "c"), null);
  assert.equal(franchiseLogo(null, "a"), null);
  assert.equal(franchiseLogo(s, null), null);
});
