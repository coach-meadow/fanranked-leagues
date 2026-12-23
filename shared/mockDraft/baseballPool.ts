/**
 * The baseball redraft Mock Draft Machine's pool, pure (moved from client/src/lib/baseballMockDraftPool.ts so the app's
 * mock drafts build the same pool on the server): the baseball ADP board (/api/baseball/adp, server/baseball/
 * adpService.ts) joined to the season-long consensus (getPlayersWithRankings("season_long")), with every player's full
 * position list. The website's hook and server/mobile/appMocks.ts both call buildBaseballPool, then the ADP source
 * (adpSource.ts) and the engine's sigma cap.
 */
import type { PlayerWithRankings } from "../schema";
import { normBaseballPositions, type AdpSource, type PoolPlayer } from "./types";
import { applyAdpSource, type FanrankedAdpBoard } from "./adpSource";
import { capPoolSigma } from "./engine";
import { effectiveAdpSource } from "./frankBoard";

export interface BaseballAdpApiPlayer {
  playerId: string;
  name: string;
  team: string | null;
  positions: string[];
  adp: number;
  adpStdev: number | null;
  sources: string[];
  /** Each counted feed's own ADP, by feed name. */
  bySite?: Record<string, number>;
}

export interface BaseballAdpApiBoard {
  players: BaseballAdpApiPlayer[];
  asOf: Record<string, string>;
  generatedAt: string;
}

/** σ fallback when NFBC's spread is missing: the consensus disagreement
 *  range plays the same role (how differently the market prices him). */
function stdevFromRange(p: PlayerWithRankings): number | null {
  const range = p.rankRange as { min: number; max: number } | null | undefined;
  if (!range || range.max <= range.min) return null;
  return Math.round(((range.max - range.min) / 4) * 100) / 100;
}

/** `include`: players to add from the consensus list even without a rank
 *  (the Frank board adds every player Frank values). */
export function buildBaseballPool(
  adp: BaseballAdpApiPlayer[],
  consensus: PlayerWithRankings[],
  include?: ReadonlySet<string>,
): PoolPlayer[] {
  const pool: PoolPlayer[] = [];
  const seen = new Set<string>();
  const consensusById = new Map(consensus.map((p) => [p.id, p]));

  for (const row of adp) {
    const positions = normBaseballPositions(row.positions);
    if (!positions.length) continue;
    if (seen.has(row.playerId)) continue;
    seen.add(row.playerId);
    const joined = consensusById.get(row.playerId);
    pool.push({
      id: row.playerId,
      name: row.name,
      position: positions[0],
      positions,
      team: row.team,
      bye: null,
      adp: row.adp,
      adpStdev: row.adpStdev ?? (joined ? stdevFromRange(joined) : null),
      consensusRank: joined?.consensusRank ?? null,
      marketRank: null,
    });
  }

  // Consensus-ranked players the ADP sample missed — late-round depth.
  for (const p of consensus) {
    if ((p.consensusRank == null && !include?.has(p.id)) || seen.has(p.id)) continue;
    const positions = normBaseballPositions(p.positions as string[] | null);
    if (!positions.length) continue;
    seen.add(p.id);
    pool.push({
      id: p.id,
      name: p.name,
      position: positions[0],
      positions,
      team: p.team ?? null,
      bye: null,
      adp: null,
      adpStdev: stdevFromRange(p),
      consensusRank: p.consensusRank ?? null,
      marketRank: null,
    });
  }

  return pool;
}

/** What the redraft pool is assembled from: the ADP board, the season-long consensus, and what the chosen source needs. */
export interface BaseballPoolInputs {
  adpBoard: BaseballAdpApiBoard;
  consensus: PlayerWithRankings[];
  /** The source the setup picked; `effectiveAdpSource` may stand Frank's values in for it. */
  picked: AdpSource;
  teams: number;
  /** FanRanked's own redraft ADP (GET /api/baseball/fanranked-adp?mode=redraft), when the source is fanranked. */
  fanranked: FanrankedAdpBoard | null;
  /** Frank's dollars and season for the room's shape (POST /api/projections/player-values). */
  frank: { dollars: ReadonlyMap<string, number>; season: number | null } | null;
}

/** The source the room uses: the one picked, or `frank` while no ADP covers Frank's season (frankBoard.ts). */
export function baseballPoolSource(x: Pick<BaseballPoolInputs, "adpBoard" | "picked" | "frank">): AdpSource {
  return effectiveAdpSource(x.picked, x.adpBoard.asOf, { season: x.frank?.season ?? null, valued: x.frank?.dollars.size ?? 0 });
}

/**
 * The redraft room's pool: the joined board, priced by the source in use, with every player's spread capped on the rank
 * the bots center him on (engine.capPoolSigma: NFBC's min-max spread and the consensus source both broke that scale).
 * The Frank board adds every player Frank values.
 */
export function assembleBaseballPool(x: BaseballPoolInputs): { pool: PoolPlayer[]; source: AdpSource } {
  const source = baseballPoolSource(x);
  const frankDollars = source === "frank" ? x.frank!.dollars : null;
  const include = frankDollars ? new Set(frankDollars.keys()) : undefined;
  const sourced = applyAdpSource(buildBaseballPool(x.adpBoard.players, x.consensus, include), source, {
    teams: x.teams,
    fanranked: x.fanranked ?? null,
    frankDollars,
  });
  return { pool: capPoolSigma(sourced, "redraft", "baseball"), source };
}
