import { mulberry32, gaussian } from "./rng";
import { roundOf, slotInRound, teamOnClock } from "./order";
import {
  countRoster, rosterEligibility, rosterFitter, baseballUnfilledStarters, starterFiller,
} from "./roster";
import type { BotProfile, DraftConfig, DraftPick, DraftState, PoolPlayer, TradeRecord } from "./types";
import { BASEBALL_POSITIONS, positionsOf } from "./types";
import { baseWeights, deriveProfiles } from "./bots";
import { strategyBias, timingBias, clubBonus } from "./strategyBias";
import { outsideRules } from "../hosted/outsideRules";
import { outsideMock, takenLate } from "./outsideMock";

/**
 * Mock Draft Machine — the draft state machine + bot brain. Pure and
 * deterministic: same config (incl. seed) + same pool ⇒ identical draft.
 * Runs client-side; the server only stores finished drafts.
 *
 * Bot model:
 *  - each bot blends ADP / expert consensus / market rank with personality
 *    weights derived from the seed (bots.ts: style presets, strategy bots,
 *    names, tendency labels);
 *  - on the clock it samples a score per candidate from N(blend, σ) where σ
 *    is FFC's observed per-player stdev when we have it — real drafts'
 *    actual variance — scaled by the bot's temperament;
 *  - roster legality, positional need, endgame starter constraints, late-position
 *    round gating, and positional-run awareness adjust the sample;
 *  - lowest adjusted score wins.
 */


// ---------------------------------------------------------------------------
// Value blending

/** Personality-weighted rank blend across whichever signals the player has.
 *  Null when the player carries no signal at all (shouldn't be in the pool). */
export function blendedRank(p: PoolPlayer, profile: BotProfile): number | null {
  let weightSum = 0;
  let acc = 0;
  if (p.adp != null && profile.wAdp > 0) {
    acc += profile.wAdp * p.adp;
    weightSum += profile.wAdp;
  }
  if (p.consensusRank != null && profile.wConsensus > 0) {
    acc += profile.wConsensus * p.consensusRank;
    weightSum += profile.wConsensus;
  }
  if (p.marketRank != null && profile.wMarket > 0) {
    acc += profile.wMarket * p.marketRank;
    weightSum += profile.wMarket;
  }
  if (weightSum === 0) {
    // Personality has no weight on the signals this player carries — fall
    // back to any signal so deep players never become undraftable.
    const any = p.adp ?? p.consensusRank ?? p.marketRank;
    return any ?? null;
  }
  return acc / weightSum;
}

/** Sampling sigma for a player with no observed spread: 2 picks, or 7% of
 *  his blended rank deep in the draft (tracks FFC's observed stdev curve).
 *  The one home for this fallback: odds, tiers, priors and the dynasty board
 *  blender (boards.ts floor) all read it. */
export function fallbackSigma(blend: number): number {
  return Math.max(2, blend * 0.07);
}

/** Widest sampling sigma a player may carry at a given rank: 12% of the
 *  rank plus 2 (never under the fallback), so a contested player strays a
 *  round or two, never across the whole board. The one home for this cap:
 *  the dynasty board blender (boards.ts) and `capPoolSigma` read it.
 *
 *  Oct 28 2026: was a quarter of the rank plus 3. On the live baseball pool
 *  that let NFBC's min-max spread give Jhoan Duran (ADP 47) a sigma of 14.7,
 *  a standard bot took him 2nd overall, and 63% of all-CPU rooms put a
 *  player centered outside the top 36 in round 1 (3% now). FFC's observed
 *  football stdevs mostly sit under the new line. */
export function sigmaCap(rank: number): number {
  return Math.max(fallbackSigma(rank), rank * 0.12 + 2);
}

/**
 * The ADP the Expert Consensus source puts on a player: his season-long
 * consensus rank, else his ADP from the same pool. In
 * October the 2027 season-long consensus is built from end-of-2026
 * rest-of-season lists, which dropped injured and shut-down players (Aaron
 * Judge, Garrett Crochet, Nick Kurtz: 111 of the NFBC top 300 had no rank),
 * so bots on this source never drafted them. The real fix is switching the
 * consensus to 2027 preseason lists once sources publish them (likely
 * November); this fallback keeps the room sane until then. The public
 * rankings pages are untouched.
 */
export function expertConsensusAdp(p: Pick<PoolPlayer, "adp" | "consensusRank">): number | null {
  return p.consensusRank ?? p.adp ?? null;
}

/**
 * Put every player's observed spread (`adpStdev`) on the scale of the rank
 * the room's bots actually center him on, capped by `sigmaCap`. Two inputs
 * break that scale: NFBC's min-max window (one outlier draft makes a closer
 * at ADP 46 carry sigma 19.5), and an ADP source that moves the center
 * (Expert Consensus put Drew Rasmussen at 33 while he kept the sigma of his
 * ADP of 137). Uncapped, the Gaussian sample let such players beat the top
 * of the board for pick 1. Center = `blendedRank` at the mode's base
 * weights (no per-bot jitter). Pure and RNG-free: the pool loaders run it
 * once before `createDraft`, so a saved draft (which snapshots its pool)
 * replays exactly. Players whose spread fits are returned as-is.
 */
export function capPoolSigma(
  pool: PoolPlayer[],
  mode: DraftConfig["mode"],
  sport?: DraftConfig["sport"],
): PoolPlayer[] {
  const base: BotProfile = { ...baseWeights(mode, sport), temperament: 1 };
  return pool.map((p) => {
    if (p.adpStdev == null) return p;
    const center = blendedRank(p, base);
    if (center == null) return p;
    const cap = Math.round(sigmaCap(center) * 100) / 100;
    return p.adpStdev > cap ? { ...p, adpStdev: cap } : p;
  });
}

// ---------------------------------------------------------------------------
// Draft lifecycle

export function createDraft(config: DraftConfig, pool: PoolPlayer[]): DraftState {
  // Profiles + the main-stream RNG state the draft continues from. Style
  // presets, names and strategy seats live in bots.ts; with `style` absent
  // or "standard" the numbers (and the RNG state) are exactly the original
  // engine's, so old saved drafts replay pick-for-pick.
  const { profiles, rngState } = deriveProfiles(config);
  // Stable pool order (by any-signal rank) so iteration order — and thus the
  // RNG consumption sequence — is reproducible regardless of input order.
  const sorted = [...pool].sort((a, b) => {
    const ar = a.adp ?? a.consensusRank ?? a.marketRank ?? Infinity;
    const br = b.adp ?? b.consensusRank ?? b.marketRank ?? Infinity;
    return ar - br || a.id.localeCompare(b.id);
  });

  // Keepers: locked to their owner's pick in the given round — off the board
  // from pick 1, auto-slotted by advance() when that overall arrives.
  const keepers: Record<number, string> = {};
  for (const k of config.keepers ?? []) {
    for (let s = 1; s <= config.teams; s++) {
      const overall = (k.round - 1) * config.teams + s;
      if (teamOnClock(overall, config.teams, config.order) === k.teamIndex) {
        keepers[overall] = k.playerId;
        break;
      }
    }
  }
  const kept = new Set(Object.values(keepers));

  // Pick ownership: rookie traded-pick mode (`userPicks`) and any trades the
  // config already carries (a rewind or a re-created saved draft). Empty for
  // the plain case so pre-trade states keep their exact shape.
  const pickOwners = replayOwners(config);
  const trades = config.trades && config.trades.length ? config.trades : undefined;

  return {
    config,
    pool: sorted,
    available: sorted.map((p) => p.id).filter((id) => !kept.has(id)),
    picks: [],
    profiles,
    rngState,
    ...(Object.keys(keepers).length ? { keepers } : {}),
    ...(Object.keys(pickOwners).length ? { pickOwners } : {}),
    ...(trades ? { trades } : {}),
    complete: false,
  };
}

// ---------------------------------------------------------------------------
// Pick ownership (Mock Draft v2 item 5)

/**
 * Ownership map a config implies before any live state exists: the human's
 * rookie `userPicks` (initial owners for the human's team), then every trade
 * in `config.trades` in order (`give` -> `to`, `get` -> `from`). Shared and
 * compared saved drafts rebuild owners from this alone; identity (no entry)
 * means the draft-slot team owns the pick.
 */
export function replayOwners(config: Pick<DraftConfig, "userTeams" | "userPicks" | "trades" | "startOwners">): Record<number, number> {
  const owners: Record<number, number> = {};
  // Picks traded before the draft (a synced league's): their owners first; the room's own trades apply on top.
  for (const [overall, team] of Object.entries(config.startOwners ?? {})) owners[Number(overall)] = team;
  if (config.userPicks && config.userPicks.length > 0) {
    const human = config.userTeams?.[0] ?? 0;
    for (const overall of config.userPicks) owners[overall] = human;
  }
  for (const t of config.trades ?? []) {
    for (const overall of t.give) owners[overall] = t.to;
    for (const overall of t.get) owners[overall] = t.from;
  }
  return owners;
}

/** Anything with a config (and maybe a live owner map): full states, saved
 *  rows, the compare loaders' minimal states. */
export type OwnerView = Pick<DraftState, "config"> & Partial<DraftState>;

/** The live owner map: the state's own, else derived from the config (old
 *  in-progress states saved before trades existed, saved-draft rows). */
function ownersOf(state: OwnerView): Record<number, number> {
  return state.pickOwners ?? replayOwners(state.config);
}

/** Which team makes pick `overall`: the traded-to owner, else the draft-slot
 *  team. */
export function ownerOf(state: OwnerView, overall: number): number {
  const explicit = ownersOf(state)[overall];
  return explicit ?? teamOnClock(overall, state.config.teams, state.config.order);
}

/**
 * Does the human control pick `overall`? Owner-based: the owner is one of
 * `userTeams`. Rookie traded-pick drafts (`userPicks`) keep their original
 * meaning: the human controls exactly the listed overalls (plus anything a
 * trade later brings in, minus anything traded away); the human's own slot
 * picks left OFF that list stay CPU picks, drafted by that slot's bot as
 * before. Keeper slots are nobody's decision and are excluded by the callers
 * that care (isUserOnClock).
 */
export function userControls(state: OwnerView, overall: number): boolean {
  const owner = ownerOf(state, overall);
  if (!state.config.userTeams.includes(owner)) return false;
  if (state.config.userPicks && state.config.userPicks.length > 0) {
    // Explicit entries only: userPicks (materialized by replayOwners) and
    // trades. An identity-owned slot of the human's team is a ghost CPU pick.
    return ownersOf(state)[overall] !== undefined;
  }
  return true;
}

/** Same question for a made pick. A made pick's `teamIndex` is the team that
 *  made it (applyPick writes the owner), so team-slot drafts read that
 *  directly; rookie `userPicks` drafts go by overall (old saved rows stamped
 *  the draft-slot team on the human's traded-in picks). */
export function isUserPick(state: OwnerView, pick: Pick<DraftPick, "overall"> & Partial<Pick<DraftPick, "teamIndex">>): boolean {
  if (pick.teamIndex != null && !(state.config.userPicks && state.config.userPicks.length > 0)) {
    return state.config.userTeams.includes(pick.teamIndex);
  }
  return userControls(state, pick.overall);
}

/** Every overall the human controls across the whole draft (made or not),
 *  ascending: the recap's "your picks", grading and strategy input. Honors
 *  trades and rookie `userPicks`. */
export function humanOveralls(state: OwnerView): number[] {
  const total = state.config.teams * state.config.rounds;
  const out: number[] = [];
  for (let overall = 1; overall <= total; overall++) {
    if (userControls(state, overall)) out.push(overall);
  }
  return out;
}

/** Every overall a team owns across the whole draft, ascending. For the
 *  human's team in a rookie `userPicks` draft this includes the ghost CPU
 *  slots; use humanOveralls for "the human's picks". */
export function ownedOveralls(state: OwnerView, teamIndex: number): number[] {
  const total = state.config.teams * state.config.rounds;
  const out: number[] = [];
  for (let overall = 1; overall <= total; overall++) {
    if (ownerOf(state, overall) === teamIndex) out.push(overall);
  }
  return out;
}

/** The trades applied so far (same list under `state.trades` and
 *  `state.config.trades`; either may be absent on old states). */
export function tradesOf(state: Pick<DraftState, "config"> & Partial<Pick<DraftState, "trades">>): TradeRecord[] {
  return state.trades ?? state.config.trades ?? [];
}

export function currentOverall(state: DraftState): number {
  return state.clockOverall ?? state.picks.length + 1;
}

/** The team on the clock: the OWNER of the current pick (trades and rookie
 *  `userPicks` move ownership off the draft-slot team). */
export function currentTeam(state: DraftState): number {
  return ownerOf(state, currentOverall(state));
}

export function isUserOnClock(state: DraftState): boolean {
  if (state.complete) return false;
  // A keeper slot is nobody's decision — advance() consumes it.
  if (state.keepers?.[currentOverall(state)]) return false;
  return userControls(state, currentOverall(state));
}

export function teamPicks(state: DraftState, teamIndex: number): PoolPlayer[] {
  const ids = state.picks.filter((pk) => pk.teamIndex === teamIndex).map((pk) => pk.playerId);
  const byId = poolPlayers(state, ids);
  return ids.map((id) => byId.get(id)!).filter(Boolean);
}

/** The pool's players with these ids. Mapping only them, not the whole pool, keeps a bot's turn cheap. */
function poolPlayers(state: DraftState, ids: readonly string[]): Map<string, PoolPlayer> {
  const wanted = new Set(ids);
  const byId = new Map<string, PoolPlayer>();
  if (wanted.size > 0) for (const p of state.pool) if (wanted.has(p.id)) byId.set(p.id, p);
  return byId;
}

/** A team's players right now: the ones it has drafted, then the keepers it owns whose pick has not come up yet. A
 *  keeper is on the roster before the draft starts; its pick is only where the draft records him.
 */
export function teamRoster(state: DraftState, teamIndex: number): PoolPlayer[] {
  return [...teamPicks(state, teamIndex), ...futureKeepers(state, teamIndex)];
}

/** A team's not-yet-applied keeper players — they count as roster the team
 *  already owns (for need/endgame math) and picks it doesn't get to make. */
export function futureKeepers(state: DraftState, teamIndex: number): PoolPlayer[] {
  if (!state.keepers) return [];
  const now = currentOverall(state);
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const out: PoolPlayer[] = [];
  for (const [overallStr, playerId] of Object.entries(state.keepers)) {
    const overall = Number(overallStr);
    if (overall < now) continue;
    if (ownerOf(state, overall) !== teamIndex) continue;
    const p = byId.get(playerId);
    if (p) out.push(p);
  }
  return out;
}

/** Picks a team still gets to MAKE: owned overalls from the current pick on,
 *  minus keeper slots. Trades change this (a bot that dealt away its next
 *  three picks has three fewer chances to fill starters). */
export function remainingPickCount(state: DraftState, teamIndex: number): number {
  const now = currentOverall(state);
  const total = state.config.teams * state.config.rounds;
  let live = 0;
  for (let overall = now; overall <= total; overall++) {
    if (state.keepers?.[overall]) continue;
    if (ownerOf(state, overall) === teamIndex) live++;
  }
  return live;
}

/**
 * The roster shape a team drafts into. A full-player draft's roster is
 * exactly `rounds` deep, so a team that traded 1-for-2 owns one more pick
 * than it has seats; its bench grows by the difference (and shrinks for the
 * team that dealt picks away, never below zero: starters still count as
 * unfilled and the endgame constraint steers what is left). No trades = the
 * config's slots, untouched.
 */
export function effectiveSlots(state: DraftState, teamIndex: number): DraftConfig["slots"] {
  const slots = state.config.slots;
  if (!state.pickOwners && !(state.config.trades && state.config.trades.length)) return slots;
  const extra = ownedOveralls(state, teamIndex).length - state.config.rounds;
  if (extra === 0) return slots;
  return { ...slots, BN: Math.max(0, (slots.BN ?? 0) + extra) };
}

/** Positions legal for `teamIndex` right now, honoring roster capacity and
 *  the endgame starter constraint. Rookie mode has no roster shape.
 *  A multi-eligible baseball player is legal iff ANY of his positions is in
 *  the set (a 2B/SS seats anywhere a pure 2B could — see canPickPlayer).
 *  `endgame.remaining` lets a projection (odds.ts) evaluate the starter
 *  constraint with a different number of picks left (Infinity = capacity
 *  legality only); the roster itself is still the current one. */
export function legalPositions(
  state: DraftState,
  teamIndex: number,
  endgame?: { remaining: number },
): Set<string> | null {
  if (state.config.mode === "rookie") return null; // everything legal
  const roster = teamRoster(state, teamIndex);
  const slots = effectiveSlots(state, teamIndex);

  if (state.config.sport === "baseball") {
    const elig = rosterEligibility(roster);
    const legal = new Set<string>();
    const fits = rosterFitter(elig, slots);
    for (const pos of BASEBALL_POSITIONS) {
      if (fits([pos])) legal.add(pos);
    }
    legal.add("PICK");
    const remaining = endgame?.remaining ?? remainingPickCount(state, teamIndex);
    const need = baseballUnfilledStarters(elig, slots);
    if (remaining <= need.total && need.total > 0) {
      Array.from(legal).forEach((pos) => {
        if (pos !== "PICK" && !need.positions.has(pos)) legal.delete(pos);
      });
    }
    return legal;
  }

  if (state.config.playoffLimits) {
    return outsideRules().openPositions(roster.map((p) => ({ positions: positionsOf(p), team: p.team })), state.config.playoffLimits);
  }

  const counts = countRoster(roster);
  const legal = outsideMock().openPositions(counts.byPosition, slots);
  legal.add("PICK"); // a startup pick asset takes no slot
  const remaining = endgame?.remaining ?? remainingPickCount(state, teamIndex);
  const need = outsideMock().unfilledStarters(counts.byPosition, slots);
  if (remaining <= need.total && need.total > 0) {
    // Every remaining pick must fill a starting slot.
    Array.from(legal).forEach((pos) => {
      if (pos !== "PICK" && !need.positions.has(pos)) legal.delete(pos);
    });
  }
  return legal;
}

/** Whether a specific player clears the legality set — any eligible position
 *  qualifies. */
export function canPickPlayer(legal: Set<string> | null, p: PoolPlayer): boolean {
  if (!legal) return true;
  if (p.position === "PICK") return legal.has("PICK");
  return positionsOf(p).some((pos) => legal.has(pos));
}

export function applyPick(state: DraftState, playerId: string, auto: boolean): DraftState {
  if (state.complete) throw new Error("draft is complete");
  const overall = currentOverall(state);
  const teamIndex = currentTeam(state);
  const keeperId = state.keepers?.[overall];
  let available = state.available;

  if (keeperId) {
    // Keeper slot: only the kept player can land here, and they were never
    // in `available` (locked off the board at createDraft).
    if (playerId !== keeperId) throw new Error(`pick ${overall} is a keeper slot`);
  } else {
    const idx = state.available.indexOf(playerId);
    if (idx === -1) throw new Error(`player ${playerId} is not available`);
    const player = state.pool.find((p) => p.id === playerId)!;
    const legal = legalPositions(state, teamIndex);
    if (!canPickPlayer(legal, player)) {
      throw new Error(`position ${player.position} doesn't fit this roster`);
    }
    available = [...state.available];
    available.splice(idx, 1);
  }

  const pick: DraftPick = {
    overall,
    round: roundOf(overall, state.config.teams),
    slotInRound: slotInRound(overall, state.config.teams),
    teamIndex,
    playerId,
    auto: keeperId ? true : auto,
  };
  const picks = [...state.picks, pick];
  return {
    ...state,
    available,
    picks,
    complete: picks.length >= state.config.teams * state.config.rounds,
  };
}

/**
 * Record a pick a REAL draft already made (Live Draft mode): the next overall
 * goes to `teamIndex` with `playerId`, whatever our roster model thinks of it.
 * A real room can seat a third catcher or trade a pick we never heard of, so
 * there is no legality check, and a team that is not the slot (or traded-to)
 * owner takes ownership of the pick here. The player must be in the pool and
 * on the board; liveDraft.ts adds the ones the board does not carry first.
 */
export function applyRealPick(state: DraftState, playerId: string, teamIndex: number): DraftState {
  if (state.complete) throw new Error("draft is complete");
  const idx = state.available.indexOf(playerId);
  if (idx === -1) throw new Error(`player ${playerId} is not available`);
  const overall = currentOverall(state);
  let pickOwners = state.pickOwners;
  if (ownerOf(state, overall) !== teamIndex) pickOwners = { ...(pickOwners ?? {}), [overall]: teamIndex };
  const available = [...state.available];
  available.splice(idx, 1);
  const picks = [...state.picks, {
    overall,
    round: roundOf(overall, state.config.teams),
    slotInRound: slotInRound(overall, state.config.teams),
    teamIndex,
    playerId,
    // A person made it, so it reads like a human pick, not a bot's.
    auto: false,
  }];
  return {
    ...state,
    available,
    picks,
    ...(pickOwners ? { pickOwners } : {}),
    complete: picks.length >= state.config.teams * state.config.rounds,
  };
}

// ---------------------------------------------------------------------------
// Bot brain

/** How many recent picks per position (positional-run detector window). */
function recentRun(state: DraftState): Record<string, number> {
  const window = Math.min(6, state.config.teams);
  const recent = state.picks.slice(-window);
  const byId = poolPlayers(state, recent.map((pk) => pk.playerId));
  const out: Record<string, number> = {};
  for (const pk of recent) {
    const pos = byId.get(pk.playerId)?.position;
    if (pos) out[pos] = (out[pos] ?? 0) + 1;
  }
  return out;
}

export function botChoose(state: DraftState): { playerId: string; rngState: number } {
  const teamIndex = currentTeam(state);
  const profile = state.profiles[teamIndex];
  const rng = mulberry32(state.rngState);
  const round = roundOf(currentOverall(state), state.config.teams);
  const { rounds, slots, mode } = state.config;

  const legal = legalPositions(state, teamIndex);
  const roster = teamRoster(state, teamIndex);
  const counts = countRoster(roster);
  const isBaseball = state.config.sport === "baseball";
  const needDed = mode === "rookie" || isBaseball ? {} : outsideMock().unfilledDedicated(counts.byPosition, slots);
  const bbElig = isBaseball ? rosterEligibility(roster) : null;
  const bbNeedTotal = bbElig ? baseballUnfilledStarters(bbElig, slots).total : 0;
  const fillsStarterSeat = bbElig && bbNeedTotal > 0 ? starterFiller(bbElig, slots) : () => false;
  const runs = recentRun(state);

  const byId = new Map(state.pool.map((p) => [p.id, p]));
  // Candidates: best ~40 by blend among legal positions (plus forced needs).
  const scored: { id: string; blend: number }[] = [];
  for (const id of state.available) {
    const p = byId.get(id)!;
    if (!canPickPlayer(legal, p)) continue;
    // Late positions: real rooms take them in the last few rounds. Skip
    // them entirely before then unless the endgame constraint forces them
    // (in which case `legal` is already restricted to them).
    if (mode === "redraft" && takenLate(p.position) && round <= rounds - 4) {
      const forced = legal && Array.from(legal).every((pos) => takenLate(pos) || pos === "PICK");
      if (!forced) continue;
    }
    const blend = blendedRank(p, profile);
    if (blend == null) continue;
    scored.push({ id, blend });
  }
  scored.sort((a, b) => a.blend - b.blend || a.id.localeCompare(b.id));
  const candidates = scored.slice(0, 40);
  if (candidates.length === 0) {
    // Nothing legal with signal (deep endgame) — take best available legal.
    const fallback = state.available.find((id) => canPickPlayer(legal, byId.get(id)!));
    if (!fallback) throw new Error("no legal pick available");
    return { playerId: fallback, rngState: rng.getState() };
  }

  let best: { id: string; score: number } | null = null;
  for (const c of candidates) {
    const p = byId.get(c.id)!;
    const sigma = (p.adpStdev ?? fallbackSigma(c.blend)) * profile.temperament;
    let score = c.blend + gaussian(rng.next.bind(rng)) * sigma;
    // Strategy bot (sharks rooms): the same rank nudge "Pick for me" applies,
    // additive on the sampled score. Standard/casual profiles carry no
    // strategy, so this is a no-op for them.
    if (profile.strategy) {
      score += strategyBias(state.config.sport, profile.strategy, p.position, round, counts.byPosition);
    }
    // Leaguemate priors (item 7c): position timing + club favorite, additive
    // on the same scale. Profiles without them (every draft before 7c, and
    // every room without "Draft against my league") add exactly 0.
    if (profile.positionTiming) {
      score += timingBias(profile.positionTiming, p.position, round, counts.byPosition[p.position] ?? 0);
    }
    if (profile.clubBias) {
      score += clubBonus(profile.clubBias, p.team);
    }

    if (isBaseball) {
      // Same urgency/hoarding shape as below, with need answered by the
      // matcher ("does he fill a starting seat we can't fill today?") since
      // multi-eligibility makes per-position counts meaningless.
      const fillsStarter = fillsStarterSeat(positionsOf(p));
      const have = counts.byPosition[p.position] ?? 0;
      const ded = slots[p.position] ?? 0;
      if (fillsStarter) {
        score -= 2 + round * 0.35;
      } else if (have >= ded + 3) {
        score += 14; // bench hoarding limiter (primary-position depth)
      } else if (bbNeedTotal === 0) {
        score += 3; // starters set — mild depth discount
      }
      if ((runs[p.position] ?? 0) >= 3 && fillsStarter) {
        score -= 3;
      }
    } else if (mode !== "rookie") {
      const ded = slots[p.position] ?? 0;
      const have = counts.byPosition[p.position] ?? 0;
      if ((needDed[p.position] ?? 0) > 0) {
        // Unfilled starting slot: urgency grows as the draft ages.
        score -= 2 + round * 0.35;
      } else if (!takenLate(p.position) && have >= ded + 3) {
        score += 14; // bench hoarding limiter
      } else if (have >= ded) {
        score += 3; // starters set — mild depth discount
      }
      // Positional run: if the room is on a run and this bot still needs one,
      // panic a little (that's what humans do).
      if ((runs[p.position] ?? 0) >= 3 && (needDed[p.position] ?? 0) > 0) {
        score -= 3;
      }
    }

    if (best === null || score < best.score || (score === best.score && c.id < best.id)) {
      best = { id: c.id, score };
    }
  }
  return { playerId: best!.id, rngState: rng.getState() };
}

/** Best legal pick by EXPERT CONSENSUS (ADP fallback) — "pick for me" is the
 *  house's advice, so it optimizes the lens we grade with. */
export function autopickChoose(state: DraftState): string {
  const teamIndex = currentTeam(state);
  const legal = legalPositions(state, teamIndex);
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const round = roundOf(currentOverall(state), state.config.teams);
  let best: { id: string; blend: number } | null = null;
  for (const id of state.available) {
    const p = byId.get(id)!;
    if (!canPickPlayer(legal, p)) continue;
    if (state.config.mode === "redraft" && takenLate(p.position) && round <= state.config.rounds - 4) {
      const forced = legal && Array.from(legal).every((pos) => takenLate(pos) || pos === "PICK");
      if (!forced) continue;
    }
    const blend = p.consensusRank ?? p.adp ?? p.marketRank;
    if (blend == null) continue;
    if (best === null || blend < best.blend || (blend === best.blend && id < best.id)) {
      best = { id, blend };
    }
  }
  if (!best) {
    const fallback = state.available.find((id) => canPickPlayer(legal, byId.get(id)!));
    if (!fallback) throw new Error("no legal pick available");
    return fallback;
  }
  return best.id;
}

/**
 * Rewind the draft to the moment just BEFORE `overall` was picked: recorded
 * picks earlier than that replay exactly onto a fresh state, and the RNG
 * reseeds from (seed ⊕ overall) so the re-simulated future genuinely
 * diverges — a rewind is a what-if, not a repeat. Profiles are identical to
 * the original (same seed), so the room's personalities don't change.
 */
export function rewindTo(state: DraftState, overall: number): DraftState {
  // Trades made with a later pick on the clock are undone: only those applied
  // at or before `overall` (i.e. before pick `overall` was made) survive.
  const trades = tradesOf(state).filter((t) => t.overallAt <= overall);
  const config: DraftConfig = { ...state.config };
  if (trades.length) config.trades = trades;
  else delete config.trades;
  const fresh = createDraft(config, state.pool);
  const reseed = mulberry32((state.config.seed ^ Math.imul(overall, 0x9e3779b9)) >>> 0);
  let s: DraftState = { ...fresh, rngState: reseed.getState() };
  const replay = state.picks
    .filter((pk) => pk.overall < overall)
    .sort((a, b) => a.overall - b.overall);
  for (const pk of replay) {
    // Skip picks createDraft already pre-applied (keepers).
    if (s.picks.some((existing) => existing.overall === pk.overall)) continue;
    s = applyPick(s, pk.playerId, pk.auto);
  }
  return s;
}

/** Run bot picks until the user is on the clock or the draft completes.
 *  Returns the new state plus the picks made (for pick-by-pick animation). */
export function advance(state: DraftState): { state: DraftState; made: DraftPick[] } {
  let s = state;
  const made: DraftPick[] = [];
  while (!s.complete && !isUserOnClock(s)) {
    const keeperId = s.keepers?.[currentOverall(s)];
    if (keeperId) {
      s = applyPick(s, keeperId, true);
    } else {
      const { playerId, rngState } = botChoose(s);
      s = { ...applyPick(s, playerId, true), rngState };
    }
    made.push(s.picks[s.picks.length - 1]);
  }
  return { state: s, made };
}
