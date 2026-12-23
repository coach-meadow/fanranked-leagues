/**
 * The Team tab's Statcast view: each roster row's Baseball Savant season to date and his league percentile under each value.
 * The values and percentiles come from server/lib/leagueDistributions.ts (seasonStatcastFor), the same tables, pool
 * and beatenPct math as the player card's bell curves and the stats table's percentile bands. Pure.
 *
 * Units: the tables store K % and BB % as fractions and the rest as they print (shared/playerStatsCard.ts), so the
 * two fractions are scaled to percents here, once, and the client prints every value as it arrives.
 */
import type { ViewCells } from "./teamViewCells";

/** How a value prints: a rate (".312"), to the tenth (30.9), or to the hundredth (2.94). */
export type StatcastFormat = "rate" | "tenth" | "hundredth";
export interface StatcastColumn { key: string; label: string; format: StatcastFormat; scale?: number }

export const STATCAST_COLUMNS: Record<"H" | "P", readonly StatcastColumn[]> = {
  H: [
    { key: "xba", label: "xBA", format: "rate" },
    { key: "xslg", label: "xSLG", format: "rate" },
    { key: "xwoba", label: "xwOBA", format: "rate" },
    { key: "barrelPct", label: "Barrel %", format: "tenth" },
    { key: "hardHitPct", label: "Hard Hit %", format: "tenth" },
    { key: "exitVelocity", label: "Avg EV", format: "tenth" },
    { key: "kPct", label: "K %", format: "tenth", scale: 100 },
    { key: "bbPct", label: "BB %", format: "tenth", scale: 100 },
    { key: "whiffPct", label: "Whiff %", format: "tenth" },
    { key: "sprintSpeed", label: "Sprint", format: "tenth" },
  ],
  P: [
    { key: "xera", label: "xERA", format: "hundredth" },
    { key: "xwoba", label: "xwOBA", format: "rate" },
    { key: "kPct", label: "K %", format: "tenth", scale: 100 },
    { key: "bbPct", label: "BB %", format: "tenth", scale: 100 },
    { key: "whiffPct", label: "Whiff %", format: "tenth" },
    // Batted balls against: stored once migration 0117 adds the columns and the Savant ingestor next runs.
    { key: "barrelPct", label: "Barrel %", format: "tenth" },
    { key: "hardHitPct", label: "Hard Hit %", format: "tenth" },
    { key: "avgFastballVelocity", label: "FB Velo", format: "tenth" },
  ],
};

/** How each stat key prints, for the cell (one format per key on both sides). */
export const STATCAST_FORMAT: Readonly<Record<string, StatcastFormat>> = Object.fromEntries(
  [...STATCAST_COLUMNS.H, ...STATCAST_COLUMNS.P].map((c) => [c.key, c.format]),
);

/** The view's two choices: the values with a percentile bar under each, or the percentiles themselves. */
export type StatcastOpt = "val" | "pct";
export const parseStatcastOpt = (opt: string | null | undefined): StatcastOpt => (opt === "pct" ? "pct" : "val");

/**
 * One row's cells. Values: `{ v, p }`, the value in print units and his percentile (null under the percentile
 * sample, BAND_MIN_SAMPLE). Percentiles: `{ p }` alone. No value (or, for Percentiles, no percentile) is a dash.
 */
export function statcastCells(
  side: "H" | "P",
  values: Readonly<Record<string, number | null | undefined>>,
  pct: Readonly<Record<string, number | null | undefined>>,
  opt: StatcastOpt,
): ViewCells {
  const out: ViewCells = {};
  for (const c of STATCAST_COLUMNS[side]) {
    const raw = values[c.key];
    const p = pct[c.key];
    const pv = typeof p === "number" && Number.isFinite(p) ? p : null;
    if (opt === "pct") { out[c.key] = pv == null ? null : { p: pv }; continue; }
    // Four places is past anything a cell prints, and keeps a float's tail out of the payload.
    out[c.key] = typeof raw === "number" && Number.isFinite(raw) ? { v: Math.round(raw * (c.scale ?? 1) * 1e4) / 1e4, p: pv } : null;
  }
  return out;
}
