import test from "node:test";
import assert from "node:assert/strict";
import { sectionProblem } from "./settingsValidation";

test("a settings save never writes a playoff result the engine owns, the runner-up included", () => {
  for (const key of ["seeds", "champion", "runnerUp", "places", "finish", "toiletPlaces"]) {
    assert.equal(sectionProblem("playoffs", { teams: 4, [key]: key === "seeds" || key === "places" || key === "finish" || key === "toiletPlaces" ? { a: 1 } : "a" }), "seeds and champions are set by the playoff engine", key);
  }
  assert.equal(sectionProblem("playoffs", { teams: 4, reseed: true }), null);
});
