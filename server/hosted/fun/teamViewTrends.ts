/**
 * The Team tab's Trends view on the server (Team Page Views wave B, Oct 30 2026): each roster row's metrics over the
 * window against his season, and his Recent Form sparkline. The lines are the player pool's value lines the range
 * rows read (same loaders, same cache entries); the sparkline reads his MLB game log (server/lib/playerGameLog.ts).
 * shared/hosted/teamViewTrends.ts owns the metrics, the Game Score and the colors.
 */
import { getGameLog } from "../../lib/playerGameLog";
import { getRangeValueLines, getValueLines } from "../frankValues";
import { CELL_KEY, type ViewCells } from "@shared/hosted/teamViewCells";
import { FORM_KEY, formFrom, hitterForm, pitcherForm, trendCells, type FormGame } from "@shared/hosted/teamViewTrends";
import type { CellViewInput, CellViewResult } from "./teamViewCells";

type Lines = { hitters: { playerId: string; stats: Record<string, unknown> }[]; pitchers: { playerId: string; stats: Record<string, unknown> }[] };

export interface TrendsDeps {
  windowLines: (season: number, from: string, to: string) => Promise<Lines>;
  seasonLines: (season: number) => Promise<Lines>;
  gameLog: (season: number, mlbamId: number, group: "hitting" | "pitching") => Promise<FormGame[]>;
}

const defaultDeps: TrendsDeps = {
  // The open gate team-day reads its range rows with, so this is the same cache entry.
  windowLines: (season, from, to) => getRangeValueLines(season, from, to, { gate: { pa: 0, ip: 0 } }),
  seasonLines: (season) => getValueLines(season, "display"),
  // A game log that fails to load leaves that row's sparkline a dash.
  gameLog: (season, id, group) => getGameLog(season, id, group).catch(() => []),
};

const byId = (lines: Lines, pitcher: boolean) => new Map((pitcher ? lines.pitchers : lines.hitters).map((l) => [l.playerId, l.stats] as const));

export async function trendsView(input: CellViewInput, deps: TrendsDeps = defaultDeps): Promise<CellViewResult> {
  const { season, from, to } = input.window;
  const [cur, base] = await Promise.all([deps.windowLines(season, from, to), deps.seasonLines(season)]);
  const curH = byId(cur, false), curP = byId(cur, true), baseH = byId(base, false), baseP = byId(base, true);
  const since = formFrom(to);
  const logs = await Promise.all(input.rows.map((r) => (r.mlbamId != null ? deps.gameLog(season, r.mlbamId, r.pitcher ? "pitching" : "hitting") : Promise.resolve([] as FormGame[]))));
  const rows = new Map<string, ViewCells>();
  input.rows.forEach((r, i) => {
    const c = (r.pitcher ? curP : curH).get(r.playerId), b = (r.pitcher ? baseP : baseH).get(r.playerId);
    const seasonOps = !r.pitcher && typeof b?.ops === "number" ? b.ops : null;
    const form = r.pitcher ? pitcherForm(logs[i], to) : hitterForm(logs[i], since, to, seasonOps);
    const cells: ViewCells = { [FORM_KEY]: form ? { ...form } : null, ...trendCells(c, b, r.pitcher) };
    if (input.points) cells[CELL_KEY.points] = r.points ?? null;
    rows.set(r.playerId, cells);
  });
  return { rows, totals: { hitters: null, pitchers: null }, meta: { season, since } };
}
