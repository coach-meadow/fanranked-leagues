/** WP4 4.8: the three commissioner nudges and their dedupe. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedNotifications } from "../../shared/models/hostedLeagues";
import { enqueueDraftNudges, enqueueUnscheduledNudges, enqueueSeatsOpenNudges, enqueuePausedLongNudges, UNSCHEDULED_MAX } from "./draftNudges";
import { draftStartOf } from "./draftStart";
import { and, eq } from "drizzle-orm";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { renderNotificationEmail } from "./notifySender";
import { renderPush } from "./pushChannel";

const NOW = Date.UTC(2027, 1, 10, 16, 0, 0);
const DAY = 86_400_000;
let uniq = 7100;

async function seedLeague(db: any, opts: { kind?: string; state?: string; createdAgoMs?: number; teams?: number; claimed?: number; settings?: any } = {}) {
  const teams = opts.teams ?? 3;
  const claimed = opts.claimed ?? teams;
  const [league] = await db.insert(hostedLeagues).values({
    name: `Nudge ${uniq}`, commissionerUserId: "commish", teamCount: teams, seasonYear: 2027, inviteCode: `ndg-${uniq++}`,
    kind: opts.kind ?? "dynasty", state: opts.state ?? "setup", settings: opts.settings ?? {},
    createdAt: new Date(NOW - (opts.createdAgoMs ?? 0)),
  }).returning();
  const ids: string[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: i < claimed ? `u${i + 1}` : null, claimToken: `ndg-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  return { league, ids };
}

const rows = (db: any, type: string) => db.select().from(hostedNotifications).where(eq(hostedNotifications.type, type));
const leagueRow = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];

test("draft_unscheduled: a week-old draft league with no draft row nudges the commissioner once a week, three times at most", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const old = await seedLeague(d, { createdAgoMs: 8 * DAY });
  const young = await seedLeague(d, { createdAgoMs: 3 * DAY });
  const scheduled = await seedLeague(d, { createdAgoMs: 20 * DAY, state: "predraft" });
  await d.insert(hostedDrafts).values({ leagueId: scheduled.league.id, rounds: 2, pickClockSeconds: 60, draftOrder: scheduled.ids, poolFilter: { kind: "universe" }, scheduledAt: new Date(NOW + DAY) });
  await seedLeague(d, { createdAgoMs: 20 * DAY, kind: "one_and_done" }); // picks, never drafts
  await seedLeague(d, { createdAgoMs: 20 * DAY, state: "in_season" });
  const pool = await seedLeague(d, { createdAgoMs: 20 * DAY, settings: { sitePool: true } });

  assert.equal(await enqueueUnscheduledNudges(db, NOW), 1);
  let sent = await rows(d, "draft_unscheduled");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].userId, "commish");
  assert.equal(sent[0].leagueId, old.league.id);
  assert.equal(sent[0].payload.days, 8);
  assert.equal(sent[0].payload.nudge, 1);
  assert.deepEqual(draftStartOf((await leagueRow(d, old.league.id)).settings).nudges?.unscheduled?.length, 1, "the send is stamped under settings.draftStart.nudges");
  assert.equal(draftStartOf((await leagueRow(d, pool.league.id)).settings).nudges, undefined, "the site pool is never nudged");

  // Same tick again: nothing (the young league is still 3 days old). Six days on, still nothing for the old league;
  // seven days on, its second; then its third; then never again. (The young league ages into its own nudges meanwhile.)
  assert.equal(await enqueueUnscheduledNudges(db, NOW + 1000), 0);
  const forOld = async () => (await rows(d, "draft_unscheduled")).filter((r: any) => r.leagueId === old.league.id);
  await enqueueUnscheduledNudges(db, NOW + 6 * DAY); assert.equal((await forOld()).length, 1);
  await enqueueUnscheduledNudges(db, NOW + 7 * DAY); assert.equal((await forOld()).length, 2);
  await enqueueUnscheduledNudges(db, NOW + 14 * DAY); assert.equal((await forOld()).length, 3);
  await enqueueUnscheduledNudges(db, NOW + 21 * DAY); assert.equal((await forOld()).length, 3, `stops after ${UNSCHEDULED_MAX}`);
  await enqueueUnscheduledNudges(db, NOW + 28 * DAY); assert.equal((await forOld()).length, 3);
  sent = await forOld();
  assert.deepEqual(sent.map((r: any) => r.payload.nudge).sort(), [1, 2, 3]);
  assert.equal(draftStartOf((await leagueRow(d, old.league.id)).settings).nudges?.unscheduled?.length, 3);
  const forYoung = (await rows(d, "draft_unscheduled")).filter((r: any) => r.leagueId === young.league.id);
  assert.ok(forYoung.length >= 1 && forYoung.every((r: any) => new Date(r.scheduledAt).getTime() >= NOW + 4 * DAY), "the young league was first nudged only once it was a week old");

  // Once a draft exists the nudges stop even under the cap.
  const late = await seedLeague(d, { createdAgoMs: 8 * DAY });
  await d.insert(hostedDrafts).values({ leagueId: late.league.id, rounds: 2, pickClockSeconds: 60, draftOrder: late.ids, poolFilter: { kind: "universe" } });
  assert.equal(await enqueueUnscheduledNudges(db, NOW), 0);
});

test("seats_open_before_draft: once per draft, inside the last 24 hours, only when seats are unclaimed", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const soon = await seedLeague(d, { state: "predraft", teams: 3, claimed: 2 });
  const [dSoon] = await d.insert(hostedDrafts).values({ leagueId: soon.league.id, rounds: 2, pickClockSeconds: 60, draftOrder: soon.ids, poolFilter: { kind: "universe" }, scheduledAt: new Date(NOW + 20 * 3_600_000) }).returning();
  const far = await seedLeague(d, { state: "predraft", teams: 3, claimed: 1 });
  await d.insert(hostedDrafts).values({ leagueId: far.league.id, rounds: 2, pickClockSeconds: 60, draftOrder: far.ids, poolFilter: { kind: "universe" }, scheduledAt: new Date(NOW + 30 * 3_600_000) });
  const full = await seedLeague(d, { state: "predraft", teams: 2, claimed: 2 });
  await d.insert(hostedDrafts).values({ leagueId: full.league.id, rounds: 2, pickClockSeconds: 60, draftOrder: full.ids, poolFilter: { kind: "universe" }, scheduledAt: new Date(NOW + 2 * 3_600_000) });
  const offline = await seedLeague(d, { state: "predraft", teams: 3, claimed: 1 });
  await d.insert(hostedDrafts).values({ leagueId: offline.league.id, rounds: 2, mode: "offline", pickClockSeconds: 60, draftOrder: offline.ids, poolFilter: { kind: "universe" }, scheduledAt: new Date(NOW + 2 * 3_600_000) });

  assert.equal(await enqueueSeatsOpenNudges(db, NOW), 1);
  const sent = await rows(d, "seats_open_before_draft");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].userId, "commish");
  assert.equal(sent[0].draftId, dSoon.id);
  assert.deepEqual({ open: sent[0].payload.open, claimed: sent[0].payload.claimed, teams: sent[0].payload.teams }, { open: 1, claimed: 2, teams: 3 });
  assert.equal(await enqueueSeatsOpenNudges(db, NOW + 3_600_000), 0, "once per draft");
  // The far draft comes into the window later and gets its own.
  assert.equal(await enqueueSeatsOpenNudges(db, NOW + 7 * 3_600_000), 1);
  assert.equal((await rows(d, "seats_open_before_draft")).length, 2);
  // DS7: the draft moves after its warning went out: the commissioner is warned again for the new time, once.
  await d.update(hostedDrafts).set({ scheduledAt: new Date(NOW + 22 * 3_600_000) }).where(eq(hostedDrafts.id, dSoon.id));
  assert.equal(await enqueueSeatsOpenNudges(db, NOW + 8 * 3_600_000), 1);
  assert.equal(await enqueueSeatsOpenNudges(db, NOW + 9 * 3_600_000), 0);
});

test("draft_paused_long: a draft paused over a day nudges once a day while it stays paused", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const a = await seedLeague(d, { state: "predraft" });
  const [paused] = await d.insert(hostedDrafts).values({ leagueId: a.league.id, rounds: 2, status: "paused", currentPickNo: 4, pickClockSeconds: 60, draftOrder: a.ids, poolFilter: { kind: "universe" }, updatedAt: new Date(NOW - 25 * 3_600_000) }).returning();
  const b = await seedLeague(d, { state: "predraft" });
  await d.insert(hostedDrafts).values({ leagueId: b.league.id, rounds: 2, status: "paused", currentPickNo: 1, pickClockSeconds: 60, draftOrder: b.ids, poolFilter: { kind: "universe" }, updatedAt: new Date(NOW - 2 * 3_600_000) });
  const c = await seedLeague(d, { state: "predraft" });
  await d.insert(hostedDrafts).values({ leagueId: c.league.id, rounds: 2, status: "active", currentPickNo: 1, pickClockSeconds: 60, draftOrder: c.ids, poolFilter: { kind: "universe" }, updatedAt: new Date(NOW - 50 * 3_600_000) });

  assert.equal(await enqueuePausedLongNudges(db, NOW), 1);
  const sent = await rows(d, "draft_paused_long");
  assert.equal(sent[0].draftId, paused.id);
  assert.equal(sent[0].payload.pickNo, 4);
  assert.equal(sent[0].payload.hours, 25);
  assert.equal(await enqueuePausedLongNudges(db, NOW + 3_600_000), 0, "once a day");
  // The next day: the first draft again, and the second draft (now 27 hours paused) for the first time.
  assert.equal(await enqueuePausedLongNudges(db, NOW + 25 * 3_600_000), 2, "the next day it comes again");
  const forA = async () => d.select().from(hostedNotifications).where(and(eq(hostedNotifications.type, "draft_paused_long"), eq(hostedNotifications.draftId, paused.id)));
  assert.equal((await forA()).length, 2);
  // Resumed: nothing more for it; the still-paused draft keeps its daily note.
  await d.update(hostedDrafts).set({ status: "active" }).where(eq(hostedDrafts.id, paused.id));
  assert.equal(await enqueuePausedLongNudges(db, NOW + 50 * 3_600_000), 1);
  assert.equal((await forA()).length, 2);

  // The combined tick reports all three counts and keeps going when one has nothing to do.
  const all = await enqueueDraftNudges(db, NOW + 50 * 3_600_000 + 1000);
  assert.deepEqual(all, { unscheduled: 0, seatsOpen: 0, pausedLong: 0 });
});

test("seats_open_before_draft: a sample league's scheduled draft never nudges (its open seats are fictional)", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const sample = await seedLeague(d, { state: "predraft", teams: 3, claimed: 1 });
  await d.update(hostedLeagues).set({ visibility: "sample" }).where(eq(hostedLeagues.id, sample.league.id));
  await d.insert(hostedDrafts).values({ leagueId: sample.league.id, rounds: 2, pickClockSeconds: 60, draftOrder: sample.ids, poolFilter: { kind: "universe" }, scheduledAt: new Date(NOW + 2 * 3_600_000) });
  assert.equal(await enqueueSeatsOpenNudges(db, NOW), 0);
  assert.equal((await rows(d, "seats_open_before_draft")).length, 0);
});

// F25: a league brought over with its rosters follows the checklist's next step: no nudge for a dynasty
// league (its rookie draft is optional); an imported league with empty teams is nudged as any new league is. A keeper
// league's draft waits for its keeper deadline: nothing before it, then the standard reminders from
// the morning after, worded for a deadline that has passed and naming the League tab, where a season league's draft lives.
test("draft_unscheduled: an imported league holding players follows its next step", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const IMP = { importedFrom: { provider: "fantrax", leagueId: "fx" } };
  const dyn = await seedLeague(d, { createdAgoMs: 8 * DAY, settings: IMP });
  await d.update(hostedLeagues).set({ leagueType: "dynasty" }).where(eq(hostedLeagues.id, dyn.league.id));
  const keep = await seedLeague(d, { createdAgoMs: 8 * DAY, settings: IMP });
  await d.update(hostedLeagues).set({ leagueType: "keeper" }).where(eq(hostedLeagues.id, keep.league.id));
  const empty = await seedLeague(d, { createdAgoMs: 8 * DAY, settings: IMP });
  await d.update(hostedLeagues).set({ leagueType: "dynasty" }).where(eq(hostedLeagues.id, empty.league.id));
  for (const l of [dyn, keep]) await d.insert(hostedRosters).values({ leagueId: l.league.id, franchiseId: l.ids[0], playerId: `p-${l.league.id}`, slot: "bench" });

  // Feb 10: the keeper league's deadline is ahead, so only the empty league is told.
  assert.equal(await enqueueUnscheduledNudges(db, NOW), 1);
  let sent = await rows(d, "draft_unscheduled");
  assert.deepEqual(sent.map((r: any) => r.leagueId), [empty.league.id], "no nudge for the dynasty league holding players, none yet for the keeper league");
  assert.deepEqual([sent[0].payload.step, sent[0].payload.of, sent[0].payload.kind], [undefined, UNSCHEDULED_MAX, "dynasty"]);
  const forKeep = async () => (await rows(d, "draft_unscheduled")).filter((r: any) => r.leagueId === keep.league.id);
  // The deadline day itself (open through 11:59 PM Eastern) and the small hours after it: still nothing.
  await enqueueUnscheduledNudges(db, Date.UTC(2027, 2, 2, 3, 0, 0)); // Mar 1, 10 PM Eastern
  await enqueueUnscheduledNudges(db, Date.UTC(2027, 2, 2, 12, 0, 0)); // Mar 2, 7 AM Eastern
  assert.equal((await forKeep()).length, 0);
  // Mar 2, 9 AM Eastern: the first one, saying the deadline has passed.
  const MAR2 = Date.UTC(2027, 2, 2, 14, 0, 0);
  await enqueueUnscheduledNudges(db, MAR2);
  sent = await forKeep();
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].payload.step, sent[0].payload.afterKeepers, sent[0].payload.nudge, sent[0].payload.of], ["keepers_then_draft", true, 1, UNSCHEDULED_MAX]);
  const email = renderNotificationEmail(sent[0]);
  assert.match(email.text, /^The keeper deadline has passed and Nudge \d+ has no draft on the calendar yet\. Pick a start time from the League tab/);
  assert.doesNotMatch(email.text, /Draft tab/);
  const push = renderPush(sent[0]);
  assert.match(push.body, /the keeper deadline has passed and no draft is on the calendar\. Pick a time from the League tab\.$/);
  // Then once a week while there is still no draft, three in all; a draft row stops them.
  await enqueueUnscheduledNudges(db, MAR2 + 6 * DAY); assert.equal((await forKeep()).length, 1);
  await enqueueUnscheduledNudges(db, MAR2 + 7 * DAY); assert.equal((await forKeep()).length, 2);
  await d.insert(hostedDrafts).values({ leagueId: keep.league.id, rounds: 2, pickClockSeconds: 60, draftOrder: keep.ids, poolFilter: { kind: "universe" }, scheduledAt: new Date(MAR2 + 20 * DAY) });
  await enqueueUnscheduledNudges(db, MAR2 + 14 * DAY); assert.equal((await forKeep()).length, 2);
});

// A keeper league brought over after its keeper deadline is told the next day, not a week on (its draft is close).
test("draft_unscheduled: a keeper league imported after its deadline hears a day after it came over", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const MAR5 = Date.UTC(2027, 2, 5, 16, 0, 0);
  const [league] = await d.insert(hostedLeagues).values({ name: "Late Keepers", commissionerUserId: "commish", teamCount: 2, seasonYear: 2027, inviteCode: `ndg-${uniq++}`, kind: "dynasty", leagueType: "keeper", state: "setup", settings: { importedFrom: { provider: "fantrax", leagueId: "fx" } }, createdAt: new Date(MAR5) }).returning();
  const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "T1", userId: "u1", claimToken: `ndg-ct-${uniq++}`, draftPosition: 1 }).returning();
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: f.id, playerId: "p-late", slot: "bench" });
  assert.equal(await enqueueUnscheduledNudges(db, MAR5 + 3_600_000), 0, "left alone on its first day");
  assert.equal(await enqueueUnscheduledNudges(db, MAR5 + DAY), 1);
  assert.equal((await rows(d, "draft_unscheduled"))[0].payload.afterKeepers, true);
});
