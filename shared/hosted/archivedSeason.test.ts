import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArchiveLine, matchupsFromFinals, playoffFieldOf, standingsFromArchive, archivedDetailKinds, archiveTeamKey, regularSeasonPointsFor, recordText, standingValueText, archivedPodium, podiumSubline, seasonSource, historyFinals, keptStats, franchiseKey, awardLine, seasonKeys, awardKeyOf, reigningChampion, pastSeasonFinals, importedTeamId, importedTeamKeyOf, type PastFinal, finalFlags, titleBracketGame, type ArchiveLine, type SeasonFinal, type ArchivedSeasonRow } from "./archivedSeason";
import type { HistoryGame, HistoryMatchups } from "./historyShapes";
import { buildBracket, podiumOf } from "./playoffBracket";

const NAMES: Record<string, string> = { A: "Aces", B: "Bats", C: "Cards", D: "Dogs" };
const teamOf = (fid: string) => ({ name: NAMES[fid] ?? "Team", manager: fid === "A" ? "Ann" : null });
const cats = (wins: number, losses: number, ties = 0) => ({
  kind: "h2h_categories", wins, losses, ties,
  perCategory: [{ cat: "HR", a: 9, b: 4, winner: "a" }, { cat: "ERA", a: 3.1, b: 2.5, winner: "b" }, { cat: "SB", a: null, b: 2, winner: null }],
  median: { a: { w: 1 } }, penaltyNote: "kept out of the shape",
});

test("archive lines: records and points parse; anything else is unknown", () => {
  assert.deepEqual(parseArchiveLine("10-12"), { kind: "record", wins: 10, losses: 12, ties: 0 });
  assert.deepEqual(parseArchiveLine(" 9-8-1 "), { kind: "record", wins: 9, losses: 8, ties: 1 });
  assert.deepEqual(parseArchiveLine("812 pts"), { kind: "points", points: 812 });
  assert.deepEqual(parseArchiveLine("812.5 pts"), { kind: "points", points: 812.5 });
  assert.equal(parseArchiveLine("812.5"), null, "every archive writer adds pts, so a bare number is not points");
  assert.deepEqual(parseArchiveLine("40 points"), { kind: "points", points: 40 });
  assert.deepEqual(parseArchiveLine("1,204.5 pts"), { kind: "points", points: 1204.5 }, "a pasted sheet's thousands separator");
  assert.deepEqual(parseArchiveLine("12,345,678 pts"), { kind: "points", points: 12345678 });
  assert.equal(parseArchiveLine("12,34 pts"), null, "a comma that is no thousands separator");
  assert.equal(parseArchiveLine("10-12 (3 GB)"), null);
  assert.equal(parseArchiveLine(""), null);
  assert.equal(parseArchiveLine(null), null);
  assert.equal(parseArchiveLine("first place"), null);
  assert.equal(archiveTeamKey("f1", 3), "f1");
  assert.equal(archiveTeamKey(null, 3), "rank:3");
});

test("finals: weeks in order in the imported shape, the bracket flags on each game, side brackets as consolation", () => {
  const rows: SeasonFinal[] = [
    { week: 2, franchiseA: "C", franchiseB: "D", startsOn: "2026-04-06", endsOn: "2026-04-12", result: cats(1, 2) },
    { week: 1, franchiseA: "A", franchiseB: "B", startsOn: "2026-03-26", endsOn: "2026-04-05", result: cats(2, 1) },
    { week: 1, franchiseA: "C", franchiseB: null, startsOn: "2026-03-26", endsOn: "2026-04-05", result: { kind: "bye" } },
    { week: 23, franchiseA: "A", franchiseB: "C", startsOn: "2026-09-14", endsOn: "2026-09-27", result: cats(2, 1), playoffRound: 1, bracket: null },
    { week: 23, franchiseA: "B", franchiseB: "D", startsOn: "2026-09-14", endsOn: "2026-09-27", result: cats(1, 1, 1), playoffRound: 1, bracket: "toilet" },
    { week: 9, franchiseA: "A", franchiseB: "B", result: { kind: "mystery" } },
  ];
  const m = matchupsFromFinals(rows, teamOf)!;
  assert.equal(m.format, "h2h_categories");
  assert.deepEqual(m.categories, ["HR", "ERA", "SB"]);
  assert.deepEqual(m.weeks.map((w) => [w.week, w.start, w.end, w.playoff, w.round, w.consolation, w.games.length]), [[1, "2026-03-26", "2026-04-05", false, null, false, 2], [2, "2026-04-06", "2026-04-12", false, null, false, 1], [23, "2026-09-14", "2026-09-27", true, 1, false, 2]], "an unknown result kind leaves its week out");
  assert.deepEqual([m.startWeek, m.endWeek, m.playoffStartWeek], [1, 23, 23]);
  const g = m.weeks[0].games[0];
  assert.deepEqual(g.a, { teamKey: "A", name: "Aces", franchiseId: "A", manager: "Ann", points: 2, stats: { HR: 9, ERA: 3.1 } });
  assert.deepEqual(g.b, { teamKey: "B", name: "Bats", franchiseId: "B", manager: null, points: 1, stats: { HR: 4, ERA: 2.5, SB: 2 } });
  assert.deepEqual(g.result, { kind: "h2h_categories", wins: 2, losses: 1, ties: 0, perCategory: [{ cat: "HR", a: 9, b: 4, winner: "a" }, { cat: "ERA", a: 3.1, b: 2.5, winner: "b" }, { cat: "SB", a: null, b: 2, winner: null }] }, "only the imported fields");
  assert.deepEqual([g.playoff, g.consolation], [false, false]);
  const bye = m.weeks[0].games[1];
  assert.equal(bye.b, null); assert.deepEqual(bye.result, { kind: "bye" });
  assert.deepEqual(m.weeks[2].games.map((x) => [x.playoff, x.consolation]), [[true, false], [true, true]], "the toilet bowl is a consolation game");
  assert.equal(matchupsFromFinals([], teamOf), null);
});

test("finals: a points league keeps its scores and winner", () => {
  const m = matchupsFromFinals([{ week: 1, franchiseA: "A", franchiseB: "B", result: { kind: "h2h_points", a: 101.5, b: 99, winner: "a", penalties: { a: 0, b: 2 } } }], teamOf)!;
  assert.equal(m.format, "h2h_points"); assert.deepEqual(m.categories, []);
  const g = m.weeks[0].games[0];
  assert.deepEqual(g.result, { kind: "h2h_points", a: 101.5, b: 99, winner: "a" });
  assert.deepEqual([g.a.points, g.b!.points], [101.5, 99]);
  assert.deepEqual(matchupsFromFinals([{ week: 1, franchiseA: "A", franchiseB: "B", result: { kind: "h2h_points", a: 5, b: 5 } }], teamOf)!.weeks[0].games[0].result, { kind: "h2h_points", a: 5, b: 5, winner: "tie" });
});

test("archive standings: records, points tables, the champion from the awards, the championship bracket's teams without seeds", () => {
  const lines = [
    { rank: 2, franchiseId: "B", name: "Bats", line: "9-8-1" },
    { rank: 1, franchiseId: "A", name: "Aces", line: "12-6", manager: "Ann", managerId: "g1" },
    { rank: 3, franchiseId: null, name: "Gone Team", line: "4-14" },
    { rank: 4, franchiseId: "D", name: "  ", line: "1-1" },
  ];
  const st = standingsFromArchive(lines, { championName: "Bats", runnerUpName: "Aces" })!;
  assert.equal(st.format, "h2h_categories");
  assert.deepEqual(st.rows.map((r) => [r.teamKey, r.rank, r.name, r.wins, r.losses, r.ties, r.pointsFor, r.manager, r.playoffSeed]), [["A", 1, "Aces", 12, 6, 0, null, "Ann", null], ["B", 2, "Bats", 9, 8, 1, null, null, null], ["rank:3", 3, "Gone Team", 4, 14, 0, null, null, null]], "a nameless line is dropped");
  assert.deepEqual([st.champion, st.runnerUp, st.playoffs, st.teams, st.categories], ["Bats", "Aces", false, 3, []]);
  assert.equal(st.rows[0].managerId, "g1");
  const roto = standingsFromArchive([{ rank: 1, franchiseId: "A", name: "Aces", line: "62.5 pts" }, { rank: 2, franchiseId: "B", name: "Bats", line: "40 pts" }, { rank: 3, name: "Cards", line: "" }], {})!;
  assert.equal(roto.format, "points", "roto and league points tables read as points");
  assert.deepEqual(roto.rows.map((r) => [r.pointsFor, r.wins]), [[62.5, 0], [40, 0], [null, 0]]);
  assert.equal(standingsFromArchive([], {}), null);
  assert.equal(standingsFromArchive(null, null), null);
  const m = matchupsFromFinals([{ week: 1, franchiseA: "A", franchiseB: "B", result: { kind: "h2h_points", a: 1, b: 2 } }], teamOf);
  assert.equal(standingsFromArchive(lines, {}, { matchups: m })!.format, "h2h_points", "the season's matchups say the format");
  const seeded = standingsFromArchive(lines, {}, { playoffField: ["B", "A", "X", "A"] })!;
  assert.deepEqual(seeded.rows.map((r) => r.playoffSeed), [null, null, null], "the archive keeps no seeds, so no row shows a rebuilt one");
  assert.deepEqual(seeded.playoffField, ["B", "A", "X"], "the bracket's teams ride beside the rows for the bracket");
  assert.equal(standingsFromArchive(lines, {}, { playoffField: ["A"] })!.playoffField, null, "one team is no bracket");
  assert.equal(standingsFromArchive(lines, {})!.playoffField, null);
});

test("a season played here: the bracket and the podium come out of the native rows, even with a division winner seeded above its record", () => {
  // Four teams by record A, B, C, D; D won a division and took the 2 seed. Semis A-D and B-C, D won the final, B took third.
  const rows: SeasonFinal[] = [
    { week: 1, franchiseA: "A", franchiseB: "B", result: cats(2, 1) },
    { week: 1, franchiseA: "C", franchiseB: "D", result: cats(2, 1) },
    { week: 22, franchiseA: "A", franchiseB: "D", result: cats(1, 2), playoffRound: 1 },
    { week: 22, franchiseA: "B", franchiseB: "C", result: cats(2, 1), playoffRound: 1 },
    { week: 23, franchiseA: "D", franchiseB: "B", result: cats(2, 1), playoffRound: 2 },
    { week: 23, franchiseA: "A", franchiseB: "C", result: cats(2, 1), playoffRound: 2, bracket: "place3" },
  ];
  assert.deepEqual(playoffFieldOf(rows), ["A", "D", "B", "C"]);
  const lines = ["A", "B", "C", "D"].map((fid, i) => ({ rank: i + 1, franchiseId: fid, name: NAMES[fid], line: `${10 - i}-${6 + i}` }));
  const m = matchupsFromFinals(rows, teamOf)!;
  const st = standingsFromArchive(lines, { championName: "Dogs" }, { matchups: m, playoffField: playoffFieldOf(rows) })!;
  const bracket = buildBracket(m, st.rows, 4, st.playoffField)!;
  assert.equal(bracket.champion, "D"); assert.equal(bracket.runnerUp, "B");
  assert.deepEqual(bracket.rounds.flatMap((r) => r.games.flatMap((g) => [g.a.seed, g.b.seed])), [null, null, null, null, null, null, null, null], "no rebuilt seed is shown as the real one");
  assert.deepEqual(Array.from(bracket.lines.values()).map((l) => l.seed), [null, null, null, null]);
  const pod = podiumOf(bracket, st.rows);
  assert.deepEqual([pod.first?.name, pod.second?.name, pod.third?.name], ["Dogs", "Bats", "Aces"], "the place3 game decides third");
});

test("a season played here: a division winner below the top four by record still plays in the bracket", () => {
  // Five teams by record A, B, C, D, E; E won a division and took a playoff spot over D. Semis A-E and B-C, E won it all.
  const rows: SeasonFinal[] = [
    { week: 1, franchiseA: "A", franchiseB: "B", result: cats(2, 1) },
    { week: 22, franchiseA: "A", franchiseB: "E", result: cats(1, 2), playoffRound: 1 },
    { week: 22, franchiseA: "B", franchiseB: "C", result: cats(2, 1), playoffRound: 1 },
    { week: 22, franchiseA: "D", franchiseB: null, result: { kind: "bye" }, playoffRound: 1, bracket: "consolation" },
    { week: 23, franchiseA: "E", franchiseB: "B", result: cats(2, 1), playoffRound: 2 },
  ];
  const lines = ["A", "B", "C", "D", "E"].map((fid, i) => ({ rank: i + 1, franchiseId: fid, name: fid, line: `${10 - i}-${6 + i}` }));
  const m = matchupsFromFinals(rows, (fid) => ({ name: fid, manager: null }))!;
  const st = standingsFromArchive(lines, {}, { matchups: m, playoffField: playoffFieldOf(rows) })!;
  assert.deepEqual(st.playoffField, ["A", "E", "B", "C"]);
  const bracket = buildBracket(m, st.rows, 4, st.playoffField)!;
  assert.equal(bracket.teams, 4);
  assert.equal(bracket.champion, "E"); assert.equal(bracket.runnerUp, "B");
  assert.deepEqual(bracket.rounds[0].games.map((g) => [g.kind, g.a.teamKey, g.b.teamKey]), [["bracket", "A", "E"], ["bracket", "B", "C"]]);
  const topFour = buildBracket(m, st.rows, 4)!;
  assert.equal(topFour.champion, null, "without the field the top four by record would leave E's games out of the bracket");
});

test("archive standings: a line that reads as neither keeps its own words; a points total with a thousands separator reads as points", () => {
  const pasted = standingsFromArchive([{ rank: 1, name: "Aces", line: "1,204.5 pts" }, { rank: 2, name: "Bats", line: "998 pts" }], {})!;
  assert.equal(pasted.format, "points");
  assert.deepEqual(pasted.rows.map((r) => [r.pointsFor, r.line]), [[1204.5, undefined], [998, undefined]]);
  const odd = standingsFromArchive([{ rank: 1, name: "Aces", line: "10-12 (3 GB)" }, { rank: 2, name: "Bats", line: " first place " }, { rank: 3, name: "Cards", line: "" }], {})!;
  assert.equal(odd.format, "h2h_categories");
  assert.deepEqual(odd.rows.map((r) => [r.wins, r.losses, r.line]), [[0, 0, "10-12 (3 GB)"], [0, 0, "first place"], [0, 0, undefined]], "the raw text rides on the row; an empty line keeps none");
  assert.deepEqual(odd.rows.map((r) => standingValueText(r, false, String)), ["10-12 (3 GB)", "first place", "0-0"], "the table shows the archive's words, not 0-0");
});

test("archive standings: a head-to-head points season takes each team's points for from its regular-season games", () => {
  const finals: SeasonFinal[] = [
    { week: 1, franchiseA: "A", franchiseB: "B", result: { kind: "h2h_points", a: 101.5, b: 99, winner: "a" } },
    { week: 1, franchiseA: "C", franchiseB: null, result: { kind: "bye" } },
    { week: 2, franchiseA: "B", franchiseB: "C", result: { kind: "h2h_points", a: 120, b: 80.25, winner: "a" } },
    { week: 22, franchiseA: "A", franchiseB: "B", result: { kind: "h2h_points", a: 150, b: 140, winner: "a" }, playoffRound: 1 },
  ];
  const m = matchupsFromFinals(finals, teamOf)!;
  assert.deepEqual(Array.from(regularSeasonPointsFor(m).entries()), [["A", 101.5], ["B", 219], ["C", 80.25]], "no playoff game, no bye");
  const lines = [{ rank: 1, franchiseId: "B", name: "Bats", line: "1-1" }, { rank: 2, franchiseId: "A", name: "Aces", line: "1-0" }, { rank: 3, franchiseId: "C", name: "Cards", line: "0-1" }, { rank: 4, franchiseId: null, name: "Gone", line: "0-0" }];
  const st = standingsFromArchive(lines, {}, { matchups: m })!;
  assert.equal(st.format, "h2h_points");
  assert.deepEqual(st.rows.map((r) => [r.name, r.wins, r.losses, r.pointsFor]), [["Bats", 1, 1, 219], ["Aces", 1, 0, 101.5], ["Cards", 0, 1, 80.25], ["Gone", 0, 0, null]]);
  assert.deepEqual(st.rows.map((r) => standingValueText(r, true, String)), ["219", "101.5", "80.25", "-"], "the sheet's Points column");
  // Only playoff games stamped: no team has points for, so the season reads by its records.
  const playoffsOnly = matchupsFromFinals(finals.filter((f) => f.playoffRound != null), teamOf)!;
  const byRecord = standingsFromArchive(lines, {}, { matchups: playoffsOnly })!;
  assert.equal(byRecord.format, "h2h_categories");
  assert.deepEqual(byRecord.rows.map((r) => standingValueText(r, false, String)), ["1-1", "1-0", "0-1", "0-0"]);
});

test("standing value text: points when known, else the archive's words, else the record", () => {
  const base = { teamKey: "A", name: "Aces", franchiseId: "A", manager: null, rank: 1, wins: 9, losses: 8, ties: 1, pct: null, pointsFor: 812.5, gamesBack: null, playoffSeed: null, stats: {} };
  assert.equal(recordText(base), "9-8-1"); assert.equal(recordText({ wins: 3, losses: 4, ties: 0 }), "3-4");
  assert.equal(standingValueText(base, true, (v) => `${v} pts`), "812.5 pts");
  assert.equal(standingValueText(base, false, String), "9-8-1");
  assert.equal(standingValueText({ ...base, pointsFor: null }, true, String), "-");
  assert.equal(standingValueText({ ...base, pointsFor: null, line: "first" }, true, String), "first");
  assert.equal(standingValueText({ ...base, line: "first" }, false, String), "first");
  assert.equal(standingValueText({ ...base, pointsFor: Number.NaN }, true, String), "-");
});

test("detail kinds: the import's, plus what the archive and the league's own finals add", () => {
  assert.deepEqual(archivedDetailKinds([], { archiveLines: 10, finals: true }), ["standings", "matchups"], "a season played here");
  assert.deepEqual(archivedDetailKinds([], { archiveLines: 10, finals: false }), ["standings"], "a CSV or standings-only season");
  assert.deepEqual(archivedDetailKinds([], { archiveLines: 0, finals: false }), [], "nothing to show");
  const full = ["standings", "matchups", "draft", "transactions", "rosters"] as const;
  assert.deepEqual(archivedDetailKinds(full, { archiveLines: 10, finals: true }), [...full], "an imported season stays as it was");
  assert.deepEqual(archivedDetailKinds(["standings", "draft"], { archiveLines: 10, finals: true }), ["standings", "draft", "matchups"]);
});

// ── The Season History finish (archivedPodium) ───────────────────────────────

const lines3 = [
  { rank: 1, franchiseId: "A", name: "Aces", manager: "Ann", line: "10-2" },
  { rank: 2, franchiseId: "B", name: "Bats", manager: null, line: "8-4" },
  { rank: 3, franchiseId: "C", name: "Cards", line: "6-6" },
];

test("archivedPodium: a champion named by id reads its line; runner-up and third follow the order", () => {
  assert.deepEqual(archivedPodium({ standings: lines3, awards: { champion: "A", championName: "Aces" } }), {
    championName: "Aces", championFranchiseId: "A", manager: "Ann", line: "10-2", runnerUpName: "Bats", thirdName: "Cards", toiletBowlName: null,
  });
  // The champion's line is found by id even when it is not first.
  assert.deepEqual(archivedPodium({ standings: lines3, awards: { champion: "B" } }).line, "8-4");
  assert.equal(archivedPodium({ standings: lines3, awards: { champion: "B" } }).championName, "Bats", "a champion named by id only reads its line's name");
});

test("archivedPodium: a champion named by name only", () => {
  const p = archivedPodium({ standings: lines3, awards: { championName: "Cards", runnerUpName: "Aces" } });
  assert.deepEqual([p.championName, p.championFranchiseId, p.manager, p.line, p.runnerUpName, p.thirdName], ["Cards", "C", null, "6-6", "Aces", "Cards"]);
});

test("archivedPodium: an unnamed champion reads none; runner-up and third only from the awards", () => {
  assert.deepEqual(archivedPodium({ standings: lines3, awards: {} }), { championName: null, championFranchiseId: null, manager: null, line: null, runnerUpName: null, thirdName: null, toiletBowlName: null });
  assert.equal(archivedPodium({ standings: lines3, awards: { runnerUpName: "Bats" } }).runnerUpName, "Bats");
  assert.equal(archivedPodium({ standings: lines3, awards: { places: [{ place: "3", name: "Dogs" }] } }).thirdName, "Dogs");
  assert.equal(archivedPodium({ standings: lines3, awards: null }).championName, null);
  assert.equal(archivedPodium({ standings: "not lines", awards: { championName: "Aces" } }).championName, "Aces", "standings that are not a list read as none");
});

test("archivedPodium: places[3] wins over the third line; the toilet bowl; an empty champion name is kept", () => {
  assert.equal(archivedPodium({ standings: lines3, awards: { champion: "A", places: [{ place: 1, name: "Aces" }, { place: 3, franchiseId: "Z", name: "Zebras" }] } }).thirdName, "Zebras");
  assert.equal(archivedPodium({ standings: lines3, awards: { champion: "A", toiletBowlLoserName: "Cards" } }).toiletBowlName, "Cards");
  const empty = archivedPodium({ standings: lines3, awards: { champion: "A", championName: "" } });
  assert.equal(empty.championName, "", "?? keeps an empty string");
  assert.equal(empty.championFranchiseId, "A");
});

test("archivedPodium: a renewed archive (no franchise ids) and a fun league's closed season", () => {
  const renewed = lines3.map((l) => ({ ...l, franchiseId: null }));
  const r = archivedPodium({ standings: renewed, awards: { champion: null, championName: "Aces", runnerUp: null, runnerUpName: "Bats", places: [{ place: 3, franchiseId: null, name: "Cards" }] } });
  assert.deepEqual([r.championName, r.championFranchiseId, r.manager, r.line, r.runnerUpName, r.thirdName], ["Aces", null, "Ann", "10-2", "Bats", "Cards"]);
  const closed = archivedPodium({ standings: [{ rank: 1, franchiseId: "B", name: "Bats", line: "812 pts" }, { rank: 2, franchiseId: "A", name: "Aces", line: "790 pts" }], awards: { champion: "B", championName: "Bats", runnerUp: "A", runnerUpName: "Aces", closedBy: "commissioner" } as any });
  assert.deepEqual([closed.championName, closed.line, closed.runnerUpName, closed.thirdName], ["Bats", "812 pts", "Aces", null]);
});

test("podiumSubline: the manager and the line the archive names, joined", () => {
  assert.equal(podiumSubline({ manager: "Jamie", line: "80-50-10" }), "Jamie · 80-50-10");
  assert.equal(podiumSubline({ manager: null, line: "9-3" }), "9-3");
  assert.equal(podiumSubline({ manager: "Pat", line: null }), "Pat");
  assert.equal(podiumSubline({ manager: null, line: null }), "");
});

test("archivedPodium gives the Season History table the cells it drew before", () => {
  // The table's own rules before they moved (RolloverPanel HistoryPanel, Oct 14 2026), kept here as the oracle.
  const before = (s: any) => {
    const named = !!(s.awards?.champion || s.awards?.championName);
    const c = s.inProgress ? null : named ? s.standings.find((r: any) => r.franchiseId && r.franchiseId === s.awards?.champion) ?? s.standings.find((r: any) => r.name === s.awards?.championName) ?? null : null;
    const at = (i: number) => (named ? s.standings[i] : null);
    const placed = (place: number) => (Array.isArray(s.awards?.places) ? s.awards.places.find((p: any) => Number(p.place) === place) : null);
    return {
      champion: s.inProgress ? "In progress" : s.awards?.championName ?? c?.name ?? "No champion", mine: !!(c?.franchiseId && c.franchiseId === "A"),
      manager: c?.manager ?? "-", record: c?.line ?? "-",
      runnerUp: s.inProgress ? "-" : s.awards?.runnerUpName ?? at(1)?.name ?? "-", third: s.inProgress ? "-" : placed(3)?.name ?? at(2)?.name ?? "-",
      toilet: s.inProgress ? "-" : s.awards?.toiletBowlLoserName ?? "-",
    };
  };
  const after = (s: ArchivedSeasonRow & { inProgress?: boolean }) => {
    const p = archivedPodium(s);
    return {
      champion: s.inProgress ? "In progress" : p.championName ?? "No champion", mine: !!(!s.inProgress && p.championFranchiseId && p.championFranchiseId === "A"),
      manager: (s.inProgress ? null : p.manager) ?? "-", record: (s.inProgress ? null : p.line) ?? "-",
      runnerUp: s.inProgress ? "-" : p.runnerUpName ?? "-", third: s.inProgress ? "-" : p.thirdName ?? "-", toilet: s.inProgress ? "-" : p.toiletBowlName ?? "-",
    };
  };
  const fixtures: [string, ArchivedSeasonRow & { inProgress?: boolean }, ReturnType<typeof after>][] = [
    ["named by id", { standings: lines3, awards: { champion: "A", championName: "Aces", toiletBowlLoserName: "Cards" } }, { champion: "Aces", mine: true, manager: "Ann", record: "10-2", runnerUp: "Bats", third: "Cards", toilet: "Cards" }],
    ["named by name", { standings: lines3, awards: { championName: "Bats" } }, { champion: "Bats", mine: false, manager: "-", record: "8-4", runnerUp: "Bats", third: "Cards", toilet: "-" }],
    ["unnamed", { standings: lines3, awards: {} }, { champion: "No champion", mine: false, manager: "-", record: "-", runnerUp: "-", third: "-", toilet: "-" }],
    ["placement third", { standings: lines3, awards: { champion: "A", runnerUpName: "Cards", places: [{ place: 3, name: "Bats" }] } }, { champion: "Aces", mine: true, manager: "Ann", record: "10-2", runnerUp: "Cards", third: "Bats", toilet: "-" }],
    ["renewed", { standings: lines3.map((l) => ({ ...l, franchiseId: null })), awards: { champion: null, championName: "Aces" } }, { champion: "Aces", mine: false, manager: "Ann", record: "10-2", runnerUp: "Bats", third: "Cards", toilet: "-" }],
    ["in progress", { standings: [], awards: {}, inProgress: true }, { champion: "In progress", mine: false, manager: "-", record: "-", runnerUp: "-", third: "-", toilet: "-" }],
  ];
  for (const [name, s, want] of fixtures) {
    assert.deepEqual(after(s), want, name);
    assert.deepEqual(before(s), want, `${name}: the old rules agree`);
  }
});

test("seasonSource: an import's provider, played here, a history-only season, or nothing", () => {
  const imported = (source: string) => seasonSource({ awards: { imported: true, source } }, null);
  assert.deepEqual(["yahoo", "fantrax", "espn", "csv", "Some Site"].map(imported), ["yahoo", "fantrax", "espn", "pasted", "pasted"]);
  assert.equal(seasonSource({ awards: { champion: "A", closedBy: "commissioner" } as any }, "yahoo"), "here", "an archive no import wrote was played here");
  assert.equal(seasonSource({ awards: null }, null), "here");
  assert.equal(seasonSource({ awards: { imported: true, source: null } }, null), "pasted");
  assert.equal(seasonSource(null, "fantrax"), "fantrax");
  assert.equal(seasonSource(null, "sheet"), "pasted");
  assert.equal(seasonSource(null, null), null);
  assert.equal(seasonSource(null, ""), null);
});

// ── historyFinals: imported matchups to finals rows (moved from yahooFullImport.importedFinals, PR 7a) ──

/** importedFinals' loop body as it stood before the move (server/hosted/yahooFullImport.ts), pasted verbatim. */
function oldRows(data: unknown, season: number | string, keepStats: readonly string[] | undefined) {
  const oldKept = (stats: Record<string, number>, keep: readonly string[] | undefined): Record<string, number> => {
    if (!keep) return stats;
    const out: Record<string, number> = {};
    for (const k of keep) if (Object.prototype.hasOwnProperty.call(stats, k)) out[k] = stats[k];
    return out;
  };
  const names = new Map<string, string>();
  const rows: Record<string, unknown>[] = [];
  const r = { season, data };
  const opts = { keepStats };
  const m = r.data as HistoryMatchups;
  for (const w of m?.weeks ?? []) for (const g of w.games ?? []) {
    if (!g.b || g.result.kind === "bye") continue;
    const idOf = (t: HistoryGame["a"]) => { const id = t.franchiseId ?? `yh:${t.teamKey}`; if (!t.franchiseId) names.set(id, t.name); return id; };
    rows.push({ franchiseA: idOf(g.a), franchiseB: idOf(g.b), week: w.week, seasonYear: Number(r.season), status: "final", result: g.result, playoffRound: w.round, bracket: w.consolation ? "consolation" : null, statsA: oldKept(g.a.stats ?? {}, opts.keepStats), statsB: oldKept(g.b.stats ?? {}, opts.keepStats) });
  }
  return { rows, names };
}

const CATS_2025 = ["R", "HR", "SB", "AVG", "K_P", "ERA"];
const T2025: Record<string, { name: string; franchiseId: string | null }> = {
  t1: { name: "Ballpark Franks", franchiseId: "f1" }, t2: { name: "Dingers Inc", franchiseId: "f2" }, t3: { name: "Southpaw Society", franchiseId: "f3" },
  t4: { name: "The Long Relief Corps of Greater Springfield", franchiseId: "f4" }, t5: { name: "Bullpen Mafia", franchiseId: "f5" }, t6: { name: "Old Name Team", franchiseId: null },
};
const side = (k: string, stats: Record<string, number>, name?: string) => ({ teamKey: k, ...T2025[k], ...(name ? { name } : {}), points: null, stats });
const statsOf = (i: number) => ({ R: 40 + i, HR: 12 + i, SB: 3 + i, AVG: 0.25 + i / 1000, K_P: 60 + i, ERA: 3.5 + i / 10, H: 50 + i, AB: 200 + i, ER: 20 + i, IP: 55 + i });
const catGame2025 = (a: string, b: string, wins: number, losses: number, i: number, bName?: string): HistoryGame => ({
  a: side(a, statsOf(i)), b: side(b, statsOf(i + 1), bName),
  result: { kind: "h2h_categories", wins, losses, ties: CATS_2025.length - wins - losses, perCategory: CATS_2025.map((cat, j) => ({ cat, a: j, b: j + 1, winner: j < wins ? "a" : j < wins + losses ? "b" : "tie" })) },
});
/** A 2025 head-to-head categories season shaped like the import: linked teams and an unlinked one (renamed mid-season),
 *  a playoff week, a consolation week, a bye, and a one-sided game. */
const MATCHUPS_2025: HistoryMatchups = {
  format: "h2h_categories", categories: CATS_2025, startWeek: 1, endWeek: 5, playoffStartWeek: 4,
  weeks: [
    { week: 1, start: "2025-05-01", end: "2025-05-07", playoff: false, consolation: false, round: null, games: [catGame2025("t1", "t2", 4, 2, 1), catGame2025("t3", "t4", 3, 3, 2), catGame2025("t5", "t6", 2, 3, 3)] },
    { week: 2, start: "2025-05-08", end: "2025-05-14", playoff: false, consolation: false, round: null, games: [catGame2025("t1", "t3", 5, 1, 4), catGame2025("t2", "t5", 3, 2, 5), catGame2025("t4", "t6", 4, 1, 6, "Old Name Team II")] },
    { week: 3, start: "2025-05-15", end: "2025-05-21", playoff: false, consolation: false, round: null, games: [
      catGame2025("t6", "t2", 0, 6, 7),
      { a: side("t3", {}), b: null, result: { kind: "bye" } },
      { a: side("t5", statsOf(8)), b: null, result: { kind: "h2h_categories", wins: 6, losses: 0, ties: 0, perCategory: [] } },
      { a: side("t1", {}), b: side("t4", {}), result: { kind: "bye" } },
    ] },
    { week: 4, start: "2025-05-22", end: "2025-05-28", playoff: true, consolation: false, round: 1, games: [catGame2025("t1", "t4", 4, 1, 9), catGame2025("t2", "t3", 3, 2, 10)] },
    { week: 5, start: null, end: null, playoff: true, consolation: true, round: 2, games: [catGame2025("t5", "t6", 2, 4, 11)] },
  ],
};

test("historyFinals gives the rows importedFinals' loop gave, with and without a stat keep-list", () => {
  for (const keep of [undefined, ["H", "AB", "ER", "IP"], [] as string[]]) {
    const was = oldRows(MATCHUPS_2025, "2025", keep);
    const now = historyFinals(MATCHUPS_2025, 2025, { keepStats: keep });
    // League History PR 9b: every row gains gameFlag (false here: the fixture's games carry no flag of their own), and
    // nothing else moves for a week whose round is named and whose games carry no flags.
    assert.deepEqual(now.rows.map(({ gameFlag, ...r }) => r), was.rows, JSON.stringify(keep));
    assert.ok(now.rows.every((r) => r.gameFlag === false));
    const unlinked = new Map(Array.from(now.teams).filter(([, t]) => !t.linked).map(([id, t]) => [id, t.name]));
    assert.deepEqual(Array.from(unlinked), Array.from(was.names), "the unlinked names, in the same order, last name seen");
  }
  assert.equal(historyFinals(MATCHUPS_2025, 2025).rows.length, 10, "the two byes and the one-sided game drop out");
  assert.deepEqual(historyFinals(MATCHUPS_2025, 2025).teams.get("yh:t6"), { name: "Old Name Team", linked: false }, "the name it last played under");
  assert.deepEqual(historyFinals(MATCHUPS_2025, 2025).teams.get("f1"), { name: "Ballpark Franks", linked: true });
});

// ── An imported playoff game keeps its own flags (League History PR 9b) ──

const flagGame = (a: string, b: string, flags: { playoff?: boolean; consolation?: boolean }): HistoryGame => ({ ...catGame2025(a, b, 4, 2, 1), ...flags });

test("historyFinals: a mixed playoff week reads each game's own consolation flag", () => {
  const m: HistoryMatchups = { ...MATCHUPS_2025, weeks: [
    { week: 4, start: null, end: null, playoff: true, consolation: false, round: 1, games: [flagGame("t1", "t2", { playoff: true, consolation: false }), flagGame("t5", "t6", { playoff: true, consolation: true })] },
  ] };
  assert.deepEqual(historyFinals(m, 2025).rows.map((r) => [r.franchiseA, r.playoffRound, r.bracket, r.gameFlag]), [["f1", 1, null, true], ["f5", 1, "consolation", true]]);
});

test("historyFinals: an old-shape week with no game flags reads the week's", () => {
  const m: HistoryMatchups = { ...MATCHUPS_2025, weeks: [
    { week: 5, start: null, end: null, playoff: true, consolation: true, round: 2, games: [catGame2025("t5", "t6", 2, 4, 11)] },
  ] };
  assert.deepEqual(historyFinals(m, 2025).rows.map((r) => [r.playoffRound, r.bracket, r.gameFlag]), [[2, "consolation", false]]);
});

test("historyFinals: a playoff week with no round reads round 0; a regular week reads null", () => {
  const m: HistoryMatchups = { ...MATCHUPS_2025, weeks: [
    { week: 1, start: null, end: null, playoff: false, consolation: false, round: null, games: [catGame2025("t1", "t2", 4, 2, 1)] },
    { week: 2, start: null, end: null, playoff: true, consolation: false, round: null, games: [catGame2025("t1", "t3", 4, 2, 2)] },
    { week: 3, start: null, end: null, playoff: false, consolation: false, round: null, games: [flagGame("t3", "t4", { playoff: true })] },
  ] };
  assert.deepEqual(historyFinals(m, 2025).rows.map((r) => [r.week, r.playoffRound, r.bracket]), [[1, null, null], [2, 0, null], [3, 0, null]], "a game's own playoff flag counts too");
});

test("historyFinals: no matchups, no rows", () => {
  for (const m of [null, undefined, { ...MATCHUPS_2025, weeks: [] }]) {
    assert.deepEqual(historyFinals(m, 2025), { rows: [], teams: new Map() });
    assert.deepEqual(historyFinals(m, 2025).rows, oldRows(m, 2025, undefined).rows);
  }
});

test("keptStats keeps only the listed keys that are present; every key without a list", () => {
  const stats = { H: 3, AB: 4, HR: 1 };
  assert.equal(keptStats(stats, undefined), stats);
  assert.deepEqual(keptStats(stats, ["H", "AB", "IP"]), { H: 3, AB: 4 });
  assert.deepEqual(keptStats(stats, []), {});
});

// ── Who a past team is (League History PR 9a): franchiseKey, awardLine, seasonKeys ──
const NOW = [{ id: "A", name: "Aces" }, { id: "B", name: "Bats" }, { id: "X", name: "Twins" }, { id: "Y", name: "Twins" }];

test("franchiseKey: one key per rule, in order", () => {
  assert.equal(franchiseKey({ franchiseId: "A", name: "Old Aces", managerId: "G1" }, NOW), "A", "1: a current id");
  assert.equal(franchiseKey({ franchiseId: null, name: "Bats", manager: "Bob", managerId: "G2" }, NOW), "B", "2: no id, a name exactly one current team carries");
  assert.equal(franchiseKey({ name: "Twins" }, NOW), "t:twins", "2 does not apply: two current teams share the name");
  assert.equal(franchiseKey({ name: "bats" }, NOW), "t:bats", "2 is awardHolder's exact-name rule");
  assert.equal(franchiseKey({ franchiseId: "GONE", name: "Aces", managerId: "G1" }, NOW), "f:GONE", "3: an id no current franchise holds, before a guid or a current name");
  assert.equal(franchiseKey({ name: "Bombers", manager: "Gus", managerId: "G1" }, NOW), "g:G1", "4: the provider's manager id");
  assert.equal(franchiseKey({ name: "Bombers", manager: "Gus" }, NOW), "m:gus", "5: the manager");
  assert.equal(franchiseKey({ name: "Bombers" }, NOW), "t:bombers", "5: the team name");
  assert.equal(franchiseKey({}, NOW), null, "nothing");
  assert.equal(franchiseKey({ franchiseId: "", name: " ", manager: "  ", managerId: " " }, NOW), null, "blanks are nothing");
});

test("franchiseKey: case and whitespace give one key", () => {
  assert.equal(franchiseKey({ name: "One", manager: "  Bob " }, NOW), franchiseKey({ name: "Two", manager: "bob" }, NOW));
  assert.equal(franchiseKey({ name: "One", manager: "  Bob " }, NOW), "m:bob");
  assert.equal(franchiseKey({ name: "  Old Club " }, NOW), franchiseKey({ name: "old club" }, NOW));
  assert.equal(franchiseKey({ name: "x", managerId: " G1 " }, NOW), "g:G1");
});

test("awardLine is archivedPodium's old champion find, moved verbatim", () => {
  // archivedSeason.ts at 1543d0c4, archivedPodium: the expression awardLine replaced.
  const oldFind = (lines: { franchiseId?: string | null; name?: string | null }[], awards: { champion?: string | null; championName?: string | null } | undefined) =>
    lines.find((r) => r.franchiseId && r.franchiseId === awards?.champion) ?? lines.find((r) => r.name === awards?.championName) ?? null;
  const lines = [{ rank: 1, franchiseId: "A", name: "Bats" }, { rank: 2, franchiseId: null, name: "Aces" }, { rank: 3, franchiseId: "C", name: "Cards" }];
  const nameless = [{ rank: 1, franchiseId: "A", name: "Aces" }, { rank: 2, franchiseId: null } as { rank: number; franchiseId: null; name?: string }];
  const cases: [string, typeof lines | typeof nameless, { champion?: string | null; championName?: string | null }][] = [
    ["id match beats a name match", lines, { champion: "A", championName: "Aces" }],
    ["id match", lines, { champion: "C" }],
    ["name match", lines, { champion: null, championName: "Aces" }],
    ["a gone id falls to the name", lines, { champion: "GONE", championName: "Cards" }],
    ["neither", lines, { champion: "GONE", championName: "Nobody" }],
    ["no id never matches an id-less line by id", lines, { champion: null, championName: null }],
    ["id undefined with a nameless line", nameless, { championName: undefined }],
    ["id undefined, a name, a nameless line", nameless, { championName: "Aces" }],
  ];
  for (const [label, ls, a] of cases) assert.equal(awardLine(ls, a.champion, a.championName), oldFind(ls, a), label);
  assert.equal(awardLine(nameless, undefined, undefined), nameless[1], "undefined equals undefined, as the old expression had it");
});

test("seasonKeys: lines are franchiseHistory's old ranked objects; manager keys once per season; id keys never change", () => {
  // franchiseHistory.ts at 1543d0c4, seasonFinishes: how it ranked the archive's lines.
  const oldRanked = (standings: unknown) => {
    const lines: ArchiveLine[] = (Array.isArray(standings) ? standings : []).filter((l: ArchiveLine) => l && typeof l === "object");
    return [...lines].sort((a, b) => Number(a.rank) - Number(b.rank));
  };
  const shuffled = [{ rank: 3, name: "Cards", franchiseId: "C" }, null, { rank: 1, name: "Aces", franchiseId: "A" }, "junk", { rank: 2, name: "Bats" }, 7, { rank: 2, name: "Tie", franchiseId: null }];
  assert.deepEqual(seasonKeys(shuffled, NOW).lines, oldRanked(shuffled));
  assert.deepEqual(seasonKeys(null, NOW).lines, []);
  assert.deepEqual(seasonKeys({ rank: 1 }, NOW).lineKeys, [], "standings that are not a list hold no lines");

  const k = seasonKeys([
    { rank: 1, name: "Bombers", franchiseId: null, manager: "Bob" },
    { rank: 2, name: "Dingers", franchiseId: null, manager: " bob " },
    { rank: 3, name: "Sluggers", franchiseId: null, manager: "Sue", managerId: "G1" },
    { rank: 4, name: "Mashers", franchiseId: null, manager: "Sue", managerId: "G1" },
    { rank: 5, name: "Aces", franchiseId: "A" },
    { rank: 6, name: "Aces Again", franchiseId: "A" },
    { rank: 7, name: "Ghosts", franchiseId: "GONE" },
    { rank: 8, name: "Ghosts II", franchiseId: "GONE" },
  ], NOW);
  assert.deepEqual(k.lineKeys, ["m:bob", "t:dingers", "g:G1", "t:mashers", "A", "A", "f:GONE", "f:GONE"]);
});

test("seasonKeys: two lines of one season never share a name key; a line whose fallback is taken too has none", () => {
  const k = seasonKeys([
    { rank: 1, name: "Aces", franchiseId: "A" },
    { rank: 2, name: "Bombers", franchiseId: null, manager: "Bob" },
    { rank: 3, name: "Dingers", franchiseId: null, manager: "Bob" },
    { rank: 4, name: "Dingers", franchiseId: null },
    { rank: 5, name: "Sluggers", franchiseId: null },
    { rank: 6, name: " sluggers", franchiseId: null },
    { rank: 7, name: "Bats", franchiseId: null },
    { rank: 8, name: "Bats", franchiseId: null },
  ], NOW);
  assert.deepEqual(k.lineKeys, ["A", "m:bob", "t:dingers", null, "t:sluggers", null, "B", "B"], "id keys, a unique current name's included, stay shared");
  assert.equal(k.holder(null, "Sluggers"), "t:sluggers", "an award reads the first line with its name");
  assert.equal(k.holder(null, " sluggers"), null, "an award naming a line with no key has none, never another line's");
  assert.equal(k.holder(null, "dingers"), null, "an award whose name key a line holds, by no exact name, is not that line's");
  assert.equal(k.holder("GONE", undefined), "f:GONE", "a nameless award's own id key, which no line holds");
  assert.equal(seasonKeys([{ rank: 1, franchiseId: null }], NOW).holder("GONE", undefined), "f:GONE", "a keyless nameless line still falls to the award's own key");
});

test("seasonKeys holder: awardHolder's current franchise, else the named line's key, else the award's own key", () => {
  const k = seasonKeys([
    { rank: 1, name: "Old Aces", franchiseId: "A" },
    { rank: 2, name: "Bombers", franchiseId: null, manager: "Gus", managerId: "G1" },
    { rank: 3, name: "Ghosts", franchiseId: "GONE" },
    { rank: 4, name: "Bats", franchiseId: null },
    { rank: 5, name: "Pasted", franchiseId: null },
  ], NOW);
  assert.equal(k.holder("A", "Anything"), "A", "1: a current id");
  assert.equal(k.holder(null, "Bats"), "B", "1: no id, a unique current name");
  assert.equal(k.holder("GONE", "Ghosts"), "f:GONE", "2: a gone id read through the line that carries it");
  assert.equal(k.holder("GONE2", "Bombers"), "g:G1", "2: a gone id whose line (found by name) has no id keys by that line");
  assert.equal(k.holder(null, "Bombers"), "g:G1", "2: a name-only award keys by its line");
  assert.equal(k.holder(null, "Pasted"), "t:pasted");
  assert.equal(k.holder("GONE3", "Nobody"), "f:GONE3", "3: no line: the award's own id");
  assert.equal(k.holder(null, "Nobody"), "t:nobody", "3: no line: the award's own name");
  assert.equal(k.holder(null, "Twins"), "t:twins", "3: a name two current teams share");
  assert.equal(k.holder(null, null), null, "an award naming nobody");
  assert.equal(k.holder(undefined, ""), null);
  assert.equal(k.holder(null, "Old Aces"), "t:old aces", "2 never gives a current franchise: a name-only award whose line carries one keys by its own name");
  assert.equal(k.holder("GONE9", "Old Aces"), "f:GONE9", "2 never gives a current franchise: nor does a gone id whose name finds that line");
});

test("seasonKeys holder: an award with no id names the id-less line with its name before a linked line with the same name", () => {
  // buildArchiveSeason: a runner-up that matches no line is the first other line, here Bob's unlinked "Sluggers".
  const k = seasonKeys([
    { rank: 1, name: "Sluggers", franchiseId: "A", manager: "Ann" },
    { rank: 2, name: "Sluggers", franchiseId: null, manager: "Bob" },
    { rank: 3, name: "Bats", franchiseId: "B" },
  ], NOW);
  assert.equal(k.holder("A", "Sluggers"), "A");
  assert.equal(k.holder(null, "Sluggers"), "m:bob");
});

test("finalFlags is gameOf's old flag expression; titleBracketGame is a playoff game outside the side brackets", () => {
  // archivedSeason.ts at 1543d0c4, gameOf: the expression finalFlags replaced.
  const CONSOLATION = new Set(["consolation", "toilet"]);
  const oldFlags = (r: { playoffRound?: number | null; bracket?: string | null }) => ({ playoff: r.playoffRound != null, consolation: !!r.bracket && CONSOLATION.has(String(r.bracket)) });
  const cases: [string, { playoffRound?: number | null; bracket?: string | null }, { playoff: boolean; consolation: boolean }, boolean][] = [
    ["a regular-season game", { playoffRound: null, bracket: null }, { playoff: false, consolation: false }, false],
    ["no columns at all (before migrations 0037 and 0039)", {}, { playoff: false, consolation: false }, false],
    ["round 0 is a playoff round", { playoffRound: 0, bracket: null }, { playoff: true, consolation: false }, true],
    ["the consolation bracket", { playoffRound: 2, bracket: "consolation" }, { playoff: true, consolation: true }, false],
    ["the toilet bowl", { playoffRound: 1, bracket: "toilet" }, { playoff: true, consolation: true }, false],
    ["a placement game is a playoff game", { playoffRound: 3, bracket: "place3" }, { playoff: true, consolation: false }, true],
    ["a title game: a round, no bracket", { playoffRound: 3, bracket: null }, { playoff: true, consolation: false }, true],
    ["a side bracket with no round", { playoffRound: null, bracket: "consolation" }, { playoff: false, consolation: true }, false],
  ];
  for (const [label, r, flags, title] of cases) {
    assert.deepEqual(finalFlags(r), flags, label);
    assert.deepEqual(finalFlags(r), oldFlags(r), `${label}: as gameOf read it`);
    assert.equal(titleBracketGame(r), title, `${label}: title bracket`);
  }
});

test("awardKeyOf: holder's key, else the award's own key, so a named award is always credited (League History PR 9b)", () => {
  const teams = [{ id: "A", name: "Aces" }];
  const keys = seasonKeys([{ rank: 1, name: "Gone Team ", franchiseId: null, line: "9-3" }, { rank: 2, name: "Aces", franchiseId: "A", line: "3-9" }], teams);
  assert.equal(keys.holder(null, "Gone Team"), null, "holder leaves an award unplaced whose own key a line holds");
  assert.equal(awardKeyOf(keys, null, "Gone Team", teams), "t:gone team", "the title still counts, under that key");
  assert.equal(awardKeyOf(keys, "A", "Aces", teams), "A");
  assert.equal(awardKeyOf(keys, null, "  ", teams), null);
  assert.equal(awardKeyOf(keys, null, null, teams), null);
});

// ── A commissioner's history aliases link past teams on read (League History PR 9b) ──

test("franchiseKey step 1b: an alias to a current franchise links a row the id does not, never over a current id", () => {
  const teams = [{ id: "A", name: "Aces" }, { id: "B", name: "Bats" }];
  const aliases = { "m:gus": "A", "t:old bats": "B", "m:hal": "GONE" };
  assert.equal(franchiseKey({ franchiseId: null, name: "Bombers", manager: "Gus", managerId: "G1" }, teams, aliases), "A", "by manager, ahead of the guid");
  assert.equal(franchiseKey({ franchiseId: "GONE2", name: "Bombers", manager: "Gus" }, teams, aliases), "A", "over an id no current franchise holds, as the imports link it");
  assert.equal(franchiseKey({ franchiseId: "B", name: "Bombers", manager: "Gus" }, teams, aliases), "B", "never over a current id");
  assert.equal(franchiseKey({ franchiseId: null, name: "Old Bats" }, teams, aliases), "B", "by team name when the row has no manager");
  assert.equal(franchiseKey({ franchiseId: null, name: "Old Bats", manager: "Bob" }, teams, aliases), "m:bob", "a row with a manager reads the manager's alias only");
  assert.equal(franchiseKey({ franchiseId: null, name: "Mashers", manager: "Hal" }, teams, aliases), "m:hal", "an alias to an id no current franchise holds is ignored");
  assert.equal(franchiseKey({ franchiseId: null, name: "Bombers", manager: "  GUS " }, teams, aliases), "A", "aliasKey's case and whitespace rules");
  assert.equal(franchiseKey({ franchiseId: null, name: " OLD bats  " }, teams, aliases), "B");
  assert.equal(franchiseKey({ franchiseId: null, name: "Bombers", manager: "Gus" }, teams), "m:gus", "no aliases, no link");
});

test("seasonKeys: an alias links a line only when the aliased franchise has no line of its own that season", () => {
  const teams = [{ id: "A", name: "Aces" }, { id: "B", name: "Bats" }];
  const aliases = { "m:gus": "A", "m:hal": "B" };
  const keys = seasonKeys([
    { rank: 1, name: "Bombers", franchiseId: null, manager: "Gus", line: "9-3" },
    { rank: 2, name: "Bats", franchiseId: "B", line: "7-5" },
    { rank: 3, name: "Mashers", franchiseId: null, manager: "Hal", line: "5-7" },
    { rank: 4, name: "Dingers", franchiseId: null, manager: "Gus", line: "3-9" },
  ], teams, aliases);
  assert.deepEqual(keys.lineKeys, ["A", "B", "m:hal", "m:gus"], "Bats has its own line, so Hal's stays apart; Gus's second line keeps its own key");
  assert.equal(keys.holder(null, "Bombers"), "A", "an award naming the aliased line goes to the aliased franchise");
  assert.equal(keys.holder(null, "Mashers"), "m:hal");
  assert.deepEqual(seasonKeys([{ rank: 1, name: "Bombers", franchiseId: null, manager: "Gus", line: "9-3" }], teams, {}).lineKeys, ["m:gus"]);
});

// ── Past seasons' finals, one source per season (League History PR 9b) ──

test("pastSeasonFinals: the import wins for its season, the league's own finals for the rest, unarchived seasons dropped, season then week order", () => {
  const f = (season: number, week: number, from: string): PastFinal => ({ franchiseA: from, franchiseB: "B", week, season, result: { kind: "h2h_points", a: 1, b: 0, winner: "a" }, playoffRound: null, bracket: null });
  const own = [f(2023, 2, "own"), f(2024, 1, "own"), f(2023, 1, "own"), f(2026, 1, "own")];
  const imported = [f(2024, 2, "imp"), f(2022, 1, "imp"), f(2024, 1, "imp"), f(2025, 1, "imp")];
  const got = pastSeasonFinals(own, imported, new Set([2022, 2023, 2024]));
  assert.deepEqual(got.map((x) => [x.season, x.week, x.franchiseA]), [[2022, 1, "imp"], [2023, 1, "own"], [2023, 2, "own"], [2024, 1, "imp"], [2024, 2, "imp"]]);
  assert.deepEqual(pastSeasonFinals([], [], new Set([2024])), []);
});

test("importedTeamId and importedTeamKeyOf round trip; any other id has no team key", () => {
  assert.equal(importedTeamId("422.l.1.t.4"), "yh:422.l.1.t.4");
  assert.equal(importedTeamKeyOf(importedTeamId("422.l.1.t.4")), "422.l.1.t.4");
  assert.equal(importedTeamKeyOf("f1"), null);
  assert.equal(importedTeamKeyOf("f:yh:x"), null);
});

test("the archive's lines keep each team's division, and an older line reads as none", () => {
  const st = standingsFromArchive([{ rank: 1, franchiseId: "A", name: "Aces", line: "10-4", division: "AL East" }, { rank: 2, franchiseId: "B", name: "Bats", line: "4-10" }], {})!;
  assert.deepEqual(st.rows.map((r) => r.division), ["AL East", null]);
});

test("archive standings: several opponents a week count each team's points once a week", () => {
  const finals: SeasonFinal[] = [
    { week: 1, franchiseA: "A", franchiseB: "B", result: { kind: "h2h_points", a: 100, b: 90, winner: "a" } },
    { week: 1, franchiseA: "A", franchiseB: "C", result: { kind: "h2h_points", a: 100, b: 80, winner: "a" } },
    { week: 1, franchiseA: "B", franchiseB: "C", result: { kind: "h2h_points", a: 90, b: 80, winner: "a" } },
  ];
  const m = matchupsFromFinals(finals, teamOf)!;
  assert.deepEqual(Array.from(regularSeasonPointsFor(m).entries()), [["A", 100], ["B", 90], ["C", 80]]);
});

test("reigningChampion: the newest season's champion, when it is still one of the league's teams (Dec 15 2026)", () => {
  const current = [{ id: "f1", name: "Aces" }, { id: "f2", name: "Bombers" }];
  const row = (awards: any) => ({ standings: [{ franchiseId: "f2", name: "Bombers", rank: 1 }, { franchiseId: "f1", name: "Aces", rank: 2 }], awards });
  assert.equal(reigningChampion(row({ champion: "f2", championName: "Bombers" }), current), "f2");
  assert.equal(reigningChampion(row({ champion: null, championName: "Aces" }), current), "f1", "an imported champion named only by name");
  assert.equal(reigningChampion(row({ champion: "gone", championName: "Old Team" }), current), null, "a team that left the league");
  assert.equal(reigningChampion(row({}), current), null, "a season rolled over with no champion");
  assert.equal(reigningChampion(null, current), null);
});
