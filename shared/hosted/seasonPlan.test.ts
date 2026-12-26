import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSeasonPlan, deadlineFor, resizePlayoffs, perRoundLengths, withRoundWeeks, seasonPlanProblem, seasonPlanText, seasonMonths, seasonFrame, resolveSeasonPlan, validateSeasonPlan, applySeasonPlan, seasonPlanLine, deadlineChoices, calendarLegend, planForSeason, DEFAULT_SEASON_PLAN, type SeasonPlanOptions } from "./seasonPlan";

const plan = (o: Partial<SeasonPlanOptions>, teams: number, year = 2027, extra: { weeksPerRound?: number; roundWeeks?: number[] } = {}) =>
  buildSeasonPlan({ ...DEFAULT_SEASON_PLAN, ...o }, { teams, weeksPerRound: extra.weeksPerRound ?? 1, roundWeeks: extra.roundWeeks }, year);
const span = (p: { from: string; to: string }) => `${p.from}..${p.to}`;

test("2027 defaults (6 teams, opening days joined, All-Star break joined after): the approved prototype's calendar", () => {
  const p = plan({}, 6);
  assert.equal(p.regular.length, 22);
  assert.equal(span(p.regular[0]), "2027-03-24..2027-04-04");
  assert.equal(p.regular[0].joined, "openingDays");
  assert.equal(span(p.regular[15]), "2027-07-12..2027-07-25");
  assert.equal(p.regular[15].joined, "allStar");
  assert.deepEqual(p.playoffs.map(span), ["2027-09-06..2027-09-12", "2027-09-13..2027-09-19", "2027-09-20..2027-09-26"]);
  assert.deepEqual(p.playoffs.map((r) => r.short), ["Rd 1", "Semis", "Champ"]);
  assert.equal(p.tradeDeadline, "2027-08-15");
  assert.deepEqual(p.calendar, { openingDay: "2027-03-24", tradeDeadline: "2027-08-15", playoffsStart: "2027-09-06", seasonEnd: "2027-09-26" });
  assert.deepEqual(p.unscored, []);
  // The windows are the regular weeks, numbered from 1.
  assert.deepEqual(p.windows[0], { week: 1, startsOn: "2027-03-24", endsOn: "2027-04-04" });
  assert.equal(p.windows.length, 22);
});

test("skip the opening days + All-Star week its own + skip the final week + 8 teams", () => {
  const p = plan({ start: "skip", allStar: "own", end: "skip" }, 8);
  assert.equal(p.regular.length, 22);
  assert.equal(span(p.regular[0]), "2027-03-29..2027-04-04");
  assert.equal(span({ from: p.playoffs[0].from, to: p.playoffs[2].to }), "2027-08-30..2027-09-19");
  assert.deepEqual(p.playoffs.map((r) => r.short), ["QF", "Semis", "Champ"]);
  assert.equal(p.tradeDeadline, "2027-08-08");
  assert.equal(p.regular.find((w) => w.from === "2027-07-12")?.note, "3 game days");
  assert.deepEqual(p.unscored, [{ from: "2027-03-24", to: "2027-03-28" }, { from: "2027-09-20", to: "2027-09-26" }]);
});

test("no All-Star matchup + 4 teams: the break week is not scored and the weeks on each side stay one week", () => {
  const p = plan({ allStar: "skip" }, 4);
  assert.equal(p.regular.length, 23);
  assert.equal(span({ from: p.playoffs[0].from, to: p.playoffs[1].to }), "2027-09-13..2027-09-26");
  assert.equal(p.tradeDeadline, "2027-08-22");
  assert.deepEqual(p.allStarSkipped, { from: "2027-07-12", to: "2027-07-18" });
  // The windows keep the gap; validateWindows allows it.
  const i = p.windows.findIndex((w) => w.endsOn === "2027-07-11");
  assert.equal(p.windows[i + 1].startsOn, "2027-07-19");
  assert.equal(p.windows[i + 1].week, p.windows[i].week + 1);
});

test("All-Star week joined before + end Sep 12 + 6 teams", () => {
  const p = plan({ allStar: "before", end: "custom", endDate: "2027-09-12" }, 6);
  assert.equal(p.regular.length, 20);
  assert.equal(span(p.regular.find((w) => w.joined === "allStar")!), "2027-07-05..2027-07-18");
  assert.equal(span({ from: p.playoffs[0].from, to: p.playoffs[2].to }), "2027-08-23..2027-09-12");
  assert.equal(p.tradeDeadline, "2027-08-01");
});

test("an end date snaps to the Sunday on or before it; the opening days can stand alone", () => {
  const p = plan({ end: "custom", endDate: "2027-09-15", openingDays: "own" }, 6);
  assert.equal(p.end, "2027-09-12");
  assert.equal(span(p.regular[0]), "2027-03-24..2027-03-28");
  assert.equal(p.regular[0].note, "Opening Days only");
});

test("championship weeks and weeks per round come off the end round by round", () => {
  const p = plan({}, 6, 2027, { weeksPerRound: 2, roundWeeks: [2, 2, 1] });
  assert.deepEqual(p.playoffs.map((r) => r.weeks), [2, 2, 1]);
  assert.equal(p.playoffs[2].to, "2027-09-26");
  assert.equal(p.playoffs[0].from, "2027-08-23");
  assert.equal(p.regular.length, 20);
});

test("no playoffs: the regular season runs to the end and the playoff start is the day after", () => {
  const p = plan({}, 0);
  assert.equal(p.playoffs.length, 0);
  assert.equal(p.regular[p.regular.length - 1].to, "2027-09-26");
  assert.equal(p.playoffsStart, "2027-09-27");
});

test("roto and points: no bracket and no All-Star choice", () => {
  const p = buildSeasonPlan({ ...DEFAULT_SEASON_PLAN, allStar: "skip" }, { teams: 6 }, 2027, { h2h: false });
  assert.equal(p.playoffs.length, 0);
  assert.equal(p.allStarSkipped, null);
});

test("a league set up mid-season starts at the first Monday on or after today", () => {
  const p = buildSeasonPlan(DEFAULT_SEASON_PLAN, { teams: 6 }, 2027, { from: "2027-05-05" });
  assert.equal(p.regular[0].from, "2027-05-10");
});

test("problems: dates outside the MLB season, start after end, too few weeks, bad shapes", () => {
  assert.equal(seasonPlanProblem(DEFAULT_SEASON_PLAN, { teams: 6 }, 2027), null);
  assert.match(seasonPlanProblem({ ...DEFAULT_SEASON_PLAN, start: "custom", startDate: "2027-03-01" }, { teams: 6 }, 2027) ?? "", /season start has to fall inside the 2027 MLB season \(Mar 24 to Sep 26\)/);
  assert.match(seasonPlanProblem({ ...DEFAULT_SEASON_PLAN, end: "custom", endDate: "2027-10-03" }, { teams: 6 }, 2027) ?? "", /season end has to fall inside/);
  assert.match(seasonPlanProblem({ ...DEFAULT_SEASON_PLAN, start: "custom", startDate: "2027-09-20", end: "custom", endDate: "2027-09-12" }, { teams: 0 }, 2027) ?? "", /start before it ends/);
  assert.match(seasonPlanProblem({ ...DEFAULT_SEASON_PLAN, start: "custom", startDate: "2027-09-06" }, { teams: 6 }, 2027) ?? "", /Too few weeks/);
  assert.match(validateSeasonPlan({ start: "opening", allStar: "after", end: "last", deadlineWeeks: 9 }) ?? "", /deadlineWeeks/);
  assert.match(validateSeasonPlan({ start: "custom", allStar: "after", end: "last", deadlineWeeks: 3 }) ?? "", /startDate/);
  assert.match(validateSeasonPlan("x") ?? "", /object/);
  assert.equal(validateSeasonPlan(undefined), null);
  assert.deepEqual(resolveSeasonPlan({ start: "nope", deadlineWeeks: 2 }), { ...DEFAULT_SEASON_PLAN, deadlineWeeks: 2 });
});

test("the Season step's words match the prototype", () => {
  const t = seasonPlanText(plan({}, 6));
  assert.equal(t.startNote, "Opening Day is a Wednesday");
  assert.equal(t.skipLabel, "Skip the opening days, start Mon, Mar 29");
  assert.equal(t.openingDaysTitle, "The 5 Opening Days");
  assert.equal(t.combineLabel, "Join them to the first full week (Week 1 runs 12 days)");
  assert.equal(t.allStarNote, "No games Jul 12 to 15");
  assert.equal(t.endNote, "Last game Sun, Sep 26");
  assert.equal(t.startLine, "Week 1: Mar 24 to Apr 4, 12 days");
  assert.equal(t.allStarLine, "Week 16: Jul 12 to 25, 14 days");
  assert.equal(t.endLine, "Season ends Sep 26.");
  assert.deepEqual(t.summary, { regularWeeks: 22, regularSpan: "Mar 24 to Sep 5", playoffWeeks: 3, playoffSpan: "Sep 6 to 26", deadline: "Aug 15" });
  assert.equal(t.warning, null);
  const skip = seasonPlanText(plan({ start: "skip", allStar: "skip", end: "skip" }, 6));
  assert.equal(skip.startLine, "Week 1: Mar 29 to Apr 4, 7 days. Mar 24 to 28 not scored.");
  assert.equal(skip.allStarLine, "Jul 12 to 18 not scored. The weeks on each side stay one week.");
  assert.equal(skip.endLine, "Season ends Sep 19. Sep 20 to 26 not scored.");
  const few = seasonPlanText(plan({ end: "custom", endDate: "2027-08-15" }, 12, 2027, { weeksPerRound: 2 }));
  assert.match(few.warning ?? "", /^Only \d+ regular-season weeks\. Try fewer playoff teams or 1-week rounds\.$/);
  assert.equal(seasonPlanLine(plan({}, 6)), "22 weeks, Mar 24 to Sep 5, playoffs Sep 6 to 26, trade deadline Aug 15");
});

test("the calendar: month grids Monday to Sunday, row labels, shades, the break, markers and the deadline", () => {
  const months = seasonMonths(plan({}, 6));
  assert.deepEqual(months.map((m) => m.name), ["March", "April", "May", "June", "July", "August", "September"]);
  const march = months[0];
  // Mar 1 2027 is a Monday: the first row has no blanks.
  assert.equal(march.rows[0].days[0]?.date, "2027-03-01");
  assert.equal(march.rows[0].days[0]?.kind, "pre");
  const openRow = march.rows.find((r) => r.days.some((d) => d?.date === "2027-03-24"))!;
  assert.equal(openRow.label, "Wk 1");
  const open = openRow.days.find((d) => d?.date === "2027-03-24")!;
  assert.equal(open.marker, "open");
  assert.equal(open.kind, "ra");
  const july = months[4];
  const asg = july.rows.flatMap((r) => r.days).find((d) => d?.date === "2027-07-13")!;
  assert.equal(asg.kind, "nog");
  assert.equal(asg.marker, "asg");
  const aug = months[5].rows.flatMap((r) => r.days).find((d) => d?.date === "2027-08-15")!;
  assert.equal(aug.deadline, true);
  assert.match(aug.title, /trade deadline/);
  const sep = months[6];
  const finalRow = sep.rows.find((r) => r.days.some((d) => d?.date === "2027-09-26"))!;
  assert.equal(finalRow.label, "Champ");
  assert.equal(finalRow.playoff, true);
  assert.equal(finalRow.days.find((d) => d?.date === "2027-09-26")?.marker, "last");
  // Weeks alternate shades; playoff rounds alternate greens.
  const wk2 = months[1].rows.flatMap((r) => r.days).find((d) => d?.date === "2027-04-05")!;
  assert.equal(wk2.kind, "rb");
  assert.equal(sep.rows.flatMap((r) => r.days).find((d) => d?.date === "2027-09-13")?.kind, "po2");
  // A skipped final week reads Not scored.
  const skipped = seasonMonths(plan({ end: "skip" }, 6))[6].rows.flatMap((r) => r.days).find((d) => d?.date === "2027-09-22")!;
  assert.equal(skipped.kind, "off");
  assert.equal(skipped.title, "Not scored");
});

test("an unpublished year falls back to the calendar's guesses with no All-Star break", () => {
  const f = seasonFrame(2030);
  assert.equal(f.published, false);
  assert.equal(f.allStarBreak, null);
  const p = buildSeasonPlan(DEFAULT_SEASON_PLAN, { teams: 6 }, 2030);
  assert.equal(p.regular.some((w) => w.joined === "allStar"), false);
  assert.match(seasonPlanText(p).allStarNote, /has not published the 2030 All-Star break/);
  assert.equal(seasonFrame(2027).published, true);
});

test("applySeasonPlan: the plan's dates replace the calendar's four; a league with no plan is left alone", () => {
  assert.equal(applySeasonPlan({ calendar: { tradeDeadline: "2027-07-31" } }, 2027), null);
  const out = applySeasonPlan({ schedule: { plan: DEFAULT_SEASON_PLAN }, scoring: { format: "h2h_categories" }, playoffs: { teams: 6, weeksPerRound: 1 }, calendar: { tradeDeadline: "2027-07-31", keeperDeadline: "2027-03-01" } }, 2027);
  assert.ok(out && !("problem" in out));
  assert.deepEqual(out.sections.calendar, { tradeDeadline: "2027-08-15", keeperDeadline: "2027-03-01", openingDay: "2027-03-24", playoffsStart: "2027-09-06", seasonEnd: "2027-09-26" });
  assert.equal(out.plan.windows.length, 22);
  const roto = applySeasonPlan({ schedule: { plan: DEFAULT_SEASON_PLAN }, scoring: { format: "roto_5x5" }, playoffs: { teams: 6 } }, 2027);
  assert.ok(roto && !("problem" in roto));
  assert.equal(roto.plan.playoffs.length, 0);
  const bad = applySeasonPlan({ schedule: { plan: { ...DEFAULT_SEASON_PLAN, start: "custom", startDate: "2027-02-01" } } }, 2027);
  assert.ok(bad && "problem" in bad);
});

test("the Rules tab's Season line and the Season step's helpers", async () => {
  const { seasonPlanSentences, planOpenOn, planDateDefaults } = await import("./seasonPlan");
  const { rulesSummary } = await import("./rulesSummary");
  assert.deepEqual(seasonPlanSentences(DEFAULT_SEASON_PLAN), ["The opening days join the first full week", "The All-Star break joins the week after", "The season plays through the last game", "The trade deadline is 3 weeks before the playoffs"]);
  assert.deepEqual(seasonPlanSentences({ ...DEFAULT_SEASON_PLAN, start: "skip", end: "custom", endDate: "2027-09-15", deadlineWeeks: 1 }, { h2h: false, playoffs: false }), ["The season starts the first Monday; the opening days are not scored", "The season ends Sep 12", "The trade deadline is 1 week before the season ends"]);
  const out = applySeasonPlan({ schedule: { plan: DEFAULT_SEASON_PLAN }, scoring: { format: "h2h_categories" }, playoffs: { teams: 6, weeksPerRound: 1 } }, 2027);
  assert.ok(out && !("problem" in out));
  const line = rulesSummary(out.sections).find((l) => l.label === "Season Calendar")!;
  assert.equal(line.value, "Wed, Mar 24 to Sun, Sep 26");
  assert.match(line.detail, /^The opening days join the first full week\. The All-Star break joins the week after/);
  // A league without a plan has no Season line.
  assert.equal(rulesSummary({ scoring: { format: "h2h_categories" } }).some((l) => l.label === "Season Calendar"), false);
  assert.equal(planOpenOn({ openingDay: "2027-03-25" }, "2027-03-24"), true);
  assert.equal(planOpenOn({ openingDay: "2027-03-25" }, "2027-03-25"), false);
  assert.deepEqual(planDateDefaults(seasonFrame(2027)), { startDate: "2027-04-05", endDate: "2027-09-12" });
  assert.equal(seasonPlanLine(plan({}, 0), { matchups: false }), "Mar 24 to Sep 26, trade deadline Sep 5");
});

test("deadlineFor: the end of the regular week that many weeks before the playoffs, the first week at most", () => {
  const plan = buildSeasonPlan(DEFAULT_SEASON_PLAN, { teams: 6, weeksPerRound: 1 }, 2027);
  assert.equal(deadlineFor(plan.regular, 3), plan.tradeDeadline);
  assert.equal(deadlineFor(plan.regular, 1), plan.regular[plan.regular.length - 2].to);
  assert.equal(deadlineFor(plan.regular, 99), plan.regular[0].to);
});

test("resizePlayoffs: the final keeps its length and the other rounds run the weeks per round", () => {
  const six = { teams: 6, weeksPerRound: 1, roundWeeks: [1, 1, 2] };
  assert.deepEqual(resizePlayoffs(six, 2), { teams: 2, weeksPerRound: 1, roundWeeks: [2] });
  const none = resizePlayoffs(six, 0);
  assert.deepEqual(none, { teams: 0, weeksPerRound: 1, roundWeeks: [1, 1, 2] });
  assert.deepEqual(resizePlayoffs(none, 6), { teams: 6, weeksPerRound: 1, roundWeeks: [1, 1, 2] });
  assert.deepEqual(resizePlayoffs({ teams: 8, weeksPerRound: 2, roundWeeks: [1, 3, 2] }, 4), { teams: 4, weeksPerRound: 2 });
  assert.deepEqual(resizePlayoffs({ teams: 4, weeksPerRound: 1 }, 8), { teams: 8, weeksPerRound: 1 });
});

test("perRoundLengths and withRoundWeeks: rounds before the final set one by one", () => {
  assert.equal(perRoundLengths({ teams: 8, weeksPerRound: 1, roundWeeks: [1, 1, 2] }), false);
  assert.equal(perRoundLengths({ teams: 8, weeksPerRound: 1, roundWeeks: [1, 2, 2] }), true);
  assert.equal(perRoundLengths({ teams: 8, weeksPerRound: 2 }), false);
  assert.equal(perRoundLengths({ teams: 0, weeksPerRound: 1, roundWeeks: [3, 1] }), false);
  assert.deepEqual(withRoundWeeks({ teams: 8, weeksPerRound: 1 }, 2, 2), { teams: 8, weeksPerRound: 1, roundWeeks: [1, 2, 1] });
  assert.deepEqual(withRoundWeeks({ teams: 8, weeksPerRound: 1, roundWeeks: [1, 2, 1] }, 2, 1), { teams: 8, weeksPerRound: 1 });
  assert.deepEqual(withRoundWeeks({ teams: 6, weeksPerRound: 1, roundWeeks: [1, 1, 2] }, 3, 4), { teams: 6, weeksPerRound: 1, roundWeeks: [1, 1, 4] });
});

test("Trade Deadline choices name what they count back from and the date (W072)", () => {
  const p = plan({}, 6);
  const withBracket = deadlineChoices(p, { playoffs: true });
  assert.deepEqual(withBracket.map((c) => c.weeks), [1, 2, 3, 4]);
  assert.equal(withBracket[2].label, `3 weeks before the playoffs (Aug 15)`);
  assert.equal(withBracket[0].label, "1 week before the playoffs (Aug 29)");
  // The standard deadline's date is the date the plan stores.
  assert.equal(withBracket[2].label, `3 weeks before the playoffs (${seasonPlanText(p).summary.deadline})`);
  const roto = deadlineChoices(buildSeasonPlan(DEFAULT_SEASON_PLAN, null, 2027, { h2h: false }), { playoffs: false });
  assert.match(roto[2].label, /^3 weeks before the season ends \(\w{3} \d{1,2}\)$/);
});

test("calendarLegend: a key for each thing the calendar paints, in one order (W110)", () => {
  const keys = (p: ReturnType<typeof plan>) => calendarLegend(seasonMonths(p)).map((k) => k.key);
  const roto = buildSeasonPlan(DEFAULT_SEASON_PLAN, null, 2027, { h2h: false });
  assert.ok(!keys(roto).includes("playoffs"), "no bracket, no Playoffs key");
  const h2h = keys(plan({}, 6));
  assert.ok(h2h.includes("playoffs"));
  assert.ok(h2h.includes("allStar"), "the 2027 plan has an All-Star break");
  // March 1 to Opening Day are days with no MLB games: plain, keyed No MLB Games.
  assert.ok(h2h.includes("noGames"));
  assert.ok(!h2h.includes("notScored"), "the standard plan scores every MLB day");
  assert.ok(keys(plan({ end: "skip" }, 6)).includes("notScored"));
  assert.deepEqual(h2h, ["regular", "playoffs", "allStar", "noGames", "deadline", "open", "asg", "last"]);
  const legend = calendarLegend(seasonMonths(plan({}, 6)));
  assert.equal(legend[0].label, "Regular-Season Weeks (Shades Alternate)");
  assert.equal(legend.find((k) => k.key === "allStar")!.label, "All-Star Break");
  assert.equal(legend.find((k) => k.key === "noGames")!.label, "No MLB Games");
  // An unpublished year has no All-Star break, so no key for it.
  assert.ok(!keys(plan({}, 6, 2030)).includes("allStar"));
});

test("a guillotine calendar (W021): rows P1 to Pn, a cut on each period's last day, and the cut keys in the legend", async () => {
  const { guillotinePeriods } = await import("./guillotine");
  const roto = buildSeasonPlan(DEFAULT_SEASON_PLAN, null, 2027, { h2h: false });
  const periods = guillotinePeriods(roto.calendar, 12, roto.frame.allStarGame);
  assert.equal(periods.length, 11);
  const months = seasonMonths(roto, { periods });
  const labels = [...new Set(months.flatMap((m) => m.rows.map((r) => r.label)).filter((l) => l && l !== "Off"))];
  assert.deepEqual(labels, Array.from({ length: 11 }, (_, i) => `P${i + 1}`));
  const cuts = months.flatMap((m) => m.rows.flatMap((r) => r.days)).filter((d) => d?.cut).map((d) => d!.date);
  assert.deepEqual(cuts, periods.map((p) => p.endsOn));
  const first = months.flatMap((m) => m.rows.flatMap((r) => r.days)).find((d) => d?.date === periods[0].endsOn)!;
  assert.match(first.title, /^Period 1, .*, cut day/);
  assert.ok(months.every((m) => m.rows.every((r) => !r.playoff)), "no playoff rows");
  const t = seasonPlanText(roto, { periods });
  assert.equal(t.summary.periods, 11);
  assert.equal(t.summary.lastCut, "Sep 26");
  const legend = calendarLegend(months);
  assert.ok(legend.some((k) => k.key === "cut" && k.label === "Cut Day"));
  assert.equal(legend.find((k) => k.key === "regular")?.label, "Cut Periods");
  assert.ok(!legend.some((k) => k.key === "playoffs"));
  // Without periods nothing changes: weeks, no cuts, no period summary.
  assert.ok(seasonMonths(roto).every((m) => m.rows.every((r) => r.days.every((d) => !d?.cut))));
  assert.equal(seasonPlanText(roto).summary.periods, undefined);
  assert.equal(calendarLegend(seasonMonths(roto)).find((k) => k.key === "regular")?.label, "Regular-Season Weeks (Shades Alternate)");
});

test("the Season End skip choice names resting contenders only where a bracket follows (W070)", () => {
  assert.equal(seasonPlanText(plan({}, 6)).skipEndLabel, "Skip the final week (contenders rest players)");
  assert.equal(seasonPlanText(plan({}, 0)).skipEndLabel, "Skip the final week");
});

test("a league that makes no trades has no trade deadline in the words, the grids, the line or the rules (W018)", async () => {
  const { seasonPlanSentences } = await import("./seasonPlan");
  const p = plan({}, 6);
  assert.equal(seasonPlanText(p, { trades: false }).summary.deadline, null);
  assert.equal(seasonPlanText(p).summary.deadline, "Aug 15", "other leagues keep it");
  const days = seasonMonths(p, { trades: false }).flatMap((m) => m.rows.flatMap((r) => r.days)).filter((d) => d != null);
  assert.ok(days.length > 0);
  assert.ok(days.every((d) => !d!.deadline && !/trade deadline/.test(d!.title)));
  assert.ok(!calendarLegend(seasonMonths(p, { trades: false })).some((k) => k.key === "deadline"));
  assert.ok(seasonMonths(p).flatMap((m) => m.rows.flatMap((r) => r.days)).some((d) => d?.deadline), "other leagues keep the ring");
  assert.equal(seasonPlanLine(p, { trades: false }), "22 weeks, Mar 24 to Sep 5, playoffs Sep 6 to 26");
  assert.equal(seasonPlanLine(plan({}, 0), { matchups: false, trades: false }), "Mar 24 to Sep 26");
  assert.ok(!seasonPlanSentences(DEFAULT_SEASON_PLAN, { trades: false }).some((x) => /trade deadline/i.test(x)));
});

test("SP11: a league set up on its week's first day starts the next week, never one already under way", () => {
  // Monday May 24 2027: week 1 is May 31 to Jun 6, not the week already under way.
  assert.equal(buildSeasonPlan(DEFAULT_SEASON_PLAN, { teams: 6 }, 2027, { from: "2027-05-24" }).regular[0].from, "2027-05-31");
  // The day before Opening Day still starts on Opening Day.
  assert.equal(buildSeasonPlan(DEFAULT_SEASON_PLAN, { teams: 6 }, 2027, { from: "2027-03-23" }).regular[0].from, "2027-03-24");
  assert.equal(buildSeasonPlan(DEFAULT_SEASON_PLAN, { teams: 6 }, 2027, { from: "2027-05-24", period: { kind: "monthly" } }).start, "2027-05-25");
});

test("SP5: a toilet bowl that needs one more round than the bracket gets a week after the Championship", () => {
  // 10 teams, 4 in: 6 teams in the toilet bowl play 3 rounds to the bracket's 2.
  const p = buildSeasonPlan(DEFAULT_SEASON_PLAN, { teams: 4, toiletBowl: true }, 2027, { teamCount: 10 });
  assert.deepEqual(p.playoffs.map((r) => r.name), ["Semifinals", "Championship", "Toilet Bowl"]);
  assert.equal(p.playoffs[2].to, "2027-09-26", "the toilet bowl's last round ends on the season's last day");
  assert.equal(p.playoffs[1].to, "2027-09-19");
  assert.equal(p.calendar.seasonEnd, "2027-09-26");
  // Without the team count, or with a bowl no longer than the bracket, nothing changes.
  assert.deepEqual(buildSeasonPlan(DEFAULT_SEASON_PLAN, { teams: 4, toiletBowl: true }, 2027).playoffs.map((r) => r.name), ["Semifinals", "Championship"]);
  assert.deepEqual(buildSeasonPlan(DEFAULT_SEASON_PLAN, { teams: 6, toiletBowl: true }, 2027, { teamCount: 12 }).playoffs.length, 3);
  assert.match(seasonMonths(p).flatMap((m) => m.rows.map((r) => r.label)).join(","), /Toilet/);
});

test("planForSeason moves a chosen Start On and End On to the new year and holds them inside its MLB season (KE10)", () => {
  const f = seasonFrame(2028);
  assert.deepEqual(planForSeason({ ...DEFAULT_SEASON_PLAN, end: "custom", endDate: "2027-09-12" }, 2028), { ...DEFAULT_SEASON_PLAN, end: "custom", endDate: "2028-09-12" });
  // Last year's dates past the new frame are pulled in, so the plan still saves.
  const moved = planForSeason({ ...DEFAULT_SEASON_PLAN, start: "custom", startDate: "2027-03-25", end: "custom", endDate: "2027-09-30" }, 2028);
  assert.deepEqual([moved.startDate, moved.endDate], [f.openingDay, f.lastGame]);
  assert.equal(seasonPlanProblem(moved, { teams: 4 }, 2028, { h2h: true }), null);
  assert.equal(planForSeason({ ...DEFAULT_SEASON_PLAN, start: "custom", startDate: "2027-04-12" }, 2028).startDate, "2028-04-12");
  assert.deepEqual(planForSeason(DEFAULT_SEASON_PLAN, 2028), DEFAULT_SEASON_PLAN, "no chosen dates, nothing moves");
  assert.equal(planForSeason(null, 2028), null);
});
