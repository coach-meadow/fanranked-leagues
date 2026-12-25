/** Lineup Grade: the hindsight-best lineup in category and points leagues, and what the bench cost. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { appendStatEvents } from "./scoring/ledger";
import { resetDayTotalsCache } from "./seasonEngine";
import { leagueLineupGrades, lineupGradeView, lineupGradeApplies, resetLineupGradeCache, resetOptimalCache } from "./optimalLineup";
import { etDate } from "./scoring/statSync";
import { resetSchemaProbe } from "./schemaProbe";
import { bumpAllLeagues, bumpLeague } from "./leagueReadCache";
import { playerDailyLines, playerDailyTotals } from "./fun/roundTotals";
import { hostedDaySchedule } from "../../shared/models/hostedFun";

let uniq = 9100;
const shift = (iso: string, days: number) => { const t = new Date(`${iso}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + days); return t.toISOString().slice(0, 10); };

async function seed(settings: any) {
  resetSchemaProbe(); resetDayTotalsCache(); resetOptimalCache(); resetLineupGradeCache();
  const { db, client } = await createTestDb();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('lg-1','Jake Starter','KC','{OF}'), ('lg-2','Corbin Bench','AZ','{OF}'), ('lg-3','Other Guy','SEA','{OF}')`);
  const today = etDate(Date.now());
  const [league] = await db.insert(hostedLeagues).values({
    name: "Grade League", commissionerUserId: "commish", teamCount: 2, seasonYear: Number(today.slice(0, 4)), inviteCode: `lg-${uniq++}`,
    state: "in_season", kind: "dynasty", settings: { roster: { slots: { OF: 1, BN: 1 } }, ...settings },
  }).returning();
  const fs: any[] = [];
  for (let i = 0; i < 2; i++) fs.push((await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `lg-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning())[0]);
  const [A, B] = fs;
  await db.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: "lg-1", slot: "OF", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "lg-2", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: B.id, playerId: "lg-3", slot: "OF", acquiredVia: "draft" },
  ]);
  const d1 = shift(today, -2), d2 = shift(today, -1);
  await db.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: d1, endsOn: d2, status: "final" });
  return { db, league, A, B, d1, d2 };
}

test("categories: the bench cost a category and the week; the miss names who sat and who started", async () => {
  const { db, league, A, B, d1, d2 } = await seed({ scoring: { format: "h2h_categories", categories: ["SB", "HR"] } });
  assert.equal(lineupGradeApplies(league), true);
  await appendStatEvents(db, [
    { sourceEventKey: "lg:1", gameDate: d1, playerId: "lg-1", stat: "AB", value: 4 },
    { sourceEventKey: "lg:2", gameDate: d1, playerId: "lg-2", stat: "SB", value: 2 },
    { sourceEventKey: "lg:2h", gameDate: d1, playerId: "lg-2", stat: "R", value: 1 },
    { sourceEventKey: "lg:3", gameDate: d2, playerId: "lg-3", stat: "SB", value: 1 },
  ]);
  const g = (await leagueLineupGrades(db, league, [A.id, B.id]))!;
  assert.equal(g.kind, "categories");
  assert.equal(g.h2h, true);
  assert.equal(g.costs, true);
  const a = g.rows.find((r) => r.franchiseId === A.id)!, b = g.rows.find((r) => r.franchiseId === B.id)!;
  assert.equal(a.efficiency, 0, "the seated lineup produced nothing the best one counted");
  assert.equal(b.efficiency, 100);
  assert.equal(a.catsLost, 1);
  assert.equal(a.flipped, 1);
  assert.equal(b.catsLost, 0);
  assert.equal(a.rank, 2); assert.equal(b.rank, 1);
  assert.deepEqual(a.lastWeek!.days.map((d) => d.date), [d1, d2]);
  assert.equal(a.lastWeek!.days[0].efficiency, 0);
  assert.equal(a.lastWeek!.days[1].efficiency, null, "a day the best lineup was worth nothing has no grade");
  const v = await lineupGradeView(db, league, [A.id, B.id], A.id);
  assert.equal(v.miss!.date, d1);
  assert.equal(v.miss!.sat.name, "Corbin Bench");
  assert.equal(v.miss!.started.name, "Jake Starter");
  assert.deepEqual([v.miss!.sat.team, v.miss!.started.team], ["AZ", "KC"], "each man's club, for his badge");
  assert.deepEqual(v.miss!.sat.positions, ["OF"]);
  assert.equal(v.miss!.sat.line.SB, 2);
  const cost = v.miss!.cost as any;
  assert.equal(cost.kind, "categories");
  assert.deepEqual(cost.lost.map((l: any) => l.cat), ["SB"]);
  assert.deepEqual(cost.actual, { w: 0, l: 1, t: 1 });
  assert.deepEqual(cost.would, { w: 1, l: 0, t: 1 });
  assert.equal(cost.flipped, true);
});

test("points: bench points and a flipped week; a best ball league has no grade", async () => {
  const { db, league, A, B, d1 } = await seed({ scoring: { format: "h2h_points", weights: { HR: 3 } } });
  await appendStatEvents(db, [
    { sourceEventKey: "lgp:1", gameDate: d1, playerId: "lg-1", stat: "HR", value: 1 },
    { sourceEventKey: "lgp:2", gameDate: d1, playerId: "lg-2", stat: "HR", value: 3 },
    { sourceEventKey: "lgp:3", gameDate: d1, playerId: "lg-3", stat: "HR", value: 2 },
  ]);
  const g = (await leagueLineupGrades(db, league, [A.id, B.id]))!;
  const a = g.rows.find((r) => r.franchiseId === A.id)!;
  assert.equal(g.kind, "points");
  assert.equal(a.efficiency, 33.3);
  assert.equal(a.benchPoints, 6);
  assert.equal(a.flipped, 1);
  assert.equal(a.catsLost, null);
  assert.deepEqual(g.misses[A.id]!.cost, { kind: "points", points: 6, flipped: true });
  assert.equal(lineupGradeApplies({ ...league, settings: { ...(league.settings as any), rules: { bestBall: true } } }), false);
});

test("a cap league grades efficiency but never counts what the bench cost", async () => {
  const { db, league, A, B } = await seed({ scoring: { format: "h2h_categories", categories: ["SB"] }, rules: { gamesCapPerSlot: 5 } });
  const g = (await leagueLineupGrades(db, league, [A.id, B.id]))!;
  assert.equal(g.costs, false);
  assert.equal(g.rows[0].catsLost, null);
  assert.equal(g.rows[0].flipped, null);
});

test("several opponents a week: the cost counts every opponent, not only the last one", async () => {
  const { db, league, A, B, d1, d2 } = await seed({ scoring: { format: "h2h_points", weights: { HR: 3 } } });
  const [C] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "T3", userId: "u3", claimToken: `lg-ct-c-${uniq++}`, draftPosition: 3 }).returning();
  // A plays B (who outscores A's seated lineup) and then C (who scored nothing): the swap flips the game with B.
  await db.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: C.id, startsOn: d1, endsOn: d2, status: "final" });
  await appendStatEvents(db, [
    { sourceEventKey: "lgk:1", gameDate: d1, playerId: "lg-1", stat: "HR", value: 1 },
    { sourceEventKey: "lgk:2", gameDate: d1, playerId: "lg-2", stat: "HR", value: 3 },
    { sourceEventKey: "lgk:3", gameDate: d1, playerId: "lg-3", stat: "HR", value: 2 },
  ]);
  const g = (await leagueLineupGrades(db, league, [A.id, B.id, C.id]))!;
  const a = g.rows.find((r) => r.franchiseId === A.id)!;
  assert.equal(a.flipped, 1, "one game flips, the other does not");
  assert.deepEqual(g.misses[A.id]!.cost, { kind: "points", points: 6, flipped: true });
  assert.equal(g.rows.find((r) => r.franchiseId === C.id)!.flipped, 0);
  void B;
});

test("a sample league's grade is held through a write elsewhere and dropped by a write to it", async () => {
  const { db, league, A, B, d1 } = await seed({ scoring: { format: "h2h_points", weights: { HR: 3 } } });
  const sample = { ...league, visibility: "sample" };
  const fids = [A.id, B.id];
  const benched = async () => (await leagueLineupGrades(db, sample, fids))!.rows.find((r) => r.franchiseId === A.id)!.benchPoints;
  assert.equal(await benched(), 0);
  await appendStatEvents(db, [{ sourceEventKey: "lgs:1", gameDate: d1, playerId: "lg-2", stat: "HR", value: 2 }]);
  bumpAllLeagues();
  bumpLeague("another-league");
  assert.equal(await benched(), 0, "a write that names no league, or another one, leaves it");
  bumpLeague(league.id);
  assert.equal(await benched(), 6, "a write to the sample works it out again");
});

test("playerDailyLines: the same lines as playerDailyTotals, whatever a league leaves out", async () => {
  const { db, d1, d2 } = await seed({ scoring: { format: "h2h_points", weights: { HR: 3 } } });
  const game = { gameDate: d1, homeTeamId: 1, awayTeamId: 2 };
  await db.insert(hostedDaySchedule).values([{ ...game, gamePk: 1, gameType: "R" }, { ...game, gamePk: 2, gameType: "F", seriesRound: "WC" }]);
  await appendStatEvents(db, [
    { sourceEventKey: "pdl:1", gameDate: d1, gamePk: 1, playerId: "lg-1", stat: "H", value: 1 },
    { sourceEventKey: "pdl:2", gameDate: d1, gamePk: 2, playerId: "lg-1", stat: "H", value: 2 },
    { sourceEventKey: "pdl:3", gameDate: d1, gamePk: 2, playerId: "lg-1", stat: "HR_DIST", value: 401.5 },
    { sourceEventKey: "pdl:4", gameDate: d2, playerId: "lg-1", stat: "R", value: 1 },
    { sourceEventKey: "pdl:5", gameDate: d2, playerId: "lg-1", stat: "SB", value: 1 },
    { sourceEventKey: "pdl:5:rev", gameDate: d2, playerId: "lg-1", stat: "SB", value: -1 },
  ]);
  const ids = ["lg-1", "lg-2", "nobody"];
  const lines = (m: Map<string, Map<string, { line: Record<string, number> }>>) => Object.fromEntries(Array.from(m, ([id, days]) => [id, Object.fromEntries(Array.from(days, ([d, v]) => [d, v.line]))]));
  const all = lines(await playerDailyLines(db, ids, d1, d2));
  assert.deepEqual(all["lg-1"], { [d1]: { H: 3, HR_DIST: 401.5 }, [d2]: { R: 1, SB: 0 } });
  const none = { dates: [], gamePks: [] };
  for (const ex of [null, { ...none, dates: [d1] }, { ...none, gamePks: [2] }, { ...none, regularSeason: true }, { ...none, perGame: { games: true, key: "g" } }]) {
    assert.deepEqual(lines(await playerDailyLines(db, ids, d1, d2, ex)), lines(await playerDailyTotals(db, ids, d1, d2, ex)), JSON.stringify(ex));
  }
  assert.equal((await playerDailyLines(db, [], d1, d2)).size, 0);
});
