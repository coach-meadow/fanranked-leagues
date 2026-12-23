/**
 * SC9: a roto league's season-long minimums (Innings, Starts and Games Minimum) count only in the
 * final standings. Mid-season every team's rate categories rank as they stand; once the last scored day has passed,
 * or the league has closed the season, a team still under the minimum ranks last in them. Head-to-head minimums are
 * per matchup and unchanged.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { generateSchedule, previewWeek, seasonStandings, resetDayTotalsCache } from "./seasonEngine";
import { standingsBasis } from "./draftOrder";
import { finalStandingsRows, rolloverSeason, standingsSnapshot } from "./rollover";
import { seasonAwards } from "./recap";
import { prizeBoard } from "./prizeBoard";
import { hostedSeasonArchive } from "../../shared/models/hostedSeasonArchive";
import { appendStatEvents } from "./scoring/ledger";
import { addPlayer } from "./rosterEngine";
import { resetSchemaProbe } from "./schemaProbe";
import { runWithClock } from "../lib/clock";

const SEASON = 2027;
const CALENDAR = { openingDay: "2027-04-01", seasonEnd: "2027-09-30" };
const MID_SEASON = Date.parse("2027-07-01T16:00:00Z");
const AFTER_SEASON = Date.parse("2027-10-02T16:00:00Z");
let uniq = 9700;

async function seed(db: any, settings: any) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Minimums League", commissionerUserId: "commish", teamCount: 2,
    seasonYear: SEASON, inviteCode: `sm-${uniq++}`, state: "in_season", settings,
  }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `M${i + 1}`, userId: `u${i + 1}`, claimToken: `sm-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  return { league, ids };
}

/** One pitching line: outs, earned runs, walks and hits. */
const outing = (p: string, key: string, day: string, outs: number, er: number, bb: number, h: number) => [
  { sourceEventKey: `${key}:${p}:OUTS`, gameDate: day, playerId: p, stat: "OUTS", value: outs },
  { sourceEventKey: `${key}:${p}:ER`, gameDate: day, playerId: p, stat: "ER", value: er },
  { sourceEventKey: `${key}:${p}:BB_P`, gameDate: day, playerId: p, stat: "BB_P", value: bb },
  { sourceEventKey: `${key}:${p}:H_P`, gameDate: day, playerId: p, stat: "H_P", value: h },
];

/**
 * A roto league with a 10-inning minimum: A's staff throws 9 shutout innings (under it, the best ratios), B's throws
 * 27 innings with 3 earned runs (over it).
 */
async function rotoLeague(db: any, extra: Record<string, unknown> = {}) {
  const s = await seed(db, { scoring: { format: "roto_5x5", categories: ["ERA", "WHIP"] }, rules: { ipMinimum: 10 }, calendar: CALENDAR, ...extra });
  const [a, b] = s.ids;
  await addPlayer(db, s.league.id, a, "smp-a", { season: SEASON });
  await addPlayer(db, s.league.id, b, "smp-b", { season: SEASON });
  await appendStatEvents(db, [...outing("smp-a", "g1", "2027-05-04", 27, 0, 1, 4), ...outing("smp-b", "g2", "2027-05-04", 81, 3, 6, 20)]);
  return { ...s, a, b };
}

const line = (st: any, cat: string, fid: string) => st.standings.categories[cat].find((l: any) => l.franchiseId === fid);
const whole = (db: any, leagueId: string, opts = {}) => seasonStandings(db, leagueId, `${SEASON}-01-01`, `${SEASON}-12-31`, opts);

test("SC9: mid-season, a staff under the roto innings minimum ranks on its ERA and WHIP", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a, b } = await rotoLeague(db);
  const st: any = await runWithClock(MID_SEASON, () => whole(db, league.id));
  assert.equal(line(st, "ERA", a).value, 0);
  assert.equal(line(st, "ERA", a).points, 2, "the lower ERA ranks first");
  assert.equal(line(st, "WHIP", a).points, 2);
  assert.equal(line(st, "ERA", b).points, 1);
  assert.equal(st.standings.totals[0].franchiseId, a);
});

test("SC9: once the season is over, a staff still under the minimum ranks last in ERA and WHIP", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a, b } = await rotoLeague(db);
  const st: any = await runWithClock(AFTER_SEASON, () => whole(db, league.id));
  assert.equal(line(st, "ERA", a).value, null);
  assert.equal(line(st, "ERA", a).points, 1);
  assert.equal(line(st, "WHIP", a).value, null);
  assert.equal(line(st, "ERA", b).points, 2);
  assert.equal(st.standings.totals[0].franchiseId, b);
  // The ranking behind the archive, the champion and next season's draft order reads the same final standings.
  const basis: any = await runWithClock(AFTER_SEASON, () => standingsBasis(db, league));
  assert.equal(basis.standings.standings.totals[0].franchiseId, b);
});

test("SC9: a closed season, or a read the rollover asks for as final, applies the minimum before the last day passes", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a } = await rotoLeague(db);
  // The rollover's archive (standingsSnapshot with final) when a commissioner rolls over early.
  const forced: any = await runWithClock(MID_SEASON, () => whole(db, league.id, { final: true }));
  assert.equal(line(forced, "ERA", a).value, null);
  const forcedBasis: any = await runWithClock(MID_SEASON, () => standingsBasis(db, league, { final: true }));
  assert.equal(line(forcedBasis.standings, "ERA", a).value, null);
  // A league that closed the season (offseason with a closing history entry for the year).
  const closedAt = new Date(Date.now() + 60_000).toISOString();
  await db.update(hostedLeagues).set({ state: "offseason", settings: { ...(league.settings as any), history: [{ seasonYear: SEASON, closedAt, standings: [] }] } }).where(eq(hostedLeagues.id, league.id));
  const closed: any = await runWithClock(MID_SEASON, () => whole(db, league.id));
  assert.equal(line(closed, "ERA", a).value, null);
});

test("SC9: a month's read after the season never applies the season-long minimum", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, a } = await rotoLeague(db);
  const may: any = await runWithClock(AFTER_SEASON, () => seasonStandings(db, league.id, "2027-05-01", "2027-05-31"));
  assert.equal(line(may, "ERA", a).value, 0);
});

test("SC9: the roto Games Minimum waits for the final standings too", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const s = await seed(db, { scoring: { format: "roto_5x5", categories: ["AVG"] }, rules: { gamesMinimum: 2 }, calendar: CALENDAR });
  const [a, b] = s.ids;
  await addPlayer(db, s.league.id, a, "smg-a", { season: SEASON });
  await addPlayer(db, s.league.id, b, "smg-b", { season: SEASON });
  const game = (p: string, gamePk: number, day: string, ab: number, h: number) => [
    { sourceEventKey: `${gamePk}:${p}:AB`, gameDate: day, gamePk, playerId: p, stat: "AB", value: ab },
    { sourceEventKey: `${gamePk}:${p}:H`, gameDate: day, gamePk, playerId: p, stat: "H", value: h },
  ];
  await appendStatEvents(db, [...game("smg-a", 801, "2027-04-06", 4, 3), ...game("smg-b", 802, "2027-04-07", 4, 1), ...game("smg-b", 803, "2027-04-08", 4, 1)]);
  const mid: any = await runWithClock(MID_SEASON, () => whole(db, s.league.id));
  assert.equal(line(mid, "AVG", a).value, 0.75, "one game, under the minimum, still ranks mid-season");
  assert.equal(mid.standings.totals[0].franchiseId, a);
  const end: any = await runWithClock(AFTER_SEASON, () => whole(db, s.league.id));
  assert.equal(line(end, "AVG", a).value, null);
  assert.equal(end.standings.totals[0].franchiseId, b);
});

test("SC9: a head-to-head weekly innings minimum still voids the short staff's ERA in its matchup", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, ids } = await seed(db, { scoring: { format: "h2h_categories", categories: ["ERA", "W"] }, rules: { ipMinimum: 5 }, calendar: CALENDAR });
  const [a, b] = ids;
  await addPlayer(db, league.id, a, "smh-a", { season: SEASON });
  await addPlayer(db, league.id, b, "smh-b", { season: SEASON });
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" }]);
  await appendStatEvents(db, [...outing("smh-a", "h1", "2027-04-06", 9, 0, 0, 1), ...outing("smh-b", "h2", "2027-04-06", 27, 3, 2, 6)]);
  const [row] = await previewWeek(db, league.id, 1);
  const era = row.result.perCategory!.find((c) => c.cat === "ERA")!;
  assert.equal(era.a, null);
  assert.equal(era.winner, "b");
  assert.deepEqual(row.result.ipMinimum, { a: true, b: false });
});

test("SC9: a forced early rollover archives a season stat prize on ERA with the staff under the minimum ranked last, as won", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const prizes = { list: [
    { id: "era", name: "Best ERA", kind: "season_stat", stat: "ERA", amount: 20 },
    { id: "side", name: "Best Trash Talk", kind: "side", amount: 5 },
  ] };
  const { league, a, b } = await rotoLeague(db, { prizes });
  // In season the board shows the live leader: A's 0.00 ERA, the minimum not counted yet, and the awards in progress.
  const live: any = await runWithClock(MID_SEASON, () => prizeBoard(db, league));
  assert.equal(live.prizes[0].winnerFranchiseId, a);
  assert.equal(live.prizes[0].status, "leads");
  assert.equal((await runWithClock(MID_SEASON, () => standingsSnapshot(db, league))).state, "in_progress");
  assert.equal((await runWithClock(MID_SEASON, () => seasonAwards(db, league))).state, "in_progress");
  // The archive read of the same league, still in season: final standings, awards final.
  assert.equal((await runWithClock(MID_SEASON, () => standingsSnapshot(db, league, { final: true }))).state, "final");
  // The commissioner rolls over in July (force): the archive holds the final standings and the final prize board.
  await runWithClock(MID_SEASON, () => rolloverSeason(db, league.id, "commish", { force: true, duesAmount: null }, MID_SEASON));
  const [row] = await db.select().from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, league.id));
  const archived = (row.awards as any).prizes;
  const prize = archived.find((p: any) => p.id === "era");
  assert.equal(prize.winnerFranchiseId, b, "A's ERA is void under the innings minimum, so B leads ERA");
  assert.equal(prize.status, "won", "an archived season is over");
  const side = archived.find((p: any) => p.id === "side");
  assert.deepEqual([side.winnerFranchiseId, side.status], [null, "open"], "a prize with no winner never reads won");
  assert.equal((row.standings as any[])[0].franchiseId, b);
  assert.equal((row.awards as any).champion, b);
  // The past season read back (History, the app's awards): final.
  const [after] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const past: any = await seasonAwards(db, after, { season: SEASON });
  assert.equal(past.state, "final");
  assert.equal(past.awards.champion, b);
});

test("SC9: the closing standings the season close records read the final standings", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db } = await createTestDb();
  const { league, b } = await rotoLeague(db);
  const rows = await runWithClock(MID_SEASON, () => finalStandingsRows(db, league));
  assert.equal(rows[0].franchiseId, b);
  assert.equal(rows[0].total, 4, "B takes both ERA and WHIP");
});
