import { test } from "node:test";
import assert from "node:assert/strict";
import { diffSettingsPatch, sameValue } from "./settingsDiff";

test("diffSettingsPatch: only the keys the commissioner changed go out", () => {
  const base = {
    scoring: { format: "points", weights: { HR: 4, R: 1 }, customCats: [] },
    dues: { amount: 50, payouts: [{ place: 1, pct: 100 }], perTeam: { a: 20 } },
    trades: { review: "none", votesToVeto: 4 },
  };
  // Another panel changed dues.perTeam on the server; the form still holds the old copy and edits only weights.
  const next = {
    scoring: { format: "points", weights: { HR: 4, R: -1 }, customCats: [] },
    dues: { amount: 50, payouts: [{ place: 1, pct: 100 }], perTeam: { a: 20 } },
    trades: { review: "none", votesToVeto: 4 },
  };
  assert.deepEqual(diffSettingsPatch(base, next), { scoring: { weights: { HR: 4, R: -1 } } });
});

test("diffSettingsPatch: new sections go whole, unchanged ones stay out, key order does not matter", () => {
  const base = { trades: { review: "none", votesToVeto: 4 }, divisions: { names: [], assignments: {} } };
  const next = { trades: { votesToVeto: 4, review: "none" }, divisions: { names: [], assignments: {} }, playoffs: { teams: 4 } };
  assert.deepEqual(diffSettingsPatch(base, next), { playoffs: { teams: 4 } });
  assert.deepEqual(diffSettingsPatch(next, next), {});
});

test("diffSettingsPatch: a changed list replaces whole, a cleared value goes out as null", () => {
  const base = { scoring: { categories: ["R", "HR"], lowerIsBetter: ["ERA"] }, cap: { faabRatio: 2 } };
  const next = { scoring: { categories: ["R", "HR", "SB"], lowerIsBetter: ["ERA"] }, cap: { faabRatio: null } };
  assert.deepEqual(diffSettingsPatch(base, next), { scoring: { categories: ["R", "HR", "SB"] }, cap: { faabRatio: null } });
});

test("sameValue: undefined keys and key order are ignored", () => {
  assert.equal(sameValue({ a: 1, b: undefined }, { a: 1 }), true);
  assert.equal(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 }), true);
  assert.equal(sameValue([1, 2], [2, 1]), false);
});

test("diffSettingsPatch: keys the league never stored still go out, so form defaults are written", () => {
  const stored = { scoring: { format: "points" }, trades: { review: "none" } };
  const base = { scoring: { format: "points", weights: { HR: 4 } }, trades: { review: "none" }, roster: { slots: { C: 1 } } };
  // Nothing changed in the form, but weights and the roster section were never saved.
  assert.deepEqual(diffSettingsPatch(base, base, stored), { scoring: { weights: { HR: 4 } }, roster: { slots: { C: 1 } } });
  // Once saved, the same form sends nothing.
  assert.deepEqual(diffSettingsPatch(base, base, base), {});
});

test("diffSettingsPatch: a calendar date the commissioner cleared, or Reset to Defaults, goes out as null", () => {
  const base = { calendar: { tradeDeadline: "2027-08-01", seasonEnd: "2027-09-26" } };
  assert.deepEqual(diffSettingsPatch(base, { calendar: { seasonEnd: "2027-09-26" } }, base), { calendar: { tradeDeadline: null } });
  assert.deepEqual(diffSettingsPatch(base, { calendar: {} }, base), { calendar: { tradeDeadline: null, seasonEnd: null } });
  // Other sections still never clear a key by dropping it.
  const t = { trades: { review: "vote", votesToVeto: 4 } };
  assert.deepEqual(diffSettingsPatch(t, { trades: { review: "vote" } }, t), {});
});
