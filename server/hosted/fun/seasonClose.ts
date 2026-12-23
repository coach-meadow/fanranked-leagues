/**
 * Ending a fun league's season on its own. The pure rule
 * is shared/hosted/seasonOver.ts; this file gathers its facts from the day
 * schedule, the calendar and the picks table, and the fun worker calls
 * autoCloseDue every tick. closeSeason itself (fun/commish.ts) does the
 * closing: history, the season archive, the champion notices.
 */
import { and, eq, sql } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedDailyPicks } from "../../../shared/models/hostedFun";
import { resolveCalendar } from "../../../shared/hosted/calendar";
import { seasonOver, type SeasonOverFacts, type SeasonOverResult } from "../../../shared/hosted/seasonOver";
import type { HostedDb } from "../core/db";
import { etDate } from "../scoring/statSync";
import { gamesBetween, isFinalStatus, isVoidStatus } from "./daySchedule";
import { FUN_KINDS } from "./kinds";
import { closeSeason } from "./commish";
import { standingsRows } from "./standingsRows";
import type { PlayerLookup } from "./playerFacts";

type League = { id: string; name: string; kind?: string | null; mode?: string | null; state: string; settings: any; commissionerUserId: string; seasonYear?: number | null };

/** The facts behind seasonOver for one league, read from the schedule, the calendar and the picks. */
export async function seasonOverFor(db: HostedDb, league: League, nowMs = clockNow()): Promise<SeasonOverResult> {
  const year = Number(league.seasonYear ?? new Date(nowMs).getFullYear());
  const [{ n }] = await (db as any).select({ n: sql<number>`count(*)` }).from(hostedDailyPicks)
    .where(and(eq(hostedDailyPicks.leagueId, league.id), eq(hostedDailyPicks.status, "locked")));
  const facts: SeasonOverFacts = { today: etDate(nowMs), mode: league.mode === "postseason" ? "postseason" : "season", pendingPicks: Number(n ?? 0) };
  if (facts.mode === "postseason") {
    const games = await gamesBetween(db, `${year}-09-15`, `${year}-11-30`);
    facts.postseason = games.filter((g) => g.seriesRound).map((g) => ({
      round: String(g.seriesRound), date: String(g.gameDate),
      state: isFinalStatus(g.status) ? "final" : isVoidStatus(g.status) ? "void" : "pending",
    }));
  } else {
    facts.seasonEnd = resolveCalendar(league.settings?.calendar, year, "season").seasonEnd;
  }
  return seasonOver(facts);
}

/** Close every in-season fun league whose season is over. One league's failure never stops the next. */
export async function autoCloseDue(db: HostedDb, leagues: League[], nowMs: number, lookup: PlayerLookup): Promise<{ closed: number; leagueIds: string[] }> {
  const leagueIds: string[] = [];
  for (const league of leagues) {
    if (league.state !== "in_season" || !league.kind || !(FUN_KINDS as readonly string[]).includes(league.kind)) continue;
    try {
      const r = await seasonOverFor(db, league, nowMs);
      if (!r.over) continue;
      const franchises = await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId })
        .from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
      const standings = await standingsRows(db, league as any, franchises, lookup);
      await closeSeason(db, league as any, "system", standings, { reason: r.reason, nowMs });
      leagueIds.push(league.id);
    } catch (e: any) {
      console.warn(`[hosted-fun] season close for ${league.id} failed:`, e?.message ?? e);
    }
  }
  return { closed: leagueIds.length, leagueIds };
}
