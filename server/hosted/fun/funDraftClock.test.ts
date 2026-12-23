/**
 * Playoff Draft clock: snake only, any pick length, and a sleep window where the clock
 * freezes. Pure helpers, the deadline math across the window, the engine and clock worker on a live
 * 60-second draft that sleeps, and the CSCC shape (60-second live snake, no window) unchanged.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections } from "../../../shared/models/hostedLeagues";
import { startDraft } from "../draftEngine";
import { tickExpiredDrafts } from "../clockWorker";
import { computePickDeadline, validateDraftConfig } from "../draftMath";
import {
  clockText, funClockProblem, funDraftMode, funFormatProblem, minutesLabel,
  parseSleepWindow, pickClockLabel, sleepLabel,
} from "../../../shared/hosted/funDraftClock";

const SEC = 1000;
const MIN = 60 * SEC;
// 2026-10-20 is Eastern Daylight Time (UTC-4): 10:59:30 PM EDT on the 20th is 02:59:30Z on the 21st.
const ET = "America/New_York";
const at = (iso: string) => Date.parse(iso);
const SLEEP = { start: 23 * 60, end: 8 * 60 };

test("helpers: live up to 15 minutes, clock bounds, labels, sleep windows, snake only", () => {
  assert.equal(funDraftMode(60), "live");
  assert.equal(funDraftMode(15 * 60), "live");
  assert.equal(funDraftMode(15 * 60 + 1), "slow");
  assert.equal(funClockProblem(60), null);
  assert.equal(funClockProblem(15), null);
  assert.equal(funClockProblem(48 * 3600), null);
  assert.match(funClockProblem(14)!, /15 seconds and 48 hours/);
  assert.match(funClockProblem(48 * 3600 + 1)!, /15 seconds and 48 hours/);
  assert.match(funClockProblem(60.5)!, /whole number/);
  assert.equal(pickClockLabel(30), "30-second pick clock");
  assert.equal(pickClockLabel(60), "60-second pick clock");
  assert.equal(pickClockLabel(90), "90-second pick clock");
  assert.equal(pickClockLabel(120), "2-minute pick clock");
  assert.equal(pickClockLabel(8 * 3600), "8-hour pick clock");
  assert.equal(pickClockLabel(5400), "1.5-hour pick clock");
  assert.equal(minutesLabel(23 * 60), "11:00 PM");
  assert.equal(minutesLabel(8 * 60 + 30), "8:30 AM");
  assert.equal(minutesLabel(0), "12:00 AM");
  assert.equal(minutesLabel(12 * 60), "12:00 PM");
  assert.equal(sleepLabel(23 * 60, 8 * 60, "ET"), "Clock sleeps 11:00 PM to 8:00 AM ET");
  assert.equal(sleepLabel(null, null, "ET"), "");
  assert.deepEqual(parseSleepWindow(null, null), { start: null, end: null });
  assert.deepEqual(parseSleepWindow("", ""), { start: null, end: null });
  assert.deepEqual(parseSleepWindow(1380, 480), { start: 1380, end: 480 });
  assert.match(parseSleepWindow(1380, null) as string, /start and an end/);
  assert.match(parseSleepWindow(0, 1300) as string, /4 hours/);
  assert.match(parseSleepWindow(600, 600) as string, /different/);
  assert.equal(funFormatProblem({ format: "snake" }), null);
  assert.equal(funFormatProblem({}), null);
  assert.match(funFormatProblem({ format: "auction" })!, /snake/);
  assert.match(funFormatProblem({ options: { order: "linear" } })!, /snake/);
  assert.match(funFormatProblem({ thirdRoundReversal: true })!, /reversal/);
  // L-D4: the message names the league's own format.
  assert.equal(funFormatProblem({ format: "auction" }, "playoff_draft"), "Playoff drafts are snake drafts. Auctions are not offered.");
  assert.equal(funFormatProblem({ format: "auction" }, "long_ball"), "Long Ball drafts are snake drafts. Auctions are not offered.");
  assert.equal(funFormatProblem({ options: { order: "linear" } }, "long_ball"), "Long Ball drafts are snake drafts. The order flips each round.");
  assert.equal(funFormatProblem({ thirdRoundReversal: true }, "long_ball"), "Long Ball drafts use a plain snake, with no third-round reversal.");
});

test("validateDraftConfig: a live clock may sleep only when the caller allows it (fun kinds)", () => {
  const base = { teamCount: 7, rounds: 12, pickClockSeconds: 60, mode: "live" as const, pauseStartMinutes: SLEEP.start, pauseEndMinutes: SLEEP.end };
  assert.ok(validateDraftConfig(base).some((e) => /live drafts do not support pause windows/.test(e)));
  assert.deepEqual(validateDraftConfig({ ...base, livePauseOk: true }), []);
  // CSCC's shape: 60-second live snake, 12 rounds, no window.
  assert.deepEqual(validateDraftConfig({ ...base, pauseStartMinutes: null, pauseEndMinutes: null }), []);
});

test("computePickDeadline: a live 60s pick sleeps across the window, to the second", () => {
  // Started 30 seconds before 11 PM: 30 seconds burn, the clock sleeps to 8 AM, the other 30 burn after.
  assert.equal(computePickDeadline(at("2026-10-21T02:59:30Z"), 60, SLEEP.start, SLEEP.end, ET), at("2026-10-21T12:00:30Z"));
  // Started inside the window: the whole minute runs from 8 AM.
  assert.equal(computePickDeadline(at("2026-10-21T05:00:00Z"), 60, SLEEP.start, SLEEP.end, ET), at("2026-10-21T12:01:00Z"));
  // Well before the window: untouched.
  assert.equal(computePickDeadline(at("2026-10-21T00:00:10Z"), 60, SLEEP.start, SLEEP.end, ET), at("2026-10-21T00:01:10Z"));
  // No window (CSCC): exactly start plus the clock.
  const t = at("2026-09-29T02:00:07Z");
  assert.equal(computePickDeadline(t, 60, null, null, "America/Los_Angeles"), t + 60 * SEC);
});

async function seed(db: any, pause: { start: number | null; end: number | null }, timezone: string) {
  const [league] = await db.insert(hostedLeagues).values({ name: "Clock League", commissionerUserId: "c", teamCount: 3, seasonYear: 2026, inviteCode: `clk-${Math.random().toString(36).slice(2, 12)}`, state: "predraft", kind: "playoff_draft", mode: "postseason" }).returning();
  const f: any[] = [];
  for (let i = 0; i < 3; i++) f.push((await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `u${i + 1}`, claimToken: `ct-${league.id.slice(0, 6)}-${i}`, draftPosition: i + 1 }).returning())[0]);
  const [draft] = await db.insert(hostedDrafts).values({
    leagueId: league.id, type: "startup", mode: "live", rounds: 2, pickClockSeconds: 60,
    pauseStartMinutes: pause.start, pauseEndMinutes: pause.end, timezone,
    draftOrder: f.map((x) => x.id), poolFilter: { kind: "universe" },
  }).returning();
  return { draft, f };
}
const POOL = Array.from({ length: 50 }, (_, i) => `p${i + 1}`);
const resolve = async () => POOL;
const row = async (db: any, id: string) => (await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, id)))[0];
const picks = async (db: any) => (await db.select().from(hostedDraftSelections)).length;

test("engine + clock worker: a pick due in the sleep window freezes and autopicks after the window ends", async () => {
  const { db } = await createTestDb();
  const { draft } = await seed(db, SLEEP, ET);
  const start = at("2026-10-21T02:59:30Z"); // 10:59:30 PM EDT
  await startDraft(db, draft.id, start);
  const r = await row(db, draft.id);
  assert.equal(new Date(r.currentPickDeadline).getTime(), at("2026-10-21T12:00:30Z"), "deadline lands 30s after 8 AM");

  // 11:05 PM, 3 AM, 7:59 AM and 8:00:29 AM: asleep or not yet due, nothing happens.
  for (const iso of ["2026-10-21T03:05:00Z", "2026-10-21T07:00:00Z", "2026-10-21T11:59:00Z", "2026-10-21T12:00:29Z"]) {
    const t = await tickExpiredDrafts(db, resolve, at(iso));
    assert.equal(t.expired, 0, iso);
  }
  assert.equal(await picks(db), 0);

  // 8:00:31 AM: the clock has run its last 30 seconds; the autopick fires and the next pick gets a full minute.
  const woke = await tickExpiredDrafts(db, resolve, at("2026-10-21T12:00:31Z"));
  assert.equal(woke.expired, 1);
  assert.equal(await picks(db), 1);
  const next = await row(db, draft.id);
  assert.equal(next.currentPickNo, 2);
  assert.equal(new Date(next.currentPickDeadline).getTime(), at("2026-10-21T12:01:31Z"));
});

test("CSCC shape: live 60s snake with no window runs exactly as before", async () => {
  const { db } = await createTestDb();
  // CSCC (draft 54c3005f, read from prod Sep 27): mode live, 60s, pause_start/end null, America/Los_Angeles, 7:00 PM PT.
  const { draft } = await seed(db, { start: null, end: null }, "America/Los_Angeles");
  const start = at("2026-09-29T02:00:00Z");
  await startDraft(db, draft.id, start);
  const r = await row(db, draft.id);
  assert.equal(r.mode, "live");
  assert.equal(r.pickClockSeconds, 60);
  assert.equal(r.pauseStartMinutes, null);
  assert.equal(r.pauseEndMinutes, null);
  assert.equal(new Date(r.currentPickDeadline).getTime(), start + 60 * SEC);
  assert.equal((await tickExpiredDrafts(db, resolve, start + 59 * SEC)).expired, 0);
  assert.equal((await tickExpiredDrafts(db, resolve, start + 61 * SEC)).expired, 1);
  const next = await row(db, draft.id);
  assert.equal(new Date(next.currentPickDeadline).getTime(), start + 61 * SEC + 60 * SEC);
  // Late at night in Los Angeles, still no freeze without a window.
  const late = at("2026-09-29T07:30:10Z"); // 12:30:10 AM PDT
  assert.equal(computePickDeadline(late, 60, r.pauseStartMinutes, r.pauseEndMinutes, r.timezone), late + 60 * SEC);
});

test("clockText: a clock length in words, seconds under 2 minutes, then minutes, then hours to one place", () => {
  assert.equal(clockText(45), "45 seconds");
  assert.equal(clockText(1), "1 second");
  assert.equal(clockText(90), "90 seconds");
  assert.equal(clockText(120), "2 minutes");
  // Minutes only when they are whole (W006): the wizard's auction clocks take any whole number of seconds.
  assert.equal(clockText(150), "150 seconds");
  assert.equal(clockText(130), "130 seconds");
  assert.equal(clockText(899), "899 seconds");
  assert.equal(clockText(900), "15 minutes");
  assert.equal(clockText(5400), "1.5 hours");
  assert.equal(clockText(3600), "1 hour");
  assert.equal(clockText(8 * 3600), "8 hours");
});

test("R4: a football draft may run linear or with a third-round reversal, never as an auction", () => {
  const fb = "fb_playoff_draft";
  assert.equal(funFormatProblem({ format: "snake", options: { order: "linear" } }, fb), null);
  assert.equal(funFormatProblem({ format: "snake", thirdRoundReversal: true }, fb), null);
  assert.equal(funFormatProblem({}, fb), null);
  assert.match(funFormatProblem({ format: "auction" }, fb) ?? "", /Auctions are not offered/);
  assert.match(funFormatProblem({ options: { order: "linear" }, thirdRoundReversal: true }, fb) ?? "", /third-round reversal is for snake drafts/);
  // Baseball keeps its plain snake.
  assert.match(funFormatProblem({ options: { order: "linear" } }, "playoff_draft") ?? "", /Playoff drafts are snake drafts/);
  assert.match(funFormatProblem({ thirdRoundReversal: true }, "long_ball") ?? "", /Long Ball drafts use a plain snake/);
});
