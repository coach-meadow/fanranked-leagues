/**
 * The seam for a second sport in the mock draft engine: the part of a draft whose rules are not baseball's (its starting
 * slots, its strategies, its bots' names). The engine asks here for any draft whose sport is not baseball. The game plugs
 * in at boot on the server and as its own pages load in the browser, as shared/hosted/outsideRules.ts does for leagues.
 */
import type { PoolPlayer, SlotCounts } from "./types";

/** A strategy "Pick for me" can follow, or a bot can draft by. */
export interface StrategyCopy { label: string; blurb: string }

/** One of the user's picks as the strategy read sees it. */
export interface PickedPosition { round: number; position: string }

/** What the draft room shows for a sport: the strategies and where the choice is kept, the position chips, the position
 *  order of the team panel and the first-run tour. */
export interface MockRoomSetup {
  strategies: Record<string, StrategyCopy>;
  strategyStorageKey: string;
  defaultStrategy: string;
  filterPos: readonly string[];
  rosterPos: readonly string[];
  tour: readonly { target: "ticker" | "queue" | "timer" | "board"; title: string; body: string }[];
}

export interface OutsideMock {
  /** Every starting slot, in the order the needs meter lists them. */
  slotOrder: readonly string[];
  /** Seats filled per starting slot, and the players left for the bench. */
  starterFill(roster: readonly PoolPlayer[], slots: SlotCounts): { fill: Record<string, number>; benchUsed: number };
  /** Open starting seats, and the positions that fill one. */
  unfilledStarters(byPosition: Record<string, number>, slots: SlotCounts): { total: number; positions: Set<string> };
  /** Open seats per position that has seats of its own. */
  unfilledDedicated(byPosition: Record<string, number>, slots: SlotCounts): Record<string, number>;
  /** The positions a roster has room for. */
  openPositions(byPosition: Record<string, number>, slots: SlotCounts): Set<string>;
  /** The best starting lineup's worth, given each player's own. */
  lineupValue(roster: readonly PoolPlayer[], slots: SlotCounts, worth: (p: PoolPlayer) => number): number;
  /** Positions every team takes last: never chased early, never graded. */
  latePositions: ReadonlySet<string>;
  /** Positions the recap compares team by team. */
  strengthPositions: readonly string[];
  /** Positions a drafter times on purpose, for a leaguemate's one-line read. */
  timedPositions: readonly string[];
  /** A host's position code in this game's own, or null when it is not drafted. */
  position(code: string): string | null;
  /** Clubs in the league, for spotting a drafter's favorite. */
  clubs: number;
  /** How far a strategy moves a position's rank (negative pulls it in). */
  strategyBias(strategy: string, position: string, round: number, have: Record<string, number>): number;
  /** The strategies a sharp room's bots draft by, under these slots. */
  botStrategies(slots: SlotCounts | undefined): readonly string[];
  /** The strategies a finished draft resembled. */
  classify(picks: readonly PickedPosition[], slots: SlotCounts): string[];
  botNames: readonly string[];
  room: MockRoomSetup;
  /** The recap's line above the title, and its Keep Going links. */
  recap: { heading: string; links: readonly { href: string; label: string }[] };
}

let plugged: OutsideMock | null = null;

/** Plugs the sport in, or takes it out with null. */
export function setOutsideMock(game: OutsideMock | null): void { plugged = game; }

/** The plugged-in sport. Asked only for a draft that is not baseball, so a missing plug is a wiring mistake and throws. */
export function outsideMock(): OutsideMock {
  if (!plugged) throw new Error("This draft's sport is not part of this site.");
  return plugged;
}

/** A position every team takes last. Never one in baseball. */
export const takenLate = (position: string): boolean => plugged?.latePositions.has(position) ?? false;

/** A strategy's label in the plugged-in sport, if it has that strategy. */
export const outsideStrategy = (key: string): StrategyCopy | undefined => plugged?.room.strategies[key];

/** The plugged-in sport's strategy with this label, if any. */
export const outsideStrategyKey = (label: string): string | undefined =>
  Object.entries(plugged?.room.strategies ?? {}).find(([key, s]) => key !== plugged?.room.defaultStrategy && s.label === label)?.[0];
