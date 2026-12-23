import { test } from "node:test";
import assert from "node:assert/strict";
import { awardsState, seasonAwardsFrom, awardHolder, awardRows, archivedSeasonAwards } from "./seasonAwards";

test("awards: nothing is an award before a game is final, Most Points needs points, and a running season only projects its champion", () => {
  const name = new Map([["a", "Aces"], ["b", "Bats"]]);
  const base = { ranked: ["a", "b"], points: new Map([["a", 0], ["b", 0]]), playoffs: {}, name };
  const un = seasonAwardsFrom({ ...base, played: false, leagueState: "predraft" });
  assert.equal(un.state, "unplayed");
  assert.deepEqual([un.awards.champion, un.awards.championName, un.awards.runnerUp, un.awards.bestRecord, un.awards.mostPoints], [null, null, null, null, null], "last season's order or draft position crowns nobody");
  const zeros = seasonAwardsFrom({ ...base, played: true, leagueState: "in_season" });
  assert.equal(zeros.state, "in_progress");
  assert.equal(zeros.awards.champion, "a", "the leader, as a projection");
  assert.equal(zeros.awards.mostPoints, null, "a table of zeros names nobody Most Points");
  const running = seasonAwardsFrom({ ...base, points: new Map([["a", 10], ["b", 30]]), played: true, leagueState: "in_season" });
  assert.deepEqual([running.awards.bestRecord, running.awards.mostPoints, running.awards.mostPointsName], ["a", "b", "Bats"]);
  assert.equal(seasonAwardsFrom({ ...base, played: true, leagueState: "offseason" }).state, "final", "the season stopped running");
  const bracket = seasonAwardsFrom({ ...base, played: true, leagueState: "in_season", playoffs: { champion: "b", runnerUp: "a" } });
  assert.deepEqual([bracket.state, bracket.awards.champion, bracket.awards.runnerUp, bracket.awards.playoffChampion], ["final", "b", "a", true]);
  // A champion the bracket decided stands on its own; the standings marks still need a game.
  const bare = seasonAwardsFrom({ ...base, played: false, leagueState: "in_season", playoffs: { champion: "b" } });
  assert.deepEqual([bare.state, bare.awards.champion, bare.awards.runnerUp, bare.awards.bestRecord], ["final", "b", null, null]);
});

test("awards state: the one played and final rule the prize board and the trophy case read", () => {
  assert.equal(awardsState({ played: false, decided: false, leagueState: "predraft" }), "unplayed", "fresh from rollover");
  assert.equal(awardsState({ played: false, decided: false, leagueState: "offseason" }), "unplayed", "a season that never played is not final");
  assert.equal(awardsState({ played: true, decided: false, leagueState: "in_season" }), "in_progress");
  assert.equal(awardsState({ played: true, decided: false, leagueState: "offseason" }), "final");
  assert.equal(awardsState({ played: false, decided: true, leagueState: "in_season" }), "final", "the bracket decided it");
});

test("award holder: the archived id, else the one current team with the exact name it was won under", () => {
  const teams = [{ id: "f1", name: "Aces" }, { id: "f2", name: "Bats" }];
  assert.equal(awardHolder("f9", "Aces", teams), "f9", "an archived id stands, current or not");
  assert.equal(awardHolder(null, "Aces", teams), "f1", "a renewed league's last season archives the name only");
  assert.equal(awardHolder(null, "aces", teams), null, "the name must match exactly");
  assert.equal(awardHolder(null, "Gone", teams), null);
  assert.equal(awardHolder(null, null, teams), null);
  assert.equal(awardHolder(null, "Aces", [...teams, { id: "f3", name: "Aces" }]), null, "two current teams with the name: nobody can tell which");
});

const AWARDS = {
  champion: "f1", championName: "Aces", runnerUp: "f2", runnerUpName: "Bats", bestRecord: "f2", bestRecordName: "Bats", mostPoints: "f3", mostPointsName: "Cards",
  playoffChampion: true, toiletBowlLoser: "f4", toiletBowlLoserName: "Dogs",
  places: [{ place: 2, franchiseId: "f2", name: "Bats" }, { place: 4, franchiseId: "f4", name: "Dogs" }, { place: 3, franchiseId: "f3", name: "Cards" }, { place: 5, name: "Old Team" }],
};

test("award rows: a decided season, every row in order, placement games from third place on in stored order", () => {
  assert.deepEqual(awardRows(AWARDS, "final"), [
    { key: "champion", label: "Champion", name: "Aces", franchiseId: "f1", note: "Playoffs" },
    { key: "runnerUp", label: "Runner-Up", name: "Bats", franchiseId: "f2", note: "" },
    { key: "bestRecord", label: "Best Record", name: "Bats", franchiseId: "f2", note: "" },
    { key: "mostPoints", label: "Most Points", name: "Cards", franchiseId: "f3", note: "" },
    { key: "place", label: "Fourth Place", name: "Dogs", franchiseId: "f4", note: "Placement games", place: 4 },
    { key: "place", label: "Third Place", name: "Cards", franchiseId: "f3", note: "Placement games", place: 3 },
    { key: "place", label: "Fifth Place", name: "Old Team", franchiseId: null, note: "Placement games", place: 5 },
    { key: "toiletBowl", label: "Toilet Bowl Loser", name: "Dogs", franchiseId: "f4", note: "Toilet bowl" },
  ]);
  assert.equal(awardRows({ ...AWARDS, playoffChampion: false }, "final")[0].note, "First place", "a title the regular season decided");
  assert.deepEqual(awardRows(AWARDS, "unplayed").map((r) => r.label), awardRows(AWARDS, "final").map((r) => r.label), "only a running season reads differently");
});

test("award rows: while the season runs the top two are the standings leaders", () => {
  const rows = awardRows(AWARDS, "in_progress");
  assert.deepEqual(rows.slice(0, 2), [
    { key: "champion", label: "Leader", name: "Aces", franchiseId: "f1", note: "First place so far" },
    { key: "runnerUp", label: "Second Place", name: "Bats", franchiseId: "f2", note: "Second so far" },
  ]);
  assert.deepEqual(rows.slice(2).map((r) => r.label), ["Best Record", "Most Points", "Fourth Place", "Third Place", "Fifth Place", "Toilet Bowl Loser"]);
});

test("award rows: only named awards; nothing for no awards", () => {
  assert.deepEqual(awardRows({ championName: "Old Team", runnerUpName: "", bestRecordName: null, places: "not a list" }, "final"), [
    { key: "champion", label: "Champion", name: "Old Team", franchiseId: null, note: "First place" },
  ]);
  assert.deepEqual(awardRows({}, "in_progress"), []);
  assert.deepEqual(awardRows(null, null), []);
  assert.deepEqual(awardRows(undefined, undefined), []);
});

test("archivedSeasonAwards: an imported row's Best Record and Most Points read again on read; a season played here as stored; no archive, no awards (PR 7c)", () => {
  // Imported before Oct 13: the champion (10-12) was archived Best Record and nobody Most Points.
  const archive = {
    standings: [{ rank: 1, franchiseId: "f1", name: "Champ", line: "10-12" }, { rank: 2, franchiseId: "f2", name: "Top Seed", line: "15-7" }, { rank: 3, franchiseId: null, name: "Scorer", line: "15-7" }],
    awards: { imported: true, source: "yahoo", champion: "f1", championName: "Champ", bestRecord: "f1", bestRecordName: "Champ", mostPoints: null, mostPointsName: null, toiletBowlLoserName: "Last" },
  };
  const detail = { rows: [
    { name: "Champ", wins: 10, losses: 12, ties: 0, pointsFor: 900, playoffSeed: 4 },
    { name: "Top Seed", wins: 15, losses: 7, ties: 0, pointsFor: 1000, playoffSeed: 1 },
    { name: "Scorer", wins: 15, losses: 7, ties: 0, pointsFor: 1100, playoffSeed: 2 },
  ] };
  const patched = archivedSeasonAwards(archive, detail);
  assert.equal(patched.state, "final");
  assert.deepEqual(patched.awards, { ...archive.awards, bestRecord: "f2", bestRecordName: "Top Seed", mostPoints: null, mostPointsName: "Scorer" }, "the record leader, Most Points filled, every other field kept");
  const here = { standings: archive.standings, awards: { champion: "f1", championName: "Champ", bestRecord: "f1", bestRecordName: "Champ", mostPoints: "f2", mostPointsName: "Top Seed" } };
  assert.deepEqual(archivedSeasonAwards(here, detail), { state: "final", awards: here.awards }, "a season played here is read as stored");
  assert.deepEqual(archivedSeasonAwards({ standings: [], awards: null }, null), { state: "final", awards: {} });
  assert.deepEqual(archivedSeasonAwards(null, detail), { state: "unplayed", awards: {} }, "an import still reading the season names nothing");
});

test("Team of the Week's score and column head, moved from RecordBook.tsx", async () => {
  const { teamOfWeekScore, teamOfWeekHeading } = await import("./seasonAwards");
  assert.deepEqual([teamOfWeekScore({ score: 5, of: 10 }), teamOfWeekScore({ score: 140.5, of: null })], ["5 of 10", "140.5"]);
  assert.deepEqual([teamOfWeekHeading([{ of: null }, { of: 10 }]), teamOfWeekHeading([{ of: null }]), teamOfWeekHeading([])], ["Categories Led", "Score", "Score"]);
});
