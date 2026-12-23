import { test } from "node:test";
import assert from "node:assert/strict";
import { leagueScoringOf, liveRoomScoring } from "./liveBoardState";
import type { MockScoring } from "./scoring";

// The Mock Draft Machine in the league room: a mock's scoring goes into the room as a league's
// settings.scoring, and the room reads it back the way it reads a league. Every format must come back as it went in.
test("standard 5x5 roto reads back as standard", () => {
  assert.deepEqual(liveRoomScoring(leagueScoringOf(null)), { scoring: null });
  assert.deepEqual(liveRoomScoring(leagueScoringOf(undefined)), { scoring: null });
});

test("every mock format reads back as itself", () => {
  const cases: MockScoring[] = [
    { format: "roto", cats: ["R", "HR", "RBI", "SB", "OBP", "W", "SV", "K_P", "ERA", "WHIP"] },
    { format: "h2h_cats", cats: ["R", "HR", "RBI", "SB", "AVG", "OPS", "W", "SVHD", "K_P", "QS", "ERA", "WHIP"] },
    { format: "h2h_points", weights: { R: 1, HR: 4, RBI: 1, SB: 2, IP: 3, K_P: 1, ER: -2 } },
    { format: "points", weights: { H: 1, HR: 4, BB: 1, IP: 3, K_P: 1, W: 5 } },
  ];
  for (const scoring of cases) {
    const back = liveRoomScoring(leagueScoringOf(scoring));
    assert.ok(back, scoring.format);
    assert.equal(back.scoring?.format, scoring.format);
    if (scoring.cats) assert.deepEqual(back.scoring?.cats, scoring.cats);
    if (scoring.weights) assert.deepEqual(back.scoring?.weights, scoring.weights);
  }
});
