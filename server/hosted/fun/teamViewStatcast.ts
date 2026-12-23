/**
 * The Team tab's Statcast view on the server (Team Page Views wave C, Oct 30 2026): each roster row's Baseball Savant
 * season to date (the season of the date on view) and his league percentile in each stat, from the league
 * distributions owner (server/lib/leagueDistributions.ts seasonStatcastFor). The cells are laid out by
 * shared/hosted/teamViewStatcast.ts.
 */
import { parseStatcastOpt, statcastCells } from "@shared/hosted/teamViewStatcast";
import type { ViewCells } from "@shared/hosted/teamViewCells";
import { seasonStatcastFor, type SeasonStatcast, type DistributionKind } from "../../lib/leagueDistributions";
import type { CellViewInput, CellViewResult } from "./teamViewCells";

export interface StatcastDeps { seasonStatcast: (kind: DistributionKind, season: number, ids: string[]) => Promise<Map<string, SeasonStatcast>> }
const defaultDeps: StatcastDeps = { seasonStatcast: seasonStatcastFor };

export async function statcastView(input: CellViewInput, deps: StatcastDeps = defaultDeps): Promise<CellViewResult> {
  const season = input.window.season;
  const opt = parseStatcastOpt(input.opt);
  const ids = (pitcher: boolean) => input.rows.filter((r) => r.pitcher === pitcher).map((r) => r.playerId);
  const [h, p] = await Promise.all([deps.seasonStatcast("hitter", season, ids(false)), deps.seasonStatcast("pitcher", season, ids(true))]);
  const rows = new Map<string, ViewCells>();
  for (const r of input.rows) {
    const sc = (r.pitcher ? p : h).get(r.playerId);
    if (sc) rows.set(r.playerId, statcastCells(r.pitcher ? "P" : "H", sc.values, sc.pct, opt));
  }
  return { rows, totals: { hitters: null, pitchers: null }, meta: { season } };
}
