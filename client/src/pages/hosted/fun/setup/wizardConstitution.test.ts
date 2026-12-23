/**
 * The wizard's Review shows the constitution the league starts with, read from the wizard's own create body
 * the way the create stores it (server/hosted/constitutionWizard.ts over leagueCreate.wizardSettingsOf): a contract
 * league gets its contract articles, the answers picked on Review are the ones written, and a best-ball league is asked
 * nothing about collusion.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { initialState, createBody, settle, constitutionBody, WIZARD_CONSTITUTION_DEFAULT, type WizardState } from "./wizardState";
import { wizardConstitutionPreview } from "../../../../../../server/hosted/constitutionWizard";

const TODAY = "2026-10-28";
const base = (): WizardState => ({ ...initialState(2027, TODAY), name: "Dads Who Draft" });
const as = (leagueType: string) => settle(base(), { ...base(), leagueType: leagueType as WizardState["leagueType"] }, TODAY);
const titles = (p: ReturnType<typeof wizardConstitutionPreview>) => (p?.articles ?? []).map((a) => a.title);

test("a dynasty league's Review reads its articles, numbered, with the league's name and team count", () => {
  const p = wizardConstitutionPreview(createBody(base(), TODAY), TODAY);
  assert.ok(p);
  assert.deepEqual(p.articles.map((a) => a.n), p.articles.map((_, i) => i + 1));
  assert.ok(titles(p).includes("Scoring") && titles(p).includes("The Commissioner"));
  assert.match(p.articles[0].body, /^Dads Who Draft is a .* of 12 teams/);
  assert.deepEqual(p.questions.map((q) => q.key), ["collusionPenalty", "inactiveDays", "amendWho"]);
});

test("a contract league gets the Salary Cap and Contracts articles", () => {
  const p = wizardConstitutionPreview(createBody(as("contract"), TODAY), TODAY);
  assert.ok(titles(p).includes("Contracts"), titles(p).join(", "));
  assert.ok(titles(p).includes("Salary Cap"));
});

test("the answers picked on Review are the ones written; an unknown answer keeps Fantasy Baseball Leagues's", () => {
  const body = { ...createBody(base(), TODAY), constitution: { answers: { inactiveDays: 21, amendWho: "nonsense" } } };
  const p = wizardConstitutionPreview(body, TODAY)!;
  assert.equal(p.questions.find((q) => q.key === "inactiveDays")?.value, 21);
  assert.equal(p.questions.find((q) => q.key === "amendWho")?.value, "majority");
  assert.match(p.articles.find((a) => a.title === "Inactive Teams")!.body, /21 days/);
});

test("a best-ball league makes no trades, so Review asks nothing about collusion", () => {
  const p = wizardConstitutionPreview(createBody(as("best_ball"), TODAY), TODAY);
  assert.ok(p);
  assert.ok(!p.questions.some((q) => q.key === "collusionPenalty"));
  assert.ok(!titles(p).includes("Trades"));
});

test("the create request carries the answers only while the switch is on; a body that makes no league previews nothing", () => {
  assert.deepEqual(constitutionBody(WIZARD_CONSTITUTION_DEFAULT), { constitution: { answers: {} } });
  assert.deepEqual(constitutionBody({ on: false, answers: { inactiveDays: 7 } }), {});
  assert.equal(wizardConstitutionPreview({ kind: "dynasty" }, TODAY), null);
});
