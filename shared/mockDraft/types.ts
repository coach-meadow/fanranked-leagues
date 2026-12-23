import type { PlayerHorizon } from "./horizonValue";

/**
 * Mock Draft Machine — engine types. Everything here is plain-object
 * serializable: draft state round-trips through JSON for pause/resume
 * (localStorage) and the saved-draft recap (mock_drafts table).
 */

import { SPORTS } from "../constants/sports";
import type { MockScoring } from "./scoring";
import type { MockTwoWayRule } from "./twoWay";

export type DraftMode = "redraft" | "rookie" | "startup";
/** "rev5": a hosted snake whose reversal round is 5 (order.ts reversalOrder); "3rr" is that rule at round 3. */
export type OrderType = "snake" | "linear" | "3rr" | `rev${number}`;
export type DraftSport = "football" | "baseball";

/** League-style preset: how the CPU room drafts. `standard` (and absent) is
 *  the original bot room; `casual` is noisier and ADP-bound with no strategy
 *  bots; `sharks` is tighter, leans on consensus/market, and seats 3 to 4
 *  strategy bots. See bots.ts. */
export type LeagueStyle = "casual" | "standard" | "sharks";

/** Which board filled `PoolPlayer.adp` (the pool loader decides; the engine
 *  only records it so recaps and shares reproduce). Absent = fanranked.
 *  `frank`: no ADP for the season yet, so Frank's projected value is the
 *  price (frankBoard.ts). */
export type AdpSource = "fanranked" | "ffc" | "market" | "consensus" | "frank";

/** Generic roster shape: slot key → seat count. Baseball uses
 *  C/1B/2B/3B/SS/MI/CI/OF/UTIL/SP/RP/P/BN. */
export type SlotCounts = Record<string, number>;

/** A draft's sport. One saved before baseball mocks existed names none and is football. */
export const draftSport = (config: { sport?: DraftSport }): DraftSport => config.sport ?? "football";

/** A kept player: locked to `teamIndex`'s pick in `round` — off the board
 *  from pick 1, auto-slotted when that pick arrives. */
export interface KeeperAssignment {
  teamIndex: number;
  round: number;
  playerId: string;
}

export interface DraftConfig {
  mode: DraftMode;
  /** Which sport's roster/position rules apply (draftSport reads it). */
  sport?: DraftSport;
  teams: number;
  /** Total rounds. For redraft/startup this should equal totalRosterSpots
   *  (sum of slots); rookie drafts pick 3–5 rounds with no roster shape. */
  rounds: number;
  order: OrderType;
  /** 0-based team indexes the human controls (v1: exactly one). */
  userTeams: number[];
  /**
   * Rookie-draft traded-pick mode: the exact 1-based OVERALL picks the human
   * controls, overriding the team-based on-clock check. Lets you mirror your
   * real pick ownership (extra 2nds, traded-away 1st). Grading then judges
   * these picks rather than a team's.
   */
  userPicks?: number[];
  /** Keeper-league support (redraft): kept players auto-slot at their
   *  owner's pick in the given round. */
  keepers?: KeeperAssignment[];
  /**
   * Picks that changed hands before the draft: overall pick -> the
   * team that owns it. The draft-slot team owns every other pick; trades made in the room apply on top. Absent on
   * every draft before it. Built by order.ts startOwnersFromMoves; a saved draft's is checked (trades.ts
   * validateStartOwners).
   */
  startOwners?: Record<number, number>;
  slots: SlotCounts;
  /** RNG seed — same seed + same pool = identical draft, which makes
   *  results replayable/shareable. */
  seed: number;
  /** League-style preset (bot temperament / weights / strategy bots).
   *  Absent = "standard" = the pre-preset engine, so old saved drafts
   *  replay identically. */
  style?: LeagueStyle;
  /** ADP source the pool loader used to fill `adp`. Absent = "fanranked". */
  adpSource?: AdpSource;
  /**
   * Real-league team names by team index (Mock Draft v2 item 7a, "Use my
   * league"): `teamName()` prefers these over the curated bot names, and
   * `deriveProfiles` seats them as the CPU profiles' names. Absent, empty
   * or blank entries fall back to the curated list, so standard drafts are
   * unchanged. The human's teams still display as "You".
   */
  teamNames?: string[];
  /** A hosted league's team colors and managers by seat: the room's board washes each
   *  open pick in its holder's soft color and names the holder and manager on a traded one.
   */
  teamColors?: (string | null)[];
  teamManagers?: (string | null)[];
  /**
   * The real league's name when the setup was prefilled from "Use my league"
   * (item 7a). Display only (the recap's "vs your league" section and the
   * share card's tag, item 7d); never read by the engine.
   */
  leagueName?: string;
  /**
   * Baseball dynasty mocks (Mock Draft Machine Phase 2): the season the
   * draft's values are read for (the value horizon's season one), frozen at
   * start so a saved recap reads the same years later. Display only; never
   * read by the engine.
   */
  dynastySeason?: number;
  /**
   * Per-seat profile overrides (Mock Draft v2 item 7c, leaguemate priors):
   * 0-based team index -> the fields to lay over that seat's derived
   * profile. `deriveProfiles` merges these LAST (after style presets, names
   * and strategy seats), never for the human's teams, and draws nothing from
   * the RNG for them, so a draft saved with overrides replays pick-for-pick
   * and a draft without them is byte-identical to before. Built by
   * priors.ts `applyLeaguePriors` from a league's fitted profiles.
   */
  profileOverrides?: Record<number, Partial<BotProfile>>;
  /**
   * "Run it back" lineage (Mock Draft v2 item 6): set when this draft re-ran
   * a saved draft with the same seed and bots but different human choices.
   * Stored inside the config JSON (no DDL); the shape is validated by the save
   * route (see shared/mockDraft/compare.ts).
   */
  lineage?: {
    parentDraftId: string;
    variant: { kind: "strategy" | "slot" | "manual"; label: string };
  };
  /**
   * Pick trades made during the draft (Mock Draft v2 item 5), in the order
   * they were accepted. Persisted INSIDE the config JSON (no DDL; the save
   * route posts `state.config` as-is and validates the shape) so shared and
   * compared drafts re-derive pick ownership with `replayOwners(config)`.
   * `applyTrade` is the only writer: it appends here AND to `state.trades`
   * (the same array). Absent = no trades = identity ownership.
   */
  trades?: TradeRecord[];
  /**
   * Baseball scoring format (Mock Draft Machine P1 item 2): Roto with chosen
   * categories, H2H Categories, H2H Points or Total Points. Read by the
   * recap's projected standings only; the bots draft the same either way.
   * Absent = the original standard 5x5 roto room, so every saved draft reads
   * as before. Always written through scoring.ts `normalizeScoring`.
   */
  scoring?: MockScoring;
  /**
   * Mock vs Frank (football playoff spec 5.9, D10): the Playoff Draft's position limits. When set, a team may draft any
   * position still under its limit (every player scores), and the roster slots only steer the bots' needs.
   */
  playoffLimits?: Record<string, number>;
  /**
   * Two-way players (P1 item 4): "one" = Ohtani is one pick that scores both
   * lines (the pool was built with twoWay.ts `applyTwoWayRule`); "two" or
   * absent = the two records draft and score apart, as every older draft did.
   */
  twoWay?: MockTwoWayRule;
  /**
   * A followed real draft that is not a regular draft.
   * "first-year" and "supplemental" are a dynasty league's drafts over the players nobody holds, after every roster
   * was filled (filledBeforeDraft); "keeper" is a draft with kept slots. Picks grade against the draft's own pool at
   * its own pick numbers (grades.ts draftExpectations). Absent = a regular draft, and every mock.
   */
  draftKind?: DraftKind;
  /**
   * A followed best ball league's counted weekly lineup, on its own spot keys (Live Draft, bestBall.ts
   * BestBallRules.slots). The host lists every roster spot of a best ball league as a starter (TRAX10: 60 spots for a
   * 40-round draft), so `slots` is no lineup there: the grade's lineup holes and the Starters line read this one
   * (bestBall.ts bestBallFill). Absent = `slots` is the lineup, as in every mock.
   */
  bestBallLineup?: Record<string, number>;
}

/** What kind of real draft a followed draft is, when it is not a regular one (DraftConfig.draftKind). */
export type DraftKind = "first-year" | "supplemental" | "keeper";

/** True for a followed draft over the players nobody holds (a first-year or supplemental draft): every team filled
 *  its roster before it, so the draft's picks alone make no lineup. */
export function filledBeforeDraft(config: Pick<DraftConfig, "draftKind">): boolean {
  return config.draftKind === "first-year" || config.draftKind === "supplemental";
}

/** True when a draft fills no roster shape: a rookie mock, or a followed first-year or supplemental draft. Lineup
 *  holes, projected standings, position strength and the starters' window read nothing there. */
export function rosterless(config: Pick<DraftConfig, "mode" | "draftKind">): boolean {
  return config.mode === "rookie" || filledBeforeDraft(config);
}

/**
 * A pick-for-pick offer between two teams. `from` is the proposer (v1: always
 * the human), `give` the overalls that move from → to, `get` the overalls
 * that move to → from. Overalls are 1-based, not yet made, not keeper slots.
 */
export interface TradeOffer {
  from: number;
  to: number;
  give: number[];
  get: number[];
}

/** An accepted, applied trade: the offer plus when it happened and what each
 *  side was worth on the sport pick chart (trades.ts `valueOfPicks`). */
export interface TradeRecord extends TradeOffer {
  /** `currentOverall(state)` when the trade was applied (the next pick to be
   *  made). Rewinding to an earlier overall undoes the trade. */
  overallAt: number;
  /** Chart value of `give` (what `from` sent). */
  valueGive: number;
  /** Chart value of `get` (what `from` received). */
  valueGet: number;
}

/** One draftable asset. Rookie-pick assets in startup drafts use position
 *  "PICK" and never consume a roster slot. */
export interface PoolPlayer {
  id: string;
  /** What a row off the board says where a drafted row says Drafted: "Rostered" for a player already on a team (All Players). */
  takenLabel?: string;
  name: string;
  /** Primary position. Football: QB | RB | WR | TE | K | DST | PICK.
   *  Baseball: C | 1B | 2B | 3B | SS | OF | DH | SP | RP | PICK. */
  position: string;
  /** Baseball multi-position eligibility (a 2B/SS fills either slot plus
   *  MI/UTIL). Absent/empty = [position]. Football never sets it. */
  positions?: string[];
  /** A hosted league's commissioner set these positions (shared/hosted/commishOverrides.ts), so the room says so. */
  posOverride?: boolean;
  team: string | null;
  /** Hosted live rooms only: where a college, high school or overseas player plays, as the draft's pool
   *  sends it (draftPoolRows `club`); the room prints it in place of "FA". Mock drafts never set it.
   */
  club?: string | null;
  bye: number | null;
  /** The rank the bots center on. Redraft and football: ADP. Baseball
   *  dynasty pools: the chosen board's rank inside the pool (boards.ts
   *  `applyBoard`: Blended, Staff, Consensus or My Rankings), never an ADP;
   *  the room shows `frRank` and `expertRank` instead. */
  adp: number | null;
  adpStdev: number | null;
  consensusRank: number | null;
  marketRank: number | null;
  /** Hosted live rooms only (Nov 2026): the redraft market's ADP where the draft's pool sends it (a keeper or redraft
   *  league's draft), for Best Value. `adp` stays the room's board rank there; mock drafts never set this. */
  marketAdp?: number | null;
  /** Hosted live rooms only: on the injured list / a prospect off an active MLB roster.
   *  Draftable either way; the room shows a tag. Mock drafts never set them.
   */
  onIl?: boolean;
  prospect?: boolean;
  /**
   * Baseball dynasty pools only (Mock Draft Machine Phase 2, see
   * dynastyPool.ts); redraft pools never set them, so their rows, saved
   * drafts and fixtures are unchanged. Display + value-horizon inputs; the
   * engine never reads them.
   */
  age?: number | null;
  /** First MLB season expected (prospects). */
  eta?: number | null;
  /** Minor-league level on the last roster sync (AAA, AA, A+, A, ROK). */
  level?: string | null;
  /** In the newest first-year player draft class. */
  fypd?: boolean;
  /** Season-long consensus rank (the one-year lens). */
  redraftRank?: number | null;
  /** Staff dynasty rank, dynasty consensus fallback (rankValue.ts). */
  dynastyValueRank?: number | null;
  /** FR Rank: the player's rank on the published FanRanked staff dynasty
   *  board, the exact number /dynasty-rankings shows. Null = not on it.
   *  Display only (the room's FR Rank column). */
  frRank?: number | null;
  /** Expert Consensus: the dynasty consensus rank from the consensus owner
   *  (server/storage/consensusMath.ts), the "vs the field" number on
   *  /dynasty-rankings. Display only. */
  expertRank?: number | null;
  /** Value horizon, computed on the server when the dynasty pool is built
   *  (shared/mockDraft/horizonValue.ts): finished 1/3/5-season values and the
   *  Dynasty Window seasons. Absent in redraft/football pools and in dynasty
   *  drafts saved before Oct 6 2026 (the horizon sort and recap then hide). */
  horizon?: PlayerHorizon | null;
}

/** A player's full eligibility list — `positions` when carried, else the
 *  primary position alone. */
export function positionsOf(p: Pick<PoolPlayer, "position" | "positions">): string[] {
  return p.positions && p.positions.length ? p.positions : [p.position];
}

export interface DraftPick {
  /** 1-based overall pick number. */
  overall: number;
  /** 1-based round. */
  round: number;
  /** 1-based slot within the round (draft-board column). */
  slotInRound: number;
  teamIndex: number;
  playerId: string;
  /** True when the engine picked (bot turn or user autopick). */
  auto: boolean;
}

/** Per-bot drafting personality: how much it trusts each signal, plus how
 *  noisy it is. Derived deterministically from the seed (bots.ts). */
export interface BotProfile {
  wAdp: number;
  wConsensus: number;
  wMarket: number;
  /** Noise multiplier on the per-player sigma (1 = FFC's observed stdev). */
  temperament: number;
  /** Named draft strategy this bot leans into (sharks rooms). Applied in
   *  botChoose via the same bias tables as "Pick for me". Absent = none. */
  strategy?: string;
  /** Curated team name (botNames.ts); "You" for the human's teams. */
  name?: string;
  /** Tendency label derived from weights/temperament/strategy ("Follows
   *  ADP", "Reachy", "Zero RB", ...). Absent for the human's teams. */
  label?: string;
  /**
   * Leaguemate prior (Mock Draft v2 item 7c): mean round of this drafter's
   * FIRST pick at each position in their real drafts. botChoose pulls the
   * bot toward a position when its usual round arrives and pushes it away
   * before then (strategyBias.ts `timingBias`). Absent = no timing prior.
   */
  positionTiming?: Record<string, number>;
  /**
   * Leaguemate prior: club (NFL/MLB team code) -> excess picks of that club
   * over an even spread in their real drafts. A small additive bonus in
   * botChoose (`clubBonus`). Absent = no club prior.
   */
  clubBias?: Record<string, number>;
}

export interface DraftState {
  config: DraftConfig;
  /** A hosted draft's pick on the clock when it sits behind picks already made: a skipped pick on its last clock, at
   *  the end of the board. Unset, the pick on the clock follows `picks`. */
  clockOverall?: number;
  pool: PoolPlayer[];
  /** playerIds still on the board. */
  available: string[];
  picks: DraftPick[];
  profiles: BotProfile[];
  /** Mulberry32 internal state — persisted so resume continues the exact
   *  same random sequence. */
  rngState: number;
  /** overall pick number → kept playerId (derived from config.keepers at
   *  createDraft; kept players are never in `available`). */
  keepers?: Record<number, string>;
  /**
   * Pick ownership after trades: overall → 0-based team index. Only traded
   * picks (and, in rookie `userPicks` drafts, the human's controlled picks)
   * carry an entry; every other overall belongs to its draft-slot team
   * (order.ts `teamOnClock`). Absent = identity = every draft made before
   * trades existed. Read through engine.ts `ownerOf` / `userControls`, never
   * directly (old in-progress states have no map and derive it from
   * `config.userPicks` / `config.trades`).
   */
  pickOwners?: Record<number, number>;
  /** Trade log, same array as `config.trades` (see DraftConfig.trades). */
  trades?: TradeRecord[];
  complete: boolean;
}

export interface PickGrade {
  overall: number;
  playerId: string;
  /** overall − boardRank: positive = value (you got him LATER than his
   *  price — rank 10 at pick 13 is +3), negative = reach. */
  vsAdp: number | null;
  vsConsensus: number | null;
  note: "steal" | "value" | "fair" | "reach" | "big-reach" | null;
}

export interface TeamGrade {
  teamIndex: number;
  letter: string;
  score: number;
  valuePoints: number;
  reachPoints: number;
  startersFilled: number;
  startersTotal: number;
  bestPick: PickGrade | null;
  worstPick: PickGrade | null;
  picks: PickGrade[];
}

/** Real baseball positions a player can carry (slot keys like MI/CI/UTIL/P
 *  are composites, not player positions). */
export const BASEBALL_POSITIONS = SPORTS.baseball.rosterPositions;

const REAL_BASEBALL_POSITIONS = new Set<string>(BASEBALL_POSITIONS);

/** Canonicalize a stored or provider position list to engine positions
 *  (LF/CF/RF fold to OF, UT/UTIL to DH, a bare P to SP; anything else that
 *  is not a real position drops). */
export function normBaseballPositions(raw: string[] | null | undefined): string[] {
  const out: string[] = [];
  for (const rawPos of raw ?? []) {
    const p = rawPos.toUpperCase();
    const mapped =
      p === "LF" || p === "CF" || p === "RF" ? "OF"
      : p === "UT" || p === "UTIL" ? "DH"
      : p === "P" ? "SP"
      : p;
    if (REAL_BASEBALL_POSITIONS.has(mapped) && !out.includes(mapped)) out.push(mapped);
  }
  return out;
}

export function totalRosterSpots(slots: SlotCounts): number {
  let total = 0;
  for (const n of Object.values(slots)) total += n;
  return total;
}

/** NFBC-style 23-round 5×5 roster: 2 C, the four infield spots plus MI/CI,
 *  five OF, a UTIL bat, and nine undifferentiated P slots. */
export const DEFAULT_BASEBALL_SLOTS: SlotCounts = {
  C: 2, "1B": 1, "2B": 1, "3B": 1, SS: 1, MI: 1, CI: 1, OF: 5, UTIL: 1,
  SP: 0, RP: 0, P: 9, BN: 0,
};
