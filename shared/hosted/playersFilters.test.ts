import { test } from "node:test";
import assert from "node:assert/strict";
import { STAT_LABEL, conditionStats, condLabel, condParam, isRateStat, modeValue, moreFilterChips, parseCond, per600Shown, shownMode, statLabel, statModeLabel, windowLabel, type MoreFilters } from "./playersFilters";
import { STAT_CATALOG } from "./statCatalog";
import { scoringContext } from "./scoringFormats";

const NONE: MoreFilters = { hideIl: false, hideDtd: false, ageMax: null, rosMin: null, rosMax: null, gamesMin: 0, startsMin: 0, playingToday: false, conds: [] };

test("More Filters chips: one per choice set, in the website's pill order, ready to print", () => {
  assert.deepEqual(moreFilterChips(NONE, "next 7 days"), []);
  const all: MoreFilters = { hideIl: true, hideDtd: true, ageMax: 25, rosMin: 10, rosMax: 50, gamesMin: 4, startsMin: 2, playingToday: true, conds: [{ stat: "SVHLD", op: "gte", value: 15 }, { stat: "ERA", op: "lte", value: 3.5 }] };
  assert.deepEqual(moreFilterChips(all, "Sat 7/11 to Fri 7/17"), [
    { id: "hideIl", label: "Hide IL" },
    { id: "hideDtd", label: "Hide Day-to-Day" },
    { id: "age", label: "25 and under" },
    { id: "ros", label: "Rostered 10% to 50%" },
    { id: "games", label: "4+ games Sat 7/11 to Fri 7/17" },
    { id: "starts", label: "2+ starts Sat 7/11 to Fri 7/17" },
    { id: "today", label: "Playing Today" },
    { id: "cond0", label: "SV+HLD at least 15" },
    { id: "cond1", label: "ERA at most 3.5" },
  ]);
  assert.deepEqual(moreFilterChips({ ...NONE, rosMin: 0, rosMax: 100 }, "x"), [], "the whole rostered range is no filter");
});

test("stat modes: Per 600 PA only for hitters whose lines carry PA; rate stats never divide", () => {
  assert.equal(per600Shown("H", [{ ytd: { PA: 300 } }]), true);
  assert.equal(per600Shown("H", [{ ytd: { G: 80 } }]), false);
  assert.equal(per600Shown("P", [{ ytd: { PA: 300 } }]), false);
  assert.equal(shownMode("per600", false), "totals");
  assert.equal(shownMode("perGame", false), "perGame");
  assert.equal(statModeLabel("per600"), "Per 600 PA");
  const p = { ytd: { G: 100, PA: 400, HR: 20, AVG: 0.3, IP: 50 } };
  assert.equal(modeValue(p, "HR", 20, "perGame"), 0.2);
  assert.equal(modeValue(p, "HR", 20, "per600"), 30);
  assert.equal(modeValue(p, "AVG", 0.3, "perGame"), 0.3);
  assert.equal(modeValue(p, "IP", 50, "per600"), 50);
});

test("conditions: written and read back, and the stats a condition can name", () => {
  assert.deepEqual(parseCond("hr:gte:15"), { stat: "HR", op: "gte", value: 15 });
  assert.equal(parseCond("HR:eq:3"), null);
  assert.equal(condParam({ stat: "ERA", op: "lte", value: 3.5 }), "ERA:lte:3.5");
  assert.deepEqual(conditionStats("P", ["ERA", "W", "IP"]), ["IP", "SVHLD", "ERA", "W"]);
  assert.deepEqual(conditionStats("H", ["R", "HR"]), ["R", "HR"]);
  assert.equal(windowLabel({ from: "2026-07-11", to: "2026-07-17" }), "Sat 7/11 to Fri 7/17");
});

test("K%, BAA and the other catalog rates never divide by games (Dec 9 2026)", () => {
  for (const k of ["KPCT", "OAVG", "ISO", "BB9", "KPCT_P", "AVG"]) assert.equal(isRateStat(k), true, k);
  for (const k of ["HR", "NSVH", "R_RBI", "IP"]) assert.equal(isRateStat(k), false, k);
  assert.equal(modeValue({ ytd: { G: 100 } }, "KPCT", 0.25, "perGame"), 0.25);
  assert.equal(modeValue({ ytd: { G: 10 } }, "NSVH", 20, "perGame"), 2);
});

// Dec 9 2026: the Players tab's More Filters listed KPCT, OAVG and R_RBI, and its pills read "KPCT at least 0.25".
test("stat labels: the league's own category by its label, every catalog key by its short name, never the key", () => {
  const sctx = scoringContext({ customCats: [{ key: "R_RBI", label: "Runs Plus RBI", formula: "R + RBI", pitcher: false }] });
  assert.equal(statLabel("KPCT"), "K%"); assert.equal(statLabel("OAVG"), "BAA"); assert.equal(statLabel("BB9"), "BB/9");
  assert.equal(statLabel("KBB"), "K/BB"); assert.equal(statLabel("SVHD"), "SV+HLD"); assert.equal(statLabel("H_P"), "HA");
  assert.equal(statLabel("SVHLD"), "SV+HLD"); assert.equal(statLabel("K_P"), "K"); assert.equal(statLabel("PTS"), "Pts");
  assert.equal(statLabel("R_RBI", sctx), "Runs Plus RBI");
  for (const s of STAT_CATALOG) assert.equal(statLabel(s.key, sctx), STAT_LABEL[s.key] ?? s.short, s.key);
  assert.equal(condLabel({ stat: "KPCT", op: "lte", value: 0.2 }), "K% at most 0.2");
  assert.deepEqual(moreFilterChips({ ...NONE, conds: [{ stat: "R_RBI", op: "gte", value: 100 }, { stat: "OAVG", op: "lte", value: 0.22 }] }, "x", sctx), [
    { id: "cond0", label: "Runs Plus RBI at least 100" },
    { id: "cond1", label: "BAA at most 0.22" },
  ]);
});
