/**
 * Draft legality (Best Ball 40 plan R4, Oct 15 2026): the one dispatch from a league to the pick rule its drafts play
 * under. Every pick path (the clock worker's autopick, the pick route, the commissioner's force-pick and run-auto, and
 * the Discord pick button) asks here through server/hosted/draftLegality.ts, so a league type that limits picks adds
 * its rule in this one place. Pure TypeScript, shared by client and server.
 */
import { playoffDraftPickRule } from "./playoffDraftTiers";
import { bestBallPickRule } from "./bestBallLeague";
import { isFootballKind } from "./funRules";
import { outsideRules } from "./outsideRules";
import { seasonFitOf, seasonFitPickRule } from "./seasonDraftFit";

/**
 * What a pick rule reads about one player: his positions and his team as the players table stores it (an MLB club for
 * baseball, an NFL abbreviation for football), or null when unknown. Baseball rules read positions only.
 */
export interface PickFacts { positions: readonly string[]; team: string | null }

/**
 * What a rule may also read about the draft (football playoff spec D1a): every player still undrafted, the candidate
 * included, and how many players each team drafts. A feasibility rule (can the team still fill its rounds?) reads it;
 * a caller that cannot say passes nothing and the rule checks the limits alone.
 */
export interface PickContext { available: readonly PickFacts[]; rounds: number }

/** Why a team holding these players may not draft `next`, or null when it may. */
export interface PickRule {
  (roster: readonly PickFacts[], next: PickFacts, ctx?: PickContext): string | null;
  /** Set by a rule that reads nothing about `next` but his positions, so players with the same positions share one answer. */
  positionsOnly?: true;
}

/**
 * The pick rule a league's drafts play under, the one that refuses a pick, or null when they have no limits: a Playoff
 * Draft's tiers, a Football Playoff Draft's limits, NFL Team Max and feasibility (D1a), or a best ball room's draft caps
 * (F7). A season league (dynasty, keeper and redraft) has none: its drafts
 * never refuse a pick for roster fit. A player who fits no open spot goes to the bench, past its BN count if needed, since
 * the bench takes any number of players (rosterSlots.assignSlots); the BN count only says how many sit there once every
 * other spot is filled. The roster fit lives on as what an autopick prefers (autopickRuleFor).
 */
export function pickRuleFor(kind: string | null | undefined, settings: any): PickRule | null {
  return playoffDraftPickRule(kind, settings) ?? (isFootballKind(kind) ? outsideRules().pickRule(kind, settings) : null) ?? bestBallPickRule(settings);
}

/**
 * The rule an autopick chooses by (the clock's, a queue's, Run Automated Draft, Pick for Me): the league's pick rule, or
 * in a season league the roster fit, so an autopick takes a player who fills an open spot before
 * one who only sits on the bench. Null when the league's drafts have neither.
 */
export function autopickRuleFor(kind: string | null | undefined, settings: any): PickRule | null {
  return pickRuleFor(kind, settings) ?? seasonFitPickRule(kind, settings);
}

/**
 * Does the season roster fit (and no stricter rule) govern this league's autopicks? Then an autopick that finds nobody
 * who fits takes the best player on the board to the bench rather than ending the draft for every team (the engine ends
 * a draft whose autopick finds no one). A manager's own pick is never refused for fit (pickRuleFor).
 */
export function autopickMayOverflow(kind: string | null | undefined, settings: any): boolean {
  return !pickRuleFor(kind, settings) && !!seasonFitOf(kind, settings);
}

/**
 * Whom a draft room's Pick for Me (DC10) prefers for a team holding `roster`: the players the league's autopick prefers
 * (autopickRuleFor), so the button picks as the clock would; the room falls back to the best available when nobody
 * passes, as the autopick does. Undefined when the league's drafts have no rule. A room never reads the rule itself.
 */
export function pickAllowedFor(kind: string | null | undefined, settings: any, roster: readonly PickFacts[], factsOf: (id: string) => PickFacts): ((id: string) => boolean) | undefined {
  const rule = autopickRuleFor(kind, settings);
  return rule ? (id) => !rule(roster, factsOf(id)) : undefined;
}
/** The players out of `ids` a team holding `roster` may still draft, in the order given. */
export function legalPicks(rule: PickRule, roster: readonly PickFacts[], ids: readonly string[], factsOf: (id: string) => PickFacts, ctx?: PickContext): string[] {
  if (!rule.positionsOnly) return ids.filter((id) => !rule(roster, factsOf(id), ctx));
  // One roster match per position combination, not one per player: the board can hold thousands of players who don't fit.
  const allowed = new Map<string, boolean>();
  return ids.filter((id) => {
    const facts = factsOf(id);
    const key = JSON.stringify(facts.positions);
    let ok = allowed.get(key);
    if (ok === undefined) allowed.set(key, (ok = !rule(roster, facts, ctx)));
    return ok;
  });
}
