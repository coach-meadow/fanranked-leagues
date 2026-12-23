import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import {
  roundRobinPairings, generateSchedule, scoreWeek, h2hStandings, seasonStandings, transitionLeagueState,
} from "./seasonEngine";
import { appendStatEvents } from "./scoring/ledger";
import { addPlayer, setLineup } from "./rosterEngine";
import { DraftEngineError } from "./core/errors";
import { and, eq } from "drizzle-orm";
import { hostedRosters } from "../../shared/models/hostedRosters";

const SEASON = 2027;
let uniq = 900;

async function seed(db: any, settings: any, teams = 4) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Season League", commissionerUserId: "commish", teamCount: teams,
    seasonYear: SEASON, inviteCode: `ssn-${uniq++}`, state: "in_season", settings,
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({
      leagueId: league.id, name: `S${i + 1}`, userId: `u${i + 1}`,
      claimToken: `ssn-ct-${uniq}-${i}`, draftPosition: i + 1,
    }).returning();
    franchises.push(f);
  }
  return { league, franchises };
}

test("roundRobinPairings: every team plays weekly, no self-matches, byes for odd counts", () => {
  const even = roundRobinPairings(["a", "b", "c", "d"], 3);
  for (let w = 1; w <= 3; w++) {
    const weekPairs = even.filter((p) => p.week === w);
    assert.equal(weekPairs.length, 2);
    const teams = weekPairs.flatMap((p) => [p.a, p.b]);
    assert.deepEqual([...teams].sort(), ["a", "b", "c", "d"]);
    assert.ok(weekPairs.every((p) => p.a !== p.b));
  }
  // Opponents differ across the first 3 weeks for team a.
  const aOpp = even.filter((p) => p.week <= 3 && (p.a === "a" || p.b === "a")).map((p) => (p.a === "a" ? p.b : p.a));
  assert.equal(new Set(aOpp).size, 3);

  const odd = roundRobinPairings(["x", "y", "z"], 3);
  for (let w = 1; w <= 3; w++) {
    const weekPairs = odd.filter((p) => p.week === w);
    const byes = weekPairs.filter((p) => p.b === null);
    assert.equal(byes.length, 1);
  }
});

test("generateSchedule writes matchups with week windows and refuses double generation", async () => {
  const { db } = await createTestDb();
  const { league } = await seed(db, { scoring: { format: "h2h_categories" } });
  const windows = [
    { week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" },
    { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" },
  ];
  const r = await generateSchedule(db, league.id, windows);
  assert.deepEqual(r, { inserted: 4, weeks: 2 });
  await assert.rejects(
    generateSchedule(db, league.id, windows),
    (e: DraftEngineError) => e.code === "schedule_exists",
  );
});

test("scoreWeek: lineups + ledger -> category result; unset lineups fall back to active roster", async () => {
  const { db, client } = await createTestDb();
  await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id VARCHAR, is_prospect BOOLEAN DEFAULT false)`);
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('a-of1','A One','NYY','{OF}'), ('a-bench','A Bench','NYY','{OF}'), ('b-sp','B Arm','BOS','{SP}')`);
  const { league, franchises } = await seed(db, {
    scoring: { format: "h2h_categories", categories: ["HR", "SB", "W", "ERA"] },
    roster: { slots: { OF: 2, SP: 1, BN: 2 } },
  }, 2);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "a-of1", { season: SEASON });
  await addPlayer(db, league.id, fA.id, "a-bench", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "b-sp", { season: SEASON });

  // Dynasty leagues score by day from the seated roster (SCV acceptance, Sep 3 2026):
  // fA parks a-bench on the bench; fB leaves everyone auto-seated (whole active roster).
  await db.update(hostedRosters).set({ slot: "BN" }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "a-bench")));

  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" }]);
  await appendStatEvents(db, [
    { sourceEventKey: "g1:a-of1:HR", gameDate: "2027-04-06", playerId: "a-of1", stat: "HR", value: 2 },
    { sourceEventKey: "g1:a-bench:HR", gameDate: "2027-04-06", playerId: "a-bench", stat: "HR", value: 5 }, // benched: must NOT count
    { sourceEventKey: "g2:b-sp:W", gameDate: "2027-04-07", playerId: "b-sp", stat: "W", value: 1 },
    { sourceEventKey: "g2:b-sp:OUTS", gameDate: "2027-04-07", playerId: "b-sp", stat: "OUTS", value: 27 },
    { sourceEventKey: "g2:b-sp:ER", gameDate: "2027-04-07", playerId: "b-sp", stat: "ER", value: 1 },
    // Outside the window: ignored.
    { sourceEventKey: "g9:a-of1:HR", gameDate: "2027-04-20", playerId: "a-of1", stat: "HR", value: 9 },
  ]);

  const r = await scoreWeek(db, league.id, 1);
  assert.equal(r.scored, 1);
  const [m] = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
  const res = m.result as any;
  assert.equal(res.kind, "h2h_categories");
  const hr = res.perCategory.find((c: any) => c.cat === "HR");
  assert.equal(hr.a, 2); // benched player's 5 HR excluded
  assert.equal(hr.winner, "a");
  const w = res.perCategory.find((c: any) => c.cat === "W");
  assert.equal(w.winner, "b");
});

test("h2hStandings aggregates category records; points leagues count matchup wins", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { scoring: { format: "h2h_points", weights: { HR: 3 } } }, 2);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "pa", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "pb", { season: SEASON });
  await generateSchedule(db, league.id, [
    { week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" },
    { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" },
  ]);
  await appendStatEvents(db, [
    { sourceEventKey: "w1:pa:HR", gameDate: "2027-04-06", playerId: "pa", stat: "HR", value: 3 },
    { sourceEventKey: "w1:pb:HR", gameDate: "2027-04-06", playerId: "pb", stat: "HR", value: 1 },
    { sourceEventKey: "w2:pb:HR", gameDate: "2027-04-13", playerId: "pb", stat: "HR", value: 4 },
  ]);
  await scoreWeek(db, league.id, 1);
  await scoreWeek(db, league.id, 2);
  const table = await h2hStandings(db, league.id);
  assert.equal(table.length, 2);
  const a = table.find((t: any) => t.franchiseId === fA.id)!;
  const b = table.find((t: any) => t.franchiseId === fB.id)!;
  assert.deepEqual({ w: a.w, l: a.l }, { w: 1, l: 1 });
  assert.deepEqual({ w: b.w, l: b.l }, { w: 1, l: 1 });
});

test("seasonStandings: roto format ranks franchises from full-roster ledger totals", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, {
    scoring: { format: "roto_5x5", categories: ["HR", "SB"] },
  }, 3);
  const [f1, f2, f3] = franchises;
  await addPlayer(db, league.id, f1.id, "r1", { season: SEASON });
  await addPlayer(db, league.id, f2.id, "r2", { season: SEASON });
  await addPlayer(db, league.id, f3.id, "r3", { season: SEASON });
  await appendStatEvents(db, [
    { sourceEventKey: "s:r1:HR", gameDate: "2027-05-01", playerId: "r1", stat: "HR", value: 10 },
    { sourceEventKey: "s:r2:HR", gameDate: "2027-05-01", playerId: "r2", stat: "HR", value: 5 },
    { sourceEventKey: "s:r2:SB", gameDate: "2027-05-01", playerId: "r2", stat: "SB", value: 8 },
    { sourceEventKey: "s:r3:SB", gameDate: "2027-05-01", playerId: "r3", stat: "SB", value: 2 },
  ]);
  const r: any = await seasonStandings(db, league.id, "2027-04-01", "2027-09-30");
  assert.equal(r.kind, "roto");
  // HR: f1(10)=3, f2(5)=2, f3(0)=1 | SB: f2(8)=3, f3(2)=2, f1(0)=1 -> f2 5, f1 4, f3 3
  assert.equal(r.standings.totals[0].franchiseId, f2.id);
  assert.equal(r.standings.totals[0].points, 5);
});

test("transitionLeagueState: legal path walks the season; illegal jumps rejected; offseason rollover bumps year", async () => {
  const { db } = await createTestDb();
  const { league } = await seed(db, {});
  await db.update(hostedLeagues).set({ state: "setup" }).where(eq(hostedLeagues.id, league.id));
  await transitionLeagueState(db, league.id, "predraft", "commish");
  await transitionLeagueState(db, league.id, "drafting", "commish");
  await transitionLeagueState(db, league.id, "in_season", "commish");
  await assert.rejects(
    transitionLeagueState(db, league.id, "predraft", "commish"),
    (e: DraftEngineError) => e.code === "bad_transition",
  );
  // WP8: undoing a completed draft's last pick reopens the board, so in_season -> drafting is legal, and the redo closes it again.
  await transitionLeagueState(db, league.id, "drafting", "commish");
  await transitionLeagueState(db, league.id, "in_season", "commish");
  await transitionLeagueState(db, league.id, "offseason", "commish");
  const roll = await transitionLeagueState(db, league.id, "predraft", "commish");
  assert.equal(roll.seasonYear, SEASON + 1);
});

test("lineupLockMs: locks at week start (ET), null without a schedule; setLineup honors it", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, {
    scoring: { format: "h2h_categories" },
    roster: { slots: { OF: 1, BN: 2 } },
  }, 2);
  const { lineupLockMs } = await import("./seasonEngine");

  // No schedule yet -> never locks; non-week keys -> never lock.
  assert.equal(await lineupLockMs(db, league.id, `W1-${SEASON}`), null);
  assert.equal(await lineupLockMs(db, league.id, "2027-04-06"), null);

  await generateSchedule(db, league.id, [
    { week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" },
    { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" },
  ]);
  const lock1 = await lineupLockMs(db, league.id, `W1-${SEASON}`);
  assert.equal(lock1, Date.parse("2027-04-05T00:00:00-04:00"));

  // Editing week 1 after it started fails; week 2 before it starts works.
  await addPlayer(db, league.id, franchises[0].id, "lk-of", { season: SEASON });
  const positionsOf = () => ["OF"];
  const duringWeek1 = Date.parse("2027-04-07T12:00:00-04:00");
  await assert.rejects(
    setLineup(db, league.id, franchises[0].id, `W1-${SEASON}`, { OF: ["lk-of"] },
      { positionsOf, lockAtMs: lock1 }, duringWeek1),
    (e: DraftEngineError) => e.code === "lineup_locked",
  );
  const lock2 = await lineupLockMs(db, league.id, `W2-${SEASON}`);
  const r = await setLineup(db, league.id, franchises[0].id, `W2-${SEASON}`, { OF: ["lk-of"] },
    { positionsOf, lockAtMs: lock2 }, duringWeek1);
  assert.deepEqual(r, { ok: true });
});

test("previewWeek computes live results without persisting; currentWeek picks the right window", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, {
    scoring: { format: "h2h_categories", categories: ["HR", "SB"] },
  }, 2);
  const { previewWeek, currentWeek } = await import("./seasonEngine");

  assert.equal(await currentWeek(db, league.id, "2027-04-06"), null); // no schedule

  await generateSchedule(db, league.id, [
    { week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" },
    { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" },
  ]);
  assert.equal(await currentWeek(db, league.id, "2027-04-06"), 1);  // inside week 1
  assert.equal(await currentWeek(db, league.id, "2027-04-01"), 1);  // before season -> first upcoming
  assert.equal(await currentWeek(db, league.id, "2027-05-01"), 2);  // after season -> last

  await addPlayer(db, league.id, franchises[0].id, "pv-bat", { season: SEASON });
  await appendStatEvents(db, [
    { sourceEventKey: "pv1:pv-bat:HR", gameDate: "2027-04-06", playerId: "pv-bat", stat: "HR", value: 2 },
  ]);

  const live = await previewWeek(db, league.id, 1);
  assert.equal(live.length, 1);
  assert.equal(live[0].live, true);
  assert.equal(live[0].result.wins, 1); // HR won, SB tied at 0
  const [mRow] = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
  assert.equal(mRow.status, "scheduled"); // nothing persisted
  assert.equal(mRow.result, null);

  await scoreWeek(db, league.id, 1);
  const after = await previewWeek(db, league.id, 1);
  assert.equal(after[0].live, false); // finalized matchups return stored results
});

test("after rollover the next season schedules and standings count only that season (hardening plan 1.1)", async () => {
  const { db } = await createTestDb();
  const { league } = await seed(db, { scoring: { format: "h2h_categories", categories: ["HR"] } });
  await generateSchedule(db, league.id, [
    { week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" },
    { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" },
  ]);
  await scoreWeek(db, league.id, 1);
  await scoreWeek(db, league.id, 2);
  const before = await h2hStandings(db, league.id);
  assert.ok(before.some((r) => r.w + r.l + r.t > 0));
  // The season closes: rows are stamped, the year advances.
  const { stampMatchupSeason, currentWeek } = await import("./seasonEngine");
  // Rows written before migration 0072 carry no season; rollover stamps them.
  await db.update(hostedMatchups).set({ seasonYear: null }).where(eq(hostedMatchups.leagueId, league.id));
  assert.equal(await stampMatchupSeason(db, league.id, SEASON), 4);
  await db.update(hostedLeagues).set({ seasonYear: SEASON + 1 }).where(eq(hostedLeagues.id, league.id));
  const next = await generateSchedule(db, league.id, [
    { week: 1, startsOn: "2028-04-03", endsOn: "2028-04-09" },
  ]);
  assert.deepEqual(next, { inserted: 2, weeks: 1 });
  const after = await h2hStandings(db, league.id);
  assert.ok(after.every((r) => r.w + r.l + r.t === 0));
  assert.equal(await currentWeek(db, league.id, "2028-04-05"), 1);
  const all = await db.select({ week: hostedMatchups.week, seasonYear: hostedMatchups.seasonYear }).from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
  assert.equal(all.length, 6);
  assert.equal(all.filter((m) => m.seasonYear === SEASON).length, 4);
  assert.equal(all.filter((m) => m.seasonYear === SEASON + 1).length, 2);
});

test("generateSchedule at 64 teams: every team plays each week, the schedule stops at the league's week count, and 63 teams take byes", async () => {
  const { db } = await createTestDb();
  const windows = [
    { week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" },
    { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" },
    { week: 3, startsOn: "2027-04-19", endsOn: "2027-04-25" },
  ];
  const big = await seed(db, { scoring: { format: "h2h_points", weights: { HR: 1 } } }, 64);
  // A full round robin would take 63 weeks; three windows mean three weeks, not a failure.
  const r = await generateSchedule(db, big.league.id, windows);
  assert.deepEqual(r, { inserted: 96, weeks: 3 });
  const rows = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, big.league.id));
  for (const week of [1, 2, 3]) {
    const seen = rows.filter((m: any) => m.week === week).flatMap((m: any) => [m.franchiseA, m.franchiseB]);
    assert.equal(seen.length, 64);
    assert.equal(new Set(seen).size, 64);
    assert.ok(seen.every(Boolean));
  }
  assert.ok(rows.every((m: any) => m.week <= 3));

  const odd = await seed(db, { scoring: { format: "h2h_categories" } }, 63);
  const o = await generateSchedule(db, odd.league.id, windows);
  assert.deepEqual(o, { inserted: 96, weeks: 3 });
  const oddRows = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, odd.league.id));
  const byes = oddRows.filter((m: any) => m.franchiseB == null);
  assert.equal(byes.length, 3);
  assert.equal(new Set(byes.map((m: any) => m.franchiseA)).size, 3);
});
