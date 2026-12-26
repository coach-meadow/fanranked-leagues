import { siteName, onNameChange } from "../../league-site/identity";
import type { AdpSource, DraftMode, DraftSport, PoolPlayer } from "./types";
import { expertConsensusAdp } from "./engine";
import { applyFrankBoard } from "./frankBoard";

/**
 * ADP source (Mock Draft v2 item 4, Pro): which board fills `PoolPlayer.adp`,
 * the number the bots sample around and the recap's "vs ADP" column reads.
 * The pool loaders build the pool exactly as before, then run it through
 * `applyAdpSource`; `DraftConfig.adpSource` records the choice so a saved
 * draft (which snapshots the pool) reproduces and the recap can say which
 * board it was.
 *
 * How each source maps (per page):
 *
 *   fanranked (default, Free)
 *     The board the room already uses, plus FanRanked's own ADP on top once it
 *     publishes: `GET /api/<sport>/fanranked-adp?mode=<mode>` averages HUMAN
 *     picks from finished Mock Draft Machine drafts over 14 days, normalized
 *     to a 12-team scale and gated behind a minimum sample (`published`).
 *     Where it is published, matched players take that number (rescaled to
 *     the room's team count); everyone else keeps the loader's ADP (football
 *     redraft: the FFC feed for the scoring/superflex format; baseball: the
 *     NFBC-first blend; startup: no ADP, consensus + market as today). While
 *     unpublished (today) this is byte-for-byte the pre-picker pool.
 *   ffc (football redraft, Pro)
 *     The FantasyFootballCalculator feed only, no FanRanked overlay.
 *   market (football, Pro)
 *     FantasyCalc trade-market rank as the price. Startup pools already
 *     carry `marketRank` (players and rookie picks on one scale), so
 *     `adp = marketRank`. Redraft pools do not, so the loader fetches
 *     `/api/football/market-values?format=1qb|superflex` and ranks the
 *     pool's players among themselves by market value.
 *   consensus (baseball, Pro)
 *     `adp = consensusRank`: the bots draft straight off the FanRanked
 *     expert board. A player with no consensus rank keeps his pool ADP
 *     (engine `expertConsensusAdp`), so a player the end-of-season lists
 *     dropped is still drafted near his ADP.
 *   frank (baseball, never picked)
 *     No ADP for the season Frank projects yet, so the loader prices the
 *     pool off Frank's projected value in place of whichever source was
 *     picked.
 *
 * `adpStdev` is left alone in every market source: it is the market's
 * observed disagreement about a player, which stays the right noise scale
 * whichever board sets the center. The frank board clears it (no market). Players a source does not cover keep `adp: null`
 * (the engine's blend renormalizes, exactly like consensus-only depth today).
 */

export interface FanrankedAdpBoard {
  mode: string;
  published: boolean;
  humanDrafts: number;
  neededDrafts: number;
  windowDays: number;
  values: { playerId: string; adp: number; timesDrafted: number }[];
}

export interface MarketValueRow {
  playerId: string;
  value: number;
  rank: number | null;
  label?: string | null;
}

export interface AdpSourceContext {
  /** Room size; FanRanked ADP is stored on a 12-team scale. */
  teams: number;
  /** `/api/<sport>/fanranked-adp` payload when the source is fanranked. */
  fanranked?: FanrankedAdpBoard | null;
  /** `/api/football/market-values` rows when the source is market and the
   *  pool has no marketRank of its own (football redraft). */
  market?: MarketValueRow[] | null;
  /** Frank dollars by player id when the source is frank. */
  frankDollars?: ReadonlyMap<string, number> | null;
}

/** Copy for the picker. Order = display order. */
export let ADP_SOURCE_COPY: Record<AdpSource, { label: string; blurb: string }> = {
  fanranked: { label: "ADP", blurb: `Real picks from ${siteName()} mock drafts. The live ADP feed fills the gaps until our sample is deep enough.` },
  ffc: { label: "FFC", blurb: "FantasyFootballCalculator ADP only." },
  market: { label: "Market Values", blurb: "Bots price players off FantasyCalc trade values." },
  consensus: { label: "Expert Consensus", blurb: "Bots draft straight off the consensus board." },
  frank: { label: "Projected Values", blurb: "No ADP for the season yet, so the bots draft off the projected values." },
}; onNameChange(() => { ADP_SOURCE_COPY = {
  fanranked: { label: "ADP", blurb: `Real picks from ${siteName()} mock drafts. The live ADP feed fills the gaps until our sample is deep enough.` },
  ffc: { label: "FFC", blurb: "FantasyFootballCalculator ADP only." },
  market: { label: "Market Values", blurb: "Bots price players off FantasyCalc trade values." },
  consensus: { label: "Expert Consensus", blurb: "Bots draft straight off the consensus board." },
  frank: { label: "Projected Values", blurb: "No ADP for the season yet, so the bots draft off the projected values." },
}; });

/** Which sources a page offers. The default (fanranked) is always first. */
export function adpSourceOptions(sport: DraftSport, mode: DraftMode): AdpSource[] {
  if (sport === "baseball") return ["fanranked", "consensus"];
  if (mode === "startup") return ["fanranked", "market"];
  if (mode === "rookie") return ["fanranked"];
  return ["fanranked", "ffc", "market"];
}

/** FanRanked ADP is normalized to 12 teams; put it back on the room's scale. */
export function rescaleAdp(adp12: number, teams: number): number {
  const t = teams > 0 ? teams : 12;
  return Math.round((((adp12 - 1) * t) / 12 + 1) * 10) / 10;
}

/** Rank the pool's players among themselves by market value (1 = most valuable). */
export function marketRankAmongPool(pool: readonly PoolPlayer[], market: readonly MarketValueRow[]): Map<string, number> {
  const ids = new Set(pool.map((p) => p.id));
  const rows = market
    .filter((m) => ids.has(m.playerId) && Number.isFinite(m.value))
    .sort((a, b) => b.value - a.value || (a.rank ?? 0) - (b.rank ?? 0) || a.playerId.localeCompare(b.playerId));
  const out = new Map<string, number>();
  rows.forEach((m, i) => {
    if (!out.has(m.playerId)) out.set(m.playerId, i + 1);
  });
  return out;
}

export function applyAdpSource(pool: PoolPlayer[], source: AdpSource | undefined, ctx: AdpSourceContext): PoolPlayer[] {
  const src: AdpSource = source ?? "fanranked";
  if (src === "ffc") return pool;

  if (src === "fanranked") {
    const board = ctx.fanranked;
    if (!board?.published || !board.values?.length) return pool;
    const overlay = new Map(board.values.map((v) => [v.playerId, v.adp]));
    let touched = false;
    const out = pool.map((p) => {
      const adp12 = overlay.get(p.id);
      if (adp12 == null) return p;
      touched = true;
      return { ...p, adp: rescaleAdp(adp12, ctx.teams) };
    });
    return touched ? out : pool;
  }

  if (src === "market") {
    const ranks = ctx.market?.length ? marketRankAmongPool(pool, ctx.market) : null;
    return pool.map((p) => {
      const rank = ranks ? ranks.get(p.id) ?? null : p.marketRank;
      return { ...p, adp: rank ?? null };
    });
  }

  if (src === "frank") return applyFrankBoard(pool, ctx.frankDollars ?? new Map());

  // consensus
  return pool.map((p) => ({ ...p, adp: expertConsensusAdp(p) }));
}
