import { siteName, onNameChange } from "../../league-site/identity";
import { fallbackSigma, sigmaCap } from "./engine";
import type { PoolPlayer } from "./types";

/**
 * Dynasty board source + blender.
 * Pure and RNG-free: the pool loader runs this once before `createDraft`, so
 * the draft's seeded stream is untouched and a saved draft (which snapshots
 * the pool) replays exactly.
 *
 * The user picks the board the bots draft from:
 *   adp        Dynasty ADP. Shown only when a real source exists. Today that is
 *              FanRanked's own startup / prospect-draft ADP (human picks from
 *              finished mocks, publish-gated); no scraped feed carries a
 *              baseball dynasty ADP. The baseball dynasty pages no longer
 *              load it, so it is
 *              never offered there.
 *   staff      The FanRanked staff dynasty board (/dynasty-rankings).
 *   consensus  The dynasty (or prospect) expert consensus.
 *   mine       The signed-in user's own rankings (user_rankings).
 *   blended    The default: the average pool rank across the boards we have.
 *
 * Every board is re-ranked INSIDE the pool (1..n among the pool players it
 * ranks), so boards of different depth and universe sit on one scale: the
 * pick-number scale the engine samples on.
 *
 * Variability: a player's sigma is how much the sources disagree on him (the
 * standard deviation of his pool ranks across the boards, or the spread of
 * the individual expert lists behind the consensus when that is wider), with
 * a floor and a cap. It stands in for NFBC's min-max spread in redraft, so
 * bots stray more on contested prospects. The league style dial already
 * scales it: botChoose multiplies `adpStdev` by each bot's temperament.
 */

export type SourceBoard = "adp" | "staff" | "consensus" | "mine";
export type DynastyBoard = SourceBoard | "blended";

/** Display order for the picker; blended (the default) first. */
export const DYNASTY_BOARDS: DynastyBoard[] = ["blended", "adp", "staff", "consensus", "mine"];
export const SOURCE_BOARDS: SourceBoard[] = ["adp", "staff", "consensus", "mine"];

export let DYNASTY_BOARD_COPY: Record<DynastyBoard, { label: string; blurb: string }> = {
  blended: { label: "Blended", blurb: "The average rank across every board we have." },
  adp: { label: "Dynasty ADP", blurb: `Where real drafters take players in ${siteName()} dynasty mocks.` },
  staff: { label: "Staff", blurb: "The staff dynasty board." },
  consensus: { label: "Consensus", blurb: "The expert dynasty consensus." },
  mine: { label: "My Rankings", blurb: "Your own rankings. Bots draft off your board." },
}; onNameChange(() => { DYNASTY_BOARD_COPY = {
  blended: { label: "Blended", blurb: "The average rank across every board we have." },
  adp: { label: "Dynasty ADP", blurb: `Where real drafters take players in ${siteName()} dynasty mocks.` },
  staff: { label: "Staff", blurb: "The staff dynasty board." },
  consensus: { label: "Consensus", blurb: "The expert dynasty consensus." },
  mine: { label: "My Rankings", blurb: "Your own rankings. Bots draft off your board." },
}; });

export interface BoardPlayer {
  id: string;
  /** Raw rank on each board, any scale (re-ranked within the pool). */
  ranks: Partial<Record<SourceBoard, number | null>>;
  /** The individual expert lists behind the consensus: best and worst rank
   *  and how many lists ranked him (raw consensus scale). */
  sourceRange?: { min: number; max: number; count: number } | null;
}

export interface BoardOptions {
  /** A board needs this many pool players ranked to be offered. */
  minBoardSize?: number;
  /** My Rankings joins the Blended average only at this depth or more. */
  mineInBlendMin?: number;
}

const DEFAULT_MIN_BOARD = 30;
const DEFAULT_MINE_IN_BLEND = 100;

export interface BoardRow {
  id: string;
  /** Ordinal 1..n within the pool on the chosen board. */
  rank: number;
  /** Disagreement-based sigma on the pick scale (floored and capped). */
  sigma: number;
  /** Pool rank on each available source board (absent = not ranked there). */
  boards: Partial<Record<SourceBoard, number>>;
}

/** Ordinal rank within the pool for one board: 1..n over the players it
 *  ranks, ties broken by id so the order is stable. */
export function poolRanks(players: BoardPlayer[], board: SourceBoard): Map<string, number> {
  const ranked = players
    .map((p) => ({ id: p.id, raw: p.ranks[board] }))
    .filter((r): r is { id: string; raw: number } => typeof r.raw === "number" && Number.isFinite(r.raw))
    .sort((a, b) => a.raw - b.raw || a.id.localeCompare(b.id));
  return new Map(ranked.map((r, i) => [r.id, i + 1]));
}

/** Boards with enough pool players ranked to drive a draft, in picker order. */
export function availableBoards(players: BoardPlayer[], opts: BoardOptions = {}): SourceBoard[] {
  const min = opts.minBoardSize ?? DEFAULT_MIN_BOARD;
  return SOURCE_BOARDS.filter((b) => poolRanks(players, b).size >= min);
}

/** The boards the picker offers: Blended plus every available source. */
export function boardChoices(available: SourceBoard[]): DynastyBoard[] {
  return DYNASTY_BOARDS.filter((b) => b === "blended" || available.includes(b));
}

/** The board actually used: the request when available, else Blended. */
export function resolveBoard(requested: DynastyBoard, available: SourceBoard[]): DynastyBoard {
  return requested === "blended" || available.includes(requested) ? requested : "blended";
}

/** Boards averaged by Blended: every available public board, plus My
 *  Rankings once it is deep enough to stand beside them. */
export function blendBoards(players: BoardPlayer[], available: SourceBoard[], opts: BoardOptions = {}): SourceBoard[] {
  const mineMin = opts.mineInBlendMin ?? DEFAULT_MINE_IN_BLEND;
  return available.filter((b) => b !== "mine" || poolRanks(players, "mine").size >= mineMin);
}

/** Sample standard deviation; 0 under two values. */
export function stdev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const ss = values.reduce((a, v) => a + (v - mean) ** 2, 0);
  return Math.sqrt(ss / (values.length - 1));
}

/** d2: expected range of n normal draws in standard deviations (the control
 *  chart constant). Range / d2(n) estimates sigma from a min and a max. */
const D2: Record<number, number> = {
  2: 1.128, 3: 1.693, 4: 2.059, 5: 2.326, 6: 2.534, 7: 2.704, 8: 2.847, 9: 2.97, 10: 3.078,
  11: 3.173, 12: 3.258, 13: 3.336, 14: 3.407, 15: 3.472, 16: 3.532, 17: 3.588, 18: 3.64,
  19: 3.689, 20: 3.735, 25: 3.931,
};

export function d2(n: number): number {
  if (n < 2) return 1;
  if (D2[n]) return D2[n];
  if (n > 25) return D2[25];
  // Between tabled points (21..24): interpolate 20 -> 25.
  return D2[20] + ((D2[25] - D2[20]) * (n - 20)) / 5;
}

/** Sigma estimate from a min/max over `count` lists. */
export function rangeSigma(range: { min: number; max: number; count: number } | null | undefined): number {
  if (!range || range.count < 2 || !(range.max > range.min)) return 0;
  return (range.max - range.min) / d2(range.count);
}

/** Floor: never tighter than the engine's own fallback (2 picks, or 7% of
 *  the rank deep in the draft). */
export function sigmaFloor(rank: number): number {
  return fallbackSigma(rank);
}

/** Cap: 12% of the rank plus 2, so a contested prospect strays a round or
 *  two, never across the whole board (engine.ts owns the rule; the
 *  redraft pools are capped by the same function). */
export { sigmaCap };

/**
 * Build the chosen board over the whole pool. Every player gets a rank:
 * players the chosen board does not rank trail it in Blended order, so a
 * shallow board (My Rankings, a staff list capped at 500) still yields a
 * complete draftable pool. Returns rows in rank order.
 */
export function buildBoard(
  players: BoardPlayer[],
  requested: DynastyBoard,
  opts: BoardOptions = {},
): { board: DynastyBoard; available: SourceBoard[]; blend: SourceBoard[]; rows: BoardRow[] } {
  const available = availableBoards(players, opts);
  const board = resolveBoard(requested, available);
  const perBoard = new Map<SourceBoard, Map<string, number>>();
  for (const b of available) perBoard.set(b, poolRanks(players, b));

  // Blended center: mean over the blend boards; a board that does not rank
  // the player counts him one past its depth (the consensus penalty idea).
  const blend = blendBoards(players, available, opts);
  const blendCenter = new Map<string, number>();
  for (const p of players) {
    let sum = 0;
    let seen = 0;
    for (const b of blend) {
      const r = perBoard.get(b)!.get(p.id);
      if (r != null) seen++;
      sum += r ?? perBoard.get(b)!.size + 1;
    }
    if (seen > 0) blendCenter.set(p.id, sum / blend.length);
  }

  const center = (id: string): number | null => {
    if (board === "blended") return blendCenter.get(id) ?? null;
    return perBoard.get(board)!.get(id) ?? null;
  };

  // Rank: the chosen board's order first, then everyone else by blend, then
  // players no board ranks (by id) at the very end.
  const keyed = players.map((p) => {
    const c = center(p.id);
    const bc = blendCenter.get(p.id);
    return { p, tierKey: c != null ? 0 : bc != null ? 1 : 2, c: c ?? bc ?? 0 };
  });
  keyed.sort((a, b) => a.tierKey - b.tierKey || a.c - b.c || a.p.id.localeCompare(b.p.id));

  const consensus = perBoard.get("consensus");
  const rows: BoardRow[] = keyed.map(({ p }, i) => {
    const rank = i + 1;
    const boards: Partial<Record<SourceBoard, number>> = {};
    const obs: number[] = [];
    for (const b of available) {
      const r = perBoard.get(b)!.get(p.id);
      if (r != null) {
        boards[b] = r;
        obs.push(r);
      }
    }
    // Expert-list spread, moved from the raw consensus scale onto the pool
    // scale by the player's own raw-to-pool ratio.
    const rawConsensus = p.ranks.consensus;
    const poolConsensus = consensus?.get(p.id);
    const scale = rawConsensus && poolConsensus ? poolConsensus / rawConsensus : 1;
    const raw = Math.max(stdev(obs), rangeSigma(p.sourceRange) * scale);
    const sigma = Math.min(sigmaCap(rank), Math.max(sigmaFloor(rank), raw));
    return { id: p.id, rank, sigma: Math.round(sigma * 100) / 100, boards };
  });
  return { board, available, blend, rows };
}

/** What a Blended pool was built from: the blender's input and the boards Blended averaged (buildBoard's `blend`,
 *  decided by blendBoards). A dynasty draft's recap rebuilds the board from it on other readings
 *  (draftDayBoard.ts: the board as of the draft date) and says whether My Rankings was in it. */
export interface BlendInputs {
  players: BoardPlayer[];
  boards: SourceBoard[];
}

/** Each player's rank on the Blended board, by id: buildBoard's order, so a rebuild on other readings ranks the pool
 *  exactly as the pool itself was ranked. */
export function blendedRanks(players: BoardPlayer[], opts: BoardOptions = {}): Map<string, number> {
  return new Map(buildBoard(players, "blended", opts).rows.map((r) => [r.id, r.rank]));
}

/**
 * Lay a built board onto the draft pool. `adp` = the board rank (what the
 * dynasty bots draft from, see bots.ts baseWeights), `adpStdev` = the
 * disagreement sigma, `consensusRank` = the pool rank on the expert consensus
 * (the grading lens; falls back to the board when the consensus is missing),
 * `marketRank` cleared. Pool players without a row are dropped.
 */
export function applyBoard(pool: PoolPlayer[], rows: BoardRow[]): PoolPlayer[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: PoolPlayer[] = [];
  for (const p of pool) {
    const row = byId.get(p.id);
    if (!row) continue;
    out.push({
      ...p,
      adp: row.rank,
      adpStdev: row.sigma,
      consensusRank: row.boards.consensus ?? row.rank,
      marketRank: null,
    });
  }
  return out;
}
