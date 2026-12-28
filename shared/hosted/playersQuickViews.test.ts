import { test } from "node:test";
import assert from "node:assert/strict";
import { neededCats, quickCountWords, quickHeadsInfo, quickRangeChoices, quickValueHead, quickValueInfo, quickTabFilters, quickTabForPool, quickTabOnSlot, quickTabs, streamRowsShown } from "./playersQuickViews";

const ALL = { streams: true, probables: true, prospects: true };

test("in season the tabs are Best, Streamers (Probables on Pitchers), Prospects, Watching", () => {
  assert.deepEqual(quickTabs("H", false, ALL).map((t) => t.label), ["Best", "Streamers", "Prospects", "Watching"]);
  assert.deepEqual(quickTabs("P", false, ALL).map((t) => t.label), ["Best", "Probables", "Prospects", "Watching"]);
});

test("offseason the tabs are Best, Prospects, Watching, Everyone, on both sides", () => {
  assert.deepEqual(quickTabs("H", true, ALL).map((t) => t.key), ["best", "prospects", "watch", "all"]);
  assert.deepEqual(quickTabs("P", true, ALL).map((t) => t.key), ["best", "prospects", "watch", "all"]);
});

test("a tab the board does not offer is left out", () => {
  assert.deepEqual(quickTabs("H", false, { streams: false, probables: true, prospects: false }).map((t) => t.key), ["best", "watch"]);
  assert.deepEqual(quickTabs("P", false, { streams: false, probables: false, prospects: true }).map((t) => t.key), ["best", "prospects", "watch"]);
});

test("each tab presets the board's Show and Pool; Streamers keeps the Available board under its own rows", () => {
  assert.deepEqual(quickTabFilters("best"), { scope: "fa", pool: "mlb" });
  assert.deepEqual(quickTabFilters("streams"), { scope: "fa", pool: "mlb" });
  assert.deepEqual(quickTabFilters("probables"), { scope: "probables", pool: "mlb" });
  assert.deepEqual(quickTabFilters("prospects"), { scope: "fa", pool: "minors" });
  assert.deepEqual(quickTabFilters("watch"), { scope: "watch", pool: "mlb" });
  assert.deepEqual(quickTabFilters("all"), { scope: "all", pool: "mlb" });
});

test("Streamers and Probables trade places across Hitters and Pitchers; a Pool pick lights Prospects or Best", () => {
  assert.equal(quickTabOnSlot("streams", "P"), "probables");
  assert.equal(quickTabOnSlot("probables", "H"), "streams");
  assert.equal(quickTabOnSlot("watch", "P"), "watch");
  assert.equal(quickTabForPool("minors"), "prospects");
  assert.equal(quickTabForPool("il"), "best");
  assert.equal(quickTabForPool("all"), "best");
});

test("the green heads are the Streamers read's pushing categories this side shows, never in the offseason", () => {
  const cats = ["R", "H", "2B", "HR", "RBI", "SB", "AVG", "OBP", "SLG"];
  assert.deepEqual(neededCats(["RBI", "SLG"], cats, false), ["RBI", "SLG"]);
  assert.deepEqual(neededCats(["RBI", "K_P"], cats, false), ["RBI"]);
  assert.deepEqual(neededCats(["RBI"], cats, true), []);
  assert.deepEqual(neededCats(null, cats, false), []);
});

test("Stats choices: Projected waits on the board, the short ranges have no games offseason", () => {
  const caps = ["range:l30", "range:l14", "range:l7", "g7"];
  const inSeason = quickRangeChoices(caps, false, 2026);
  assert.deepEqual(inSeason.map((r) => [r.key, r.label, r.disabled, r.note]), [
    ["season", "Season 2026", false, null], ["l30", "Last 30 Days", false, null], ["l14", "Last 14 Days", false, null], ["l7", "Last 7 Days", false, null], ["proj", "Projected", true, "Coming Soon"],
  ]);
  const off = quickRangeChoices(caps, true, 2026);
  assert.deepEqual(off.filter((r) => r.disabled).map((r) => [r.key, r.note]), [["l30", "No Games"], ["l14", "No Games"], ["l7", "No Games"], ["proj", "Coming Soon"]]);
  assert.equal(quickRangeChoices([...caps, "proj"], false, 2026)[4].disabled, false);
  assert.equal(quickRangeChoices([], false, 2026)[1].note, "No Games");
});

test("the Streamers list filters by position and sorts by a head, blanks last, ties in the read's order", () => {
  const rows = [
    { id: "a", positions: ["SS"], rank: 13, dollars: 27, ytd: { HR: 11, RBI: 71 } },
    { id: "b", positions: ["3B"], rank: 54, dollars: 14, ytd: { HR: 30, RBI: 86 } },
    { id: "c", positions: ["1B", "OF"], rank: 34, dollars: 19, ytd: { HR: 16, RBI: null } },
    { id: "d", positions: ["SS", "3B"], rank: null, dollars: null, ytd: null },
  ];
  assert.deepEqual(streamRowsShown(rows, "", null).map((r) => r.id), ["a", "b", "c", "d"]);
  assert.deepEqual(streamRowsShown(rows, "3B", null).map((r) => r.id), ["b", "d"]);
  assert.deepEqual(streamRowsShown(rows, "", { key: "HR", dir: -1 }).map((r) => r.id), ["b", "c", "a", "d"]);
  assert.deepEqual(streamRowsShown(rows, "", { key: "RBI", dir: 1 }).map((r) => r.id), ["a", "b", "c", "d"]);
  assert.deepEqual(streamRowsShown(rows, "", { key: "rank", dir: 1 }).map((r) => r.id), ["a", "c", "b", "d"]);
  assert.deepEqual(streamRowsShown(rows, "", { key: "dollars", dir: -1 }).map((r) => r.id), ["a", "c", "b", "d"]);
});

test("the count line names what the list holds", () => {
  assert.equal(quickCountWords("best", 3578, ""), "3,578 Available");
  assert.equal(quickCountWords("prospects", 12, ""), "12 Available");
  assert.equal(quickCountWords("streams", 40, ""), "40 Streamers");
  assert.equal(quickCountWords("watch", 3, ""), "Watching 3");
  assert.equal(quickCountWords("all", 1, ""), "1 Player");
  assert.equal(quickCountWords("all", 9120, ""), "9,120 Players");
  assert.equal(quickCountWords("best", 1, "soto"), "1 Player Matches \"soto\"");
  assert.equal(quickCountWords("watch", 4, "di"), "4 Players Match \"di\"");
});

test("the value head: Pts, the earned season in the offseason, $ or the read's name", () => {
  assert.equal(quickValueHead({ points: true, offseason: true, statsSeason: 2026, read: "rate" }), "Pts");
  assert.equal(quickValueHead({ points: false, offseason: true, statsSeason: 2026, read: "gross" }), "2026 $");
  assert.equal(quickValueHead({ points: false, offseason: false, statsSeason: 2026, read: "gross" }), "$");
  assert.equal(quickValueHead({ points: false, offseason: false, statsSeason: 2026, read: "net" }), "Net");
});

test("a board with no dollars heads the value Overall and never mentions $", () => {
  const o = { points: false, offseason: true, statsSeason: 2026, read: "gross" as const, noDollars: true };
  assert.equal(quickValueHead(o), "Overall");
  assert.ok(!Object.values(quickValueInfo(o)).join(" ").includes("$"));
});

test("the value (i) adds the read and Pickup Surplus only when they show", () => {
  const g = quickValueInfo({ points: false, statsSeason: 2026, read: "gross", readNote: "ignored", pickupTip: null });
  assert.equal(g.title, "$ and #");
  assert.ok(g.text.startsWith("$ is what his 2026 line is worth"));
  assert.ok(!g.text.includes("ignored"));
  const r = quickValueInfo({ points: false, statsSeason: 2026, read: "rate", readNote: "Paced.", pickupTip: "Value minus salary." });
  assert.equal(r.title, "$ Rate and #");
  assert.ok(r.text.endsWith("Rate: Paced. Pickup Surplus (green or red): Value minus salary."));
  assert.equal(quickValueInfo({ points: true, statsSeason: 2026, read: "gross" }).title, "Pts and #");
});

test("the heads (i) names the needed categories when there are some", () => {
  assert.equal(quickHeadsInfo(["HR", "SLG"]).title, "Green Heads");
  assert.ok(quickHeadsInfo(["HR", "SLG"]).text.includes("(HR, SLG)"));
  assert.equal(quickHeadsInfo([]).title, "All Stats");
});
