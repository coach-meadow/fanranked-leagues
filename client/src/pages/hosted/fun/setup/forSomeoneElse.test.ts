/**
 * Set Up for Someone Else: a Fantasy Baseball Leagues admin's Basics makes the league with no team for its maker.
 * The create request says so and sends no team name, Review says it in words, a team name left in the box is not a
 * problem, and going back to Fantasy Baseball Leagues Standard keeps the choice.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { initialState, createBody, wizardProblems, withFanRankedStandard, type WizardState } from "./wizardState";

// The rows read three hints from RulesEditor, whose imports reach the Supabase client (it reads import.meta.env at
// load): an inert client is enough.
mock.module("../../../../lib/supabase.ts", {
  namedExports: { supabase: { auth: { getSession: async () => ({ data: { session: null }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } },
});
const { reviewLines } = await import("./setupRows");

const TODAY = "2026-11-24";
const base = (): WizardState => ({ ...initialState(2027, TODAY), name: "Scrooges AL", teamName: "SoWatt" });
const basics = (s: WizardState) => reviewLines(s, { today: TODAY }).find((l) => l.step === "basics")?.value ?? "";

test("a league made the usual way seats its maker: the request names their team and Review says it", () => {
  const body: any = createBody(base(), TODAY);
  assert.equal(body.teamName, "SoWatt");
  assert.equal("commissionerHasTeam" in body, false);
  assert.match(basics(base()), /your team SoWatt/);
});

test("Set Up for Someone Else: no team for the maker, no team name sent, and Review says so", () => {
  const s: WizardState = { ...base(), forSomeoneElse: true };
  const body: any = createBody(s, TODAY);
  assert.equal(body.commissionerHasTeam, false);
  assert.equal(body.teamName, "", "a name left in the box names no team");
  assert.match(basics(s), /set up for someone else, no team for you/);
  assert.doesNotMatch(basics(s), /your team/);
});

test("a team name the box would refuse is not a problem once no team is made, and Fantasy Baseball Leagues Standard keeps the choice", () => {
  const short: WizardState = { ...base(), teamName: "x" };
  assert.ok(wizardProblems(short, { today: TODAY }).some((p) => p.field === "teamName"));
  assert.equal(wizardProblems({ ...short, forSomeoneElse: true }, { today: TODAY }).some((p) => p.field === "teamName"), false);
  assert.equal(withFanRankedStandard({ ...base(), forSomeoneElse: true }, TODAY).forSomeoneElse, true);
  assert.equal("forSomeoneElse" in withFanRankedStandard(base(), TODAY), false);
});
