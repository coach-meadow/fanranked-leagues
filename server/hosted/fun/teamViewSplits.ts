/**
 * The Team tab's Splits view on the server (Team Page Views wave B, Oct 30 2026): each roster row's season line in
 * the chosen split (against lefties, against righties, home, away), from MLB's statSplits (server/lib/hitterSplits.ts
 * getSplitLines, cached per ET day). shared/hosted/teamViewSplits.ts turns a line into the row's cells.
 */
import { getSplitLines, type SplitLines } from "../../lib/hitterSplits";
import { parseSplitOpt, splitCells } from "@shared/hosted/teamViewSplits";
import type { ViewCells } from "@shared/hosted/teamViewCells";
import type { CellViewInput, CellViewResult } from "./teamViewCells";

export interface SplitsDeps { lines: (mlbamIds: number[], season: number) => Promise<Map<number, SplitLines>> }
const defaultDeps: SplitsDeps = { lines: (ids, season) => getSplitLines(ids, season) };

export async function splitsView(input: CellViewInput, deps: SplitsDeps = defaultDeps): Promise<CellViewResult> {
  const opt = parseSplitOpt(input.opt);
  // The season of the date on view: a September date reads that September's splits.
  const season = Number(input.window.to.slice(0, 4));
  const ids = input.rows.map((r) => r.mlbamId).filter((id): id is number => id != null);
  const lines = ids.length ? await deps.lines(ids, season) : new Map<number, SplitLines>();
  const rows = new Map<string, ViewCells>();
  for (const r of input.rows) {
    const l = r.mlbamId != null ? lines.get(r.mlbamId) : undefined;
    // The league's own categories for the row's side.
    const cells = splitCells((r.pitcher ? l?.pitching : l?.hitting)?.[opt], r.pitcher, opt, r.pitcher ? input.pitCats : input.hitCats, input.ctx);
    if (cells) rows.set(r.playerId, cells);
  }
  return { rows, totals: { hitters: null, pitchers: null }, meta: { season, opt } };
}
