import { test } from "node:test";
import assert from "node:assert/strict";
import { validateIntlEntry, normalizeIntlEntry, matchIntlName } from "./intl";

test("intl entries validate, normalize, and match database names loosely", () => {
  assert.equal(validateIntlEntry({ name: "Munetaka Murakami", origin: "NPB", club: "Yakult Swallows", positions: ["3B", "1B"], age: 27, postingYear: 2027 }), null);
  assert.match(validateIntlEntry({ name: "M" }) ?? "", /name/);
  assert.match(validateIntlEntry({ name: "Someone", origin: "MLB" }) ?? "", /origin/);
  assert.match(validateIntlEntry({ name: "Someone", age: 9 }) ?? "", /age/);
  const n = normalizeIntlEntry({ name: "  Kona Takahashi ", origin: "KBO", positions: ["sp"], club: "" });
  assert.equal(n.name, "Kona Takahashi"); assert.equal(n.origin, "KBO"); assert.deepEqual(n.positions, ["SP"]); assert.equal(n.club, null);
  assert.equal(normalizeIntlEntry({ name: "X", origin: "nope" }).origin, "NPB");
  const pool = [{ id: "a", name: "Munetaka Murakami" }, { id: "b", name: "Jose Ramirez" }, { id: "c", name: "José Ramírez" }];
  assert.equal(matchIntlName("MUNETAKA MURAKAMI", pool)!.id, "a");
  assert.equal(matchIntlName("Jose Ramirez", pool), null, "two database rows collide, so no link");
  assert.equal(matchIntlName("Nobody", pool), null);
});

test("the board's words (moved from IntlBoard.tsx)", async () => {
  const { intlLine, intlName, intlStatus, intlStatusLabel, intlEmptyNote, INTL_AVAILABLE } = await import("./intl");
  const row = { name: "Munetaka Murakami", club: "Yakult Swallows", positions: ["3B", "1B"], age: 26, postingYear: 2026, note: "Big power", playerId: null, player: null, rosteredBy: null };
  assert.equal(intlName(row), "Munetaka Murakami");
  assert.equal(intlLine(row), "3B, 1B · Yakult Swallows · 26 · posts 2026 · Big power");
  assert.equal(intlStatus(row), "overseas");
  assert.equal(intlStatusLabel(row, () => null), "Overseas");
  const linked = { ...row, club: null, age: null, postingYear: null, note: null, playerId: "p1", player: { name: "M. Murakami", team: "CHW", positions: ["3B"] } };
  assert.equal(intlName(linked), "M. Murakami");
  assert.equal(intlLine(linked), "3B");
  assert.equal(intlStatusLabel(linked, () => "Bob's Team"), INTL_AVAILABLE);
  assert.equal(intlStatusLabel({ ...linked, rosteredBy: "f1" }, () => "Bob's Team"), "Bob's Team");
  assert.equal(intlStatusLabel({ ...linked, rosteredBy: "f1" }, () => null), "Rostered");
  assert.equal(intlEmptyNote(false), "No overseas players on the board yet.");
  assert.match(intlEmptyNote(true), /^No overseas players on the board yet\. Add the NPB and KBO names/);
});
