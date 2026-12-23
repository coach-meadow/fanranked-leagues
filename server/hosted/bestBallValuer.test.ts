/**
 * P4: best ball seats by the same points the matchup scores, the league's custom
 * categories included, so it never seats a lineup the score itself would not pick.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bestBallValuer } from "./dayLineups";
import { pointsScore, scoringContext, DEFAULT_POINTS_WEIGHTS } from "../../shared/hosted/scoringFormats";

test("bestBallValuer scores custom categories with the league context", () => {
  const settings = { scoring: { format: "h2h_points", weights: { ...DEFAULT_POINTS_WEIGHTS, XHR: 5 }, customCats: [{ key: "XHR", label: "XHR", formula: "HR+3B" }] } };
  const line = { AB: 4, H: 1, HR: 1 };
  const matchup = pointsScore(line, settings.scoring.weights, scoringContext(settings));
  assert.equal(bestBallValuer({ settings })(line), matchup);
  assert.equal(matchup, 1 + 3 + 5, "H, HR and the custom XHR");
});
