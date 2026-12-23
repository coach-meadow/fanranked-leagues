/**
 * The commissioner's season controls moved from the website's panels to their owners (PlayoffBracket.tsx,
 * WeekScoringPanel.tsx, KeyDates.tsx CalendarEditor, DuesPanel.tsx): the exact words and rules each printed, so the
 * website and the app read the same.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { playoffControls, playoffRoundLabel, scoringWeekLabel } from "./bracket";
import { rescoreLine, scoringWeeks } from "./scoringPeriods";
import { PLANNED_DATE_NOTE, SHOWN_CALENDAR_KEYS, calendarRulesLine, editorCalendarKeys } from "./calendar";
import { duesRemindLine } from "./duesCollection";

const round = (...statuses: string[]) => ({ matchups: statuses.map((status) => ({ status })) });

test("playoffControls: Start until a round exists, opening once the regular season is final", () => {
  assert.deepEqual(playoffControls({ rounds: [], regularFinal: false, champion: null }), {
    showStart: true, canStart: false, showAdvance: false, canAdvance: false, line: "Start opens once every regular-season week is final.",
  });
  assert.deepEqual(playoffControls({ rounds: [], regularFinal: true, champion: null }), {
    showStart: true, canStart: true, showAdvance: false, canAdvance: false,
    line: "The regular season is final. The job starts the bracket on the playoff date; start it now if you do not want to wait.",
  });
});

test("playoffControls: Advance once started, opening when the latest round is final, gone with a champion", () => {
  assert.deepEqual(playoffControls({ rounds: [round("final", "final"), round("final", "live")], regularFinal: true, champion: null }), {
    showStart: false, canStart: false, showAdvance: true, canAdvance: false, line: "Advance opens once every matchup in the round is final.",
  });
  assert.deepEqual(playoffControls({ rounds: [round("live"), round("final")], regularFinal: true, champion: null }), {
    showStart: false, canStart: false, showAdvance: true, canAdvance: true,
    line: "This round is final. The job advances it overnight; advance now if you do not want to wait.",
  });
  assert.deepEqual(playoffControls({ rounds: [round("final")], regularFinal: true, champion: "f1" }), {
    showStart: false, canStart: false, showAdvance: false, canAdvance: false, line: "The bracket is complete.",
  });
});

test("week labels and the re-score line", () => {
  assert.equal(playoffRoundLabel(2), "Playoff Round 2");
  assert.equal(scoringWeekLabel({ week: 5, round: null }), "Week 5");
  assert.equal(scoringWeekLabel({ week: 24, round: 1 }), "Playoff Round 1");
  assert.equal(rescoreLine("Week 5", 0), "Week 5 is unchanged");
  assert.equal(rescoreLine("Week 5", 1), "Week 5 re-scored: 1 result changed");
  assert.equal(rescoreLine("Playoff Round 1", 3), "Playoff Round 1 re-scored: 3 results changed");
});

test("scoringWeeks: a week spans its matchups, is final only when all are, and keeps its round", () => {
  const weeks = scoringWeeks([
    { week: 2, startsOn: "2026-04-06", endsOn: "2026-04-12", status: "final" },
    { week: 1, startsOn: "2026-03-30", endsOn: "2026-04-05", status: "final" },
    { week: 1, startsOn: "2026-03-26", endsOn: "2026-04-05", status: "final" },
    { week: 2, startsOn: "2026-04-06", endsOn: "2026-04-13", status: "live" },
    { week: 3, startsOn: "2026-04-14", endsOn: "2026-04-20", status: "scheduled", playoffRound: 1 },
  ]);
  assert.deepEqual(weeks, [
    { week: 1, startsOn: "2026-03-26", endsOn: "2026-04-05", final: true, round: null },
    { week: 2, startsOn: "2026-04-06", endsOn: "2026-04-13", final: false, round: null },
    { week: 3, startsOn: "2026-04-14", endsOn: "2026-04-20", final: false, round: 1 },
  ]);
});

test("the League Calendar editor's keys, planned note and rules line", () => {
  assert.deepEqual(editorCalendarKeys(), [...SHOWN_CALENDAR_KEYS]);
  assert.ok(!editorCalendarKeys({ trades: false }).includes("tradeDeadline"));
  assert.equal(PLANNED_DATE_NOTE, "Set by the Season Calendar.");
  assert.equal(calendarRulesLine({}, 2027), "Every rule that says \"after\" or \"until\" reads these dates: trade deadline, cut-down day, keeper deadline, rollover to next season. Blank means the default for 2027.");
  assert.equal(calendarRulesLine({ trades: false }, 2027), "Every rule that says \"after\" or \"until\" reads these dates: cut-down day, keeper deadline, rollover to next season. Blank means the default for 2027.");
});

test("duesRemindLine", () => {
  assert.equal(duesRemindLine({ sent: 1, skipped: 0 }), "Reminder sent to 1 team");
  assert.equal(duesRemindLine({ sent: 3, skipped: 2 }), "Reminder sent to 3 teams");
  assert.equal(duesRemindLine({ sent: 0, skipped: 2 }), "Those teams were just reminded");
  assert.equal(duesRemindLine({ sent: 0, skipped: 0 }), "No claimed team still owes");
});
