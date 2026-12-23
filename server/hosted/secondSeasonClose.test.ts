/**
 * A league's second season. A rollover has to keep lastRollover beside the closed seasons, and the close
 * read settings.history as a plain list, so the first close after a rollover threw and the league stayed in season.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedSeasonArchive } from "../../shared/models/hostedSeasonArchive";
import { closeSeason } from "./fun/commish";
import { rolloverSeason } from "./rollover";
import { closedAtOf } from "./leagueHome";
import { resetSchemaProbe } from "./schemaProbe";
import { seasonClosedAt } from "../../shared/hosted/seasonOver";
import { closedSeasons } from "../../shared/hosted/seasonHistory";

const reload = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];

test("a league closes and rolls over season after season, and every closed season stays readable", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Second Season", commissionerUserId: "commish", teamCount: 2, seasonYear: 2026, inviteCode: "second-season", state: "in_season", settings: {} }).returning();
  const teams: any[] = [];
  for (const i of [1, 2]) {
    const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i}`, userId: `u${i}`, claimToken: `second-season-${i}`, draftPosition: i }).returning();
    teams.push(f);
  }
  const standings = teams.map((f, i) => ({ rank: i + 1, franchiseId: f.id, name: f.name, userId: f.userId, total: 10 - i }));
  const firstClose = Date.UTC(2026, 8, 28);
  const secondClose = Date.UTC(2027, 8, 27);

  await closeSeason(d, await reload(d, league.id), "commish", standings, { nowMs: firstClose });
  await rolloverSeason(d, league.id, "commish", { force: true }, Date.UTC(2026, 9, 12));
  await d.update(hostedLeagues).set({ state: "in_season" }).where(eq(hostedLeagues.id, league.id));

  // The close that used to throw.
  await closeSeason(d, await reload(d, league.id), "commish", standings, { nowMs: secondClose });
  const closed = await reload(d, league.id);
  assert.deepEqual([closed.state, closed.seasonYear], ["offseason", 2027]);
  assert.deepEqual(closedSeasons(closed.settings.history).map((h: any) => h.seasonYear), [2026, 2027]);
  assert.equal((closed.settings.history as any).lastRollover.season, 2026, "the rollover mark survives the close");
  assert.equal(seasonClosedAt(closed), new Date(secondClose).toISOString(), "the season reads as closed, so its standings freeze");
  assert.equal(closedAtOf(closed.settings, null), secondClose, "the home page reads the newest close");
  const archive = await d.select().from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, league.id));
  assert.deepEqual(archive.map((a: any) => a.season).sort(), [2026, 2027]);

  // And the next rollover keeps all of it.
  await rolloverSeason(d, league.id, "commish", { force: true }, Date.UTC(2027, 9, 12));
  const next = await reload(d, league.id);
  assert.equal(next.seasonYear, 2028);
  assert.deepEqual(closedSeasons(next.settings.history).map((h: any) => h.seasonYear), [2026, 2027]);
  assert.equal((next.settings.history as any).lastRollover.season, 2027);
});

test("closedSeasons reads every shape settings.history has had", () => {
  const a = { seasonYear: 2025 }, b = { seasonYear: 2026 };
  assert.deepEqual(closedSeasons(null), []);
  assert.deepEqual(closedSeasons([a, b]), [a, b], "a league that never rolled over");
  assert.deepEqual(closedSeasons({ 0: a, 1: b, lastRollover: { season: 2026 } }), [a, b], "a rollover before this fix spread the list into numbered keys");
  assert.deepEqual(closedSeasons({ closed: [a, b], lastRollover: { season: 2026 } }), [a, b]);
  assert.deepEqual(closedSeasons({ lastRollover: { season: 2026 } }), [], "a dynasty league that rolled over without a close");
});
