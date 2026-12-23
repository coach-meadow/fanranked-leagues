/**
 * The scoring options that match Fantrax: Games Minimum, Minimum Fantasy Points per Game, Count 0-0
 * Results, and the matchup and playoff tie-breakers. Each is off by default, and a change never reaches a week that
 * was over before it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { generateSchedule, scoreWeek, rescoreWeek, previewWeek, seasonStandings, h2hStandings, resetDayTotalsCache, splitBySide, playedGames, teamCountedLines } from "./seasonEngine";
import { matchupRecap } from "./recap";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { ledgerRangeTotals, rangeStatsFor } from "./fun/playersRange";
import { floorRead, scoringRead } from "../../shared/hosted/scoringExtras";
import { pointsScore, sumStatLines } from "../../shared/hosted/scoringFormats";
import { etDate, shiftIsoDay } from "../../shared/hosted/etTime";
import { startPlayoffs, advancePlayoffs } from "./playoffEngine";
import { sideOutcome } from "../../shared/hosted/bracket";
import { addPerGame, appendStatEvents, gameFloorTotals, playerTotalsByDay } from "./scoring/ledger";
import { addPlayer } from "./rosterEngine";
import { updateLeagueSettings } from "./leagueSettings";
import { resetSchemaProbe } from "./schemaProbe";
import { runWithClock } from "../lib/clock";

const SEASON = 2027;
let uniq = 9100;

async function seed(db: any, settings: any, teams: number) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Options League", commissionerUserId: "commish", teamCount: teams,
    seasonYear: SEASON, inviteCode: `so-${uniq++}`, state: "in_season", settings,
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `O${i + 1}`, userId: `u${i + 1}`, claimToken: `so-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  return { league, franchises, ids: franchises.map((f) => f.id as string) };
}

/** A dynasty league with lineup slots: it scores each day's seats. */
async function seedDaily(db: any, settings: any, teams: number, seasonYear: number) {
  const s = await seed(db, settings, teams);
  await db.update(hostedLeagues).set({ kind: "dynasty", seasonYear }).where(eq(hostedLeagues.id, s.league.id));
  return { ...s, league: { ...s.league, kind: "dynasty", seasonYear } };
}

const WEEK1 = [{ week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" }];
const WEEKS = [...WEEK1, { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" }];
const firstRow = async (db: any, leagueId: string, week = 1) => (await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, leagueId))).find((m: any) => m.week === week);

/** One hitter's game: a game id, at bats and hits. */
const game = (p: string, gamePk: number, day: string, ab: number, h: number) => [
  { sourceEventKey: `${gamePk}:${p}:AB`, gameDate: day, gamePk, playerId: p, stat: "AB", value: ab },
  { sourceEventKey: `${gamePk}:${p}:H`, gameDate: day, gamePk, playerId: p, stat: "H", value: h },
];

// ── Games Minimum ───────────────────────────────────────────────────────────

const AVG_HR = { format: "h2h_categories", categories: ["AVG", "HR"] };

async function gamesLeague(db: any, rules: any) {
  const s = await seed(db, { scoring: AVG_HR, rules }, 2);
  const [a, b] = s.ids;
  await addPlayer(db, s.league.id, a, "gm-a", { season: SEASON });
  await addPlayer(db, s.league.id, b, "gm-b", { season: SEASON });
  return { ...s, a, b };
}

test("games minimum: a team under it loses every hitting rate category for the matchup; a doubleheader is two games", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league } = await gamesLeague(db, { gamesMinimum: 2 });
  await generateSchedule(db, league.id, WEEK1);
  // A hits .500 in one game; B hits .250 in a doubleheader.
  await appendStatEvents(db, [...game("gm-a", 101, "2027-04-06", 4, 2), ...game("gm-b", 102, "2027-04-07", 4, 1), ...game("gm-b", 103, "2027-04-07", 4, 1)]);
  await scoreWeek(db, league.id, 1);
  const row = await firstRow(db, league.id);
  const avg = row.result.perCategory.find((c: any) => c.cat === "AVG");
  assert.equal(avg.a, null, "the team under the minimum reads no AVG");
  assert.equal(avg.winner, "b");
  assert.deepEqual(row.result.gamesMinimum, { a: true, b: false, need: 2 });
  assert.equal(row.result.ipMinimum, undefined);
});

test("games minimum off: the same week reads and stores exactly what it did", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league } = await gamesLeague(db, {});
  await generateSchedule(db, league.id, WEEK1);
  await appendStatEvents(db, [...game("gm-a", 101, "2027-04-06", 4, 2), ...game("gm-b", 102, "2027-04-07", 4, 1)]);
  await scoreWeek(db, league.id, 1);
  const row = await firstRow(db, league.id);
  assert.deepEqual(row.result, {
    kind: "h2h_categories", wins: 1, losses: 0, ties: 1,
    perCategory: [{ cat: "AVG", a: 0.5, b: 0.25, winner: "a" }, { cat: "HR", a: 0, b: 0, winner: "tie" }],
  });
});

test("games minimum in roto: a team under it at season's end ranks last in the hitting rates", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const s = await seed(db, { scoring: { format: "roto_5x5", categories: ["AVG"] }, rules: { gamesMinimum: 2 }, calendar: { openingDay: "2027-04-01", seasonEnd: "2027-09-30" } }, 2);
  const [a, b] = s.ids;
  await addPlayer(db, s.league.id, a, "gr-a", { season: SEASON });
  await addPlayer(db, s.league.id, b, "gr-b", { season: SEASON });
  await appendStatEvents(db, [...game("gr-a", 201, "2027-04-06", 4, 3), ...game("gr-b", 202, "2027-04-07", 4, 1), ...game("gr-b", 203, "2027-04-08", 4, 1)]);
  // SC9: the season-long minimum counts in the final standings, once Season Ends has passed (seasonMinimums.test.ts).
  const st: any = await runWithClock(Date.parse("2027-10-02T16:00:00Z"), () => seasonStandings(db, s.league.id, "2027-01-01", "2027-12-31"));
  const lines = st.standings.categories.AVG;
  assert.equal(lines.find((l: any) => l.franchiseId === a).value, null);
  assert.equal(st.standings.totals[0].franchiseId, b);
});

test("games minimum mid-season: a finished week keeps its result through a re-score; the next week reads the new number", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league } = await gamesLeague(db, {});
  await generateSchedule(db, league.id, WEEKS);
  await appendStatEvents(db, [...game("gm-a", 101, "2027-04-06", 4, 2), ...game("gm-b", 102, "2027-04-07", 4, 1), ...game("gm-a", 104, "2027-04-13", 4, 2), ...game("gm-b", 105, "2027-04-14", 4, 1), ...game("gm-b", 106, "2027-04-15", 4, 1)]);
  await scoreWeek(db, league.id, 1);
  const before = (await firstRow(db, league.id)).result;
  await updateLeagueSettings(db, league.id, { rules: { gamesMinimum: 2 } } as any, "commish");
  assert.deepEqual((await firstRow(db, league.id)).result, before, "the save moves nothing");
  // The clock sits past both weeks in a test only when the save is dated later: pin the change to week 2's first day.
  const [row] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  await db.update(hostedLeagues).set({ settings: { ...(row.settings as any), ruleHistory: { gamesMinimum: [{ until: "2027-04-12", value: 0 }] } } }).where(eq(hostedLeagues.id, league.id));
  assert.equal((await rescoreWeek(db, league.id, 1)).changed, 0, "a re-score of the finished week changes nothing");
  await scoreWeek(db, league.id, 2);
  assert.deepEqual((await firstRow(db, league.id, 2)).result.gamesMinimum, { a: true, b: false, need: 2 });
});

// ── Minimum Fantasy Points per Game ─────────────────────────────────────────

const HR_ER = { HR: 4, ER: -2 };
/** One pitching line: a game id and earned runs, the only thing that costs points here. */
const outing = (p: string, gamePk: number, day: string, er: number, hr = 0) => [
  { sourceEventKey: `${gamePk}:${p}:ER`, gameDate: day, gamePk, playerId: p, stat: "ER", value: er },
  ...(hr ? [{ sourceEventKey: `${gamePk}:${p}:HR`, gameDate: day, gamePk, playerId: p, stat: "HR", value: hr }] : []),
];

async function pointsLeague(db: any, scoring: any = {}, format = "h2h_points", extra: any = {}) {
  const s = await seed(db, { scoring: { format, weights: HR_ER, ...scoring }, ...extra }, 2);
  const [a, b] = s.ids;
  await addPlayer(db, s.league.id, a, "fl-a", { season: SEASON });
  await addPlayer(db, s.league.id, b, "fl-b", { season: SEASON });
  return { ...s, a, b };
}

test("points floor: a bad game counts the floor, each game on its own, and the week's score adds it up", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league } = await pointsLeague(db, { minGamePoints: -5 });
  await generateSchedule(db, league.id, WEEK1);
  // A: -12 and -2 on a doubleheader day, floored to -5 and -2. A weekly sum would read -14, floored once to -5.
  await appendStatEvents(db, [...outing("fl-a", 301, "2027-04-06", 6), ...outing("fl-a", 302, "2027-04-06", 1), ...outing("fl-b", 303, "2027-04-07", 1)]);
  await scoreWeek(db, league.id, 1);
  const row = await firstRow(db, league.id);
  assert.equal(row.result.a, -7);
  assert.equal(row.result.b, -2);
  assert.equal(row.result.winner, "b");
});

test("points floor off: the same week stores exactly what it did", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league } = await pointsLeague(db);
  await generateSchedule(db, league.id, WEEK1);
  await appendStatEvents(db, [...outing("fl-a", 301, "2027-04-06", 6), ...outing("fl-b", 303, "2027-04-07", 1)]);
  await scoreWeek(db, league.id, 1);
  assert.deepEqual((await firstRow(db, league.id)).result, { kind: "h2h_points", a: -12, b: -2, winner: "b" });
});

test("points floor: a floor of 0 is a floor, a good game is left alone", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league } = await pointsLeague(db, { minGamePoints: 0 });
  await generateSchedule(db, league.id, WEEK1);
  await appendStatEvents(db, [...outing("fl-a", 301, "2027-04-06", 6), ...outing("fl-b", 303, "2027-04-07", 1, 2)]);
  await scoreWeek(db, league.id, 1);
  const row = await firstRow(db, league.id);
  assert.equal(row.result.a, 0);
  assert.equal(row.result.b, 6);
});

test("points floor in a season points league: the standings sum the floored games", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a, b } = await pointsLeague(db, { minGamePoints: -5 }, "points", { calendar: { openingDay: "2027-04-01", seasonEnd: "2027-09-30" } });
  await appendStatEvents(db, [...outing("fl-a", 301, "2027-04-06", 6), ...outing("fl-a", 302, "2027-04-07", 6), ...outing("fl-b", 303, "2027-04-07", 1)]);
  const st: any = await seasonStandings(db, league.id, "2027-01-01", "2027-12-31");
  assert.equal(st.standings.find((r: any) => r.franchiseId === a).points, -10);
  assert.equal(st.standings.find((r: any) => r.franchiseId === b).points, -2);
});

test("points floor mid-season: games before the change keep their score, in a season read and a re-score alike", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a } = await pointsLeague(db, { minGamePoints: -5 }, "points", { calendar: { openingDay: "2027-04-01", seasonEnd: "2027-09-30" }, ruleHistory: { minGamePoints: [{ until: "2027-04-07", value: null }] } });
  // The -12 on the 6th stands: the floor came in on the 7th, and that day's -12 is floored.
  await appendStatEvents(db, [...outing("fl-a", 301, "2027-04-06", 6), ...outing("fl-a", 302, "2027-04-07", 6)]);
  const st: any = await seasonStandings(db, league.id, "2027-01-01", "2027-12-31");
  assert.equal(st.standings.find((r: any) => r.franchiseId === a).points, -17);
});

test("points floor mid-season: a finished week stays through the save and a re-score, the next week reads the floor", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league } = await pointsLeague(db);
  await generateSchedule(db, league.id, WEEKS);
  await appendStatEvents(db, [...outing("fl-a", 301, "2027-04-06", 6), ...outing("fl-b", 303, "2027-04-07", 1), ...outing("fl-a", 304, "2027-04-13", 6), ...outing("fl-b", 305, "2027-04-14", 1)]);
  await scoreWeek(db, league.id, 1);
  const stored = (await firstRow(db, league.id)).result;
  await updateLeagueSettings(db, league.id, { scoring: { minGamePoints: -5 } } as any, "commish");
  assert.deepEqual((await firstRow(db, league.id)).result, stored, "the save re-scores nothing");
  const [row] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  await db.update(hostedLeagues).set({ settings: { ...(row.settings as any), ruleHistory: { minGamePoints: [{ until: "2027-04-12", value: null }] } } }).where(eq(hostedLeagues.id, league.id));
  assert.equal((await rescoreWeek(db, league.id, 1)).changed, 0, "a re-score keeps the score the games had");
  await scoreWeek(db, league.id, 2);
  assert.equal((await firstRow(db, league.id, 2)).result.a, -5);
});

test("points floor: the matchup, the box, the team total, the day view and the Players range all read the same number", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db, client } = await createTestDb();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('fa-p','Arm','NYY','{SP}'), ('fa-h','Bat','BOS','{OF}'), ('fa-o','Other','SEA','{OF}')`);
  const today = etDate(Date.now());
  const d1 = shiftIsoDay(today, -2), d2 = shiftIsoDay(today, -1);
  const weights = { HR: 4, ER: -2, K_B: -1 };
  const { league, ids } = await seedDaily(db, { scoring: { format: "h2h_points", weights, minGamePoints: -5 }, roster: { slots: { OF: 1, SP: 1, BN: 1 } } }, 2, Number(today.slice(0, 4)));
  const [a, b] = ids;
  await db.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: a, playerId: "fa-p", slot: "SP", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: a, playerId: "fa-h", slot: "OF", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: b, playerId: "fa-o", slot: "OF", acquiredVia: "draft" },
  ]);
  await db.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: a, franchiseB: b, startsOn: d1, endsOn: d2, status: "scheduled" });
  await appendStatEvents(db, [
    ...outing("fa-p", 601, d1, 6), // -12, floored to -5
    ...outing("fa-p", 602, d2, 1), // -2, as it was
    ...hr("fa-h", 603, d1, 1), // +4
    { sourceEventKey: "604:fa-h:K_B", gameDate: d2, gamePk: 604, playerId: "fa-h", stat: "K_B", value: 7 }, // -7, floored to -5
    ...hr("fa-o", 605, d1, 1),
  ]);
  const want = -5 - 2 + 4 - 5;
  const [row] = await previewWeek(db, league.id, 1);
  assert.equal(row.result.a, want, "the matchup");
  const m = await firstRow(db, league.id);
  const rc = await matchupRecap(db, league, m.id);
  const box: any = rc.a.box;
  assert.equal(box.hitPts + box.pitPts, want, "the box adds up to the score");
  assert.equal(box.pitchers.find((x: any) => x.playerId === "fa-p").pts, -7);
  const team = await teamCountedLines(db, league, a, [d1, d2], today);
  assert.equal(pointsScore(sumStatLines(Array.from(team.lines.values())), weights), want, "the My Team total, read in runs");
  const byDay = await playerTotalsByDay(db, ["fa-p", "fa-h"], d1, d2, scoringRead(league.settings));
  assert.equal(pointsScore(byDay.get(d1)!.get("fa-p")!, weights) + pointsScore(byDay.get(d2)!.get("fa-p")!, weights), -7, "a day at a time adds to the same");
  const range = await ledgerRangeTotals(db, d1, d2, scoringRead(league.settings));
  assert.equal(rangeStatsFor(range.get("fa-p"), "P", [], weights).points, -7, "the Players table's range");
  const lines = new Map([["fa-p", { ER: 7 }]]);
  await addPerGame(db, lines, ["fa-p"], d1, d2, floorRead(league.settings));
  assert.equal(pointsScore(lines.get("fa-p")!, weights), -7, "a line read another way");
  assert.deepEqual(Object.fromEntries(await gameFloorTotals(db, d1, d2, floorRead(league.settings), { spanDays: 1 })), { "fa-p": 7, "fa-h": 2 }, "what the floor added, for a value line's points");
});

test("a day's split by side keeps a read's keys with the side that played, so a day a cap drops takes them along", () => {
  const pitcher = splitBySide({ ER: 6, OUTS: 3, _floor: 7, _floorP: 7 });
  assert.deepEqual(pitcher, { hit: null, pitch: { ER: 6, OUTS: 3, _floor: 7, _floorP: 7 } });
  const fielder = splitBySide({ ER: 6, OUTS: 3, PO: 1, _floor: 7 });
  assert.deepEqual(fielder.hit, { PO: 1 }, "a fielding stat is no hitting game");
  assert.equal(fielder.pitch!._floor, 7);
  const hitter = splitBySide({ AB: 4, K_B: 4, _floor: 1, _g: 1 });
  assert.deepEqual(hitter, { hit: { AB: 4, K_B: 4, _floor: 1, _g: 1 }, pitch: null });
  assert.deepEqual(splitBySide({ AB: 4, OUTS: 3 }), { hit: { AB: 4 }, pitch: { OUTS: 3 } }, "with no read keys, as it was");
  assert.equal(playedGames({ PO: 1, _floor: 2 }), 0, "a read key is no game played");
});

test("points floor: with a cap on, a capped game takes its floor with it", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db, client } = await createTestDb();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('fl-a','Floor Arm','NYY','{SP}'), ('fl-b','Floor Other','BOS','{SP}')`);
  // One start counts; the second never scored, so its floor adds nothing.
  const { league } = await pointsLeague(db, { minGamePoints: -5 }, "h2h_points", { rules: { startsMax: 1 } });
  await generateSchedule(db, league.id, WEEK1);
  const start = (p: string, gamePk: number, day: string, er: number) => [...outing(p, gamePk, day, er), { sourceEventKey: `${gamePk}:${p}:GS`, gameDate: day, gamePk, playerId: p, stat: "GS", value: 1 }, { sourceEventKey: `${gamePk}:${p}:OUTS`, gameDate: day, gamePk, playerId: p, stat: "OUTS", value: 18 }];
  await appendStatEvents(db, [...start("fl-a", 301, "2027-04-06", 6), ...start("fl-a", 302, "2027-04-08", 6)]);
  await scoreWeek(db, league.id, 1);
  assert.equal((await firstRow(db, league.id)).result.a, -5);
});

// ── Count 0-0 Results ───────────────────────────────────────────────────────

const ZERO_CATS = ["HR", "SV", "W"];

async function zeroLeague(db: any, scoring: any) {
  const s = await seed(db, { scoring: { format: "h2h_categories", categories: ZERO_CATS, ...scoring } }, 2);
  const [a, b] = s.ids;
  await addPlayer(db, s.league.id, a, "zz-a", { season: SEASON });
  await addPlayer(db, s.league.id, b, "zz-b", { season: SEASON });
  return { ...s, a, b };
}
const hr = (p: string, gamePk: number, day: string, n: number) => [{ sourceEventKey: `${gamePk}:${p}:HR`, gameDate: day, gamePk, playerId: p, stat: "HR", value: n }];

test("count 0-0 off: a 0-0 category is a tie in the result and the record, as it always was", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a, b } = await zeroLeague(db, {});
  await generateSchedule(db, league.id, WEEK1);
  await appendStatEvents(db, [...hr("zz-a", 401, "2027-04-06", 2), ...hr("zz-b", 402, "2027-04-07", 1)]);
  await scoreWeek(db, league.id, 1);
  assert.deepEqual((await firstRow(db, league.id)).result, {
    kind: "h2h_categories", wins: 1, losses: 0, ties: 2,
    perCategory: [{ cat: "HR", a: 2, b: 1, winner: "a" }, { cat: "SV", a: 0, b: 0, winner: "tie" }, { cat: "W", a: 0, b: 0, winner: "tie" }],
  });
  const rows = await h2hStandings(db, league.id);
  assert.deepEqual(rows.find((r) => r.franchiseId === a), { ...rows.find((r) => r.franchiseId === a), w: 1, l: 0, t: 2 });
  assert.deepEqual(rows.find((r) => r.franchiseId === b), { ...rows.find((r) => r.franchiseId === b), w: 0, l: 1, t: 2 });
});

test("count 0-0 do not count: a 0-0 category leaves the record, and a real tie stays a tie", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a } = await zeroLeague(db, { zeroZero: "skip" });
  await generateSchedule(db, league.id, WEEK1);
  await appendStatEvents(db, [...hr("zz-a", 401, "2027-04-06", 2), ...hr("zz-b", 402, "2027-04-07", 2), { sourceEventKey: "403:zz-a:SV", gameDate: "2027-04-07", gamePk: 403, playerId: "zz-a", stat: "SV", value: 1 }]);
  await scoreWeek(db, league.id, 1);
  const r = (await firstRow(db, league.id)).result;
  assert.deepEqual([r.wins, r.losses, r.ties], [1, 0, 1], "HR 2-2 is a real tie, SV a win, W 0-0 is not counted");
  assert.equal(r.zeroZero, 1);
  assert.equal(r.notCounted, undefined);
  assert.deepEqual(r.perCategory.find((c: any) => c.cat === "W"), { cat: "W", a: 0, b: 0, winner: "tie", notCounted: true });
  const row = (await h2hStandings(db, league.id)).find((x) => x.franchiseId === a)!;
  assert.deepEqual([row.w, row.l, row.t], [1, 0, 1]);
});

test("count 0-0 do not count: a matchup where nobody scored adds nothing to either record", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const s = await seed(db, { scoring: { format: "h2h_points", weights: { HR: 4 }, zeroZero: "skip" } }, 2);
  await generateSchedule(db, s.league.id, WEEK1);
  await scoreWeek(db, s.league.id, 1);
  const r = (await firstRow(db, s.league.id)).result;
  assert.deepEqual(r, { kind: "h2h_points", a: 0, b: 0, winner: "tie", notCounted: true });
  for (const row of await h2hStandings(db, s.league.id)) assert.deepEqual([row.w, row.l, row.t], [0, 0, 0]);
});

test("count 0-0 do not count: a live week is not a 0-0 result yet; only the final week carries the marks", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league } = await zeroLeague(db, { zeroZero: "skip" });
  await generateSchedule(db, league.id, WEEK1);
  const [live] = await previewWeek(db, league.id, 1);
  assert.equal(live.result.notCounted, undefined);
  assert.equal(live.result.zeroZero, undefined);
  assert.deepEqual([live.result.wins, live.result.losses, live.result.ties], [0, 0, 0]);
  await scoreWeek(db, league.id, 1);
  const r = (await firstRow(db, league.id)).result;
  assert.deepEqual([r.notCounted, r.zeroZero], [true, 3]);
});

test("count 0-0 do not count: a one-win league's week with every category 0-0 is no game; a real even split is a tie", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a, b } = await zeroLeague(db, { zeroZero: "skip", h2hMode: "most_categories" });
  await generateSchedule(db, league.id, WEEKS);
  await scoreWeek(db, league.id, 1);
  assert.equal((await firstRow(db, league.id)).result.notCounted, true);
  // Week 2: HR to A, SV to B, W 0-0: an even week, a tie.
  await appendStatEvents(db, [...hr("zz-a", 401, "2027-04-13", 1), { sourceEventKey: "403:zz-b:SV", gameDate: "2027-04-14", gamePk: 403, playerId: "zz-b", stat: "SV", value: 1 }]);
  await scoreWeek(db, league.id, 2);
  const rows = await h2hStandings(db, league.id);
  for (const id of [a, b]) { const row = rows.find((r) => r.franchiseId === id)!; assert.deepEqual([row.w, row.l, row.t], [0, 0, 1]); }
});

test("count 0-0 mid-season: a finished week keeps its record through a re-score; the next week reads the new choice", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a } = await zeroLeague(db, {});
  await generateSchedule(db, league.id, WEEKS);
  await appendStatEvents(db, [...hr("zz-a", 401, "2027-04-06", 2), ...hr("zz-b", 402, "2027-04-07", 1), ...hr("zz-a", 404, "2027-04-13", 2), ...hr("zz-b", 405, "2027-04-14", 1)]);
  await scoreWeek(db, league.id, 1);
  const stored = (await firstRow(db, league.id)).result;
  await updateLeagueSettings(db, league.id, { scoring: { zeroZero: "skip" } } as any, "commish");
  assert.deepEqual((await firstRow(db, league.id)).result, stored, "the save re-scores nothing");
  const [row] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  await db.update(hostedLeagues).set({ settings: { ...(row.settings as any), ruleHistory: { zeroZero: [{ until: "2027-04-12", value: "count" }] } } }).where(eq(hostedLeagues.id, league.id));
  assert.equal((await rescoreWeek(db, league.id, 1)).changed, 0);
  await scoreWeek(db, league.id, 2);
  const after = (await h2hStandings(db, league.id)).find((x) => x.franchiseId === a)!;
  assert.deepEqual([after.w, after.l, after.t], [2, 0, 2], "week 1 keeps its two ties; week 2 has none");
});

// ── Matchup and Playoff Tie-Breakers ────────────────────────────────────────

/** Two weeks played: week 1 decides the pair (A beats B), then week 2 ties. */
async function tieLeague(db: any, scoring: any, extra: any = {}) {
  const s = await seed(db, { scoring: { format: "h2h_points", weights: { HR: 4 }, ...scoring }, ...extra }, 2);
  const [a, b] = s.ids;
  await addPlayer(db, s.league.id, a, "tb-a", { season: SEASON });
  await addPlayer(db, s.league.id, b, "tb-b", { season: SEASON });
  await generateSchedule(db, s.league.id, WEEKS);
  await appendStatEvents(db, [...hr("tb-a", 501, "2027-04-06", 2), ...hr("tb-b", 502, "2027-04-07", 1), ...hr("tb-a", 503, "2027-04-13", 1), ...hr("tb-b", 504, "2027-04-14", 1)]);
  return { ...s, a, b };
}

test("matchup tie-breakers off: a tied week stays a tie, stored and in the standings, exactly as it was", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a } = await tieLeague(db, {});
  await scoreWeek(db, league.id, 1); await scoreWeek(db, league.id, 2);
  assert.deepEqual((await firstRow(db, league.id, 2)).result, { kind: "h2h_points", a: 4, b: 4, winner: "tie" });
  const row = (await h2hStandings(db, league.id)).find((r) => r.franchiseId === a)!;
  assert.deepEqual([row.w, row.l, row.t], [1, 0, 1]);
});

test("matchup tie-breakers: the first rule that separates the teams decides it, the score stays even, and the week reads as a win", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a, b } = await tieLeague(db, { matchupTiebreakers: ["draft_position", "h2h"] });
  await scoreWeek(db, league.id, 1); await scoreWeek(db, league.id, 2);
  const m = await firstRow(db, league.id, 2);
  // Reverse draft position separates them first: the later pick (B, whichever side it is) takes it.
  const side = m.franchiseA === b ? "a" : "b";
  assert.deepEqual([m.result.a, m.result.b, m.result.winner, m.result.tiebreak], [4, 4, side, "draft_position"]);
  const rows = await h2hStandings(db, league.id);
  const ra = rows.find((r) => r.franchiseId === a)!, rb = rows.find((r) => r.franchiseId === b)!;
  assert.deepEqual([ra.w, ra.l, ra.t], [1, 1, 0]);
  assert.deepEqual([rb.w, rb.l, rb.t], [1, 1, 0]);
});

test("matchup tie-breakers: a rule that cannot separate the teams passes to the next, and none leaves the tie", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a } = await tieLeague(db, { matchupTiebreakers: ["division", "h2h"] });
  await scoreWeek(db, league.id, 1); await scoreWeek(db, league.id, 2);
  const m = await firstRow(db, league.id, 2);
  assert.equal(m.result.tiebreak, "h2h", "no divisions, so head-to-head decides, on week 1");
  assert.equal(m.result.winner, m.franchiseA === a ? "a" : "b");

  resetDayTotalsCache();
  const none = await createTestDb();
  const l2 = await tieLeague(none.db, { matchupTiebreakers: ["division"] });
  await scoreWeek(none.db, l2.league.id, 1); await scoreWeek(none.db, l2.league.id, 2);
  assert.deepEqual((await firstRow(none.db, l2.league.id, 2)).result, { kind: "h2h_points", a: 4, b: 4, winner: "tie" });
});

test("matchup tie-breakers: a live week shows a tie as a tie; only the final week is settled", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league } = await tieLeague(db, { matchupTiebreakers: ["draft_position"] });
  await scoreWeek(db, league.id, 1);
  const [live] = await previewWeek(db, league.id, 2);
  assert.equal(live.result.winner, "tie");
  assert.equal(live.result.tiebreak, undefined);
});

test("matchup tie-breakers: an each-category league has no matchup result to break", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league } = await tieLeague(db, { format: "h2h_categories", categories: ["HR"], matchupTiebreakers: ["draft_position"] });
  await scoreWeek(db, league.id, 1); await scoreWeek(db, league.id, 2);
  const r = (await firstRow(db, league.id, 2)).result;
  assert.equal(r.tiebreak, undefined);
  assert.deepEqual([r.wins, r.losses, r.ties], [0, 0, 1]);
});

test("matchup tie-breakers: a one-win league's tied week counts as a win and a loss", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, b } = await tieLeague(db, { format: "h2h_categories", categories: ["HR"], h2hMode: "most_categories", matchupTiebreakers: ["draft_position"] });
  await scoreWeek(db, league.id, 1); await scoreWeek(db, league.id, 2);
  const m = await firstRow(db, league.id, 2);
  assert.equal(m.result.tiebreak, "draft_position");
  assert.deepEqual([m.result.wins, m.result.losses, m.result.ties], [0, 0, 1], "the category line is what it was");
  const rb = (await h2hStandings(db, league.id)).find((r) => r.franchiseId === b)!;
  assert.deepEqual([rb.w, rb.l, rb.t], [1, 1, 0]);
});

test("matchup tie-breakers mid-season: a tied week keeps its tie through a re-score when the list came in after it", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league } = await tieLeague(db, {});
  await scoreWeek(db, league.id, 1); await scoreWeek(db, league.id, 2);
  const stored = (await firstRow(db, league.id, 2)).result;
  await updateLeagueSettings(db, league.id, { scoring: { matchupTiebreakers: ["draft_position"] } } as any, "commish");
  assert.deepEqual((await firstRow(db, league.id, 2)).result, stored, "the save re-scores nothing");
  const [row] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  await db.update(hostedLeagues).set({ settings: { ...(row.settings as any), ruleHistory: { matchupTiebreakers: [{ until: "2027-04-19", value: null }] } } }).where(eq(hostedLeagues.id, league.id));
  assert.equal((await rescoreWeek(db, league.id, 2)).changed, 0);
  assert.deepEqual((await firstRow(db, league.id, 2)).result, stored);
});

/** A two-team bracket, tied. Seeds: A 1, B 2 by a played week; draft position favors B. */
async function tiedFinal(db: any, playoffs: any = {}) {
  const { league, a, b } = await tieLeague(db, {}, { playoffs: { teams: 2, weeksPerRound: 1, ...playoffs } });
  await scoreWeek(db, league.id, 1); await scoreWeek(db, league.id, 2);
  await startPlayoffs(db, league.id, "commish");
  const round = (await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id))).find((m: any) => m.playoffRound === 1);
  await appendStatEvents(db, [...hr("tb-a", 505, String(round.startsOn), 1), ...hr("tb-b", 506, String(round.startsOn), 1)]);
  await scoreWeek(db, league.id, round.week);
  return { league, a, b, week: round.week };
}

test("playoff tie-breakers off: the higher seed moves on, with nothing new on the result", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a, week } = await tiedFinal(db);
  const final = await firstRow(db, league.id, week);
  assert.deepEqual(final.result, { kind: "h2h_points", a: 4, b: 4, winner: "tie" });
  assert.equal((await advancePlayoffs(db, league.id, "commish")).champion, a);
});

test("playoff tie-breakers: the list decides the tied game and that team advances; a list that splits nobody falls back to the seed", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, b, week } = await tiedFinal(db, { tiebreakers: ["draft_position"] });
  const final = await firstRow(db, league.id, week);
  assert.equal(final.result.tiebreak, "draft_position");
  assert.equal((await advancePlayoffs(db, league.id, "commish")).champion, b, "the rule beat the seed");

  resetDayTotalsCache();
  const other = await createTestDb();
  const fall = await tiedFinal(other.db, { tiebreakers: ["division"] });
  assert.equal((await firstRow(other.db, fall.league.id, fall.week)).result.tiebreak, undefined);
  assert.equal((await advancePlayoffs(other.db, fall.league.id, "commish")).champion, fall.a);
});

test("playoff tie-breakers: Highest Seed picks the seed, and the stored call reads as a win", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a, week } = await tiedFinal(db, { tiebreakers: ["highest_seed"] });
  const final = await firstRow(db, league.id, week);
  assert.equal(final.result.tiebreak, "highest_seed");
  assert.equal(final.result.winner, final.franchiseA === a ? "a" : "b");
  assert.equal(sideOutcome(final.result, final.franchiseA === a ? "a" : "b"), "win");
});

test("playoff tie-breakers mid-season: a round played before the list came in keeps the seed through a re-score", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a, week } = await tiedFinal(db);
  const stored = (await firstRow(db, league.id, week)).result;
  await updateLeagueSettings(db, league.id, { playoffs: { tiebreakers: ["draft_position"] } } as any, "commish");
  const [row] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  await db.update(hostedLeagues).set({ settings: { ...(row.settings as any), ruleHistory: { playoffTiebreakers: [{ until: "2027-12-01", value: null }] } } }).where(eq(hostedLeagues.id, league.id));
  assert.equal((await rescoreWeek(db, league.id, week)).changed, 0);
  assert.deepEqual((await firstRow(db, league.id, week)).result, stored);
  assert.equal((await advancePlayoffs(db, league.id, "commish")).champion, a);
});

test("SC12: Higher in the Standings counts the commissioner's season win adjustments", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a, b } = await tieLeague(db, { matchupTiebreakers: ["highest_seed"] });
  // Week 1: A beats B, so without adjustments A sits higher going into the tied week 2 and takes it. The commissioner
  // took a win from A (0-0) and gave B two (2-1): B is higher in the standings the league shows.
  const [row] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const adj = (id: string, franchiseId: string, amount: number) => ({ kind: "team", id, season: SEASON, reason: "Ruling", by: "commish", at: "2027-04-12T00:00:00Z", franchiseId, teamName: "Team", field: "wins", amount, unit: "wins" });
  await db.update(hostedLeagues).set({ settings: { ...(row.settings as any), commishOverrides: { adjustments: [adj("adj-a", a, -1), adj("adj-b", b, 2)] } } }).where(eq(hostedLeagues.id, league.id));
  await scoreWeek(db, league.id, 1); await scoreWeek(db, league.id, 2);
  const m = await firstRow(db, league.id, 2);
  assert.equal(m.result.tiebreak, "highest_seed");
  assert.equal(m.result.winner, m.franchiseA === b ? "a" : "b", "B, higher once the adjustments count, takes the tie");
});
