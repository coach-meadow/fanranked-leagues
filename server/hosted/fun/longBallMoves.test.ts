/**
 * Long Ball in-season moves: the weekly swap was
 * promised but never built. The default is "none", a stored "weekly_swap"
 * reads as "none", and a settings save heals the stored value. Pure.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultGameSettings, longBallMoves, normalizeGamePatch, validateGameSection, gamePatchProblem, DEFAULT_MULTIPLIERS, roundMultiplier, LONG_BALL_MOVES_ERROR, SCORING_LOCKED_ERROR } from "./kinds";
import { DEFAULT_ROUND_MULTIPLIERS } from "../../../shared/hosted/roundMultipliers";
import { rulesFor } from "../../../shared/hosted/funRules";

test("a saved weekly_swap reads as none", () => {
  assert.equal(longBallMoves({ moves: "weekly_swap" }), "none");
  assert.equal(longBallMoves({ moves: "none" }), "none");
  assert.equal(longBallMoves({}), "none");
  assert.equal(longBallMoves(undefined), "none");
});

test("a settings save heals a stored weekly_swap, and leaves other kinds alone", () => {
  assert.equal(normalizeGamePatch("long_ball", { moves: "weekly_swap" }, { hrFloorFt: 350 }).moves, "none", "stored value healed on the next save");
  assert.equal(normalizeGamePatch("long_ball", {}, { moves: "weekly_swap" }).moves, "none", "an old client sending the swap stores none");
  assert.equal(normalizeGamePatch("long_ball", { moves: "none" }, { hrFloorFt: 350 }).moves, undefined, "nothing to heal, nothing added");
  assert.equal(normalizeGamePatch("playoff_draft", { moves: "open" }, { rounds: 12 }).moves, undefined);
});
