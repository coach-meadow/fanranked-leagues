/**
 * WP6 6.3 and 6.4: one box score failing does not abort the day's fetch, the failed game is reported for the
 * next tick, and a player the mapping cannot place is noted instead of skipped in silence. The global fetch is
 * stubbed; nothing reaches statsapi.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createStatsapiAdapter, asDayFetch } from "./ingest";
import { listUnmappedPlayers, resetUnmappedPlayers } from "./unmappedPlayers";

const D = "2026-06-10";
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; resetUnmappedPlayers(); });

const box = (players: Record<string, { id: number; name: string; hits?: number; outs?: number }[]>, abbrevs: [string, string]) => ({
  teams: {
    home: { team: { abbreviation: abbrevs[0] }, players: Object.fromEntries((players.home ?? []).map((p) => [`ID${p.id}`, { person: { id: p.id, fullName: p.name }, stats: { batting: p.hits != null ? { hits: p.hits, atBats: 4 } : {}, pitching: p.outs != null ? { outs: p.outs } : {}, fielding: {} } }])) },
    away: { team: { abbreviation: abbrevs[1] }, players: Object.fromEntries((players.away ?? []).map((p) => [`ID${p.id}`, { person: { id: p.id, fullName: p.name }, stats: { batting: p.hits != null ? { hits: p.hits, atBats: 4 } : {}, pitching: p.outs != null ? { outs: p.outs } : {}, fielding: {} } }])) },
  },
});

function stubFetch(failing: Set<number>, calls: string[]) {
  globalThis.fetch = (async (url: any) => {
    const u = String(url);
    calls.push(u);
    if (u.includes("/schedule?")) return { json: async () => ({ dates: [{ games: [{ gamePk: 1, status: { detailedState: "Final" } }, { gamePk: 2, status: { detailedState: "Final" } }, { gamePk: 3, status: { detailedState: "In Progress" } }, { gamePk: 4, status: { detailedState: "Scheduled" } }] }] }) } as any;
    const m = /\/game\/(\d+)\/boxscore/.exec(u);
    const pk = Number(m?.[1]);
    if (failing.has(pk)) throw new Error(`boxscore ${pk} timed out`);
    if (pk === 1) return { json: async () => box({ home: [{ id: 592450, name: "Aaron Judge", hits: 2 }], away: [{ id: 999001, name: "Fringe Callup", hits: 1 }] }, ["NYY", "TOR"]) } as any;
    if (pk === 2) return { json: async () => box({ home: [{ id: 665742, name: "Juan Soto", hits: 3 }] }, ["NYM", "ATL"]) } as any;
    return { json: async () => box({ away: [{ id: 669373, name: "Tarik Skubal", outs: 18 }] }, ["CLE", "DET"]) } as any;
  }) as any;
}

const resolver = (mlbam: number) => ({ 592450: "judge", 665742: "soto", 669373: "skubal" } as Record<number, string>)[mlbam] ?? null;

test("one failing box score out of three: the other two land, the failed game is reported, and the day is not aborted", async () => {
  const calls: string[] = [];
  stubFetch(new Set([2]), calls);
  const adapter = createStatsapiAdapter(resolver);
  const warned: string[] = [];
  const realWarn = console.warn;
  console.warn = (...a: any[]) => { warned.push(a.join(" ")); };
  let r;
  try { r = asDayFetch(await adapter.fetchDayEvents(D)); }
  finally { console.warn = realWarn; }
  assert.deepEqual(r.failedGames, [2]);
  assert.deepEqual(r.events.map((e) => e.sourceEventKey).sort(), ["1:judge:AB", "1:judge:H", "3:skubal:OUTS"], "games 1 and 3 landed; the Scheduled game was never fetched");
  assert.equal(calls.filter((c) => c.includes("/boxscore")).length, 3, "every game that wants a box score was tried");
  assert.equal(warned.filter((w) => /box score 2 on 2026-06-10 did not load/.test(w)).length, 1);

  // The next tick retries: the game still fails, logged once per streak; then it loads and the memo clears.
  console.warn = (...a: any[]) => { warned.push(a.join(" ")); };
  try {
    const again = asDayFetch(await adapter.fetchDayEvents(D));
    assert.deepEqual(again.failedGames, [2]);
    assert.equal(warned.filter((w) => /box score 2 /.test(w)).length, 1, "a game that keeps failing logs once, not every minute");
    stubFetch(new Set(), calls);
    const ok = asDayFetch(await adapter.fetchDayEvents(D));
    assert.deepEqual(ok.failedGames, []);
    assert.ok(ok.events.some((e) => e.sourceEventKey === "2:soto:H"));
  } finally { console.warn = realWarn; }
});

test("a player the mapping cannot place is noted with his name and team, and clears once he maps", async () => {
  const calls: string[] = [];
  stubFetch(new Set(), calls);
  const adapter = createStatsapiAdapter(resolver);
  await adapter.fetchDayEvents(D);
  const un = listUnmappedPlayers();
  assert.equal(un.length, 1);
  assert.deepEqual([un[0].mlbamId, un[0].name, un[0].team, un[0].count], [999001, "Fringe Callup", "TOR", 1]);
  await adapter.fetchDayEvents(D);
  assert.equal(listUnmappedPlayers()[0].count, 2);
  // The row lands (a backfill ran, the id map refreshed): the next fetch clears him.
  const mapped = createStatsapiAdapter((m) => m === 999001 ? "callup" : resolver(m));
  const r = asDayFetch(await mapped.fetchDayEvents(D));
  assert.ok(r.events.some((e) => e.sourceEventKey === "1:callup:H"));
  assert.equal(listUnmappedPlayers().length, 0);
});
