/**
 * A player's MLB season as FanRanked's own box score ledger holds it (every game's box score, summed): the line the
 * player card's season categories read. Pure; safe for client and server.
 */
import { STAT_CATALOG, isStatAvailable } from "./statCatalog";
import type { StatLine } from "./scoringFormats";

/** One season's regular-season box score line, and the ledger keys that season's games were never recorded with. */
export interface SeasonBox {
  season: number;
  /** Summed box score stats, by ledger key (OUTS, ER, QS, CG, GS, H_P, ...). */
  line: StatLine;
  /** Keys the ingest did not record for this season (the extended box score before LEDGER_EXTENDED_FROM_SEASON). */
  unknown: string[];
}

/**
 * First season whose games the ledger holds with the extended box score. The ingest records it from
 * EXTENDED_BOX_FROM_SEASON (2027); the 2026 games were filled in by backfillLedgerStat.ts --extended.
 * Leagues still offer those stats only from 2027 (isStatAvailable).
 */
export const LEDGER_EXTENDED_FROM_SEASON = 2026;

/** The box score keys the ledger does not hold for games of `season`. */
export function unrecordedKeys(season: number): string[] {
  if (season >= LEDGER_EXTENDED_FROM_SEASON) return [];
  return STAT_CATALOG.filter((s) => s.source === "feed" && !isStatAvailable(s.key, season)).map((s) => s.key);
}

/** Whether the line holds any game for the side: outs or batters faced for a pitcher, plate appearances or at-bats for a hitter. */
export function boxHasSide(line: StatLine | null | undefined, pitcher: boolean): boolean {
  if (!line) return false;
  const n = (k: string) => Number(line[k] ?? 0);
  return pitcher ? n("OUTS") > 0 || n("TBF") > 0 || n("G_P") > 0 : n("PA") > 0 || n("AB") > 0;
}
