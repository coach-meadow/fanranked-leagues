/**
 * Five rule and wording changes in the setup wizard, each pinned here:
 *
 *   1. anything under a week is short   custom periods whose typical range is under 7 days count as short, beside
 *                                       Daily and Semi-Weekly (setup.ts shortMatchupPeriod), and what reads it follows;
 *   2. starts and games minimums        the same rule as innings: none by standard on a short head-to-head categories
 *                                       period (it was already none on every period), and a typed one is kept and
 *                                       warned about on Lineups, Review and in League Settings;
 *   3. Adds per Week follows the period "Adds per Day" in a daily league (scoringPeriods.ts periodLimitLabel), the setting key
 *                                       and the request unchanged;
 *   4. Keepers is Contracts             in a Contract league, wherever the step's name shows; the step key stays;
 *   5. "A weekly matchup"               on the head-to-head scoring cards follows the period.
 *
 * Rules 3 to 5 are words only: payloadFixture.test.ts holds every pinned create request to what it was.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalJson } from "@shared/hosted/canonicalJson";
import { resolveRules, moveAllowance, addKindLimitProblem, moveBudgetLine, addsThisPeriodLabel } from "@shared/hosted/rules";
import { matchupDays, shortMatchupPeriod, standardIpMinimum } from "@shared/hosted/setup";
import { periodUnit, periodUnitLabel, periodLimitLabel, matchupPhrase, withMatchupPhrase, thisPeriodPhrase, periodLimitReached, periodResetNote } from "@shared/hosted/scoringPeriods";
import { shortPeriodInningsNote, shortPeriodMinimumNote, shortPeriodMinimumNotes, SHORT_PERIOD_NO_MINIMUM, addsPerPeriodHint } from "@shared/hosted/rulesHints";
import { periodInForce, planPeriod } from "@shared/hosted/seasonPlan";
import { settingLabelFor } from "@shared/hosted/settingsHelp";
import { setupStepLabel, SETUP_STEP_LABEL } from "@shared/hosted/setupIndex";
import { initialState, settle, createBody, rulesOf, scoringStepCards, wizardWarnings, wizardProblems, stepsFor, stepLabel, problemStepsLine, resumeLine, scoringForFormat, type WizardState } from "./wizardState";
import { setupRows, findRow, sheetSections, reviewLines, backwardChanges, type RowContext, type RowStep } from "./setupRows";

const TODAY = "2026-11-18";
const ctx: RowContext = { today: TODAY, copiesReady: true };
const set = (s: WizardState, patch: Partial<WizardState>) => settle(s, { ...s, ...patch }, TODAY);
const fresh = (): WizardState => ({ ...initialState(2027, TODAY), name: "Test League" });
const row = (s: WizardState, step: RowStep, key: string) => findRow(setupRows(s, ctx), step, key);
const value = (s: WizardState, step: RowStep, key: string) => row(s, step, key)?.value;
const pick = (s: WizardState, step: RowStep, key: string, v: unknown): WizardState => {
  const r = row(s, step, key);
  assert.ok(r?.set, `${step}.${key} is a row that can be set`);
  return set(s, r.set(v));
};
const sentRules = (s: WizardState) => createBody(s, TODAY).setup.rules as Record<string, unknown>;
/** The Lineup Rules editor saves the rules whole, so a minimum is typed by writing it into the Advanced rules. */
const typed = (s: WizardState, patch: Record<string, number>) => set(s, { adv: { ...s.adv, rules: { ...resolveRules(rulesOf(s)), ...patch } } });
/** Custom periods: `lengths` ranges back to back from April 1, each that many days long. */
const custom = (...lengths: number[]) => {
  let day = Date.parse("2027-04-01T12:00:00Z");
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { kind: "custom", ranges: lengths.map((n) => { const r = { startsOn: iso(day), endsOn: iso(day + (n - 1) * 86_400_000) }; day += n * 86_400_000; return r; }) };
};
const PERIODS: Record<string, unknown> = {
  weekly: { kind: "weekly", startDay: 1, splitDay: 5, ranges: [] }, daily: { kind: "daily" }, semiweekly: { kind: "semiweekly", startDay: 1, splitDay: 5 },
  biweekly: { kind: "biweekly" }, monthly: { kind: "monthly" }, custom3: custom(3, 3, 3, 10), custom7: custom(4, 7, 7, 7, 11),
};

// ── 1. Anything under a week counts as short ────────────────────────────────

test("1: a matchup's length by period, custom periods by their typical range, and under 7 days is short", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(PERIODS).map(([k, p]) => [k, matchupDays(p)])), { weekly: 7, daily: 1, semiweekly: 3.5, biweekly: 14, monthly: 30, custom3: 3, custom7: 7 });
  assert.deepEqual(Object.fromEntries(Object.entries(PERIODS).map(([k, p]) => [k, shortMatchupPeriod(p)])), { weekly: false, daily: true, semiweekly: true, biweekly: false, monthly: false, custom3: true, custom7: false });
  // One long All-Star Break range among short ones, or one short opener among weeks, does not decide it.
  assert.equal(shortMatchupPeriod(custom(3, 3, 3, 3, 14)), true);
  assert.equal(shortMatchupPeriod(custom(4, 7, 7, 7)), false);
  assert.equal(shortMatchupPeriod(custom(6)), true, "6 days is under a week");
  assert.equal(shortMatchupPeriod(custom(7)), false, "7 days is a week");
  // Custom periods with no ranges saved say nothing about their length, and no period stored is the Monday week.
  assert.equal(matchupDays({ kind: "custom", ranges: [] }), null);
  assert.equal(shortMatchupPeriod({ kind: "custom", ranges: [] }), false);
  assert.equal(shortMatchupPeriod(undefined), false);
  // What already read the rule follows: the standard innings minimum and the notes.
  assert.equal(standardIpMinimum("dynasty", "h2h_categories", PERIODS.custom3), 0);
  assert.equal(standardIpMinimum("dynasty", "h2h_categories", PERIODS.custom7), 20);
  assert.equal(shortPeriodInningsNote({ ipMinimum: 12, format: "h2h_categories", period: PERIODS.custom3 }), "The innings minimum is 12 per matchup, and a matchup in this league lasts about 3 days. A team that misses it loses its pitching rate categories for that scoring period.");
  assert.equal(shortPeriodInningsNote({ ipMinimum: 12, format: "h2h_categories", period: PERIODS.custom7 }), null);
  assert.equal(SHORT_PERIOD_NO_MINIMUM, "A scoring period shorter than a week starts with no innings minimum: the standard 20 is sized for a matchup of a week.");
});

test("1: League Settings reads the league's own period, custom ones included, until another is picked", () => {
  const stored = PERIODS.custom3;
  // The plan's picker cannot show custom periods (planPeriod gives the Monday week), so the stored ones stand.
  assert.deepEqual(periodInForce(planPeriod(stored), stored), { kind: "custom", startDay: 1, splitDay: 5, ranges: (stored as { ranges: unknown[] }).ranges });
  assert.equal(shortMatchupPeriod(periodInForce(planPeriod(stored), stored)), true);
  assert.equal(periodInForce({ kind: "daily", startDay: 1, splitDay: 5, ranges: [] }, stored).kind, "daily");
  assert.equal(periodInForce(planPeriod(undefined), undefined).kind, "weekly");
  assert.equal(periodInForce({ kind: "weekly", startDay: 1, splitDay: 5, ranges: [] }, { kind: "daily" }).kind, "weekly", "a new pick wins over what is stored");
});

// ── 2. Starts and games minimums: the same rule as innings ───────────────────

test("2: the standard starts and games minimums are none on every period, so a period change moves nothing and sends nothing", () => {
  for (const kind of ["weekly", "daily", "semiweekly", "biweekly", "monthly"]) {
    const s = kind === "weekly" ? fresh() : pick(fresh(), "season", "period", kind);
    const rules = resolveRules(sentRules(s));
    assert.deepEqual([rules.gsMinimum, rules.gamesMinimum], [0, 0], kind);
    assert.deepEqual(wizardWarnings(s).filter((w) => w.field === "gsMinimum" || w.field === "gamesMinimum"), [], kind);
  }
  // Only the Innings row reaches back from Season, as before; no starts or games answer moves with the period.
  const s = fresh();
  assert.deepEqual(backwardChanges(s, pick(s, "season", "period", "daily"), "season", ctx).map((c) => c.key), ["innings"]);
});

test("2: a starts or games minimum the commissioner typed is kept through a period change, with a warning beside a short period", () => {
  const s = typed(fresh(), { gsMinimum: 2, gamesMinimum: 40 });
  assert.deepEqual(wizardWarnings(s), []);
  const daily = pick(s, "season", "period", "daily");
  assert.deepEqual([sentRules(daily).gsMinimum, sentRules(daily).gamesMinimum], [2, 40], "kept and sent");
  assert.deepEqual(backwardChanges(s, daily, "season", ctx).map((c) => c.key), ["innings"], "a typed minimum does not move with the period");
  assert.deepEqual(wizardWarnings(daily), [
    { step: "lineups", field: "gsMinimum", message: "The starts minimum is 2 per matchup, and a matchup in this league lasts one day. A team that misses it loses its pitching rate categories for that scoring period. Change it under Lineup Rules on Lineups." },
    { step: "lineups", field: "gamesMinimum", message: "The games minimum is 40 per matchup, and a matchup in this league lasts one day. A team that misses it loses its hitting rate categories for that scoring period. Change it under Lineup Rules on Lineups." },
  ]);
  assert.deepEqual(wizardProblems(daily, { today: TODAY }), [], "a warning never blocks");
  // Innings, starts and games together: one warning each, in that order.
  assert.deepEqual(wizardWarnings(typed(daily, { ipMinimum: 12 })).map((w) => w.field), ["ipMinimum", "gsMinimum", "gamesMinimum"]);
  assert.match(wizardWarnings(pick(s, "season", "period", "semiweekly"))[0].message, /lasts half a week\./);
  for (const kind of ["weekly", "biweekly", "monthly"]) assert.deepEqual(wizardWarnings(pick(daily, "season", "period", kind)), [], kind);
  // A league without matchups, or a points league, has nothing to warn about.
  assert.deepEqual(wizardWarnings(pick(daily, "scoring", "format", "roto_5x5")).filter((w) => w.field === "gsMinimum" || w.field === "gamesMinimum"), []);
  assert.deepEqual(shortPeriodMinimumNotes({ ipMinimum: 0, gsMinimum: 2, gamesMinimum: 40 }, { format: "h2h_points", period: PERIODS.daily }), []);
  assert.deepEqual(shortPeriodMinimumNotes({ ipMinimum: 0, gsMinimum: 2, gamesMinimum: 40 }, { format: "h2h_categories", guillotine: true, period: PERIODS.daily }), []);
  // The innings note is the same function's, word for word as before.
  assert.equal(shortPeriodMinimumNote("ipMinimum", { value: 12, format: "h2h_categories", period: PERIODS.daily }), shortPeriodInningsNote({ ipMinimum: 12, format: "h2h_categories", period: PERIODS.daily }));
});

// ── 3. The add limits' names follow the period ───────────────────────────────

test("3: each period's word, and the add limits named by it", () => {
  const word = (k: string) => [periodUnit(PERIODS[k]), periodUnitLabel(PERIODS[k]), periodLimitLabel("addsPerWeek", PERIODS[k]), periodLimitLabel("faAddsPerWeek", PERIODS[k]), periodLimitLabel("claimsPerWeek", PERIODS[k])];
  assert.deepEqual(word("weekly"), ["week", "Week", "Adds per Week", "Free Agent Adds per Week", "Waiver Claims per Week"]);
  assert.deepEqual(word("daily"), ["day", "Day", "Adds per Day", "Free Agent Adds per Day", "Waiver Claims per Day"]);
  assert.deepEqual(word("semiweekly"), ["period", "Scoring Period", "Adds per Scoring Period", "Free Agent Adds per Scoring Period", "Waiver Claims per Scoring Period"]);
  assert.deepEqual(word("biweekly"), ["period", "Scoring Period", "Adds per Scoring Period", "Free Agent Adds per Scoring Period", "Waiver Claims per Scoring Period"]);
  assert.deepEqual(word("monthly"), ["month", "Month", "Adds per Month", "Free Agent Adds per Month", "Waiver Claims per Month"]);
  assert.deepEqual(word("custom3"), ["period", "Scoring Period", "Adds per Scoring Period", "Free Agent Adds per Scoring Period", "Waiver Claims per Scoring Period"]);
  assert.equal(periodLimitLabel("addsPerWeek"), "Adds per Week", "no period stored is the Monday week");
  // The help catalog's label for the same settings follows; every other setting keeps its own.
  assert.equal(settingLabelFor("addsPerWeek", PERIODS.daily), "Adds per Day");
  assert.equal(settingLabelFor("addsPerWeek"), "Adds per Week");
  assert.equal(settingLabelFor("addsPerSeason", PERIODS.daily), "Adds per Season");
  assert.equal(addsPerPeriodHint(), "Free-agent adds and waiver awards, Monday to Sunday. 0 = no limit.");
  assert.equal(addsPerPeriodHint(PERIODS.semiweekly), "Free-agent adds and waiver awards in each scoring period. 0 = no limit.");
});

test("3: the Free Agents step's Add Limits row names the period the league is sent, and the request is the same", () => {
  const s = set(fresh(), { adv: { rules: { ...resolveRules(rulesOf(fresh())), transactions: { ...resolveRules(rulesOf(fresh())).transactions, weeklyLimit: 7, faWeeklyLimit: 3, claimWeeklyLimit: 2, seasonLimit: 60 } } } });
  assert.equal(value(s, "freeagents", "addLimits"), "7 adds per week, 60 adds per season, 3 free agent adds per week, 2 waiver claims per week");
  const daily = pick(s, "season", "period", "daily");
  assert.equal(value(daily, "freeagents", "addLimits"), "7 adds per day, 60 adds per season, 3 free agent adds per day, 2 waiver claims per day");
  assert.equal(value(pick(s, "season", "period", "semiweekly"), "freeagents", "addLimits"), "7 adds per scoring period, 60 adds per season, 3 free agent adds per scoring period, 2 waiver claims per scoring period");
  // The setting keys and their numbers go out as before.
  assert.deepEqual(sentRules(daily).transactions, sentRules(s).transactions);
  // A league without matchups is sent no period, so a period left from before the format change words nothing.
  const roto = pick(daily, "scoring", "format", "roto_5x5");
  assert.match(value(roto, "freeagents", "addLimits")!, /^7 adds per week/);
});

// ── 4. The Keepers step is Contracts in a Contract league ────────────────────

test("4: the Keepers step reads Contracts in a Contract league, everywhere its name shows, and its key stays", () => {
  const contract = pick(fresh(), "basics", "type", "contract");
  assert.ok(stepsFor(contract).includes("keepers"), "the step's key is unchanged");
  assert.equal(stepLabel(contract, "keepers"), "Contracts");
  assert.equal(setupStepLabel("keepers", "contract"), "Contracts");
  for (const t of ["dynasty", "keeper", "redraft", "guillotine", "best_ball"] as const) assert.equal(setupStepLabel("keepers", t), "Keepers", t);
  assert.equal(setupStepLabel("keepers"), SETUP_STEP_LABEL.keepers);
  // Every other step keeps its name in a Contract league.
  for (const k of stepsFor(contract).filter((k) => k !== "keepers")) assert.equal(stepLabel(contract, k), SETUP_STEP_LABEL[k], k);
  // The League Sheet's section, Review's line, the phone head's problem line and the resume line.
  assert.equal(sheetSections(contract, ctx).find((g) => g.step === "keepers")!.label, "Contracts");
  assert.equal(reviewLines(contract, ctx).find((l) => l.step === "keepers")!.label, "Contracts");
  assert.equal(problemStepsLine(["keepers"], contract).map((p) => p.text).join(""), "Contracts has a problem to fix.");
  assert.equal(problemStepsLine(["keepers"]).map((p) => p.text).join(""), "Keepers has a problem to fix.");
  const at = stepsFor(contract).indexOf("keepers");
  assert.equal(resumeLine({ ...contract, step: at }), "Contract, 12 teams. You were on Contracts.");
  const dynasty = fresh();
  assert.equal(sheetSections(dynasty, ctx).find((g) => g.step === "keepers")!.label, "Keepers");
  assert.equal(resumeLine({ ...dynasty, step: stepsFor(dynasty).indexOf("keepers") }), "Dynasty, 12 teams. You were on Keepers.");
});

// ── 5. "A weekly matchup" follows the period ─────────────────────────────────

test("5: the head-to-head scoring cards say the league's own matchup", () => {
  const desc = (s: WizardState, key: string) => scoringStepCards(s).find((c) => c.key === key)!.desc;
  const s = fresh();
  assert.equal(desc(s, "h2h_categories"), "A weekly matchup. Each category is a win, a loss or a tie.");
  assert.equal(desc(s, "h2h_points"), "A weekly matchup on total points. Every stat has a point value.");
  const daily = pick(s, "season", "period", "daily");
  assert.equal(desc(daily, "h2h_categories"), "A daily matchup. Each category is a win, a loss or a tie.");
  assert.equal(desc(daily, "h2h_points"), "A daily matchup on total points. Every stat has a point value.");
  assert.equal(desc(pick(s, "season", "period", "monthly"), "h2h_categories"), "A monthly matchup. Each category is a win, a loss or a tie.");
  assert.equal(desc(pick(s, "season", "period", "semiweekly"), "h2h_categories"), "A matchup each scoring period. Each category is a win, a loss or a tie.");
  assert.equal(desc(pick(s, "season", "period", "biweekly"), "h2h_points"), "A matchup each scoring period on total points. Every stat has a point value.");
  // The picked one-win card follows too, and the season-long cards keep their lines.
  const most = set(daily, { scoring: { ...daily.scoring, h2hMode: "most_categories" } });
  assert.match(desc(most, "h2h_categories"), /^A daily matchup\. /);
  assert.equal(desc(daily, "roto_5x5"), desc(s, "roto_5x5"));
  assert.equal(desc(daily, "points"), desc(s, "points"));
  // The words, from their one home.
  assert.deepEqual(Object.keys(PERIODS).map((k) => matchupPhrase(PERIODS[k])), ["A weekly matchup", "A daily matchup", "A matchup each scoring period", "A matchup each scoring period", "A monthly matchup", "A matchup each scoring period", "A matchup each scoring period"]);
  assert.equal(withMatchupPhrase("Season-long standings.", PERIODS.daily), "Season-long standings.");
  // Words only: the scoring the card picks is the same.
  assert.equal(canonicalJson(scoringForFormat(daily, "h2h_points")), canonicalJson(scoringForFormat(s, "h2h_points")));
});

test("3: what a manager reads while using the limit follows the period too, and a weekly league reads exactly as before", () => {
  const rules = resolveRules({ transactions: { weeklyLimit: 7, seasonLimit: 60, faWeeklyLimit: 2, claimWeeklyLimit: 1 } });
  const said = (k: string) => ({
    phrase: thisPeriodPhrase(PERIODS[k]),
    move: moveAllowance(rules, 7, 0, periodResetNote(PERIODS[k] as any), PERIODS[k]).reason,
    fa: addKindLimitProblem(rules, "free_agent", 2, 0, periodResetNote(PERIODS[k] as any), PERIODS[k]),
    claim: addKindLimitProblem(rules, "claim", 1, 0, periodResetNote(PERIODS[k] as any), PERIODS[k]),
  });
  assert.deepEqual(said("weekly"), { phrase: "this week", move: "Weekly move limit reached (7). Moves reset Monday.", fa: "Weekly free agent add limit reached (2). Moves reset Monday.", claim: "Weekly waiver claim limit reached (1). Moves reset Monday." });
  assert.deepEqual(said("daily"), { phrase: "today", move: "Daily move limit reached (7). Moves reset tomorrow.", fa: "Daily free agent add limit reached (2). Moves reset tomorrow.", claim: "Daily waiver claim limit reached (1). Moves reset tomorrow." });
  assert.deepEqual(said("monthly"), { phrase: "this month", move: "Monthly move limit reached (7). Moves reset when the next scoring period starts.", fa: "Monthly free agent add limit reached (2). Moves reset when the next scoring period starts.", claim: "Monthly waiver claim limit reached (1). Moves reset when the next scoring period starts." });
  for (const k of ["semiweekly", "biweekly", "custom3"]) assert.deepEqual(said(k), { phrase: "this scoring period", move: "Move limit for this scoring period reached (7). Moves reset when the next scoring period starts.", fa: "Free agent add limit for this scoring period reached (2). Moves reset when the next scoring period starts.", claim: "Waiver claim limit for this scoring period reached (1). Moves reset when the next scoring period starts." }, k);
  // No period passed is the Monday week, as every caller before this read.
  assert.equal(moveAllowance(rules, 7, 0).reason, "Weekly move limit reached (7). Moves reset Monday.");
  // The budget lines the website prints, from the server's phrase.
  const budget = (thisPeriod?: string) => ({ weekUsed: 2, weeklyLimit: 7, seasonUsed: 10, seasonLimit: 60, ...(thisPeriod ? { thisPeriod } : {}) });
  assert.equal(moveBudgetLine(budget("this week"), "moves"), "2 of 7 moves used this week, 10 of 60 this season");
  assert.equal(moveBudgetLine(budget("this week"), "adds"), "2 of 7 adds used this week, 10 of 60 this season");
  assert.equal(moveBudgetLine(budget("this week")), "2 of 7 this week, 10 of 60 this season");
  assert.equal(moveBudgetLine(budget()), "2 of 7 this week, 10 of 60 this season", "a budget without the phrase reads as the week");
  assert.equal(moveBudgetLine(budget("today"), "moves"), "2 of 7 moves used today, 10 of 60 this season");
  assert.equal(moveBudgetLine(budget("this scoring period"), "adds"), "2 of 7 adds used this scoring period, 10 of 60 this season");
  assert.equal(moveBudgetLine({ weekUsed: 0, weeklyLimit: 0, seasonUsed: 3, seasonLimit: 60, thisPeriod: "today" }), "3 of 60 this season");
  assert.equal(moveBudgetLine({ weekUsed: 0, weeklyLimit: 0, seasonUsed: 0, seasonLimit: 0, thisPeriod: "today" }), null);
  assert.equal(moveBudgetLine(null), null);
  assert.deepEqual([addsThisPeriodLabel({ thisPeriod: "this week" }), addsThisPeriodLabel({ thisPeriod: "today" }), addsThisPeriodLabel({ thisPeriod: "this scoring period" }), addsThisPeriodLabel(null)], ["Adds this week", "Adds today", "Adds this scoring period", "Adds this week"]);
  assert.deepEqual(Object.keys(PERIODS).map((k) => periodLimitReached("move", 3, PERIODS[k])), ["Weekly move limit reached (3).", "Daily move limit reached (3).", "Move limit for this scoring period reached (3).", "Move limit for this scoring period reached (3).", "Monthly move limit reached (3).", "Move limit for this scoring period reached (3).", "Move limit for this scoring period reached (3)."]);
});
