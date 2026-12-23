/**
 * The league room's Pick Impact and odds wording (room/impactView.ts, board YourTurn): the Impact and odds cells as
 * plain values, the cards' "Roto Pts · Finish 5th → 3rd", "Biggest jumps" and "Back at 4.10", the tab's rank-after and
 * finish cells, the pick bar's note. No em-dashes; the arrow is the board's "→".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CategoryImpact, ImpactMetric, PickImpactRow } from "@shared/mockDraft/pickImpact";
import type { DraftState } from "@shared/mockDraft/types";
import { atPickLabel, cardImpact, categoryMeter, finishLine, finishPhrase, finishCell, finishNow, impactText, impactTitle, jumpsLine, nextOddsTitle, oddsText, rankCell, rankNow } from "./impactView";

const cat = (key: string, over: Partial<CategoryImpact> = {}): CategoryImpact => ({
  key, label: key, side: "hitting", lowerIsBetter: false, rate: false, digits: 0, rankBefore: 5, rankAfter: 5, rankChange: 0,
  valueBefore: null, valueAfter: null, added: null, touched: true, drafted: true, draftedAfter: true, ...over,
});
const row = (metric: ImpactMetric, over: Partial<PickImpactRow> = {}): PickImpactRow => ({
  playerId: "x", metric, cats: [], pointsBefore: 50, pointsAfter: 62.5, pointsGain: 12.5, finishBefore: 5, finishAfter: 3, finishChange: 2, teams: 12, ...over,
});
const league = { config: { teams: 12 } } as DraftState;

test("cells: the gain and the odds as plain values, '-' where there is none", () => {
  assert.equal(impactText(row("roto")), "+12.5");
  assert.equal(impactText(row("roto", { pointsGain: -1 })), "-1");
  assert.equal(impactText(row("roto", { pointsGain: 0 })), "+0");
  assert.equal(impactText(undefined), "-");
  assert.equal(oddsText(0.312), "31%");
  assert.equal(oddsText(1), "99%", "never a sure thing");
  assert.equal(oddsText(0), "1%");
  assert.equal(oddsText(null), "-");
  assert.equal(atPickLabel(league, 46), "At 4.10", "round and slot, as the board's mockup reads");
  assert.equal(impactTitle("roto"), "Roto Pts gained if you draft him");
  assert.equal(impactTitle("points"), "Proj Pts gained if you draft him");
  assert.equal(nextOddsTitle(league, 46), "Chance he is still there at your next pick, 4.10");
});

test("cards: the finish line by metric, the biggest jumps, Back at the next pick", () => {
  assert.equal(finishLine(row("roto")), "Roto Pts · Finish 5th → 3rd");
  assert.equal(finishLine(row("catWins", { finishBefore: 4, finishAfter: 4 })), "Cat Wins · Finish 4th", "a pick that does not move you");
  assert.equal(finishLine(row("points")), "Proj Pts · Pts Rank 5th → 3rd");
  const r = row("roto", { cats: [cat("HR", { rankAfter: 3, rankChange: 2 }), cat("R", { rankBefore: 6, rankAfter: 4, rankChange: 2 }), cat("SB", { rankAfter: 4, rankChange: 1 })] });
  assert.equal(jumpsLine(r), "Biggest jumps: HR 5th → 3rd, R 6th → 4th");
  assert.equal(jumpsLine(row("roto", { cats: [cat("AVG")] })), null);
  assert.equal(jumpsLine(row("points")), null, "a points league has no categories");
});

test("the player card: the gain over its metric with the finish under it, the odds at your next pick, the jumps", () => {
  assert.equal(finishPhrase(row("roto")), "Finish 5th → 3rd");
  assert.equal(finishPhrase(row("points", { finishBefore: 4, finishAfter: 4 })), "Pts Rank 4th");
  const r = row("roto", { cats: [cat("HR", { rankAfter: 3, rankChange: 2 })] });
  assert.deepEqual(cardImpact(r, { state: league, overall: 46, p: 0.06 }), {
    gain: { value: "+12.5", label: "Roto Pts", sub: "Finish 5th → 3rd" }, back: { label: "Back at 4.10", odds: "6%" }, jumps: "Biggest jumps: HR 5th → 3rd",
  });
  assert.deepEqual(cardImpact(row("catWins"), null), { gain: { value: "+12.5", label: "Cat Wins", sub: "Finish 5th → 3rd" }, back: null, jumps: null }, "no odds: the gain alone");
  assert.deepEqual(cardImpact(undefined, { state: league, overall: 46, p: 0.5 }), { gain: null, back: { label: "Back at 4.10", odds: "50%" }, jumps: null }, "no line: the odds alone");
  assert.equal(cardImpact(null, { state: league, overall: 46, p: null }), null, "neither");
});

test("the tab: your rank after the pick, up when he moves you up; none on a side you have not drafted on", () => {
  assert.deepEqual(rankCell(cat("HR", { rankAfter: 3, rankChange: 2 })), { text: "3rd", up: true });
  assert.deepEqual(rankCell(cat("AVG")), { text: "5th", up: false }, "no move: the one rank");
  assert.deepEqual(rankCell(cat("W", { drafted: false, draftedAfter: true, rankBefore: 12, rankAfter: 2 })), { text: "2nd", up: false }, "the first arm: where he lands, no move to show");
  assert.deepEqual(rankCell(cat("SV", { drafted: false, draftedAfter: false, touched: false })), { text: "-", up: false });
  assert.equal(rankNow(cat("HR")), "5th");
  assert.equal(rankNow(cat("W", { drafted: false })), "-");
  assert.deepEqual(finishCell(row("roto")), { text: "3rd", up: true });
  assert.equal(finishNow(row("roto")), "5th");
  for (const s of [finishLine(row("roto")), jumpsLine(row("roto", { cats: [cat("HR", { rankAfter: 3, rankChange: 2 })] }))!]) assert.ok(!s.includes(String.fromCharCode(0x2014)));
});
test("the Category Meter: your drafted total and rank now, Hitting then Pitching, then your Roto Pts and finish", () => {
  const now = row("roto", {
    pointsBefore: 64.5, pointsAfter: 64.5, pointsGain: 0, finishBefore: 5, finishAfter: 5, finishChange: 0,
    cats: [
      cat("R", { valueBefore: 1012.4, rankBefore: 3 }), cat("AVG", { rate: true, digits: 3, valueBefore: 0.2684, rankBefore: 6 }),
      cat("W", { side: "pitching", valueBefore: 41.2, rankBefore: 9 }), cat("ERA", { side: "pitching", rate: true, digits: 2, lowerIsBetter: true, valueBefore: 3.414, rankBefore: 2 }),
    ],
  });
  const m = categoryMeter(now)!;
  assert.equal(m.note, "Rank of 12");
  assert.deepEqual(m.sides.map((s) => [s.label, s.rows.map((r) => [r.label, r.total, r.rank])]), [
    ["Hitting", [["R", "1,012", "3rd"], ["AVG", ".268", "6th"]]],
    ["Pitching", [["W", "41", "9th"], ["ERA", "3.41", "2nd"]]],
  ]);
  assert.deepEqual(m.standing, { key: "standing", label: "Roto Pts", total: "64.5", rank: "5th" });
  assert.ok(!m.foot.includes("once you draft"), "both sides drafted");
  assert.ok(!m.foot.includes(String.fromCharCode(0x2014)), "no em-dash");

  // No rank on a side you have drafted nobody on: its total and rank read "-".
  const hittersOnly = categoryMeter({ ...now, metric: "catWins", pointsBefore: 5.42, cats: now.cats.map((c) => (c.side === "pitching" ? { ...c, drafted: false, draftedAfter: false } : c)) })!;
  assert.deepEqual(hittersOnly.sides[1].rows.map((r) => [r.total, r.rank]), [["-", "-"], ["-", "-"]]);
  assert.deepEqual(hittersOnly.standing, { key: "standing", label: "Cat Wins", total: "5.4", rank: "5th" }, "H2H Categories: Cat Wins");
  assert.match(hittersOnly.foot, /Hitting and pitching each show once you draft a player there\.$/);
  // Before your first pick: every row "-" and no standing row.
  const none = categoryMeter({ ...now, cats: now.cats.map((c) => ({ ...c, drafted: false, draftedAfter: false })) })!;
  assert.equal(none.standing, null);
  assert.ok(none.sides.every((s) => s.rows.every((r) => r.total === "-" && r.rank === "-")));
  // A points league has no categories to meter.
  assert.equal(categoryMeter(row("points")), null);
});
