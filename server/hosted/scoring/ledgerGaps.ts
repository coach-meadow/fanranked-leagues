/**
 * Ledger gap check. The stat ledger silently missed all of 2026-07-20: the only day of the season with
 * final MLB games and no ledger rows. Every hosted score, matchup and the My Team totals read the ledger, so a
 * missing day changes results without anyone noticing, and the sync's correction sweep only reaches seven days back.
 *
 * findLedgerGaps (pure): every final game on the mirrored schedule must have at least one ledger row. A day with
 * final games and no ledger rows at all is a whole-day gap; a day missing some games is a partial gap.
 * checkLedgerGaps (I/O): runs the check over the recent days. The job in server/jobs/hostedLedgerGaps.jobs.ts logs a
 * gap loudly and alerts the operator; the fix is server/scripts/backfillLedgerDay.ts for each gap date.
 */
import { clockNow } from "../../lib/clock";
import { etDate } from "../../../shared/hosted/etTime";
import { gamesBetween, isFinalStatus } from "../fun/daySchedule";
import { ledgerGamesByDate } from "./ledger";
import type { HostedDb } from "../core/db";

export interface LedgerGap {
  date: string;
  /** Final games on the schedule that day. */
  finalGames: number;
  /** Final games with no ledger row anywhere in the checked window. */
  missingGamePks: number[];
  /** Ledger rows dated that day. */
  ledgerRows: number;
  /** True when the day has final games and no ledger rows at all. */
  whole: boolean;
}

/**
 * Days whose final games are missing from the ledger. A game counts as present when its game id has a ledger row on
 * any date of the window (a suspended game finished on a later date keeps one id), so only real holes are reported.
 */
export function findLedgerGaps(
  games: { gamePk: number; gameDate: string; status: string }[],
  coverage: Map<string, { gamePks: Set<number>; rows: number }>,
): LedgerGap[] {
  const present = new Set<number>();
  for (const day of Array.from(coverage.values())) for (const pk of Array.from(day.gamePks)) present.add(pk);
  const finalsByDay = new Map<string, number[]>();
  for (const g of games) {
    if (!isFinalStatus(String(g.status ?? ""))) continue;
    const date = String(g.gameDate).slice(0, 10);
    const list = finalsByDay.get(date) ?? [];
    if (!list.includes(Number(g.gamePk))) list.push(Number(g.gamePk));
    finalsByDay.set(date, list);
  }
  const out: LedgerGap[] = [];
  for (const date of Array.from(finalsByDay.keys()).sort()) {
    const finals = finalsByDay.get(date)!;
    const missing = finals.filter((pk) => !present.has(pk)).sort((a, b) => a - b);
    if (missing.length === 0) continue;
    const rows = coverage.get(date)?.rows ?? 0;
    out.push({ date, finalGames: finals.length, missingGamePks: missing, ledgerRows: rows, whole: rows === 0 });
  }
  return out;
}

/** The operator alert for a list of gaps: one line per day and the command that fixes it. */
export function ledgerGapAlert(gaps: LedgerGap[]): { subject: string; body: string } {
  const whole = gaps.filter((g) => g.whole).length;
  const subject = gaps.length === 1
    ? `Stat ledger is missing ${gaps[0].whole ? "all of" : "games on"} ${gaps[0].date}`
    : `Stat ledger is missing games on ${gaps.length} days${whole ? ` (${whole} whole day${whole === 1 ? "" : "s"})` : ""}`;
  const lines = gaps.map((g) => `${g.date}: ${g.missingGamePks.length} of ${g.finalGames} final game${g.finalGames === 1 ? "" : "s"} missing${g.whole ? " (no ledger rows at all)" : ""}; game ids ${g.missingGamePks.slice(0, 20).join(", ")}${g.missingGamePks.length > 20 ? " and more" : ""}`);
  const fix = gaps.map((g) => `npx tsx --env-file=.env server/scripts/backfillLedgerDay.ts --date ${g.date}`);
  const body = [
    "Hosted scores, matchups and team totals read the stat ledger, so these days count nothing for the games below.",
    ...lines,
    "",
    "Dry run the backfill for each day (add --apply to write), then dry run server/scripts/rescoreAfterBackfill.ts --date <day>:",
    ...fix,
  ].join("\n");
  return { subject, body };
}

export const LEDGER_GAP_LOOKBACK_DAYS = 14;

/**
 * Check the last `lookbackDays` finished days (yesterday back) for final games the ledger is missing. The stat sync
 * runs whenever MLB games are played, league or no league, so the check does too; it stands down
 * only when the schedule mirror has no game in the window (the off-season).
 */
export async function checkLedgerGaps(db: HostedDb, opts: { nowMs?: number; lookbackDays?: number } = {}): Promise<{ from: string; to: string; skipped?: "no_mlb_games"; gaps: LedgerGap[] }> {
  const nowMs = opts.nowMs ?? clockNow();
  const to = etDate(nowMs, -1);
  const from = etDate(nowMs, -Math.max(1, opts.lookbackDays ?? LEDGER_GAP_LOOKBACK_DAYS));
  const games = await gamesBetween(db, from, to);
  if (games.length === 0) return { from, to, skipped: "no_mlb_games", gaps: [] };
  return { from, to, gaps: findLedgerGaps(games as any[], await ledgerGamesByDate(db, from, to)) };
}
