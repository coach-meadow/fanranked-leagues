import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSeasonSummary, championRows, draftRoundCell, finishSeries, historyGlance, type HistorySeasonRow, type SeasonDetailParts } from "./historyParts";
import type { TitleCount } from "./recordBook";
import { buildBracket, bracketToJson, podiumOf } from "./playoffBracket";
import { pastStandingLines } from "./seasonStandings";
import { archivedPodium, matchupsFromFinals, playoffFieldOf, standingsFromArchive, type SeasonFinal } from "./archivedSeason";
import type { HistoryGame, HistoryMatchups, HistoryMove, HistoryStandingRow, HistoryStandings, HistoryTransactions, HistoryWeek } from "./historyShapes";

const CATS20 = ["R", "HR", "RBI", "SB", "AVG", "OBP", "SLG", "TB", "BB", "K", "W", "SV", "HLD", "ERA", "WHIP", "K9", "QS", "IP", "L", "BS"];

const row = (i: number, seed: number | null, stats: Record<string, number> = {}): HistoryStandingRow => ({
  teamKey: `t${i}`, name: `Team ${i}`, franchiseId: i <= 2 ? `F${i}` : null, manager: `M${i}`, rank: i, wins: 20 - i, losses: 2 + i, ties: 0,
  pct: null, pointsFor: null, gamesBack: null, playoffSeed: seed, stats,
});
const game = (a: number, b: number, wins: number, losses: number, cats: string[] = []): HistoryGame => ({
  a: { teamKey: `t${a}`, name: `Team ${a}`, franchiseId: null, points: null, stats: Object.fromEntries(cats.map((c) => [c, 10])) },
  b: { teamKey: `t${b}`, name: `Team ${b}`, franchiseId: null, points: null, stats: Object.fromEntries(cats.map((c) => [c, 9])) },
  result: { kind: "h2h_categories", wins, losses, ties: 0, perCategory: cats.map((cat) => ({ cat, a: 10, b: 9, winner: "a" as const })) },
});
const week = (w: number, games: HistoryGame[], playoff = false, round: number | null = null): HistoryWeek => ({ week: w, start: `2025-04-${String(w).padStart(2, "0")}`, end: `2025-04-${String(w + 6).padStart(2, "0")}`, playoff, consolation: false, round, games });
const standings = (rows: HistoryStandingRow[], over: Partial<HistoryStandings> = {}): HistoryStandings => ({ format: "h2h_categories", categories: ["HR", "SB"], rows, champion: "Team 2", runnerUp: "Team 1", playoffs: true, leagueName: "L", teams: rows.length, ...over });
const move = (key: string, teamKey: string, type: HistoryMove["type"] = "add"): HistoryMove => ({ key, type, status: "successful", at: "2025-05-01T00:00:00Z", teamKey, teamName: null, franchiseId: null, bid: null, players: [], trade: null });

/** A Yahoo-like season: six teams, four seeded, two regular weeks and a two-round bracket. */
function yahooLike(): SeasonDetailParts {
  const rows = [row(1, 1, { HR: 200, SB: 90 }), row(2, 2, { HR: 190, SB: 80 }), row(3, 3, { HR: 180, SB: 70 }), row(4, 4, { HR: 170, SB: 60 }), row(5, null, { HR: 160, SB: 50 }), row(6, null, { HR: 150, SB: 40 })];
  const matchups: HistoryMatchups = {
    format: "h2h_categories", categories: ["HR", "SB"], startWeek: 1, endWeek: 4, playoffStartWeek: 3,
    weeks: [
      week(1, [game(1, 2, 2, 0), game(3, 4, 1, 1), game(5, 6, 0, 2)]),
      week(2, [game(2, 3, 2, 0), game(4, 1, 0, 2), game(6, 5, 2, 0)]),
      week(3, [game(1, 4, 0, 2), game(2, 3, 2, 0)], true, 1),
      week(4, [game(2, 4, 2, 0)], true, 2),
    ],
  };
  const transactions: HistoryTransactions = { count: 3, byType: {}, items: [move("m1", "t1"), move("m2", "t1"), move("m3", "t5", "drop")] };
  return {
    season: 2025,
    archive: { standings: rows.map((r) => ({ rank: r.rank, name: r.name, franchiseId: r.franchiseId, line: `${r.wins}-${r.losses}`, manager: r.manager })), awards: { champion: "F2", championName: "Team 2", runnerUpName: "Team 4", imported: true, source: "yahoo" }, rolledAt: new Date("2025-10-01T00:00:00Z") },
    standings: standings(rows), matchups, transactions, fromArchive: [],
  };
}

test("summary of an imported season: the client's own calls, made once on the server", () => {
  const d = yahooLike();
  const s = buildSeasonSummary(d, { playoffTeams: 4, leagueH2H: true, kinds: ["standings", "matchups", "transactions", "draft"], source: "yahoo" });
  const rows = d.standings!.rows;
  const b = buildBracket(d.matchups, rows, 4, d.standings!.playoffField);
  const pod = podiumOf(b, rows);
  assert.deepEqual(s.lines.map(({ seed: _s, ...l }) => l), pastStandingLines(d).map((l) => ({ teamKey: l.row.teamKey, pct: l.pct, gb: l.gb, moves: l.moves, results: l.results })), "lines are pastStandingLines");
  assert.deepEqual(s.lines.map((l) => [l.teamKey, l.seed]), [["t1", 1], ["t2", 2], ["t3", 3], ["t4", 4], ["t5", null], ["t6", null]], "the import's seeds");
  assert.deepEqual(s.podium, { first: pod.first!.teamKey, second: pod.second!.teamKey, third: pod.third?.teamKey ?? null });
  assert.deepEqual(s.podium.first, "t2");
  assert.deepEqual(s.bracket, bracketToJson(b));
  assert.deepEqual(s.has, { standings: true, matchups: true, moves: true, draft: true, rosters: false });
  assert.deepEqual(s.tabs, ["final", "standings", "matchups", "draft", "moves"]);
  assert.equal(s.h2h, true);
  assert.equal(s.moveCount, 3);
  assert.deepEqual(s.lines.find((l) => l.teamKey === "t1")?.moves, 2);
  assert.deepEqual(s.weeks.map((w) => [w.week, w.playoff, w.round, w.start]), [[1, false, null, "2025-04-01"], [2, false, null, "2025-04-02"], [3, true, 1, "2025-04-03"], [4, true, 2, "2025-04-04"]]);
  assert.equal(s.rolledAt, "2025-10-01T00:00:00.000Z");
  assert.deepEqual(s.archivePodium, archivedPodium({ standings: d.archive!.standings, awards: d.archive!.awards }));
  assert.equal(s.source, "yahoo");
  assert.equal(s.standings, d.standings, "the rows with stats ride along for the Categories table");
  assert.deepEqual(s.fromArchive, []);
});

test("summary: with no import seeds the bracket's seeds fill the Seed column", () => {
  const d = yahooLike();
  d.standings = standings(d.standings!.rows.map((r) => ({ ...r, playoffSeed: null })));
  const s = buildSeasonSummary(d, { playoffTeams: 4, leagueH2H: true, kinds: [], source: "yahoo" });
  assert.deepEqual(s.lines.map((l) => [l.teamKey, l.seed]), [["t1", 1], ["t2", 2], ["t3", 3], ["t4", 4], ["t5", null], ["t6", null]], "the rebuilt bracket seeds the top four by rank");
  assert.equal(s.bracket?.teams, 4);
});

test("summary of a season played here: the archive's playoff field starts the bracket", () => {
  const names: Record<string, string> = { A: "Aces", B: "Bats", C: "Cards", D: "Dogs" };
  const teamOf = (fid: string) => ({ name: names[fid], manager: null });
  const cats = (wins: number, losses: number) => ({ kind: "h2h_categories", wins, losses, ties: 0, perCategory: [{ cat: "HR", a: wins, b: losses, winner: wins > losses ? "a" : "b" }] });
  const finals: SeasonFinal[] = [
    { week: 1, franchiseA: "A", franchiseB: "B", result: cats(2, 0) }, { week: 1, franchiseA: "C", franchiseB: "D", result: cats(2, 0) },
    // The archive ranks D third, but C and D made the bracket with A and B (a division winner seeded above its record).
    { week: 20, franchiseA: "A", franchiseB: "D", result: cats(1, 0), playoffRound: 1 }, { week: 20, franchiseA: "B", franchiseB: "C", result: cats(0, 1), playoffRound: 1 },
    { week: 21, franchiseA: "A", franchiseB: "C", result: cats(0, 1), playoffRound: 2 },
  ];
  const matchups = matchupsFromFinals(finals, teamOf);
  const lines = [{ rank: 1, franchiseId: "A", name: "Aces", line: "10-2" }, { rank: 2, franchiseId: "B", name: "Bats", line: "8-4" }, { rank: 3, franchiseId: "D", name: "Dogs", line: "7-5" }, { rank: 4, franchiseId: "C", name: "Cards", line: "6-6" }];
  const st = standingsFromArchive(lines, { championName: "Cards" }, { matchups, playoffField: playoffFieldOf(finals) });
  const d: SeasonDetailParts = { season: 2026, archive: { standings: lines, awards: { champion: "C", championName: "Cards" }, rolledAt: "2026-11-02T00:00:00.000Z" }, standings: st, matchups, transactions: null, fromArchive: ["standings", "matchups"] };
  const s = buildSeasonSummary(d, { playoffTeams: 2, leagueH2H: true, kinds: [], source: "here" });
  assert.deepEqual(st!.playoffField, ["A", "D", "B", "C"]);
  assert.equal(s.bracket?.teams, 4, "the archive's field, not the league's two-team setting");
  assert.equal(s.bracket?.champion, "C");
  assert.deepEqual(s.lines.map((l) => l.seed), [null, null, null, null], "no rebuilt seed reads as the real one");
  assert.deepEqual([s.podium.first, s.podium.second], ["C", "A"]);
  assert.deepEqual(s.tabs, ["final", "standings", "matchups"]);
  assert.equal(s.moveCount, null, "no moves stored");
  assert.equal(s.has.moves, false);
  assert.equal(s.rolledAt, "2026-11-02T00:00:00.000Z");
  assert.deepEqual(s.fromArchive, ["standings", "matchups"]);
});

test("summary of a pasted standings-only season", () => {
  const lines = [{ rank: 1, name: "Bats", line: "8-4" }, { rank: 2, name: "Somebody Gone", line: "4-8" }];
  const st = standingsFromArchive(lines, { championName: "Bats" });
  const d: SeasonDetailParts = { season: 2024, archive: { standings: lines, awards: { championName: "Bats", imported: true, source: "csv" }, rolledAt: null }, standings: st, matchups: null, transactions: null, fromArchive: ["standings"] };
  const s = buildSeasonSummary(d, { playoffTeams: 4, leagueH2H: true, kinds: [], source: "pasted" });
  assert.deepEqual(s.tabs, ["final", "standings"]);
  assert.equal(s.bracket, null);
  assert.deepEqual(s.weeks, []);
  assert.deepEqual(s.podium, { first: "rank:1", second: "rank:2", third: null });
  assert.equal(s.rolledAt, null);
});

test("summary: a season storing a draft and closing rosters lists their tabs", () => {
  const lines = [{ rank: 1, name: "Bats", line: "8-4" }, { rank: 2, name: "Somebody Gone", line: "4-8" }];
  const st = standingsFromArchive(lines, { championName: "Bats" });
  const d: SeasonDetailParts = { season: 2024, archive: { standings: lines, awards: { championName: "Bats" }, rolledAt: null }, standings: st, matchups: null, transactions: null, fromArchive: ["standings"] };
  const s = buildSeasonSummary(d, { playoffTeams: 4, leagueH2H: true, kinds: ["standings", "draft", "rosters"], source: "yahoo" });
  assert.deepEqual(s.tabs, ["final", "standings", "draft", "rosters"]);
  assert.deepEqual([s.has.draft, s.has.rosters], [true, true]);
});

test("summary: matchups show for a season played head to head, never for a roto one, whatever the league plays now", () => {
  const d = yahooLike();
  const roto = buildSeasonSummary({ ...d, standings: standings(d.standings!.rows, { format: "roto_5x5" }) }, { playoffTeams: null, leagueH2H: true, kinds: [], source: "yahoo" });
  assert.equal(roto.h2h, false, "a roto season in a league that plays head to head now");
  assert.deepEqual(roto.tabs, ["final", "standings", "moves"], "a roto season's stray matchups get no tab");
  assert.equal(roto.has.matchups, true);
  const h2h = buildSeasonSummary(d, { playoffTeams: null, leagueH2H: false, kinds: [], source: "yahoo" });
  assert.equal(h2h.h2h, true);
  assert.ok(h2h.tabs.includes("matchups"), "a head-to-head season keeps its matchups after the league goes roto");
  const noStandings = buildSeasonSummary({ ...d, standings: null }, { playoffTeams: null, leagueH2H: false, kinds: [], source: "yahoo" });
  assert.deepEqual(noStandings.tabs, ["final", "matchups", "moves"], "matchups alone carry their own format");
  assert.deepEqual(noStandings.lines, []);
});

test("summary: standings built from the archive carry no format, so the league's decides", () => {
  // A roto league's season pulled from ESPN as standings only: every line is "0-0", which standingsFromArchive reads
  // as head-to-head categories.
  const lines = [{ rank: 1, name: "Aces", line: "0-0" }, { rank: 2, name: "Bats", line: "0-0" }];
  const st = standingsFromArchive(lines, { championName: "Aces" });
  assert.equal(st?.format, "h2h_categories");
  const d: SeasonDetailParts = { season: 2025, archive: { standings: lines, awards: { championName: "Aces", imported: true, source: "espn" }, rolledAt: null }, standings: st, matchups: null, transactions: null, fromArchive: ["standings"] };
  assert.equal(buildSeasonSummary(d, { playoffTeams: null, leagueH2H: false, kinds: [], source: "espn" }).h2h, false, "a roto league");
  assert.equal(buildSeasonSummary(d, { playoffTeams: null, leagueH2H: true, kinds: [], source: "espn" }).h2h, true, "a head-to-head league");
  // The league's own finals are head to head, whatever the league plays now.
  const own = yahooLike();
  const s = buildSeasonSummary({ ...own, standings: standingsFromArchive(lines, null, { matchups: own.matchups }), transactions: null, fromArchive: ["standings"] }, { playoffTeams: null, leagueH2H: false, kinds: [], source: "here" });
  assert.equal(s.h2h, true);
  assert.ok(s.tabs.includes("matchups"));
});

test("summary of a 12-team, 20-category, 22-week season stays under 25 KB", () => {
  const rows = Array.from({ length: 12 }, (_, i) => row(i + 1, i < 6 ? i + 1 : null, Object.fromEntries(CATS20.map((c, k) => [c, 1000.123 + i * 10 + k]))));
  const weeks: HistoryWeek[] = Array.from({ length: 22 }, (_, w) => week(w + 1, Array.from({ length: 6 }, (_, g) => game(g * 2 + 1, g * 2 + 2, 11, 9, CATS20)), w >= 19, w >= 19 ? w - 18 : null));
  const items = Array.from({ length: 400 }, (_, i) => move(`m${i}`, `t${(i % 12) + 1}`));
  const d: SeasonDetailParts = {
    season: 2025, archive: { standings: rows.map((r) => ({ rank: r.rank, name: r.name, franchiseId: r.franchiseId, line: "10-12" })), awards: { champion: "F1", championName: "Team 1" }, rolledAt: new Date() },
    standings: standings(rows, { categories: CATS20 }), matchups: { format: "h2h_categories", categories: CATS20, weeks, startWeek: 1, endWeek: 22, playoffStartWeek: 20 },
    transactions: { count: items.length, byType: {}, items }, fromArchive: [],
  };
  const s = buildSeasonSummary(d, { playoffTeams: 6, leagueH2H: true, kinds: ["standings", "matchups", "transactions", "draft", "rosters"], source: "yahoo" });
  const bytes = Buffer.byteLength(JSON.stringify(s));
  assert.ok(bytes < 25_000, `summary is ${bytes} bytes`);
  assert.equal(s.lines.length, 12);
  assert.equal(s.weeks.length, 22);
});

// ── The League tab's League History card (historyGlance) ─────────────────────

const pod = (championName: string | null, championFranchiseId: string | null, manager: string | null, line: string | null) => ({ championName, championFranchiseId, manager, line, runnerUpName: null, thirdName: null, toiletBowlName: null });
const seasonRow = (season: number, podium: ReturnType<typeof pod> | null, inProgress = false): HistorySeasonRow => ({ season, inProgress, detail: ["standings"], source: "yahoo", podium, teams: 6, myFinish: null });
const title = (franchiseId: string | null, name: string, seasons: number[]): TitleCount => ({ key: franchiseId ?? `t:${name.toLowerCase()}`, franchiseId, name, titles: seasons.length, seasons });

test("glance: the last champion is the newest finished season that names one", () => {
  const seasons = [seasonRow(2026, null, true), seasonRow(2025, pod(null, null, null, null)), seasonRow(2024, pod("Ballpark Franks", "f1", "Jamie", "80-50-10")), seasonRow(2023, pod("Dingers Inc", "f2", "Pat", null))];
  const g = historyGlance({ seasons, titles: [] }, ["f1", "f2"]);
  assert.deepEqual(g.champion, { season: 2024, name: "Ballpark Franks", franchiseId: "f1", sub: "Jamie · 80-50-10" }, "an in-progress season and an unnamed champion are skipped");
  assert.equal(historyGlance({ seasons, titles: [] }, ["f2"]).champion?.franchiseId, null, "a champion no longer in the league links nowhere");
  assert.equal(historyGlance({ seasons: [seasonRow(2025, pod("", "f1", null, null))], titles: [] }, ["f1"]).champion, null, "an empty name is no champion");
  assert.equal(historyGlance({ seasons: [], titles: [] }, []).champion, null);
  assert.equal(historyGlance({ seasons: [seasonRow(2025, pod("Aces", "f1", null, null))], titles: [] }, ["f1"]).champion?.sub, "", "no manager or line: no subline");
});

test("glance: the teams with the most titles, two named and the rest counted", () => {
  assert.equal(historyGlance({ seasons: [], titles: [] }, []).leaders, null, "no titles");
  assert.deepEqual(historyGlance({ seasons: [], titles: [title("f1", "Aces", [2021, 2023, 2025]), title("f2", "Bats", [2024])] }, ["f1", "f2"]).leaders,
    { teams: [{ name: "Aces", franchiseId: "f1" }], more: 0, titles: 3, unit: "titles" });
  assert.deepEqual(historyGlance({ seasons: [], titles: [title("f1", "Aces", [2025]), title(null, "Old Name", [2024])] }, ["f1"]).leaders,
    { teams: [{ name: "Aces", franchiseId: "f1" }, { name: "Old Name", franchiseId: null }], more: 0, titles: 1, unit: "title each" });
  const four = [title("f1", "Aces", [2024, 2025]), title("f2", "Bats", [2022, 2023]), title("f3", "Cards", [2020, 2021]), title("f4", "Dogs", [2018, 2019]), title("f5", "Eels", [2017])];
  assert.deepEqual(historyGlance({ seasons: [], titles: four }, ["f1", "f3"]).leaders,
    { teams: [{ name: "Aces", franchiseId: "f1" }, { name: "Bats", franchiseId: null }], more: 2, titles: 2, unit: "titles each" }, "a title holder no longer in the league links nowhere");
  assert.equal(historyGlance({ seasons: [], titles: [title("f2", "Bats", [2024]), title("f1", "Aces", [2021, 2023])] }, []).leaders?.titles, 2, "the most titles, whatever the list's order");
});

test("the summary carries the league's division order only when it has one", () => {
  const d: SeasonDetailParts = { season: 2025, archive: null, standings: null, matchups: null, transactions: null, fromArchive: [] };
  const base = { playoffTeams: null, leagueH2H: true, kinds: [], source: null };
  assert.deepEqual(buildSeasonSummary(d, { ...base, divisionOrder: ["AL East", "NL West"] }).divisionOrder, ["AL East", "NL West"]);
  assert.ok(!("divisionOrder" in buildSeasonSummary(d, base)));
  assert.ok(!("divisionOrder" in buildSeasonSummary(d, { ...base, divisionOrder: [] })));
});

test("draftRoundCell: a pick shows its round; an auction sale with no round says Auction, never Round 0", () => {
  assert.equal(draftRoundCell(3, false), 3);
  assert.equal(draftRoundCell(3, true), 3, "a Yahoo auction keeps the round it was nominated in");
  assert.equal(draftRoundCell(0, true), "Auction", "a Fantrax auction pick is stored with round 0");
  assert.equal(draftRoundCell(null, true), "Auction");
  assert.equal(draftRoundCell(0, false), "-", "no round and no auction: a dash, not 0");
  assert.equal(draftRoundCell(undefined, false), "-");
});

test("championRows: finished seasons in the list's order, the champion linked only while the team is here", () => {
  const seasons = [{ ...seasonRow(2026, null), inProgress: true }, seasonRow(2025, pod("Aces", "f1", "Jamie", "80-50-10")), seasonRow(2024, pod("Bats", "f2", null, null)), seasonRow(2023, null)];
  const rows = championRows({ seasons }, ["f1"]);
  assert.deepEqual(rows.map((r) => [r.season, r.champion?.name ?? null, r.champion?.franchiseId ?? null, r.champion?.sub ?? null]), [[2025, "Aces", "f1", "Jamie · 80-50-10"], [2024, "Bats", null, ""], [2023, null, null, null]]);
});

test("finishSeries: oldest first, a season without one kept as a gap, null with none; the scale reaches the lowest place", () => {
  const row = (season: number, teams: number, myFinish: number | null): HistorySeasonRow => ({ ...seasonRow(season, null), teams, myFinish });
  assert.deepEqual(finishSeries({ seasons: [row(2025, 10, 9), row(2024, 10, null), row(2023, 10, 11)] }), { points: [{ season: 2023, finish: 11 }, { season: 2024, finish: null }, { season: 2025, finish: 9 }], last: 11 });
  assert.equal(finishSeries({ seasons: [row(2025, 10, null)] }), null);
});
