import { test } from "node:test";
import assert from "node:assert/strict";
import type { KeyDate } from "@shared/hosted/calendar";
import { keyDatesLine, LINE_W } from "./keyDatesLine";

const today = "2026-07-10";
const d = (key: string, label: string, date: string) => {
  const daysAway = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  return { key, label, help: "", date, daysAway, past: daysAway < 0 } as KeyDate;
};
const dates = [d("openingDay", "Opening Day", "2026-03-26"), d("tradeDeadline", "Trade Deadline", "2026-08-30"), d("faabReset", "Free Agent Budget Resets", "2026-08-31"), d("playoffsStart", "Playoffs Start", "2026-09-01"), d("seasonEnd", "Season Ends", "2026-09-27")];

test("labels close together never sit on each other, and stay inside the card", () => {
  const { labels } = keyDatesLine(dates, today);
  const box = (l: (typeof labels)[number]) => { const w = Math.max(l.label.length * 7.4, l.when.length * 6.4) / 2; return [l.textX - w, l.textX + w]; };
  for (const a of labels) {
    assert.ok(box(a)[0] >= 0 && box(a)[1] <= LINE_W, a.label);
    for (const b of labels) if (a !== b && a.up === b.up && a.lane === b.lane) assert.ok(box(a)[1] <= box(b)[0] || box(b)[1] <= box(a)[0], `${a.label} / ${b.label}`);
  }
});

test("the played stretch ends today, and a today far from the season is not drawn", () => {
  const line = keyDatesLine(dates, today);
  assert.equal(line.played![1], line.todayX);
  assert.ok(line.playoffs![0] < line.playoffs![1]);
  const winter = keyDatesLine(dates, "2025-12-01");
  assert.equal(winter.todayX, null);
  assert.equal(winter.played, null);
});

test("no label takes Today's place, and no line to a far label runs through a nearer one's words", () => {
  const near = [...dates, d("keepers", "Keeper Deadline", "2026-07-12"), d("cut", "Cut-Down Day", "2026-07-20")].sort((a, b) => a.date.localeCompare(b.date));
  const { labels, todayX } = keyDatesLine(near, today);
  const half = (l: (typeof labels)[number]) => Math.max(l.label.length * 7.4, l.when.length * 6.4) / 2;
  for (const l of labels) {
    if (l.up && l.lane === 0) assert.ok(Math.abs(l.textX - todayX!) > half(l) + 20, l.label);
    for (const far of labels) if (far.up === l.up && far.lane > l.lane) assert.ok(Math.abs(far.x - l.textX) > half(l), `${far.label} / ${l.label}`);
  }
});
