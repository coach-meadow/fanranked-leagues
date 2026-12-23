import { test } from "node:test";
import assert from "node:assert/strict";
import { movesPerTeam, pastDivisionTable, pastStandingLines, regularSeasonResults, seasonGamesBackText, seasonPctText } from "./seasonStandings";
import { weekLetter } from "./matchupOrder";
import { matchupsFromFinals, standingsFromArchive, type SeasonFinal } from "./archivedSeason";
import { regularSeasonOrder } from "./pastStandings";
import type { HistoryGame, HistoryMatchups, HistoryMove, HistoryStandingRow, HistoryStandings, HistoryTransactions, HistoryWeek } from "./historyShapes";

// ── The component's code before the move (PastSeasonHome.tsx PastStandings, Oct 14 2026), verbatim ─────────────
// Every test below runs this oracle beside the shared module, so the move is shown to print the same table.

const oldPct = (r: HistoryStandingRow) => { const g = r.wins + r.losses + r.ties; return g ? ((r.wins + r.ties / 2) / g).toFixed(3).replace(/^0/, "") : "-"; };
const oldGb = (lead: HistoryStandingRow, r: HistoryStandingRow) => { if (lead.line != null || r.line != null) return "-"; const v = ((lead.wins - r.wins) + (r.losses - lead.losses)) / 2; return v <= 0 ? "-" : v % 1 === 0 ? String(v) : v.toFixed(1); };
function oldTable(data: any) {
  const st: HistoryStandings | null = data?.standings ?? null;
  const rows: HistoryStandingRow[] = st?.rows ?? [];
  const points = st?.format === "points";
  const season_rows = regularSeasonOrder(rows, points);
  const lead = season_rows[0];
  const movesByTeam = (() => {
    const out = new Map<string, number>();
    for (const m of (data?.transactions?.items ?? []) as HistoryMove[]) {
      if (m.type === "commish") continue;
      const keys = m.type === "trade" && m.trade ? [m.trade.traderTeamKey, m.trade.tradeeTeamKey] : [m.teamKey];
      for (const k of keys) if (k) out.set(k, (out.get(k) ?? 0) + 1);
    }
    return out;
  })();
  const weekSeq = (() => {
    const out = new Map<string, string[]>();
    for (const w of (data?.matchups?.weeks ?? []) as { playoff?: boolean; games: HistoryGame[] }[]) {
      if (w.playoff) continue;
      for (const g of w.games) {
        const r: any = g.result;
        if (!g.b || !r || r.kind === "bye") continue;
        const a = r.kind === "h2h_points" ? Number(r.a) : Number(r.wins ?? 0), b = r.kind === "h2h_points" ? Number(r.b) : Number(r.losses ?? 0);
        const push = (k: string, mine: number, theirs: number) => { const l = out.get(k) ?? []; l.push(mine > theirs ? "W" : mine < theirs ? "L" : "T"); out.set(k, l); };
        push(g.a.teamKey, a, b); push(g.b.teamKey, b, a);
      }
    }
    return out;
  })();
  const movesStored = !!data?.transactions;
  return season_rows.map((r) => ({
    key: r.teamKey,
    pct: r.pct ?? oldPct(r),
    gb: lead ? oldGb(lead, r) : "-",
    moves: movesStored ? movesByTeam.get(r.teamKey) ?? 0 : "-",
    dots: weekSeq.get(r.teamKey)?.length ? weekSeq.get(r.teamKey)! : null,
  }));
}
/** The new module, read the way PastStandings now renders it. */
const newTable = (data: any) => pastStandingLines(data).map((l) => ({ key: l.row.teamKey, pct: l.pct, gb: l.gb, moves: l.moves ?? "-", dots: l.results.length ? l.results : null }));

// ── Fixtures ────────────────────────────────────────────────────────────────

type Side = HistoryGame["a"];
const side = (teamKey: string, name = teamKey): Side => ({ teamKey, name, franchiseId: `f-${teamKey}`, manager: null, points: null, stats: {} });
const cat = (a: string, b: string | null, wins: number, losses: number, ties = 0): HistoryGame => ({ a: side(a), b: b ? side(b) : null, result: b ? { kind: "h2h_categories", wins, losses, ties, perCategory: [] } : { kind: "bye" } });
const pts = (a: string, b: string, pa: number, pb: number): HistoryGame => ({ a: side(a), b: side(b), result: { kind: "h2h_points", a: pa, b: pb, winner: pa > pb ? "a" : pb > pa ? "b" : "tie" } });
const week = (n: number, games: HistoryGame[], playoff = false): HistoryWeek => ({ week: n, start: null, end: null, playoff, consolation: false, round: playoff ? 1 : null, games });
const row = (teamKey: string, rank: number, wins: number, losses: number, ties: number, extra: Partial<HistoryStandingRow> = {}): HistoryStandingRow => ({ teamKey, name: teamKey, franchiseId: `f-${teamKey}`, manager: null, rank, wins, losses, ties, pct: null, pointsFor: null, gamesBack: null, playoffSeed: null, stats: {}, ...extra });
const standings = (format: HistoryStandings["format"], rows: HistoryStandingRow[]): HistoryStandings => ({ format, categories: [], rows, champion: null, runnerUp: null, playoffs: true, leagueName: null, teams: rows.length });
const matchups = (format: HistoryMatchups["format"], weeks: HistoryWeek[]): HistoryMatchups => ({ format, categories: [], weeks, startWeek: 1, endWeek: weeks.length, playoffStartWeek: null });
const move = (key: string, type: HistoryMove["type"], teamKey: string | null, trade: [string | null, string | null] | null = null): HistoryMove => ({
  key, type, status: "successful", at: "2025-05-01T00:00:00Z", teamKey, teamName: teamKey, franchiseId: null, bid: null, players: [],
  trade: trade ? { traderTeamKey: trade[0], traderName: null, traderFranchiseId: null, tradeeTeamKey: trade[1], tradeeName: null, tradeeFranchiseId: null, picks: [] } : null,
});
const tx = (items: HistoryMove[]): HistoryTransactions => ({ count: items.length, byType: {}, items });

/** A Yahoo head-to-head categories season: imported pct text on some rows, a tie week, a bye, a playoff week, a 7.5 GB row. */
const H2H = {
  standings: standings("h2h_categories", [
    // Final rank is the playoff finish; the regular-season order is by record.
    row("A", 2, 90, 60, 6, { pct: ".596", playoffSeed: 1 }),
    row("B", 1, 85, 65, 6, { playoffSeed: 2 }),
    row("C", 3, 85, 65, 6, { playoffSeed: 3 }),
    row("D", 4, 75, 74, 7),
    row("E", 5, 0, 0, 0),
  ]),
  matchups: matchups("h2h_categories", [
    week(1, [cat("A", "B", 6, 4), cat("C", "D", 5, 5), cat("E", null, 0, 0)]),
    week(2, [cat("A", "C", 3, 7, 2), cat("B", "D", 8, 2)]),
    week(3, [cat("D", "A", 6, 4), { ...cat("B", "C", 4, 4, 2), playoff: true }]),
    week(20, [cat("A", "B", 7, 3)], true),
  ]),
  transactions: tx([
    move("1", "add", "A"), move("2", "add_drop", "A"), move("3", "drop", "B"),
    move("4", "trade", "A", ["A", "C"]), move("5", "trade", "D", null), move("6", "commish", "A"),
    move("7", "trade", "B", ["B", null]), move("8", "add", null), move("9", "other", "E"),
  ]),
};

/** A head-to-head points season: a points tie, a points result with a side missing (NaN, read as a tie). */
const H2H_POINTS = {
  standings: standings("h2h_points", [row("A", 1, 2, 1, 0, { pointsFor: 300.5 }), row("B", 2, 1, 1, 1, { pointsFor: 280 }), row("C", 3, 1, 2, 1, { pointsFor: 250.25 })]),
  matchups: matchups("h2h_points", [
    week(1, [pts("A", "B", 110.5, 98)]),
    week(2, [pts("B", "C", 90, 90), pts("A", "C", 80, 101.25)]),
    week(3, [{ a: side("A"), b: side("C"), result: { kind: "h2h_points", b: 70, winner: "b" } as any }]),
  ]),
  transactions: null,
};

/** A roto season (format "points"): ranked by points, no matchups, moves stored. */
const ROTO = {
  standings: standings("points", [row("A", 2, 0, 0, 0, { pointsFor: 98.5 }), row("B", 1, 0, 0, 0, { pointsFor: 101 }), row("C", 3, 0, 0, 0, { pointsFor: null })]),
  matchups: null,
  transactions: tx([move("1", "add", "C"), move("2", "add", "C")]),
};

/** A season played on Fantasy Baseball Leagues and rolled over: standings from the archive (one line reads as neither record nor
 *  points and keeps its raw words), matchups from its own finals, no moves stored. */
const finals: SeasonFinal[] = [
  { week: 1, franchiseA: "f1", franchiseB: "f2", result: { kind: "h2h_categories", wins: 6, losses: 3, ties: 1, perCategory: [] } },
  { week: 1, franchiseA: "f3", franchiseB: null, result: { kind: "bye" } },
  { week: 2, franchiseA: "f2", franchiseB: "f3", result: { kind: "h2h_categories", wins: 5, losses: 5, ties: 0, perCategory: [] } },
  { week: 3, franchiseA: "f1", franchiseB: "f3", result: { kind: "h2h_categories", wins: 2, losses: 8, ties: 0, perCategory: [] }, playoffRound: 1, bracket: null },
];
const archivedMatchups = matchupsFromFinals(finals, (fid) => ({ name: `Team ${fid}`, manager: null }));
const ARCHIVED = {
  standings: standingsFromArchive([
    { rank: 1, name: "Team f1", line: "14-8", franchiseId: "f1" },
    { rank: 2, name: "Team f2", line: "12-10-1", franchiseId: "f2" },
    { rank: 3, name: "Team f3", line: "first in the division", franchiseId: "f3" },
    { rank: 4, name: "Old Team", line: "9-13", franchiseId: null },
  ], { championName: "Team f1" }, { matchups: archivedMatchups }),
  matchups: archivedMatchups,
};
/** An archive whose raw line leads the regular season (the other team is under .500): every row's games back reads "-". */
const ARCHIVED_RAW_LEADER = {
  standings: standingsFromArchive([
    { rank: 1, name: "Team f1", line: "champion", franchiseId: "f1" },
    { rank: 2, name: "Team f2", line: "8-12", franchiseId: "f2" },
  ], null),
};
/** A pasted points sheet: archive lines in points, one raw. */
const ARCHIVED_POINTS = {
  standings: standingsFromArchive([
    { rank: 1, name: "One", line: "1,204.5 pts" },
    { rank: 2, name: "Two", line: "1,250 pts" },
    { rank: 3, name: "Three", line: "n/a" },
  ], null),
};

const SEASONS: [string, any][] = [["h2h", H2H], ["h2h points", H2H_POINTS], ["roto", ROTO], ["archived", ARCHIVED], ["archived raw leader", ARCHIVED_RAW_LEADER], ["archived points", ARCHIVED_POINTS], ["empty", {}], ["nothing", null], ["no standings", { matchups: H2H.matchups, transactions: H2H.transactions }]];

// ── Output comparison ───────────────────────────────────────────────────────

test("every season prints the table the component printed before the move", () => {
  for (const [name, data] of SEASONS) assert.deepEqual(newTable(data), oldTable(data), name);
});

test("a head-to-head categories season, pinned", () => {
  assert.deepEqual(newTable(H2H), [
    { key: "A", pct: ".596", gb: "-", moves: 3, dots: ["W", "L", "L"] },
    // Week 3's B-C game carries a playoff flag in a regular week: only the week's flag counts, so it is a dot.
    { key: "B", pct: ".564", gb: "5", moves: 2, dots: ["L", "W", "T"] },
    { key: "C", pct: ".564", gb: "5", moves: 1, dots: ["T", "W", "T"] },
    // A trade with no trade detail counts for the move's own team.
    { key: "D", pct: ".503", gb: "14.5", moves: 1, dots: ["T", "L", "W"] },
    { key: "E", pct: "-", gb: "15", moves: 1, dots: null },
  ]);
});

test("a head-to-head points season, pinned: points decide the week, a missing side reads as a tie, no moves stored", () => {
  assert.deepEqual(newTable(H2H_POINTS), [
    { key: "A", pct: ".667", gb: "-", moves: "-", dots: ["W", "L", "T"] },
    { key: "B", pct: ".500", gb: "0.5", moves: "-", dots: ["L", "T"] },
    { key: "C", pct: ".375", gb: "1", moves: "-", dots: ["T", "W", "T"] },
  ]);
});

test("a roto season, pinned: ranked by points, no games so no percentage or games back", () => {
  assert.deepEqual(newTable(ROTO), [
    { key: "B", pct: "-", gb: "-", moves: 0, dots: null },
    { key: "A", pct: "-", gb: "-", moves: 0, dots: null },
    { key: "C", pct: "-", gb: "-", moves: 2, dots: null },
  ]);
});

test("an archive-built season, pinned: a raw line has no games back, the playoff week is no dot, no moves stored", () => {
  assert.deepEqual(newTable(ARCHIVED), [
    { key: "f1", pct: ".636", gb: "-", moves: "-", dots: ["W"] },
    { key: "f2", pct: ".543", gb: "2", moves: "-", dots: ["L", "T"] },
    // The raw line reads 0-0 for the order, so it sits between the winning and the losing records.
    { key: "f3", pct: "-", gb: "-", moves: "-", dots: ["T"] },
    { key: "rank:4", pct: ".409", gb: "5", moves: "-", dots: null },
  ]);
  assert.equal(pastStandingLines(ARCHIVED).find((l) => l.row.teamKey === "f3")?.row.line, "first in the division");
  assert.deepEqual(newTable(ARCHIVED_RAW_LEADER).map((r) => [r.key, r.pct, r.gb]), [["f1", "-", "-"], ["f2", ".400", "-"]]);
  assert.deepEqual(newTable(ARCHIVED_POINTS).map((r) => r.key), ["rank:2", "rank:1", "rank:3"]);
});

// ── The parts ───────────────────────────────────────────────────────────────

test("the parts: percentage, games back, moves and weeks", () => {
  assert.equal(seasonPctText(row("A", 1, 5, 3, 0)), ".625");
  assert.equal(seasonPctText(row("A", 1, 5, 0, 0)), "1.000");
  assert.equal(seasonPctText(row("A", 1, 0, 0, 0)), "-");
  assert.equal(seasonPctText(row("A", 1, 5, 3, 0, { pct: "0.826" })), ".826", "the import's own figure wins, printed as the live standings print it (live test, Dec 3 2026)");
  assert.equal(seasonPctText(row("A", 1, 5, 3, 0, { pct: ".596" })), ".596");
  assert.equal(seasonPctText(row("A", 1, 5, 3, 0, { pct: "1" })), "1.000");
  assert.equal(seasonPctText(row("A", 1, 5, 3, 0, { pct: "n/a" })), "n/a", "text that is no number stays as it came");
  assert.equal(seasonPctText(row("A", 1, 5, 3, 0, { pct: "" })), "");
  const lead = row("L", 1, 10, 4, 0);
  assert.equal(seasonGamesBackText(lead, lead), "-");
  assert.equal(seasonGamesBackText(lead, row("A", 2, 9, 4, 0)), "0.5");
  assert.equal(seasonGamesBackText(lead, row("A", 2, 7, 7, 0)), "3");
  assert.equal(seasonGamesBackText(lead, row("A", 2, 11, 3, 0)), "-", "ahead of the leader reads as level");
  assert.equal(seasonGamesBackText(undefined, row("A", 2, 7, 7, 0)), "-");
  assert.equal(seasonGamesBackText(lead, row("A", 2, 7, 7, 0, { line: "raw" })), "-");
  assert.equal(movesPerTeam(null), null);
  assert.equal(movesPerTeam(undefined), null);
  assert.deepEqual([...(movesPerTeam(H2H.transactions) ?? [])], [["A", 3], ["B", 2], ["C", 1], ["D", 1], ["E", 1]]);
  assert.deepEqual(movesPerTeam({ items: undefined as any }), new Map());
  assert.deepEqual(regularSeasonResults(null), new Map());
  assert.deepEqual(regularSeasonResults(H2H.matchups).get("E"), undefined, "a bye is no week");
});

test("weekLetter reads a week as the live dots (CatBoxes weekResults) and the past dots always did", () => {
  const old = (r: any, side: "a" | "b") => { const a = r.kind === "h2h_points" ? Number(r.a) : Number(r.wins ?? 0); const b = r.kind === "h2h_points" ? Number(r.b) : Number(r.losses ?? 0); const mine = side === "a" ? a : b, theirs = side === "a" ? b : a; return mine > theirs ? "W" : mine < theirs ? "L" : "T"; };
  const results: any[] = [
    { kind: "h2h_points", a: 10, b: 9 }, { kind: "h2h_points", a: "9", b: "10" }, { kind: "h2h_points", a: 5, b: 5 }, { kind: "h2h_points", b: 3 }, { kind: "h2h_points", a: null, b: 0 },
    { kind: "h2h_categories", wins: 6, losses: 4 }, { kind: "h2h_categories", wins: 4, losses: 6, ties: 2 }, { kind: "h2h_categories", wins: 5, losses: 5 }, { kind: "h2h_categories" },
    { kind: "mystery", wins: 3, losses: 1 }, { wins: 1 }, {},
  ];
  for (const r of results) for (const s of ["a", "b"] as const) assert.equal(weekLetter(r, s), old(r, s), `${JSON.stringify(r)} ${s}`);
  assert.equal(weekLetter({ kind: "h2h_points", b: 3 }, "a"), "T");
});

test("a season played here reads its moves per team; an import's own moves come first, and a team with none reads 0", () => {
  const row = (teamKey: string, rank: number) => ({ teamKey, rank, name: teamKey, wins: 3 - rank, losses: rank, ties: 0, pointsFor: null, stats: {} }) as any;
  const standings = { rows: [row("a", 1), row("b", 2)], format: "h2h_categories" } as any;
  const moves = (p: object) => pastStandingLines({ standings, ...p }).map((l) => l.moves);
  assert.deepEqual(moves({ movesByTeam: { a: 4 } }), [4, 0]);
  assert.deepEqual(moves({ transactions: { items: [{ type: "add", teamKey: "b" }] }, movesByTeam: { a: 4 } }), [0, 1]);
  assert.deepEqual(moves({}), [null, null], "no moves on record");
});

// ── A past season by division ──────────────────────────────────────────────────────────────

const divRow = (teamKey: string, rank: number, wins: number, losses: number, division: string | null): HistoryStandingRow => ({ teamKey, name: teamKey, franchiseId: teamKey, manager: null, rank, wins, losses, ties: 0, pct: null, pointsFor: null, gamesBack: null, playoffSeed: null, division, stats: {} });
const divSeason = (rows: HistoryStandingRow[], format: HistoryStandings["format"] = "h2h_categories") => pastStandingLines({ standings: { format, categories: [], rows, champion: null, runnerUp: null, playoffs: false, leagueName: null, teams: rows.length } });
const LEAGUE = [divRow("a", 1, 10, 4, "AL East"), divRow("b", 2, 9, 5, "NL West"), divRow("c", 3, 8, 6, "AL East"), divRow("d", 4, 4, 10, "NL West")];

test("a past table by division: teams keep their order, with games back from their own leader and their place in the league", () => {
  const t = pastDivisionTable(divSeason(LEAGUE), "h2h_categories")!;
  assert.deepEqual(t.groups.map((g) => [g.label, g.lines.map((l) => [l.row.teamKey, l.gb])]), [
    ["AL East", [["a", "-"], ["c", "2"]]],
    ["NL West", [["b", "-"], ["d", "5"]]],
  ]);
  assert.deepEqual([...t.place], [["a", 1], ["b", 2], ["c", 3], ["d", 4]]);
  assert.match(t.note, /place in the whole league.*GB is games behind the division leader/);
});

test("a past table follows the league's saved division order, and a division it no longer has follows", () => {
  const rows = [...LEAGUE, divRow("e", 5, 3, 11, "Old Name")];
  assert.deepEqual(pastDivisionTable(divSeason(rows), "h2h_categories", ["Unused", "NL West", "AL East"])!.groups.map((g) => g.label), ["NL West", "AL East", "Old Name"]);
});

test("a team with no division in a past table sits at the end, not out of it", () => {
  const t = pastDivisionTable(divSeason([...LEAGUE, divRow("e", 5, 3, 11, null)]), "h2h_categories")!;
  assert.deepEqual(t.groups.at(-1)?.label, "No Division");
  assert.equal(t.groups.flatMap((g) => g.lines).length, 5);
});

test("a past table stays flat without two named divisions, or outside head-to-head", () => {
  const oneDivision = LEAGUE.map((r) => ({ ...r, division: "AL East" }));
  const none = LEAGUE.map((r) => ({ ...r, division: null }));
  const yahooIds = LEAGUE.map((r, i) => ({ ...r, division: String(i % 2 + 1) }));
  assert.equal(pastDivisionTable(divSeason(oneDivision), "h2h_categories"), null);
  assert.equal(pastDivisionTable(divSeason(none), "h2h_categories"), null);
  assert.equal(pastDivisionTable(divSeason(yahooIds), "h2h_categories"), null, "a Yahoo row keeps an id, not a name");
  assert.equal(pastDivisionTable(divSeason(LEAGUE, "points"), "points"), null, "W010: season points has no divisions");
});
