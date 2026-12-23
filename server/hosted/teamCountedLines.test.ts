import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedScoringEvents } from "../../shared/models/hostedScoring";
import { startersOn, snapshotDay } from "./dayLineups";
import { previewWeek, resetDayTotalsCache, teamCountedLines } from "./seasonEngine";
import { etDate } from "./scoring/statSync";
import { resetSchemaProbe } from "./schemaProbe";
import { pointsScore, sumStatLines } from "../../shared/hosted/scoringFormats";
import { playerTotalsForRuns, playerGamesPlayed, ledgerGamesByDate } from "./scoring/ledger";
import { eq } from "drizzle-orm";

let uniq = 20260;
const shift = (iso: string, days: number) => { const t = new Date(`${iso}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + days); return t.toISOString().slice(0, 10); };

test("teamCountedLines: My Team totals count each day's starters from the ledger and match the week's matchup score", async () => {
  resetSchemaProbe();
  resetDayTotalsCache();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id VARCHAR, is_prospect BOOLEAN DEFAULT false)`);
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('tc-c','Cat','NYY','{C}'), ('tc-of1','Out One','BOS','{OF}'), ('tc-of2','Out Two','SEA','{OF}'), ('tc-of3','Out Three','LAD','{OF}'), ('tc-b','Beta Bat','TB','{OF}')`);
  const today = etDate(Date.now());
  const d1 = shift(today, -2), d2 = shift(today, -1);
  const [league] = await d.insert(hostedLeagues).values({
    name: "Team Totals", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: Number(today.slice(0, 4)), inviteCode: `tc-${uniq++}`, state: "in_season",
    settings: { scoring: { format: "h2h_points", weights: { HR: 4, H: 1 } }, roster: { slots: { C: 1, OF: 2, BN: 2, IR: 1 } } },
  }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `tc-a-${uniq}`, draftPosition: 1 },
    { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `tc-b-${uniq}`, draftPosition: 2 },
  ]).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: "tc-c", slot: "C", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "tc-of1", slot: "OF", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "tc-of2", slot: "OF", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "tc-of3", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: B.id, playerId: "tc-b", slot: "OF", acquiredVia: "draft" },
  ]);
  await d.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: d1, endsOn: today, status: "scheduled" });
  const ev = (pid: string, date: string, stat: string, gamePk: number, value = "1") => ({ sourceEventKey: `${gamePk}:${pid}:${stat}`, gameDate: date, gamePk, playerId: pid, stat, value });
  await d.insert(hostedScoringEvents).values([
    ev("tc-c", d1, "H", 1), ev("tc-of1", d1, "HR", 1), ev("tc-of3", d1, "HR", 1), // of3 homers from the bench on d1
    ev("tc-of2", d2, "H", 2, "2"), ev("tc-of3", d2, "HR", 2),
    ev("tc-c", today, "HR", 3), ev("tc-b", d1, "HR", 1),
  ]);
  // d1 is frozen with of3 on the bench; then of3 and of2 swap, so d2 (no snapshot) and today seat of3.
  assert.equal(await snapshotDay(d, league, d1), 2);
  await d.update(hostedRosters).set({ slot: "OF" }).where(eq(hostedRosters.playerId, "tc-of3"));
  await d.update(hostedRosters).set({ slot: "bench" }).where(eq(hostedRosters.playerId, "tc-of2"));
  assert.ok(!(await startersOn(d, league, A.id, d1, today)).includes("tc-of3"));

  const days = [d1, d2, today];
  const { lines, countedByDay } = await teamCountedLines(d, league, A.id, days, today);
  assert.ok(!countedByDay.get(d1)!.includes("tc-of3"), "the benched homer on d1 does not count");
  assert.deepEqual(lines.get("tc-of3"), { HR: 1 }, "of3 counts only the day he started");
  assert.equal(lines.get("tc-of2"), undefined, "of2's two hits came from the bench on d2");
  const teamPoints = pointsScore(sumStatLines(Array.from(lines.values())), league.settings.scoring.weights);
  const [row] = await previewWeek(d, league.id, 1);
  assert.equal(row.result.a, teamPoints, "My Team's range total equals the matchup score");
  assert.equal(teamPoints, 1 + 4 + 4 + 4);
  // A single day is the same read with one day.
  const one = await teamCountedLines(d, league, A.id, [d1], today);
  assert.equal(pointsScore(sumStatLines(Array.from(one.lines.values())), league.settings.scoring.weights), 1 + 4);

  // Ledger helpers: runs, games played and per-date coverage.
  const runs = await playerTotalsForRuns(d, [{ playerId: "tc-of3", from: d2, to: today }, { playerId: "tc-c", from: d1, to: d1 }]);
  assert.deepEqual(runs.get("tc-of3"), { HR: 1 });
  assert.deepEqual(runs.get("tc-c"), { H: 1 });
  const gp = await playerGamesPlayed(d, ["tc-c", "tc-of3", "tc-of2"], d1, today);
  assert.equal(gp.get("tc-c"), 2); assert.equal(gp.get("tc-of3"), 2); assert.equal(gp.get("tc-of2"), 1);
  const cov = await ledgerGamesByDate(d, d1, today);
  assert.deepEqual(Array.from(cov.get(d1)!.gamePks), [1]);
  assert.equal(cov.get(d1)!.rows, 4);
  await client.close?.();
});
