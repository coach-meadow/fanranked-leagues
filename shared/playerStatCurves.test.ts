import { test } from "node:test";
import assert from "node:assert/strict";
import { MONTH_LABEL_GAP, rankHistoryModel } from "./playerStatCurves";

// Staff ranks weekly from Mar 1 to Sep 24; the consensus is flat.
const staff = Array.from({ length: 30 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 2, 1) + i * 7 * 864e5).toISOString().slice(0, 10);
  return { date: d, rank: 10 + (i % 5) };
});
const expert = staff.map((p) => ({ date: p.date, averageRank: 12 }));

test("month labels never crowd: the partial first month gives way", () => {
  for (const range of ["all", "90", "30"] as const) {
    const m = rankHistoryModel(staff, expert, range);
    for (let i = 1; i < m.monthLabels.length; i++) {
      assert.ok(m.monthLabels[i].x - m.monthLabels[i - 1].x >= MONTH_LABEL_GAP, `${range}: ${m.monthLabels.map((l) => l.label).join(",")}`);
    }
  }
});

test("a 90-day range starting late in June drops Jun rather than printing JuJul", () => {
  const last = staff[staff.length - 1].date; // 2026-09-20
  const m = rankHistoryModel(staff, expert, "90");
  assert.ok(m.series[0].date.slice(5, 7) === "06" && Number(m.series[0].date.slice(8)) > 20, `starts ${m.series[0].date}, ends ${last}`);
  assert.deepEqual(m.monthLabels.map((l) => l.label), ["Jul", "Aug", "Sep"]);
});
