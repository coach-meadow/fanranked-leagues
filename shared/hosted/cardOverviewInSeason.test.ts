import { test } from "node:test";
import assert from "node:assert/strict";
import { dynastyMoveText, formTile, fourthTile, leagueFacts, leagueTiles, nextGameTile, paceShade, rangeColumns, rangeLines, recentColumns, recentGames, splitTiles, thisWeekTile, weekGames, type OverviewRange, type OverviewScheduleGame } from "./cardOverviewInSeason";

const range = (key: string, g: number, box: Record<string, number>, stats: Record<string, number | null>): OverviewRange => ({ key, label: key, g, box, stats, value: null, rank: null });
const SEASON = range("season", 150, { PA: 700, AB: 600, H: 168, HR: 42, R: 110, RBI: 100, SB: 37, BB: 80 }, { R: 110, HR: 42, RBI: 100, SB: 37, AVG: 0.28, OPS: 0.9 });
const L7 = range("7", 6, { PA: 28, AB: 24, H: 10, HR: 4, R: 6, RBI: 8, SB: 1, BB: 3 }, { R: 6, HR: 4, RBI: 8, SB: 1, AVG: 0.417, OPS: 1.4 });
const L30 = { ...range("30", 26, { PA: 110, AB: 96, H: 20, HR: 3, R: 12, RBI: 10, SB: 4, BB: 12 }, { R: 12, HR: 3, RBI: 10, SB: 4, AVG: 0.208, OPS: 0.62 }), value: 12.4 };

test("a cell shades against his season pace: per PA for a count, the ratio for a rate", () => {
  // 4 HR in 28 PA against 42 in 700: 2.4 times his pace.
  assert.equal(paceShade({ cat: "HR", range: L7, season: SEASON, pitcher: false }), "g2");
  assert.equal(paceShade({ cat: "AVG", range: L7, season: SEASON, pitcher: false }), "g2");
  assert.equal(paceShade({ cat: "HR", range: L30, season: SEASON, pitcher: false }), "r2", "3 in 110 PA is half his pace");
  assert.equal(paceShade({ cat: "R", range: L30, season: SEASON, pitcher: false }), "r1");
  assert.equal(paceShade({ cat: "OPS", range: L30, season: SEASON, pitcher: false }), "r2");
  assert.equal(paceShade({ cat: "RBI", range: range("14", 12, { PA: 52 }, { RBI: 7.4 }), season: SEASON, pitcher: false }), null, "on pace");
});

test("a pitcher's ERA is better lower: the ratio flips", () => {
  const season = range("season", 30, { OUTS: 540, ER: 60, K_P: 200 }, { ERA: 3.0, K_P: 200 });
  const hot = range("7", 2, { OUTS: 39, ER: 2, K_P: 20 }, { ERA: 1.38, K_P: 20 });
  assert.equal(paceShade({ cat: "ERA", range: hot, season, pitcher: true }), "g2");
  assert.equal(paceShade({ cat: "K_P", range: hot, season, pitcher: true }), "g1", "per out: 20 K in 39 outs is 1.39 times his pace");
});

test("Stats by Range: his side of the categories plus OPS, the season row unshaded", () => {
  assert.deepEqual(rangeColumns(["R", "HR", "AVG", "W", "ERA"], false).map((c) => [c.key, c.league]), [["R", true], ["HR", true], ["AVG", true], ["OPS", false]]);
  assert.deepEqual(rangeColumns(["R", "W", "ERA", "K_P"], true).map((c) => c.key), ["W", "ERA", "K_P", "WHIP"]);
  const lines = rangeLines({ ranges: [SEASON, L30, L7], cats: ["HR", "AVG"], pitcher: false });
  assert.deepEqual(lines.map((l) => l.key), ["7", "30", "season"], "in the order Last 7, 14, 30, Season");
  assert.deepEqual(lines[0].cells.map((c) => [c.text, c.shade]), [["4", "g2"], [".417", "g2"], ["1.400", "g2"]]);
  assert.ok(lines[2].season && lines[2].cells.every((c) => c.shade == null));
});

test("Form: Hot, Cold or Steady from his last 7 against his season", () => {
  assert.deepEqual(formTile({ ranges: [SEASON, L7], pitcher: false }), { label: "Form, Last 7 Days", value: "Hot", sub: "4 HR in his last 6 games · 1.400 OPS vs .900 season", tone: "good" });
  assert.equal(formTile({ ranges: [SEASON, { ...L7, stats: { ...L7.stats, OPS: 0.6 } }], pitcher: false }).value, "Cold");
  assert.equal(formTile({ ranges: [SEASON, { ...L7, box: { PA: 4 } }], pitcher: false }).value, "Steady", "too few PA to read");
  assert.equal(formTile({ ranges: [SEASON], pitcher: false }).value, "Idle");
});

const SCHED: OverviewScheduleGame[] = [
  { date: "2026-09-22", home: true, opp: "MIA", start: "2026-09-22T23:40:00Z", probable: "Janson Junk" },
  { date: "2026-09-23", home: true, opp: "MIA", start: "2026-09-23T23:40:00Z", probable: null },
  { date: "2026-09-24", home: true, opp: "MIA", start: "2026-09-24T18:20:00Z", probable: null },
  { date: "2026-09-25", home: false, opp: "BOS", start: "2026-09-25T17:05:00Z", probable: null },
  { date: "2026-09-25", home: false, opp: "BOS", start: "2026-09-25T21:35:00Z", probable: null },
  { date: "2026-09-27", home: false, opp: "BOS", start: "2026-09-27T19:05:00Z", probable: null },
];

test("Next Game and This Week read the club's next seven days on the Eastern clock", () => {
  assert.deepEqual(nextGameTile(SCHED, "2026-09-21"), { label: "Next Game", value: "Tue v MIA", sub: "7:40 PM ET · Janson Junk", tone: null });
  assert.equal(nextGameTile(SCHED, "2026-09-23").sub, "7:40 PM ET · Probable not announced");
  assert.equal(nextGameTile([], "2026-09-21").value, "None");
  assert.deepEqual(thisWeekTile(SCHED, "2026-09-21"), { label: "This Week, Sep 21 to 27", value: "6 Games", sub: "Doubleheader Fri at BOS · off Mon and Sat", tone: null });
  assert.equal(thisWeekTile(SCHED, "2026-09-29").label, "This Week, Sep 29 to Oct 5");
  assert.equal(weekGames(SCHED, "2026-09-25").length, 3);
});

test("the fourth tile: a 40/40 watch in reach, else his season", () => {
  const t = fourthTile({ ranges: [SEASON], pitcher: false, schedule: SCHED, today: "2026-09-21" });
  assert.deepEqual(t, { label: "40/40 Watch", value: "42 HR · 37 SB", sub: "3 steals from 40/40 with 6 games left", tone: null });
  const may = fourthTile({ ranges: [range("season", 40, { HR: 34, SB: 36 }, {})], pitcher: false, schedule: [], today: "2026-05-01" });
  assert.equal(may.sub, "6 homers and 4 steals from 40/40 with 150 days left");
  assert.equal(fourthTile({ ranges: [range("season", 150, { HR: 20, SB: 5, RBI: 70 }, { OPS: 0.8 })], pitcher: false, schedule: [], today: "2026-08-01" }).label, "Season");
  assert.deepEqual(fourthTile({ ranges: [range("season", 30, { OUTS: 540, K_P: 200 }, { ERA: 3, WHIP: 1.1 })], pitcher: true, schedule: [], today: "2026-08-01" }), { label: "Season", value: "3.00 ERA", sub: "1.10 WHIP · 200 K in 180.0 IP", tone: null });
});

test("splits: right-handers, left-handers (the better one green), home and road with the week's games", () => {
  const tiles = splitTiles({ splits: { vr: { slash: ".290/.380/.590", ops: ".973", pa: 496 }, vl: { slash: ".250/.350/.530", ops: ".879", pa: 230 }, h: { slash: null, ops: "1.044", pa: 360 }, a: { slash: null, ops: ".846", pa: 366 } }, schedule: SCHED, today: "2026-09-21" });
  assert.deepEqual(tiles.map((t) => [t.label, t.value, t.tone]), [["vs RHP", ".973", "good"], ["vs LHP", ".879", null], ["Home 3 · Road 3", "1.044 / .846", null]]);
  assert.equal(tiles[0].sub, ".290/.380/.590 · 496 PA");
  assert.deepEqual(splitTiles({ splits: null, schedule: [], today: "2026-09-21" }), []);
});

test("Recent Games: H-AB, his counting categories and K; big games green, empty ones red", () => {
  assert.deepEqual(recentColumns(["R", "HR", "RBI", "SB", "AVG", "H", "BB", "W"], false).map((c) => c.label), ["H-AB", "R", "HR", "RBI", "SB", "BB", "K"]);
  const games = recentGames({ log: [
    { date: "2026-09-20", opp: "CIN", home: false, box: { H: 3, AB: 5, R: 3, HR: 1, RBI: 2, SB: 1, BB: 0, K_B: 1 } },
    { date: "2026-09-19", opp: "CIN", home: false, box: { H: 0, AB: 4, BB: 0, K_B: 2 } },
    { date: "2026-09-18", opp: "CIN", home: false, box: { H: 1, AB: 4, BB: 1 } },
  ], cats: ["R", "HR", "SB"], pitcher: false });
  assert.deepEqual(games.map((g) => [g.date, g.opp, g.shade, g.cells.map((c) => c.text).join(" ")]), [["Sep 20", "@ CIN", "g1", "3-5 3 1 1 1"], ["Sep 19", "@ CIN", "r1", "0-4 0 0 0 2"], ["Sep 18", "@ CIN", null, "1-4 0 0 0 0"]]);
  assert.deepEqual(recentColumns(["W", "K_P", "ERA"], true).map((c) => c.key), ["IP", "W", "K_P", "ER"]);
});

test("In This League and the Rankings line", () => {
  assert.deepEqual(leagueTiles({ ownerText: "Pinned Aces", slot: "OF", values: { dollars: 24.7, rank: 19 }, ranges: [L30] }).map((t) => [t.value, t.sub]), [["Pinned Aces", "Starting at OF"], ["$24.7 · #19", "Last 30 days: $12.4"]]);
  assert.equal(leagueTiles({ ownerText: null, slot: null, values: null, ranges: [] })[0].sub, "Free to add");
  assert.deepEqual(dynastyMoveText({ delta: 46, sinceDate: "2026-06-22" }), { text: "▲46 since Jun 22", tone: "good" });
  assert.equal(dynastyMoveText({ delta: 0, sinceDate: "2026-06-22" }), null);
});

test("this league as label and value: his team, his spot, his season value and his last 30 days", () => {
  assert.deepEqual(leagueFacts({ ownerText: "Aces (you)", slot: "OF", values: { dollars: 24.7, rank: 19 }, ranges: [L30] }).map((x) => [x.label, x.value]), [["On", "Aces (you)"], ["Lineup", "Starting at OF"], ["Season Value", "$24.7, #19"], ["Last 30 Days", "$12.4"]]);
  assert.deepEqual(leagueFacts({ ownerText: null, slot: null, values: null, ranges: [] }).map((x) => x.value), ["Free Agent", "Free to add", "-", "-"]);
});
