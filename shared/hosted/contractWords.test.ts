/**
 * A contract's words in the league's contract list, the five-season books and the contract card: a classic league reads as always; the every-player-kept model
 * says what My Team's Contracts panel says. The four players are the explainer's (kept-label-gaps, season 2027).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contractWords, keptDealKind, keptDealLabel, keptMinorsDetail, typeLabelShown, KEPT_DEAL_WORDS, KEPT_KIND_LABELS, KEPT_ROSTER_FILTERS, type ContractFacts,
} from "./contractMode";
import { isTitleCase } from "./titleCase";

const SEASON = 2027;
const deal = (contractType: string, years: number, startSeason = SEASON): Pick<ContractFacts, "contractType" | "years" | "startSeason"> => ({ contractType, years, startSeason });
const RASMUSSEN = deal("standard", 1);   // 1-year deal, $7, floating
const RAMIREZ = deal("standard", 3);     // 3-year locked deal, $20, 2027 to 2029
const MORENO = deal("franchise", 1);     // Franchise Tag, $30, 1 season
const BONEMER = deal("rookie", 1);       // rookie, $1, in a Minors spot
const words = (c: Pick<ContractFacts, "contractType" | "years" | "startSeason">, kept: boolean, minors = false) => { const w = contractWords(c, SEASON, { kept, minors }); return [w.typeLabel, w.yearsText, w.term]; };

test("a classic league reads exactly as before, a Minors spot or not", () => {
  assert.deepEqual(words(RASMUSSEN, false), ["Standard", "Final Year", "1 Year, 2027"]);
  assert.deepEqual(words(RAMIREZ, false), ["Standard", "3 Years Left", "3 Years, 2027 to 2029"]);
  assert.deepEqual(words(MORENO, false), ["Franchise Tag", "Final Year", "1 Year, 2027"]);
  assert.deepEqual(words(BONEMER, false, true), ["Rookie", "Final Year", "1 Year, 2027"]);
  assert.deepEqual(words(deal("unset", 1), false), ["Years Not Set", "Final Year", "1 Year, 2027"]);
  assert.deepEqual(words({ contractType: null, years: 2, startSeason: 2026 }, false), ["Standard", "Final Year", "2 Years, 2026 to 2027"]);
  assert.deepEqual(words(deal("mystery", 1), false), ["mystery", "Final Year", "1 Year, 2027"], "an unknown type reads as itself");
});

test("the kept model says what My Team's Contracts panel says", () => {
  assert.deepEqual(words(RASMUSSEN, true), ["Floating", "Kept Year to Year", "Free to Cut"], "a floating player never reads as leaving");
  assert.deepEqual(words(RAMIREZ, true), ["Locked, Year 1 of 3", "3 Years Left", "3 Years, 2027 to 2029"]);
  assert.deepEqual(words(MORENO, true), ["Tagged", "1 Season", "1 Year, 2027"]);
  assert.deepEqual(words(BONEMER, true, true), ["Minors", "Drafted Prospect", "Free to Cut"]);
  assert.deepEqual(words(RASMUSSEN, true, true), ["Minors", "In a Minors Spot", "Free to Cut"], "a non-rookie in a Minors spot");
  assert.deepEqual(words(BONEMER, true), ["Floating", "Kept Year to Year", "Free to Cut"], "a rookie called up floats");
  assert.deepEqual(words(RAMIREZ, true, true), ["Locked, Year 1 of 3", "3 Years Left", "3 Years, 2027 to 2029"], "a lock in a Minors spot is still a lock");
  assert.deepEqual(words(deal("standard", 5, 2025), true), ["Locked, Year 3 of 5", "3 Years Left", "5 Years, 2025 to 2029"]);
  assert.deepEqual(words(deal("standard", 3, 2025), true), ["Locked, Year 3 of 3", "Final Year", "3 Years, 2025 to 2027"], "a lock's last season is his last");
  assert.deepEqual(words(deal("pickup", 1), true), ["Floating", "Kept Year to Year", "Free to Cut"]);
  assert.deepEqual(words(deal("unset", 1), true), ["Floating", "Kept Year to Year", "Free to Cut"], "years not picked yet: he floats meanwhile");
  assert.deepEqual(words(deal("standard", 1, 2025), true), ["Floating", "Kept Year to Year", "Free to Cut"], "kept year to year, however long ago he signed");
});

test("the kept words are the panel's own words, Title Cased; every label is Title Case", () => {
  for (const c of [RASMUSSEN, RAMIREZ, MORENO, BONEMER]) for (const kept of [false, true]) for (const w of words(c, kept, c === BONEMER)) assert.ok(isTitleCase(w), w);
  assert.equal(words(RASMUSSEN, true)[1].toLowerCase(), KEPT_DEAL_WORDS.floating.toLowerCase());
  assert.equal(words(MORENO, true)[1].toLowerCase(), KEPT_DEAL_WORDS.tagged.toLowerCase());
  assert.equal(words(BONEMER, true, true)[1].toLowerCase(), keptMinorsDetail(BONEMER).toLowerCase());
  assert.equal(words(RASMUSSEN, true)[2].toLowerCase(), KEPT_DEAL_WORDS.freeToCut.toLowerCase());
  // The type is keptDealLabel's, as the Front Office prints it, except in a Minors spot where the panel's chip reads Minors.
  for (const c of [RASMUSSEN, RAMIREZ, MORENO]) assert.equal(words(c, true)[0], keptDealLabel(c, SEASON));
});

test("the kind of deal: a tag first, then a floating row in a Minors spot, floating, else locked", () => {
  assert.equal(keptDealKind(MORENO, true), "tagged");
  assert.equal(keptDealKind(BONEMER, true), "minors");
  assert.equal(keptDealKind(BONEMER, false), "floating");
  assert.equal(keptDealKind(RASMUSSEN, false), "floating");
  assert.equal(keptDealKind(RAMIREZ, true), "locked");
  assert.equal(keptDealKind({ contractType: "transition", years: 1 }, false), "tagged");
});

test("a type prints beside the term for every kept label and every classic type but Standard", () => {
  assert.equal(typeLabelShown("Standard"), false);
  assert.equal(typeLabelShown(""), false);
  for (const l of ["Floating", "Locked, Year 1 of 3", "Tagged", "Minors", "Franchise Tag", "Rookie", "Years Not Set"]) assert.equal(typeLabelShown(l), true, l);
});

test("My Team's filter: All shows every kind, Floating holds the Minors, Locked the tags", () => {
  assert.deepEqual(KEPT_ROSTER_FILTERS.map((f) => [f.key, f.label, [...f.kinds]]), [
    ["all", "All", ["floating", "locked", "tagged", "minors"]],
    ["floating", "Floating", ["floating", "minors"]],
    ["locked", "Locked", ["locked", "tagged"]],
  ]);
  assert.deepEqual(Object.values(KEPT_KIND_LABELS), ["Floating", "Locked", "Tagged", "Minors"]);
});
