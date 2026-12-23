/**
 * Conditional picks and swap rights (trade engine plan 6.1). Pure rules
 * shared by the server and the trade table: the four condition kinds a
 * league can allow, their shape, how they read, how they resolve, and how
 * a conditional pick is priced as an expected outcome.
 *
 *   finish   the pick becomes `toRound` if the original team finishes at
 *            `place` or worse (1 = best), read from the final standings
 *   protect  top-N protected: if the pick lands inside the top N once the
 *            order is set, the holder gets the same round next season instead
 *   usage    the pick becomes `toRound` if `playerId` reaches `games` (or
 *            `innings`) for `franchiseId` this season
 *   swap     an asset of its own: the holder may swap the two picks (same
 *            season and round) for the better slot once the order is set
 */
import type { PickCondition } from "../models/hostedDraftPicksV2";
import { futurePickSeasons, type PickLeague } from "./trades";
import { ordinal } from "./ordinal";

export const CONDITION_KINDS = ["finish", "protect", "usage", "swap"] as const;
export type ConditionKind = typeof CONDITION_KINDS[number];
/** The condition names League Settings' chips (in Title Case), the Rules tab, the rules summary and trade refusals use. */
export const CONDITION_LABELS: Record<ConditionKind, string> = {
  finish: "Finish upgrades",
  protect: "Top-N protection",
  usage: "Games played upgrades",
  swap: "Swap rights",
};
/** A condition's name inside a sentence or list: "top-N protection". */
export const conditionInText = (k: ConditionKind): string => CONDITION_LABELS[k].charAt(0).toLowerCase() + CONDITION_LABELS[k].slice(1);

/** The condition kinds a league allows (settings.trades.conditions; every kind by default). */
export function resolveConditionKinds(settings: any): ConditionKind[] {
  const v = settings?.trades?.conditions;
  if (!Array.isArray(v)) return [...CONDITION_KINDS];
  return CONDITION_KINDS.filter((k) => v.includes(k));
}

/** The condition kinds a league can offer at all (X08): one that trades only its coming draft's picks has no later
 *  pick for protection to roll into and no season after the draft to settle finish or usage, so swap rights only. */
export const offeredConditionKinds = (league: PickLeague): readonly ConditionKind[] => futurePickSeasons(league) > 0 ? CONDITION_KINDS : ["swap"];
/** The kinds a league allows: the commissioner's list (settings.trades.conditions) within what it can offer. */
export function allowedConditionKinds(league: PickLeague): ConditionKind[] {
  const offered = offeredConditionKinds(league);
  return resolveConditionKinds(league.settings).filter((k) => offered.includes(k));
}

/**
 * The terms a new condition opens with on the trade table, before the manager edits them: finishing in the bottom
 * half, one round better (round 1 stays round 1), top-3 protected, 20 games.
 */
export function newPickCondition(kind: PickCondition["kind"], at: { teams: number; round: number }): PickCondition {
  return { kind, place: Math.ceil(at.teams / 2), toRound: Math.max(1, at.round - 1), ...(kind === "protect" ? { top: 3 } : kind === "usage" ? { games: 20 } : {}) };
}

/** The kinds a pick can carry as a condition on the trade table (swap rights are an asset of their own). */
export type PickConditionKind = Exclude<ConditionKind, "swap">;
/** The trade table's condition menu, as it words each kind. */
export const CONDITION_OPTIONS: Record<PickConditionKind, string> = {
  finish: "Upgrades if the original team finishes low",
  protect: "Top-N protected",
  usage: "Upgrades on a traded player's games",
};
/** The rounds a condition may move a pick to: 1 through this many. */
export const CONDITION_ROUNDS = 40;
/** The league size a condition's place and top are checked against: the league's teams, 12 when unset, never below 2. */
export const conditionTeams = (teamCount: number | null | undefined): number => Math.max(2, Number(teamCount) || 12);
/** The bounds of each term a condition takes, inclusive, in a league of `teams` teams. */
export function conditionLimits(teams: number) {
  return { place: { min: 1, max: teams }, toRound: { min: 1, max: CONDITION_ROUNDS }, top: { min: 1, max: teams }, games: { min: 1, max: 162 }, innings: { min: 1, max: 300 } };
}
export type ConditionTerm = keyof ReturnType<typeof conditionLimits>;
/** The terms the trade table asks for with each kind, in its order. Usage also names a traded player (`playerId`) and the team he goes to (`franchiseId`). */
export const CONDITION_TERMS: Record<PickConditionKind, ConditionTerm[]> = { finish: ["place", "toRound"], protect: ["top"], usage: ["games", "toRound"] };

/** Shape check for a condition on a pick asset. */
export function validateCondition(c: any, ctx: { teams: number; round: number; rounds: number; allowed: ConditionKind[] }): string | null {
  if (!c || typeof c !== "object") return "condition must be an object";
  if (!["finish", "protect", "usage"].includes(c.kind)) return `unknown condition kind ${c.kind}`;
  if (!ctx.allowed.includes(c.kind)) return `this league does not allow ${conditionInText(c.kind as ConditionKind)}`;
  const int = (v: any, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
  const lim = conditionLimits(ctx.teams);
  if (c.kind === "finish") {
    if (!int(c.place, lim.place.min, lim.place.max)) return `finish place must be 1 to ${ctx.teams}`;
    if (!int(c.toRound, 1, ctx.rounds) || c.toRound === ctx.round) return "the upgraded round must be a different round";
  }
  if (c.kind === "protect" && !int(c.top, lim.top.min, lim.top.max)) return `protected top must be 1 to ${ctx.teams}`;
  if (c.kind === "usage") {
    if (typeof c.playerId !== "string" || !c.playerId) return "usage needs a player";
    if (typeof c.franchiseId !== "string" || !c.franchiseId) return "usage needs the team the games count for";
    if (!(int(c.games, lim.games.min, lim.games.max) || int(c.innings, lim.innings.min, lim.innings.max))) return `usage needs games (1 to ${lim.games.max}) or innings (1 to ${lim.innings.max})`;
    if (!int(c.toRound, 1, ctx.rounds) || c.toRound === ctx.round) return "the upgraded round must be a different round";
  }
  return null;
}

/** How a condition reads on a row. */
export function describeCondition(c: PickCondition, pick: { season: number; round: number; originalFranchiseId: string }, names: (id: string) => string, playerName?: (id: string) => string): string {
  const better = (r: number) => (r < pick.round ? "becomes" : "drops to");
  if (c.kind === "finish") return `${better(c.toRound ?? pick.round)} a round ${c.toRound} pick if ${names(pick.originalFranchiseId)} finishes ${ordinal(c.place ?? 1)} or worse`;
  if (c.kind === "protect") return `top-${c.top} protected: inside the top ${c.top} it becomes ${names(pick.originalFranchiseId)}'s ${pick.season + 1} round ${pick.round} pick`;
  if (c.kind === "usage") return `${better(c.toRound ?? pick.round)} a round ${c.toRound} pick if ${playerName ? playerName(c.playerId ?? "") : c.playerId} reaches ${c.innings ? `${c.innings} innings` : `${c.games} games`} for ${names(c.franchiseId ?? "")}`;
  return "";
}

/** Conditions as one line, as the trade screens print them: each one's words, joined by semicolons, the first letter capitalized. Null with none. */
export function conditionsLine(conds: readonly PickCondition[], pick: { season: number; round: number; originalFranchiseId: string }, names: (id: string) => string, playerName?: (id: string) => string): string | null {
  const line = conds.map((c) => describeCondition(c, pick, names, playerName)).join("; ");
  return line ? `${line.charAt(0).toUpperCase()}${line.slice(1)}` : null;
}

export interface ConditionFacts { finalPlace?: number | null; teams: number; slotNo?: number | null; games?: number | null; innings?: number | null }

/** Met, unmet, or null when the facts are not in yet. */
export function conditionOutcome(c: PickCondition, f: ConditionFacts): boolean | null {
  if (c.kind === "finish") return f.finalPlace == null ? null : f.finalPlace >= (c.place ?? 1);
  if (c.kind === "protect") return f.slotNo == null ? null : f.slotNo <= (c.top ?? 0);
  if (c.kind === "usage") {
    if (c.innings) return f.innings == null ? null : f.innings >= c.innings;
    return f.games == null ? null : f.games >= (c.games ?? 0);
  }
  return null;
}

/** The chance a condition lands, from what the standings and the stats say today. */
export function conditionChance(c: PickCondition, now: { place?: number | null; teams: number; projectedSlot?: number | null; games?: number | null; innings?: number | null }): number {
  if (c.kind === "finish") {
    if (now.place == null) return 0.5;
    const gap = (c.place ?? 1) - now.place; // positive: the team sits above the line
    return Math.max(0.1, Math.min(0.9, 0.5 - gap / Math.max(3, now.teams / 2)));
  }
  if (c.kind === "protect") {
    if (now.projectedSlot == null) return 0.3;
    return now.projectedSlot <= (c.top ?? 0) ? 0.7 : 0.2;
  }
  if (c.kind === "usage") {
    const have = c.innings ? now.innings : now.games, need = c.innings ? c.innings : c.games ?? 0;
    if (have == null || !need) return 0.5;
    return Math.max(0.1, Math.min(0.95, have / need));
  }
  return 0.5;
}

/** Expected value of a conditional pick: the base pick, moved toward the upgraded pick by the chance it lands. */
export function conditionalValue(base: { value: number; lo: number; hi: number }, upgraded: { value: number; lo: number; hi: number }, chance: number): { value: number; lo: number; hi: number } {
  const p = Math.max(0, Math.min(1, chance));
  const r1 = (n: number) => Math.round(n * 10) / 10;
  return { value: r1(base.value + p * (upgraded.value - base.value)), lo: r1(Math.min(base.lo, upgraded.lo)), hi: r1(Math.max(base.hi, upgraded.hi)) };
}

/** A swap right is worth about half the gap between the two picks to its holder. */
export function swapValue(mine: number, theirs: number): number {
  return Math.round(Math.max(0, theirs - mine) * 0.5 * 10) / 10;
}

/** The Draft Picks card's list of open conditions and swap rights (moved from client PicksBoard.tsx, Nov 14 2026). */
export const PENDING_CONDITIONS_TITLE = "Conditions and Swap Rights";

/** One open condition or swap right as the Draft Picks card lists it: "2027 1st from Northside, held by Bob's Team: <its words>". */
export function pendingConditionLine(item: PendingConditionItem, names: (id: string) => string): string {
  return `${item.pick}${pendingConditionRest(item, names)}`;
}
/** The line after the pick's own label, which the website sets in bold: " from Northside, held by Bob's Team: <its words>". */
export function pendingConditionRest(item: PendingConditionItem, names: (id: string) => string): string {
  return ` from ${names(item.originalFranchiseId)}, held by ${names(item.holderFranchiseId)}: ${item.text}`;
}
export interface PendingConditionItem { pick: string; originalFranchiseId: string; holderFranchiseId: string; text: string }
