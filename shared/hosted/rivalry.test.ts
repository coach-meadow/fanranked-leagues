import { test } from "node:test";
import assert from "node:assert/strict";
import { rivalryCard, type RivalryData, seasonMeetings, meetingScore } from "./rivalry";

const day = (iso: string) => iso.slice(0, 10);
const W = (w: number, l: number, t = 0) => ({ w, l, t });

test("rivalryCard: the record, the playoffs, the last meeting and the trades, as the rail card prints them", () => {
  const data: RivalryData = {
    record: { all: W(7, 4, 1), playoff: W(1, 0), firstSeason: 2024, last: { season: 2026, week: 22, mine: 87.25, theirs: 80, result: "W", playoff: false, kind: "h2h_points" } },
    trades: { count: 2, lastAt: "2026-06-03T15:00:00.000Z" },
  };
  assert.deepEqual(rivalryCard(data, "Rally Boys", day), {
    span: "2024 to 2026", record: "7-4-1", recordNote: "Your all-time record against Rally Boys",
    rows: [
      { key: "playoffs", label: "Playoffs", value: "1-0-0" },
      { key: "lastMeeting", label: "Last Meeting", value: "2026 Week 22, W 87.3-80.0" },
      { key: "trades", label: "Trades Together", value: "2 · last 2026-06-03" },
    ],
  });
});

test("rivalryCard: categories print whole, a playoff meeting names the playoffs, no trades reads None yet", () => {
  const data: RivalryData = { record: { all: W(1, 0), playoff: W(0, 0), firstSeason: 2026, last: { season: 2026, week: 24, mine: 6, theirs: 4, result: "W", playoff: true, kind: "h2h_categories" } }, trades: { count: 0, lastAt: null } };
  const card = rivalryCard(data, "Beta", day)!;
  assert.equal(card.span, "2026");
  assert.deepEqual(card.rows.map((r) => r.value), ["2026 Playoffs, W 6-4", "None yet"]);
});

test("rivalryCard: nothing with no meeting and no trade; trades alone still draw", () => {
  assert.equal(rivalryCard(null, "Beta", day), null);
  assert.equal(rivalryCard({ record: null, trades: { count: 0, lastAt: null } }, "Beta", day), null);
  const trades = rivalryCard({ record: null, trades: { count: 1, lastAt: null } }, "Beta", day)!;
  assert.deepEqual(trades, { span: null, record: null, recordNote: null, rows: [{ key: "trades", label: "Trades Together", value: "1" }] });
});

test("seasonMeetings: this season's finished games between the two, oldest first, from the viewer's side", () => {
  const m = (id: string, week: number, franchiseA: string, franchiseB: string, result: any, extra = {}) => ({ id, week, franchiseA, franchiseB, status: "final", result, ...extra });
  const list = seasonMeetings([
    m("w9", 9, "them", "me", { kind: "h2h_categories", wins: 12, losses: 4, ties: 2 }, { playoffRound: 1 }),
    m("w2", 2, "me", "them", { kind: "h2h_points", a: 412.5, b: 390 }),
    m("other", 3, "me", "else", { kind: "h2h_points", a: 1, b: 2 }),
    m("live", 10, "me", "them", { kind: "h2h_points", a: 1, b: 2 }, { status: "live" }),
    m("none", 4, "me", "them", null),
  ], "me", "them");
  assert.deepEqual(list, [
    { id: "w2", label: "Week 2", kind: "h2h_points", mine: 412.5, theirs: 390, tied: 0 },
    { id: "w9", label: "Week 9, Playoffs", kind: "h2h_categories", mine: 4, theirs: 12, tied: 2 },
  ]);
  assert.deepEqual([meetingScore(list[0], 412.5), meetingScore(list[1], 4)], ["412.5", "4"]);
});
