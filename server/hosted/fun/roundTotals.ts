/**
 * Ledger totals split by postseason round. The ledger is shared across every
 * league, so multipliers are applied at read time by joining each event's
 * game to hosted_day_schedule.series_round (null = regular season).
 */
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { hostedScoringEvents } from "../../../shared/models/hostedScoring";
import { hostedDaySchedule } from "../../../shared/models/hostedFun";
import type { HostedDb } from "../core/db";
import type { StatLine } from "../../../shared/hosted/scoringFormats";
import type { GameExclusion } from "../../../shared/hosted/scoringExtras";
import { addToLine, demoCutWhere, exclusionWhere, perGameAdds } from "../scoring/ledger";
import { ledgerRows } from "../scoring/foldedLedger";

export type RoundKey = "R" | "WC" | "DS" | "LCS" | "WS";

/** playerId -> round -> StatLine. */
export async function playerRoundTotals(
  db: HostedDb,
  playerIds: string[],
  fromDate: string,
  toDate: string,
): Promise<Map<string, Map<RoundKey, StatLine>>> {
  const out = new Map<string, Map<RoundKey, StatLine>>();
  if (playerIds.length === 0) return out;
  const rows = await (db as any)
    .select({
      playerId: hostedScoringEvents.playerId,
      stat: hostedScoringEvents.stat,
      round: hostedDaySchedule.seriesRound,
      total: sql<string>`sum(${hostedScoringEvents.value})`,
    })
    .from(ledgerRows())
    .leftJoin(hostedDaySchedule, eq(hostedDaySchedule.gamePk, hostedScoringEvents.gamePk))
    .where(and(
      inArray(hostedScoringEvents.playerId, playerIds),
      gte(hostedScoringEvents.gameDate, fromDate),
      lte(hostedScoringEvents.gameDate, toDate),
      demoCutWhere(),
    ))
    .groupBy(hostedScoringEvents.playerId, hostedScoringEvents.stat, hostedDaySchedule.seriesRound);
  for (const r of rows) {
    const round = (r.round ?? "R") as RoundKey;
    const byRound = out.get(r.playerId) ?? new Map<RoundKey, StatLine>();
    const line = byRound.get(round) ?? {};
    line[r.stat] = (line[r.stat] ?? 0) + Number(r.total);
    byRound.set(round, line);
    out.set(r.playerId, byRound);
  }
  return out;
}

/** One player's day: the postseason round, the stat line, and when his first game that day started (ms since epoch). */
export interface PlayerDay { round: RoundKey; line: StatLine; firstPitch: number | null }

/**
 * Per-day stat lines (roster history, plan 1.1): playerId -> gameDate ->
 * { round, line, firstPitch }. Scoring folds these against each franchise's stints so a
 * game only counts for the team that held the player on that date. `firstPitch` is the
 * earliest hosted_day_schedule start_utc of the day's games (a doubleheader's first game);
 * null when no game of the day has a schedule row with a start. The games caps count a
 * day's lines in that order.
 */
export async function playerDailyTotals(
  db: HostedDb,
  playerIds: string[],
  fromDate: string,
  toDate: string,
  exclude?: GameExclusion | null,
): Promise<Map<string, Map<string, PlayerDay>>> {
  const out = new Map<string, Map<string, PlayerDay>>();
  if (playerIds.length === 0) return out;
  const where = [
    inArray(hostedScoringEvents.playerId, playerIds),
    gte(hostedScoringEvents.gameDate, fromDate),
    lte(hostedScoringEvents.gameDate, toDate),
    ...exclusionWhere(exclude),
  ];
  const rows = await (db as any)
    .select({
      playerId: hostedScoringEvents.playerId,
      gameDate: hostedScoringEvents.gameDate,
      stat: hostedScoringEvents.stat,
      round: hostedDaySchedule.seriesRound,
      total: sql<string>`sum(${hostedScoringEvents.value})`,
      // Epoch seconds, so the value reads the same whatever the driver does with timestamps.
      start: sql<string | null>`extract(epoch from min(${hostedDaySchedule.startUtc}))`,
    })
    .from(ledgerRows())
    .leftJoin(hostedDaySchedule, eq(hostedDaySchedule.gamePk, hostedScoringEvents.gamePk))
    .where(and(...where))
    .groupBy(hostedScoringEvents.playerId, hostedScoringEvents.gameDate, hostedScoringEvents.stat, hostedDaySchedule.seriesRound);
  for (const r of rows) {
    const date = String(r.gameDate).slice(0, 10);
    const byDate = out.get(r.playerId) ?? new Map<string, PlayerDay>();
    const entry = byDate.get(date) ?? { round: (r.round ?? "R") as RoundKey, line: {}, firstPitch: null };
    entry.line[r.stat] = (entry.line[r.stat] ?? 0) + Number(r.total);
    const start = r.start == null ? NaN : Math.round(Number(r.start) * 1000);
    if (Number.isFinite(start) && (entry.firstPitch == null || start < entry.firstPitch)) entry.firstPitch = start;
    byDate.set(date, entry);
    out.set(r.playerId, byDate);
  }
  if (exclude?.perGame) for (const g of await perGameAdds(db, where, exclude.perGame)) addToLine(out.get(g.playerId)?.get(g.day)?.line, g.add);
  return out;
}

/**
 * playerDailyTotals' lines alone, for a caller that asks about a whole season and reads neither the round nor the first
 * pitch (Lineup Grade): the same sums, packed by the database into one row a player a day instead of one a stat, since
 * turning a season's rows into objects cost more than the database's own work.
 */
export async function playerDailyLines(
  db: HostedDb,
  playerIds: string[],
  fromDate: string,
  toDate: string,
  exclude?: GameExclusion | null,
): Promise<Map<string, Map<string, { line: StatLine }>>> {
  const out = new Map<string, Map<string, { line: StatLine }>>();
  if (playerIds.length === 0) return out;
  const where = [
    inArray(hostedScoringEvents.playerId, playerIds),
    gte(hostedScoringEvents.gameDate, fromDate),
    lte(hostedScoringEvents.gameDate, toDate),
    ...exclusionWhere(exclude),
  ];
  const sums = db
    .select({
      playerId: hostedScoringEvents.playerId,
      gameDate: hostedScoringEvents.gameDate,
      stat: hostedScoringEvents.stat,
      total: sql<string>`sum(${hostedScoringEvents.value})`.as("total"),
    })
    .from(ledgerRows())
    .where(and(...where))
    .groupBy(hostedScoringEvents.playerId, hostedScoringEvents.gameDate, hostedScoringEvents.stat)
    .as("sums");
  const rows = await db
    .select({ playerId: sums.playerId, gameDate: sums.gameDate, line: sql<StatLine>`json_object_agg(${sums.stat}, ${sums.total})` })
    .from(sums)
    .groupBy(sums.playerId, sums.gameDate);
  for (const r of rows) {
    const byDate = out.get(r.playerId) ?? new Map<string, { line: StatLine }>();
    byDate.set(String(r.gameDate).slice(0, 10), { line: r.line });
    out.set(r.playerId, byDate);
  }
  if (exclude?.perGame) for (const g of await perGameAdds(db, where, exclude.perGame)) addToLine(out.get(g.playerId)?.get(g.day)?.line, g.add);
  return out;
}

/** Distinct players carrying a stat in the window (e.g. every hitter with an
 *  HR on the ledger) — the candidate set for available-player boards. */
export async function playerIdsWithStat(
  db: HostedDb,
  stat: string,
  fromDate: string,
  toDate: string,
): Promise<string[]> {
  const rows = await (db as any)
    .selectDistinct({ playerId: hostedScoringEvents.playerId })
    .from(ledgerRows())
    .where(and(
      eq(hostedScoringEvents.stat, stat),
      gte(hostedScoringEvents.gameDate, fromDate),
      lte(hostedScoringEvents.gameDate, toDate),
      demoCutWhere(),
    ));
  return rows.map((r: any) => r.playerId as string);
}

/** Per game rows for a player set on a date range (for feeds: one row per player per game). */
export async function playerGameLines(
  db: HostedDb,
  playerIds: string[],
  fromDate: string,
  toDate: string,
  stats?: string[],
  exclude?: GameExclusion | null,
): Promise<{ playerId: string; gamePk: number | null; gameDate: string; round: string | null; line: StatLine }[]> {
  if (playerIds.length === 0) return [];
  const where = [
    inArray(hostedScoringEvents.playerId, playerIds),
    gte(hostedScoringEvents.gameDate, fromDate),
    lte(hostedScoringEvents.gameDate, toDate),
    ...exclusionWhere(exclude),
  ];
  if (stats && stats.length) where.push(inArray(hostedScoringEvents.stat, stats));
  const rows = await (db as any)
    .select({
      playerId: hostedScoringEvents.playerId,
      gamePk: hostedScoringEvents.gamePk,
      gameDate: hostedScoringEvents.gameDate,
      stat: hostedScoringEvents.stat,
      round: hostedDaySchedule.seriesRound,
      total: sql<string>`sum(${hostedScoringEvents.value})`,
    })
    .from(ledgerRows())
    .leftJoin(hostedDaySchedule, eq(hostedDaySchedule.gamePk, hostedScoringEvents.gamePk))
    .where(and(...where))
    .groupBy(hostedScoringEvents.playerId, hostedScoringEvents.gamePk, hostedScoringEvents.gameDate, hostedScoringEvents.stat, hostedDaySchedule.seriesRound);
  const byKey = new Map<string, { playerId: string; gamePk: number | null; gameDate: string; round: string | null; line: StatLine }>();
  for (const r of rows) {
    const k = `${r.playerId}:${r.gamePk}:${r.gameDate}`;
    const e = byKey.get(k) ?? { playerId: r.playerId as string, gamePk: r.gamePk as number | null, gameDate: String(r.gameDate), round: (r.round ?? null) as string | null, line: {} as StatLine };
    e.line[r.stat] = (e.line[r.stat] ?? 0) + Number(r.total);
    byKey.set(k, e);
  }
  return Array.from(byKey.values());
}

/** Derived single: hitters' 1B = H - 2B - 3B - HR. */
export function withSingles(line: StatLine): StatLine {
  const h = line.H ?? 0;
  return { ...line, "1B": Math.max(0, h - (line["2B"] ?? 0) - (line["3B"] ?? 0) - (line.HR ?? 0)) };
}
