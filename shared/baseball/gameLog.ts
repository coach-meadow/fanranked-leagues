/**
 * The player page Game Log's numbers: which games a range shows (Last 10,
 * Last 30, Season, or a From / To span of dates inside the season), the Total row that sums them, and each game's
 * own rates. Pure. Totals sum the counting stats and derive every rate from the sums through the scoring owner
 * (derivedStat over the ledger line), so OBP counts SF and HBP and innings add up in thirds.
 */
import { fmt } from "../playerStatsCard";
import { derivedStat } from "../hosted/scoringFormats";
import { hitterLedgerLine, pitcherLedgerLine } from "../hosted/ledgerLines";
import { GAME_LOG_RANGES } from "./playerPage";

export type GameLogGroup = "hitting" | "pitching";
export type GameLogRange = "last10" | "last30" | "season" | "dates";

/** A game as the totals read it: the box line in the value-line keys (ab, hits ... ip, er ...). */
export interface GameLogStatsRow {
  stats: Record<string, number>;
}

/** The games' box lines summed, key by key, in the value-line keys (innings as decimal thirds, so they add up). */
export function gameLogSum(rows: readonly GameLogStatsRow[]): Record<string, number> {
  const sum: Record<string, number> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.stats)) sum[k] = (sum[k] ?? 0) + v;
  return sum;
}

/** Counting stats summed over rows, plus the side's rates: hitters avg obp slg ops; pitchers ip (exact thirds), outs, era whip k9. */
export function gameLogTotals(rows: readonly GameLogStatsRow[], group: GameLogGroup): Record<string, number | null> {
  const sum = gameLogSum(rows);
  if (group === "hitting") {
    const line = hitterLedgerLine(sum);
    const rates = { avg: derivedStat("AVG", line), obp: derivedStat("OBP", line), slg: derivedStat("SLG", line), ops: derivedStat("OPS", line) };
    return { games: rows.length, ...sum, ...rates };
  }
  const line = pitcherLedgerLine(sum);
  // Summed innings arrive in thirds; keep them exact via outs.
  return { games: rows.length, ...sum, ip: line.OUTS / 3, outs: line.OUTS, era: derivedStat("ERA", line), whip: derivedStat("WHIP", line), k9: derivedStat("K9", line) };
}

/** A From / To span of ISO dates; either end open (null) runs to the season's first or last game. */
export interface DateSpan {
  from: string | null;
  to: string | null;
}

/** The span with its ends in order: dates picked backwards are swapped. */
export function orderedSpan(span: DateSpan): DateSpan {
  return span.from && span.to && span.from > span.to ? { from: span.to, to: span.from } : span;
}

export interface GameLogView<R extends GameLogStatsRow> {
  /** The games the range shows, newest first, each with its own totals (that game alone, rates included). */
  games: { game: R; line: Record<string, number | null> }[];
  /** The Total row: the shown games summed. */
  total: Record<string, number | null>;
  /** The season's first and last game dates (the date inputs' limits); null when the season has no games. */
  season: { first: string; last: string } | null;
  /** The ends of the shown span for the Dates range (an open end reads as the season's first or last game). */
  span: { from: string; to: string } | null;
}

/**
 * What the Game Log shows for one season. `rows` are the season's games newest first (as GET
 * /api/players/:id/game-log sends them); `dates` is read only for the Dates range.
 */
export function gameLogView<R extends GameLogStatsRow & { date: string }>(
  rows: readonly R[],
  group: GameLogGroup,
  range: GameLogRange,
  dates: DateSpan = { from: null, to: null },
): GameLogView<R> {
  const season = rows.length ? { first: rows[rows.length - 1].date, last: rows[0].date } : null;
  let shown: readonly R[];
  let span: GameLogView<R>["span"] = null;
  if (range === "dates") {
    const { from, to } = orderedSpan(dates);
    shown = rows.filter((g) => (!from || g.date >= from) && (!to || g.date <= to));
    span = season ? { from: from ?? season.first, to: to ?? season.last } : null;
  } else {
    shown = range === "season" ? rows : rows.slice(0, GAME_LOG_RANGES[range]);
  }
  return {
    games: shown.map((game) => ({ game, line: gameLogTotals([game], group) })),
    total: gameLogTotals(shown, group),
    season,
    span,
  };
}

/** His club's record in the games shown ("5-5"): wins and losses, a game with no result counted in neither. */
export function gameLogRecord(games: readonly { game: { won?: boolean | null } }[]): string {
  let w = 0, l = 0;
  for (const { game } of games) { if (game.won === true) w++; else if (game.won === false) l++; }
  return `${w}-${l}`;
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** One calendar month of a season's games: `key` "2026-04", `label` "April". */
export interface GameLogMonth<R> { key: string; label: string; games: R[] }

/**
 * A season's games by calendar month, in the order the rows come (newest first in, newest month first out); each
 * month keeps its games in that order. A row whose date is not an ISO day is left out.
 */
export function gameLogMonths<R extends { date: string }>(rows: readonly R[]): GameLogMonth<R>[] {
  const months: GameLogMonth<R>[] = [];
  const byKey = new Map<string, GameLogMonth<R>>();
  for (const r of rows) {
    const m = /^(\d{4})-(\d{2})-\d{2}/.exec(r.date);
    const label = m ? MONTH_NAMES[Number(m[2]) - 1] : undefined;
    if (!m || !label) continue;
    const key = `${m[1]}-${m[2]}`;
    let month = byKey.get(key);
    if (!month) { month = { key, label, games: [] }; byKey.set(key, month); months.push(month); }
    month.games.push(r);
  }
  return months;
}

const plural = (n: number | null | undefined, word: string): string | null => (n ? (n > 1 ? `${n} ${word}` : word) : null);

/** One game in a line: "2-4, R, HR, 2 RBI", or "6.1 IP, W, 7 K, 2 ER, 5 H, 1 BB". */
export function gameWords(g: GameLogStatsRow, group: GameLogGroup): string {
  const s = g.stats;
  const parts = group === "hitting"
    ? [`${s.hits ?? 0}-${s.ab ?? 0}`, plural(s.runs, "R"), plural(s.doubles, "2B"), plural(s.triples, "3B"), plural(s.hr, "HR"), plural(s.rbi, "RBI"), plural(s.sb, "SB")]
    : [`${fmt.ip(s.ip ?? 0)} IP`, plural(s.wins, "W"), plural(s.losses, "L"), plural(s.saves, "SV"), plural(s.holds, "HLD"), `${s.so ?? 0} K`, `${s.er ?? 0} ER`, `${s.h ?? 0} H`, `${s.bb ?? 0} BB`];
  return parts.filter(Boolean).join(", ");
}

/** A month in two numbers: ".301, 5 HR" for a hitter, "2.70, 31 K" for a pitcher; empty with no games. */
export function monthWords(rows: readonly GameLogStatsRow[], group: GameLogGroup): string {
  if (!rows.length) return "";
  const t = gameLogTotals(rows, group);
  return group === "hitting" ? `${fmt.a3(t.avg)}, ${t.hr ?? 0} HR` : `${fmt.f2(t.era)}, ${t.so ?? 0} K`;
}
