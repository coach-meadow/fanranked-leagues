/** The email category registry: unique keys, Title Case labels, sentence-case lines, no em-dashes, and the view. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMAIL_CATEGORIES, OPTIONAL_EMAIL_CATEGORIES, categoryUnsubscribeLabel, emailCategory, emailPreferencesView, isOptionalCategory, offCategoryLabels,
} from "./emailCategories";

const SMALL = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "per", "for", "by", "with"]);

test("registry: unique snake_case keys; Title Case labels; one sentence-case line each; no em-dashes", () => {
  const keys = EMAIL_CATEGORIES.map((c) => c.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const c of EMAIL_CATEGORIES) {
    assert.match(c.key, /^[a-z_]+$/, c.key);
    c.label.split(" ").forEach((w, i) => assert.ok(SMALL.has(w) && i > 0 ? true : /^[A-Z]/.test(w), `${c.label}: "${w}"`));
    assert.match(c.description, /^[A-Z].*\.$/, c.description);
    assert.ok(!/[—]/.test(c.label + c.description), "no em-dash");
  }
});

test("optional categories: the five a person can turn off, in display order; the rest always go", () => {
  assert.deepEqual(OPTIONAL_EMAIL_CATEGORIES.map((c) => c.key), ["league", "grand_prize", "news", "getting_started", "offers"]);
  assert.deepEqual(EMAIL_CATEGORIES.filter((c) => !c.optional).map((c) => c.key), ["account", "league_invites", "internal"]);
  assert.equal(isOptionalCategory("league"), true);
  assert.equal(isOptionalCategory("account"), false);
  assert.equal(isOptionalCategory("nope"), false);
  assert.equal(emailCategory("nope"), null);
  assert.equal(categoryUnsubscribeLabel("league"), "Unsubscribe from League Notifications");
});

test("view: every optional switch, on unless turned off; labels of the off ones in display order", () => {
  const v = emailPreferencesView("fan@example.com", new Set(["offers", "league"]), false);
  assert.deepEqual(v.categories.map((c) => [c.key, c.on]), [["league", false], ["grand_prize", true], ["news", true], ["getting_started", true], ["offers", false]]);
  assert.equal(v.available, true);
  assert.deepEqual(offCategoryLabels(new Set(["offers", "league", "account"])), ["League Notifications", "Offers and Reminders"]);
});
