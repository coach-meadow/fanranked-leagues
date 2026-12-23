import { test } from "node:test";
import assert from "node:assert/strict";
import { rookieClasses, firstListed, type ListedPro, type DraftPick } from "./rookieClasses";

const pro = (id: number, over: Partial<ListedPro> = {}): ListedPro => ({ id, draftYear: null, debutYear: null, ...over });
const lists = (bySeason: Record<number, ListedPro[]>) => new Map(Object.entries(bySeason).map(([y, l]) => [Number(y), new Map(l.map((p) => [p.id, p]))]));
const drafts = (bySeason: Record<number, DraftPick[]>) => new Map(Object.entries(bySeason).map(([y, l]) => [Number(y), l]));

test("rookieClasses: this season's class is its signed picks; a never-drafted player first seen on a club's list goes with the class before", () => {
  const out = rookieClasses({
    season: 2026,
    listed: lists({
      2025: [pro(50)],
      2026: [pro(1), pro(2), pro(3), pro(4), pro(50)],
    }),
    drafts: drafts({ 2026: [{ id: 1, signed: true }, { id: 9, signed: true }, { id: 8, signed: false }] }),
  });
  // 1: a pick on a list. 9: a signed pick not yet on one. 8: an unsigned pick (he went to school).
  assert.deepEqual(out.get(2026), [1, 9]);
  // 2, 3, 4: the January 2026 international signings, drafted that winter beside the 2025 picks.
  assert.deepEqual(out.get(2025), [2, 3, 4]);
});

test("rookieClasses: a player passed over in this summer's draft who signed after it is this season's class", () => {
  const out = rookieClasses({
    season: 2026,
    listed: lists({ 2026: [pro(1, { draftYear: 2026 }), pro(2, { draftYear: 2025 }), pro(3)] }),
    drafts: drafts({ 2026: [{ id: 9, signed: true }] }),
  });
  assert.deepEqual(out.get(2026), [1, 9]);
  // 2 was passed over last summer and signed after; 3 signed in January. Both went in last winter's drafts.
  assert.deepEqual(out.get(2025), [2, 3]);
});

test("firstListed: names the class of everyone new who did not sign out of a draft, and leaves signed picks out", () => {
  const out = firstListed({
    season: 2026,
    listed: lists({ 2025: [pro(50)], 2026: [pro(1), pro(2), pro(3, { draftYear: 2026 }), pro(8), pro(50)] }),
    drafts: drafts({ 2026: [{ id: 1, signed: true }, { id: 8, signed: false }] }),
  });
  // 1 signed out of the draft and 50 was listed before: neither is here. 8 was picked with no bonus on file.
  assert.deepEqual(out, [{ id: 2, classYear: 2025 }, { id: 3, classYear: 2026 }, { id: 8, classYear: 2026 }]);
});

test("rookieClasses: a returning pro is not a first-year player", () => {
  const out = rookieClasses({
    season: 2026,
    listed: lists({ 2026: [
      pro(1),                                       // signed in January
      pro(2, { debutYear: 2026 }),                  // arrived from Japan and debuted this season
      pro(3, { debutYear: 2020, draftYear: 2015 }), // back from Korea
      pro(4, { draftYear: 2019 }),                  // drafted long ago, out of the game since
      pro(5, { draftYear: 2025 }),                  // undrafted last summer, signed after
    ] }),
    drafts: drafts({}),
  });
  // All three signed before the 2026 draft, so they are the 2025 class; 3 and 4 are in no class.
  assert.deepEqual(out.get(2025), [1, 2, 5]);
  assert.equal(out.get(2026), undefined);
});

test("rookieClasses: a pick first listed a season late belongs to his draft year, and an unsigned pick redrafted later to the later year", () => {
  const out = rookieClasses({
    season: 2026,
    listed: lists({ 2025: [], 2026: [pro(7), pro(8)] }),
    drafts: drafts({ 2025: [{ id: 7, signed: true }, { id: 6, signed: false }], 2026: [{ id: 8, signed: true }, { id: 6, signed: true }] }),
  });
  assert.deepEqual(out.get(2025), [7]);
  // 6 was picked in 2025, did not sign, and signed out of the 2026 draft: that is his class.
  assert.deepEqual(out.get(2026), [6, 8]);
});

test("rookieClasses: an unsigned pick who signs later as a free agent is a first-year player the season he signs", () => {
  const out = rookieClasses({
    season: 2026,
    listed: lists({ 2024: [], 2025: [], 2026: [pro(6, { draftYear: 2024 })] }),
    drafts: drafts({ 2024: [{ id: 6, signed: false }] }),
  });
  assert.deepEqual(out.get(2026), [6]);
  assert.equal(out.get(2024), undefined);
});

test("rookieClasses: a player on an earlier season's list is never new", () => {
  const out = rookieClasses({ season: 2026, listed: lists({ 2023: [pro(1)], 2026: [pro(1), pro(2)] }), drafts: drafts({}) });
  assert.deepEqual(out.get(2025), [2]);
  assert.equal(out.get(2026), undefined);
});
