import { test } from "node:test";
import assert from "node:assert/strict";
import { categoryTargets, streamsNeedsLine, targetChart, targetView, targetsLine, titleOdds } from "./categoryTargets";
import { scoringContext, statShort } from "./scoringFormats";

const names = (id: string) => id;

test("category targets label push, hold, punt and safe from the gaps and the season left", () => {
  const lines = {
    HR: [{ franchiseId: "A", value: 120, points: 3 }, { franchiseId: "B", value: 118, points: 2 }, { franchiseId: "C", value: 90, points: 1 }],
    ERA: [{ franchiseId: "A", value: 3.20, points: 3 }, { franchiseId: "B", value: 3.25, points: 2 }, { franchiseId: "C", value: 4.60, points: 1 }],
    SB: [{ franchiseId: "A", value: 40, points: 1 }, { franchiseId: "B", value: 90, points: 3 }, { franchiseId: "C", value: 60, points: 2 }],
    AVG: [{ franchiseId: "A", value: 0.262, points: 2 }, { franchiseId: "B", value: 0.263, points: 3 }, { franchiseId: "C", value: 0.240, points: 1 }],
  };
  const b = Object.fromEntries(categoryTargets(lines, "B", names, 0.5).map((t) => [t.cat, t]));
  assert.equal(b.HR.label, "push"); assert.equal(b.HR.gapUp, 2); assert.match(b.HR.line, /2 behind A for a point \(2nd\)/);
  assert.equal(b.ERA.label, "push"); assert.ok(Math.abs((b.ERA.gapUp as number) - 0.05) < 1e-9);
  assert.equal(b.SB.label, "safe"); assert.equal(b.SB.rank, 1);
  assert.equal(b.AVG.label, "hold", "leading by a point of average with half a season left");
  const a = Object.fromEntries(categoryTargets(lines, "A", names, 0.2).map((t) => [t.cat, t]));
  assert.equal(a.SB.label, "punt", "50 steals back in last place with a fifth of the season left");
  assert.equal(a.HR.label, "hold");
  const c = Object.fromEntries(categoryTargets(lines, "C", names, 0.3).map((t) => [t.cat, t]));
  assert.equal(c.HR.label, "punt");
  // Sorted by what to do first.
  const order = categoryTargets(lines, "B", names, 0.5).map((t) => t.label);
  assert.equal(order[0], "push");
});

test("title odds follow the points gap and shrink as the season runs out", () => {
  const totals = [{ franchiseId: "A", points: 80 }, { franchiseId: "B", points: 76 }, { franchiseId: "C", points: 50 }];
  const early = titleOdds(totals, 0.9);
  const late = titleOdds(totals, 0.05);
  assert.equal(early[0].franchiseId, "A"); assert.equal(early[0].place, 1);
  assert.ok(Math.abs(early.reduce((n, t) => n + t.odds, 0) - 100) < 0.5);
  assert.ok(late[0].odds > early[0].odds, "the leader's odds rise as time runs out");
  assert.ok(late[2].odds < early[2].odds);
  assert.ok(late[1].odds < late[0].odds && late[1].odds > late[2].odds);
  assert.deepEqual(titleOdds([], 0.5), []);
});

test("target lines print values with fmtCatValue, and a best ratio's gap as it always did", () => {
  const lines = {
    ERA: [{ franchiseId: "A", value: 3.20, points: 3 }, { franchiseId: "B", value: 3.25, points: 2 }, { franchiseId: "C", value: 4.60, points: 1 }],
    AVG: [{ franchiseId: "A", value: 0.262, points: 2 }, { franchiseId: "B", value: 0.263, points: 3 }, { franchiseId: "C", value: 0.240, points: 1 }],
    KBB: [{ franchiseId: "A", value: Infinity, points: 3 }, { franchiseId: "B", value: 3.5, points: 2 }, { franchiseId: "C", value: 2, points: 1 }],
  };
  const b = Object.fromEntries(categoryTargets(lines, "B", names, 0.5).map((t) => [t.cat, t.line]));
  assert.equal(b.ERA, "ERA: 0.05 behind A for a point (2nd).");
  assert.equal(b.AVG, "AVG: A is .001 away (1st); defend it.");
  assert.equal(b.KBB, "K/BB: Infinity out of reach (2nd); spend elsewhere.");
  const a = Object.fromEntries(categoryTargets(lines, "A", names, 0.5).map((t) => [t.cat, t.line]));
  assert.equal(a.KBB, "K/BB: B is Infinity away (1st); defend it.");
});

// Dave Thomas Memorial League (Fantrax import, Dec 9 2026): K% and BAA took the counting rule's reach of two, so a team
// a whole percent behind read "push", and the line printed the gap as "0.0".
test("a catalog rate's target reads its own scale and prints the catalog's way", () => {
  const lines = {
    KPCT: [{ franchiseId: "A", value: 0.19, points: 3 }, { franchiseId: "B", value: 0.215, points: 2 }, { franchiseId: "C", value: 0.26, points: 1 }],
    OAVG: [{ franchiseId: "A", value: 0.221, points: 3 }, { franchiseId: "B", value: 0.222, points: 2 }, { franchiseId: "C", value: 0.27, points: 1 }],
  };
  const c = Object.fromEntries(categoryTargets(lines, "C", names, 0.1).map((t) => [t.cat, t]));
  assert.equal(c.KPCT.label, "punt", "4.5 points of K% with a tenth of the season left is out of reach");
  assert.equal(c.KPCT.line, "K%: 4.5% out of reach (3rd); spend elsewhere.");
  const b = Object.fromEntries(categoryTargets(lines, "B", names, 0.5).map((t) => [t.cat, t]));
  assert.equal(b.OAVG.label, "push");
  assert.equal(b.OAVG.line, "BAA: .001 behind A for a point (2nd).");
});

// Dec 9 2026: a hosted league scoring K%, BAA and a custom R+RBI read "KPCT:", "OAVG:" and "R_RBI:" in its lines and
// "Push KPCT" in the summary. Every line names a category as the league does, never by its key.
test("target lines and the summary line name each category by the league's label, never its key", () => {
  const sctx = scoringContext({ customCats: [{ key: "R_RBI", label: "Runs Plus RBI", formula: "R + RBI", pitcher: false }] });
  const catName = (c: string) => statShort(c, sctx);
  const lines = {
    KPCT: [{ franchiseId: "A", value: 0.19, points: 3 }, { franchiseId: "B", value: 0.215, points: 2 }, { franchiseId: "C", value: 0.26, points: 1 }],
    OAVG: [{ franchiseId: "A", value: 0.221, points: 3 }, { franchiseId: "B", value: 0.222, points: 2 }, { franchiseId: "C", value: 0.27, points: 1 }],
    R_RBI: [{ franchiseId: "A", value: 400, points: 3 }, { franchiseId: "B", value: 398, points: 2 }, { franchiseId: "C", value: 200, points: 1 }],
    HR: [{ franchiseId: "A", value: 120, points: 3 }, { franchiseId: "B", value: null, points: 1 }, { franchiseId: "C", value: 90, points: 2 }],
  };
  const keys = /\b(KPCT|OAVG|R_RBI)\b/;
  for (const me of ["A", "B", "C"]) {
    const targets = categoryTargets(lines, me, (id) => id, 0.5, undefined, catName);
    for (const t of targets) assert.doesNotMatch(t.line, keys, t.line);
    assert.doesNotMatch(targetsLine(targets, { odds: 40, place: 2 }, catName), keys);
  }
  const b = Object.fromEntries(categoryTargets(lines, "B", (id) => id, 0.5, undefined, catName).map((t) => [t.cat, t]));
  assert.equal(b.OAVG.line, "BAA: .001 behind A for a point (2nd).");
  assert.equal(b.R_RBI.line, "Runs Plus RBI: 2 behind A for a point (2nd).");
  assert.equal(b.HR.line, "HR: nothing on the board yet.");
  assert.equal(targetsLine(Object.values(b), { odds: 40, place: 2 }, catName), "40% to win it, 2nd today. Push BAA, Runs Plus RBI. Let K% go.");
  // With no league context the catalog's short names still stand in for the keys.
  const plain = Object.fromEntries(categoryTargets(lines, "C", (id) => id, 0.1).map((t) => [t.cat, t.line]));
  assert.match(plain.KPCT, /^K%: /);
  assert.match(plain.OAVG, /^BAA: /);
});

test("the Streamers line names the categories it pushes and lets go by the league's label, never the key", () => {
  const sctx = scoringContext({ customCats: [{ key: "R_RBI", label: "Runs Plus RBI", formula: "R + RBI", pitcher: false }] });
  const catName = (c: string) => statShort(c, sctx);
  assert.equal(streamsNeedsLine(["KPCT", "R_RBI"], ["OAVG"], catName), "Ranked by your category needs: pushing K%, Runs Plus RBI; letting BAA go.");
  assert.equal(streamsNeedsLine([], ["KPCT"], catName), "Ranked by your category needs: letting K% go.");
  assert.equal(streamsNeedsLine(["HR"], [], catName), "Ranked by your category needs: pushing HR.");
  assert.equal(streamsNeedsLine([], [], catName), "Ranked by your category needs.");
});

test("a target's chart sorts the teams, scales the bars and names the team the call is about", () => {
  const row = (franchiseId: string, value: number | null, points: number) => ({ franchiseId, value, points });
  const HR = [row("C", 90, 2), row("A", 120, 4), row("B", 105, 3), row("D", null, 1)];
  const t = (cat: string, label: "push" | "hold" | "safe" | "even" | "punt", gapUp: number | null, cushion: number | null) => ({ cat, label, gapUp, cushion });
  const push = targetChart(t("HR", "push", 15, 15), HR, "B", false);
  assert.deepEqual(push.bars.map((b) => [b.franchiseId, b.share]), [["A", 1], ["B", 0.5], ["C", 0]]);
  assert.equal(push.rank, 2);
  assert.deepEqual(push.rival, { franchiseId: "A", side: "pass", gap: 15 });
  assert.deepEqual(targetChart(t("HR", "hold", 15, 15), HR, "B", false).rival, { franchiseId: "C", side: "ahead", gap: 15 });
  // Last place has nobody behind, so a category let go shows what it takes to pass the next team.
  assert.deepEqual(targetChart(t("HR", "punt", 15, null), HR, "C", false).rival, { franchiseId: "B", side: "pass", gap: 15 });
  // No total yet: the league's bars, no place and no rival.
  const none = targetChart(t("HR", "even", null, null), HR, "D", false);
  assert.deepEqual([none.bars.length, none.rank, none.rival], [3, null, null]);
  // Lower wins: the lowest ERA stands tallest and first.
  const era = targetChart(t("ERA", "safe", null, 0.5), [row("A", 4, 1), row("B", 3, 3), row("C", 3.5, 2)], "B", true);
  assert.deepEqual(era.bars.map((b) => [b.franchiseId, b.share]), [["B", 1], ["C", 0.5], ["A", 0]]);
  // Tied teams share a place, and level totals draw level bars.
  const tied = targetChart(t("SV", "even", 0, null), [row("A", 5, 1.5), row("B", 5, 1.5)], "B", false);
  assert.deepEqual([tied.rank, ...tied.bars.map((b) => b.share)], [1, 1, 1]);
  // A best ratio (Infinity) is full height and never a gap to chase.
  const kbb = targetChart(t("KBB", "push", Infinity, 1), [row("A", Infinity, 3), row("B", 4, 2), row("C", 3, 1)], "B", false);
  assert.deepEqual(kbb.bars.map((b) => b.share), [1, 1, 0]);
  assert.deepEqual(kbb.rival, { franchiseId: "C", side: "ahead", gap: 1 });
  // NF-3: after JSON the best ratio's value is null and its line says best; it still stands first and full height.
  const wire = [{ franchiseId: "A", value: null, points: 3, best: true as const }, row("B", 4, 2), row("C", 3, 1)];
  const kbbWire = targetChart(t("KBB", "push", null, 1), wire, "B", false);
  assert.deepEqual(kbbWire.bars.map((b) => [b.franchiseId, b.share]), [["A", 1], ["B", 1], ["C", 0]]);
  assert.equal(kbbWire.rank, 2);
  assert.deepEqual((["push", "hold", "safe", "even", "punt"] as const).map(targetView), ["push", "hold", "safe", "safe", "safe"]);
});
