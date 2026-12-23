import test from "node:test";
import assert from "node:assert/strict";
import { FIRST_PAST_SEASON, FIRST_LOG_SEASON, STAT_SPANS, PROJ_PERIODS, offseasonLinesRange, parseTeamDayRange, projPeriodShortLabel, readsProjectedValues, seasonValuesChoice, statSpanShortLabel, projPeriodLabel, projPeriodTabLabel, statSpanFrom, statSpanLabel, teamDayRangeLabel, teamDaySpanParam, type TeamDayRange } from "./teamDayRange";

test("stats spans parse as before, with 14 in place of 15", () => {
  assert.deepEqual(parseTeamDayRange({}, 2026), { kind: "stats", span: 1 });
  assert.deepEqual(parseTeamDayRange({ span: "1" }, 2026), { kind: "stats", span: 1 });
  assert.deepEqual(parseTeamDayRange({ span: "7" }, 2026), { kind: "stats", span: 7 });
  assert.deepEqual(parseTeamDayRange({ span: "14" }, 2026), { kind: "stats", span: 14 });
  assert.deepEqual(parseTeamDayRange({ span: "30" }, 2026), { kind: "stats", span: 30 });
  assert.deepEqual(parseTeamDayRange({ span: "season" }, 2026), { kind: "stats", span: "season" });
});

test("span=15, the old Last 15 Days, answers as Last 14 Days", () => {
  const r = parseTeamDayRange({ span: "15" }, 2026);
  assert.deepEqual(r, { kind: "stats", span: 14 });
  assert.ok(!("error" in r));
  assert.equal(teamDaySpanParam(r), "14");
  assert.equal(teamDayRangeLabel(r, { onToday: true, seasonYear: 2026 }), "Last 14 Days");
});

test("an unknown span still reads as the day", () => {
  for (const span of ["", "2", "abc", "60", "1,7"]) assert.deepEqual(parseTeamDayRange({ span }, 2026), { kind: "stats", span: 1 }, span);
});

test("past seasons: any year from the history's first season through the one before the date on view", () => {
  assert.deepEqual(parseTeamDayRange({ span: "2025" }, 2026), { kind: "past", season: 2025 });
  assert.deepEqual(parseTeamDayRange({ span: "2024" }, 2026), { kind: "past", season: 2024 });
  assert.deepEqual(parseTeamDayRange({ span: String(FIRST_PAST_SEASON) }, 2026), { kind: "past", season: FIRST_PAST_SEASON });
  assert.deepEqual(parseTeamDayRange({ span: "2026" }, 2026), { kind: "stats", span: 1 }, "this season is span=season");
  assert.deepEqual(parseTeamDayRange({ span: "2027" }, 2026), { kind: "stats", span: 1 }, "no future season");
  assert.deepEqual(parseTeamDayRange({ span: String(FIRST_PAST_SEASON - 1) }, 2026), { kind: "stats", span: 1 }, "before the history");
  // The Team Log reads a league's Yahoo seasons back past the MLB lines.
  assert.deepEqual(parseTeamDayRange({ span: "2014" }, 2026, FIRST_LOG_SEASON), { kind: "past", season: 2014 });
  assert.deepEqual(parseTeamDayRange({ span: String(FIRST_LOG_SEASON - 1) }, 2026, FIRST_LOG_SEASON), { kind: "stats", span: 1 });
  assert.deepEqual(parseTeamDayRange({ span: "2026" }, 2027), { kind: "past", season: 2026 }, "a January 2027 date reads 2026 as past");
});

test("projected periods: today, n7, ros and next; exclusive with a stats span", () => {
  assert.deepEqual(parseTeamDayRange({ proj: "today" }, 2026), { kind: "proj", proj: "today" });
  assert.deepEqual(parseTeamDayRange({ proj: "next" }, 2026), { kind: "proj", proj: "next" });
  assert.deepEqual(parseTeamDayRange({ proj: "n7" }, 2026), { kind: "proj", proj: "n7" });
  assert.deepEqual(parseTeamDayRange({ proj: "ros", span: "1" }, 2026), { kind: "proj", proj: "ros" }, "span=1 is the default, so it may ride along");
  assert.deepEqual(parseTeamDayRange({ proj: "ros", span: "" }, 2026), { kind: "proj", proj: "ros" });
  assert.deepEqual(parseTeamDayRange({ proj: "" }, 2026), { kind: "stats", span: 1 }, "an empty proj is no proj");
  assert.ok("error" in parseTeamDayRange({ proj: "n7", span: "7" }, 2026));
  assert.ok("error" in parseTeamDayRange({ proj: "n7", span: "2025" }, 2026));
  assert.ok("error" in parseTeamDayRange({ proj: "week" }, 2026));
});

test("labels are Title Case, and the response names the season it reads", () => {
  assert.deepEqual(STAT_SPANS.map((s) => statSpanLabel(s)), ["Today", "Last 7 Days", "Last 14 Days", "Last 30 Days", "Season"]);
  assert.equal(statSpanLabel(1, false), "This Day");
  assert.deepEqual((["today", "n7", "ros"] as const).map((p) => projPeriodLabel(p)), ["Projected Today", "Next 7 Days", "Rest of Season"]);
  assert.equal(projPeriodLabel("next", 2026), "2027", "next season is named by its year");
  assert.equal(projPeriodLabel("next"), "Next Season");
  const opts = { onToday: true, seasonYear: 2026 };
  assert.equal(teamDayRangeLabel({ kind: "stats", span: "season" }, opts), "2026 Season");
  assert.equal(teamDayRangeLabel({ kind: "stats", span: 1 }, { onToday: false, seasonYear: 2026 }), "This Day");
  assert.equal(teamDayRangeLabel({ kind: "past", season: 2025 }, opts), "2025");
  assert.equal(teamDayRangeLabel({ kind: "proj", proj: "n7" }, opts), "Next 7 Days");
  assert.equal(teamDayRangeLabel({ kind: "proj", proj: "next" }, opts), "2027");
  assert.equal(teamDaySpanParam({ kind: "past", season: 2024 }), "2024");
  assert.equal(teamDaySpanParam({ kind: "stats", span: "season" }), "season");
  assert.equal(teamDaySpanParam({ kind: "proj", proj: "ros" }), null);
});

test("the desktop period control names the projected day Today; the view already says projected", () => {
  assert.deepEqual(PROJ_PERIODS.map((p) => projPeriodTabLabel(p, 2026)), ["Today", "Next 7 Days", "Rest of Season", "2027"]);
});

test("a span's first day: the season's start, the day itself, or the span's days back with both ends counted", () => {
  assert.equal(statSpanFrom("season", "2026-07-04", "2026-03-01"), "2026-03-01");
  assert.equal(statSpanFrom(1, "2026-07-04", "2026-03-01"), "2026-07-04");
  assert.equal(statSpanFrom(7, "2026-07-04", "2026-03-01"), "2026-06-28");
  assert.equal(statSpanFrom(14, "2026-07-04", "2026-03-01"), "2026-06-21");
  assert.equal(statSpanFrom(30, "2026-03-05", "2026-03-01"), "2026-02-04");
});

test("the phone's Team Settings switches name each range short", () => {
  assert.deepEqual(STAT_SPANS.map(statSpanShortLabel), ["Today", "7 Days", "14 Days", "30 Days", "Season"]);
  assert.deepEqual((["today", "n7", "ros"] as const).map(projPeriodShortLabel), ["Today", "Next 7 Days", "Rest of Season"]);
});

test("Offseason Mode's Values: values=earned|projected picks the season apart from the range; left out, the range decides", () => {
  assert.equal(seasonValuesChoice({ values: "projected" }), "projected");
  assert.equal(seasonValuesChoice({ values: "earned" }), "earned");
  assert.equal(seasonValuesChoice({ values: "gross" }), null);
  assert.equal(seasonValuesChoice({}), null);
  const season = { kind: "stats", span: "season" } as const, ros = { kind: "proj", proj: "ros" } as const;
  assert.equal(readsProjectedValues(season, null), false);
  assert.equal(readsProjectedValues(ros, null), true);
  assert.equal(readsProjectedValues(season, "projected"), true);
  assert.equal(readsProjectedValues(ros, "earned"), false);
});

/** A range the tests know parses. */
function range(q: { span?: unknown; proj?: unknown }, viewYear: number): TeamDayRange {
  const r = parseTeamDayRange(q, viewYear);
  if ("error" in r) throw new Error(r.error);
  return r;
}

test("offseasonLinesRange: Offseason Mode's Season reads the season just played in full (Dec 4 2026, the -/- lines)", () => {
  const season = range({ span: "season" }, 2027);
  // The bar says 2026 Season, so the lines read 2026, not 2027's empty ledger.
  assert.deepEqual(offseasonLinesRange(season, { offseason: true, playedSeason: 2026, viewYear: 2027 }), { kind: "past", season: 2026 });
  // 2026 is the date's own year.
  assert.deepEqual(offseasonLinesRange(range({ span: "season" }, 2026), { offseason: true, playedSeason: 2026, viewYear: 2026 }), { kind: "past", season: 2026 });
  // span=2026 on a 2026 date (the parser reads it as one day) reads the season too, in the offseason only.
  const year = range({ span: "2026" }, 2026);
  assert.deepEqual(year, { kind: "stats", span: 1 });
  assert.deepEqual(offseasonLinesRange(year, { offseason: true, playedSeason: 2026, viewYear: 2026, span: "2026" }), { kind: "past", season: 2026 });
  assert.equal(offseasonLinesRange(year, { offseason: false, playedSeason: 2026, viewYear: 2026, span: "2026" }), year);
});

test("offseasonLinesRange: every other range, and every range in season, reads as asked", () => {
  const o = { offseason: true, playedSeason: 2026, viewYear: 2027 };
  for (const q of [{}, { span: "1" }, { span: "7" }, { span: "14" }, { span: "30" }, { span: "2025" }, { proj: "ros" }, { proj: "next" }]) {
    const r = range(q, 2027);
    assert.equal(offseasonLinesRange(r, { ...o, span: "span" in q ? q.span : undefined }), r, JSON.stringify(q));
  }
  const season = range({ span: "season" }, 2026);
  assert.equal(offseasonLinesRange(season, { offseason: false, playedSeason: 2026, viewYear: 2026 }), season, "in season the Season is the date's own, from the ledger");
  assert.equal(offseasonLinesRange(season, { offseason: true, playedSeason: null, viewYear: 2026 }), season, "no season with lines: as asked");
  assert.equal(offseasonLinesRange(season, { offseason: true, playedSeason: 2027, viewYear: 2026 }), season, "never a season after the date's");
  assert.equal(offseasonLinesRange(season, { offseason: true, playedSeason: FIRST_PAST_SEASON - 1, viewYear: 2026 }), season, "never before the MLB lines begin");
  assert.deepEqual(offseasonLinesRange(season, { offseason: true, playedSeason: 2010, viewYear: 2026, firstPast: FIRST_LOG_SEASON }), { kind: "past", season: 2010 }, "the Team Log's first season is its own");
  // The response still names the range asked.
  assert.equal(teamDaySpanParam(season), "season");
  assert.equal(teamDayRangeLabel(season, { onToday: false, seasonYear: 2026 }), "2026 Season");
});
