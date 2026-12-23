/**
 * The Team Log on a season the league played on Yahoo: one team's part of the Yahoo Team Log, read
 * into the ledger path's shapes, so its rows and the Total add up the same way. The team is matched by the identity
 * rule (here only a commissioner's alias links it) and the Yahoo team key; a traded, a dropped, an unmatched and a
 * finished-the-season player each keep the days they started.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { resetSchemaProbe } from "../schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedSeasonHistory } from "../../../shared/models/hostedSeasonHistory";
import { emptySeason, logIndex, appendDay, computeHolds, TEAM_LOG_KIND, TEAM_LOG_LINES, TEAM_LOG_STATE_SEASON, type DayRoster, type GameRow } from "../../../shared/hosted/teamLog";
import { countedSideTotals, splitCounted } from "../../../shared/hosted/teamDayTotals";
import { importedTeamSeason, importedLogSeasons } from "./importedLog";
import { importedLineupLog } from "./lineupLog";

const D = (n: number) => `2025-04-0${n}`;
type P = [ref: string, slot: string];
const side = (ref: string) => (ref.startsWith("y:2") ? "P" as const : "H" as const);
const MLB: Record<string, number | null> = { "y:101": 1001, "y:102": 1002, "y:103": null, "y:201": 2001, "y:301": 3001 };
const NAME: Record<string, string> = { "y:101": "Traded Guy", "y:102": "Dropped Guy", "y:103": "Ninth Guy (Batter)", "y:201": "Ace", "y:301": "Beta Bat" };
const day = (a: P[], b: P[]): DayRoster[] => [
  { owner: "yh:k.t.1", teamKey: "k.t.1", players: a.map(([ref, slot]) => ({ ref, name: NAME[ref], side: side(ref), slot, mlbam: MLB[ref] })) },
  { owner: "yh:k.t.2", teamKey: "k.t.2", players: b.map(([ref, slot]) => ({ ref, name: NAME[ref], side: side(ref), slot, mlbam: MLB[ref] })) },
];

test("importedTeamSeason: a Yahoo season's lineup days and lines for one team, the rows adding up to the Total", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`INSERT INTO players (id, name, team, positions, mlbam_id) VALUES ('pl-101','Traded Guy','SEA','{OF}','1001'), ('pl-102','Dropped Guy','BOS','{1B}','1002'), ('pl-201','Ace','LAD','{SP}','2001')`);
  const [lg] = await d.insert(hostedLeagues).values({
    name: "Yahoo Import", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `il-${Date.now()}`, state: "setup",
    settings: { scoring: { format: "roto_5x5", categories: ["HR", "AVG", "W", "K_P"] }, roster: { slots: { OF: 2, P: 1, BN: 3 } }, yahooImport: { status: "done", userId: "u1" } },
  }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: lg.id, name: "Alpha", userId: "u1", claimToken: `il-a-${Date.now()}`, draftPosition: 1 },
    { leagueId: lg.id, name: "Beta", userId: "u2", claimToken: `il-b-${Date.now()}`, draftPosition: 2 },
  ]).returning();
  // Only the commissioner's alias makes 2025's k.t.1 (manager Jo, under another name) this league's Alpha.
  const league = { id: lg.id, settings: { ...lg.settings, historyAliases: { "m:jo": A.id } } };

  // Apr 1-4 read (the window runs to the 5th). y:101 is traded to Beta on the 3rd, y:102 dropped on the 4th, y:103 has
  // no MLB match and finishes the season with Alpha, y:201 is still on Alpha's roster.
  const row = emptySeason(2025, "yahoo", { start: D(1), end: D(5) }, "k", "t");
  const idx = logIndex(row);
  appendDay(row, idx, D(1), day([["y:101", "OF"], ["y:102", "OF"], ["y:201", "BN"], ["y:103", "BN"]], [["y:301", "OF"]]));
  appendDay(row, idx, D(2), day([["y:101", "BN"], ["y:102", "OF"], ["y:201", "SP"], ["y:103", "OF"]], [["y:301", "OF"]]));
  appendDay(row, idx, D(3), day([["y:102", "OF"], ["y:201", "SP"], ["y:103", "OF"]], [["y:301", "OF"], ["y:101", "OF"]]));
  appendDay(row, idx, D(4), day([["y:201", "SP"], ["y:103", "BN"]], [["y:301", "OF"], ["y:101", "OF"]]));
  const at = (ref: string) => row.players.findIndex((p) => p.ref === ref);
  const logs = new Map<number, GameRow[]>([
    [at("y:101"), [{ date: D(1), stats: { ab: 4, hits: 2, hr: 1 } }, { date: D(3), stats: { ab: 4, hits: 4, hr: 2 } }]],
    [at("y:102"), [{ date: D(1), stats: { ab: 3, hits: 1 } }, { date: D(2), stats: { ab: 4, hits: 2, hr: 1 } }, { date: D(3), stats: { ab: 4 } }]],
    [at("y:201"), [{ date: D(1), stats: { ip: 5, so: 6 } }, { date: D(2), stats: { ip: 6, so: 8, wins: 1, er: 2, h: 4, bb: 1 } }]],
  ]);
  row.holds = computeHolds(row, logs);
  row.linesV = TEAM_LOG_LINES;
  const standings = { format: "roto_5x5", categories: [], champion: null, runnerUp: null, playoffs: false, leagueName: null, teams: 2, rows: [
    { teamKey: "k.t.1", name: "Old Alpha Name", franchiseId: null, manager: "Jo", rank: 1, wins: 0, losses: 0, ties: 0, pct: null, pointsFor: null, gamesBack: null, playoffSeed: null, stats: {} },
    { teamKey: "k.t.2", name: "Beta", franchiseId: B.id, manager: "Bo", rank: 2, wins: 0, losses: 0, ties: 0, pct: null, pointsFor: null, gamesBack: null, playoffSeed: null, stats: {} },
  ] };
  const trade = { key: "t1", type: "trade", status: "successful", at: "2025-04-02T21:00:00Z", teamKey: "k.t.1", teamName: "Old Alpha Name", franchiseId: null, bid: null, trade: null,
    players: [{ name: "Traded Guy", playerId: null, yahooPlayerId: "101", position: "OF", team: "SEA", move: "trade", from: { type: "team", teamKey: "k.t.1", name: null }, to: { type: "team", teamKey: "k.t.2", name: null } }] };
  await d.insert(hostedSeasonHistory).values([
    { leagueId: lg.id, season: 2025, kind: "standings", source: "yahoo", data: standings },
    { leagueId: lg.id, season: 2025, kind: "transactions", source: "yahoo", data: { count: 1, byType: { trade: 1 }, items: [trade] } },
    { leagueId: lg.id, season: 2025, kind: "draft", source: "yahoo", data: { type: null, auction: false, rounds: 1, draftAt: "2025-03-20T23:00:00Z", picks: [{ pick: 1, round: 1, teamKey: "k.t.1", teamName: "Old Alpha Name", franchiseId: null, yahooPlayerId: "201", playerId: null, name: "Ace", position: "SP", team: "LAD", cost: null }] } },
    { leagueId: lg.id, season: 2025, kind: TEAM_LOG_KIND, source: "fanranked", data: row },
    { leagueId: lg.id, season: TEAM_LOG_STATE_SEASON, kind: TEAM_LOG_KIND, source: "fanranked", data: { v: 1, status: "done", userId: "u1", updatedAt: "x", calls: 4, seasons: { "2025": { due: 5, read: 4, complete: false, source: "yahoo" } } } },
  ]);

  assert.deepEqual(await importedLogSeasons(d, league), [2025]);
  assert.equal(await importedTeamSeason(d, { ...league, settings: {} }, A.id, 2025), null, "no finished Yahoo import, no log");
  assert.equal(await importedTeamSeason(d, league, A.id, 2024), null, "a season the log never read");
  assert.equal(await importedTeamSeason(d, { id: lg.id, settings: { ...league.settings, historyAliases: {} } }, A.id, 2025), null, "without the alias, 2025's k.t.1 is not Alpha");
  const imp = (await importedTeamSeason(d, league, A.id, 2025))!;
  assert.deepEqual(imp.days, [D(1), D(2), D(3), D(4)]);
  assert.deepEqual(Array.from(imp.linked).sort(), ["pl-101", "pl-102", "pl-201"]);
  assert.deepEqual(imp.team.countedByDay.get(D(2))!.sort(), ["pl-102", "pl-201", "y:103"]);
  assert.equal(imp.held("pl-101", D(3)), false, "Beta's after the trade");

  const log = importedLineupLog(imp, {
    nameOf: (id: string) => ({ "pl-101": { name: "Traded Guy" }, "pl-102": { name: "Dropped Guy" }, "pl-201": { name: "Ace" } } as Record<string, { name: string }>)[id],
    cats: { hitters: ["HR", "AVG"], pitchers: ["W", "K_P"] }, ctx: null, weights: {}, format: "roto_5x5",
  });
  assert.equal(log.source, "yahoo");
  assert.deepEqual({ from: log.from, to: log.to, days: log.days }, { from: D(1), to: D(4), days: 4 });
  const row_ = (id: string) => [...log.hitters, ...log.pitchers].find((r) => r.playerId === id)!;
  assert.deepEqual(log.hitters.map((r) => r.playerId), ["pl-102", "pl-101", "y:103"], "most lineup games first");
  // Only a day he played counts: y:103 has no MLB match, so no games; Ace pitched the 1st (benched) and the 2nd.
  assert.deepEqual([row_("pl-102").cal, row_("y:103").cal, row_("pl-101").cal, row_("pl-201").cal], ["LLL-", "NNNN", "LN--", "BLNN"]);
  assert.deepEqual([row_("pl-201").inLineup, row_("pl-201").onTeam, row_("pl-201").pct], [1, 2, 50]);
  assert.deepEqual([row_("pl-101").inLineup, row_("pl-101").onTeam, row_("pl-101").pct], [1, 1, 100]);
  // How each came and went: the trade to Beta and the name Yahoo had for it that season, the drop, the draft.
  assert.deepEqual(row_("pl-101").stays, [{ came: "start", on: D(1), left: "traded", off: D(3), to: "Beta" }]);
  assert.deepEqual(row_("pl-102").stays, [{ came: "start", on: D(1), left: "dropped", off: D(4) }]);
  assert.deepEqual(row_("y:103").stays, [{ came: "start", on: D(1), left: "season_end" }]);
  assert.deepEqual(row_("pl-201").stays, [{ came: "draft", on: "2025-03-20", left: "season_end" }]);
  assert.deepEqual([row_("y:103").linked, row_("y:103").name, row_("y:103").played], [false, "Ninth Guy", false]);
  // Started days only: y:101's homers for Beta and y:201's bench start stay out.
  assert.deepEqual([row_("pl-101").stats.HR, row_("pl-101").box.H, row_("pl-101").box.AB], [1, 2, 4]);
  assert.deepEqual([row_("pl-102").stats.HR, row_("pl-102").box.H, row_("pl-102").box.AB], [1, 3, 11]);
  assert.deepEqual([row_("pl-201").stats.W, row_("pl-201").stats.K_P, row_("pl-201").box.IP], [1, 8, 6]);
  // The rows add up to the Total team-day shows for the season.
  const split = splitCounted(imp.team.lines, (id) => !!imp.sideOf.get(id));
  const total = countedSideTotals(split.hitters, ["HR", "AVG"], null, { format: "roto_5x5", weights: {}, playing: 0 });
  const sum = (k: "H" | "AB") => log.hitters.reduce((a, r) => a + Number(r.box[k] ?? 0), 0);
  assert.deepEqual([total.HR, total.H, total.AB], [2, sum("H"), sum("AB")]);
  assert.equal(log.hitters.reduce((a, r) => a + Number(r.stats.HR ?? 0), 0), total.HR);
  // Not in Your Lineup: Ace's bench start on the 1st; y:101's bench day had no game.
  assert.deepEqual(log.bench!.hitters, []);
  assert.deepEqual(log.bench!.pitchers.map((r) => [r.playerId, r.stats.K_P, r.box.IP, r.stats.W]), [["pl-201", 6, 5, 0]]);
  assert.deepEqual([log.bench!.totals.pitchers.K_P, log.bench!.totals.pitchers.IP], [6, 5]);
  const opts = { nameOf: () => undefined, cats: { hitters: ["HR"], pitchers: ["W"] }, ctx: null, weights: {}, format: "roto_5x5" };
  assert.equal(importedLineupLog({ ...imp, bench: null }, opts).bench, null, "a season added up before the log kept bench lines");

  // Beta's own season: its rows, never Alpha's.
  const beta = (await importedTeamSeason(d, league, B.id, 2025))!;
  assert.deepEqual(Array.from(beta.linked).sort(), ["pl-101"]);
  assert.deepEqual(beta.stays.get("pl-101"), [{ came: "trade", on: D(3), from: "Old Alpha Name", left: "season_end" }]);
  assert.equal(beta.team.lines.get("pl-101")?.HR, 2);
  await client.close?.();
});
