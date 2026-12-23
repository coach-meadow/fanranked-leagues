import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { leagueOf, teamInPool, isPlayerPool, AL_TEAMS, NL_TEAMS } from "./mlbLeagueOf";

describe("mlbLeagueOf", () => {
  it("places every canonical club in exactly one league", () => {
    const canonical = ["ARI","ATL","BAL","BOS","CHC","CWS","CIN","CLE","COL","DET","HOU","KC","LAA","LAD","MIA","MIL","MIN","NYM","NYY","ATH","PHI","PIT","SD","SF","SEA","STL","TB","TEX","TOR","WAS"];
    assert.equal(canonical.length, 30);
    for (const t of canonical) {
      assert.notEqual(leagueOf(t), null, `${t} unmapped`);
      assert.ok(AL_TEAMS.has(t) !== NL_TEAMS.has(t), `${t} in both or neither`);
    }
    assert.equal([...canonical].filter((t) => leagueOf(t) === "AL").length, 15);
  });

  it("tolerates legacy aliases and case", () => {
    assert.equal(leagueOf("OAK"), "AL");
    assert.equal(leagueOf("CHW"), "AL");
    assert.equal(leagueOf("WSH"), "NL");
    assert.equal(leagueOf("sdp"), "NL");
  });

  it("treats unsigned and unknown players as outside any single-league pool", () => {
    assert.equal(leagueOf("FA"), null);
    assert.equal(leagueOf(""), null);
    assert.equal(teamInPool("FA", "al"), false);
    assert.equal(teamInPool("FA", "all"), true);
    assert.equal(teamInPool(null, undefined), true);
  });

  it("filters by pool", () => {
    assert.equal(teamInPool("NYY", "al"), true);
    assert.equal(teamInPool("NYY", "nl"), false);
    assert.equal(teamInPool("LAD", "nl"), true);
    assert.equal(teamInPool("LAD", "al"), false);
  });

  it("validates pool values", () => {
    assert.equal(isPlayerPool("al"), true);
    assert.equal(isPlayerPool("AL"), false);
    assert.equal(isPlayerPool(undefined), false);
  });
});
