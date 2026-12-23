import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { generateSchedule } from "./seasonEngine";
import { enqueueLineupReminders } from "./lineupReminders";
import { renderNotificationEmail } from "./notifySender";
import { eq } from "drizzle-orm";

const SEASON = 2027;
let uniq = 300;
const SLOTS = { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, OF: 3, UTIL: 1, SP: 4, RP: 2, BN: 3, IR: 2, MiLB: 3 };

async function seed(db: any, cadence: "daily" | "weekly") {
  const [league] = await db.insert(hostedLeagues).values({
    name: `Reminder ${cadence}`, commissionerUserId: "commish", teamCount: 2, kind: "dynasty",
    seasonYear: SEASON, inviteCode: `rem-${uniq++}`, state: "in_season",
    settings: { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: SLOTS }, rules: { lineups: { cadence } } },
  }).returning();
  for (let i = 0; i < 2; i++) {
    await db.insert(hostedFranchises).values({
      leagueId: league.id, name: `R${i + 1}`, userId: `rem-u${uniq}-${i}`,
      claimToken: `rem-ct-${uniq}-${i}`, draftPosition: i + 1,
    });
  }
  await generateSchedule(db, league.id, [
    { week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" },
    { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" },
  ]);
  return league;
}

// Sunday Apr 11 at 10 pm ET: week 2 locks in two hours.
const SUNDAY_NIGHT = Date.parse("2027-04-12T02:00:00Z");

test("a league that scores by day gets no weekly reminder (hardening plan 0.4)", async () => {
  const { db } = await createTestDb();
  await seed(db, "daily");
  const r = await enqueueLineupReminders(db, SUNDAY_NIGHT);
  assert.equal(r.enqueued, 0);
});

test("a weekly-lineup league still reminds every manager without a saved lineup", async () => {
  const { db } = await createTestDb();
  const league = await seed(db, "weekly");
  const r = await enqueueLineupReminders(db, SUNDAY_NIGHT);
  assert.equal(r.enqueued, 2);
  const rows = await db.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, league.id));
  assert.deepEqual(rows.map((n: any) => [n.type, n.payload.week, n.payload.weekly]), [["lineup_reminder", 2, true], ["lineup_reminder", 2, true]]);
  const again = await enqueueLineupReminders(db, SUNDAY_NIGHT + 60_000);
  assert.equal(again.enqueued, 0);
});

test("LU13: a weekly league whose players lock one by one is told so, never that the lineup holds all week", async () => {
  const { db } = await createTestDb();
  const league = await seed(db, "weekly");
  await db.update(hostedLeagues).set({ settings: { ...(league.settings as any), rules: { lineups: { cadence: "weekly", lock: "first_pitch", lockScope: "player" } } } }).where(eq(hostedLeagues.id, league.id));
  assert.equal((await enqueueLineupReminders(db, SUNDAY_NIGHT)).enqueued, 2);
  const [n] = await db.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, league.id));
  assert.equal((n.payload as any).byPlayer, true);
  const mail = renderNotificationEmail(n as any);
  assert.match(mail.text, /Each player locks at his club's first game of the week and stays put until the next week/);
  assert.doesNotMatch(mail.text, /holds all week/);
});

test("LU4: a weekly roto league with no matchup schedule is reminded before its calendar week locks", async () => {
  const { db } = await createTestDb();
  const [league] = await db.insert(hostedLeagues).values({
    name: "Reminder roto", commissionerUserId: "commish", teamCount: 2, kind: "dynasty", seasonYear: SEASON, inviteCode: `rem-${uniq++}`, state: "in_season",
    settings: { scoring: { format: "roto_5x5" }, roster: { slots: SLOTS }, rules: { lineups: { cadence: "weekly" } } },
  }).returning();
  for (let i = 0; i < 2; i++) await db.insert(hostedFranchises).values({ leagueId: league.id, name: `RR${i + 1}`, userId: `rem-rr${uniq}-${i}`, claimToken: `rem-rr-${uniq}-${i}`, draftPosition: i + 1 });
  assert.equal((await enqueueLineupReminders(db, SUNDAY_NIGHT)).enqueued, 2, "Monday Apr 12's week locks within a day");
});

test("LU9: each week of a two-week playoff round locks on its own, so each gets its own reminder", async () => {
  const { db } = await createTestDb();
  const [league] = await db.insert(hostedLeagues).values({
    name: "Reminder round", commissionerUserId: "commish", teamCount: 2, kind: "dynasty", seasonYear: SEASON, inviteCode: `rem-${uniq++}`, state: "in_season",
    settings: { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: SLOTS }, rules: { lineups: { cadence: "weekly" } } },
  }).returning();
  const teams = [];
  for (let i = 0; i < 2; i++) teams.push((await db.insert(hostedFranchises).values({ leagueId: league.id, name: `RP${i + 1}`, userId: `rem-rp${uniq}-${i}`, claimToken: `rem-rp-${uniq}-${i}`, draftPosition: i + 1 }).returning())[0]);
  await db.insert(hostedMatchups).values([
    { leagueId: league.id, week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11", franchiseA: teams[0].id, franchiseB: teams[1].id, status: "final", seasonYear: SEASON },
    { leagueId: league.id, week: 2, startsOn: "2027-04-12", endsOn: "2027-04-25", franchiseA: teams[0].id, franchiseB: teams[1].id, status: "scheduled", playoffRound: 1, seasonYear: SEASON },
  ]);
  assert.equal((await enqueueLineupReminders(db, SUNDAY_NIGHT)).enqueued, 2, "the round's first week locks Monday Apr 12");
  // Sunday Apr 18 at 10 pm ET: the round's second week locks in two hours. It used to be inside one 14-day lock.
  assert.equal((await enqueueLineupReminders(db, Date.parse("2027-04-19T02:00:00Z"))).enqueued, 2);
  const rows = await db.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, league.id));
  assert.deepEqual(rows.map((n: any) => n.payload.periodKey).sort(), ["W2-2027", "W2-2027", "W2.2-2027", "W2.2-2027"]);
  assert.equal((await enqueueLineupReminders(db, Date.parse("2027-04-19T02:30:00Z"))).enqueued, 0, "once per week of the round");
});
