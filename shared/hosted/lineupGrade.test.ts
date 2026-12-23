import { test } from "node:test";
import assert from "node:assert/strict";
import { lineupEfficiency, subtractLine, biggestMiss, categoryCost, swappedWeek, pointsCost, efficiencyRanks, missCostText, lineupGradeColumns, lineupGradesNote, noMissLine, type GradePlayer } from "./lineupGrade";
import { scoringContext } from "./scoringFormats";
import { minimumVoids, resolveRules } from "./rules";

const p = (id: string, value: number, line: Record<string, number> = {}, pitcher = false): GradePlayer => ({ id, value, line, pitcher });
const none = () => undefined;

test("efficiency: the seated share of the best lineup, clamped, null when the best was worth nothing", () => {
  assert.equal(lineupEfficiency(47, 50), 94);
  assert.equal(lineupEfficiency(50, 50), 100);
  assert.equal(lineupEfficiency(60, 50), 100, "a lineup can beat the greedy pick by a hair; it reads 100");
  assert.equal(lineupEfficiency(-3, 10), 0, "a blown outing never reads below zero");
  assert.equal(lineupEfficiency(2, 3), 66.7);
  assert.equal(lineupEfficiency(0, 0), null);
});

test("subtractLine takes a line out key by key", () => {
  assert.deepEqual(subtractLine({ HR: 3, AB: 20, H: 6 }, { HR: 1, AB: 4 }), { HR: 2, AB: 16, H: 6 });
});

test("biggest miss: the best benched player against the weakest starter on the same side, the largest gap wins", () => {
  const miss = biggestMiss([
    { date: "2026-07-14", sat: [p("hit-a", 6)], started: [p("hit-b", 2), p("hit-c", 4)] },
    { date: "2026-07-16", sat: [p("carroll", 11), p("arm", 30, {}, true)], started: [p("mccarthy", -1), p("arm2", 25, {}, true)] },
  ]);
  assert.equal(miss!.date, "2026-07-16");
  assert.equal(miss!.sat.id, "carroll");
  assert.equal(miss!.started.id, "mccarthy");
  assert.equal(miss!.gap, 12);
});

test("biggest miss never pairs a hitter with a pitcher, and is null when no benched player was better", () => {
  assert.equal(biggestMiss([{ date: "d", sat: [p("arm", 40, {}, true)], started: [p("bat", 1)] }]), null);
  assert.equal(biggestMiss([{ date: "d", sat: [p("a", 3)], started: [p("b", 3)] }]), null);
  assert.equal(biggestMiss([]), null);
});

test("category cost: the categories the other lineup wins that the team did not, and whether the week turns", () => {
  const cats = ["HR", "SB", "AVG"];
  const ctx = scoringContext({ scoring: { format: "h2h_categories", categories: cats } });
  // Mine: 5 HR, 6 SB, .250. Theirs: 4 HR, 7 SB, .300. Actual 1-2.
  const week = { mine: { HR: 5, SB: 6, AB: 100, H: 25 }, opp: { HR: 4, SB: 7, AB: 100, H: 30 } };
  const benched = { HR: 1, SB: 2, AB: 4, H: 2 }, started = { HR: 0, SB: 0, AB: 4, H: 0 };
  const swapped = swappedWeek(week.mine, { sat: p("in", 9, benched), started: p("out", -1, started) });
  assert.deepEqual(swapped, { HR: 6, SB: 8, AB: 100, H: 27 });
  const c = categoryCost(week, swapped, cats, ctx, none);
  assert.deepEqual(c.lost.map((l) => l.cat), ["SB"]);
  assert.deepEqual(c.lost[0], { cat: "SB", mine: 6, theirs: 7, would: 8 });
  assert.deepEqual(c.actual, { w: 1, l: 2, t: 0 });
  assert.deepEqual(c.would, { w: 2, l: 1, t: 0 });
  assert.equal(c.flipped, true);
});

test("a category the other lineup gives back is not counted as lost", () => {
  const cats = ["HR", "SB"];
  const ctx = scoringContext({ scoring: { format: "h2h_categories", categories: cats } });
  const c = categoryCost({ mine: { HR: 5, SB: 5 }, opp: { HR: 6, SB: 4 } }, { HR: 7, SB: 3 }, cats, ctx, none);
  assert.deepEqual(c.lost.map((l) => l.cat), ["HR"]);
  assert.deepEqual(c.actual, { w: 1, l: 1, t: 0 });
  assert.deepEqual(c.would, { w: 1, l: 1, t: 0 });
  assert.equal(c.flipped, false);
});

test("category cost replays a lower-is-better rate and a tie the other lineup breaks", () => {
  const cats = ["ERA", "K_P", "W"];
  const ctx = scoringContext({ scoring: { format: "h2h_categories", categories: cats } });
  const week = { mine: { OUTS: 150, ER: 20, K_P: 50, W: 3 }, opp: { OUTS: 150, ER: 18, K_P: 60, W: 3 } };
  const other = { OUTS: 180, ER: 20, K_P: 49, W: 4 };
  const c = categoryCost(week, other, cats, ctx, none);
  // ERA 3.60 vs 3.24 lost, 3.00 would win; W tied, 4 would win; K lost either way.
  assert.deepEqual(c.lost.map((l) => l.cat), ["ERA", "W"]);
  assert.deepEqual(c.actual, { w: 0, l: 2, t: 1 });
  assert.deepEqual(c.would, { w: 2, l: 1, t: 0 }, "K is still lost");
  assert.equal(c.flipped, true);
});

test("category cost honours the innings minimum through the league's voids", () => {
  const cats = ["ERA"];
  const ctx = scoringContext({ scoring: { format: "h2h_categories", categories: cats } });
  const rules = resolveRules({ ipMinimum: 20 });
  const voids = (t: Record<string, number>) => minimumVoids(t, rules, ctx);
  // 15 IP of 1.80 ERA loses to 30 IP of 4.50 under a 20 inning minimum; 21 IP would win.
  const week = { mine: { OUTS: 45, ER: 3 }, opp: { OUTS: 90, ER: 15 } };
  const c = categoryCost(week, { OUTS: 63, ER: 3 }, cats, ctx, voids);
  assert.deepEqual(c.actual, { w: 0, l: 1, t: 0 });
  assert.deepEqual(c.lost.map((l) => l.cat), ["ERA"]);
  assert.equal(c.lost[0].mine, null, "a voided rate reads empty");
  assert.equal(c.flipped, true);
});

test("points cost: the bench points and whether they turn the week", () => {
  assert.deepEqual(pointsCost(90, 100, 12), { points: 12, flipped: true });
  assert.deepEqual(pointsCost(90, 100, 10), { points: 10, flipped: false }, "a tie is not a win");
  assert.deepEqual(pointsCost(100, 100, 0.5), { points: 0.5, flipped: true }, "a tied week the bench would have won");
  assert.deepEqual(pointsCost(110, 100, 5), { points: 5, flipped: false }, "already won");
});

test("efficiency ranks: best first, ties share a rank, ungraded teams last", () => {
  const r = efficiencyRanks([
    { franchiseId: "a", efficiency: 91 }, { franchiseId: "b", efficiency: 95 }, { franchiseId: "c", efficiency: 91 },
    { franchiseId: "d", efficiency: 80 }, { franchiseId: "e", efficiency: null },
  ]);
  assert.deepEqual(Object.fromEntries(r), { b: 1, a: 2, c: 2, d: 4, e: 5 });
});

test("the modules' words: what a miss cost, the table's columns and its note, as the website printed them", () => {
  const name = (c: string) => c;
  assert.equal(missCostText(null, name), null);
  assert.equal(missCostText({ kind: "points", points: 6, flipped: true }, name), "That swap cost you 6.0 points. It would have won the week.");
  assert.equal(missCostText({ kind: "points", points: 2.25, flipped: false }, name), "That swap cost you 2.3 points.");
  const cats = { kind: "categories" as const, actual: { w: 0, l: 1, t: 1 }, would: { w: 1, l: 0, t: 1 }, flipped: true };
  assert.equal(missCostText({ ...cats, lost: [] }, name), "That swap would not have changed a category.");
  assert.equal(missCostText({ ...cats, lost: [{ cat: "SB", mine: 0, theirs: 1, would: 2 }] }, name), "That swap cost you SB. You lost it 0 to 1, so the week ended 0\u20111\u20111 instead of 1\u20110\u20111.");
  assert.equal(missCostText({ ...cats, lost: [{ cat: "SB", mine: 0, theirs: 1, would: 2 }, { cat: "R", mine: 1, theirs: 2, would: 3 }, { cat: "HR", mine: 0, theirs: 1, would: 1 }] }, name),
    "That swap cost you SB, R and HR, and the week ended 0\u20111\u20111 instead of 1\u20110\u20111.");
  assert.deepEqual(lineupGradeColumns("points", true), { cost: { label: "Points Left on the Bench", short: "Bench Pts" }, flipped: { label: "Matchups Flipped", short: "Flipped" } });
  assert.deepEqual(lineupGradeColumns("categories", false), { cost: null, flipped: null });
  assert.match(lineupGradesNote("categories", true), /keeping the position rules\. A category is lost on the bench/);
  assert.equal(lineupGradesNote("categories", false), "Each finished day, we rebuild every team's best lineup with hindsight from the players it could start that day, keeping the position rules.");
  assert.equal(noMissLine(4), "No better player sat in Week 4.");
});
