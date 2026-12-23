/**
 * Player Values over time (hardening plan 5.1): a nightly row per rostered player per league,
 * so My Team can say what a player was worth when he arrived and what he is worth now.
 */
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { inSeasonLive } from "../leagueScope";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import { hostedRosters, hostedRosterHistory } from "../../../shared/models/hostedRosters";
import { hostedPlayerValues } from "../../../shared/models/hostedPlayerValues";
import { etDate } from "../../../shared/hosted/etTime";
import type { HostedDb } from "../core/db";
import { tableExists } from "../schemaProbe";
import { leaguePlayerValues, type PlayerValue } from "../playerValues";
import { isDynasty } from "./dynastyShell";

export async function snapshotsOn(db: HostedDb): Promise<boolean> { return tableExists(db, "hosted_player_values"); }

/** One row per rostered player in every in-season dynasty league, for today. Safe to run twice. */
export async function snapshotPlayerValues(db: HostedDb, nowMs = clockNow()): Promise<{ leagues: number; rows: number }> {
  if (!(await snapshotsOn(db))) return { leagues: 0, rows: 0 };
  const asOf = etDate(nowMs);
  const leagues = (await (db as any).select().from(hostedLeagues).where(inSeasonLive())).filter(isDynasty);
  let rows = 0;
  for (const league of leagues) {
    const values = await leaguePlayerValues(league).catch(() => new Map<string, PlayerValue>());
    if (values.size === 0) continue;
    const ids: { playerId: string }[] = await (db as any).select({ playerId: hostedRosters.playerId }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
    const batch = ids.map((r) => ({ id: r.playerId, v: values.get(r.playerId) })).filter((x) => x.v).map((x) => ({ leagueId: league.id, asOf, playerId: x.id, dollars: String(x.v!.dollars), rank: x.v!.rank }));
    for (let i = 0; i < batch.length; i += 500) {
      await (db as any).insert(hostedPlayerValues).values(batch.slice(i, i + 500)).onConflictDoNothing();
    }
    rows += batch.length;
  }
  return { leagues: leagues.length, rows };
}

export interface ValueSince { dollars: number; rank: number; asOf: string }

/** For each player, the first snapshot on or after the day his current stint began (or the earliest kept). */
export async function valuesSinceAcquisition(db: HostedDb, leagueId: string, franchiseId: string, playerIds: string[]): Promise<Map<string, ValueSince>> {
  const out = new Map<string, ValueSince>();
  if (playerIds.length === 0 || !(await snapshotsOn(db))) return out;
  const stints: { playerId: string; acquiredOn: string }[] = (await tableExists(db, "hosted_roster_history"))
    ? await (db as any).select({ playerId: hostedRosterHistory.playerId, acquiredOn: hostedRosterHistory.acquiredOn }).from(hostedRosterHistory)
      .where(and(eq(hostedRosterHistory.leagueId, leagueId), eq(hostedRosterHistory.franchiseId, franchiseId), inArray(hostedRosterHistory.playerId, playerIds), isNull(hostedRosterHistory.releasedOn)))
    : [];
  const since = new Map(stints.map((s) => [s.playerId, String(s.acquiredOn)]));
  const rows: { playerId: string; asOf: string; dollars: string; rank: number }[] = await (db as any)
    .select({ playerId: hostedPlayerValues.playerId, asOf: hostedPlayerValues.asOf, dollars: hostedPlayerValues.dollars, rank: hostedPlayerValues.rank })
    .from(hostedPlayerValues)
    .where(and(eq(hostedPlayerValues.leagueId, leagueId), inArray(hostedPlayerValues.playerId, playerIds)))
    .orderBy(asc(hostedPlayerValues.asOf));
  for (const r of rows) {
    if (out.has(r.playerId)) continue;
    const from = since.get(r.playerId);
    if (from && String(r.asOf) < from) continue;
    out.set(r.playerId, { dollars: Number(r.dollars), rank: Number(r.rank), asOf: String(r.asOf) });
  }
  // A player whose stint predates every snapshot reads from the earliest one kept.
  for (const r of rows) if (!out.has(r.playerId)) out.set(r.playerId, { dollars: Number(r.dollars), rank: Number(r.rank), asOf: String(r.asOf) });
  return out;
}
