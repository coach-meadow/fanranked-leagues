import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCardDate, CARD_DATE_PAST_DAYS, CARD_DATE_FUTURE_DAYS } from "./shareCard";

const TODAY = "2026-10-03";

test("parseCardDate: no date means today", () => {
  assert.equal(parseCardDate(undefined, TODAY), TODAY);
  assert.equal(parseCardDate("", TODAY), TODAY);
});

test("parseCardDate: a real YYYY-MM-DD inside the window passes through", () => {
  assert.equal(parseCardDate("2026-10-03", TODAY), "2026-10-03");
  assert.equal(parseCardDate("2026-04-01", TODAY), "2026-04-01");
  assert.equal(parseCardDate("2025-07-15", TODAY), "2025-07-15");
  assert.equal(parseCardDate("2026-10-20", TODAY), "2026-10-20");
});

test("parseCardDate: anything else is rejected", () => {
  for (const bad of [
    "2026-10-3",
    "20261003",
    "2026-13-01",
    "2026-02-30",
    "2026-10-03T00:00:00Z",
    "2026-10-03 ",
    "tomorrow",
    "2026-10-03&x=1",
    "../../etc",
    ["2026-10-03"],
    { a: 1 },
    42,
  ]) {
    assert.equal(parseCardDate(bad, TODAY), null, JSON.stringify(bad));
  }
});

test("parseCardDate: dates outside the window are rejected", () => {
  const shift = (days: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  assert.equal(parseCardDate(shift(-CARD_DATE_PAST_DAYS), TODAY), shift(-CARD_DATE_PAST_DAYS));
  assert.equal(parseCardDate(shift(-CARD_DATE_PAST_DAYS - 1), TODAY), null);
  assert.equal(parseCardDate(shift(CARD_DATE_FUTURE_DAYS), TODAY), shift(CARD_DATE_FUTURE_DAYS));
  assert.equal(parseCardDate(shift(CARD_DATE_FUTURE_DAYS + 1), TODAY), null);
  assert.equal(parseCardDate("1999-01-01", TODAY), null);
  assert.equal(parseCardDate("9999-12-31", TODAY), null);
});
