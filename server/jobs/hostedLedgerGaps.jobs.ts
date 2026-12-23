/**
 * Ledger gap check: every morning at 12:15 UTC (8:15 AM ET in summer), after the late West Coast games
 * and the overnight sync, check that every final MLB game of the last two weeks has rows in the hosted stat ledger.
 * 2026-07-20 went missing in full and nothing noticed for three months. A gap logs loudly and alerts the operator
 * (text and email through alertOps) with the backfill command; the run itself never writes.
 */
import { db } from "../db";
import { alertOps } from "../lib/opsAlert";
import { registerJob } from "./registry";

export function registerHostedLedgerGapJobs(): void {
  registerJob({
    name: "hosted-ledger-gaps",
    cron: "15 12 * * *",
    timeoutMs: 5 * 60 * 1000,
    // Safe to run twice a day: it only reads, and alertOps sends one alert key at most once per half hour.
    catchUp: true,
    run: async () => {
      const { checkLedgerGaps, ledgerGapAlert } = await import("../hosted/scoring/ledgerGaps");
      const r = await checkLedgerGaps(db as any);
      if (r.skipped) { console.log(`[ledger-gaps] ${r.from} to ${r.to}: skipped (${r.skipped})`); return r; }
      if (r.gaps.length === 0) { console.log(`[ledger-gaps] ${r.from} to ${r.to}: every final game is in the ledger`); return r; }
      const alert = ledgerGapAlert(r.gaps);
      console.error(`[ledger-gaps] GAP ${alert.subject}\n${alert.body}`);
      await alertOps(`ledger-gaps:${r.gaps.map((g) => g.date).join(",")}`, alert.subject, alert.body).catch(() => undefined);
      return r;
    },
  });
}
