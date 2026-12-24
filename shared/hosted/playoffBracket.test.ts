import { test } from "node:test";
import assert from "node:assert/strict";
import { playedRoundText } from "./playoffBracket";
import { bracketNote } from "./playoffBracket";
import { bracketEntrants, bracketLabelText, buildBracket, placeTitle, placeWord, playoffText, podiumOf, roundLabel, playoffTeamsOf, bracketToJson, standingSeed, winnerUnknownLine } from "./playoffBracket";
import type { HistoryMatchups, HistoryStandingRow, HistoryGame } from "./historyShapes";

const row = (teamKey: string, name: string, rank: number, seed: number | null, w: number, l: number): HistoryStandingRow => ({ teamKey, name, franchiseId: teamKey === "t2" ? "f-me" : null, manager: null, rank, wins: w, losses: l, ties: 0, pct: null, pointsFor: null, gamesBack: null, playoffSeed: seed, stats: {} });
const cat = (a: string, b: string, wins: number, losses: number, consolation?: boolean): HistoryGame => ({ a: { teamKey: a, name: a.toUpperCase(), franchiseId: a === "t2" ? "f-me" : null, points: null, stats: {} }, b: { teamKey: b, name: b.toUpperCase(), franchiseId: null, points: null, stats: {} }, ...(consolation != null ? { consolation } : {}), result: { kind: "h2h_categories", wins, losses, ties: 18 - wins - losses, perCategory: [] } });

// A six-team bracket over three weeks: 3v6 and 4v5 first (1 and 2 bye), then 1v4 and 2v3, then the final and a
// third-place game; 7 through 10 play consolation every week. The final order puts the champion (t2, seed 2) first.
const rows = [row("t2", "two", 1, 2, 14, 8), row("t1", "one", 2, 1, 15, 7), row("t3", "three", 3, 3, 13, 9), row("t4", "four", 4, 4, 12, 10), row("t5", "five", 5, 5, 11, 11), row("t6", "six", 6, 6, 10, 12), row("t7", "seven", 7, null, 9, 13), row("t8", "eight", 8, null, 8, 14), row("t9", "nine", 9, null, 7, 15), row("t10", "ten", 10, null, 6, 16)];
const matchups: HistoryMatchups = {
  format: "h2h_categories", categories: [], startWeek: 1, endWeek: 25, playoffStartWeek: 23,
  weeks: [
    { week: 22, start: null, end: null, playoff: false, consolation: false, round: null, games: [cat("t1", "t2", 10, 8)] },
    { week: 23, start: null, end: null, playoff: true, consolation: false, round: 1, games: [cat("t3", "t6", 11, 6), cat("t5", "t4", 9, 8), cat("t7", "t10", 9, 9), cat("t8", "t9", 12, 5)] },
    { week: 24, start: null, end: null, playoff: true, consolation: false, round: 2, games: [cat("t1", "t5", 7, 10), cat("t2", "t3", 12, 5), cat("t7", "t8", 6, 11), cat("t9", "t10", 10, 7)] },
    { week: 25, start: null, end: null, playoff: true, consolation: false, round: 3, games: [cat("t2", "t5", 12, 5), cat("t1", "t3", 4, 13), cat("t8", "t9", 9, 8), cat("t7", "t10", 8, 9)] },
  ],
};

test("playoff bracket: rounds, byes, placement and consolation from the week flag alone; records and results", () => {
  const b = buildBracket(matchups, rows, 6)!;
  assert.deepEqual(b.rounds.map((r) => [r.label, r.weeks, r.games.length, r.byes.map((x) => x.teamKey), r.consolation.length]), [["Quarterfinals", [23], 2, ["t1", "t2"], 2], ["Semifinals", [24], 2, [], 2], ["Championship", [25], 2, [], 2]]);
  const qf = b.rounds[0].games;
  assert.deepEqual(qf.map((g) => [g.a.seed, g.a.name, g.a.score, g.b.seed, g.b.name, g.b.score, g.a.won, g.b.won]), [[3, "T3", "11", 6, "T6", "6", true, false], [5, "T5", "9", 4, "T4", "8", true, false]]);
  const fin = b.rounds[2].games;
  assert.deepEqual(fin.map((g) => [g.kind, g.label, g.a.name, g.b.name, g.a.won]), [["bracket", "Championship", "T2", "T5", true], ["placement", "Third place", "T1", "T3", false]]);
  assert.equal(b.champion, "t2"); assert.equal(b.runnerUp, "t5"); assert.equal(b.teams, 6);
  assert.equal(playoffText(b.lines.get("t2")), "2-0, Champion");
  assert.equal(playoffText(b.lines.get("t5")), "2-1, Runner-up");
  assert.equal(playoffText(b.lines.get("t3")), "2-1, Third place");
  assert.equal(playoffText(b.lines.get("t1")), "0-2, Out in the semifinals");
  assert.equal(playoffText(b.lines.get("t6")), "0-1, Out in the quarterfinals");
  assert.equal(playoffText(b.lines.get("t7")), null, "a consolation team has no playoff line");
  // A game Yahoo flags as consolation stays out of the bracket even between seeded teams.
  const flagged: HistoryMatchups = { ...matchups, weeks: matchups.weeks.map((w) => (w.week === 25 ? { ...w, games: w.games.map((g) => (g.a.teamKey === "t1" ? { ...g, consolation: true } : g)) } : w)) };
  const b2 = buildBracket(flagged, rows, 6)!;
  assert.deepEqual(b2.rounds[2].games.map((g) => g.label), ["Championship"]); assert.equal(b2.rounds[2].consolation.length, 3);
  // No seeds from Yahoo: the top N of the final order seed the bracket.
  const unseeded = rows.map((r) => ({ ...r, playoffSeed: null }));
  const b3 = buildBracket(matchups, unseeded, 6)!;
  assert.deepEqual(b3.rounds[0].byes.map((x) => x.teamKey).sort(), ["t1", "t2"]);
  assert.equal(buildBracket({ ...matchups, weeks: matchups.weeks.filter((w) => !w.playoff) }, rows, 6), null, "no playoff weeks, no bracket");
  assert.deepEqual([0, 1, 2, 3].map((i) => roundLabel(i, 4)), ["Round 1", "Quarterfinals", "Semifinals", "Championship"]);
});

test("playoff bracket: a known field with no seeds starts alive with no seed numbers; real seeds still win", () => {
  const unseeded = rows.map((r) => ({ ...r, playoffSeed: null }));
  const field = ["t1", "t2", "t3", "t4", "t5", "t6", "t3"];
  const b = buildBracket(matchups, unseeded, 4, field)!;
  assert.equal(b.teams, 6, "the field's size, not the league's setting today");
  assert.deepEqual(b.rounds.map((r) => [r.label, r.games.length, r.byes.map((x) => x.teamKey).sort(), r.consolation.length]), [["Quarterfinals", 2, ["t1", "t2"], 2], ["Semifinals", 2, [], 2], ["Championship", 2, [], 2]]);
  assert.deepEqual(b.rounds.flatMap((r) => [...r.games.flatMap((g) => [g.a.seed, g.b.seed]), ...r.byes.map((x) => x.seed)]).filter((x) => x != null), [], "no seed numbers anywhere");
  assert.deepEqual(Array.from(b.lines.values()).map((l) => l.seed), [null, null, null, null, null, null]);
  assert.equal(b.champion, "t2"); assert.equal(playoffText(b.lines.get("t3")), "2-1, Third place");
  // Real seeds from the standings outrank a field.
  const seeded = buildBracket(matchups, rows, 6, ["t1", "t2"])!;
  assert.equal(seeded.teams, 6); assert.equal(seeded.rounds[0].games[0].a.seed, 3);
  // A field of one is no field: the top N of the final order seed the bracket, as before.
  assert.deepEqual(buildBracket(matchups, unseeded, 6, ["t1"])!.rounds[0].games.map((g) => [g.a.seed, g.b.seed]), [[3, 6], [5, 4]]);
});

test("playoff bracket: a two-week round sums the category wins across its weeks", () => {
  const two: HistoryMatchups = { ...matchups, weeks: [
    { week: 24, start: null, end: null, playoff: true, consolation: false, round: 1, games: [cat("t1", "t2", 10, 8)] },
    { week: 25, start: null, end: null, playoff: true, consolation: false, round: 1, games: [cat("t2", "t1", 12, 5)] },
  ] };
  const b = buildBracket(two, rows.slice(0, 2), 2)!;
  assert.equal(b.rounds.length, 1); assert.deepEqual(b.rounds[0].weeks, [24, 25]);
  const g = b.rounds[0].games[0];
  assert.deepEqual([g.a.name, g.a.score, g.b.name, g.b.score, g.b.won], ["T1", "15", "T2", "20", true]);
  assert.equal(b.champion, "t2");
});

test("podium: the final and the third-place game decide it; the final order fills any gap", () => {
  const b = buildBracket(matchups, rows, 6)!;
  const p = podiumOf(b, rows);
  assert.deepEqual([p.first?.teamKey, p.second?.teamKey, p.third?.teamKey], ["t2", "t5", "t3"]);
  // No third-place game: third comes from the final order, never repeating the top two.
  const noThird: HistoryMatchups = { ...matchups, weeks: matchups.weeks.map((w) => (w.week === 25 ? { ...w, games: w.games.filter((g) => g.a.teamKey !== "t1") } : w)) };
  const p2 = podiumOf(buildBracket(noThird, rows, 6), rows);
  assert.deepEqual([p2.first?.teamKey, p2.second?.teamKey, p2.third?.teamKey], ["t2", "t5", "t3"]);
  // No bracket at all: ranks 1, 2 and 3.
  const p3 = podiumOf(null, rows);
  assert.deepEqual([p3.first?.teamKey, p3.second?.teamKey, p3.third?.teamKey], ["t2", "t1", "t3"]);
  assert.deepEqual(podiumOf(null, []), { first: null, second: null, third: null });
});

test("playoffTeamsOf: the league's playoff field, or null when none is set", () => {
  assert.equal(playoffTeamsOf({ playoffs: { teams: 6 } }), 6);
  assert.equal(playoffTeamsOf({ playoffs: { teams: 0 } }), null);
  assert.equal(playoffTeamsOf({ playoffs: {} }), null);
  assert.equal(playoffTeamsOf({}), null);
  assert.equal(playoffTeamsOf(null), null);
  assert.equal(playoffTeamsOf({ playoffs: { teams: "4" } }), 4);
  assert.equal(playoffTeamsOf({ playoffs: { teams: "many" } }), null);
});

test("bracketToJson drops the lines map and survives a JSON round trip", () => {
  const b = buildBracket(matchups, rows, 6)!;
  const j = bracketToJson(b)!;
  assert.deepEqual(Object.keys(j).sort(), ["champion", "rounds", "runnerUp", "teams"]);
  assert.deepEqual(JSON.parse(JSON.stringify(j)), { rounds: b.rounds, teams: b.teams, champion: b.champion, runnerUp: b.runnerUp });
  assert.equal(bracketToJson(null), null);
});

test("standingSeed: the seed the import kept, else the rebuilt bracket's, else null", () => {
  const b = buildBracket(matchups, rows, 6)!;
  assert.equal(standingSeed(rows[0], b), 2, "the import's seed");
  assert.equal(b.lines.get("t3")?.seed, 3);
  assert.equal(standingSeed({ teamKey: "t3", playoffSeed: null }, b), 3, "the bracket's seed when the row keeps none");
  assert.equal(standingSeed({ teamKey: "t3", playoffSeed: 0 }, b), 0, "a kept 0 stays");
  assert.equal(standingSeed({ teamKey: "t7", playoffSeed: null }, b), null, "a team outside the bracket");
  assert.equal(standingSeed({ teamKey: "t3", playoffSeed: null }, null), null, "no bracket");
});

test("place labels: Title Case on screen, the stored and compared values unchanged (Oct 14 2026)", () => {
  // The bracket still stores and compares "Third place"; podiumOf reads it for the third step.
  const b = buildBracket(matchups, rows, 6)!;
  const third = b.rounds[2].games.find((g) => g.kind === "placement")!;
  assert.equal(third.label, "Third place");
  assert.equal(podiumOf(b, rows).third?.teamKey, "t3");
  // Only the display goes through the map.
  assert.equal(bracketLabelText(third.label!), "Third Place");
  assert.equal(bracketLabelText("Fifth place"), "Fifth Place");
  assert.equal(bracketLabelText("Runner-up"), "Runner-Up");
  for (const kept of ["Championship", "Placement", "Final", "Semifinals", "Round 1"]) assert.equal(bracketLabelText(kept), kept);
  // Through the shared titleCase, so a label buildBracket does not emit yet reads in Title Case too.
  assert.equal(bracketLabelText("Seventh-place game"), "Seventh-Place Game");
  assert.equal(bracketLabelText("Round of 16"), "Round of 16");
  assert.deepEqual([3, 5, 10, 11, 12, 13, 21, 22, 23].map(placeTitle), ["Third Place", "Fifth Place", "Tenth Place", "11th Place", "12th Place", "13th Place", "21st Place", "22nd Place", "23rd Place"]);
  assert.equal(placeWord(2), "Second");
});

test("bracketEntrants: who starts the bracket, moved from buildBracket unchanged", () => {
  // playoffBracket.ts at 1543d0c4, buildBracket: the block bracketEntrants replaced, pasted as the parity reference.
  const oldEntrants = (rows: HistoryStandingRow[], playoffTeams?: number | null, field?: readonly string[] | null) => {
    const seeded = rows.filter((r) => r.playoffSeed != null && r.playoffSeed > 0);
    const known = seeded.length >= 2 ? [] : Array.from(new Set(field ?? []));
    const unseededField = known.length >= 2;
    const n = unseededField ? known.length : playoffTeams && playoffTeams >= 2 ? playoffTeams : seeded.length >= 2 ? seeded.length : Math.min(rows.length, 6);
    const seedOf = new Map<string, number>();
    if (seeded.length >= 2) {
      for (const r of seeded) if (r.playoffSeed! <= n) seedOf.set(r.teamKey, r.playoffSeed!);
    } else if (!unseededField) {
      for (const r of [...rows].sort((a, b) => a.rank - b.rank).slice(0, n)) seedOf.set(r.teamKey, r.rank);
    }
    const entrants = unseededField ? known : Array.from(seedOf.keys());
    return { teams: entrants, seeds: seedOf, size: n };
  };
  const plain = (e: { teams: string[]; seeds: Map<string, number>; size: number }) => ({ teams: e.teams, seeds: Array.from(e.seeds), size: e.size });
  const unseeded = rows.map((r) => ({ ...r, playoffSeed: null }));

  // 1. Seeds on two or more rows, capped at N (the league's field today).
  assert.deepEqual(plain(bracketEntrants(rows, 4)), { teams: ["t2", "t1", "t3", "t4"], seeds: [["t2", 2], ["t1", 1], ["t3", 3], ["t4", 4]], size: 4 });
  // 2. A known field of two or more, unseeded (a season built from the archive); a repeated key counts once.
  assert.deepEqual(plain(bracketEntrants(unseeded, 6, ["t3", "t1", "t3", "t7"])), { teams: ["t3", "t1", "t7"], seeds: [], size: 3 });
  // 3. No seeds, no field: the top N of the final order by the league's field.
  assert.deepEqual(plain(bracketEntrants([...unseeded].reverse(), 4, ["t1"])), { teams: ["t2", "t1", "t3", "t4"], seeds: [["t2", 1], ["t1", 2], ["t3", 3], ["t4", 4]], size: 4 });
  // 4. No league field: the seeded count.
  assert.deepEqual(plain(bracketEntrants(rows, null)), { teams: ["t2", "t1", "t3", "t4", "t5", "t6"], seeds: [["t2", 2], ["t1", 1], ["t3", 3], ["t4", 4], ["t5", 5], ["t6", 6]], size: 6 });
  // 5. Nothing else known: up to six by the final order, or every row when there are fewer.
  assert.deepEqual(bracketEntrants(unseeded, 1).teams, ["t2", "t1", "t3", "t4", "t5", "t6"], "a field of one is no field");
  assert.deepEqual(plain(bracketEntrants(unseeded.slice(0, 3), null)), { teams: ["t2", "t1", "t3"], seeds: [["t2", 1], ["t1", 2], ["t3", 3]], size: 3 });

  // Parity with the old block over random seasons.
  let seed = 5;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 500; i++) {
    const n = 1 + Math.floor(rand() * 12);
    const rs = Array.from({ length: n }, (_, k) => row(`t${k + 1}`, `T${k + 1}`, 1 + Math.floor(rand() * n), rand() < 0.5 ? Math.floor(rand() * (n + 2)) : null, 10, 10));
    const field = rand() < 0.5 ? rs.filter(() => rand() < 0.5).map((r) => r.teamKey) : rand() < 0.5 ? null : undefined;
    const teams = rand() < 0.3 ? null : rand() < 0.3 ? undefined : Math.floor(rand() * 10);
    assert.deepEqual(plain(bracketEntrants(rs, teams, field)), plain(oldEntrants(rs, teams, field)), `case ${i}`);
  }
});

const finishRow = (name: string, rank: number) => ({ teamKey: name, name, franchiseId: name, manager: null, rank, wins: 10 - rank, losses: rank, ties: 0, pct: null, pointsFor: null, gamesBack: null, playoffSeed: null, stats: {} });
const FINISH = [finishRow("Rockies", 1), finishRow("Rangers", 2), finishRow("Marlins", 3), finishRow("Nationals", 5)];

test("podium with no bracket: the named champion and runner-up lead, since Fantrax's rank is the regular season", () => {
  const p = podiumOf(null, FINISH, { champion: "rangers ", runnerUp: "Nationals" });
  assert.deepEqual([p.first?.name, p.second?.name, p.third?.name], ["Rangers", "Nationals", "Marlins"]);
});

test("podium: a bracket outranks a named champion, and a season naming nobody keeps the final order", () => {
  const bracket = { champion: "Marlins", runnerUp: "Rockies", lines: new Map() } as any;
  const decided = podiumOf(bracket, FINISH, { champion: "Rangers", runnerUp: "Nationals" });
  assert.deepEqual([decided.first?.name, decided.second?.name], ["Marlins", "Rockies"]);
  assert.equal(podiumOf(null, FINISH, { champion: null, runnerUp: null }).first?.name, "Rockies");
  assert.equal(podiumOf(null, FINISH).first?.name, "Rockies");
  assert.equal(podiumOf(null, FINISH, { champion: "Not In This League", runnerUp: null }).first?.name, "Rockies", "a name no row carries changes nothing");
});

test("podium: playoffs played and the result not in hand, nobody stands on it", () => {
  assert.deepEqual(podiumOf(null, FINISH, { champion: null, runnerUp: null, winnerUnknown: { finalists: ["Rockies", "Rangers"] } }), { first: null, second: null, third: null });
});

test("the line in the podium's place names the final when it is known", () => {
  assert.equal(winnerUnknownLine(2026, ["Philadelphia Phillies", "Toronto Blue Jays"]), "The 2026 final was Philadelphia Phillies vs Toronto Blue Jays. The playoff result did not come over from Fantrax. Run the import again to read it.");
  assert.equal(winnerUnknownLine(2026, null), "The playoff result did not come over from Fantrax. Run the import again to read it.");
});

test("the bracket's caption says what the scores are by the season's scoring (live test, Dec 3 2026)", () => {
  const one = { teams: 6, rounds: [{ weeks: [24] }, { weeks: [25] }] } as any;
  const two = { teams: 4, rounds: [{ weeks: [24, 25] }] } as any;
  assert.equal(bracketNote(one, "h2h_points"), "6 teams made the playoffs. Scores are points scored that week. The tinted team advanced.");
  assert.equal(bracketNote(one, "points"), "6 teams made the playoffs. Scores are points scored that week. The tinted team advanced.");
  assert.equal(bracketNote(one, "h2h_categories"), "6 teams made the playoffs. Scores are categories won that week. The tinted team advanced.");
  assert.equal(bracketNote(two, null), "4 teams made the playoffs. Scores are categories won that week, summed across a two-week round. The tinted team advanced.", "no format: the caption it always had");
  assert.equal(bracketNote(two, "h2h_points"), "4 teams made the playoffs. Scores are points scored that week, summed across a two-week round. The tinted team advanced.");
});

test("a played round over one of its games: its name in the singular and its week or weeks", () => {
  assert.equal(playedRoundText({ label: "Semifinals", weeks: [23] }), "Semifinal, Week 23");
  assert.equal(playedRoundText({ label: "Championship", weeks: [24, 25] }), "Final, Weeks 24 to 25");
  assert.equal(playedRoundText({ label: "Round 1", weeks: [] }), "Round 1");
});
