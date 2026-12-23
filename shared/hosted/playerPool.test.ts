import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  resolvePool, validatePoolSettings, teamInLeaguePool, canonicalMlbTeam, poolTeams, poolLabel, poolShort, poolInWords,
  inferPoolFromTeams, crossLeagueState, outsidePoolMessage, MLB_CLUBS, INFER_MIN_PLAYERS, COPIES_CHOICES, copiesChoicesFor, poolFillProblem, poolMayRunShort,
} from "./playerPool";
import { AL_TEAMS, NL_TEAMS } from "../constants/mlbLeagueOf";

describe("playerPool: resolvePool", () => {
  it("fills defaults when the section is missing or partial", () => {
    assert.deepEqual(resolvePool({}), { mode: "all", crossLeague: "keep", graceDays: 14 });
    assert.deepEqual(resolvePool(null), { mode: "all", crossLeague: "keep", graceDays: 14 });
    assert.deepEqual(resolvePool({ pool: { mode: "al" } }), { mode: "al", crossLeague: "keep", graceDays: 14 });
    assert.deepEqual(resolvePool({ pool: { mode: "nl", crossLeague: "grace", graceDays: 7 } }), { mode: "nl", crossLeague: "grace", graceDays: 7 });
  });
  it("falls back to all on an unknown mode and to defaults on bad rule values", () => {
    assert.equal(resolvePool({ pool: { mode: "nfl" } }).mode, "all");
    assert.equal(resolvePool({ pool: { mode: "al", crossLeague: "maybe", graceDays: 0 } }).crossLeague, "keep");
    assert.equal(resolvePool({ pool: { mode: "al", graceDays: 99 } }).graceDays, 14);
  });
  it("canonicalizes, dedupes and orders a custom list; empty or full lists mean all", () => {
    const p = resolvePool({ pool: { mode: "custom", teams: ["sfg", "LAD", "SD", "sd", "ARI", "COL", "chw"] } });
    assert.equal(p.mode, "custom");
    assert.deepEqual(p.teams, ["CWS", "ARI", "COL", "LAD", "SD", "SF"]);
    assert.equal(resolvePool({ pool: { mode: "custom", teams: [] } }).mode, "all");
    assert.equal(resolvePool({ pool: { mode: "custom", teams: ["XXX"] } }).mode, "all");
    assert.equal(resolvePool({ pool: { mode: "custom", teams: [...MLB_CLUBS] } }).mode, "all");
  });
});

describe("playerPool: validatePoolSettings", () => {
  it("accepts the good shapes", () => {
    assert.equal(validatePoolSettings({ mode: "all" }), null);
    assert.equal(validatePoolSettings({ mode: "al", crossLeague: "grace", graceDays: 10 }), null);
    assert.equal(validatePoolSettings({ mode: "custom", teams: ["ARI", "COL", "LAD", "SD", "SF"] }), null);
    assert.equal(validatePoolSettings({ mode: "custom", teams: ["CHW"] }), null);
  });
  it("refuses the bad ones with a reason", () => {
    assert.match(validatePoolSettings(null) ?? "", /object/);
    assert.match(validatePoolSettings({ mode: "nfl" }) ?? "", /mode/);
    assert.match(validatePoolSettings({ mode: "custom" }) ?? "", /teams/);
    assert.match(validatePoolSettings({ mode: "custom", teams: [] }) ?? "", /at least one/);
    assert.match(validatePoolSettings({ mode: "custom", teams: ["XYZ"] }) ?? "", /unknown team XYZ/);
    assert.match(validatePoolSettings({ mode: "custom", teams: [...MLB_CLUBS] }) ?? "", /every team/);
    assert.match(validatePoolSettings({ mode: "al", teams: ["NYY"] }) ?? "", /custom/);
    assert.match(validatePoolSettings({ mode: "al", crossLeague: "later" }) ?? "", /crossLeague/);
    assert.match(validatePoolSettings({ mode: "al", graceDays: 0 }) ?? "", /graceDays/);
    assert.match(validatePoolSettings({ mode: "al", graceDays: 61 }) ?? "", /graceDays/);
    assert.match(validatePoolSettings({ mode: "al", graceDays: 2.5 }) ?? "", /graceDays/);
  });
});

describe("playerPool: membership", () => {
  const al = resolvePool({ pool: { mode: "al" } });
  const nl = resolvePool({ pool: { mode: "nl" } });
  const all = resolvePool({});
  const west = resolvePool({ pool: { mode: "custom", teams: ["ARI", "COL", "LAD", "SD", "SF"] } });

  it("places every canonical club in exactly one of the AL and NL pools, and in all", () => {
    assert.equal(MLB_CLUBS.length, 30);
    for (const c of MLB_CLUBS) {
      assert.ok(teamInLeaguePool(c, al) !== teamInLeaguePool(c, nl), `${c} in both or neither`);
      assert.equal(teamInLeaguePool(c, all), true);
      assert.equal(teamInLeaguePool(c, al), AL_TEAMS.has(c));
      assert.equal(teamInLeaguePool(c, nl), NL_TEAMS.has(c));
    }
    assert.equal(poolTeams(al)!.length, 15);
    assert.equal(poolTeams(nl)!.length, 15);
    assert.equal(poolTeams(all), null);
  });
  it("tolerates aliases and case", () => {
    assert.equal(teamInLeaguePool("CHW", al), true);
    assert.equal(teamInLeaguePool("oak", al), true);
    assert.equal(teamInLeaguePool("WSH", nl), true);
    assert.equal(teamInLeaguePool("sdp", west), true);
    assert.equal(canonicalMlbTeam("CHW"), "CWS");
    assert.equal(canonicalMlbTeam("wsn"), "WAS");
    assert.equal(canonicalMlbTeam("TBR"), "TB");
    assert.equal(canonicalMlbTeam("FA"), null);
    assert.equal(canonicalMlbTeam(""), null);
  });
  it("keeps unsigned and unknown players outside every restricted pool and inside all", () => {
    for (const t of ["FA", "", null, undefined, "(N/A)"]) {
      assert.equal(teamInLeaguePool(t, al), false, `${t} in al`);
      assert.equal(teamInLeaguePool(t, nl), false, `${t} in nl`);
      assert.equal(teamInLeaguePool(t, west), false, `${t} in custom`);
      assert.equal(teamInLeaguePool(t, all), true, `${t} in all`);
    }
    assert.equal(teamInLeaguePool("NYY", null), true);
  });
  it("custom pools take their list and nothing else", () => {
    assert.equal(teamInLeaguePool("LAD", west), true);
    assert.equal(teamInLeaguePool("NYY", west), false);
    assert.equal(teamInLeaguePool("ATL", west), false);
    assert.deepEqual(poolTeams(west), ["ARI", "COL", "LAD", "SD", "SF"]);
  });
  it("labels", () => {
    assert.equal(poolLabel(all), "All of MLB"); assert.equal(poolShort(all), null);
    assert.equal(poolLabel(al), "AL only"); assert.equal(poolShort(al), "AL only");
    assert.equal(poolLabel(nl), "NL only"); assert.equal(poolShort(nl), "NL only");
    assert.equal(poolLabel(west), "Custom teams (5)"); assert.equal(poolShort(west), "5 teams");
    // The setup Review names every club (W128).
    assert.equal(poolInWords(west), "5 MLB clubs: ARI, COL, LAD, SD, SF");
    assert.equal(poolInWords(al), "American League clubs only");
    assert.equal(poolInWords(nl), "National League clubs only");
    assert.equal(poolInWords(all), null);
    assert.equal(poolInWords({ mode: "custom", teams: ["TB", "CHW", "NYY"], crossLeague: "keep", graceDays: 14 }), "3 MLB clubs: NYY, TB, CWS", "MLB_CLUBS order, codes canonicalized");
    assert.equal(poolInWords(resolvePool({ pool: { mode: "custom", teams: ["SEA"] } })), "1 MLB club: SEA");
    assert.equal(outsidePoolMessage("Jose Altuve", "HOU", nl), "Jose Altuve plays for HOU, outside this league's NL only pool.");
    assert.equal(outsidePoolMessage(null, "FA", al), "That player is not on a club, outside this league's AL only pool.");
    assert.equal(outsidePoolMessage("Aaron Judge", "NYY", west), "Aaron Judge plays for NYY, outside this league's pool.");
  });
});

describe("playerPool: inferPoolFromTeams", () => {
  const many = (code: string, n: number) => Array.from({ length: n }, () => code);
  it("needs the minimum and unanimity", () => {
    assert.equal(inferPoolFromTeams(many("NYY", INFER_MIN_PLAYERS)), "al");
    assert.equal(inferPoolFromTeams([...many("LAD", 60), ...many("SF", 40), "FA", null, ""]), "nl");
    assert.equal(inferPoolFromTeams([...many("NYY", 99), "LAD"]), null);
    assert.equal(inferPoolFromTeams(many("NYY", INFER_MIN_PLAYERS - 1)), null);
    assert.equal(inferPoolFromTeams([]), null);
    assert.equal(inferPoolFromTeams(many("FA", 200)), null);
  });
});

describe("playerPool: crossLeagueState", () => {
  it("keep is never illegal", () => {
    assert.deepEqual(crossLeagueState(resolvePool({ pool: { mode: "al", crossLeague: "keep" } }), "2026-06-01", "2027-06-01"), { level: "ok", daysLeft: null });
  });
  it("immediate blocks on day zero", () => {
    assert.deepEqual(crossLeagueState(resolvePool({ pool: { mode: "al", crossLeague: "immediate" } }), "2026-06-01", "2026-06-01"), { level: "block", daysLeft: 0 });
  });
  it("grace warns while days remain, then blocks", () => {
    const p = resolvePool({ pool: { mode: "al", crossLeague: "grace", graceDays: 14 } });
    assert.deepEqual(crossLeagueState(p, "2026-06-01", "2026-06-01"), { level: "warn", daysLeft: 14 });
    assert.deepEqual(crossLeagueState(p, "2026-06-01", "2026-06-10"), { level: "warn", daysLeft: 5 });
    assert.deepEqual(crossLeagueState(p, "2026-06-01", "2026-06-14"), { level: "warn", daysLeft: 1 });
    assert.deepEqual(crossLeagueState(p, "2026-06-01", "2026-06-15"), { level: "block", daysLeft: 0 });
    assert.deepEqual(crossLeagueState(p, "2026-06-01", "2026-07-15"), { level: "block", daysLeft: 0 });
  });
});

describe("playerPool: copiesChoicesFor (W031)", () => {
  const values = (l: readonly { value: number }[]) => l.map((c) => c.value);
  it("offers only 1 until the server can hold more than one copy", () => {
    assert.deepEqual(values(copiesChoicesFor(false, 1)), [1]);
  });
  it("keeps a current value above 1 in the list, so a league that holds it still shows it", () => {
    assert.deepEqual(values(copiesChoicesFor(false, 3)), [1, 3]);
  });
  it("offers every choice once ready", () => {
    assert.deepEqual(values(copiesChoicesFor(true, 1)), [1, 2, 3, 4]);
    assert.equal(copiesChoicesFor(true, 1), COPIES_CHOICES);
  });
});

describe("playerPool: poolFillProblem", () => {
  it("is null when the pool covers every team's every round", () => {
    assert.equal(poolFillProblem({ players: 276, teams: 12, rounds: 23 }), null);
    assert.equal(poolFillProblem({ players: 12, teams: 4, rounds: 3, kind: "long_ball" }), null);
    assert.equal(poolFillProblem({ players: 12, teams: 4, rounds: 3, kind: "playoff_draft" }), null);
  });
  it("keeps Long Ball's and the Playoff Draft's own words", () => {
    assert.equal(poolFillProblem({ players: 6, teams: 4, rounds: 2, kind: "long_ball" }), "Only 6 hitters in the pool for 4 teams and 2 rounds; lower the rounds.");
    assert.equal(poolFillProblem({ players: 6, teams: 4, rounds: 2, kind: "playoff_draft" }), "Only 6 players on those teams; lower the rounds or add teams.");
  });
  it("words a season-long league's pool, counting each copy a league allows", () => {
    assert.equal(poolFillProblem({ players: 10, teams: 12, rounds: 23 }), "Only 10 players in the player pool for 12 teams and 23 rounds. Add clubs to the pool or lower the rounds.");
    assert.equal(poolFillProblem({ players: 100, teams: 12, rounds: 23, copies: 2 }), "Only 100 players in the player pool (2 copies of each) for 12 teams and 23 rounds. Add clubs to the pool or lower the rounds.");
    assert.equal(poolFillProblem({ players: 138, teams: 12, rounds: 23, copies: 2 }), null, "138 players twice over fill 276 picks");
  });
});

describe("playerPool: poolMayRunShort", () => {
  it("estimates 40 players a club: one club cannot fill 64 teams, the American League fills 12 teams of 23 rounds", () => {
    assert.equal(poolMayRunShort(resolvePool({ pool: { mode: "custom", teams: ["NYY"] } }), 64, 23), true);
    assert.equal(poolMayRunShort(resolvePool({ pool: { mode: "al" } }), 12, 23), false);
    assert.equal(poolMayRunShort(resolvePool({ pool: { mode: "al" } }), 30, 30), true, "15 clubs, about 600 players, for 900 picks");
  });
  it("counts each copy a league allows, and all of MLB never runs short", () => {
    assert.equal(poolMayRunShort(resolvePool({ pool: { mode: "custom", teams: ["NYY", "BOS"] } }), 12, 23), true, "80 players for 276 picks");
    assert.equal(poolMayRunShort(resolvePool({ pool: { mode: "custom", teams: ["NYY", "BOS"] } }), 12, 23, 4), false, "320 for 276");
    assert.equal(poolMayRunShort(resolvePool({}), 64, 40), false);
  });
});

describe("playerPool: poolClubsChanged (audit LS2)", () => {
  it("is the clubs only: the mode or the custom list, never the move rule or grace days", async () => {
    const { poolClubsChanged } = await import("./playerPool");
    const p = (pool: any) => resolvePool({ pool });
    assert.equal(poolClubsChanged(p({ mode: "all" }), p({ mode: "al" })), true);
    assert.equal(poolClubsChanged(p({ mode: "custom", teams: ["NYY", "BOS"] }), p({ mode: "custom", teams: ["NYY", "TB"] })), true);
    assert.equal(poolClubsChanged(p({ mode: "custom", teams: ["BOS", "NYY"] }), p({ mode: "custom", teams: ["NYY", "BOS"] })), false, "the same clubs in another order");
    assert.equal(poolClubsChanged(p({ mode: "al" }), p({ mode: "al", crossLeague: "grace", graceDays: 3 })), false);
  });
});
