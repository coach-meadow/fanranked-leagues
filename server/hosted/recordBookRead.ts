/**
 * The Record Book as GET /records and the iPhone app read it (moved out of hosted.routes.ts, Nov 8 2026, unchanged):
 * every member reads the same book, so each is computed once per league until a week is scored, an import lands or a
 * league write bumps it. All Time re-reads every imported season. A past season follows no stat ledger and no ET day;
 * imports and rollovers bump the league, and the hour covers the operator's backfill.
 *
 * Its own module, not recap.ts: recap.ts owns what the book holds (recordBook); how long it is shared and under which
 * key is a read-cache concern, as historyParts.ts is beside rollover.ts.
 */
import { commishOverridesKey, hasScoreAdjustments } from "@shared/hosted/commishOverrides";
import { historyEditsKey } from "@shared/hosted/historyEdits";
import { seasonScope } from "@shared/hosted/seasonView";
import { cachedLeagueRead } from "./leagueReadCache";
import { recordBook } from "./recap";
import { isSample } from "./leagueViewer";
import type { HostedDb } from "./core/db";

const HOUR_MS = 60 * 60_000;

/**
 * This season's book, every season's (`allTime`) or one past season's (`season`). The caller picks the book; the owner
 * decides past, not played yet and nothing stored (the last two throw, and the cache stores no error). `adjusted`: a
 * commissioner moved a stored score in this league.
 */
export function recordBookFor(db: HostedDb, league: any, q: { allTime: boolean; season: number | null }) {
  const edits = `${historyEditsKey(league.settings)}|${commishOverridesKey(league.settings)}`;
  const adjusted = hasScoreAdjustments(league.settings);
  const sample = isSample(league);
  if (q.season != null && seasonScope(q.season, league.seasonYear) !== "current")
    return cachedLeagueRead("records", league.id, [`season:${q.season}`, edits], { ttlMs: HOUR_MS, sample }, async () => ({ ...await recordBook(db, league, { season: q.season }), adjusted }));
  return cachedLeagueRead("records", league.id, [q.allTime ? "all" : "season", league.seasonYear, edits], { ttlMs: HOUR_MS, sample }, async () => ({ ...await recordBook(db, league, { allTime: q.allTime }), adjusted }));
}
