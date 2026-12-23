/**
 * The Team tab's Ownership view on the server (Team Page Views wave C, Oct 30 2026): the daily ownership archive for
 * the roster (history.storage getOwnershipDaily) around the date on view, folded into each row's cells by
 * shared/hosted/teamViewOwnership.ts.
 */
import { OWNERSHIP_SOURCE_KEYS, type OwnershipPlatform } from "@shared/constants/providers";
import { shiftIsoDay } from "@shared/hosted/etTime";
import { OWN_FRESH_DAYS, OWN_MOVE_TOL, ownershipCells, type OwnershipSeries } from "@shared/hosted/teamViewOwnership";
import type { ViewCells } from "@shared/hosted/teamViewCells";
import { getOwnershipDaily, type OwnershipDay } from "../../storage/ownershipDaily.storage";
import type { CellViewInput, CellViewResult } from "./teamViewCells";

export interface OwnershipDeps { daily: (ids: string[], from: string, to: string) => Promise<OwnershipDay[]> }
const defaultDeps: OwnershipDeps = { daily: getOwnershipDaily };

/** Far enough back for the 30-day comparison from a capture up to OWN_FRESH_DAYS before the date. */
const LOOKBACK_DAYS = 30 + OWN_MOVE_TOL[30] + OWN_FRESH_DAYS;

export async function ownershipView(input: CellViewInput, deps: OwnershipDeps = defaultDeps): Promise<CellViewResult> {
  const asOf = input.window.to;
  const days = await deps.daily(input.rows.map((r) => r.playerId), shiftIsoDay(asOf, -LOOKBACK_DAYS), asOf);
  const series = new Map<string, { owned: Partial<Record<OwnershipPlatform, Map<string, number>>>; espnStarted: Map<string, number> }>();
  for (const d of days) {
    const platform = OWNERSHIP_SOURCE_KEYS[d.sourceName];
    if (!platform) continue;
    const s = series.get(d.playerId) ?? { owned: {}, espnStarted: new Map<string, number>() };
    if (d.percentOwned != null) (s.owned[platform] ??= new Map()).set(d.day, d.percentOwned);
    if (platform === "espn" && d.percentStarted != null) s.espnStarted.set(d.day, d.percentStarted);
    series.set(d.playerId, s);
  }
  const rows = new Map<string, ViewCells>();
  let latest: string | null = null;
  for (const r of input.rows) {
    const s = series.get(r.playerId);
    const out = s ? ownershipCells(s as OwnershipSeries, asOf) : null;
    if (!out) continue;
    rows.set(r.playerId, out.cells);
    if (out.day && (!latest || out.day > latest)) latest = out.day;
  }
  return { rows, totals: { hitters: null, pitchers: null }, meta: { asOf: latest } };
}
