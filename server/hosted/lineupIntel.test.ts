import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { appendStatEvents } from "./scoring/ledger";
import { lineupPlayers, sweepLineupAlerts, sendDailyRecaps } from "./lineupIntel";
import { resetSchemaProbe } from "./schemaProbe";
import { eq } from "drizzle-orm";
import type { PlayerStatus } from "./availability";
import type { ScheduleGame } from "./fun/daySchedule";

let uniq = 9970;
// 2027-06-10, first pitch 7:05pm ET = 23:05 UTC.
const FIRST_PITCH = Date.UTC(2027, 5, 10, 23, 5, 0);
const games: ScheduleGame[] = [
  { gamePk: 1, gameDate: "2027-06-10", gameType: "R", seriesRound: null, homeTeamId: 118, awayTeamId: 147, homeAbbrev: "KC", awayAbbrev: "NYY", startUtc: new Date(FIRST_PITCH), status: "Scheduled", homeProbableMlbam: null, awayProbableMlbam: null },
];
const facts = new Map([
  ["witt", { name: "Bobby Witt Jr.", team: "KC", positions: ["SS"], mlbamId: 677951 }],
  ["judge", { name: "Aaron Judge", team: "NYY", positions: ["OF"], mlbamId: 592450 }],
  ["idle", { name: "Idle Guy", team: "LAD", positions: ["OF"], mlbamId: 111 }],
  ["sub", { name: "Bench Bat", team: "KC", positions: ["OF"], mlbamId: 222 }],
  ["kid", { name: "Some Kid", team: "NYY", positions: ["2B"], mlbamId: 333 }],
]);
const IL: PlayerStatus = { code: "D10", description: "10-Day IL", il: true };
const OK: PlayerStatus = { code: "A", description: "Active", il: false };

async function seed(db: any) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Intel League", commissionerUserId: "c", teamCount: 1, seasonYear: 2027, inviteCode: `intel-${uniq++}`, state: "in_season", settings: { scoring: { format: "points", weights: { HR: 3, R: 1 } }, roster: { slots: { SS: 1, OF: 2, "2B": 1, BN: 2, MiLB: 1 } } } }).returning();
  const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Mine", userId: "u1", claimToken: `intel-ct-${uniq}`, draftPosition: 1 }).returning();
  await db.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: f.id, playerId: "witt", slot: "bench" },
    { leagueId: league.id, franchiseId: f.id, playerId: "judge", slot: "bench" },
    { leagueId: league.id, franchiseId: f.id, playerId: "idle", slot: "bench" },
    { leagueId: league.id, franchiseId: f.id, playerId: "sub", slot: "bench" },
    { leagueId: league.id, franchiseId: f.id, playerId: "kid", slot: "minors" },
  ]);
  return { league, f };
}

test("lineup players carry IL, game and promotion facts; lock alerts fire once inside the window; promotions once per player", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, f } = await seed(d);
  const statuses = new Map<number, PlayerStatus>([[677951, IL], [592450, OK], [111, OK], [222, OK], [333, OK]]);
  const ps = await lineupPlayers(d, league, f.id, "2027-06-10", { statuses, games, facts });
  const by = Object.fromEntries(ps.map((p) => [p.playerId, p]));
  assert.equal(by.witt.onIl, true); assert.equal(by.witt.hasGame, true);
  assert.equal(by.idle.hasGame, false);
  assert.equal(by.kid.promoted, true, "parked in the minors slot but on an MLB active roster");
  // Three hours out: nothing yet (but the promotion goes out at once).
  const early = await sweepLineupAlerts(d, FIRST_PITCH - 3 * 3_600_000, { statuses, games, facts });
  assert.equal(early.alerted, 0); assert.equal(early.promotions, 1);
  // Ninety minutes out: one lock alert with the IL starter and the idle outfielder.
  const inWin = await sweepLineupAlerts(d, FIRST_PITCH - 90 * 60_000, { statuses, games, facts });
  assert.equal(inWin.alerted, 1); assert.equal(inWin.promotions, 0, "same call-up, no repeat");
  const again = await sweepLineupAlerts(d, FIRST_PITCH - 60 * 60_000, { statuses, games, facts });
  assert.equal(again.alerted, 0, "one lock alert per day");
  const notes = await d.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, league.id));
  const lock = notes.find((n: any) => n.type === "lock_alert");
  assert.ok(lock); assert.equal(lock.userId, "u1");
  assert.ok(lock.payload.issues.some((l: string) => /Bobby Witt Jr\. is on the IL/.test(l)));
  assert.ok(lock.payload.issues.some((l: string) => /Idle Guy \(OF\) has no game; Bench Bat does/.test(l)));
  assert.equal(notes.filter((n: any) => n.type === "promotion_alert").length, 1);
});

test("daily recap: once per morning, points and top player and place; opt-in only", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, f } = await seed(d);
  await appendStatEvents(d, [{ sourceEventKey: "g:judge:HR", gameDate: "2027-06-09", playerId: "judge", stat: "HR", value: 2, gamePk: 9 }, { sourceEventKey: "g:witt:R", gameDate: "2027-06-09", playerId: "witt", stat: "R", value: 1, gamePk: 9 }]);
  const morning = Date.UTC(2027, 5, 10, 15, 0, 0); // 11am ET
  const off = await sendDailyRecaps(d, morning, { facts });
  assert.equal(off.sent, 0, "daily recap is opt-in");
  await d.update(hostedLeagues).set({ settings: { ...(league.settings as any), notifyPrefs: { u1: { dailyRecap: true } } } }).where(eq(hostedLeagues.id, league.id));
  const tooEarly = await sendDailyRecaps(d, Date.UTC(2027, 5, 10, 12, 0, 0), { facts });
  assert.equal(tooEarly.sent, 0, "not before 10am ET");
  const r = await sendDailyRecaps(d, morning, { facts });
  assert.equal(r.sent, 1);
  const r2 = await sendDailyRecaps(d, morning + 3_600_000, { facts });
  assert.equal(r2.sent, 0, "once a day");
  const [note] = await d.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, league.id));
  assert.equal(note.type, "daily_recap");
  assert.match(note.payload.line, /Mine yesterday: 7 points\. Aaron Judge led the way\. You sit 1st of 1\./);
  void f;
});

test("Playoff Draft lock alerts only when starters score and the league has a roster shape (Sep 27 2026)", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  resetSchemaProbe();
  const statuses = new Map<number, PlayerStatus>([[677951, OK], [592450, OK], [111, OK], [222, OK], [333, OK]]);
  const mk = async (game: any) => {
    const [league] = await d.insert(hostedLeagues).values({ name: "PD Intel", commissionerUserId: "c", teamCount: 1, seasonYear: 2027, inviteCode: `intel-pd-${uniq++}`, state: "in_season", kind: "playoff_draft", mode: "postseason", settings: { game: { kind: "playoff_draft", format: "points", ...game } } }).returning();
    const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Mine", userId: `pd-u-${uniq}`, claimToken: `intel-pd-ct-${uniq++}`, draftPosition: 1 }).returning();
    await d.insert(hostedRosters).values([
      { leagueId: league.id, franchiseId: f.id, playerId: "idle", slot: "bench" },
      { leagueId: league.id, franchiseId: f.id, playerId: "sub", slot: "bench" },
    ]);
    return league;
  };
  const everyone = await mk({ lineups: "all" });
  const shapeless = await mk({ lineups: "starters" });
  const seated = await mk({ lineups: "starters", rosterSlots: { C: 1, OF: 1, BN: 2 } });
  await sweepLineupAlerts(d, FIRST_PITCH - 90 * 60_000, { statuses, games, facts });
  const alerts = (await d.select().from(hostedNotifications)).filter((n: any) => n.type === "lock_alert");
  const leagues = new Set(alerts.map((n: any) => n.leagueId));
  assert.equal(leagues.has(everyone.id), false, "everyone scores: nothing to fix");
  assert.equal(leagues.has(shapeless.id), false, "starters without a roster shape: nothing to fix");
  assert.equal(leagues.has(seated.id), true, "starters with slots: an open C spot is worth an alert");
});
