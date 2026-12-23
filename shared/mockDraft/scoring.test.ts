import { test } from "node:test";
import assert from "node:assert/strict";
import { formatCategories, formatStandings, formatStandingsAfter, formatStandingsBase, isStandardScoring, mockScoringFromHosted, normalizeScoring, DEFAULT_MOCK_WEIGHTS, type TeamLedger } from "./scoring";
import { h2hCategories, pointsScore, rotoStandings } from "../hosted/scoringFormats";

/**
 * Mock Draft Machine P1 item 2: scoring formats for the baseball mock's
 * projected standings. Every number must equal what the scoring owner
 * (shared/hosted/scoringFormats.ts) returns for the same lines.
 */

const team = (teamIndex: number, line: Record<string, number>): TeamLedger => ({ teamIndex, line, missing: 0, total: 23 });

// Three rooms' worth of summed ledger lines: A hits for power, B runs, C pitches.
const TEAMS: TeamLedger[] = [
  team(0, { AB: 5000, H: 1300, "2B": 260, "3B": 20, HR: 260, R: 820, RBI: 840, SB: 60, BB: 480, HBP: 50, SF: 0, K_B: 1300, OUTS: 3600, ER: 520, K_P: 1300, W: 75, SV: 30, HLD: 40, QS: 70, L: 60, BB_P: 400, H_P: 1100 }),
  team(1, { AB: 5100, H: 1400, "2B": 270, "3B": 40, HR: 190, R: 860, RBI: 760, SB: 160, BB: 420, HBP: 40, SF: 0, K_B: 1100, OUTS: 3500, ER: 540, K_P: 1200, W: 70, SV: 60, HLD: 20, QS: 60, L: 65, BB_P: 420, H_P: 1150 }),
  team(2, { AB: 4900, H: 1250, "2B": 240, "3B": 15, HR: 200, R: 760, RBI: 770, SB: 70, BB: 400, HBP: 30, SF: 0, K_B: 1250, OUTS: 3900, ER: 480, K_P: 1450, W: 88, SV: 45, HLD: 50, QS: 85, L: 55, BB_P: 380, H_P: 1050 }),
];

test("normalizeScoring: standard 5x5 roto stores nothing; bad input is dropped", () => {
  assert.equal(normalizeScoring({ format: "roto", cats: ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K_P", "ERA", "WHIP"] }), null);
  assert.equal(normalizeScoring(null), null);
  assert.equal(normalizeScoring({ format: "auction" }), null);
  assert.equal(normalizeScoring({ format: "roto", cats: [] }), null);
  assert.equal(normalizeScoring({ format: "roto", cats: ["NSB", "CS"] }), null, "unprojected stats are not offered");
  assert.deepEqual(normalizeScoring({ format: "roto", cats: ["R", "HR", "R", "OBP", "bogus", "QS"] }), { format: "roto", cats: ["R", "HR", "OBP", "QS"] });
  // Same 5x5 list under H2H is a real choice.
  assert.deepEqual(normalizeScoring({ format: "h2h_cats", cats: ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K_P", "ERA", "WHIP"] })?.format, "h2h_cats");
  assert.deepEqual(
    normalizeScoring({ format: "points", weights: { HR: 4, R: "1", ER: -2, SB: 0, NOPE: 3, W: 500, K_P: 1.234 } }),
    { format: "points", weights: { HR: 4, R: 1, ER: -2, K_P: 1.23 } },
  );
  assert.equal(normalizeScoring({ format: "h2h_points", weights: { SB: 0 } }), null);
  assert.equal(isStandardScoring(undefined), true);
});

test("roto: totals and points are the owner's rotoStandings", () => {
  const scoring = { format: "roto" as const, cats: ["R", "HR", "OBP", "QS", "SVHD", "WHIP"] };
  const rows = formatStandings(TEAMS, scoring);
  const owner = rotoStandings(TEAMS.map((t) => ({ franchiseId: String(t.teamIndex), totals: t.line })), scoring.cats);
  for (const t of owner.totals) {
    assert.equal(rows.find((r) => String(r.teamIndex) === t.franchiseId)!.points, t.points);
  }
  for (const cat of scoring.cats) {
    for (const l of owner.categories[cat]) {
      const row = rows.find((r) => String(r.teamIndex) === l.franchiseId)!;
      assert.equal(row.totals[cat], l.value);
      assert.equal(row.catPoints[cat], l.points);
    }
  }
  assert.deepEqual(rows.map((r) => r.rank), [1, 2, 3]);
  assert.ok(rows[0].points >= rows[1].points && rows[1].points >= rows[2].points);
  assert.equal(rows.find((r) => r.teamIndex === 2)!.catRanks!.QS, 1);
});

test("H2H categories: win rate is category wins (ties half) over every other team", () => {
  const cats = ["R", "HR", "SB", "AVG", "W", "SV", "K_P", "ERA"];
  const rows = formatStandings(TEAMS, { format: "h2h_cats", cats });
  for (const r of rows) {
    let won = 0;
    for (const o of TEAMS) {
      if (o.teamIndex === r.teamIndex) continue;
      const m = h2hCategories(TEAMS[r.teamIndex].line, o.line, cats);
      won += m.wins + m.ties / 2;
    }
    assert.equal(r.winRate, Math.round((won / (cats.length * 2)) * 1000) / 1000);
  }
  // Ranked by win rate.
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].winRate! >= rows[i].winRate!);
});

test("points formats: projected points are the owner's pointsScore; H2H adds a matchup win rate", () => {
  const weights = { ...DEFAULT_MOCK_WEIGHTS, HR: 4 };
  const total = formatStandings(TEAMS, { format: "points", weights });
  for (const r of total) assert.equal(r.points, pointsScore(TEAMS[r.teamIndex].line, weights));
  assert.equal(total[0].winRate, undefined);
  const h2h = formatStandings(TEAMS, { format: "h2h_points", weights });
  assert.deepEqual(h2h.map((r) => r.winRate), [1, 0.5, 0]);
});

test("formatCategories labels and directions come from the catalog", () => {
  const cats = formatCategories({ format: "roto", cats: ["K_P", "ERA", "OPS", "SVHD"] });
  assert.deepEqual(cats.map((c) => [c.label, c.side, c.lowerIsBetter, c.digits]), [
    ["K", "pitching", false, 0], ["ERA", "pitching", true, 2], ["OPS", "hitting", false, 3], ["SV+HLD", "pitching", false, 0],
  ]);
});

test("formatStandingsAfter: one team's new line gives exactly formatStandings over the new lines", () => {
  const changed = { ...TEAMS[1].line, HR: 270, SB: 40, K_P: 1500, ERA: 0, ER: 470 };
  const scorings = [
    { format: "h2h_cats" as const, cats: ["R", "HR", "SB", "AVG", "W", "SV", "K_P", "ERA"] },
    { format: "roto" as const, cats: ["R", "HR", "OBP", "QS", "WHIP"] },
    { format: "h2h_points" as const, weights: DEFAULT_MOCK_WEIGHTS },
    { format: "points" as const, weights: DEFAULT_MOCK_WEIGHTS },
  ];
  for (const scoring of scorings) {
    const base = formatStandingsBase(TEAMS, scoring);
    const after = TEAMS.map((t) => (t.teamIndex === 1 ? { ...t, line: changed } : t));
    assert.deepEqual(formatStandingsAfter(base, 1, changed), formatStandings(after, scoring), scoring.format);
    assert.deepEqual(formatStandingsAfter(base, 1, TEAMS[1].line), formatStandings(TEAMS, scoring), scoring.format);
  }
});

test("a synced league's scoring as a mock's: its format and what the mock projects, the rest named", () => {
  // SCV College Dynasty (Yahoo, Nov 2026): 9x9 H2H categories; Frank does not project doubles.
  const scv = mockScoringFromHosted({ format: "h2h_categories", cats: ["R", "HR", "RBI", "SB", "AVG", "OBP", "SLG", "2B", "H", "W", "SV", "K_P", "ERA", "WHIP", "HLD", "QS", "K9", "L"], weights: {} });
  assert.equal(scv.scoring?.format, "h2h_cats");
  assert.equal(scv.scoring?.cats?.length, 17);
  assert.ok(!scv.scoring?.cats?.includes("2B"));
  assert.deepEqual(scv.dropped, ["2B"]);
  const fiveByFive = mockScoringFromHosted({ format: "roto_5x5", cats: ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K_P", "ERA", "WHIP"], weights: {} });
  assert.deepEqual([fiveByFive.scoring, fiveByFive.standard], [null, true], "standard 5x5 is the original room");
  const none = mockScoringFromHosted({ format: "h2h_categories", cats: [], weights: {} });
  assert.deepEqual([none.scoring, none.standard], [null, false], "no categories sent: not standard, the page keeps its own");
  const points = mockScoringFromHosted({ format: "points", cats: [], weights: { HR: 4, R: 1, CS_B: -1 } });
  assert.deepEqual(points.scoring, { format: "points", weights: { HR: 4, R: 1 } });
  assert.deepEqual(points.dropped, ["CS_B"]);
});
