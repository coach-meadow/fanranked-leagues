/**
 * The projections Optimize Lineup reads (server/hosted/lineupOptimizer.ts): each player's line from Frank's latest
 * rest-of-season run, cut to the lineup's days by his club's games and announced probable starts, exactly as the My Team
 * page's projected periods cut it (fun/playersProjected.ts projectedTeamWindow). Its own module so the route tests can
 * stand in for the projection read without a run in the test database.
 */
import { getValueLines, preseasonReady } from "./frankValues";
import type { StatLine } from "@shared/hosted/scoringFormats";
import { projectedNextSeason, projectedTeamWindow } from "./fun/playersProjected";

export interface OptimizerProjections {
  /** False off-season or when the daily run is stale. */
  available: boolean;
  /** Each player's projected line over the window, in ledger keys; absent when he has no game or start in it. */
  lines: Map<string, StatLine>;
  /** The players the run projects at all. */
  projectedIds: Set<string>;
}

export async function optimizerProjections(
  db: any,
  opts: { today: string; window: { from: string; to: string }; players: { id: string; team: string | null; mlbamId: number | string | null }[] },
): Promise<OptimizerProjections> {
  const pw = await projectedTeamWindow(db, { today: opts.today, period: "today", window: opts.window, players: opts.players }, (s) => getValueLines(s, "ros", "season"));
  return { available: pw.available, lines: pw.lines, projectedIds: pw.projectedIds ?? new Set(pw.lines.keys()) };
}

/**
 * Each player's whole-season line, for the lineup a team is seated in when its draft ends: Frank's rest-of-season run, whole, while it is current for the league's season; else his preseason
 * set for that season (a draft before Opening Day), the lines the off-season team page reads. Not available when Frank
 * has neither.
 */
export async function seasonLongProjections(
  db: any,
  opts: { today: string; season: number; players: { id: string; team: string | null; mlbamId: number | string | null }[] },
): Promise<OptimizerProjections> {
  if (Number(opts.today.slice(0, 4)) === opts.season) {
    const ros = await projectedTeamWindow(db, { today: opts.today, period: "ros", players: opts.players }, (s) => getValueLines(s, "ros", "season"));
    if (ros.available) return { available: true, lines: ros.lines, projectedIds: new Set(ros.lines.keys()) };
  }
  const pre = await projectedNextSeason(opts.players.map((p) => p.id), opts.season, async (s) => ((await preseasonReady(s)) ? getValueLines(s, "preseason", "season") : null));
  return { available: pre.available, lines: pre.lines, projectedIds: new Set(pre.lines.keys()) };
}
