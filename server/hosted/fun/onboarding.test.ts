import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedNotifications } from "../../../shared/models/hostedLeagues";
import { hostedDraftsV2 } from "../../../shared/models/hostedDraftsV2";
import { hostedLeagueChat } from "../../../shared/models/hostedLeagueChat";
import { enqueueLeagueCreated, enqueueLeagueJoined, enqueueDraftScheduled, enqueueDraftScheduledForJoiner, enqueuePicksOpen, picksOpenOnStart, enqueueDraftReminders, DRAFT_REMINDER_LEAD, setDraftPoll, voteDraftPoll, pollTally, regenerateInviteCode, leagueCardStatus, finishLeagueCreate } from "./onboarding";
import { renderNotificationEmail } from "../notifySender";
import { hostedDaySchedule } from "../../../shared/models/hostedFun";
import { runWithClock } from "../../lib/clock";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { registerJob, unregisterJob } from "../../jobs/registry";
import { plugInSideGames } from "../games";

plugInSideGames();

let uniq = 5200;
async function seed(db: any, kind = "one_and_done", extra: Record<string, unknown> = {}) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Onboard League", commissionerUserId: "host", teamCount: 3, seasonYear: 2026, inviteCode: `ob-${uniq++}`, state: "predraft", kind, settings: {}, ...extra,
  }).returning();
  const frs = await db.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Host Team", userId: "host", claimToken: `ct-${uniq++}`, draftPosition: 1 },
    { leagueId: league.id, name: "Bob's Bombs", userId: "bob", claimToken: `ct-${uniq++}`, draftPosition: 2 },
    { leagueId: league.id, name: "Open Seat", userId: null, claimToken: `ct-${uniq++}`, draftPosition: 3 },
  ]).returning();
  return { league, frs };
}

test("join: host is notified once and chat gets a system line; host joining self is silent", async () => {
  const { db } = await createTestDb();
  const { league, frs } = await seed(db);
  const r = await enqueueLeagueJoined(db as any, league, frs[1]);
  assert.equal(r.notified, 1);
  const r2 = await enqueueLeagueJoined(db as any, league, frs[0]);
  assert.equal(r2.notified, 0);
  const notes = await db.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, league.id));
  assert.equal(notes.length, 1);
  assert.equal(notes[0].userId, "host");
  assert.equal(notes[0].type, "league_joined");
  const mail = renderNotificationEmail(notes[0] as any);
  assert.match(mail.subject, /Bob's Bombs joined/);
  assert.match(mail.html, /\/leagues\/fun\//);
  const chat = await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.equal(chat.length, 2);
  assert.equal(chat[0].userId, "system");
});

test("picks open: every claimed member once, idempotent", async () => {
  const { db } = await createTestDb();
  const { league } = await seed(db);
  assert.equal((await enqueuePicksOpen(db as any, league)).notified, 2);
  assert.equal((await enqueuePicksOpen(db as any, league)).notified, 0);
  const mail = renderNotificationEmail({ type: "picks_open", payload: { leagueName: "Onboard League", url: "/leagues/fun/x" } } as any);
  assert.match(mail.subject, /Picks are open/);
});

test("draft reminders: fire one hour out, once per member per draft, and link the draft room", async () => {
  const { db } = await createTestDb();
  const { league, frs } = await seed(db, "long_ball");
  const start = Date.UTC(2026, 8, 28, 23);
  const [draft] = await db.insert(hostedDrafts).values({
    leagueId: league.id, rounds: 6, pickClockSeconds: 90, mode: "live", status: "scheduled",
    draftOrder: frs.map((f: any) => f.id), scheduledAt: new Date(start),
  }).returning();
  // A reminder row from the old 24-hour rule (no lead) must not block the 1-hour one.
  await db.insert(hostedNotifications).values({ userId: frs[0].userId, leagueId: league.id, draftId: draft.id, type: "draft_reminder", payload: { leagueName: league.name }, status: "sent" });
  assert.deepEqual(await enqueueDraftReminders(db as any, start - 20 * 3_600_000), { drafts: 0, notified: 0 }); // 20h out: too early now
  assert.deepEqual(await enqueueDraftReminders(db as any, start - 65 * 60_000), { drafts: 0, notified: 0 }); // 65 min out: not yet
  assert.deepEqual(await enqueueDraftReminders(db as any, start - 58 * 60_000), { drafts: 1, notified: 2 }); // first 5-minute tick inside the hour
  assert.deepEqual(await enqueueDraftReminders(db as any, start - 53 * 60_000), { drafts: 1, notified: 0 }); // next tick: deduped
  assert.deepEqual(await enqueueDraftReminders(db as any, start - 60_000), { drafts: 1, notified: 0 });
  assert.deepEqual(await enqueueDraftReminders(db as any, start + 60_000), { drafts: 0, notified: 0 }); // started: nothing
  const notes = (await db.select().from(hostedNotifications).where(eq(hostedNotifications.draftId, draft.id))).filter((n: any) => n.payload?.lead === DRAFT_REMINDER_LEAD);
  assert.equal(DRAFT_REMINDER_LEAD, "1h");
  assert.equal(notes.length, 2);
  assert.equal(new Set(notes.map((n: any) => n.userId)).size, 2);
  const p0 = notes[0].payload as any;
  assert.equal(p0.minutes, 58);
  assert.equal(p0.url, `/leagues/draft/${draft.id}`);
  assert.equal(p0.text, "The draft is in 1 hour. Please get ready to draft.");
  const mail = renderNotificationEmail(notes[0] as any);
  assert.equal(mail.subject, "Your Draft Starts in 1 Hour");
  assert.match(mail.html, /Open the Draft Room/);
  assert.match(mail.text, new RegExp(`/leagues/draft/${draft.id}`));
});

test("DS7: a draft moved after its reminder went out is reminded again before the new time, once", async () => {
  const { db } = await createTestDb();
  const { league, frs } = await seed(db, "long_ball");
  const start = Date.UTC(2026, 8, 28, 23);
  const [draft] = await db.insert(hostedDrafts).values({
    leagueId: league.id, rounds: 6, pickClockSeconds: 90, mode: "live", status: "scheduled",
    draftOrder: frs.map((f: any) => f.id), scheduledAt: new Date(start),
  }).returning();
  assert.equal((await enqueueDraftReminders(db as any, start - 55 * 60_000)).notified, 2);
  // Moved to the same time tomorrow, after the reminder went out.
  const moved = start + 86_400_000;
  await db.update(hostedDrafts).set({ scheduledAt: new Date(moved) }).where(eq(hostedDrafts.id, draft.id));
  assert.equal((await enqueueDraftReminders(db as any, moved - 55 * 60_000)).notified, 2, "a reminder for the new time");
  assert.equal((await enqueueDraftReminders(db as any, moved - 50 * 60_000)).notified, 0, "still once per start time");
});

test("draft reminders: a draft scheduled 20 minutes out says 20 minutes", async () => {
  const { db } = await createTestDb();
  const { league, frs } = await seed(db, "long_ball");
  const now = Date.UTC(2026, 8, 28, 22);
  await db.insert(hostedDrafts).values({
    leagueId: league.id, rounds: 6, pickClockSeconds: 90, mode: "live", status: "scheduled",
    draftOrder: frs.map((f: any) => f.id), scheduledAt: new Date(now + 20 * 60_000),
  });
  assert.equal((await enqueueDraftReminders(db as any, now)).notified, 2);
  const [n] = await db.select().from(hostedNotifications).where(eq(hostedNotifications.type, "draft_reminder"));
  assert.equal(renderNotificationEmail(n as any).subject, "Your Draft Starts in 20 Minutes");
});

test("draft poll: host proposes, members vote, tally leads; invite regenerates; card status counts", async () => {
  const { db } = await createTestDb();
  const { league } = await seed(db, "long_ball");
  await assert.rejects(setDraftPoll(db as any, league, "bob", ["2026-09-27T00:00:00Z", "2026-09-28T00:00:00Z"]), (e: any) => e.code === "bad_franchise");
  const poll = await setDraftPoll(db as any, league, "host", ["2026-09-27T00:00:00Z", "2026-09-28T00:00:00Z", "2026-09-29T00:00:00Z"]);
  assert.equal(poll.options.length, 3);
  let [l] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  await voteDraftPoll(db as any, l, "bob", 1);
  [l] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  await voteDraftPoll(db as any, l, "host", 1);
  [l] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  await voteDraftPoll(db as any, l, "bob", 2); // changes his vote
  [l] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const t = pollTally((l.settings as any).draftPoll)!;
  assert.deepEqual(t.counts, [0, 1, 1]);
  assert.equal(t.total, 2);
  await assert.rejects(voteDraftPoll(db as any, l, "bob", 9), (e: any) => e.code === "bad_request");

  const tokensBefore = new Map((await db.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id))).map((f: any) => [f.id, f]));
  await regenerateInviteCode(db as any, league, "host", "newcode123");
  [l] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(l.inviteCode, "newcode123");
  // Every open team's claim link changes with the invite link; a team with a manager keeps its own.
  for (const f of await db.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id))) {
    const was = tokensBefore.get(f.id) as any;
    if (f.userId) assert.equal(f.claimToken, was.claimToken, `${f.name} keeps its claim link`);
    else assert.notEqual(f.claimToken, was.claimToken, `${f.name}'s old claim link stops working`);
  }

  const st = await leagueCardStatus(db as any, [league.id]);
  assert.deepEqual(st.get(league.id), { claimed: 2, members: 3, draftAt: null, draftStatus: null, draftId: null });
});

test("draft poll: a co-commissioner posts one too, as they move the draft to its winner; a manager still cannot", async () => {
  const { db } = await createTestDb();
  const { league } = await seed(db, "long_ball", { settings: { commissioners: { co: ["bob"] } } });
  const poll = await setDraftPoll(db as any, league, "bob", ["2026-09-27T00:00:00Z", "2026-09-28T00:00:00Z"]);
  assert.equal(poll.options.length, 2);
  await assert.rejects(setDraftPoll(db as any, league, "carol", ["2026-09-27T00:00:00Z", "2026-09-28T00:00:00Z"]), (e: any) => e.code === "bad_franchise");
});

test("picks open, season-long league: generic copy and chat line", async () => {
  const { db } = await createTestDb();
  const { league } = await seed(db);
  await enqueuePicksOpen(db as any, league);
  const [n] = await db.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, league.id));
  assert.equal((n.payload as any).opensOn, undefined);
  const mail = renderNotificationEmail(n as any);
  assert.equal(mail.subject, "Picks are open in Onboard League");
  assert.ok(mail.text.startsWith("Picks are open. Make today's hitter and pitcher picks before first pitch."), mail.text);
  const chat = await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.equal(chat[0].body, "Picks are open. Make today's picks from the Today tab.");
});

test("join the site pool: chat line only, no email to the host", async () => {
  const { db } = await createTestDb();
  const { league, frs } = await seed(db, "one_and_done", { settings: { sitePool: true } });
  assert.equal((await enqueueLeagueJoined(db as any, league, frs[1])).notified, 0);
  assert.equal((await db.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, league.id))).length, 0);
  const chat = await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.equal(chat.length, 1);
});

test("wp10 10.7: finishLeagueCreate numbers the league and queues the commissioner's setup notice for every kind", async () => {
  const { db } = await createTestDb();
  for (const kind of ["one_and_done", "october_box", "long_ball", "playoff_draft", "dynasty"]) {
    const { league } = await seed(db, kind);
    const fresh = await finishLeagueCreate(db as any, league, { provider: kind === "dynasty" ? "yahoo" : null });
    assert.equal(fresh.id, league.id);
    const notes = await db.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, league.id));
    assert.deepEqual(notes.map((n: any) => [n.type, n.userId]), [["league_created", "host"]], kind);
    assert.match(String((notes[0].payload as any).inviteUrl), /\/leagues\/join\//);
    assert.match(renderNotificationEmail(notes[0] as any).subject, /is set up$/);
  }
});

// A New League Welcome draft is ready the moment a league is made or imported, so finishing
// either runs the league-welcome job at once; a public room does not.
test("finishLeagueCreate runs the league-welcome job right after a new league or an import, never for a public room", async () => {
  const { db } = await createTestDb();
  let runs = 0;
  registerJob({ name: "league-welcome", cron: "0 0 1 1 *", run: () => { runs++; } });
  try {
    const { league: made } = await seed(db, "dynasty");
    await finishLeagueCreate(db as any, made);
    for (let i = 0; i < 20 && runs < 1; i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal(runs, 1);
    const { league: room } = await seed(db, "dynasty", { settings: { room: { template: "bb40" } } });
    await finishLeagueCreate(db as any, room);
    const { league: imported } = await seed(db, "dynasty", { settings: { importedFrom: { provider: "fantrax" } } });
    await finishLeagueCreate(db as any, imported, { provider: "fantrax" });
    for (let i = 0; i < 20 && runs < 2; i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal(runs, 2);
  } finally {
    unregisterJob("league-welcome");
  }
});

// F25: the league-created email follows the setup checklist's next step for a league brought over with its
// rosters, and names the Fantrax Helper for a Fantrax import. A league made here reads as before.
test("league created: the email's next step follows the checklist rule, with the invite link and, for Fantrax, the Helper", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, frs } = await seed(db);
  const imported = { ...league, leagueType: "dynasty", settings: { importedFrom: { provider: "fantrax", leagueId: "fx" } } };
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: frs[0].id, playerId: "p1", slot: "bench" });
  await enqueueLeagueCreated(d, imported, { provider: "fantrax" });
  await enqueueLeagueCreated(d, { ...league, leagueType: "dynasty", settings: {} });
  const notes = (await d.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, league.id))).filter((n: any) => n.type === "league_created");
  assert.equal(notes.length, 2);
  const [fx, plain] = notes.sort((a: any, b: any) => (a.payload.next ? -1 : 1));
  assert.equal(fx.payload.next, "rookie_draft");
  assert.equal(plain.payload.next, undefined, "a league made here carries no step");
  const mail = renderNotificationEmail(fx as any);
  assert.match(mail.text, /A rookie draft is optional/);
  assert.match(mail.text, /Run the Fantrax Helper/);
  assert.match(mail.html, /\/leagues\/join\//, "the invite link");
  assert.doesNotMatch(renderNotificationEmail(plain as any).text, /Fantrax Helper/);
});

// Dec 4 2026 (DSV3): "Draft scheduled" goes to the managers seated when the draft is scheduled or moved. A manager who
// takes a team afterwards hears the time when he joins, once, instead of first hearing of the draft an hour before it.
test("join after the draft is scheduled: the new manager is told the draft time, once per draft and start time", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const NOW = Date.UTC(2027, 1, 20, 17, 0, 0);
  const { league, frs } = await seed(db, "dynasty", { name: "Late Joiners", state: "setup" });
  const at = new Date(Date.UTC(2027, 2, 13, 23, 0, 0));
  const [draft] = await d.insert(hostedDrafts).values({ leagueId: league.id, rounds: 28, mode: "live", pickClockSeconds: 90, draftOrder: frs.map((f: any) => f.id), poolFilter: { kind: "universe" }, scheduledAt: at }).returning();
  // Scheduling told the two seated managers and nobody else.
  assert.equal((await enqueueDraftScheduled(d, league, { id: draft.id, scheduledAt: at, mode: "live", rounds: 28, format: "snake" })).notified, 2);
  const told = async (userId: string) => (await d.select().from(hostedNotifications).where(eq(hostedNotifications.type, "draft_scheduled"))).filter((r: any) => r.userId === userId);
  assert.equal((await told("carol")).length, 0);

  // Carol claims the open team: the host hears she joined, and she hears when the draft is.
  await d.update(hostedFranchises).set({ userId: "carol" }).where(eq(hostedFranchises.id, frs[2].id));
  await runWithClock(NOW, () => enqueueLeagueJoined(d, league, { id: frs[2].id, name: "Open Seat", userId: "carol" }));
  const hers = await told("carol");
  assert.equal(hers.length, 1);
  assert.deepEqual([hers[0].draftId, hers[0].leagueId, hers[0].payload.scheduledAt, hers[0].payload.line], [draft.id, league.id, at.toISOString(), "live snake, 28 rounds"]);
  assert.deepEqual(hers[0].payload, (await told("bob"))[0].payload, "the same notice the seated managers got");
  assert.match(renderNotificationEmail(hers[0] as any).subject, /^Draft scheduled for Sat, Mar 13.*: Late Joiners$/);

  // Told once: a second team or the same join read again adds nothing, and a manager told at scheduling is not told again.
  assert.equal((await enqueueDraftScheduledForJoiner(d, league, "carol", NOW)).notified, 0);
  assert.equal((await enqueueDraftScheduledForJoiner(d, league, "bob", NOW)).notified, 0);
  // The draft moves: the reschedule tells everyone seated, so a join after it is still told nothing twice.
  const moved = new Date(Date.UTC(2027, 2, 14, 23, 0, 0));
  await d.update(hostedDrafts).set({ scheduledAt: moved }).where(eq(hostedDrafts.id, draft.id));
  assert.equal((await enqueueDraftScheduledForJoiner(d, league, "dave", NOW)).notified, 1, "a new manager hears the new time");
  assert.equal((await told("dave"))[0].payload.scheduledAt, moved.toISOString());
  await d.update(hostedDraftsV2).set({ format: "auction" }).where(eq(hostedDraftsV2.id, draft.id));
  assert.equal((await enqueueDraftScheduledForJoiner(d, league, "fay", NOW)).notified, 1);
  assert.equal((await told("fay"))[0].payload.line, "live auction, 28 roster spots");

  // Nothing to announce: an offline draft, a draft already under way, a start time that has passed, or no draft.
  await d.update(hostedDrafts).set({ mode: "offline" }).where(eq(hostedDrafts.id, draft.id));
  assert.equal((await enqueueDraftScheduledForJoiner(d, league, "erin", NOW)).notified, 0);
  await d.update(hostedDrafts).set({ mode: "live", status: "active" }).where(eq(hostedDrafts.id, draft.id));
  assert.equal((await enqueueDraftScheduledForJoiner(d, league, "erin", NOW)).notified, 0);
  await d.update(hostedDrafts).set({ status: "scheduled" }).where(eq(hostedDrafts.id, draft.id));
  assert.equal((await enqueueDraftScheduledForJoiner(d, league, "erin", moved.getTime() + 60_000)).notified, 0);
  const bare = await seed(db, "dynasty", { state: "setup" });
  assert.equal((await enqueueLeagueJoined(d, bare.league, bare.frs[1])).notified, 1);
  assert.equal((await d.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, bare.league.id))).filter((r: any) => r.type === "draft_scheduled").length, 0);
});
