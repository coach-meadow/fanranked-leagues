import { siteName, onNameChange } from "../../league-site/identity";
import { mulberry32 } from "./rng";
import { botNamesFor } from "./botNames";
import { strategyLabel } from "./strategyBias";
import type { BaseballStrategyKey } from "./strategyBias";
import { outsideMock } from "./outsideMock";
import type { BotProfile, DraftConfig, DraftState, LeagueStyle } from "./types";

/**
 * CPU room construction: per-bot profiles (signal weights + temperament),
 * league-style presets, strategy bots, curated names and tendency labels.
 *
 * Determinism contract: the profile
 * numbers for `style` absent or "standard" are drawn from the main seeded
 * stream exactly as the original engine drew them, and the returned
 * `rngState` is where botChoose continues. Everything new (name shuffle,
 * strategy-bot seating) draws from a SIDE stream seeded off the same seed,
 * so old saved drafts replay pick-for-pick and new styles stay reproducible.
 */

/** Base signal weights per mode; per-bot jitter is applied on top. Redraft
 *  bots follow ADP (that's what a room of humans does); football dynasty
 *  modes have no live ADP (FFC's dried up) so consensus + market carry it. */
export function baseWeights(
  mode: DraftConfig["mode"],
  sport?: DraftConfig["sport"],
): { wAdp: number; wConsensus: number; wMarket: number } {
  if (mode === "redraft") return { wAdp: 0.6, wConsensus: 0.4, wMarket: 0 };
  // Baseball dynasty rooms (Mock Draft Machine Phase 2): the pool's `adp` IS
  // the board the user picked (boards.ts applyBoard), so the bots draft off
  // it. Consensus keeps the engine's 0.05 minimum plus jitter (a small pull
  // toward the experts); there is no market board in baseball.
  if (sport === "baseball") return { wAdp: 1, wConsensus: 0, wMarket: 0 };
  if (mode === "rookie") return { wAdp: 0, wConsensus: 0.6, wMarket: 0.4 };
  return { wAdp: 0, wConsensus: 0.5, wMarket: 0.5 }; // startup
}

/** Style multipliers/offsets on top of the standard draw. Standard is the
 *  identity so its numbers are byte-for-byte the pre-preset engine. */
export const STYLE_PRESETS: Record<LeagueStyle, {
  temperament: number; wAdp: number; wConsensus: number; wMarket: number; strategyBots: [number, number];
}> = {
  casual: { temperament: 1.4, wAdp: 0.2, wConsensus: 0, wMarket: 0, strategyBots: [0, 0] },
  standard: { temperament: 1, wAdp: 0, wConsensus: 0, wMarket: 0, strategyBots: [0, 0] },
  sharks: { temperament: 0.7, wAdp: 0, wConsensus: 0.15, wMarket: 0.15, strategyBots: [3, 4] },
};

export let LEAGUE_STYLES: Record<LeagueStyle, { label: string; blurb: string }> = {
  casual: { label: "Casual", blurb: "Noisier room that leans on ADP. Reaches happen." },
  standard: { label: "Standard", blurb: `The regular ${siteName()} room.` },
  sharks: { label: "Sharks", blurb: "Tight, consensus-driven room with a few strategy drafters." },
}; onNameChange(() => { LEAGUE_STYLES = {
  casual: { label: "Casual", blurb: "Noisier room that leans on ADP. Reaches happen." },
  standard: { label: "Standard", blurb: `The regular ${siteName()} room.` },
  sharks: { label: "Sharks", blurb: "Tight, consensus-driven room with a few strategy drafters." },
}; });

/** Salt for the side stream (names, strategy seats). Distinct from the
 *  rewind reseed constant so a rewound draft never collides. */
const SIDE_SALT = 0x51ed270b;

const BASEBALL_BOT_STRATEGIES: BaseballStrategyKey[] = ["hitters-first", "ace-anchor", "zero-sp", "punt-saves"];

export type ProfileConfig = Pick<DraftConfig, "seed" | "teams" | "mode"> & Partial<DraftConfig>;

function shuffle<T>(items: readonly T[], next: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Tendency label from a profile's numbers. Strategy wins, then temperament,
 *  then whichever signal the bot trusts most. Copy is plain and short; it
 *  sits in a board column header. */
export function tendencyLabel(p: Pick<BotProfile, "wAdp" | "wConsensus" | "wMarket" | "temperament" | "strategy">): string {
  if (p.strategy) return strategyLabel(p.strategy);
  if (p.temperament > 1.3) return "Reachy";
  if (p.wMarket > 0 && p.wMarket >= p.wConsensus && p.wMarket >= p.wAdp) return "Chases upside";
  if (p.wConsensus > p.wAdp) return "Consensus truther";
  return "Follows ADP";
}

/**
 * Build the room. Returns the profiles plus the main-stream RNG state the
 * draft continues from (createDraft stores it as `rngState`).
 */
export function deriveProfiles(config: ProfileConfig): { profiles: BotProfile[]; rngState: number } {
  const style: LeagueStyle = config.style ?? "standard";
  const preset = STYLE_PRESETS[style];
  const rng = mulberry32(config.seed);
  const base = baseWeights(config.mode, config.sport);
  const profiles: BotProfile[] = [];
  // Main stream: identical draw order to the original engine (jitter is only
  // drawn for signals the mode weights; temperament last).
  for (let t = 0; t < config.teams; t++) {
    const jitter = () => (rng.next() - 0.5) * 0.3;
    profiles.push({
      wAdp: Math.max(0, base.wAdp === 0 ? 0 : base.wAdp + jitter()),
      wConsensus: Math.max(0.05, base.wConsensus + jitter()),
      wMarket: Math.max(0, base.wMarket === 0 ? 0 : base.wMarket + jitter()),
      temperament: 0.75 + rng.next() * 0.7, // 0.75–1.45 × observed σ
    });
  }
  const rngState = rng.getState();

  // Style transform: pure arithmetic on the standard draw.
  if (style !== "standard") {
    for (const p of profiles) {
      p.temperament *= preset.temperament;
      p.wAdp += preset.wAdp;
      p.wConsensus += preset.wConsensus;
      p.wMarket += preset.wMarket;
    }
  }

  // Side stream: names for everyone, strategy seats for sharks.
  const side = mulberry32((config.seed ^ SIDE_SALT) >>> 0);
  const userTeams = new Set(config.userTeams ?? []);
  const cpuTeams: number[] = [];
  for (let t = 0; t < config.teams; t++) if (!userTeams.has(t)) cpuTeams.push(t);

  const names = shuffle(botNamesFor(config.sport), side.next);
  cpuTeams.forEach((t, i) => {
    // A real league's team name (item 7a prefill) wins over the curated
    // list; the shuffle is drawn either way so a name-less seat still gets
    // the same curated name it would have without any teamNames.
    profiles[t].name = leagueTeamName(config, t) ?? curatedName(names, i);
  });
  for (const t of userTeams) if (profiles[t]) profiles[t].name = "You";

  const [minBots, maxBots] = preset.strategyBots;
  // Rookie drafts are too short for the round-indexed bias tables to mean
  // anything, so strategy bots only seat in redraft/startup rooms.
  if (maxBots > 0 && config.mode !== "rookie" && cpuTeams.length > 0) {
    const count = Math.min(cpuTeams.length, minBots + Math.floor(side.next() * (maxBots - minBots + 1)));
    const seats = shuffle(cpuTeams, side.next).slice(0, count);
    const keys: readonly string[] = config.sport === "baseball" ? BASEBALL_BOT_STRATEGIES : outsideMock().botStrategies(config.slots);
    const order = shuffle(keys, side.next);
    seats.forEach((t, i) => {
      profiles[t].strategy = order[i % order.length];
    });
  }

  for (const t of cpuTeams) profiles[t].label = tendencyLabel(profiles[t]);

  // Leaguemate priors (item 7c): per-seat overrides merge last, CPU seats
  // only, no RNG. A fitted override normally carries its own label; one that
  // does not gets the label its merged numbers imply.
  const overrides = config.profileOverrides;
  if (overrides) {
    for (const t of cpuTeams) {
      const o = overrides[t];
      if (!o) continue;
      const { label, ...rest } = o;
      Object.assign(profiles[t], rest);
      profiles[t].label = label ?? tendencyLabel(profiles[t]);
    }
  }

  return { profiles, rngState };
}

/** The i-th CPU seat's curated name. Rooms bigger than the list (baseball
 *  goes to 30 teams; there are 24 names) reuse it with a number, "Name 2",
 *  so no two seats share a name. Seats inside the list are unchanged. */
function curatedName(names: string[], i: number): string {
  const lap = Math.floor(i / names.length);
  const name = names[i % names.length];
  return lap === 0 ? name : `${name} ${lap + 1}`;
}

/** Display name for a team column/toast: the human's teams are "You"; CPU
 *  teams use their curated name; drafts saved without profiles (or a bare
 *  state) fall back to "Team N". */
export function teamName(state: Pick<DraftState, "config" | "profiles">, teamIndex: number): string {
  if (state.config.userTeams.includes(teamIndex)) return "You";
  return leagueTeamName(state.config, teamIndex) ?? state.profiles[teamIndex]?.name ?? `Team ${teamIndex + 1}`;
}

/** The real-league team name for a seat (`config.teamNames`, item 7a), or
 *  null when the draft has none or the entry is blank. */
export function leagueTeamName(config: Pick<DraftConfig, "teamNames">, teamIndex: number): string | null {
  const raw = config.teamNames?.[teamIndex];
  const name = typeof raw === "string" ? raw.trim() : "";
  return name.length > 0 ? name : null;
}

/** Baseball dynasty rooms: the bots' `wAdp` signal is the chosen board,
 *  not an ADP (baseWeights), so the label says so. Display only: the stored
 *  profile label is untouched, so saved drafts replay byte for byte. */
const BOARD_FOLLOWER_LABEL = "Follows Board";

/** Frank-board rooms (frankBoard.ts): `wAdp` is Frank's value rank. */
const FRANK_FOLLOWER_LABEL = "Follows the projections";

/** Tendency label for a CPU team, or null for the human / bare states. */
export function teamLabel(state: Pick<DraftState, "config" | "profiles">, teamIndex: number): string | null {
  if (state.config.userTeams.includes(teamIndex)) return null;
  const label = state.profiles[teamIndex]?.label ?? null;
  if (label !== "Follows ADP") return label;
  if (state.config.adpSource === "frank") return FRANK_FOLLOWER_LABEL;
  const boardRoom = state.config.sport === "baseball" && state.config.mode !== "redraft";
  return boardRoom ? BOARD_FOLLOWER_LABEL : label;
}
