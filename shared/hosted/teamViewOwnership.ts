/**
 * The Team tab's Ownership view: each roster
 * row's rostered share on Yahoo, ESPN and Fantrax as of the date on view, their average, how it moved over 7 and 30
 * days, and ESPN's started share. Read from the daily ownership archive by server/hosted/fun/teamViewOwnership.ts;
 * the capture and movement rules are shared/ownershipTrend.ts, the Waiver Wire Radar's. Pure.
 */
import { OWNERSHIP_PLATFORMS, type OwnershipPlatform } from "../constants/providers";
import { captureAsOf, meanShare, shareMove, type DailyShare } from "../ownershipTrend";
import type { ViewCells } from "./teamViewCells";

/** The columns, keyed the way the cells are; never a category's key ("AVG"), so the strip never lands on one. */
export const OWN_KEY = { yahoo: "OWN_Y", espn: "OWN_E", fantrax: "OWN_F", average: "OWN_AVG", move7: "OWN_C7", move30: "OWN_C30", started: "OWN_ST" } as const;

/** A platform's latest capture counts for a date up to this many days after it (a missed scrape); older is none. */
export const OWN_FRESH_DAYS = 3;
/** How far either side of 7 and 30 days back the comparison capture may fall (the Radar's 7-day tolerance is 1). */
export const OWN_MOVE_TOL = { 7: 1, 30: 2 } as const;

/** One player's archive: each platform's share by day, and ESPN's started share by day. */
export interface OwnershipSeries { owned: Partial<Record<OwnershipPlatform, DailyShare>>; espnStarted?: DailyShare }

/** One row's cells as of `asOf` (YYYY-MM-DD), and the latest capture day they read (the dates beside the control). */
export function ownershipCells(series: OwnershipSeries, asOf: string): { cells: ViewCells; day: string | null } | null {
  const now: { platform: OwnershipPlatform; byDay: DailyShare; day: string; pct: number }[] = [];
  for (const platform of OWNERSHIP_PLATFORMS) {
    const byDay = series.owned[platform];
    const at = byDay ? captureAsOf(byDay, asOf, OWN_FRESH_DAYS) : null;
    if (byDay && at) now.push({ platform, byDay, ...at });
  }
  if (!now.length) return null;
  // The platforms report to the hundredth at most; the archive's float columns add a tail past it.
  const r2 = (x: number | null | undefined) => (x == null ? null : Math.round(x * 100) / 100);
  const pctOf = (p: OwnershipPlatform) => r2(now.find((n) => n.platform === p)?.pct);
  const espnDay = now.find((n) => n.platform === "espn")?.day ?? null;
  const started = espnDay ? r2(series.espnStarted?.get(espnDay)) : null;
  return {
    cells: {
      [OWN_KEY.yahoo]: pctOf("yahoo"),
      [OWN_KEY.espn]: pctOf("espn"),
      [OWN_KEY.fantrax]: pctOf("fantrax"),
      [OWN_KEY.average]: meanShare(now.map((n) => n.pct)),
      [OWN_KEY.move7]: shareMove(now, 7, OWN_MOVE_TOL[7]),
      [OWN_KEY.move30]: shareMove(now, 30, OWN_MOVE_TOL[30]),
      [OWN_KEY.started]: started,
    },
    day: now.map((n) => n.day).sort().pop() ?? null,
  };
}
