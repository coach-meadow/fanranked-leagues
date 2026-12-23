/**
 * Weekly best ball (Best Ball 40 plan F8, Oct 15 2026), the server side: only a server template can make a best ball
 * league weekly (bestBallLeague is not a settings section), a later settings change can't add head-to-head or a cap to
 * a weekly league, and the invite page counts its 27 weeks and says it sets the lineup itself. Scoring (FINDINGS R2,
 * Oct 17 2026): one lineup per week from the week's totals, held every day, read the same by every reader.
 */
import { test } from "node:test";
import { BEST_BALL_SLOTS } from "../../shared/hosted/setup";
import { BEST_BALL_DRAFT_CAPS } from "../../shared/hosted/bestBallLeague";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { resetSchemaProbe } from "./schemaProbe";
import { withLeagueTypeFormat } from "./leagueSetup";
import { updateLeagueSettings } from "./leagueSettings";
import { invitePreview, inviteSteps } from "./invitePreview";
import { bestBallPeriodOf } from "../../shared/hosted/bestBallLeague";
import { DEFAULT_POINTS_WEIGHTS } from "../../shared/hosted/scoringFormats";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedScoringEvents } from "../../shared/models/hostedScoring";
import { bestBallOn, bestBallStartersByDay, bestBallStartersOn, countedStartersByDay, countedSeatsByDay, countedDaySettled, daysBetween } from "./dayLineups";
import { seasonStandings, seasonStandingsRows, teamCountedLines, resetDayTotalsCache } from "./seasonEngine";
import { etDate } from "./scoring/statSync";

let uniq = 9500;
const POINTS = { format: "points", weights: { ...DEFAULT_POINTS_WEIGHTS } };
const weekly = (extra: any = {}) => withLeagueTypeFormat("best_ball", { scoring: POINTS, rules: {}, bestBallLeague: { period: "week" }, ...extra }, { teamCount: 12, seasonYear: 2027 });

async function seed(settings: any) {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`create table if not exists users (id varchar primary key, email varchar, first_name varchar, last_name varchar, profile_image_url varchar)`);
  const tag = uniq++;
  const [league] = await d.insert(hostedLeagues).values({ name: "Best Ball 40", kind: "dynasty", leagueType: "redraft", commissionerUserId: "admin", teamCount: 2, seasonYear: 2027, inviteCode: `bbw-${tag}`, state: "predraft", settings }).returning();
  await d.insert(hostedFranchises).values([0, 1].map((i) => ({ leagueId: league.id, name: `W${i + 1}`, userId: i === 0 ? "u1" : null, claimToken: `bbw-ct-${tag}-${i}`, draftPosition: i + 1 })));
  return { db: d, league };
}

test("create: a template's weekly period is kept; head-to-head or a cap with it is refused", () => {
  assert.equal(bestBallPeriodOf(weekly()), "week");
  // One best ball standard: a new season-points league picks weekly; head-to-head points or a cap picks daily.
  const created = (extra: any = {}) => withLeagueTypeFormat("best_ball", { scoring: POINTS, rules: {}, ...extra }, { teamCount: 12, seasonYear: 2027 });
  assert.equal(bestBallPeriodOf(created()), "week");
  assert.equal(bestBallPeriodOf(created({ scoring: { format: "h2h_points" } })), "day");
  assert.equal(bestBallPeriodOf(created({ rules: { ipMax: 60 } })), "day");
  // The standard draft caps ride only with the standard 40-man roster; a roster of its own drafts freely.
  assert.deepEqual(created({ roster: { slots: { ...BEST_BALL_SLOTS } } }).bestBallLeague.draftCaps, { ...BEST_BALL_DRAFT_CAPS });
  assert.equal(created({ roster: { slots: { ...BEST_BALL_SLOTS, P: 12 } } }).bestBallLeague.draftCaps, undefined);
  assert.throws(() => weekly({ scoring: { format: "h2h_points" } }), { code: "invalid_settings", message: /season points, not head-to-head/ });
  assert.throws(() => weekly({ rules: { ipMax: 60 } }), { code: "invalid_settings", message: /no games, starts or innings caps/ });
});

test("settings: the period can't be written, and a cap or head-to-head can't be added to a weekly league", async () => {
  const { db, league } = await seed(weekly());
  await assert.rejects(updateLeagueSettings(db, league.id, { bestBallLeague: { period: "day" } } as any, "admin"), /unknown settings section/);
  await assert.rejects(updateLeagueSettings(db, league.id, { rules: { gamesCapPerSlot: 7 } } as any, "admin"), /no games, starts or innings caps/);
  await assert.rejects(updateLeagueSettings(db, league.id, { scoring: { format: "h2h_points" } } as any, "admin"), /season points, not head-to-head/);
});

test("invite page: a weekly league counts 27 weeks from Opening Day and sets the lineup itself", async () => {
  const { db, league } = await seed(weekly());
  const page = await invitePreview(db, league as any, { userId: null });
  assert.equal(page.season.weeks, 27);
  assert.equal(page.season.firstWeekEnds, "2027-03-28");
  const season = page.steps.find((s) => s.key === "season")!;
  assert.equal(season.detail, "Weekly best ball, Monday to Sunday. First week scores through Sun, Mar 28.");
  const inSeason = inviteSteps({ state: "in_season", leagueType: "redraft", draft: null, season: page.season, keepers: null, pinnedName: null, rosterCount: 0, lineupCadence: "daily", bestBall: "week" });
  assert.deepEqual(inSeason[1], { key: "lineup", title: "Your Best Lineup Is Set for You", detail: "Every week, Monday to Sunday, the highest-scoring legal lineup on your roster counts. There is nothing to set.", at: null });
  const daily = inviteSteps({ state: "in_season", leagueType: "redraft", draft: null, season: page.season, keepers: null, pinnedName: null, rosterCount: 0, lineupCadence: "daily", bestBall: "day" });
  assert.match(daily[1].detail, /^Every day, /);
  const plain = inviteSteps({ state: "in_season", leagueType: "redraft", draft: null, season: page.season, keepers: null, pinnedName: null, rosterCount: 0, lineupCadence: "daily" });
  assert.equal(plain[1].detail, "Tonight's lineup locks at first pitch.", "other leagues unchanged");
});

// ── Weekly scoring (FINDINGS R2, Oct 17 2026) ────────────────────────────────

/**
 * A best ball league with one OF seat over a fixed calendar: Thursday Jun 4 2026 opens the season, so week 1 is Jun 4
 * to Jun 7 and week 2 Jun 8 to Jun 14 (one point a homer). A homers 3 on Thursday; B once Friday, once Saturday, twice
 * Sunday (4); in week 2 A twice Monday, B once Tuesday. Picked daily: A Thursday, B Friday to Sunday, A Monday, B
 * Tuesday (10). Picked weekly: B all of week 1 (4, Thursday counts his 0), A all of week 2 (2), 6 in all.
 */
async function seedWeekly(period: "day" | "week") {
  resetSchemaProbe();
  resetDayTotalsCache();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id VARCHAR, is_prospect BOOLEAN DEFAULT false)`);
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('bbw-a','Aye','NYY','{OF}'), ('bbw-b','Bee','BOS','{OF}') ON CONFLICT DO NOTHING`);
  const tag = uniq++;
  const settings = {
    ...withLeagueTypeFormat("best_ball", { scoring: { format: "points", weights: { HR: 1 } }, rules: {}, bestBallLeague: { period } }, { teamCount: 2, seasonYear: 2026 }),
    roster: { slots: { OF: 1, BN: 1 } },
    calendar: { openingDay: "2026-06-04", seasonEnd: "2026-06-21" },
  };
  const [league] = await d.insert(hostedLeagues).values({ name: "Weekly", kind: "dynasty", leagueType: "redraft", commissionerUserId: "admin", teamCount: 2, seasonYear: 2026, inviteCode: `bbw-s-${tag}`, state: "in_season", settings }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([0, 1].map((i) => ({ leagueId: league.id, name: `W${i + 1}`, userId: `u${i}`, claimToken: `bbw-s-${tag}-${i}`, draftPosition: i + 1 }))).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: "bbw-a", slot: "OF", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "bbw-b", slot: "BN", acquiredVia: "draft" },
  ]);
  const hr = (pid: string, date: string, n = 1) => ({ sourceEventKey: `${pid}-${date}-HR-${tag}`, gameDate: date, playerId: pid, stat: "HR", value: String(n) });
  await d.insert(hostedScoringEvents).values([hr("bbw-a", "2026-06-04", 3), hr("bbw-b", "2026-06-05"), hr("bbw-b", "2026-06-06"), hr("bbw-b", "2026-06-07", 2), hr("bbw-a", "2026-06-08", 2), hr("bbw-b", "2026-06-09")]);
  return { d, client, league, A, B };
}

test("weekly best ball (R2): one lineup per Monday-to-Sunday week from the week's totals, held every day, whatever days a reader asks for", async () => {
  const { d, client, league, A } = await seedWeekly("week");
  const today = etDate(Date.now());
  assert.equal(bestBallPeriodOf(league.settings), "week");
  assert.equal(bestBallOn(league), true);
  // Week 1 (Thu Jun 4 to Sun Jun 7): A 3, B 4, so B starts all four days, Thursday included.
  const wk1 = await bestBallStartersByDay(d, league, A.id, daysBetween("2026-06-04", "2026-06-07"), today);
  for (const day of daysBetween("2026-06-04", "2026-06-07")) assert.deepEqual(wk1.get(day)!.starters, ["bbw-b"], day);
  assert.deepEqual(wk1.get("2026-06-04")!.totals, {}, "B did nothing Thursday");
  assert.deepEqual(wk1.get("2026-06-04")!.bySlot, { OF: ["bbw-b"] });
  // One day alone reads the same weekly pick.
  assert.deepEqual(await bestBallStartersOn(d, league, A.id, "2026-06-04", today), ["bbw-b"]);
  assert.deepEqual((await countedStartersByDay(d, league, A.id, ["2026-06-04"], today)).get("2026-06-04"), ["bbw-b"]);
  assert.deepEqual((await countedSeatsByDay(d, league, A.id, ["2026-06-04"], today)).get("2026-06-04"), { starters: ["bbw-b"], slotOf: { "bbw-b": "OF" } });
  // Week 2 starts Monday: A 2, B 1, so A starts.
  assert.deepEqual(await bestBallStartersOn(d, league, A.id, "2026-06-09", today), ["bbw-a"]);
  // The optimal-lineup column still picks per day.
  const daily = await bestBallStartersByDay(d, league, A.id, ["2026-06-04"], today, { period: "day" });
  assert.deepEqual(daily.get("2026-06-04")!.starters, ["bbw-a"]);

  // Season standings, the team-day totals and a partial range all count the held lineups: week 1 4, week 2 2.
  const pts = async (from: string, to: string) => Number(seasonStandingsRows(await seasonStandings(d, league.id, from, to)).find((r: any) => r.franchiseId === A.id)?.points ?? NaN);
  assert.equal(await pts("2026-06-01", "2026-06-30"), 6);
  assert.equal(await pts("2026-06-04", "2026-06-05"), 1, "Thursday counts B's 0, not A's 3");
  const team = await teamCountedLines(d, league, A.id, daysBetween("2026-06-04", "2026-06-07"), today);
  assert.deepEqual(Array.from(team.lines.keys()), ["bbw-b"]);
  assert.equal(team.lines.get("bbw-b")!.HR, 4);
  // A result cache keeps a weekly day only once its whole week is over.
  const settled = countedDaySettled(league, "2026-06-06");
  assert.equal(settled("2026-06-05"), false, "Friday's pick can still change on Saturday or Sunday");
  assert.equal(countedDaySettled(league, "2026-06-08")("2026-06-05"), true);
  await client.close?.();
});

test("daily best ball is unchanged: each day picks its own best lineup", async () => {
  const { d, client, league, A } = await seedWeekly("day");
  const today = etDate(Date.now());
  assert.equal(bestBallPeriodOf(league.settings), "day");
  assert.deepEqual(await bestBallStartersOn(d, league, A.id, "2026-06-04", today), ["bbw-a"]);
  assert.deepEqual(await bestBallStartersOn(d, league, A.id, "2026-06-05", today), ["bbw-b"]);
  const standings = seasonStandingsRows(await seasonStandings(d, league.id, "2026-06-01", "2026-06-30"));
  assert.equal(Number(standings.find((r: any) => r.franchiseId === A.id)?.points), 3 + 1 + 1 + 2 + 2 + 1);
  assert.equal(countedDaySettled(league, "2026-06-06")("2026-06-05"), true, "a daily pick settles when its day ends");
  await client.close?.();
});
