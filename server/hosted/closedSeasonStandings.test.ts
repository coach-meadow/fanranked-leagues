/**
 * O11: "A late correction can move the standings for roto and points leagues as long as it is
 * season-long and the season is not over yet. Once it is closed, it should not." A closed season's standings read the
 * ledger as it stood at the close (settings.history closedAt): a correction written after it is left out.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedScoringEvents } from "../../shared/models/hostedScoring";
import { seasonStandings, seasonStandingsRows, seasonExclusion, resetDayTotalsCache } from "./seasonEngine";
import { correctStatEvent } from "./scoring/ledger";
import { resetSchemaProbe } from "./schemaProbe";
import { seasonClosedAt } from "../../shared/hosted/seasonOver";
import { exclusionKey } from "../../shared/hosted/scoringExtras";

let uniq = 81100;
const tick = () => new Promise((r) => setTimeout(r, 10));

test("seasonClosedAt: only a league out of season with a history entry for its season year is closed", () => {
  const history = [{ seasonYear: 2025, closedAt: "2025-09-30T06:30:00.000Z" }, { seasonYear: 2026, closedAt: "2026-09-29T06:30:00.000Z" }];
  assert.equal(seasonClosedAt({ state: "offseason", seasonYear: 2026, settings: { history } }), "2026-09-29T06:30:00.000Z");
  assert.equal(seasonClosedAt({ state: "complete", seasonYear: 2026, settings: { history } }), "2026-09-29T06:30:00.000Z");
  assert.equal(seasonClosedAt({ state: "in_season", seasonYear: 2026, settings: { history } }), null, "an open season reads live");
  assert.equal(seasonClosedAt({ state: "offseason", seasonYear: 2027, settings: { history } }), null, "after the rollover the new season is open");
  assert.equal(seasonClosedAt({ state: "offseason", seasonYear: 2026, settings: {} }), null);
  // An as-of read never shares a cache entry with the live read.
  const live = seasonExclusion({ state: "in_season", seasonYear: 2026, settings: { history } });
  const closed = seasonExclusion({ state: "offseason", seasonYear: 2026, settings: { history } });
  assert.equal(closed.asOf, "2026-09-29T06:30:00.000Z");
  assert.notEqual(exclusionKey(live), exclusionKey(closed));
  assert.equal(exclusionKey(live), "");
});

for (const format of ["points", "roto_5x5"] as const) {
  test(`${format}: a correction before the close moves the standings, one after the close does not`, async () => {
    resetSchemaProbe();
    resetDayTotalsCache();
    const { db, client } = await createTestDb();
    const d: any = db;
    await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id VARCHAR, is_prospect BOOLEAN DEFAULT false)`);
    await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('cs-a','Aye','NYY','{OF}'), ('cs-b','Bee','BOS','{OF}') ON CONFLICT DO NOTHING`);
    const tag = uniq++;
    const scoring = format === "points" ? { format, weights: { HR: 4, R: 1 } } : { format, categories: ["HR", "R"] };
    const [league] = await d.insert(hostedLeagues).values({
      name: `Closed ${format}`, kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `cs-${tag}`, state: "in_season",
      settings: { scoring, roster: { slots: { OF: 1, BN: 1 } }, calendar: { openingDay: "2026-06-01", seasonEnd: "2026-06-30" } },
    }).returning();
    const [A, B] = await d.insert(hostedFranchises).values([
      { leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `cs-a-${tag}`, draftPosition: 1 },
      { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `cs-b-${tag}`, draftPosition: 2 },
    ]).returning();
    await d.insert(hostedRosters).values([
      { leagueId: league.id, franchiseId: A.id, playerId: "cs-a", slot: "OF", acquiredVia: "draft" },
      { leagueId: league.id, franchiseId: B.id, playerId: "cs-b", slot: "OF", acquiredVia: "draft" },
    ]);
    const ev = (pid: string, date: string, stat: string, n: number) => ({ sourceEventKey: `1:${pid}:${stat}:${date}:${tag}`, gameDate: date, gamePk: 1, playerId: pid, stat, value: String(n) });
    // A: 2 HR and 1 R; B: 1 HR and 3 R.
    await d.insert(hostedScoringEvents).values([ev("cs-a", "2026-06-10", "HR", 2), ev("cs-a", "2026-06-10", "R", 1), ev("cs-b", "2026-06-11", "HR", 1), ev("cs-b", "2026-06-11", "R", 3)]);
    const read = async () => {
      resetDayTotalsCache();
      const s: any = await seasonStandings(d, league.id, "2026-01-01", "2026-12-31");
      if (format === "points") return Object.fromEntries(seasonStandingsRows(s).map((r: any) => [r.franchiseId === A.id ? "A" : "B", r.points]));
      return Object.fromEntries(Object.entries(s.standings.categories as Record<string, any[]>).flatMap(([cat, rows]) => rows.map((r) => [`${r.franchiseId === A.id ? "A" : "B"} ${cat}`, r.value])));
    };
    const keyA = `1:cs-a:HR:2026-06-10:${tag}`, keyB = `1:cs-b:R:2026-06-11:${tag}`;

    // Before the close: a correction counts (A's 2 homers become 3).
    assert.equal((await correctStatEvent(d, keyA, 3)).applied, true);
    const atClose = await read();
    if (format === "points") assert.deepEqual(atClose, { A: 3 * 4 + 1, B: 4 + 3 });
    else { assert.equal(atClose["A HR"], 3); assert.equal(atClose["B R"], 3); }

    // The close: offseason, with the history entry closeSeason writes.
    await tick();
    const closedAt = new Date().toISOString();
    await d.update(hostedLeagues).set({ state: "offseason", settings: { ...league.settings, history: [{ seasonYear: 2026, closedAt, standings: [] }] } }).where(eq(hostedLeagues.id, league.id));
    await tick();

    // After the close: corrections to both teams are written to the ledger but never move the closed standings.
    assert.equal((await correctStatEvent(d, keyA, 5)).applied, true);
    assert.equal((await correctStatEvent(d, keyB, 9)).applied, true);
    assert.deepEqual(await read(), atClose, "the closed season reads the ledger as it stood at the close");

    // Reopened (the rule is the close, not the calendar): the same ledger reads live again.
    await d.update(hostedLeagues).set({ state: "in_season" }).where(eq(hostedLeagues.id, league.id));
    const live = await read();
    if (format === "points") assert.deepEqual(live, { A: 5 * 4 + 1, B: 4 + 9 });
    else { assert.equal(live["A HR"], 5); assert.equal(live["B R"], 9); }
    await client.close?.();
  });
}
