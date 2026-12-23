/**
 * The innings minimum by scoring period. The standard minimum, 20 innings a matchup, is sized for a week. One rule
 * states it (shared/hosted/setup.ts standardIpMinimum): none on a Daily or Semi-Weekly period, 20 on Weekly, Bi-Weekly
 * and Monthly. These tests cover the wizard's side: the Season step's pick moves the Scoring step's Innings row (the
 * one knock-on that reaches back), a minimum the commissioner typed is kept and warned about, the request sends no
 * minimum, and the create route's own check stores a league that resolves to none.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { settingsFromSetup } from "../../../../../../server/hosted/leagueSetup";
import { resolveRules } from "@shared/hosted/rules";
import { STANDARD_H2H_IP_MINIMUM, standardIpMinimum, shortMatchupPeriod } from "@shared/hosted/setup";
import { shortPeriodInningsNote, SHORT_PERIOD_NO_MINIMUM } from "@shared/hosted/rulesHints";
import { canonicalJson } from "@shared/hosted/canonicalJson";
import { initialState, restoreState, settle, createBody, rulesOf, scoringStepCards, wizardWarnings, wizardProblems, withFanRankedStandard, type WizardState } from "./wizardState";
import { setupRows, findRow, sheetSections, lastChange, backwardChanges, resetStep, type RowContext, type RowStep } from "./setupRows";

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
/** The rules as the create route stores them, resolved the way every engine reads them. */
const storedRules = (s: WizardState) => resolveRules(settingsFromSetup(JSON.parse(JSON.stringify(createBody(s, TODAY).setup)), "dynasty").sections.rules);
/** The Lineup Rules editor saves the rules whole, so a minimum is typed by writing it into the Advanced rules. */
const typed = (s: WizardState, ipMinimum: number) => set(s, { adv: { ...s.adv, rules: { ...resolveRules(rulesOf(s)), ipMinimum } } });
const STD = "20 minimum per matchup", NONE = "No minimum or maximum";

test("the one rule: the standard innings minimum is none on Daily and Semi-Weekly, and 20 on Weekly, Bi-Weekly and Monthly", () => {
  assert.equal(STANDARD_H2H_IP_MINIMUM, 20);
  const period = (kind: string) => ({ kind, startDay: 1, splitDay: 5, ranges: [] });
  assert.deepEqual(["weekly", "daily", "semiweekly", "biweekly", "monthly"].map((k) => standardIpMinimum("dynasty", "h2h_categories", period(k))), [20, 0, 0, 20, 20]);
  // No period stored is the Monday week, as every league was before the wizard asked.
  assert.equal(standardIpMinimum("dynasty", "h2h_categories"), 20);
  assert.equal(standardIpMinimum("dynasty", "h2h_categories", undefined), 20);
  assert.equal(standardIpMinimum("dynasty", "h2h_categories", { kind: "weekly", startDay: 4 }), 20, "a week that starts on another day is still a week");
  // Custom periods with no ranges saved say nothing about their length (periodFollows.test.ts has the custom rule).
  assert.equal(standardIpMinimum("dynasty", "h2h_categories", { kind: "custom", ranges: [] }), 20);
  // Where there was no standard minimum there still is none, whatever the period.
  for (const k of ["weekly", "daily"]) {
    assert.equal(standardIpMinimum("dynasty", "roto_5x5", period(k)), 0);
    assert.equal(standardIpMinimum("dynasty", "h2h_points", period(k)), 0);
    assert.equal(standardIpMinimum("guillotine", "roto_5x5", period(k)), 0);
  }
  assert.deepEqual(["daily", "semiweekly", "weekly", "biweekly", "monthly", "custom"].map((k) => shortMatchupPeriod(period(k))), [true, true, false, false, false, false]);
  assert.equal(shortMatchupPeriod(undefined), false);
});

test("the wizard: Daily or Semi-Weekly on Season takes the Innings row on Scoring to none, and Weekly brings the standard back", () => {
  const s = fresh();
  assert.equal(value(s, "scoring", "innings"), STD);
  assert.equal(sentRules(s).ipMinimum, 20);
  for (const kind of ["daily", "semiweekly"]) {
    const short = pick(s, "season", "period", kind);
    assert.equal(value(short, "scoring", "innings"), NONE, kind);
    assert.ok(row(short, "scoring", "innings")!.why!.startsWith(SHORT_PERIOD_NO_MINIMUM), "the row says why there is none");
    assert.equal("ipMinimum" in sentRules(short), false, `${kind}: no minimum is sent`);
    assert.equal(storedRules(short).ipMinimum, 0, `${kind}: the league the create route stores has none`);
    assert.deepEqual(wizardProblems(short, { today: TODAY }), []);
    assert.deepEqual(wizardWarnings(short), [], `${kind}: nothing to warn about on the standard`);
    // The one knock-on that reaches back: exactly this row, on Scoring, and Last Change lists it.
    assert.deepEqual(backwardChanges(s, short, "season", ctx).map((c) => [c.step, c.key, c.from, c.to]), [["scoring", "innings", STD, NONE]]);
    const change = lastChange(s, short, "season.period", null, ctx)!;
    assert.match(change.you[0], /^Scoring Period: Weekly to /);
    assert.ok(change.also.some((x) => x.step === "scoring" && x.key === "innings" && x.text === `Innings: now ${NONE}`), "listed under Also changed with it");
    assert.ok(change.rows.includes("scoring.innings"), "the sheet's row is in the ones that flash");
    // The sheet shows it at once, marked as different from Fantasy Baseball Leagues Standard.
    const sheetRow = sheetSections(short, ctx).find((g) => g.step === "scoring")!.rows.find((r) => r.key === "innings")!;
    assert.deepEqual([sheetRow.value, sheetRow.changed], [NONE, true]);
    // And the way back.
    const back = pick(short, "season", "period", "weekly");
    assert.equal(value(back, "scoring", "innings"), STD);
    assert.equal(sentRules(back).ipMinimum, 20);
    assert.equal(canonicalJson(createBody(back, TODAY)), canonicalJson(createBody(s, TODAY)), "the same league as before the detour");
    assert.ok(lastChange(short, back, "season.period", null, ctx)!.also.some((x) => x.text === `Innings: now ${STD}`));
    // Put This Step Back to Standard on Season puts the period back, and the minimum with it.
    assert.equal(value(resetStep(short, "season", TODAY), "scoring", "innings"), STD);
    // Use Fantasy Baseball Leagues Standard is the weekly league with its 20.
    assert.equal(value(withFanRankedStandard(short, TODAY), "scoring", "innings"), STD);
  }
  // The longer periods keep the standard, so nothing on Scoring moves.
  for (const kind of ["biweekly", "monthly"]) {
    const long = pick(s, "season", "period", kind);
    assert.equal(value(long, "scoring", "innings"), STD, kind);
    assert.equal(sentRules(long).ipMinimum, 20);
    assert.equal(storedRules(long).ipMinimum, 20);
    assert.deepEqual(backwardChanges(s, long, "season", ctx), []);
  }
  assert.equal(value(pick(s, "season", "weekStart", "4"), "scoring", "innings"), STD);
  // Daily to Semi-Weekly: none on both, so the row does not move.
  const daily = pick(s, "season", "period", "daily");
  assert.deepEqual(backwardChanges(daily, pick(daily, "season", "period", "semiweekly"), "season", ctx), []);
  // Put Lineups back to standard on a Daily league: the period's own standard, none.
  assert.equal(value(resetStep(typed(daily, 12), "lineups", TODAY), "scoring", "innings"), NONE);
  // A minimum the Lineup Rules editor only carried along (it saves the rules whole) is still the standard, and follows the period.
  const carried = typed(s, 20);
  assert.equal(carried.adv.rules!.ipMinimum, 20);
  const carriedDaily = pick(carried, "season", "period", "daily");
  assert.equal(value(carriedDaily, "scoring", "innings"), NONE);
  assert.equal("ipMinimum" in sentRules(carriedDaily), false);
  assert.equal(value(pick(typed(daily, 0), "season", "period", "weekly"), "scoring", "innings"), STD);
});

test("a minimum the commissioner typed is kept when the period changes, with a plain warning beside a Daily or Semi-Weekly period", () => {
  const s = typed(fresh(), 12);
  assert.equal(value(s, "scoring", "innings"), "12 minimum per matchup");
  assert.deepEqual(wizardWarnings(s), []);
  const daily = pick(s, "season", "period", "daily");
  assert.equal(value(daily, "scoring", "innings"), "12 minimum per matchup", "kept");
  assert.deepEqual(backwardChanges(s, daily, "season", ctx), [], "a typed minimum does not move with the period");
  assert.equal(sentRules(daily).ipMinimum, 12);
  assert.equal(storedRules(daily).ipMinimum, 12);
  assert.deepEqual(wizardWarnings(daily), [{ step: "lineups", field: "ipMinimum", message: "The innings minimum is 12 per matchup, and a matchup in this league lasts one day. A team that misses it loses its pitching rate categories for that scoring period. Change it under Lineup Rules on Lineups." }]);
  assert.deepEqual(wizardProblems(daily, { today: TODAY }), [], "a warning never blocks");
  const semi = pick(s, "season", "period", "semiweekly");
  assert.match(wizardWarnings(semi)[0].message, /^The innings minimum is 12 per matchup, and a matchup in this league lasts half a week\. A team that misses it loses its pitching rate categories for that scoring period\./);
  // Back on a week, or on the longer periods, there is nothing to warn about, and the typed number is still there.
  for (const kind of ["weekly", "biweekly", "monthly"]) {
    const long = pick(daily, "season", "period", kind);
    assert.deepEqual([value(long, "scoring", "innings"), wizardWarnings(long).length], ["12 minimum per matchup", 0], kind);
  }
  // Typing the standard's own 20 on a Daily league is a typed minimum too: kept, sent, and warned about.
  const twenty = typed(pick(fresh(), "season", "period", "daily"), 20);
  assert.equal(sentRules(twenty).ipMinimum, 20);
  assert.equal(wizardWarnings(twenty).length, 1);
  // The warning is the shared sentence League Settings shows, and it is only for a minimum that counts by the matchup.
  assert.equal(shortPeriodInningsNote({ ipMinimum: 12, format: "h2h_categories", period: daily.period }) + " Change it under Lineup Rules on Lineups.", wizardWarnings(daily)[0].message);
  assert.equal(shortPeriodInningsNote({ ipMinimum: 0, format: "h2h_categories", period: daily.period }), null);
  assert.equal(shortPeriodInningsNote({ ipMinimum: 12, format: "h2h_categories", period: undefined }), null);
  assert.equal(shortPeriodInningsNote({ ipMinimum: 12, format: "h2h_categories", period: { kind: "biweekly" } }), null);
  assert.equal(shortPeriodInningsNote({ ipMinimum: 12, format: "roto_5x5", period: daily.period }), null);
  assert.equal(shortPeriodInningsNote({ ipMinimum: 12, format: "h2h_points", period: daily.period }), null);
  assert.equal(shortPeriodInningsNote({ ipMinimum: 12, format: "h2h_categories", guillotine: true, period: daily.period }), null);
  // A period left from before the format changed says nothing in a league without matchups.
  const roto = pick(daily, "scoring", "format", "roto_5x5");
  assert.deepEqual(wizardWarnings(roto).filter((w) => w.field === "ipMinimum"), []);
});

test("the Head-to-Head Categories card promises its 20 innings a week only where the league gets them", () => {
  const note = (s: WizardState) => scoringStepCards(s).find((c) => c.key === "h2h_categories")!.note;
  const s = fresh();
  assert.equal(note(s), "At least 20 innings a week, or ERA and WHIP lose.");
  assert.equal(note(pick(s, "season", "period", "daily")), undefined);
  assert.equal(note(pick(s, "season", "period", "semiweekly")), undefined);
  assert.equal(note(pick(s, "season", "period", "monthly")), "At least 20 innings a week, or ERA and WHIP lose.");
  // The Roto card's line is about the season maximum and does not move.
  const roto = (x: WizardState) => scoringStepCards(x).find((c) => c.key === "roto_5x5")!.note;
  assert.equal(roto(pick(s, "season", "period", "daily")), roto(s));
});

test("a setup saved by Build 2 on a short period opens on the new standard, and one on the weekly period is exactly as it was", () => {
  const daily = pick(fresh(), "season", "period", "daily");
  const back = restoreState(JSON.parse(JSON.stringify({ ...daily, savedAt: 1 })), TODAY)!;
  assert.equal(value(back, "scoring", "innings"), NONE);
  assert.equal("ipMinimum" in sentRules(back), false);
  const weekly = restoreState(JSON.parse(JSON.stringify({ ...fresh(), savedAt: 1 })), TODAY)!;
  assert.equal(canonicalJson(createBody(weekly, TODAY)), canonicalJson(createBody(fresh(), TODAY)));
  assert.equal(sentRules(weekly).ipMinimum, 20);
});
