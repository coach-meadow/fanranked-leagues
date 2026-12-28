/** The room's pool rows: board ranks that never renumber, drafted players' ranks, ages for season leagues. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { draftPoolRows } from "./draftPoolRows";

const info = new Map([
  ["a", { name: "A", team: "NYY", positions: ["OF"], age: 24.36 }],
  ["b", { name: "B", team: null, positions: ["SS"], age: 19.04 }],
  ["c", { name: "C", team: "LAD", positions: ["SP"], age: null }],
]);
const tags = new Map([["b", { onIl: false, prospect: true }]]);

test("ranks are places on the whole board: a drafted player leaves a gap, nobody renumbers", () => {
  const before = draftPoolRows(["a", "b", "c"], new Set(), info, tags, new Map(), { withAge: false });
  assert.deepEqual(before.rows.map((r) => [r.id, r.rank]), [["a", 1], ["b", 2], ["c", 3]]);
  const after = draftPoolRows(["a", "b", "c"], new Set(["a"]), info, tags, new Map(), { withAge: false });
  assert.deepEqual(after.rows.map((r) => [r.id, r.rank]), [["b", 2], ["c", 3]]);
  assert.deepEqual(after.pickedRanks, { a: 1 });
});

test("lean rows: tags, extras and ages only when they say something; ages to the tenth for season leagues", () => {
  const { rows } = draftPoolRows(["a", "b", "c", "z"], new Set(), info, tags, new Map([["c", { opp: "SD" }]]), { withAge: true });
  assert.deepEqual(rows[0], { id: "a", rank: 1, name: "A", team: "NYY", positions: ["OF"], age: 24.4 });
  assert.deepEqual(rows[1], { id: "b", rank: 2, name: "B", team: null, positions: ["SS"], prospect: true, age: 19 });
  assert.deepEqual(rows[2], { id: "c", rank: 3, name: "C", team: "LAD", positions: ["SP"], extra: { opp: "SD" } });
  assert.deepEqual(rows[3], { id: "z", rank: 4, name: "z", team: null, positions: [] }, "a player the list does not know");
  assert.equal(draftPoolRows(["a"], new Set(), info, tags, new Map(), { withAge: false }).rows[0].age, undefined);
});

test("drafted players keep their age for season leagues, to the tenth; none without an age or outside a season league", () => {
  const season = draftPoolRows(["a", "b", "c"], new Set(["a", "c"]), info, tags, new Map(), { withAge: true });
  assert.deepEqual(season.pickedAges, { a: 24.4 }, "c has no age");
  assert.deepEqual(season.pickedRanks, { a: 1, c: 3 });
  assert.deepEqual(draftPoolRows(["a"], new Set(["a"]), info, tags, new Map(), { withAge: false }).pickedAges, {});
});

test("Best Value (Nov 2026): the market's ADP rides on the rows the market lists, to the tenth; the rank stays the board's", () => {
  const adp = new Map([["a", 14.27], ["c", 3]]);
  const { rows, pickedRanks } = draftPoolRows(["a", "b", "c"], new Set(["c"]), info, tags, new Map(), { withAge: false, adp });
  assert.deepEqual(rows.map((r) => [r.id, r.rank, r.adp]), [["a", 1, 14.3], ["b", 2, undefined]]);
  assert.ok(!("adp" in rows[1]), "a player the market does not list carries no field");
  assert.deepEqual(pickedRanks, { c: 3 });
  assert.equal(draftPoolRows(["a"], new Set(), info, tags, new Map(), { withAge: false, adp: null }).rows[0].adp, undefined);
});

test("drafted players keep the market's ADP (pickedAdp), to the tenth, so Show Drafted's rows show it; none where the draft reads no ADP", () => {
  const adp = new Map([["a", 14.27], ["c", 3]]);
  const out = draftPoolRows(["a", "b", "c"], new Set(["a", "b"]), info, tags, new Map(), { withAge: false, adp });
  assert.deepEqual(out.pickedAdp, { a: 14.3 }, "b: the market does not list him");
  assert.deepEqual(out.rows.map((r) => [r.id, r.adp]), [["c", 3]], "the available rows keep theirs");
  assert.deepEqual(draftPoolRows(["a"], new Set(["a"]), info, tags, new Map(), { withAge: false, adp: null }).pickedAdp, {});
  assert.deepEqual(draftPoolRows(["a"], new Set(["a"]), info, tags, new Map(), { withAge: false }).pickedAdp, {});
});

test("club (Nov 20 2026): a college or overseas player's row says where he plays; a lean row carries no field for anyone else", () => {
  const deep = new Map<string, { name: string; team: string | null; positions: string[]; level?: string | null; affiliation?: string | null }>([
    ["mlb", { name: "Big Leaguer", team: "NYY", positions: ["OF"], level: "MLB" }],
    ["ncaa", { name: "College Bat", team: "FA", positions: ["SS"], level: "NCAA", affiliation: "Vanderbilt" }],
    ["npb", { name: "Overseas Arm", team: "FA", positions: ["SP"], level: "NPB", affiliation: "Hanshin Tigers" }],
    ["kbo", { name: "No Club on File", team: "FA", positions: ["OF"], level: "KBO", affiliation: null }],
    ["vet", { name: "Unsigned Veteran", team: "FA", positions: ["1B"], level: null }],
  ]);
  const { rows } = draftPoolRows(["mlb", "ncaa", "npb", "kbo", "vet", "unknown"], new Set(), deep, new Map(), new Map(), { withAge: false });
  assert.deepEqual(rows.map((r) => [r.id, r.club]), [["mlb", undefined], ["ncaa", "Vanderbilt"], ["npb", "Hanshin Tigers"], ["kbo", "Korea"], ["vet", undefined], ["unknown", undefined]]);
  assert.deepEqual(rows[0], { id: "mlb", rank: 1, name: "Big Leaguer", team: "NYY", positions: ["OF"] }, "an MLB club's player: the row as before");
  assert.ok(!("club" in rows[4]) && !("club" in rows[5]));
  assert.equal(rows[1].team, "FA", "the team field is unchanged");
});

test("a player with no birth date on file has no age, not 0", () => {
  const ages = new Map([["a", { name: "No Birth Date", age: 0 }], ["b", { name: "Twenty", age: 20.04 }]]);
  const { rows } = draftPoolRows(["a", "b"], new Set(), ages, new Map(), new Map(), { withAge: true });
  assert.deepEqual(rows.map((r) => r.age), [undefined, 20]);
});
