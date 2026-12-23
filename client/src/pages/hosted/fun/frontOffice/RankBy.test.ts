/** The Rank By figure as a phrase on a player row (the hosted phone's keeper rows, spec fo-keeper "Consensus Rank 4"). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rankPhrase } from "./RankBy";

test("rankPhrase: a rank reads <short> Rank N, never Rank twice; dollars read <short> $N", () => {
  assert.equal(rankPhrase({ short: "Consensus", kind: "rank" }, 4), "Consensus Rank 4");
  assert.equal(rankPhrase({ short: "Staff Rank", kind: "rank" }, 12), "Staff Rank 12");
  assert.equal(rankPhrase({ short: "2027 Proj $", kind: "dollars" }, 31.46), "2027 Proj $31.5");
});
