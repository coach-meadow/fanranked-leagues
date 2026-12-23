/**
 * Leagues Fantasy Baseball Leagues runs (Best Ball 40 plan E4, Oct 15 2026): the admin who is commissioner on the row of a public
 * room hears no "schedule the draft" or "seats still open" nudge and no notice per join, since rooms schedule
 * themselves when they fill. A draft paused for a day still tells them, since only they can resume it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { enqueueUnscheduledNudges, enqueueSeatsOpenNudges, enqueuePausedLongNudges } from "./draftNudges";
import { enqueueLeagueJoined } from "./fun/onboarding";
import { siteHostedFlag } from "../../shared/hosted/siteHosted";

const NOW = Date.UTC(2026, 11, 2, 18, 0, 0);
const DAY = 86_400_000;
let uniq = 0;
const ROOM = { siteHosted: siteHostedFlag("admin", new Date(NOW).toISOString()), bestBallLeague: { enabled: true } };

async function seed(db: any, settings: any, opts: { state?: string; claimed?: number } = {}) {
  const [league] = await db.insert(hostedLeagues).values({
    name: `Room ${uniq}`, commissionerUserId: "admin", teamCount: 3, seasonYear: 2027, inviteCode: `room-${uniq++}`,
    kind: "dynasty", state: opts.state ?? "predraft", settings, createdAt: new Date(NOW - 10 * DAY),
  }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: i < (opts.claimed ?? 3) ? `u${i + 1}` : null, claimToken: `room-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  return { league, ids };
}
const sent = async (db: any, type: string) => (await db.select().from(hostedNotifications).where(eq(hostedNotifications.type, type))).map((r: any) => r.leagueId);

test("a public room gets no unscheduled or seats-open nudge; the same league run by a person does", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  await seed(d, ROOM);
  const mine = await seed(d, {});
  assert.equal(await enqueueUnscheduledNudges(db, NOW), 1);
  assert.deepEqual(await sent(d, "draft_unscheduled"), [mine.league.id]);
  const open = { claimed: 2 };
  const roomSoon = await seed(d, ROOM, open);
  const mineSoon = await seed(d, {}, open);
  for (const x of [roomSoon, mineSoon]) {
    await d.insert(hostedDrafts).values({ leagueId: x.league.id, rounds: 2, pickClockSeconds: 3600, draftOrder: x.ids, poolFilter: { kind: "universe" }, scheduledAt: new Date(NOW + 3_600_000) });
  }
  assert.equal(await enqueueSeatsOpenNudges(db, NOW), 1);
  assert.deepEqual(await sent(d, "seats_open_before_draft"), [mineSoon.league.id]);
});

test("a public room paused for a day still tells the admin", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const room = await seed(d, ROOM);
  await d.insert(hostedDrafts).values({ leagueId: room.league.id, rounds: 2, status: "paused", currentPickNo: 3, pickClockSeconds: 3600, draftOrder: room.ids, poolFilter: { kind: "universe" }, updatedAt: new Date(NOW - 25 * 3_600_000) });
  assert.equal(await enqueuePausedLongNudges(db, NOW), 1);
  assert.deepEqual(await sent(d, "draft_paused_long"), [room.league.id]);
});

test("a join to a public room posts the chat line but sends the admin no notice", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const room = await seed(d, ROOM, { claimed: 2 });
  const mine = await seed(d, {}, { claimed: 2 });
  assert.deepEqual(await enqueueLeagueJoined(db, room.league, { id: room.ids[2], name: "Gamma", userId: "u9" }), { notified: 0 });
  assert.deepEqual(await enqueueLeagueJoined(db, mine.league, { id: mine.ids[2], name: "Gamma", userId: "u9" }), { notified: 1 });
  assert.deepEqual(await sent(d, "league_joined"), [mine.league.id]);
  const chat = await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, room.league.id));
  assert.ok(chat.some((m: any) => m.body === "Gamma joined the league."));
});
