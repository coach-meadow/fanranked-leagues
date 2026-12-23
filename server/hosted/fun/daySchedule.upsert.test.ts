/**
 * refreshDaySchedule writes the window in one guarded statement: a game
 * listed twice (suspended and resumed) keeps the later listing, and an
 * unchanged game is not rewritten (its updated_at stays). pglite, no network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { hostedDaySchedule } from "../../../shared/models/hostedFun";
import { refreshDaySchedule } from "./daySchedule";

const game = (gamePk: number, date: string, state: string) => ({
  gamePk, gameType: "R", gameDate: `${date}T23:05:00Z`, status: { detailedState: state },
  teams: { home: { team: { id: 147, abbreviation: "NYY" } }, away: { team: { id: 111, abbreviation: "BOS" } } },
});

test("schedule refresh: a game listed twice keeps the later listing, unchanged games keep updated_at", async () => {
  const { db } = await createTestDb();
  const blob = {
    dates: [
      { date: "2026-09-01", games: [game(900001, "2026-09-01", "Suspended"), game(900002, "2026-09-01", "Final")] },
      { date: "2026-09-02", games: [game(900001, "2026-09-02", "Scheduled")] },
    ],
  };
  assert.equal(await refreshDaySchedule(db as any, "2026-09-01", "2026-09-02", async () => blob), 2);
  const [resumed] = await db.select().from(hostedDaySchedule).where(eq(hostedDaySchedule.gamePk, 900001));
  assert.equal(resumed.status, "Scheduled");
  assert.equal(String(resumed.gameDate), "2026-09-02");

  const [before] = await db.select().from(hostedDaySchedule).where(eq(hostedDaySchedule.gamePk, 900002));
  await new Promise((r) => setTimeout(r, 15));
  await refreshDaySchedule(db as any, "2026-09-01", "2026-09-02", async () => blob);
  const [after] = await db.select().from(hostedDaySchedule).where(eq(hostedDaySchedule.gamePk, 900002));
  assert.equal(after.updatedAt.toISOString(), before.updatedAt.toISOString(), "unchanged game not rewritten");
});
