import assert from "node:assert/strict";
import { test } from "node:test";
import { SETUP_STEPS, type SetupStepId, type SetupView, type SetupVisitor } from "../../shared/hosted/siteSetup";
import { canOpen, isNewServer, nextStep } from "../../league-site/client/setup/rules";

const steps = (...done: SetupStepId[]) => SETUP_STEPS.map(({ id }) => ({ id, done: done.includes(id), result: null }));
const open = (you: SetupVisitor, ...done: SetupStepId[]) => {
  const view: SetupView = { you, owned: you === "admin", steps: steps(...done), finished: false, agent: null, dailyCount: null };
  return SETUP_STEPS.map((s) => s.id).filter((id) => canOpen(id, view));
};

test("a stranger can only prove the site is theirs", () => assert.deepEqual(open("stranger"), ["online", "yours"]));
test("the code opens the database, then the owner's account", () => {
  assert.deepEqual(open("code", "online", "yours"), ["online", "database"]);
  assert.deepEqual(open("code", "online", "yours", "database"), ["online", "database", "signIn"]);
});
test("the owner can change every step that has something to change", () =>
  assert.deepEqual(open("admin", "online", "yours", "database", "signIn"), ["online", "signIn", "players", "values", "name", "notices", "league"]));

test("the next step is the first left after this one, then any skipped", () => {
  const some = steps("online", "yours", "database", "signIn", "name");
  assert.equal(nextStep(some), "players");
  assert.equal(nextStep(some, "players"), "values");
  assert.equal(nextStep(some, "league"), "players");
  assert.equal(nextStep(steps(...SETUP_STEPS.map((s) => s.id))), null);
});

test("a restart is over when a younger server answers", () => {
  assert.equal(isNewServer({ status: "ok", uptime: 500 }, 3_000), false);
  assert.equal(isNewServer({ status: "degraded", uptime: 1 }, 3_000), false);
  assert.equal(isNewServer({ status: "ok", uptime: 1.5 }, 3_000), true);
});
