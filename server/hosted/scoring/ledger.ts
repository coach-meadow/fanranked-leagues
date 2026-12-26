/**
 * Scoring ledger (FR-SCR-2/4): idempotent ingest + reverse-and-reapply
 * corrections over hosted_scoring_events. All league scores are sums over
 * this ledger; nothing stores a mutable total. A league site also keeps settled
 * games folded into a row per player per game (foldedLedger.ts): a read selects
 * from ledgerRows(), which is the plain table on FanRanked.
 */
import { and, desc, eq, gte, lte, inArray, notInArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { hostedScoringEvents } from "../../../shared/models/hostedScoring";
import type { HostedDb } from "../core/db";
import { GAME_FLOOR_KEY, sumStatLines, type StatLine } from "../../../shared/hosted/scoringFormats";
import { shiftIsoDay } from "../../../shared/hosted/etTime";
import type { GameExclusion, PerGameRead } from "../../../shared/hosted/scoringExtras";
import { perGameAdd } from "../../../shared/hosted/rules";
import { bumpLedger } from "../leagueReadCache";
import { asOfStatsThrough } from "../../lib/clock";
import { chunk } from "../../lib/chunk";
import { foldedKeys, foldedLastDay, foldedLedgerOn, ledgerRows, lockLedgerForWrite } from "./foldedLedger";

/**
 * Where clauses that leave out a league's excluded dates and games, and with `asOf` every row written
 * after that instant. The ledger is shared by every league, so the exclusion is applied at read time. Events without
 * a gamePk (imported lines) are kept unless their date is excluded.
 */
export function exclusionWhere(ex: GameExclusion | null | undefined): SQL[] {
  const out: SQL[] = [];
  const cut = demoCutWhere();
  if (cut) out.push(cut);
  if (!ex) return out;
  if (ex.dates.length) out.push(notInArray(hostedScoringEvents.gameDate, ex.dates));
  if (ex.gamePks.length) out.push(or(isNull(hostedScoringEvents.gamePk), notInArray(hostedScoringEvents.gamePk, ex.gamePks))!);
  // A closed season's read (O11): the ledger as it stood at the close, corrections written later left out.
  if (ex.asOf) out.push(lte(hostedScoringEvents.createdAt, new Date(ex.asOf)));
  // SC3: a league of the season leaves out MLB postseason games, known by the schedule mirror's round.
  if (ex.regularSeason) out.push(or(isNull(hostedScoringEvents.gamePk), sql`not exists (select 1 from hosted_day_schedule ps where ps.game_pk = ${hostedScoringEvents.gamePk} and ps.series_round is not null)`)!);
  return out;
}

/**
 * The demo cut (server/hosted/demo, Nov 9 2026): inside a demo league's clock (server/lib/clock.ts asOfStatsThrough)
 * the ledger stops at the last day that has counted, because prod already holds every 2026 game. Undefined everywhere
 * else, so a real or sample league's query is the same SQL as before. Every ledger read takes it, through
 * exclusionWhere or on its own.
 */
export function demoCutWhere(): SQL | undefined {
  const cut = asOfStatsThrough();
  return cut ? lte(hostedScoringEvents.gameDate, cut) : undefined;
}

/** What one player's single game adds under a league's per-game read. */
export interface GameAdd { playerId: string; day: string; add: StatLine }

/**
 * The adds of every game the where clauses select (shared/hosted/rules.ts perGameAdd), one per game that has any. An
 * imported line without a game id is one game on its date, as playerGamesByDay counts it. A second read beside the
 * sums, made only for a league with a per-game rule on: the ledger's sums never see games.
 */
export async function perGameAdds(db: HostedDb, where: (SQL | undefined)[], read: PerGameRead): Promise<GameAdd[]> {
  const rows = await db
    .select({
      playerId: hostedScoringEvents.playerId,
      gameDate: hostedScoringEvents.gameDate,
      gamePk: hostedScoringEvents.gamePk,
      stat: hostedScoringEvents.stat,
      total: sql<string>`sum(${hostedScoringEvents.value})`,
    })
    .from(ledgerRows())
    .where(and(...where))
    .groupBy(hostedScoringEvents.playerId, hostedScoringEvents.gameDate, hostedScoringEvents.gamePk, hostedScoringEvents.stat);
  const games = new Map<string, { playerId: string; day: string; line: StatLine }>();
  for (const r of rows) {
    const day = String(r.gameDate).slice(0, 10);
    const key = `${r.playerId}|${day}|${r.gamePk ?? ""}`;
    const game = games.get(key) ?? games.set(key, { playerId: r.playerId, day, line: {} }).get(key)!;
    game.line[r.stat] = (game.line[r.stat] ?? 0) + Number(r.total);
  }
  const out: GameAdd[] = [];
  for (const g of Array.from(games.values())) {
    const add = perGameAdd(g.line, g.day, read);
    if (add) out.push({ playerId: g.playerId, day: g.day, add });
  }
  return out;
}

/** One game's adds onto a line already read. */
export function addToLine(line: StatLine | undefined, add: StatLine): void {
  if (!line) return;
  for (const [k, v] of Object.entries(add)) line[k] = (line[k] ?? 0) + v;
}

/** Each player's per-game adds over a date range onto lines read another way (the My Team day read, a value line's points). Nothing without a per-game read. */
export async function addPerGame(db: HostedDb, lines: Map<string, StatLine>, playerIds: string[], fromDate: string, toDate: string, read: GameExclusion | null | undefined): Promise<void> {
  if (!read?.perGame || playerIds.length === 0) return;
  const where = [inArray(hostedScoringEvents.playerId, playerIds), gte(hostedScoringEvents.gameDate, fromDate), lte(hostedScoringEvents.gameDate, toDate), ...exclusionWhere(read)];
  for (const g of await perGameAdds(db, where, read.perGame)) addToLine(lines.get(g.playerId), g.add);
}

/** What a league's per-game floor added to each player over a date range, every player in the ledger when none are named. Chunked by `spanDays` so a season's read never holds the whole ledger at once. */
export async function gameFloorTotals(db: HostedDb, fromDate: string, toDate: string, read: GameExclusion | null | undefined, opts: { playerIds?: string[]; spanDays?: number } = {}): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!read?.perGame?.floor) return out;
  const perGame = { ...read.perGame, games: false };
  const span = Math.max(1, opts.spanDays ?? 3660);
  const ids = opts.playerIds?.length ? [inArray(hostedScoringEvents.playerId, opts.playerIds)] : [];
  for (let from = fromDate; from <= toDate; from = shiftIsoDay(from, span)) {
    const last = shiftIsoDay(from, span - 1);
    const where = [...ids, gte(hostedScoringEvents.gameDate, from), lte(hostedScoringEvents.gameDate, last < toDate ? last : toDate), ...exclusionWhere(read)];
    for (const g of await perGameAdds(db, where, perGame)) out.set(g.playerId, (out.get(g.playerId) ?? 0) + (g.add[GAME_FLOOR_KEY] ?? 0));
  }
  return out;
}

export interface StatEvent {
  sourceEventKey: string; // "<gamePk>:<playerId>:<stat>"
  gameDate: string; // YYYY-MM-DD
  gamePk?: number;
  playerId: string;
  stat: string;
  value: number;
}

/**
 * The demo namespace (FINDINGS F2, Oct 17 2026). The ledger is shared by every league, so a made-up stat line is a
 * real stat line for every league that starts the player that day. A dev seed (seedHostedDemoLeague.ts, deleted) wrote
 * 2,012 week-sized "demo:<week>:<player>:<stat>" rows into the prod ledger on Jul 16 2026. Keys in this namespace are
 * refused at append; removeDemoLedgerRows.ts deletes the ones already there.
 */
export const DEMO_KEY_PREFIX = "demo:";
export const isDemoKey = (sourceEventKey: string) => sourceEventKey.startsWith(DEMO_KEY_PREFIX);

/**
 * Idempotent append: rows whose source key already exists are skipped. Rows in the demo namespace are refused (never
 * written, counted in `refused`, logged): one bad row must not stop the real rows of the same batch.
 */
export async function appendStatEvents(db: HostedDb, input: StatEvent[]): Promise<{ inserted: number; skipped: number; refused: number }> {
  const events = input.filter((e) => !isDemoKey(e.sourceEventKey));
  const refused = input.length - events.length;
  if (refused > 0) console.warn(`[hosted-ledger] refused ${refused} demo-namespace stat event(s): the shared ledger takes box-score stats only`);
  if (events.length === 0) return { inserted: 0, skipped: 0, refused };
  let inserted = 0;
  const insert = async (d: HostedDb, batch: StatEvent[]) => {
    if (batch.length === 0) return;
    const rows = await d
      .insert(hostedScoringEvents)
      .values(batch.map((e) => ({
        sourceEventKey: e.sourceEventKey,
        gameDate: e.gameDate,
        gamePk: e.gamePk ?? null,
        playerId: e.playerId,
        stat: e.stat,
        value: String(e.value),
      })))
      .onConflictDoNothing({ target: hostedScoringEvents.sourceEventKey })
      .returning({ id: hostedScoringEvents.id });
    inserted += rows.length;
  };
  for (const batch of chunk(events, 200)) {
    if (!foldedLedgerOn()) { await insert(db, batch); continue; }
    // A folded key is no longer in the table for the conflict to catch.
    await db.transaction(async (tx) => {
      await lockLedgerForWrite(tx);
      const folded = await foldedKeys(tx, Array.from(new Set(batch.flatMap((e) => (e.gamePk != null ? [e.gamePk] : [])))));
      await insert(tx, batch.filter((e) => !folded.has(e.sourceEventKey)));
    });
  }
  if (inserted > 0) bumpLedger();
  return { inserted, skipped: events.length - inserted, refused };
}

interface CorrectionRow { sourceEventKey: string; gameDate: string; gamePk: number | null; playerId: string; stat: string; value: string }

/**
 * The reversing row and the corrected row for one key, given every row the key has (its base row and its rev and cor
 * rows). Null when there is nothing to correct: no rows, or the key already sums to the value.
 */
function planCorrection(rows: CorrectionRow[], sourceEventKey: string, correctedValue: number): { revision: number; rows: (CorrectionRow & { reversesKey?: string })[] } | null {
  if (rows.length === 0) return null;
  const effective = rows.reduce((s: number, r) => s + Number(r.value), 0);
  if (Math.abs(effective - correctedValue) < 1e-9) return null; // already correct
  const base = rows.find((r) => r.sourceEventKey === sourceEventKey)!;
  // One past the last, not a count: earlier corrections may be folded away.
  const revision = Math.max(0, ...rows.map((r) => Number(/:rev:(\d+)$/.exec(r.sourceEventKey)?.[1] ?? 0))) + 1;
  const same = { gameDate: base.gameDate, gamePk: base.gamePk, playerId: base.playerId, stat: base.stat };
  return {
    revision,
    rows: [
      { sourceEventKey: `${sourceEventKey}:rev:${revision}`, ...same, value: String(-effective), reversesKey: sourceEventKey },
      { sourceEventKey: `${sourceEventKey}:cor:${revision}`, ...same, value: String(correctedValue) },
    ],
  };
}

const CORRECTION_COLUMNS = {
  sourceEventKey: hostedScoringEvents.sourceEventKey, gameDate: hostedScoringEvents.gameDate, gamePk: hostedScoringEvents.gamePk,
  playerId: hostedScoringEvents.playerId, stat: hostedScoringEvents.stat, value: hostedScoringEvents.value,
};

/**
 * correctStatEvent for every key of a sync run, in one transaction: two reads and one insert per batch however many
 * stats moved. Box score values are cumulative, so while games are on every plate appearance moves several keys, and
 * one at a time each cost its own transaction of about five round trips. Returns the keys that were corrected.
 * A key with no base row in the table goes through correctStatEvent, as does every key where settled games are folded
 * (a league site), whose lock and lookups are its own.
 */
export async function correctStatEvents(db: HostedDb, targets: { key: string; value: number }[]): Promise<Set<string>> {
  const applied = new Set<string>();
  const alone: { key: string; value: number }[] = foldedLedgerOn() ? targets : [];
  for (const batch of foldedLedgerOn() ? [] : chunk(targets, 500)) {
    const { done, noBase } = await db.transaction(async (tx) => {
      const anchors = await tx
        .select({ sourceEventKey: hostedScoringEvents.sourceEventKey, playerId: hostedScoringEvents.playerId, gameDate: hostedScoringEvents.gameDate, stat: hostedScoringEvents.stat })
        .from(hostedScoringEvents)
        .where(inArray(hostedScoringEvents.sourceEventKey, batch.map((t) => t.key)));
      const found = new Set(anchors.map((a) => a.sourceEventKey));
      const missing = batch.filter((t) => !found.has(t.key));
      if (anchors.length === 0) return { done: [] as string[], noBase: missing };
      const distinct = (xs: string[]) => Array.from(new Set(xs));
      // Every rev and cor row copies its base row's player, date and stat, so this stays on the player/date index.
      const rows = await tx.select(CORRECTION_COLUMNS).from(hostedScoringEvents).where(and(
        inArray(hostedScoringEvents.playerId, distinct(anchors.map((a) => a.playerId))),
        inArray(hostedScoringEvents.gameDate, distinct(anchors.map((a) => a.gameDate))),
        inArray(hostedScoringEvents.stat, distinct(anchors.map((a) => a.stat))),
      ));
      const byKey = new Map<string, CorrectionRow[]>();
      for (const r of rows) {
        const key = r.sourceEventKey.replace(/:(rev|cor):\d+$/, "");
        (byKey.get(key) ?? byKey.set(key, []).get(key)!).push(r);
      }
      const planned = batch.filter((t) => found.has(t.key)).flatMap((t) => {
        const p = planCorrection(byKey.get(t.key) ?? [], t.key, t.value);
        return p ? [{ key: t.key, rows: p.rows }] : [];
      });
      if (planned.length > 0) await tx.insert(hostedScoringEvents).values(planned.flatMap((p) => p.rows));
      return { done: planned.map((p) => p.key), noBase: missing };
    });
    for (const key of done) applied.add(key);
    alone.push(...noBase);
  }
  if (applied.size > 0) bumpLedger();
  for (const { key, value } of alone) if ((await correctStatEvent(db, key, value)).applied) applied.add(key);
  return applied;
}

/**
 * Correction: the stat's live value for a source key changes (MLB stat
 * corrections land up to 7 days later). Appends a reversing row for the
 * currently-effective value and a new row at the corrected value. Running
 * the same correction twice is a no-op (revision-numbered keys).
 */
export async function correctStatEvent(
  db: HostedDb,
  sourceEventKey: string,
  correctedValue: number,
): Promise<{ applied: boolean; revision?: number }> {
  return db.transaction(async (tx) => {
    if (foldedLedgerOn()) await lockLedgerForWrite(tx);
    // The three-way match below cannot use the key index, so on its own it
    // read the whole ledger (about 20 ms a call in prod, the top ledger cost). Every rev and cor row copies
    // its base row's player and date, so with the base row found by its unique key the match runs inside
    // that player's day (the player/date index). With no base row it runs unscoped, as before.
    const keyMatch = sql`(${hostedScoringEvents.sourceEventKey} = ${sourceEventKey}
                 or ${hostedScoringEvents.sourceEventKey} like ${sourceEventKey + ":rev:%"}
                 or ${hostedScoringEvents.sourceEventKey} like ${sourceEventKey + ":cor:%"})`;
    const [anchor] = await tx
      .select({ playerId: hostedScoringEvents.playerId, gameDate: hostedScoringEvents.gameDate })
      .from(hostedScoringEvents)
      .where(eq(hostedScoringEvents.sourceEventKey, sourceEventKey));
    // A folded base row is not in the table; its key names the game and the player instead.
    const [gamePk, ...rest] = sourceEventKey.split(":");
    const inFold = !anchor && foldedLedgerOn() && /^\d+$/.test(gamePk) && rest.length >= 2;
    const rows = await tx
      .select(CORRECTION_COLUMNS)
      .from(ledgerRows())
      .where(anchor
        ? and(eq(hostedScoringEvents.playerId, anchor.playerId), eq(hostedScoringEvents.gameDate, anchor.gameDate), keyMatch)
        : inFold
          ? and(eq(hostedScoringEvents.gamePk, Number(gamePk)), eq(hostedScoringEvents.playerId, rest.slice(0, -1).join(":")), keyMatch)
          : keyMatch);
    const planned = planCorrection(rows, sourceEventKey, correctedValue);
    if (!planned) return { applied: false };
    await tx.insert(hostedScoringEvents).values(planned.rows);
    const { revision } = planned;
    return { applied: true, revision };
  }).then((r: { applied: boolean; revision?: number }) => { if (r.applied) bumpLedger(); return r; });
}

/**
 * playerTotals for each single day of a range, in one read: the map for
 * a date holds what playerTotals(ids, date, date) returns for it. Days with no rows are absent.
 */
export async function playerTotalsByDay(
  db: HostedDb,
  playerIds: string[],
  fromDate: string,
  toDate: string,
  exclude?: GameExclusion | null,
): Promise<Map<string, Map<string, StatLine>>> {
  const out = new Map<string, Map<string, StatLine>>();
  if (playerIds.length === 0) return out;
  const where = [
    inArray(hostedScoringEvents.playerId, playerIds),
    gte(hostedScoringEvents.gameDate, fromDate),
    lte(hostedScoringEvents.gameDate, toDate),
    ...exclusionWhere(exclude),
  ];
  const rows = await db
    .select({
      playerId: hostedScoringEvents.playerId,
      gameDate: hostedScoringEvents.gameDate,
      stat: hostedScoringEvents.stat,
      total: sql<string>`sum(${hostedScoringEvents.value})`,
    })
    .from(ledgerRows())
    .where(and(...where))
    .groupBy(hostedScoringEvents.playerId, hostedScoringEvents.gameDate, hostedScoringEvents.stat);
  for (const r of rows) {
    const date = String(r.gameDate).slice(0, 10);
    const byPlayer = out.get(date) ?? new Map<string, StatLine>();
    const line = byPlayer.get(r.playerId) ?? {};
    line[r.stat] = (line[r.stat] ?? 0) + Number(r.total);
    byPlayer.set(r.playerId, line);
    out.set(date, byPlayer);
  }
  if (exclude?.perGame) for (const g of await perGameAdds(db, where, exclude.perGame)) addToLine(out.get(g.day)?.get(g.playerId), g.add);
  return out;
}

/** Per-player stat totals over a date range (inclusive), summed from the ledger. */
export async function playerTotals(
  db: HostedDb,
  playerIds: string[],
  fromDate: string,
  toDate: string,
  exclude?: GameExclusion | null,
): Promise<Map<string, StatLine>> {
  if (playerIds.length === 0) return new Map();
  const where = [
    inArray(hostedScoringEvents.playerId, playerIds),
    gte(hostedScoringEvents.gameDate, fromDate),
    lte(hostedScoringEvents.gameDate, toDate),
    ...exclusionWhere(exclude),
  ];
  const rows = await db
    .select({
      playerId: hostedScoringEvents.playerId,
      stat: hostedScoringEvents.stat,
      total: sql<string>`sum(${hostedScoringEvents.value})`,
    })
    .from(ledgerRows())
    .where(and(...where))
    .groupBy(hostedScoringEvents.playerId, hostedScoringEvents.stat);
  const out = new Map<string, StatLine>();
  for (const r of rows) {
    const line = out.get(r.playerId) ?? {};
    line[r.stat] = (line[r.stat] ?? 0) + Number(r.total);
    out.set(r.playerId, line);
  }
  if (exclude?.perGame) for (const g of await perGameAdds(db, where, exclude.perGame)) addToLine(out.get(g.playerId), g.add);
  return out;
}

/**
 * Per-player stat totals over date runs (team-day totals, Oct 9 2026): each run is one player over an inclusive
 * date range, so a player counts only on the days his runs cover. Runs come from starterRuns (shared/hosted/
 * teamDayTotals.ts); a run per player per stretch of consecutive starts keeps the read to one range each.
 */
export async function playerTotalsForRuns(
  db: HostedDb,
  runs: { playerId: string; from: string; to: string }[],
  exclude?: GameExclusion | null,
): Promise<Map<string, StatLine>> {
  const out = new Map<string, StatLine>();
  for (const batch of chunk(runs, 200)) {
    const where = [
      or(...batch.map((r) => and(eq(hostedScoringEvents.playerId, r.playerId), gte(hostedScoringEvents.gameDate, r.from), lte(hostedScoringEvents.gameDate, r.to)))),
      ...exclusionWhere(exclude),
    ];
    const rows = await db
      .select({
        playerId: hostedScoringEvents.playerId,
        stat: hostedScoringEvents.stat,
        total: sql<string>`sum(${hostedScoringEvents.value})`,
      })
      .from(ledgerRows())
      .where(and(...where))
      .groupBy(hostedScoringEvents.playerId, hostedScoringEvents.stat);
    for (const r of rows) {
      const line = out.get(r.playerId) ?? {};
      line[r.stat] = (line[r.stat] ?? 0) + Number(r.total);
      out.set(r.playerId, line);
    }
    if (exclude?.perGame) for (const g of await perGameAdds(db, where, exclude.perGame)) addToLine(out.get(g.playerId), g.add);
  }
  return out;
}

/**
 * The last day between `from` and `to` that the ledger holds a box score for, or null when it holds none. One indexed
 * read, so a season read skips adding up every team's every day where nobody has played: all of them in the offseason
 * (33 s for a 9-team roto league, Nov 25 2026), and every day still to come once the season is on. It reads the days
 * asked for, not a league's season year, so last season's range after a rollover still counts last season's box scores.
 */
export async function lastLedgerDay(db: HostedDb, from: string, to: string): Promise<string | null> {
  const [row]: { day: string }[] = await db.select({ day: hostedScoringEvents.gameDate }).from(hostedScoringEvents)
    .where(and(gte(hostedScoringEvents.gameDate, from), lte(hostedScoringEvents.gameDate, to)))
    .orderBy(desc(hostedScoringEvents.gameDate)).limit(1);
  const days = [row?.day, await foldedLastDay(db, from, to)].filter((d): d is string => !!d).map((d) => String(d).slice(0, 10));
  return days.length ? days.sort()[days.length - 1] : null;
}

/** Games each player has in the ledger over a date range (distinct games; an imported line without a game id counts as one per day). */
export async function playerGamesPlayed(
  db: HostedDb,
  playerIds: string[],
  fromDate: string,
  toDate: string,
): Promise<Map<string, number>> {
  if (playerIds.length === 0) return new Map();
  const rows = await db
    .select({
      playerId: hostedScoringEvents.playerId,
      games: sql<string>`count(distinct coalesce(${hostedScoringEvents.gamePk}::text, ${hostedScoringEvents.gameDate}::text))`,
    })
    .from(ledgerRows())
    .where(and(
      inArray(hostedScoringEvents.playerId, playerIds),
      gte(hostedScoringEvents.gameDate, fromDate),
      lte(hostedScoringEvents.gameDate, toDate),
      demoCutWhere(),
    ))
    .groupBy(hostedScoringEvents.playerId);
  return new Map(rows.map((r: any) => [r.playerId, Number(r.games)]));
}

/**
 * The games each player has in the ledger on each date of a range: player id to date to its game ids, an imported line without a game id being one game on its date.
 * `exclude` leaves out what the league's scoring leaves out.
 */
export async function playerGamesByDay(
  db: HostedDb,
  playerIds: string[],
  fromDate: string,
  toDate: string,
  exclude?: GameExclusion | null,
): Promise<Map<string, Map<string, Set<string>>>> {
  const out = new Map<string, Map<string, Set<string>>>();
  for (const batch of chunk(playerIds, 500)) {
    const rows = await db
      .select({ playerId: hostedScoringEvents.playerId, gameDate: hostedScoringEvents.gameDate, gamePk: hostedScoringEvents.gamePk })
      .from(ledgerRows())
      .where(and(
        inArray(hostedScoringEvents.playerId, batch),
        gte(hostedScoringEvents.gameDate, fromDate),
        lte(hostedScoringEvents.gameDate, toDate),
        ...exclusionWhere(exclude),
      ))
      .groupBy(hostedScoringEvents.playerId, hostedScoringEvents.gameDate, hostedScoringEvents.gamePk);
    for (const r of rows) {
      const date = String(r.gameDate).slice(0, 10);
      const byDay = out.get(r.playerId) ?? out.set(r.playerId, new Map()).get(r.playerId)!;
      (byDay.get(date) ?? byDay.set(date, new Set()).get(date)!).add(r.gamePk != null ? String(r.gamePk) : date);
    }
  }
  return out;
}

/**
 * Ledger coverage per date (ledger gap check, Oct 9 2026): the game ids that have at least one stat row on each
 * date of the range, and the row count per date. Reads one grouped row per game.
 */
export async function ledgerGamesByDate(
  db: HostedDb,
  fromDate: string,
  toDate: string,
): Promise<Map<string, { gamePks: Set<number>; rows: number }>> {
  const rows = await db
    .select({
      gameDate: hostedScoringEvents.gameDate,
      gamePk: hostedScoringEvents.gamePk,
      n: sql<string>`count(*)`,
    })
    .from(ledgerRows())
    .where(and(gte(hostedScoringEvents.gameDate, fromDate), lte(hostedScoringEvents.gameDate, toDate), demoCutWhere()))
    .groupBy(hostedScoringEvents.gameDate, hostedScoringEvents.gamePk);
  const out = new Map<string, { gamePks: Set<number>; rows: number }>();
  for (const r of rows) {
    const date = String(r.gameDate).slice(0, 10);
    const day = out.get(date) ?? { gamePks: new Set<number>(), rows: 0 };
    if (r.gamePk != null) day.gamePks.add(Number(r.gamePk));
    day.rows += Number(r.n);
    out.set(date, day);
  }
  return out;
}

/** Roster totals: sum the players each franchise had in its lineup. Lineup
 *  linkage arrives with task #19; until then callers pass explicit player
 *  lists per franchise. */
export async function franchiseTotals(
  db: HostedDb,
  lineups: { franchiseId: string; playerIds: string[] }[],
  fromDate: string,
  toDate: string,
  exclude?: GameExclusion | null,
): Promise<Map<string, StatLine>> {
  const allPlayers = Array.from(new Set(lineups.flatMap((l) => l.playerIds)));
  const perPlayer = await playerTotals(db, allPlayers, fromDate, toDate, exclude);
  const out = new Map<string, StatLine>();
  for (const l of lineups) {
    out.set(l.franchiseId, sumStatLines(l.playerIds.map((p) => perPlayer.get(p) ?? {})));
  }
  return out;
}
