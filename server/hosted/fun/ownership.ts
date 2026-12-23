/**
 * Ownership across FanRanked's hosted leagues (hardening plan 4.6): the share of in-season
 * leagues that roster a player, and how many times he was added and dropped this week.
 */
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import { hostedTransactions } from "../../../shared/models/hostedTransactions";
import type { HostedDb } from "../core/db";
import { tableExists } from "../schemaProbe";
import { ofSport } from "../leagueScope";
import { pickedUpPlayer } from "@shared/hosted/waivers";
import { notDemo, notDemoLeague } from "../demoLeagues";
import { notTestLeagueSql } from "../testLeague";

export interface Ownership { rosteredPct: number | null; addsWeek: number; dropsWeek: number }

/** The days the adds and drops count back over ("this week"). */
export const OWNERSHIP_WINDOW_DAYS = 7;

export async function ownershipFor(db: HostedDb, playerIds: string[], nowMs = clockNow()): Promise<Map<string, Ownership>> {
  const out = new Map<string, Ownership>();
  if (playerIds.length === 0) return out;
  // A demo league (server/hosted/demo) is a test league: its bots' rosters and moves never count here. Nor does an admin
  // test draft's league (PD10, Nov 22 2026), which opens its season with full bot rosters when the test draft ends.
  const [leagueRow] = await (db as any).select({ n: sql<string>`count(*)` }).from(hostedLeagues).where(and(eq(hostedLeagues.state, "in_season"), ofSport("baseball"), notDemo(), notTestLeagueSql(hostedLeagues.settings)));
  const leagues = Number(leagueRow?.n ?? 0);
  const rostered: { playerId: string; n: string }[] = await (db as any)
    .select({ playerId: hostedRosters.playerId, n: sql<string>`count(distinct ${hostedRosters.leagueId})` })
    .from(hostedRosters).innerJoin(hostedLeagues, eq(hostedLeagues.id, hostedRosters.leagueId))
    .where(and(inArray(hostedRosters.playerId, playerIds), eq(hostedLeagues.state, "in_season"), ofSport("baseball"), notDemo(), notTestLeagueSql(hostedLeagues.settings)))
    .groupBy(hostedRosters.playerId);
  const counts = new Map(rostered.map((r) => [r.playerId, Number(r.n)]));
  const adds = new Map<string, number>();
  const drops = new Map<string, number>();
  if (await tableExists(db, "hosted_transactions")) {
    const since = new Date(nowMs - OWNERSHIP_WINDOW_DAYS * 86_400_000);
    const rows: { kind: string; payload: any }[] = await (db as any)
      .select({ kind: hostedTransactions.kind, payload: hostedTransactions.payload })
      .from(hostedTransactions)
      .where(and(eq(hostedTransactions.status, "executed"), gte(hostedTransactions.executedAt, since), notDemoLeague(hostedTransactions.leagueId)));
    const want = new Set(playerIds);
    const bump = (m: Map<string, number>, id: unknown) => { if (typeof id === "string" && want.has(id)) m.set(id, (m.get(id) ?? 0) + 1); };
    for (const r of rows) {
      const p = r.payload ?? {};
      if (r.kind === "waiver") { bump(adds, pickedUpPlayer(r.kind, p)); bump(drops, p.dropPlayerId); continue; }
      if (r.kind === "trade") continue;
      bump(adds, p.add); bump(drops, p.drop);
    }
  }
  for (const id of playerIds) {
    out.set(id, {
      rosteredPct: leagues > 0 ? Math.min(100, Math.round((100 * (counts.get(id) ?? 0)) / leagues)) : null,
      addsWeek: adds.get(id) ?? 0,
      dropsWeek: drops.get(id) ?? 0,
    });
  }
  return out;
}
