/**
 * Nightly standings snapshots (item 8): one row per franchise per ET date,
 * written once the previous day's scoring has settled (06:00 ET or later).
 * Feeds the rank sparkline on the League tab.
 */
import { and, asc, eq, gte } from "drizzle-orm";
import { hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedStandingsSnapshots } from "../../../shared/models/hostedFun";
import type { HostedDb } from "../core/db";
import { etDate } from "../scoring/statSync";
import type { PlayerLookup } from "./playerFacts";
import { standingsRows } from "./standingsRows";

const etHour = (ms: number) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false }).format(new Date(ms)));

/** Snapshot every active fun league once per ET day after 06:00 ET. Returns how many leagues were written. */
export async function snapshotDue(db: HostedDb, leagues: any[], nowMs: number, lookup: PlayerLookup, opts: { minHour?: number } = {}) {
  if (etHour(nowMs) < (opts.minHour ?? 6)) return { written: 0 };
  const date = etDate(nowMs);
  let written = 0;
  for (const league of leagues) {
    if (league.state !== "in_season") continue;
    const have = await (db as any).select({ id: hostedStandingsSnapshots.franchiseId }).from(hostedStandingsSnapshots)
      .where(and(eq(hostedStandingsSnapshots.leagueId, league.id), eq(hostedStandingsSnapshots.snapshotDate, date))).limit(1);
    if (have.length) continue;
    const franchises = await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
    if (franchises.length === 0) continue;
    const rows = await standingsRows(db, league, franchises, lookup);
    if (rows.length === 0) continue;
    await (db as any).insert(hostedStandingsSnapshots)
      .values(rows.map((r) => ({ leagueId: league.id, franchiseId: r.franchiseId, snapshotDate: date, rank: r.rank, total: String(r.total ?? 0) })))
      .onConflictDoNothing();
    written++;
  }
  return { written };
}

export type TrendSeries = { dates: string[]; series: Record<string, (number | null)[]>; totals: Record<string, (number | null)[]> };

/** Rank per franchise per snapshot date over the last `days` days (nulls where a franchise had no row). */
export async function rankTrend(db: HostedDb, leagueId: string, nowMs: number, days = 30): Promise<TrendSeries> {
  const from = etDate(nowMs, -days);
  const rows = await (db as any).select().from(hostedStandingsSnapshots)
    .where(and(eq(hostedStandingsSnapshots.leagueId, leagueId), gte(hostedStandingsSnapshots.snapshotDate, from)))
    .orderBy(asc(hostedStandingsSnapshots.snapshotDate));
  const dates = Array.from(new Set(rows.map((r: any) => String(r.snapshotDate)))) as string[];
  const idx = new Map(dates.map((d, i) => [d, i]));
  const series: Record<string, (number | null)[]> = {};
  const totals: Record<string, (number | null)[]> = {};
  for (const r of rows) {
    const fid = String(r.franchiseId);
    if (!series[fid]) { series[fid] = dates.map(() => null); totals[fid] = dates.map(() => null); }
    const i = idx.get(String(r.snapshotDate))!;
    series[fid][i] = Number(r.rank);
    totals[fid][i] = Number(r.total);
  }
  return { dates, series, totals };
}

/**
 * The League tab's trend read: rankTrend, or an empty trend where the snapshots table does not exist yet (a database
 * the migration has not reached). GET /api/hosted/leagues/:id/fun/trend and the app's GET /leagues/:id/rank-trend.
 */
export async function leagueRankTrend(db: HostedDb, leagueId: string, nowMs: number): Promise<TrendSeries> {
  try { return await rankTrend(db, leagueId, nowMs); }
  catch (e: any) { if (String(e?.message ?? e).includes("does not exist")) return { dates: [], series: {}, totals: {} }; throw e; }
}
