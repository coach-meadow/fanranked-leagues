import test from "node:test";
import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";
import { seenRecently, prefetchKey, teamDayKey, playerProfileKey, matchupRecapKey, historySeasonsKey, seasonPartKey, seasonMovesKey, recordsKey, awardsKey, historyTeamsKey, historyTeamKey, tradeHistoryKey, trophiesKey, trophyCardPath } from "./prefetch";

test("a key asked for twice inside the window is skipped, and asked again after it", () => {
  assert.equal(seenRecently("k1", 1_000, 3_000), false);
  assert.equal(seenRecently("k1", 2_000, 3_000), true);
  assert.equal(seenRecently("k1", 4_500, 3_000), false);
  assert.equal(seenRecently("k2", 2_000, 3_000), false, "another key has its own window");
});

test("the keys are the strings the screens read", () => {
  assert.equal(teamDayKey("L", "2026-09-26"), "/api/hosted/leagues/L/fun/team-day?date=2026-09-26");
  assert.equal(teamDayKey("L", "2026-09-26", "f1"), "/api/hosted/leagues/L/fun/team-day?date=2026-09-26&franchiseId=f1");
  assert.equal(playerProfileKey("L", "p1"), "/api/hosted/leagues/L/fun/player/p1/profile");
  const today = "2026-09-26";
  assert.equal(matchupRecapKey("L", { id: "m1", status: "final", startsOn: "2026-09-01" }, today), "/api/hosted/leagues/L/matchups/m1/recap");
  assert.equal(matchupRecapKey("L", { id: "m2", status: "scheduled", startsOn: "2026-09-21" }, today), "/api/hosted/leagues/L/matchups/m2/recap");
  assert.equal(matchupRecapKey("L", { id: "m3", status: "scheduled", startsOn: "2026-09-28" }, today), "/api/hosted/leagues/L/matchups/m3/preview");
  assert.equal(matchupRecapKey("L", { id: "none" }, today), null);
});

test("the League History keys sit under /history/ and a moves page reads its canonical query", () => {
  assert.equal(historySeasonsKey("L"), "/api/hosted/leagues/L/history/seasons");
  assert.equal(seasonPartKey("L", 2025, "summary"), "/api/hosted/leagues/L/history/2025/summary");
  assert.equal(seasonPartKey("L", 2025, "matchups"), "/api/hosted/leagues/L/history/2025/matchups");
  assert.equal(seasonMovesKey("L", 2025, { filter: "all", team: null, page: 1 }), "/api/hosted/leagues/L/history/2025/moves?filter=all&page=1");
  assert.equal(seasonMovesKey("L", 2025, { filter: "trade", team: "431.l.9.t.2 & co", page: 3 }), "/api/hosted/leagues/L/history/2025/moves?filter=trade&page=3&team=431.l.9.t.2%20%26%20co");
});

test("the Record Book and Awards keys are the strings their screens read", () => {
  assert.equal(recordsKey("L"), "/api/hosted/leagues/L/records");
  assert.equal(recordsKey("L", {}), "/api/hosted/leagues/L/records");
  assert.equal(recordsKey("L", { scope: "all" }), "/api/hosted/leagues/L/records?scope=all");
  assert.equal(awardsKey("L"), "/api/hosted/leagues/L/awards");
});

test("prefetch fetches a key once and leaves a cached key alone", async () => {
  let calls = 0;
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, queryFn: async ({ queryKey }) => { calls++; return { key: queryKey[0] }; } } } });
  prefetchKey(qc, "/api/hosted/leagues/L/a");
  prefetchKey(qc, "/api/hosted/leagues/L/a");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls, 1);
  assert.deepEqual(qc.getQueryData(["/api/hosted/leagues/L/a"]), { key: "/api/hosted/leagues/L/a" });
  qc.setQueryData(["/api/hosted/leagues/L/b"], { cached: true });
  prefetchKey(qc, "/api/hosted/leagues/L/b");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls, 1);
  prefetchKey(qc, null);
  qc.clear();
});

test("the Teams keys sit under /history/, and a team key that needs it is encoded", () => {
  assert.equal(historyTeamsKey("L"), "/api/hosted/leagues/L/history/teams");
  assert.equal(historyTeamKey("L", "f1"), "/api/hosted/leagues/L/history/teams/f1");
  assert.equal(historyTeamKey("L", "t:old club/2"), "/api/hosted/leagues/L/history/teams/t%3Aold%20club%2F2");
});

test("the trade history and trophy case keys are the strings their screens read", () => {
  assert.equal(tradeHistoryKey("L"), "/api/hosted/leagues/L/trade-history");
  assert.equal(trophiesKey("L", "f1"), "/api/hosted/leagues/L/fun/trophies?franchiseId=f1");
  assert.equal(trophyCardPath("L", "f1"), "/api/hosted/leagues/L/fun/trophies/card.png?franchiseId=f1");
});
