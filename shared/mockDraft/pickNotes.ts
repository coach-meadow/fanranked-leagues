import { buildTierIndex, type TierIndex } from "./tiers";
import { isUserPick as engineIsUserPick } from "./engine";
import { primaryDelta } from "./grades";
import { takenLate } from "./outsideMock";
import type { DraftPick, DraftState, PoolPlayer } from "./types";

/**
 * One-line notes for notable CPU picks, shown on the reveal toast and in the
 * recap: a reach of 12+ spots against the boards, the last player of a
 * position tier, the first player taken at a position, or a pick that keeps
 * a positional run going. Pure and RNG-free; reads the same numbers the
 * grades and tiers use. Priority: reach, tier, first, run; one note per pick.
 *
 * `state` must contain `pick` and every pick before it (a finished draft or
 * the state right after the pick was applied both work).
 */

/** Reach threshold in spots against the better of ADP / consensus. */
export const REACH_NOTE_SPOTS = 12;
/** Picks at a position within the run window (min 6, teams) that count as a run. */
export const RUN_NOTE_MIN = 3;

/** Owner-aware (trades, rookie `userPicks`): see engine.ts userControls. */
export function isUserPick(state: Pick<DraftState, "config" | "pickOwners">, pick: Pick<DraftPick, "overall" | "teamIndex">): boolean {
  return engineIsUserPick(state, pick);
}

/** Position tiers depend on the pool alone, so cache the index per pool
 *  array (createDraft's sorted pool persists across applyPick spreads). */
const tierIndexCache = new WeakMap<PoolPlayer[], TierIndex>();
function tierIndexFor(state: DraftState): TierIndex {
  let idx = tierIndexCache.get(state.pool);
  if (!idx) {
    idx = buildTierIndex(state);
    tierIndexCache.set(state.pool, idx);
  }
  return idx;
}

export function pickNote(state: DraftState, pick: DraftPick): string | null {
  // Keeper slots and the human's own picks are not CPU decisions.
  if (state.keepers?.[pick.overall]) return null;
  if (isUserPick(state, pick)) return null;
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const player = byId.get(pick.playerId);
  if (!player || player.position === "PICK" || takenLate(player.position)) return null;
  const pos = player.position;

  // Reach: same lens as grades.ts (a pick that is fair on either board is
  // not a reach).
  const vsAdp = player.adp != null ? pick.overall - player.adp : null;
  const vsConsensus = player.consensusRank != null ? pick.overall - player.consensusRank : null;
  const primary = primaryDelta({ vsAdp, vsConsensus });
  if (primary != null && primary <= -REACH_NOTE_SPOTS) {
    return `reached ${Math.round(-primary)} spots for his guy`;
  }

  const before = state.picks.filter((pk) => pk.overall < pick.overall);
  const positionOf = (id: string) => byId.get(id)?.position;

  // Last of a position tier (tiers.ts): every other player in his tier was
  // drafted before this pick. One-man tiers are not a note.
  const me = tierIndexFor(state).byPlayer.get(pick.playerId);
  if (me && me.tier != null) {
    const gone = new Set(before.map((pk) => pk.playerId));
    const mates = (tierIndexFor(state).byPosition.get(me.position) ?? []).filter((t) => t.tier === me.tier);
    if (mates.length >= 2 && mates.every((t) => t.player.id === pick.playerId || gone.has(t.player.id))) {
      return `took the last Tier ${me.tier} ${pos}`;
    }
  }

  // First at the position.
  if (!before.some((pk) => positionOf(pk.playerId) === pos)) {
    return `first ${pos} off the board`;
  }

  // Run continuation: this pick makes it RUN_NOTE_MIN+ at the position in
  // the last `window` picks (window = min 6, teams), and it was not the
  // pick that started the run.
  const window = Math.min(6, state.config.teams);
  const recent = [...before.slice(-(window - 1)), pick];
  const inRun = recent.filter((pk) => positionOf(pk.playerId) === pos).length;
  if (inRun >= RUN_NOTE_MIN) {
    return `kept the ${pos} run going, ${inRun} of the last ${recent.length}`;
  }

  return null;
}
