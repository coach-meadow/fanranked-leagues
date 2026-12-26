import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adjustedResult, adjustmentFields, bracketPlacesWithPodium, rankedWithPodium, adjustmentNote, adjustmentsRefused, applyRotoAdjustments, applyPositionOverrides, awardsWithPodium, commishOverridesKey, OVERRIDE_POSITIONS, playerOverrideChange, playerOverrideFor, playerOverrideNote, playerOverrideProblem, playoffsWithPodium, poolMovesOf, positionOverrideOf, withOverridePositions, podiumNote, podiumOverrideFor, podiumProblem, seasonDecisionNotes, standingsWithPodium, withPodiumDecision, applySeasonPointAdjustments, applyTeamAdjustments, archiveLinesAfter, baseResult, commishOverrides, markAdjustedRows,
  matchupAdjustmentFor, matchupAdjustmentProblem, matchupRecordDelta, overridesRefused, readsWholeSeason, reasonProblem, remapOverrideFranchises, resultAdjustmentNote, seasonAdjustmentNotes, teamAdjustmentDelta, teamAdjustmentProblem, teamAdjustmentsFor, withCommishOverrides,
  type MatchupAdjustment, type PlayerOverride, type PodiumOverride, type PodiumTeam, type TeamAdjustment,
  adjustedMoveCount, applyWaiverOverrides, liveWaiverOverrides, moveCountAdjustment, moveCountChange, moveCounterOptions, moveCountProblem, moveCountsRefused, waiverOverrideChange, waiverOverrideNote, waiverOverrideProblem, waiverSetIds,
  type MoveCountAdjustment, type WaiverDateOverride,
} from "./commishOverrides";
import { matchupRecord, type StandingRow } from "./standings";
import { podiumOf } from "./playoffBracket";
import { archivedPodium, podiumSubline } from "./archivedSeason";
import { awardRows } from "./seasonAwards";
import { playerInLeaguePool } from "./playerPool";

const team = (over: Partial<TeamAdjustment> = {}): TeamAdjustment => ({ id: "t1", kind: "team", season: 2026, franchiseId: "A", teamName: "Aces", field: "wins", amount: 2, unit: "wins", reason: "A forfeit", by: "c", at: "2026-06-01T00:00:00.000Z", ...over });
const game = (over: Partial<MatchupAdjustment> = {}): MatchupAdjustment => ({ id: "m1", kind: "matchup", season: 2026, week: 4, franchiseA: "A", franchiseB: "B", aName: "Aces", bName: "Bees", a: 3, b: -1.5, reason: "Scorer's error", by: "c", at: "2026-06-01T00:00:00.000Z", ...over });
const row = (franchiseId: string, over: Partial<StandingRow> = {}): StandingRow => ({ franchiseId, w: 5, l: 5, t: 0, pct: 0.5, pointsFor: 100, catWins: 40, divW: 0, divL: 0, divT: 0, division: null, ...over });

test("settings: overrides read safely from anything, and an empty set leaves no key behind", () => {
  assert.deepEqual(commishOverrides(null), { adjustments: [], podiums: {}, players: {} });
  assert.deepEqual(commishOverrides({ commishOverrides: { adjustments: "nope", podiums: 3 } }), { adjustments: [], podiums: {}, players: {} });
  const s = withCommishOverrides({ a: 1 }, { adjustments: [team()], podiums: {}, players: {} });
  assert.equal(commishOverrides(s).adjustments.length, 1);
  assert.equal(teamAdjustmentsFor(s, 2026).length, 1);
  assert.equal(teamAdjustmentsFor(s, 2027).length, 0, "an adjustment counts in its own season only");
  assert.deepEqual(withCommishOverrides(s, { adjustments: [], podiums: {}, players: {} }), { a: 1 });
});

test("sandbox: a copy's overrides follow its new team ids", () => {
  const s = withCommishOverrides({}, { adjustments: [team(), game()], podiums: {}, players: {} });
  const out = remapOverrideFranchises(s, new Map([["A", "A2"], ["B", "B2"]]));
  assert.equal((out.adjustments[0] as TeamAdjustment).franchiseId, "A2");
  const m = out.adjustments[1] as MatchupAdjustment;
  assert.deepEqual([m.franchiseA, m.franchiseB], ["A2", "B2"]);
  assert.ok(matchupAdjustmentFor(withCommishOverrides({}, out), 2026, { week: 4, franchiseA: "A2", franchiseB: "B2" }));
  assert.equal(matchupAdjustmentFor(withCommishOverrides({}, out), 2026, { week: 4, franchiseA: "A", franchiseB: "B" }), null);
});

test("fields: each format adjusts what its standings count, in its own words", () => {
  const keys = (f: string) => adjustmentFields(f).map((x) => [x.key, x.label, x.whole]);
  assert.deepEqual(keys("h2h_points"), [["wins", "Wins", true], ["points", "Points For", false]]);
  assert.deepEqual(keys("h2h_categories"), [["wins", "Wins", true], ["points", "Category Wins", true]]);
  assert.deepEqual(keys("points"), [["points", "Points", false]]);
  assert.deepEqual(keys("roto_5x5"), [["points", "Category Standings Points", false]]);
});

test("validation: a reason is required and the number has to fit the format", () => {
  const ok = { field: "wins", amount: 1, reason: "Forfeit" };
  assert.equal(teamAdjustmentProblem(ok, "h2h_points", []), null);
  assert.match(reasonProblem("   ")!, /reason is required/);
  assert.match(reasonProblem("x".repeat(201))!, /200/);
  assert.match(teamAdjustmentProblem({ ...ok, reason: "" }, "h2h_points", [])!, /reason is required/);
  assert.match(teamAdjustmentProblem({ ...ok, field: "wins" }, "points", [])!, /do not count/);
  assert.match(teamAdjustmentProblem({ ...ok, amount: 0 }, "h2h_points", [])!, /not zero/);
  assert.match(teamAdjustmentProblem({ ...ok, amount: 1.5 }, "h2h_points", [])!, /whole/);
  assert.match(teamAdjustmentProblem({ ...ok, amount: "x" }, "h2h_points", [])!, /number/);
  assert.match(teamAdjustmentProblem({ ...ok, amount: 5000 }, "h2h_points", [])!, /1000/);
  assert.equal(teamAdjustmentProblem({ ...ok, field: "points", amount: 1.25 }, "h2h_points", []), null);
  assert.match(teamAdjustmentProblem({ ...ok, field: "points", amount: 1.255 }, "h2h_points", [])!, /two decimal/);
  assert.match(teamAdjustmentProblem({ field: "points", amount: 1, reason: "Forfeit", category: "HR" }, "h2h_points", [])!, /roto/);
  assert.equal(teamAdjustmentProblem({ field: "points", amount: 1, reason: "Forfeit", category: "HR" }, "roto_5x5", ["HR"]), null);
  assert.match(teamAdjustmentProblem({ field: "points", amount: 1, reason: "Forfeit", category: "SB" }, "roto_5x5", ["HR"])!, /categories/);
});

test("validation: a score moves only on a played result, by a number that fits it", () => {
  const pts = { kind: "h2h_points", a: 90, b: 80, winner: "a" };
  const cats = { kind: "h2h_categories", wins: 6, losses: 3, ties: 1 };
  assert.equal(matchupAdjustmentProblem({ a: 1.5, b: 0, reason: "Fix" }, pts), null);
  assert.match(matchupAdjustmentProblem({ a: 0, b: 0, reason: "Fix" }, pts)!, /at least one/);
  assert.match(matchupAdjustmentProblem({ a: 1, reason: "" }, pts)!, /reason/);
  assert.match(matchupAdjustmentProblem({ a: 1, reason: "Fix" }, { kind: "bye" })!, /head-to-head/);
  assert.match(matchupAdjustmentProblem({ a: 1, reason: "Fix" }, null)!, /head-to-head/);
  assert.match(matchupAdjustmentProblem({ a: 0.5, reason: "Fix" }, cats)!, /whole/);
  assert.match(matchupAdjustmentProblem({ a: -7, reason: "Fix" }, cats)!, /fewer than zero/);
  assert.equal(matchupAdjustmentProblem({ a: -6, b: 2, reason: "Fix" }, cats), null);
});

test("adjustedResult: a points score moves, the winner follows, and the original stays beside it", () => {
  const base = { kind: "h2h_points", a: 90, b: 91.5, winner: "b", median: { a: { outcome: "w" } } };
  const out = adjustedResult(base, game({ a: 3, b: -1.5 }));
  assert.deepEqual([out.a, out.b, out.winner], [93, 90, "a"]);
  assert.deepEqual(out.median, base.median, "a team's median game stays as it was");
  assert.deepEqual((out as any).adjusted.base, { a: 90, b: 91.5, winner: "b" });
  assert.deepEqual(baseResult(out), base, "undo gets the same result back");
  assert.deepEqual(adjustedResult(out, game({ a: 3, b: -1.5 })), out, "applying it again changes nothing");
  assert.equal(adjustedResult(base, game({ a: 1.5, b: 0 })).winner, "tie");
});

test("adjustedResult: a category score moves wins and losses; ties and the category lines stay", () => {
  const base = { kind: "h2h_categories", wins: 6, losses: 3, ties: 1, perCategory: [{ cat: "HR" }] };
  const out: any = adjustedResult(base, game({ a: -2, b: 2 }));
  assert.deepEqual([out.wins, out.losses, out.ties], [4, 5, 1]);
  assert.deepEqual(out.perCategory, base.perCategory);
  assert.deepEqual(baseResult(out), base);
  assert.equal(baseResult(null), null);
  assert.deepEqual(adjustedResult({ kind: "bye" }, game()), { kind: "bye" });
});

test("adjustedResult: a changed score drops a tie-break call and a 0-0 mark, and the undo brings them back", () => {
  const adj = { id: "x", a: 1, b: 0, reason: "Scoring error" };
  const called = { kind: "h2h_categories", wins: 5, losses: 5, ties: 0, winner: "b", tiebreak: "points_for" };
  const moved: Record<string, any> = adjustedResult(called, adj);
  assert.equal(moved.tiebreak, undefined);
  assert.equal(moved.winner, undefined);
  assert.deepEqual(matchupRecord(moved, "most_categories"), { w: 1, l: 0, t: 0 });
  assert.deepEqual(baseResult(moved), called);
  assert.deepEqual(matchupRecord(called, "most_categories"), { w: 0, l: 1, t: 0 });

  const points = { kind: "h2h_points", a: 90, b: 90, winner: "b", tiebreak: "highest_seed" };
  const movedPoints: Record<string, any> = adjustedResult(points, adj);
  assert.equal(movedPoints.tiebreak, undefined);
  assert.equal(movedPoints.winner, "a");
  assert.deepEqual(baseResult(movedPoints), points);

  const blank = { kind: "h2h_points", a: 0, b: 0, winner: "tie", notCounted: true };
  const movedBlank: Record<string, any> = adjustedResult(blank, adj);
  assert.equal(movedBlank.notCounted, undefined);
  assert.deepEqual(baseResult(movedBlank), blank);
});

test("matchupRecord: the one reading of a result, in each record mode", () => {
  assert.deepEqual(matchupRecord({ kind: "h2h_points", winner: "a" }, "each_category"), { w: 1, l: 0, t: 0 });
  assert.deepEqual(matchupRecord({ kind: "h2h_points", winner: "b" }, "each_category"), { w: 0, l: 1, t: 0 });
  assert.deepEqual(matchupRecord({ kind: "h2h_points", winner: "tie" }, "most_categories"), { w: 0, l: 0, t: 1 });
  assert.deepEqual(matchupRecord({ kind: "h2h_categories", wins: 6, losses: 3, ties: 1 }, "each_category"), { w: 6, l: 3, t: 1 });
  assert.deepEqual(matchupRecord({ kind: "h2h_categories", wins: 6, losses: 3, ties: 1 }, "most_categories"), { w: 1, l: 0, t: 0 });
  assert.deepEqual(matchupRecord({ kind: "h2h_categories", wins: 3, losses: 6 }, "most_categories"), { w: 0, l: 1, t: 0 });
  assert.deepEqual(matchupRecord({ kind: "h2h_categories", wins: 4, losses: 4 }, "most_categories"), { w: 0, l: 0, t: 1 });
});

test("standings rows: wins and points go on, wins stop at zero, and the row says so", () => {
  const rows = [row("A"), row("B"), row("C", { w: 1 })];
  const list = [team({ amount: 2 }), team({ id: "t2", field: "points", amount: -10.5, unit: "points" }), team({ id: "t3", franchiseId: "C", amount: -3 })];
  const out = applyTeamAdjustments(rows, list, "h2h_points");
  assert.deepEqual([out[0].w, out[0].pointsFor, out[0].catWins], [7, 89.5, 40]);
  assert.deepEqual(out[0].adjusted, { wins: 2, points: -10.5 });
  assert.equal(out[1].adjusted, undefined);
  assert.equal(out[2].w, 0);
  const cats = applyTeamAdjustments([row("A")], [team({ field: "points", amount: 3 })], "h2h_categories");
  assert.deepEqual([cats[0].pointsFor, cats[0].catWins], [103, 43], "the engine counts category wins in both, so an adjustment does too");
  assert.deepEqual(markAdjustedRows([row("A"), row("B")], ["B"]).map((r) => r.adjusted), [undefined, { wins: 0, points: 0 }]);
});

test("season rows: points move, the order follows, and a roto category can be named", () => {
  const out = applySeasonPointAdjustments([{ franchiseId: "A", points: 100 }, { franchiseId: "B", points: 90 }], [team({ franchiseId: "B", field: "points", amount: 15 })]);
  assert.deepEqual(out.map((r) => [r.franchiseId, r.points]), [["B", 105], ["A", 100]]);
  const roto = { categories: { HR: [{ franchiseId: "A", value: 10, points: 2 }, { franchiseId: "B", value: 5, points: 1 }] }, totals: [{ franchiseId: "A", points: 2 }, { franchiseId: "B", points: 1 }] };
  const moved = applyRotoAdjustments(roto, [team({ franchiseId: "B", field: "points", amount: 1.5, category: "HR" })]);
  assert.deepEqual(moved.totals.map((t) => [t.franchiseId, t.points]), [["B", 2.5], ["A", 2]]);
  assert.equal(moved.categories.HR[1].points, 2.5);
  assert.equal(moved.categories.HR[1].value, 5, "the stat itself is untouched");
  assert.equal(applyRotoAdjustments(roto, []), roto);
});

test("a read of part of a season counts no season-long change", () => {
  assert.equal(readsWholeSeason("2026-01-01", "2026-12-31", 2026), true);
  assert.equal(readsWholeSeason("2026-05-04", "2026-05-10", 2026), false);
  assert.equal(readsWholeSeason("2026-01-01", "2026-05-10", 2026), false);
  assert.equal(readsWholeSeason("2025-01-01", "2025-12-31", 2026), false);
});

test("notes: each names the team, the change and the reason, under the team's name today", () => {
  assert.equal(adjustmentNote(team()), "Commissioner adjustment: Aces +2 wins (A forfeit)");
  assert.equal(adjustmentNote(team({ amount: -1 })), "Commissioner adjustment: Aces -1 win (A forfeit)");
  assert.equal(adjustmentNote(team({ field: "points", amount: 5, unit: "standings points", category: "HR" }), () => "New Name"), "Commissioner adjustment: New Name +5 standings points in HR (A forfeit)");
  // Dec 9 2026: a catalog category reads by its short name, never its key.
  assert.equal(adjustmentNote(team({ field: "points", amount: 5, unit: "standings points", category: "KPCT" }), () => "New Name"), "Commissioner adjustment: New Name +5 standings points in K% (A forfeit)");
  assert.equal(adjustmentNote(game()), "Commissioner adjustment: Week 4: Aces +3, Bees -1.5 (Scorer's error)");
  assert.equal(adjustmentNote(game({ b: 0 })), "Commissioner adjustment: Week 4: Aces +3 (Scorer's error)");
  const s = withCommishOverrides({}, { adjustments: [team(), game({ season: 2025 })], podiums: {}, players: {} });
  assert.equal(seasonAdjustmentNotes(s, 2026).length, 1);
  assert.equal(resultAdjustmentNote({ adjusted: { id: "x", a: 2, b: 0, reason: "Fix", base: {} } }, "Aces", "Bees"), "Commissioner adjustment: Aces +2 (Fix)");
  assert.equal(resultAdjustmentNote({}, "Aces", "Bees"), null);
});

test("archive lines: a change moves one team's line and nobody's place", () => {
  const lines = [{ rank: 1, name: "Aces", franchiseId: "A", line: "10-4" }, { rank: 2, name: "Bees", franchiseId: "B", line: "812 pts" }, { rank: 3, name: "Cats", franchiseId: "C", line: "see notes" }];
  assert.deepEqual((archiveLinesAfter(lines, "A", { w: -2, t: 1 }) as any[])[0], { rank: 1, name: "Aces", franchiseId: "A", line: "8-4-1" });
  assert.equal((archiveLinesAfter(lines, "B", { points: 4.5 }) as any[])[1].line, "816.5 pts");
  assert.equal((archiveLinesAfter(lines, "C", { w: 1 }) as any[])[2].line, "see notes", "a line that reads as neither stays");
  assert.equal((archiveLinesAfter(lines, "A", { points: 3 }) as any[])[0].line, "10-4", "points do not move a record");
  assert.equal(archiveLinesAfter(null, "A", { w: 1 }), null);
  assert.deepEqual(teamAdjustmentDelta({ field: "wins", amount: 2 }, "h2h_points"), { w: 2 });
  assert.deepEqual(teamAdjustmentDelta({ field: "points", amount: 2 }, "h2h_points"), {}, "a head-to-head line is a record");
  assert.deepEqual(teamAdjustmentDelta({ field: "points", amount: 2 }, "points"), { points: 2 });
});

test("record delta: a flipped week swaps one win and one loss", () => {
  const was = { kind: "h2h_points", a: 90, b: 91, winner: "b" };
  const d = matchupRecordDelta(was, adjustedResult(was, game({ a: 3, b: 0 })), "each_category");
  assert.deepEqual(d.a, { w: 1, l: -1, t: 0 });
  assert.deepEqual(d.b, { w: -1, l: 1, t: 0 });
});


const pod = (over: Partial<PodiumOverride> = {}): PodiumOverride => ({ season: 2025, first: { teamKey: "B", franchiseId: "B", name: "Bees" }, second: { teamKey: "A", franchiseId: "A", name: "Aces" }, third: { teamKey: "rank:3", franchiseId: null, name: "Cats" }, reason: "Dispute settled", by: "c", at: "2026-01-01T00:00:00.000Z", ...over });
const seasonTeams: PodiumTeam[] = [{ teamKey: "A", franchiseId: "A", name: "Aces" }, { teamKey: "B", franchiseId: "B", name: "Bees" }, { teamKey: "rank:3", franchiseId: null, name: "Cats" }];

test("podium: every place filled, by teams of that season, each once, with a reason", () => {
  const ok = { first: "B", second: "A", third: "rank:3", reason: "Dispute settled" };
  assert.equal(podiumProblem(ok, seasonTeams), null);
  assert.match(podiumProblem({ ...ok, third: null }, seasonTeams)!, /every place/);
  assert.match(podiumProblem({ ...ok, second: "B" }, seasonTeams)!, /one place/);
  assert.match(podiumProblem({ ...ok, first: "Z" }, seasonTeams)!, /played that season/);
  assert.match(podiumProblem({ ...ok, reason: "" }, seasonTeams)!, /reason is required/);
  assert.equal(podiumProblem({ first: "B", second: "A", reason: "Dispute settled" }, seasonTeams.slice(0, 2)), null, "a two-team season has two places");
  assert.match(podiumProblem(ok, [])!, /no teams/);
});

test("podium: the awards carry the decision, and a team cannot hold two places", () => {
  const raw = { champion: "A", championName: "Aces", runnerUp: "B", runnerUpName: "Bees", bestRecord: "A", places: [{ place: 3, franchiseId: "D", name: "Dogs" }, { place: 4, franchiseId: "B", name: "Bees" }, { place: 5, franchiseId: "E", name: "Eels" }] };
  const a = awardsWithPodium(raw, pod());
  assert.deepEqual([a.champion, a.championName, a.runnerUp, a.runnerUpName], ["B", "Bees", "A", "Aces"]);
  assert.equal(a.bestRecord, "A", "the regular season's awards stay");
  assert.deepEqual(a.places.map((p: any) => [p.place, p.name]), [[3, "Cats"], [5, "Eels"]], "third is the decision; Bees leave fourth; Dogs lose third");
  assert.equal(a.podiumDecision.reason, "Dispute settled");
  assert.equal(raw.championName, "Aces", "the archive row itself is not touched");
  const s = withCommishOverrides({}, { adjustments: [], podiums: { 2025: pod() }, players: {} });
  assert.equal((withPodiumDecision({ season: 2025, awards: raw }, s).awards as any).championName, "Bees");
  assert.equal(withPodiumDecision({ season: 2024, awards: raw }, s).awards, raw, "another season reads as it was");
  assert.equal(podiumOverrideFor(s, 2024), null);
  assert.ok(commishOverridesKey(s).includes("2025"));
  assert.deepEqual(remapOverrideFranchises(s, new Map([["A", "A2"]])).podiums, commishOverrides(s).podiums, "a podium names teams as the archive does");
});

test("podium: a decision outranks the bracket and the named champion, and settles a season whose result never came over", () => {
  const row = (teamKey: string, name: string, rank: number) => ({ teamKey, name, rank, franchiseId: teamKey, manager: null, managerId: null, wins: 0, losses: 0, ties: 0, pct: null, pointsFor: null, gamesBack: null, playoffSeed: null, division: null, stats: {} });
  const rows = [row("A", "Aces", 1), row("B", "Bees", 2), row("C", "Cats", 3)];
  const bracket: any = { rounds: [], teams: 2, lines: new Map(), champion: "A", runnerUp: "B" };
  const decided = { first: { teamKey: "C", name: "Cats" }, second: { teamKey: "gone", name: "BEES" }, third: null };
  const p = podiumOf(bracket, rows, null, decided);
  assert.deepEqual([p.first?.teamKey, p.second?.teamKey, p.third], ["C", "B", null], "by key, then by name");
  assert.equal(podiumOf(bracket, rows, null).first?.teamKey, "A", "and without one the bracket decides");
  const st = { champion: null, runnerUp: null, winnerUnknown: { finalists: null }, rows };
  assert.deepEqual(podiumOf(null, rows, st).first, null);
  const settled: any = standingsWithPodium(st, pod());
  assert.equal(settled.champion, "Bees");
  assert.equal("winnerUnknown" in settled, false);
  assert.equal(standingsWithPodium(st, null), st);
  assert.equal(standingsWithPodium(null, pod()), null);
});

test("podium: the league's pages say it was a decision", () => {
  const lines = [{ rank: 1, name: "Aces", franchiseId: "A", line: "10-4" }, { rank: 2, name: "Bees", franchiseId: "B", line: "9-5" }, { rank: 3, name: "Cats", line: "8-6" }];
  const row = { standings: lines, awards: awardsWithPodium({ champion: "A", championName: "Aces" }, pod()) };
  const p = archivedPodium(row);
  assert.deepEqual([p.championName, p.runnerUpName, p.thirdName, p.decided], ["Bees", "Aces", "Cats", true]);
  assert.equal(podiumSubline(p), "9-5 · Commissioner decision");
  assert.equal(archivedPodium({ standings: lines, awards: { champion: "A", championName: "Aces" } }).decided, undefined);
  const notes = Object.fromEntries(awardRows(row.awards, "final").map((r) => [r.key, r.note]));
  assert.equal(notes.champion, "Commissioner decision");
  assert.equal(notes.runnerUp, "Commissioner decision");
  assert.equal(notes.place, "Commissioner decision");
  assert.equal(podiumNote(pod()), "Commissioner decision: Bees champion, Aces second, Cats third (Dispute settled)");
  const s = withCommishOverrides({}, { adjustments: [team({ season: 2025 })], podiums: { 2025: pod() }, players: {} });
  assert.equal(seasonDecisionNotes(s, 2025).length, 2);
  assert.equal(seasonDecisionNotes(s, 2024).length, 0);
});

test("podium: what pays the final finish follows the decision", () => {
  const s = withCommishOverrides({ playoffs: { champion: "A", runnerUp: "B", places: { D: 3, E: 4 } }, dues: { placesPay: "finish" } }, { adjustments: [], podiums: { 2025: pod({ third: { teamKey: "E", franchiseId: "E", name: "Eels" } }) }, players: {} });
  const p = playoffsWithPodium(s, 2025).playoffs;
  assert.deepEqual([p.champion, p.runnerUp, p.places.E], ["B", "A", 3]);
  assert.equal(playoffsWithPodium(s, 2026), s, "another season pays as played");
});


const playerO = (over: Partial<PlayerOverride> = {}): PlayerOverride => ({ playerId: "p1", name: "Sal Stewart", positions: ["1B", "3B"], pool: null, reason: "Played 3B all spring", by: "c", at: "2026-03-01T00:00:00.000Z", ...over });
const withPlayers = (...list: PlayerOverride[]) => withCommishOverrides({}, { adjustments: [], podiums: {}, players: Object.fromEntries(list.map((p) => [p.playerId, p])) });

test("player override: what it needs", () => {
  assert.equal(playerOverrideProblem({ positions: ["1B", "LF"], reason: "A good reason" }), null);
  assert.equal(playerOverrideProblem({ pool: "out", reason: "A good reason" }), null);
  assert.match(playerOverrideProblem({ reason: "A good reason" })!, /positions, his pool status/);
  assert.match(playerOverrideProblem({ positions: [], reason: "A good reason" })!, /at least one/);
  assert.match(playerOverrideProblem({ positions: ["QB"], reason: "A good reason" })!, /not a position/);
  assert.match(playerOverrideProblem({ positions: ["1B", "1B"], reason: "A good reason" })!, /once/);
  assert.match(playerOverrideProblem({ pool: "maybe", reason: "A good reason" })!, /in the pool or out/);
  assert.match(playerOverrideProblem({ pool: "in", reason: "" })!, /reason is required/);
});

test("player override: positions lie over what he earned, on a copy, and only for players asked about", () => {
  const s = withPlayers(playerO(), playerO({ playerId: "p2", positions: null, pool: "in" }), playerO({ playerId: "p3" }));
  const earned = new Map([["p1", ["1B"]], ["p2", ["OF"]]]);
  const out = applyPositionOverrides(earned, s);
  assert.deepEqual(out.get("p1"), ["1B", "3B"]);
  assert.deepEqual(out.get("p2"), ["OF"], "a pool-only override leaves his positions");
  assert.equal(out.has("p3"), false);
  assert.deepEqual(earned.get("p1"), ["1B"], "the map it was given is not changed");
  assert.equal(applyPositionOverrides(earned, {}), earned);
  assert.deepEqual(positionOverrideOf(s, "p1"), ["1B", "3B"]);
  assert.equal(positionOverrideOf(s, "p2"), null);
  assert.equal(positionOverrideOf(null, "p1"), null);
});

test("player override: a row that prints positions is marked, and a shared row is never changed", () => {
  const s = withPlayers(playerO());
  const rows = [{ id: "p1", positions: ["1B"] }, { id: "p9", positions: ["SS"] }];
  const out = withOverridePositions(rows, s, (r) => r.id);
  assert.deepEqual(out[0], { id: "p1", positions: ["1B", "3B"], posOverride: true });
  assert.equal(out[1], rows[1]);
  assert.deepEqual(rows[0].positions, ["1B"]);
  assert.deepEqual(withOverridePositions(rows, {}, (r) => r.id), rows);
});

test("player override: a move into the pool beats his club, a move out beats everything", () => {
  const al = { mode: "al", crossLeague: "keep", graceDays: 14 } as const;
  const s = withPlayers(playerO({ pool: "in", positions: null }), playerO({ playerId: "p2", pool: "out", positions: null }), playerO({ playerId: "p3" }));
  const moves = poolMovesOf(s)!;
  assert.deepEqual([[...moves.in], [...moves.out]], [["p1"], ["p2"]]);
  assert.equal(poolMovesOf(withPlayers(playerO())), null, "a positions-only override moves nobody");
  assert.equal(playerInLeaguePool({ id: "p1", team: "LAD" }, al, moves), true, "an NL player moved into an AL pool");
  assert.equal(playerInLeaguePool({ id: "p2", team: "NYY" }, al, moves), false, "an AL player moved out");
  assert.equal(playerInLeaguePool({ id: "p2", team: "NYY" }, null, moves), false, "out holds in an All of MLB league too");
  assert.equal(playerInLeaguePool({ id: "p9", team: "NYY" }, al, moves), true);
  assert.equal(playerInLeaguePool({ id: "p9", team: "LAD" }, al, moves), false);
  assert.equal(playerInLeaguePool({ id: "p9", team: "LAD" }, al), false);
});

test("player override: the note says it is an override, in plain words", () => {
  assert.equal(playerOverrideChange(playerO()), "Plays 1B, 3B");
  assert.equal(playerOverrideChange(playerO({ positions: null, pool: "out" })), "Out of the pool");
  assert.equal(playerOverrideChange(playerO({ pool: "in" })), "Plays 1B, 3B, in the pool");
  assert.equal(playerOverrideNote(playerO()), "Commissioner override: Plays 1B, 3B in this league (Played 3B all spring)");
  assert.ok(OVERRIDE_POSITIONS.includes("CF"), "a league can split the outfield");
  assert.ok(commishOverridesKey(withPlayers(playerO())).includes("p1"));
  assert.deepEqual(playerOverrideFor(withPlayers(playerO()), "p9"), null);
  assert.deepEqual(remapOverrideFranchises(withPlayers(playerO()), new Map()).players.p1.positions, ["1B", "3B"], "a sandbox copy keeps them: players have no league id");
});

// ── Waiver Dates and Move Counts ──────────────────────────

const HOUR = 3_600_000;
const T0 = Date.parse("2026-06-13T14:00:00Z");
const wdate = (o: Partial<WaiverDateOverride> = {}): WaiverDateOverride => ({ playerId: "p1", name: "Pat One", until: null, was: new Date(T0 + 24 * HOUR).toISOString(), reason: "Cleared early", by: "c", at: new Date(T0).toISOString(), ...o });

test("waiver dates and move counts are kept with the other overrides, and empty ones are left out", () => {
  const s = withCommishOverrides({ a: 1 }, { adjustments: [], podiums: {}, players: {}, waivers: { p1: wdate() }, moveCounts: [] });
  assert.deepEqual(Object.keys((s as any).commishOverrides), ["waivers"]);
  assert.equal(commishOverrides(s).waivers?.p1.reason, "Cleared early");
  assert.equal(commishOverrides({}).moveCounts, undefined, "a league without keeps its shape");
  assert.deepEqual(withCommishOverrides(s, { ...commishOverrides(s), waivers: {} }), { a: 1 });
});

test("a waiver date clears a player, holds one until a time, and a later drop starts the league's own hold again", () => {
  const held = new Map([["p1", T0 + 24 * HOUR], ["p2", T0 + 10 * HOUR]]);
  // Cleared now: he is off waivers.
  assert.equal(applyWaiverOverrides(held, [wdate()], new Map(), T0 + HOUR).has("p1"), false);
  // Held until a later time, and a free agent put on waivers.
  const later = new Date(T0 + 72 * HOUR).toISOString();
  const out = applyWaiverOverrides(held, [wdate({ until: later }), wdate({ playerId: "p3", until: later, was: null })], new Map(), T0 + HOUR);
  assert.equal(out.get("p1"), T0 + 72 * HOUR);
  assert.equal(out.get("p3"), T0 + 72 * HOUR);
  assert.equal(out.get("p2"), T0 + 10 * HOUR, "nobody else moves");
  // An earlier time than his hold: once it passes he is a free agent, though his own hold runs on.
  const early = wdate({ until: new Date(T0 + 2 * HOUR).toISOString() });
  assert.equal(applyWaiverOverrides(held, [early], new Map(), T0 + HOUR).get("p1"), T0 + 2 * HOUR);
  assert.equal(applyWaiverOverrides(held, [early], new Map(), T0 + 3 * HOUR).has("p1"), false);
  assert.equal(liveWaiverOverrides(withCommishOverrides({}, { adjustments: [], podiums: {}, players: {}, waivers: { p1: early } }), T0 + 3 * HOUR).length, 1, "still read while his own hold would hold him");
  assert.equal(liveWaiverOverrides(withCommishOverrides({}, { adjustments: [], podiums: {}, players: {}, waivers: { p1: early } }), T0 + 25 * HOUR).length, 0, "nothing to read once both have passed");
  // A drop after the override is a new stint: the league's hold stands.
  assert.equal(applyWaiverOverrides(held, [wdate()], new Map([["p1", T0 + HOUR]]), T0 + 2 * HOUR).get("p1"), T0 + 24 * HOUR);
  assert.equal(applyWaiverOverrides(held, [wdate()], new Map([["p1", T0 - HOUR]]), T0 + 2 * HOUR).has("p1"), false, "the drop it answered for stays cleared");
});

test("the mark shows only while the commissioner's date is what the league reads", () => {
  const s = withCommishOverrides({}, { adjustments: [], podiums: {}, players: {}, waivers: { p1: wdate(), p3: wdate({ playerId: "p3", until: new Date(T0 + 5 * HOUR).toISOString(), was: null }) } });
  assert.deepEqual([...waiverSetIds(s, new Map([["p3", T0 + 5 * HOUR]]), T0 + HOUR)].sort(), ["p1", "p3"]);
  assert.deepEqual([...waiverSetIds(s, new Map([["p1", T0 + 30 * HOUR], ["p3", T0 + 5 * HOUR]]), T0 + HOUR)], ["p3"], "a new drop of p1 is the league's hold, not the commissioner's");
});

test("what a waiver date refuses", () => {
  const ok = { reason: "Cleared early" };
  assert.match(waiverOverrideProblem({ ...ok, clear: true }, T0, null)!, /not on waivers/);
  assert.equal(waiverOverrideProblem({ ...ok, clear: true }, T0, T0 + HOUR), null);
  assert.match(waiverOverrideProblem({ ...ok, until: "soon" }, T0, null)!, /Pick the date/);
  assert.match(waiverOverrideProblem({ ...ok, until: new Date(T0 - HOUR).toISOString() }, T0, null)!, /from now on/);
  assert.match(waiverOverrideProblem({ ...ok, until: new Date(T0 + 61 * 24 * HOUR).toISOString() }, T0, null)!, /within 60 days/);
  assert.match(waiverOverrideProblem({ until: new Date(T0 + HOUR).toISOString(), reason: "" }, T0, null)!, /reason/);
  assert.equal(waiverOverrideChange({ until: null }), "Free agent now");
  assert.equal(waiverOverrideChange({ until: "2026-06-15T16:00:00Z" }), "On waivers until Mon, Jun 15, 12:00 PM ET");
  assert.equal(waiverOverrideNote(wdate()), "Waivers set by the commissioner: Pat One, free agent now (Cleared early)");
});

const limitsOn = (t: Record<string, number>) => ({ rules: { transactions: t } });

test("a count reads the moves made plus the commissioner's change for that window, never below 0", () => {
  const m = (o: Partial<MoveCountAdjustment>): MoveCountAdjustment => ({ id: "m", franchiseId: "A", teamName: "Aces", counter: "adds", window: "week", period: "2026-06-08", amount: -1, reason: "Bad lock", by: "c", at: "x", ...o });
  const s = withCommishOverrides({}, { adjustments: [], podiums: {}, players: {}, moveCounts: [m({ id: "1" }), m({ id: "2", amount: 2, window: "season", period: "2026" }), m({ id: "3", period: "2026-06-01" }), m({ id: "4", franchiseId: "B" }), m({ id: "5", counter: "claims" })] });
  assert.equal(moveCountAdjustment(s, "A", "adds", "week", "2026-06-08"), -1, "this week's only");
  assert.equal(moveCountAdjustment(s, "A", "adds", "season", 2026), 2);
  assert.equal(moveCountAdjustment(s, "A", "claims", "week", "2026-06-08"), -1);
  assert.equal(adjustedMoveCount(0, -1), 0);
  assert.equal(adjustedMoveCount(3, -1), 2);
  const remapped = remapOverrideFranchises(s, new Map([["A", "A2"]]));
  assert.deepEqual(remapped.moveCounts?.map((x) => x.franchiseId), ["A2", "A2", "A2", "B", "A2"], "a sandbox copy renames the teams");
});

test("what a Move Counts change refuses, and how it reads", () => {
  const options = moveCounterOptions(limitsOn({ weeklyLimit: 3 }));
  const ok = { counter: "adds", window: "week", amount: -1, reason: "Lock bug" };
  assert.equal(moveCountProblem(ok, options, 2), null);
  assert.match(moveCountProblem({ ...ok, window: "season" }, options, 2)!, /does not limit/);
  assert.match(moveCountProblem({ ...ok, amount: 1.5 }, options, 2)!, /whole number/);
  assert.match(moveCountProblem({ ...ok, amount: 0 }, options, 2)!, /whole number/);
  assert.match(moveCountProblem({ ...ok, amount: -3 }, options, 2)!, /at most 2/);
  assert.match(moveCountProblem({ ...ok, amount: 51 }, options, 2)!, /at most 50/);
  assert.match(moveCountProblem({ ...ok, reason: "" }, options, 2)!, /reason/);
  assert.equal(moveCountChange({ counter: "adds", window: "week", amount: -1, teamName: "Aces" }), "Aces: 1 add given back this week");
  assert.equal(moveCountChange({ counter: "claims", window: "season", amount: 2, teamName: "Bees" }, "today"), "Bees: 2 waiver claims counted this season");
  assert.equal(moveCountChange({ counter: "faAdds", window: "week", amount: 1, teamName: "Aces" }, "today"), "Aces: 1 free agent add counted today");
});

test("a decided podium orders the season's finish: the top three first, the rest in played order (LC-04)", () => {
  const t = (id: string | null, name: string): PodiumTeam => ({ teamKey: name, franchiseId: id, name });
  const o = { season: 2027, first: t("d", "D"), second: t("a", "A"), third: null, reason: "Ruling", by: "c", at: "x" } as PodiumOverride;
  assert.deepEqual(rankedWithPodium(["a", "b", "c", "d"], o), ["d", "a", "b", "c"]);
  assert.deepEqual(rankedWithPodium(["a", "b"], null), ["a", "b"]);
  assert.deepEqual(rankedWithPodium(["a", "b", "c", "d"], { ...o, first: t(null, "Imported") }), ["a", "b", "c", "d"], "a place with no team id leaves the played order");
  assert.deepEqual(bracketPlacesWithPodium({ playoffFinish: { a: 1, b: 2, c: 3 }, nonPlayoffPlaces: { d: 1, e: 2 } }, o), { playoffFinish: { d: 1, a: 2, b: 3, c: 4 }, nonPlayoffPlaces: { e: 1 } });
});
