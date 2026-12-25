/**
 * Season reads several screens share, computed once per league and served to all of them (app speed pass,
 * Nov 11 2026). Moved by what moves the scoreboard (leagueReadCache.ts): a league write drops them at once, and a
 * stat sync makes them stale-while-revalidate. The date is a key part, so a new day never reads yesterday's. A
 * sample league keeps its value for hours.
 *
 * Every value is shared by every caller: read it, never change it in place (sort a copy).
 *
 * - cachedSeasonStandings: a Rotisserie or Season Points league's whole-season standings, a minute per league.
 *   seasonStandings recomputes the season from the stat ledger (about 450 ms warm and 2 to 4 s cold measured on a
 *   sample Roto league), and the app's Standings tab, its My Leagues card, Category Targets and the matchup
 *   preview's category edges each called it on every request, as did the website's standings and Category Standings.
 * - cachedWeekPreview: one week's games with their live scores, as long as the scoreboard keeps them. The Matchups
 *   tab and the My Leagues card read the same entry, so the card's score and the tab's agree.
 */
import { etDate } from "@shared/hosted/etTime";
import { clockNow } from "../lib/clock";
import type { HostedDb } from "./core/db";
import { cachedLeagueRead, leagueVersion } from "./leagueReadCache";
import { SCOREBOARD_TTL_MS } from "./liveStream";
import { isSample } from "./leagueViewer";
import { previewWeek, seasonStandings } from "./seasonEngine";

export const SEASON_STANDINGS_TTL_MS = 60_000;

export type SeasonStandings = Awaited<ReturnType<typeof seasonStandings>>;

export function cachedSeasonStandings(db: HostedDb, league: { id: string; seasonYear: number; visibility?: string | null }): Promise<SeasonStandings> {
  return cachedLeagueRead(
    "season-standings", league.id,
    // The version: a read after a correction starts its own compute, never joins one that began before it.
    [league.seasonYear, etDate(clockNow()), leagueVersion(league.id)],
    { ttlMs: SEASON_STANDINGS_TTL_MS, ledger: true, sample: isSample(league) },
    () => seasonStandings(db, league.id, `${league.seasonYear}-01-01`, `${league.seasonYear}-12-31`),
  );
}

export type WeekPreview = Awaited<ReturnType<typeof previewWeek>>;

/** `today` is the league's own ET date (a sample's frozen day, a demo's clock), which the caller already runs on. */
export function cachedWeekPreview(db: HostedDb, league: { id: string; visibility?: string | null }, week: number, today: string): Promise<WeekPreview> {
  return cachedLeagueRead(
    "week-preview", league.id, [week, today],
    { ttlMs: SCOREBOARD_TTL_MS, ledger: true, sample: isSample(league) },
    () => previewWeek(db, league.id, week),
  );
}
