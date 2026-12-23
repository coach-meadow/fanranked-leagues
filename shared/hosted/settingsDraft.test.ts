import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DRAFT_PATHS, DRAFT_SCHEMA, answerValues, checkedValues, coerceDraftValue, draftCandidatePaths, draftContextLines, draftFocus, draftObject,
  flattenValues, helpValue, likelyHelps, parseDraft, pathsForHelp, valueLines,
} from "./settingsDraft";

const PAGE = flattenValues({
  roster: { slots: { C: 2, OF: 4, SP: 5, BN: 14, IL: 8, UTIL: 0 } },
  trades: { review: "none", reversalDays: 14, windowHours: 48, reviewHours: 72, conditions: ["finish", "swap"] },
  faab: { budget: 100 },
  waivers: { mode: "faab", runDays: [0, 3] },
  scoring: { categories: ["R", "HR"] },
});

test("the page's values flatten to paths, lists as leaves; only a plain object of a sane size is taken", () => {
  assert.equal(PAGE.get("roster.slots.BN"), 14);
  assert.deepEqual(PAGE.get("waivers.runDays"), [0, 3]);
  assert.equal(checkedValues([1]), null);
  assert.equal(checkedValues("x"), null);
  assert.equal(checkedValues({ big: "x".repeat(130_000) }), null);
  assert.deepEqual(checkedValues({ a: 1 }), { a: 1 });
});

test("a setting's paths: the ones the league holds, the injured spot under its own key", () => {
  assert.deepEqual(pathsForHelp("faabBudget", PAGE), ["faab.budget"]);
  assert.deepEqual(pathsForHelp("slotIl", PAGE), ["roster.slots.IL"]);
  assert.deepEqual(pathsForHelp("slotIl", flattenValues({ roster: { slots: { IR: 1 } } })), ["roster.slots.IR"]);
  assert.deepEqual(pathsForHelp("slotNa", PAGE), ["roster.slots.NA"], "a spot the league lacks still has its path");
  assert.ok(pathsForHelp("rosterSlots", PAGE).includes("roster.slots.IL"));
  assert.ok(!pathsForHelp("rosterSlots", PAGE).includes("roster.slots.IR"));
});

test("values read as the page shows them; a setting held in two places shows none", () => {
  assert.equal(helpValue(PAGE, "reversalWindow"), "14");
  assert.equal(helpValue(PAGE, "waiverMode"), "FAAB");
  assert.equal(helpValue(PAGE, "rosterSlots"), "C 2, OF 4, SP 5, BN 14, IL 8");
  assert.equal(helpValue(PAGE, "reviewWindow"), null, "window and review hours are both held");
  assert.equal(helpValue(PAGE, "keepersPerTeam"), null);
  assert.deepEqual(valueLines(PAGE, ["reversalWindow", "keepersPerTeam", "faabBudget"]), ["Reversal Window (Days) = 14", "FAAB Budget = 100"]);
  assert.deepEqual(answerValues(PAGE, ["reversalWindow", "keepersPerTeam"]), { reversalWindow: "14" });
});

test("a question's likely settings come from the settings search", () => {
  assert.ok(likelyHelps("can I undo a trade").includes("reversalWindow"));
  assert.ok(likelyHelps("how much FAAB does each team get").includes("faabBudget"), "every top match comes before the rest of the first section");
  assert.ok(likelyHelps("how many bench spots").some((h) => h === "slotBench" || h === "rosterSlots"));
});

test("drafts may write the page's fields in the assistant's sections, never a table", () => {
  for (const p of ["roster.slots.BN", "roster.slots.IL", "faab.budget", "trades.reversalDays", "waivers.mode", "scoring.categories", "tiebreakers", "rules.eligibility.hitterPrior"]) assert.ok(DRAFT_PATHS.includes(p), p);
  for (const p of ["dues.payouts", "divisions.assignments", "keepers.escalator.tiers", "api.hash"]) assert.ok(!DRAFT_PATHS.includes(p), p);
  assert.deepEqual((DRAFT_SCHEMA.properties.changes.items.properties.path as any).enum, DRAFT_PATHS);
});

test("a change request's candidates: every spot when spots are in play, with the current value and the choices", () => {
  const paths = draftCandidatePaths(PAGE, ["slotBench"], "add a bench spot");
  assert.ok(paths.includes("roster.slots.BN") && paths.includes("roster.slots.DH"));
  const lines = draftContextLines(PAGE, ["roster.slots.BN", "roster.slots.DH", "waivers.mode", "trades.conditions"]);
  assert.equal(lines[0], "roster.slots.BN | Bench Spots | 14");
  assert.match(lines[1], /roster\.slots\.DH \| .* \| not set/);
  assert.match(lines[2], /^waivers\.mode \| Waiver Mode \| "faab" \| .*faab=FAAB/);
  assert.match(lines[3], /finish=/);
});

test("drafted values keep the current value's type", () => {
  assert.equal(coerceDraftValue("15", 14), 15);
  assert.equal(coerceDraftValue("lots", 14), undefined);
  assert.equal(coerceDraftValue("on", false), true);
  assert.equal(coerceDraftValue(1, false), undefined);
  assert.deepEqual(coerceDraftValue(["0", "3", "5"], [0, 3]), [0, 3, 5], "run days stay numbers");
  assert.deepEqual(coerceDraftValue(["R", "HR", "SB"], ["R", "HR"]), ["R", "HR", "SB"]);
  assert.equal(coerceDraftValue(["1st"], [{ place: 1, pct: 70 }]), undefined, "a table is never drafted");
  assert.equal(coerceDraftValue(7, "faab"), "7");
  assert.equal(coerceDraftValue(true, undefined), true);
});

test("the draft's JSON is checked: unknown paths dropped, the last change to a path wins, the reason kept", () => {
  const p = parseDraft(JSON.stringify({ changes: [{ path: "roster.slots.BN", value: 15 }, { path: "api.hash", value: "x" }, { path: "roster.slots.BN", value: "16" }], cannot: null }), PAGE);
  assert.deepEqual(p, { changes: [{ path: "roster.slots.BN", value: 16 }], cannot: null });
  assert.deepEqual(parseDraft(JSON.stringify({ changes: [], cannot: " No per-pickup fee — sorry. " }), PAGE), { changes: [], cannot: "No per-pickup fee, sorry." });
  assert.equal(parseDraft("not json", PAGE), null);
});

test("the draft object nests each path; the focus is the first change's field", () => {
  assert.deepEqual(draftObject([{ path: "roster.slots.BN", value: 6 }, { path: "roster.slots.C", value: 2 }, { path: "tiebreakers", value: ["h2h"] }]), { roster: { slots: { BN: 6, C: 2 } }, tiebreakers: ["h2h"] });
  assert.equal(draftFocus([{ path: "roster.slots.BN", value: 6 }], []), "slotBench");
  assert.equal(draftFocus([{ path: "roster.slots.C", value: 2 }], []), "rosterSlots");
  assert.equal(draftFocus([{ path: "faab.budget", value: 200 }], []), "faabBudget");
  assert.equal(draftFocus([{ path: "rules.eligibility.spCurrent", value: 3 }], []), "eligSpStarts");
  assert.equal(draftFocus([], ["tradeReview"]), "tradeReview");
});
