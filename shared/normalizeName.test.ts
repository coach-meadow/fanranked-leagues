import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizePlayerName,
  normalizeNameLoose,
  normalizeNameKey,
  stripGenerationalSuffix,
  stripAccents,
} from "./normalizeName";

test("normalizePlayerName: lowercase, accents gone, END suffix gone, punctuation kept", () => {
  assert.equal(normalizePlayerName("José Ramírez"), "jose ramirez");
  assert.equal(normalizePlayerName("Ronald Acuña Jr."), "ronald acuna");
  assert.equal(normalizePlayerName("Ken Griffey Jr"), "ken griffey");
  assert.equal(normalizePlayerName("Michael Harris II"), "michael harris");
  assert.equal(normalizePlayerName("Lourdes Gurriel Jr."), "lourdes gurriel");
  // punctuation is kept on purpose (O'Neill, A.J.)
  assert.equal(normalizePlayerName("Tyler O'Neill"), "tyler o'neill");
  assert.equal(normalizePlayerName("A.J. Puk"), "a.j. puk");
  // "JR Ritchie" starts with a suffix-looking token; must not be stripped
  assert.equal(normalizePlayerName("JR Ritchie"), "jr ritchie");
});

test("normalizeNameLoose: letters+spaces only, collapsed; suffix NOT stripped", () => {
  assert.equal(normalizeNameLoose("Tyler O'Neill"), "tyler oneill");
  assert.equal(normalizeNameLoose("A.J.  Puk"), "aj puk");
  assert.equal(normalizeNameLoose("Ronald Acuña Jr."), "ronald acuna jr");
  assert.equal(normalizeNameLoose("  Shohei   Ohtani "), "shohei ohtani");
});

test("stripGenerationalSuffix: one END suffix incl. V, trimmed; leading 'jr' untouched", () => {
  assert.equal(stripGenerationalSuffix("ronald acuna jr"), "ronald acuna");
  assert.equal(stripGenerationalSuffix("michael harris ii"), "michael harris");
  assert.equal(stripGenerationalSuffix("some name v"), "some name");
  assert.equal(stripGenerationalSuffix("jr ritchie"), "jr ritchie");
  assert.equal(stripGenerationalSuffix("Griffey JR"), "Griffey");
});

test("normalizeNameKey: the scraper ladder (loose + suffix); was football/adpMatch normalizeAdpName", () => {
  // The exact assertions that used to live in adpService.test.ts.
  assert.equal(normalizeNameKey("Amon-Ra St. Brown"), "amonra st brown");
  assert.equal(normalizeNameKey("Ka'imi Fairbairn"), "kaimi fairbairn");
  assert.equal(normalizeNameKey("Marvin Harrison Jr."), "marvin harrison");
  assert.equal(normalizeNameKey("Brian Thomas Jr"), "brian thomas");
  assert.equal(normalizeNameKey("José Ramírez"), "jose ramirez");
  assert.equal(normalizeNameKey("  Josh   Allen  "), "josh allen");
  // Structural identity with BaseScraper's two-step ladder.
  for (const n of ["Ronald Acuña Jr.", "Michael Harris II", "JR Ritchie", "Luis Garcia Jr.", "Vladimir Guerrero Jr."]) {
    assert.equal(normalizeNameKey(n), stripGenerationalSuffix(normalizeNameLoose(n)));
  }
});

test("G1 corpus check: the names that keep the three local variants local", () => {
  // fantrax/playerMapping keeps digits and strips the suffix BEFORE punctuation.
  assert.equal(normalizeNameKey("San Francisco 49ers"), "san francisco ers"); // fantrax: "san francisco 49ers"
  assert.equal(normalizeNameKey("Ritchie, J.R."), "ritchie"); // fantrax: "ritchie jr"
  // lib/ownershipGapReport keeps parentheses (only . ' - removed).
  assert.equal(normalizeNameKey("Shohei Ohtani (Batter)"), "shohei ohtani batter"); // ownership: "shohei ohtani (batter)"
  // client CSVImportDialog keeps hyphens.
  assert.equal(normalizeNameKey("Pete Crow-Armstrong"), "pete crowarmstrong"); // csv: "pete crow-armstrong"
  assert.equal(normalizeNameKey("Ha-Seong Kim"), "haseong kim"); // csv: "ha-seong kim"
});

test("stripAccents only removes combining marks", () => {
  assert.equal(stripAccents("Peña Ñ é"), "Pena N e");
});
