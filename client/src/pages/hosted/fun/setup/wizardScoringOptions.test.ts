/** The Fantrax scoring options on the setup wizard: what each answer sends, and that an untouched wizard sends none of them. */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { initialState, setupPayload, type StepKey, type WizardState } from "./wizardState";

// The rows read three hints from RulesEditor, whose imports reach the Supabase client (it reads import.meta.env at
// load): an inert client is enough.
mock.module("../../../../lib/supabase.ts", {
  namedExports: { supabase: { auth: { getSession: async () => ({ data: { session: null }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } },
});
const { setupRows, findRow } = await import("./setupRows");

const TODAY = "2026-10-06";
const base = (): WizardState => ({ ...initialState(2027, TODAY), name: "Test League" });
/** A row's answer in words; undefined when the league as answered has no such row. */
const rowValue = (s: WizardState, step: StepKey, key: string): string | undefined => findRow(setupRows(s, { today: TODAY }), step, key)?.value;
const points = (s: WizardState, format = "h2h_points"): WizardState => ({ ...s, scoring: { format, weights: { HR: 4 } } as WizardState["scoring"] });

test("a wizard that never touches them sends none of the four options", () => {
  for (const s of [base(), points(base()), points(base(), "points")]) {
    const p = setupPayload(s);
    assert.equal(p.rules.gamesMinimum, undefined);
    for (const k of ["minGamePoints", "zeroZero", "matchupTiebreakers"]) assert.equal((p.scoring as any)[k], undefined, k);
    assert.equal((p.playoffs as any)?.tiebreakers, undefined);
  }
});

test("games minimum: sent where the rate categories count, dropped once its field is hidden", () => {
  const s: WizardState = { ...base(), adv: { rules: { gamesMinimum: 80 } } };
  assert.equal(setupPayload(s).rules.gamesMinimum, 80);
  assert.equal(rowValue(s, "lineups", "rules"), "80 games minimum");
  assert.equal(setupPayload(points(s)).rules.gamesMinimum, undefined, "a points league has no rate categories");
  assert.equal(rowValue(points(s), "lineups", "rules"), "Standard");
  assert.equal(setupPayload({ ...s, leagueType: "guillotine" }).rules.gamesMinimum, undefined);
});

test("points floor: sent for a points league, 0 included, and never for categories", () => {
  const s = points(base());
  const on: WizardState = { ...s, scoring: { ...s.scoring, minGamePoints: -5 } };
  assert.equal(setupPayload(on).scoring.minGamePoints, -5);
  assert.deepEqual([rowValue(on, "scoring", "minGamePoints"), rowValue(s, "scoring", "minGamePoints"), rowValue(base(), "scoring", "minGamePoints")], ["-5", "None", undefined]);
  assert.equal(setupPayload({ ...on, scoring: { ...on.scoring, minGamePoints: 0 } }).scoring.minGamePoints, 0);
  assert.equal(setupPayload({ ...on, scoring: { ...on.scoring, format: "h2h_categories", categories: ["HR"] } }).scoring.minGamePoints, undefined);
});

test("count 0-0: sent only for do not count, and only head to head, and its Season row names it", () => {
  const s: WizardState = { ...base(), adv: { zeroZero: "skip" } };
  assert.equal(setupPayload(s).scoring.zeroZero, "skip");
  assert.equal(rowValue(s, "season", "zeroZero"), "Do not count");
  assert.equal(rowValue(base(), "season", "zeroZero"), "Count as a tie");
  assert.equal(setupPayload({ ...points(s, "points") }).scoring.zeroZero, undefined);
  assert.equal(rowValue(points(s, "points"), "season", "zeroZero"), undefined, "a season points league has no matchups");
});

test("tie-breakers: a matchup list goes with the scoring where a matchup is one result, a playoff list with the bracket", () => {
  const s = points(base());
  const on: WizardState = { ...s, adv: { matchupTiebreakers: ["h2h"], playoffTiebreakers: ["points_for"] } };
  const p = setupPayload(on);
  assert.deepEqual(p.scoring.matchupTiebreakers, ["h2h"]);
  assert.deepEqual((p.playoffs as any).tiebreakers, ["points_for"]);
  const each: WizardState = { ...base(), adv: { matchupTiebreakers: ["h2h"] } };
  assert.equal(setupPayload(each).scoring.matchupTiebreakers, undefined, "each category is a game: no matchup result to break");
  // The Season step names each list on its own row, and shows no matchup row where there is no matchup result.
  assert.deepEqual([rowValue(on, "season", "matchupTiebreakers"), rowValue(on, "season", "playoffTiebreakers")], ["Head-to-head results", "Points scored"]);
  assert.deepEqual([rowValue(s, "season", "matchupTiebreakers"), rowValue(s, "season", "playoffTiebreakers")], ["None, the tie stands", "Highest seed"]);
  assert.equal(rowValue(each, "season", "matchupTiebreakers"), undefined);
});
