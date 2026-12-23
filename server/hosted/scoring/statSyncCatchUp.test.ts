/**
 * FINDINGS F3: 2026-07-20 was synced 13 times between 04:00 and 09:05 UTC (midnight to 5 AM ET, before any
 * first pitch), then the sync paused (no hosted league in season) until Aug 29, and when it came back it swept only the
 * last seven days, so Jul 20's games never reached the ledger. A date now counts as covered only once a sync ran after
 * its games were over; the sync catches up the dates that never had one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import { hostedIngestLog } from "../../../shared/models/hostedIngest";
import { runStatSync, catchUpPlan, finalPassMs, DEFAULT_SYNC_CONFIG, etDate } from "./statSync";
import { playerTotals, type StatEvent } from "./ledger";
import type { StatFeedAdapter } from "./ingest";
import { shiftIsoDay } from "../../../shared/hosted/etTime";

const ev = (gamePk: number, pid: string, stat: string, value: number, date: string): StatEvent => ({
  sourceEventKey: `${gamePk}:${pid}:${stat}`, gameDate: date, gamePk, playerId: pid, stat, value,
});

test("finalPassMs: 6 AM ET the next morning", () => {
  assert.equal(new Date(finalPassMs("2026-07-20")).toISOString(), "2026-07-21T10:00:00.000Z");
});

test("catchUpPlan: a date synced only before its games were over, or never after the sync started, is owed; nothing before the first logged date", () => {
  const logs = [
    { gameDate: "2026-07-18", lastSyncedAt: "2026-07-20T03:45:00Z" },
    { gameDate: "2026-07-19", lastSyncedAt: "2026-07-20T09:10:17Z" },
    { gameDate: "2026-07-20", lastSyncedAt: "2026-07-20T09:05:17Z" },
  ];
  assert.deepEqual(catchUpPlan(logs, "2026-07-23"), ["2026-07-19", "2026-07-20", "2026-07-21", "2026-07-22", "2026-07-23"], "Jul 19 last synced at 5:10 AM ET Jul 20, before its final pass");
  assert.deepEqual(catchUpPlan([], "2026-07-23"), [], "a sync that never ran owes nothing");
});

test("runStatSync (F3): the Jul 20 2026 log pattern is caught up when the sync comes back on Aug 29", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  // The prod log as the sync left it on Jul 20 (hosted_ingest_log 2026-07-16 .. 2026-07-20).
  const at = (iso: string) => new Date(iso);
  await d.insert(hostedIngestLog).values([
    { gameDate: "2026-07-16", source: "fake", firstSyncedAt: at("2026-07-16T18:50:00Z"), lastSyncedAt: at("2026-07-19T19:35:00Z"), syncCount: 81, eventsInserted: 77 },
    { gameDate: "2026-07-17", source: "fake", firstSyncedAt: at("2026-07-17T04:00:00Z"), lastSyncedAt: at("2026-07-19T23:35:00Z"), syncCount: 116, eventsInserted: 1128 },
    { gameDate: "2026-07-18", source: "fake", firstSyncedAt: at("2026-07-18T04:00:00Z"), lastSyncedAt: at("2026-07-20T03:45:00Z"), syncCount: 115, eventsInserted: 1211 },
    { gameDate: "2026-07-19", source: "fake", firstSyncedAt: at("2026-07-19T04:00:00Z"), lastSyncedAt: at("2026-07-20T09:10:17Z"), syncCount: 71, eventsInserted: 1311 },
    { gameDate: "2026-07-20", source: "fake", firstSyncedAt: at("2026-07-20T04:00:00Z"), lastSyncedAt: at("2026-07-20T09:05:17Z"), syncCount: 13, eventsInserted: 0 },
  ]);
  await d.insert(hostedLeagues).values({ name: "Back in Season", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: "f3-catchup", state: "in_season", settings: {} });
  const calls: string[] = [];
  const adapter: StatFeedAdapter = { name: "fake", async fetchDayEvents(date) { calls.push(date); return date === "2026-07-20" ? [ev(777, "p-jul20", "HR", 1, date)] : []; } };
  // Aug 29 02:55 UTC: the sync's first run after the pause.
  let now = Date.parse("2026-08-29T02:55:05Z");
  const caughtUp: string[] = [];
  for (let tick = 0; tick < 20 && !caughtUp.includes("2026-08-20"); tick++, now += 5 * 60_000) {
    const r = await runStatSync(d, adapter, now);
    for (const s of r.synced) if (s.date < shiftIsoDay(etDate(now), -DEFAULT_SYNC_CONFIG.sweepDays)) caughtUp.push(s.date);
  }
  assert.ok(caughtUp.includes("2026-07-19"), "Jul 19's last sync (5:10 AM ET Jul 20) came before its final pass");
  assert.ok(caughtUp.includes("2026-07-20"), "Jul 20 is synced again");
  assert.ok(!caughtUp.includes("2026-07-18"), "Jul 18 had a sync after its games were over");
  assert.deepEqual(caughtUp.slice(0, 3), ["2026-07-19", "2026-07-20", "2026-07-21"], "oldest first, a few per run");
  assert.ok(caughtUp.includes("2026-08-20"), "every unsynced date up to the sweep window");
  assert.equal((await playerTotals(d, ["p-jul20"], "2026-07-20", "2026-07-20")).get("p-jul20")?.HR, 1, "Jul 20's games reach the ledger");
  const [row] = await d.select().from(hostedIngestLog).where(eq(hostedIngestLog.gameDate, "2026-07-20"));
  assert.ok(new Date(row.lastSyncedAt).getTime() >= finalPassMs("2026-07-20"));
  // Once caught up nothing is owed: the next run only does the usual windows.
  const settled = await runStatSync(d, adapter, now + 60_000);
  assert.ok(!(settled.synced ?? []).some((s) => s.date < shiftIsoDay(etDate(now), -DEFAULT_SYNC_CONFIG.sweepDays)));
});
