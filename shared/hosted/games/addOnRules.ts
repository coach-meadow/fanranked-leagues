/** What a side game tells the shared rules about itself, and the settings each one keeps in `settings.game`. The list of games is shared/hosted/addOnGames.ts. */
import type { KindInfo } from "../funRules";
import type { SetupTier } from "../playoffDraftTiers";
import type { RosterSlots } from "../rosterSlots";
import type { MultiplierRound } from "../roundMultipliers";
import type { GameRead, RulesDoc } from "./rulesText";

export type GameMode = "season" | "postseason";

export interface AddOnRules {
  /** `hosted_leagues.kind`. */
  kind: string;
  /** Its row in the kind registry (KIND_REGISTRY, shared/hosted/funRules.ts). */
  row: Omit<KindInfo, "kind" | "sport" | "family">;
  /** The most members a new league takes, until its commissioner says otherwise. */
  maxMembers: number;
  /** The settings its rules text reads where there is no league yet. */
  defaultGame: GameRead;
  /** A new league's `settings.game`. */
  settings(mode: GameMode): { kind: string };
  /** Its rules page, from a league's settings (or defaultGame). */
  rules(game: unknown, mode: GameMode): RulesDoc;
  /** The Join page's Scoring line, where it follows the league's settings. */
  scoringTile?(game: unknown): string;
}

export interface LongBallGame {
  kind: "long_ball";
  weights: Record<string, number>;
  hrFloorFt: number;
  longestBombBonus: number;
  /** "weekly_swap" is a legacy stored value (the swap was never built); the engine reads it as "none" (longBallMoves). */
  moves: "none" | "weekly_swap";
  fallbackDistanceFt: number;
  multipliers: Record<MultiplierRound, number>;
}

export interface OneAndDoneGame {
  kind: "one_and_done";
  usesPerPlayer: number;
  hitterWeights: Record<string, number>;
  pitcherWeights: Record<string, number>;
  pickAheadDays: number;
  minGames: number;
  mulligans: number;
  /** Game days auto-pick may fill per member; unset reads as 3. */
  autoPickDays?: number;
  alternates: boolean;
  multipliers: Record<MultiplierRound, number>;
  promo?: { threshold: number; prizeText: string; unlockedAt: string | null };
}

export interface BoxDef { id: string; label: string; playerIds: string[]; slot: "H" | "P" }
export interface OctoberBoxGame {
  kind: "october_box";
  boxes: BoxDef[];
  boxesStandIn?: boolean;               // boxes built from the field as it stands today (testing); rebuilt when the real field is set
  /** The real clubs the boxes were built from; fewer than twelve means a stand-in set. */
  boxesFieldIds?: number[];
  maxPerTeam: number;
  swapsAfterDS: number;
  hitterWeights: Record<string, number>;
  pitcherWeights: Record<string, number>;
  multipliers: Record<MultiplierRound, number>;
  bracket: { enabled: boolean; points: Record<MultiplierRound, number> };
}

export interface PlayoffDraftGame {
  kind: "playoff_draft";
  format: "points" | "roto";
  weights: Record<string, number>;      // points leagues (hitter + pitcher keys are distinct)
  categories: string[];                 // roto leagues
  teamIds: number[];                    // the playoff field; empty = use the schedule
  rounds: number;
  multipliers: Record<MultiplierRound, number>;   // points leagues only
  /** Legacy hitter/pitcher caps; superseded by rosterSlots when set. */
  positionLimits?: { maxPitchers?: number | null; maxHitters?: number | null };
  /** Playoff readiness B1: who scores each day. "starters" = the seated lineup; "all" = every rostered player (the old rule). */
  lineups?: "starters" | "all";
  /** Commissioner roster shape: C/1B/2B/3B/SS/OF/UTIL/SP/RP/P/BN + IR/MiLB. */
  rosterSlots?: RosterSlots;
  /** In-season adds/drops: "open" (default) or "none". */
  moves?: "open" | "none";
  /** Trades: only a league that picked a setup tier stores this; Advanced toggles it, Simple and Medium are "none". */
  trades?: "open" | "none";
  /** How Teams Are Built: unset on leagues that predate it (derived from the fields above; see shared/hosted/playoffDraftTiers.ts). */
  setupTier?: SetupTier;
}
