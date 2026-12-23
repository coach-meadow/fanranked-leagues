import { fallbackSigma, isUserPick } from "./engine";
import { roundOf, slotInRound } from "./order";
import { draftSport } from "./types";
import type { DraftState, PoolPlayer } from "./types";
import { isDynastyPool } from "./dynastyPool";
import { SPORTS } from "../constants/sports";

/**
 * Mock Draft v2 item 3: tier breaks, positional-run alerts and last-of-tier
 * flags.
 *
 * Everything here is pure, deterministic and RNG-free: same state in, same
 * answer out, no mutation. Tiers are computed over the WHOLE pool (drafted
 * players included) so a player's tier never moves during a draft; the board
 * can color a pick by its tier after the fact and "N left" counts simply
 * subtract what has been drafted.
 *
 * Tier rule (per view, on players sorted by blend):
 *   blend      = mean(adp, consensusRank) when both exist, else whichever
 *                exists (marketRank as the last resort; no signal = untiered).
 *                A dynasty pool's adp is its board's rank, which already
 *                blends the boards, so there the blend is adp alone.
 *   localSigma = mean adpStdev of the previous five players in the sorted
 *                list (players with no stdev fall back to the engine's own
 *                sigma fallback, max(2, 0.07 x blend), which tracks FFC's
 *                observed curve: ~2 at the top, ~14 by pick 200).
 *   new tier   when gap to the previous player > max(minGap, sigmaMult x
 *                localSigma), or when the current tier already holds
 *                maxTierSize players.
 *
 * Constants: overall view (ALL chip) uses the spec's max(1.5, 0.35 sigma).
 * The position views use sigmaMult 1.0. Adjacent players at one position sit
 * several ADP slots apart by construction (positions interleave on a board),
 * and 0.35 sigma made nearly every RB/WR its own tier against real FFC ADP
 * (18 RB tiers in the top 30). 1.0 sigma lands at ~10 RB / 8 WR / 4 QB / 6 TE
 * tiers over the same range, which is what a tier sheet looks like. Both are
 * plain options, so the caller can override either.
 */

export interface TierOptions {
  /** Restrict to one position (primary position; see `eligibility`). */
  position?: string;
  /** Baseball only: "primary" (spec default) tiers a 2B/SS under 2B alone;
   *  "any" tiers him under both chips. Football players carry one position. */
  eligibility?: "primary" | "any";
  /** Smallest gap that can start a tier. */
  minGap?: number;
  /** Multiplier on the local sigma. */
  sigmaMult?: number;
  /** Largest tier. */
  maxTierSize?: number;
}

export interface TieredPlayer {
  player: PoolPlayer;
  /** Mean of ADP and consensus (or whichever exists). Null = no signal. */
  blend: number | null;
  /** 1-based tier within this view. Null when the player has no signal. */
  tier: number | null;
  /** True while the player is still on the board. */
  available: boolean;
}

export interface RunAlert {
  position: string;
  /** Picks of this position in the window (window mode) or the streak length. */
  count: number;
  /** Picks examined: 6 for the window rule, the streak length for a streak. */
  window: number;
  /** Overall pick number where the run began. */
  since: number;
  /** True when the most recent three picks (or more) are all this position. */
  streak: boolean;
}

export interface TierEnding {
  position: string;
  tier: number;
  /** Players of this tier still on the board. */
  left: number;
  /** Tier size. */
  total: number;
}

export interface LastOfTier {
  position: string;
  tier: number;
}

export const OVERALL_TIER_DEFAULTS = { minGap: 1.5, sigmaMult: 0.35, maxTierSize: 8 } as const;
export const POSITION_TIER_DEFAULTS = { minGap: 1.5, sigmaMult: 1.0, maxTierSize: 8 } as const;

/** Run alert thresholds (spec §3). */
export const RUN_WINDOW = 6;
export const RUN_WINDOW_MIN = 4;
export const RUN_STREAK_MIN = 3;

// ---------------------------------------------------------------------------
// Blend + tiering

/** Mean of the room's ADP and the consensus rank where both exist, else
 *  whichever exists; market rank only when nothing else does. `boardOnly`
 *  (a dynasty pool, boardRankOnly): the adp is the board's own rank, which
 *  already blends the boards (shared/mockDraft/boards.ts buildBoard), so it
 *  stands alone; averaging the consensus in again counted it twice and put
 *  Rk out of the order the bots, the odds and the plan read (Nov 2026). */
export function tierBlend(p: Pick<PoolPlayer, "adp" | "consensusRank" | "marketRank">, boardOnly = false): number | null {
  if (boardOnly) return p.adp ?? p.consensusRank ?? p.marketRank ?? null;
  if (p.adp != null && p.consensusRank != null) return (p.adp + p.consensusRank) / 2;
  return p.adp ?? p.consensusRank ?? p.marketRank ?? null;
}

/** Whether the pool's board rank stands alone in tierBlend: a dynasty pool's board. */
export function boardRankOnly(pool: readonly Pick<PoolPlayer, "age">[]): boolean {
  return isDynastyPool(pool);
}

/** Whether a player shows under a position chip: his primary position, or ("any") any he is eligible at. */
export function eligibleFor(p: PoolPlayer, position: string, eligibility: "primary" | "any"): boolean {
  if (p.position === position) return true;
  if (eligibility === "any" && p.positions && p.positions.length) return p.positions.includes(position);
  return false;
}

/**
 * Tier the pool for one view: overall (no position) or one position. Returns
 * every pool player in that view sorted by blend (ties by id), signal-less
 * players last with `tier: null`.
 */
export function tierPlayers(state: Pick<DraftState, "pool" | "available">, opts: TierOptions = {}): TieredPlayer[] {
  const defaults = opts.position ? POSITION_TIER_DEFAULTS : OVERALL_TIER_DEFAULTS;
  const minGap = opts.minGap ?? defaults.minGap;
  const sigmaMult = opts.sigmaMult ?? defaults.sigmaMult;
  const maxTierSize = opts.maxTierSize ?? defaults.maxTierSize;
  const eligibility = opts.eligibility ?? "primary";
  const availableSet = new Set(state.available);
  const boardOnly = boardRankOnly(state.pool);

  const ranked: Array<{ player: PoolPlayer; blend: number }> = [];
  const unranked: PoolPlayer[] = [];
  for (const p of state.pool) {
    if (opts.position && !eligibleFor(p, opts.position, eligibility)) continue;
    const blend = tierBlend(p, boardOnly);
    if (blend == null) unranked.push(p);
    else ranked.push({ player: p, blend });
  }
  ranked.sort((a, b) => a.blend - b.blend || (a.player.id < b.player.id ? -1 : a.player.id > b.player.id ? 1 : 0));
  unranked.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const out: TieredPlayer[] = [];
  let tier = 0;
  let sizeInTier = 0;
  for (let i = 0; i < ranked.length; i++) {
    const { player, blend } = ranked[i];
    if (i === 0) {
      tier = 1;
      sizeInTier = 0;
    } else {
      const prevBlend = ranked[i - 1].blend;
      const gap = blend - prevBlend;
      // Local sigma: mean stdev of the previous five (fallback per player).
      let sigmaSum = 0;
      let sigmaN = 0;
      for (let j = Math.max(0, i - 5); j < i; j++) {
        const q = ranked[j];
        sigmaSum += q.player.adpStdev ?? fallbackSigma(q.blend);
        sigmaN++;
      }
      const localSigma = sigmaSum / sigmaN;
      const threshold = Math.max(minGap, sigmaMult * localSigma);
      if (gap > threshold || sizeInTier >= maxTierSize) {
        tier++;
        sizeInTier = 0;
      }
    }
    sizeInTier++;
    out.push({ player, blend, tier, available: availableSet.has(player.id) });
  }
  for (const player of unranked) {
    out.push({ player, blend: null, tier: null, available: availableSet.has(player.id) });
  }
  return out;
}

/**
 * Each player's overall rank on the room's board: his place in the whole pool in tier order
 * (tierPlayers with no position view), drafted players counted, so the number never moves as picks come off the
 * board or as the list is filtered, searched or re-sorted. Players with no signal (tierPlayers' tail) have no rank.
 * Depends on the pool alone.
 */
export function overallRanks(state: DraftState): Map<string, number> {
  const out = new Map<string, number>();
  tierPlayers(state).forEach((t, i) => { if (t.blend != null) out.set(t.player.id, i + 1); });
  return out;
}

// ---------------------------------------------------------------------------
// Tier index: every player's position tier in one pass (memoize per pool)

export interface TierIndex {
  /** playerId -> position tier (primary position view). */
  byPlayer: Map<string, { position: string; tier: number | null; blend: number | null }>;
  /** position -> tiered players (primary position view). */
  byPosition: Map<string, TieredPlayer[]>;
}

/** Positions present in the pool, in first-seen order of the (blend-sorted)
 *  pool. Deterministic because state.pool is stable for a draft. */
function poolPositions(state: DraftState): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of state.pool) {
    if (!seen.has(p.position)) {
      seen.add(p.position);
      out.push(p.position);
    }
  }
  return out;
}

/** Position tiers for every player, keyed for lookup. Depends only on the
 *  pool and what is available; the caller may memoize on `state.pool` and
 *  re-read availability itself. */
export function buildTierIndex(state: DraftState, opts: Omit<TierOptions, "position" | "eligibility"> = {}): TierIndex {
  const byPlayer = new Map<string, { position: string; tier: number | null; blend: number | null }>();
  const byPosition = new Map<string, TieredPlayer[]>();
  for (const position of poolPositions(state)) {
    const tiered = tierPlayers(state, { ...opts, position, eligibility: "primary" });
    byPosition.set(position, tiered);
    for (const t of tiered) byPlayer.set(t.player.id, { position, tier: t.tier, blend: t.blend });
  }
  return { byPlayer, byPosition };
}

// ---------------------------------------------------------------------------
// Last of tier + tier endings (on-clock card)

/** Non-null when `playerId` is available and is the ONLY player left in his
 *  position tier. `open` is `state.available` as a Set, when the caller has one. */
export function lastOfTier(state: DraftState, playerId: string, index?: TierIndex, open?: ReadonlySet<string>): LastOfTier | null {
  const idx = index ?? buildTierIndex(state);
  const me = idx.byPlayer.get(playerId);
  if (!me || me.tier == null) return null;
  const availableSet = open ?? new Set(state.available);
  if (!availableSet.has(playerId)) return null;
  const mates = idx.byPosition.get(me.position) ?? [];
  for (const t of mates) {
    if (t.tier === me.tier && t.player.id !== playerId && availableSet.has(t.player.id)) return null;
  }
  return { position: me.position, tier: me.tier };
}

/**
 * lastOfTier's answer for the whole board at once: every available player who is the only one left in his position
 * tier, in one pass over the tiers. Asking lastOfTier once per player builds a Set of the board per player, so a league
 * room's 9,000-player board did 85 million Set inserts on every pick and froze the page.
 */
export function lastOfTierPlayers(state: DraftState, index: TierIndex): Map<string, LastOfTier> {
  const open = new Set(state.available);
  const out = new Map<string, LastOfTier>();
  for (const [position, tiered] of index.byPosition) {
    const left = new Map<number, { count: number; playerId: string }>();
    for (const t of tiered) {
      if (t.tier == null || !open.has(t.player.id)) continue;
      const seen = left.get(t.tier);
      if (seen) seen.count++;
      else left.set(t.tier, { count: 1, playerId: t.player.id });
    }
    for (const [tier, { count, playerId }] of left) if (count === 1) out.set(playerId, { position, tier });
  }
  return out;
}

/** Overall of the human's most recent pick (0 when none). Traded-pick drafts
 *  count the picks the human controls. */
function lastUserPickOverall(state: DraftState): number {
  let last = 0;
  for (const pk of state.picks) {
    if (isUserPick(state, pk) && pk.overall > last) last = pk.overall;
  }
  return last;
}

/**
 * Tiers that are about to close: for each position, the front tier (lowest
 * tier with anyone left) when it has `maxLeft` or fewer players left, plus
 * any tier that closed since the human's last pick (left 0). Actionable
 * lines first (fewest left, then tier, then position); closed tiers last.
 * Skips "PICK" assets.
 */
export function tierEndings(state: DraftState, opts: { maxLeft?: number; index?: TierIndex } = {}): TierEnding[] {
  const maxLeft = opts.maxLeft ?? 1;
  const idx = opts.index ?? buildTierIndex(state);
  const availableSet = new Set(state.available);
  const sinceOverall = lastUserPickOverall(state);
  const draftedAt = new Map(state.picks.map((pk) => [pk.playerId, pk.overall]));
  const out: TierEnding[] = [];

  for (const [position, tiered] of idx.byPosition) {
    if (position === "PICK") continue;
    // Tier -> { total, left, lastDraftedAt }
    const stats = new Map<number, { total: number; left: number; lastGone: number }>();
    for (const t of tiered) {
      if (t.tier == null) continue;
      const s = stats.get(t.tier) ?? { total: 0, left: 0, lastGone: 0 };
      s.total++;
      if (availableSet.has(t.player.id)) s.left++;
      else s.lastGone = Math.max(s.lastGone, draftedAt.get(t.player.id) ?? 0);
      stats.set(t.tier, s);
    }
    const tiers = Array.from(stats.keys()).sort((a, b) => a - b);
    for (const tier of tiers) {
      const s = stats.get(tier)!;
      if (s.left === 0) {
        // Closed since your last turn: worth a line. Older closures are old news.
        if (s.lastGone > sinceOverall) out.push({ position, tier, left: 0, total: s.total });
        continue;
      }
      // The front tier: the lowest one with anyone left.
      if (s.left <= maxLeft) out.push({ position, tier, left: s.left, total: s.total });
      break;
    }
  }

  const key = (e: TierEnding) => (e.left === 0 ? Number.MAX_SAFE_INTEGER : e.left);
  out.sort((a, b) => key(a) - key(b) || a.tier - b.tier || (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  return out;
}

// ---------------------------------------------------------------------------
// Run alerts

/**
 * Positional runs in the recent picks: 4 of the last 6 at one position, or
 * the last 3 (or more) in a row. One alert per position, biggest first.
 * "PICK" assets never count as a run.
 */
export function runAlerts(state: DraftState): RunAlert[] {
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const picks = state.picks;
  if (picks.length === 0) return [];
  const out = new Map<string, RunAlert>();

  // Streak: consecutive same-position picks ending at the most recent pick.
  const lastPos = byId.get(picks[picks.length - 1].playerId)?.position;
  if (lastPos && lastPos !== "PICK") {
    let n = 0;
    let since = picks[picks.length - 1].overall;
    for (let i = picks.length - 1; i >= 0; i--) {
      if (byId.get(picks[i].playerId)?.position !== lastPos) break;
      n++;
      since = picks[i].overall;
    }
    if (n >= RUN_STREAK_MIN) out.set(lastPos, { position: lastPos, count: n, window: n, since, streak: true });
  }

  // Window: 4+ of the last 6.
  const recent = picks.slice(-RUN_WINDOW);
  const counts = new Map<string, { count: number; since: number }>();
  for (const pk of recent) {
    const pos = byId.get(pk.playerId)?.position;
    if (!pos || pos === "PICK") continue;
    const c = counts.get(pos) ?? { count: 0, since: pk.overall };
    c.count++;
    counts.set(pos, c);
  }
  for (const [position, c] of counts) {
    if (c.count < RUN_WINDOW_MIN) continue;
    const existing = out.get(position);
    if (existing && existing.count >= c.count) continue;
    out.set(position, {
      position,
      count: c.count,
      window: recent.length,
      since: existing ? Math.min(existing.since, c.since) : c.since,
      streak: existing?.streak ?? false,
    });
  }

  return Array.from(out.values()).sort(
    (a, b) => b.count - a.count || a.since - b.since || (a.position < b.position ? -1 : a.position > b.position ? 1 : 0),
  );
}

/** "3.04"-style pick label for run copy. */
export function pickLabel(state: DraftState, overall: number): string {
  const { teams } = state.config;
  return `${roundOf(overall, teams)}.${String(slotInRound(overall, teams)).padStart(2, "0")}`;
}

/** Plain-English run alert copy. */
export function runAlertText(state: DraftState, alert: RunAlert): string {
  if (alert.streak && alert.count === alert.window) {
    return `${alert.position} run started at ${pickLabel(state, alert.since)}`;
  }
  return `${alert.position} run: ${alert.count} of the last ${alert.window} picks`;
}

/**
 * The status band's run chip (draft room overhaul, Nov 1 2026, board Main), Title Case with the position's name:
 * "Catcher Run · 3 Straight" for a streak, "Starting Pitcher Run · 4 of Last 6" for the window rule.
 */
export function runChipText(state: DraftState, alert: RunAlert): string {
  const sport = draftSport(state.config);
  const name = SPORTS[sport].rankedPositions.find((p) => p.pos === alert.position)?.label ?? alert.position;
  return alert.streak && alert.count === alert.window
    ? `${name} Run · ${alert.count} Straight`
    : `${name} Run · ${alert.count} of Last ${alert.window}`;
}
