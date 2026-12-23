/**
 * The draft clock notices' fast lane (football playoff spec SC3): clock notices drain on their own lane, ahead of any
 * backlog; a football manager already in the room gets no push; a slow football draft emails "You're on the clock" by
 * default only to a member with no push channel.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedDrafts, hostedFranchises, hostedLeagues, hostedNotifications } from "../../shared/models/hostedLeagues";
import { startDraft } from "./draftEngine";
import { CLOCK_FAST_TYPES, clockPushSkipped, fastClockTransport, processPendingNotifications, type OutboxNotification } from "./notifySender";
import { prefsOf, slowClockEmailWanted, emailWanted, setPrefs } from "./fun/notifyPrefs";

const NOW = Date.UTC(2027, 0, 12, 1, 0, 0);
let seq = 0;

async function seed(db: any, kind: string, mode: "slow" | "live", settings: any = {}) {
  const [league] = await db.insert(hostedLeagues).values({ name: "Clock", kind, commissionerUserId: "u1", teamCount: 2, seasonYear: 2026, inviteCode: `cn-${seq++}`, state: "predraft", settings }).returning();
  const fs: any[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `cn-${league.id.slice(0, 6)}-${i}`, draftPosition: i + 1 }).returning();
    fs.push(f);
  }
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, rounds: 1, pickClockSeconds: mode === "slow" ? 3600 : 60, mode, draftOrder: fs.map((f) => f.id), poolFilter: { kind: "universe" } }).returning();
  return { league, draft };
}
const rowsOf = async (db: any, draftId: string) => db.select().from(hostedNotifications).where(eq(hostedNotifications.draftId, draftId));

test("a football manager in the room gets no clock push; everyone else, and every baseball manager, does", () => {
  const present = new Set(["u1"]);
  assert.equal(clockPushSkipped({ userId: "u1", payload: { kind: "fb_playoff_draft" } }, present), true);
  assert.equal(clockPushSkipped({ userId: "u2", payload: { kind: "fb_playoff_draft" } }, present), false);
  assert.equal(clockPushSkipped({ userId: "u1", payload: { kind: "dynasty" } }, present), false);
  assert.equal(clockPushSkipped({ userId: "u1", payload: {} }, present), false);
});

test("the fast transport skips a manager in the room and gives up on a send past its timeout", async () => {
  const sent: string[] = [];
  const base = async (n: OutboxNotification) => { sent.push(n.userId); };
  const fast = fastClockTransport(base, () => new Set(["u1"]));
  const n = (userId: string): OutboxNotification => ({ id: userId, userId, leagueId: "L", draftId: "D", type: "on_the_clock", payload: { kind: "fb_playoff_draft" } });
  await fast(n("u1"));
  await fast(n("u2"));
  assert.deepEqual(sent, ["u2"]);
  const slow = fastClockTransport(() => new Promise((r) => setTimeout(r, 200)), () => new Set(), 20);
  await assert.rejects(slow(n("u3")), /took over 20 ms/);
});

test("the clock lane sends a pick's notice at once with 2,000 reminders queued ahead of it; the main drain leaves it alone", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const backlog = Array.from({ length: 2000 }, (_, i) => ({ userId: `r${i}`, type: "draft_reminder", payload: {}, scheduledAt: new Date(NOW - 60_000) }));
  for (let i = 0; i < backlog.length; i += 500) await d.insert(hostedNotifications).values(backlog.slice(i, i + 500));
  const { draft } = await seed(d, "fb_playoff_draft", "live");
  await startDraft(d, draft.id, NOW);
  const clock = (await rowsOf(d, draft.id)).filter((r: any) => r.type === "on_the_clock");
  assert.equal(clock.length, 1);
  assert.equal(clock[0].payload.kind, "fb_playoff_draft");
  assert.equal(clock[0].payload.url, `/football/draft/${draft.id}`, "football clock links go to the football room");
  // The main drain's first batch takes reminders only.
  const mainSeen: string[] = [];
  await processPendingNotifications(d, async (n) => { mainSeen.push(n.type); }, NOW + 1000, 50, { excludeTypes: CLOCK_FAST_TYPES, resetStuck: false });
  assert.ok(mainSeen.length === 50 && mainSeen.every((t) => t === "draft_reminder"));
  // One fast-lane drain, 2 seconds later, sends it.
  const fastSeen: string[] = [];
  const r = await processPendingNotifications(d, async (n) => { fastSeen.push(n.type); }, NOW + 2000, 50, { types: CLOCK_FAST_TYPES, emailDisabled: true, resetStuck: false });
  assert.deepEqual(fastSeen, ["on_the_clock"]);
  assert.equal(r.sent, 1);
});

test("a baseball clock notice links its draft room too (DRAFT-9: it used to carry no url)", async () => {
  const { db } = await createTestDb();
  const { draft } = await seed(db as any, "dynasty", "live");
  await startDraft(db as any, draft.id, NOW);
  const clock = (await rowsOf(db as any, draft.id)).filter((r: any) => r.type === "on_the_clock");
  assert.equal(clock.length, 1);
  assert.equal(clock[0].payload.url, `/leagues/draft/${draft.id}`);
});

test("slow-draft email: wanted by default only without a push channel; an explicit switch wins", () => {
  const none = prefsOf({}, "u", "fb_playoff_draft");
  assert.equal(slowClockEmailWanted(none, false), true);
  assert.equal(slowClockEmailWanted(none, true), false);
  assert.equal(slowClockEmailWanted({ ...none, slowClockEmail: true }, true), true);
  assert.equal(slowClockEmailWanted({ ...none, slowClockEmail: false }, false), false);
  assert.equal(emailWanted(none, "slow_clock_email"), true, "queued only when wanted, so the sender emails it");
  assert.equal(emailWanted({ ...none, slowClockEmail: false }, "slow_clock_email"), false);
});

test("every slow draft queues the clock email for a member with no push; live drafts and members who said no do not", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const fb = await seed(d, "fb_playoff_draft", "slow");
  await startDraft(d, fb.draft.id, NOW);
  let rows = await rowsOf(d, fb.draft.id);
  assert.deepEqual(rows.filter((r: any) => r.type === "slow_clock_email").map((r: any) => r.userId), ["u1"]);

  const live = await seed(d, "fb_playoff_draft", "live");
  await startDraft(d, live.draft.id, NOW);
  assert.equal((await rowsOf(d, live.draft.id)).filter((r: any) => r.type === "slow_clock_email").length, 0);

  // A hosted baseball league's slow draft emails too: its managers without push heard nothing before.
  const baseball = await seed(d, "dynasty", "slow");
  await startDraft(d, baseball.draft.id, NOW);
  assert.deepEqual((await rowsOf(d, baseball.draft.id)).filter((r: any) => r.type === "slow_clock_email").map((r: any) => r.userId), ["u1"]);
  const baseballLive = await seed(d, "dynasty", "live");
  await startDraft(d, baseballLive.draft.id, NOW);
  assert.equal((await rowsOf(d, baseballLive.draft.id)).filter((r: any) => r.type === "slow_clock_email").length, 0);

  // A Best Ball room's slow draft emails like a football one.
  const room = await seed(d, "dynasty", "slow", { room: { template: "best_ball_40" } });
  await startDraft(d, room.draft.id, NOW);
  assert.deepEqual((await rowsOf(d, room.draft.id)).filter((r: any) => r.type === "slow_clock_email").map((r: any) => r.userId), ["u1"]);

  const said = await seed(d, "fb_playoff_draft", "slow");
  await setPrefs(d, { ...said.league }, "u1", { slowClockEmail: false });
  const [fresh] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, said.league.id));
  assert.equal(prefsOf(fresh.settings, "u1", fresh.kind).slowClockEmail, false);
  await startDraft(d, said.draft.id, NOW);
  rows = await rowsOf(d, said.draft.id);
  assert.equal(rows.filter((r: any) => r.type === "slow_clock_email").length, 0);
});
