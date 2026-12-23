/**
 * The franchise history's reads (League History PR 9b): the stamped finals of completed seasons, and every source the
 * Teams view reads, each read once.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb, countQueries } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedSeasonArchive } from "../../shared/models/hostedSeasonArchive";
import { hostedSeasonHistory } from "../../shared/models/hostedSeasonHistory";
import { resetSchemaProbe } from "./schemaProbe";
import { stampedFinals } from "./rollover";
import { franchiseHistoryInput } from "./franchiseHistory";
import { _resetImportedFinalsCache } from "./seasonHistoryRead";

let uniq = 0;
const pts = (a: number, b: number) => ({ kind: "h2h_points", a, b, winner: a > b ? "a" : b > a ? "b" : "tie" });

/** A league in 2027 with: a 2024 Yahoo import (standings and matchups, one unlinked team), a 2025 and a 2026 played
 *  here (archive rows and stamped finals, a playoff game and a consolation game in 2026), a stamped 2027 final (the
 *  season under way), and a 2023 import still running (detail rows, no archive row). */
async function seed(d: any) {
  resetSchemaProbe();
  _resetImportedFinalsCache();
  const n = uniq++;
  const [league] = await d.insert(hostedLeagues).values({ name: `Teams ${n}`, commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `fh-${n}-${Math.random().toString(36).slice(2, 8)}`, state: "predraft", settings: { scoring: { format: "h2h_points" }, playoffs: { teams: 2 }, historyAliases: { "m:gus": "nobody" } } }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Aces", userId: "u1", claimToken: `fh-a-${n}`, draftPosition: 1 },
    { leagueId: league.id, name: "Bats", userId: "u2", claimToken: `fh-b-${n}`, draftPosition: 2 },
  ]).returning();
  const side = (key: string, name: string, fid: string | null, points: number) => ({ teamKey: key, name, franchiseId: fid, points, stats: {} });
  const game = (a: ReturnType<typeof side>, b: ReturnType<typeof side>, extra: Record<string, unknown> = {}) => ({ a, b, result: pts(a.points!, b.points!), ...extra });
  await d.insert(hostedSeasonHistory).values([
    { leagueId: league.id, season: 2024, kind: "standings", source: "yahoo", data: { format: "h2h_points", categories: [], rows: [{ teamKey: "t.9", name: "Bombers", franchiseId: null, manager: "Gus", managerId: "G1", rank: 1, wins: 2, losses: 0, ties: 0, pct: null, pointsFor: 20, gamesBack: null, playoffSeed: 1, stats: {} }], champion: "Bombers", runnerUp: "Aces", playoffs: true, leagueName: null, teams: 3 } },
    { leagueId: league.id, season: 2024, kind: "matchups", source: "yahoo", data: { format: "h2h_points", categories: [], startWeek: 1, endWeek: 2, playoffStartWeek: 2, weeks: [
      { week: 1, start: null, end: null, playoff: false, consolation: false, round: null, games: [game(side("t.9", "Bombers", null, 10), side("t.1", "Aces", A.id, 8))] },
      { week: 2, start: null, end: null, playoff: true, consolation: false, round: 1, games: [game(side("t.9", "Bombers", null, 12), side("t.2", "Bats", B.id, 9), { playoff: true, consolation: false })] },
    ] } },
    { leagueId: league.id, season: 2023, kind: "standings", source: "yahoo", data: { format: "h2h_points", categories: [], rows: [], champion: null, runnerUp: null, playoffs: false, leagueName: null, teams: 0 } },
    { leagueId: league.id, season: 2024, kind: "trade_values", source: "yahoo", data: { big: true } },
  ]);
  await d.insert(hostedSeasonArchive).values([
    { leagueId: league.id, season: 2024, standings: [{ rank: 1, franchiseId: null, name: "Bombers", manager: "Gus", managerId: "G1", line: "2-0" }, { rank: 2, franchiseId: A.id, name: "Aces", line: "0-1" }, { rank: 3, franchiseId: B.id, name: "Bats", line: "0-1" }], awards: { champion: null, championName: "Bombers", imported: true, source: "yahoo" } },
    { leagueId: league.id, season: 2025, standings: [{ rank: 1, franchiseId: A.id, name: "Aces", line: "1-0" }, { rank: 2, franchiseId: B.id, name: "Bats", line: "0-1" }], awards: { champion: A.id, championName: "Aces" } },
    { leagueId: league.id, season: 2026, standings: [{ rank: 1, franchiseId: B.id, name: "Bats", line: "2-1" }, { rank: 2, franchiseId: A.id, name: "Aces", line: "1-2" }], awards: { champion: B.id, championName: "Bats" } },
  ]);
  const fin = (season: number, week: number, a: string, b: string, ap: number, bp: number, o: Record<string, unknown> = {}) => ({ leagueId: league.id, week, franchiseA: a, franchiseB: b, startsOn: `${season}-04-0${week}`, endsOn: `${season}-04-0${week}`, status: "final", result: pts(ap, bp), seasonYear: season, ...o });
  await d.insert(hostedMatchups).values([
    fin(2026, 2, B.id, A.id, 7, 3, { playoffRound: 1 }),
    fin(2025, 1, A.id, B.id, 5, 4),
    fin(2026, 1, A.id, B.id, 6, 2),
    fin(2026, 3, A.id, B.id, 4, 1, { playoffRound: 2, bracket: "consolation" }),
    fin(2027, 1, A.id, B.id, 9, 9),
    // A 2024 final played here too: the import wins that season.
    fin(2024, 1, A.id, B.id, 1, 0),
    { leagueId: league.id, week: 2, franchiseA: A.id, franchiseB: B.id, startsOn: "2026-05-01", endsOn: "2026-05-07", status: "scheduled", seasonYear: 2026 },
  ]);
  const [lg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  return { league: lg, A: A.id as string, B: B.id as string, current: [{ id: A.id as string, name: "Aces" }, { id: B.id as string, name: "Bats" }] };
}

test("stampedFinals: only seasons before the league's, season then week order", async () => {
  const { db } = await createTestDb();
  const { league, A, B } = await seed(db);
  const got = await stampedFinals(db as any, league);
  assert.deepEqual(got.map((f) => [f.season, f.week, f.franchiseA === A ? "A" : "B", f.playoffRound, f.bracket]), [[2024, 1, "A", null, null], [2025, 1, "A", null, null], [2026, 1, "A", null, null], [2026, 2, "B", 1, null], [2026, 3, "A", 2, "consolation"]]);
  assert.ok(got.every((f) => f.franchiseB === A || f.franchiseB === B));
  assert.ok(got.every((f) => f.season < 2027), "the league's own season is left out");
});

test("stampedFinals: on a database without bracket and playoff_round, round and bracket read null", async () => {
  const { db, client } = await createTestDb();
  await client.exec(`ALTER TABLE hosted_matchups DROP COLUMN IF EXISTS bracket; ALTER TABLE hosted_matchups DROP COLUMN IF EXISTS playoff_round;`);
  resetSchemaProbe();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Old Schema Teams", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `fh-os-${uniq++}`, state: "predraft", settings: {} }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "A", userId: "u1", claimToken: `fh-os-a-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "B", userId: "u2", claimToken: `fh-os-b-${uniq}`, draftPosition: 2 }]).returning();
  await client.exec(`INSERT INTO hosted_matchups (league_id, week, franchise_a, franchise_b, starts_on, ends_on, status, result, season_year) VALUES ('${league.id}', 1, '${A.id}', '${B.id}', '2026-04-05', '2026-04-11', 'final', '{"kind":"h2h_points","a":9,"b":4,"winner":"a"}', 2026)`);
  const got = await stampedFinals(d, league);
  assert.deepEqual(got.map((f) => [f.season, f.week, f.playoffRound, f.bracket]), [[2026, 1, null, null]]);
  resetSchemaProbe();
});

test("franchiseHistoryInput: every archived season with its source, detail, import standings and one source of finals", async () => {
  const { db } = await createTestDb();
  const { league, A, B, current } = await seed(db);
  const input = await franchiseHistoryInput(db as any, league, current);
  assert.equal(input.on, true);
  assert.deepEqual(input.current, current.map((f: { id: string; name: string }) => ({ ...f, manager: null })), "each franchise with its manager's name (managerNames; none here)");
  assert.deepEqual(input.aliases, { "m:gus": "nobody" }, "the cleaned alias map");
  assert.equal(input.playoffTeams, 2);
  const by = new Map(input.seasons.map((s) => [s.season, s]));
  assert.deepEqual(Array.from(by.keys()).sort(), [2024, 2025, 2026], "archived seasons only: 2023 is still importing, 2027 is under way");
  const s24 = by.get(2024)!, s25 = by.get(2025)!, s26 = by.get(2026)!;
  assert.deepEqual([s24.source, s25.source, s26.source], ["yahoo", "here", "here"]);
  assert.deepEqual([...s24.detail].sort(), ["matchups", "standings"]);
  assert.equal(s24.standings?.champion, "Bombers");
  assert.equal(s25.standings, null, "a season played here has no import standings");
  assert.deepEqual([s24.finalsFrom, s25.finalsFrom, s26.finalsFrom], ["import", "own", "own"]);
  assert.deepEqual(s24.finals.map((f) => [f.week, f.franchiseA, f.franchiseB, f.playoffRound, f.bracket, f.gameFlag]), [[1, "yh:t.9", A, null, null, false], [2, "yh:t.9", B, 1, null, true]], "the import's games, not the 2024 final played here");
  assert.deepEqual(Array.from(s24.unlinked), [["yh:t.9", "Bombers"]]);
  assert.deepEqual(s26.finals.map((f) => [f.week, f.playoffRound, f.bracket]), [[1, null, null], [2, 1, null], [3, 2, "consolation"]]);
  assert.equal(s26.unlinked.size, 0);
});

test("franchiseHistoryInput reads each source once, and nothing more without the archive table", async () => {
  const { db, client } = await createTestDb();
  const { league, current } = await seed(db);
  // Warm the schema probe (table and column checks are cached per process), so only the reads themselves count.
  await franchiseHistoryInput(db as any, league, current);
  _resetImportedFinalsCache();
  const n = countQueries(client);
  n.log = [];
  await franchiseHistoryInput(db as any, league, current);
  const reads = (re: RegExp) => n.log!.filter((x) => re.test(x)).length;
  assert.equal(reads(/from "hosted_season_archive"/), 1, "the archive rows");
  assert.equal(reads(/from "hosted_season_history".*"kind" = \$\d+ and "hosted_season_history"\."season" in/), 1, "the import standings");
  assert.equal(reads(/"data" from "hosted_season_history"/), 2, "the import standings and the imported matchups, once each");
  assert.equal(reads(/from "hosted_matchups"/), 2, "the seasons with finals, and the stamped finals");
  // loadSeasonSources' three (archive rows, detail kinds, seasons with finals), the import standings, importedFinals'
  // fingerprint and its data on a miss, and the stamped finals.
  assert.equal(n.q, 7, n.log!.join("\n"));
  // Without the archive table nothing else is read.
  await client.exec("DROP TABLE hosted_season_archive");
  resetSchemaProbe();
  const off = await franchiseHistoryInput(db as any, league, current);
  assert.deepEqual([off.on, off.seasons.length], [false, 0]);
  n.log = [];
  n.q = 0;
  await franchiseHistoryInput(db as any, league, current);
  assert.ok(n.log.every((x) => !/hosted_season_history|hosted_matchups/.test(x)), n.log.join("\n"));
  resetSchemaProbe();
});
