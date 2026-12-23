/**
 * FINDINGS F17: late-season call-ups' games were missing from the 2026 ledger. The box-score feed skipped
 * a player the players table could not place yet; once his row existed, only dates still inside the seven-day sweep
 * were read again, so his earlier games never landed. The unmapped list now keeps the dates each id was skipped on, and
 * when the id maps the sync writes those dates again whatever their age. The statsapi fetch is stubbed.
 */
import { test, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import { createStatsapiAdapter } from "./ingest";
import { mlbamIdMap, runStatSync, resetStatSyncCache, DEFAULT_SYNC_CONFIG } from "./statSync";
import { playerTotals } from "./ledger";
import { noteUnmappedPlayer, clearUnmappedPlayer, clearUnmappedPlayers, unmappedResyncDates, markResynced, unmappedGeneration, unmappedPlayerIds, resetUnmappedPlayers } from "./unmappedPlayers";

const realFetch = globalThis.fetch;
beforeEach(() => { resetUnmappedPlayers(); resetStatSyncCache(); });
afterEach(() => { globalThis.fetch = realFetch; });

test("unmapped list: the dates an id was skipped on wait for a re-sync once it leaves the list", () => {
  noteUnmappedPlayer({ mlbamId: 680899, gameDate: "2026-08-27" });
  noteUnmappedPlayer({ mlbamId: 680899, gameDate: "2026-08-25" });
  noteUnmappedPlayer({ mlbamId: 700002, gameDate: "2026-08-26" });
  assert.deepEqual(unmappedResyncDates(), [], "nothing to re-sync while he is unmapped");
  const g = unmappedGeneration();
  assert.equal(clearUnmappedPlayer(680899), true);
  assert.equal(unmappedGeneration(), g + 1);
  assert.deepEqual(unmappedResyncDates(), ["2026-08-25", "2026-08-27"]);
  assert.equal(clearUnmappedPlayer(680899), false);
  assert.equal(unmappedGeneration(), g + 1, "clearing an id that is not listed changes nothing");
  markResynced("2026-08-25");
  assert.deepEqual(unmappedResyncDates(), ["2026-08-27"]);
});

/** Aug 27 2026: one game; the reliever (MLBAM 680899) and a regular (592450) both pitch or bat in it. */
function stubSeason() {
  globalThis.fetch = (async (url: any) => {
    const u = String(url);
    if (u.includes("/schedule?")) {
      const date = /date=([\d-]+)/.exec(u)?.[1];
      return { json: async () => ({ dates: date === "2026-08-27" ? [{ games: [{ gamePk: 822690, status: { detailedState: "Final", abstractGameState: "Final" }, season: "2026" }] }] : [] }) } as any;
    }
    if (/\/game\/822690\/boxscore/.test(u)) {
      const players = {
        ID680899: { person: { id: 680899, fullName: "Erik Tolman" }, stats: { batting: {}, pitching: { outs: 3, strikeOuts: 2, gamesPitched: 1 }, fielding: {} } },
        ID592450: { person: { id: 592450, fullName: "Aaron Judge" }, stats: { batting: { atBats: 4, hits: 2 }, pitching: {}, fielding: {} } },
      };
      return { json: async () => ({ teams: { home: { team: { abbreviation: "WSH" }, players }, away: { team: { abbreviation: "NYY" }, players: {} } } }) } as any;
    }
    throw new Error(`unexpected fetch ${u}`);
  }) as any;
}

test("a call-up skipped on Aug 27 gets his game once a backfill adds him on Sep 5, nine days later, without a restart", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  await d.execute(sql`insert into players (id, name, positions, mlbam_id, sport) values ('judge', 'Aaron Judge', '{OF}', '592450', 'baseball')`);
  await d.insert(hostedLeagues).values({ name: "Live", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: "f17-resync", state: "in_season", settings: {} });
  stubSeason();
  // The server's wiring (server/index.ts): one id map, refreshed before each fetch.
  const ids = mlbamIdMap(d);
  const feed = createStatsapiAdapter(ids.resolve);
  const adapter = { name: "statsapi", fetchDayEvents: async (date: string) => { await ids.refreshIfStale(); return feed.fetchDayEvents(date); } };

  await runStatSync(d, adapter, Date.parse("2026-08-28T14:00:00Z"));
  assert.ok((await playerTotals(d, ["judge"], "2026-08-27", "2026-08-27")).get("judge")?.H === 2);
  assert.deepEqual(unmappedPlayerIds(), [680899], "the reliever is skipped and listed");

  // Sep 5: Aug 27 is past the seven-day sweep. The weekly actives backfill creates his row and clears the list.
  const sep5 = Date.parse("2026-09-05T14:00:00Z");
  await d.execute(sql`insert into players (id, name, positions, mlbam_id, sport) values ('tolman', 'Erik Tolman', '{RP}', '680899', 'baseball')`);
  assert.equal(clearUnmappedPlayers([680899]), 1);
  const r = await runStatSync(d, adapter, sep5);
  assert.ok(r.synced.some((s) => s.date === "2026-08-27" && s.inserted > 0), "Aug 27 is synced again");
  const line = (await playerTotals(d, ["tolman"], "2026-08-27", "2026-08-27")).get("tolman");
  assert.equal(line?.K_P, 2);
  assert.equal(line?.G_P, 1);
  assert.deepEqual(unmappedResyncDates(), []);
  // Done: the next run does not read Aug 27 again.
  const again = await runStatSync(d, adapter, sep5 + 6 * 60_000);
  assert.ok(!(again.synced ?? []).some((s) => s.date === "2026-08-27"));
});

test("the hourly map reload alone (no backfill clear) also queues the dates of a player who now maps", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  await d.insert(hostedLeagues).values({ name: "Live", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: "f17-reload", state: "in_season", settings: {} });
  stubSeason();
  const ids = mlbamIdMap(d, 0);
  const feed = createStatsapiAdapter(ids.resolve);
  const adapter = { name: "statsapi", fetchDayEvents: async (date: string) => { await ids.refreshIfStale(); return feed.fetchDayEvents(date); } };
  await runStatSync(d, adapter, Date.parse("2026-08-28T14:00:00Z"));
  assert.deepEqual(unmappedPlayerIds().sort(), [592450, 680899]);
  await d.execute(sql`insert into players (id, name, positions, mlbam_id, sport) values ('tolman', 'Erik Tolman', '{RP}', '680899', 'baseball')`);
  await ids.refreshIfStale();
  assert.deepEqual(unmappedPlayerIds(), [592450], "the reload takes him off the list");
  assert.deepEqual(unmappedResyncDates(), ["2026-08-27"]);
  await runStatSync(d, adapter, Date.parse("2026-09-05T14:00:00Z"), DEFAULT_SYNC_CONFIG);
  assert.equal((await playerTotals(d, ["tolman"], "2026-08-27", "2026-08-27")).get("tolman")?.K_P, 2);
});
