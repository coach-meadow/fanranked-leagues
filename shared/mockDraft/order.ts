import type { OrderType } from "./types";

/**
 * Pick-order math. All functions take a 1-based overall pick number and
 * return the 0-based team index on the clock.
 *
 * 3RR (third-round reversal, the dynasty-startup standard): round 1 forward,
 * rounds 2 AND 3 reversed, then normal snake from round 4 (4 forward,
 * 5 reversed, …) — the round-3 repeat compensates the back of round 1.
 * A hosted draft may put that repeat at any round (`rev5`, reversalOrder).
 */

/**
 * Does this round run backwards? The one reversal rule, here and for the hosted engine (draftMath isReverseRound): a
 * snake reverses its even rounds; the reversal round repeats the direction of the round before it and the snake goes
 * on from there, so from that round on the odd rounds reverse.
 */
export function isReversedRound(round: number, reversalRound: number | null): boolean {
  return reversalRound != null && round >= reversalRound ? round % 2 === 1 : round % 2 === 0;
}

/** The room's order for a snake with a reversal round. */
export function reversalOrder(reversalRound: number): OrderType {
  return reversalRound === 3 ? "3rr" : `rev${reversalRound}`;
}

export function roundOf(overall: number, teams: number): number {
  return Math.floor((overall - 1) / teams) + 1;
}

export function slotInRound(overall: number, teams: number): number {
  return ((overall - 1) % teams) + 1;
}

function isForward(round: number, order: OrderType): boolean {
  if (order === "linear") return true;
  if (order === "snake") return round % 2 === 1;
  return !isReversedRound(round, order === "3rr" ? 3 : Number(order.slice(3)));
}

export function teamOnClock(overall: number, teams: number, order: OrderType): number {
  const round = roundOf(overall, teams);
  const slot = slotInRound(overall, teams); // 1-based
  return isForward(round, order) ? slot - 1 : teams - slot;
}

/** Every overall pick number owned by a team (draft-slot column), for the
 *  "your picks" strip and the rookie traded-picks editor. */
export function picksForTeam(teamIndex: number, teams: number, rounds: number, order: OrderType): number[] {
  const out: number[] = [];
  for (let overall = 1; overall <= teams * rounds; overall++) {
    if (teamOnClock(overall, teams, order) === teamIndex) out.push(overall);
  }
  return out;
}

/** The overall pick a team makes in a round (its draft-slot column). */
export function overallFor(round: number, teamIndex: number, teams: number, order: OrderType): number {
  const base = (round - 1) * teams;
  return isForward(round, order) ? base + teamIndex + 1 : base + teams - teamIndex;
}

/**
 * Picks that changed hands before the draft, each a round, the team
 * whose pick it was and the team that owns it now (team indexes), as starting owners by overall pick
 * (DraftConfig.startOwners). A move outside the draft, to or from a team that is not there, or back to its own team is
 * left out.
 */
export function startOwnersFromMoves(moves: readonly { round: number; from: number; to: number }[], teams: number, rounds: number, order: OrderType): Record<number, number> {
  const team = (n: number) => Number.isInteger(n) && n >= 0 && n < teams;
  const out: Record<number, number> = {};
  for (const m of moves) {
    if (!Number.isInteger(m.round) || m.round < 1 || m.round > rounds || !team(m.from) || !team(m.to) || m.from === m.to) continue;
    out[overallFor(m.round, m.from, teams, order)] = m.to;
  }
  return out;
}

/** Every overall pick a team owns before the draft: its draft-slot column less the picks it traded away, plus the ones
 *  it traded for (`startOwners`). */
export function ownedPicks(teamIndex: number, teams: number, rounds: number, order: OrderType, startOwners: Readonly<Record<number, number>> = {}): number[] {
  const out: number[] = [];
  for (let overall = 1; overall <= teams * rounds; overall++) {
    const owner = startOwners[overall] ?? teamOnClock(overall, teams, order);
    if (owner === teamIndex) out.push(overall);
  }
  return out;
}
