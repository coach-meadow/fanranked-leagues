/**
 * Draft legality on the server (Best Ball 40 plan R4, Oct 15 2026): the I/O wrapper over shared/hosted/draftLegality.ts.
 * Every pick path asks here whether a team may draft a player, so the rule and the facts it reads are decided in one
 * place: the clock worker's autopick filter, the pick route, the commissioner's force-pick and run-auto, and the
 * Discord pick button. Every autopick also takes its order here: a best ball room's counted slots first (E6).
 */
import { and, eq } from "drizzle-orm";
import { hostedDraftSelections } from "../../shared/models/hostedLeagues";
import { autopickMayOverflow, autopickRuleFor, legalPicks, pickRuleFor, type PickFacts, type PickRule } from "../../shared/hosted/draftLegality";
import { bestBallAutopickOrder, bestBallLeagueOn } from "../../shared/hosted/bestBallLeague";
import { isSeasonKind } from "../../shared/hosted/funRules";
import { resolveRules } from "../../shared/hosted/rules";
import { mlbTeamCountProblem, mlbTeamRuleOn } from "../../shared/hosted/mlbTeamMax";
import { resolveLegalityEnforcement } from "../../shared/hosted/legalityEnforcement";
import { eligiblePositionsFor } from "./eligibility";
import { positionOverrideOf } from "../../shared/hosted/commishOverrides";
import { teamPlayerIdsOf } from "./rows";

/** Each player's positions, and his team when known, by id (lookupPlayerFacts in production; tests pass their own). */
export type FactsLookup = (ids: string[]) => Promise<Map<string, { positions: string[]; team?: string | null }>>;
/** The league columns a pick rule reads. */
export interface LeagueRuleRow { id?: string; kind?: string | null; settings?: any; seasonYear: number }

/**
 * The positions a league's pick rule reads (F7): a best ball league's own, from its eligibility rules (a room plays One
 * Position per Player), so its draft caps count what its lineups play; the sitewide lookup for every other league.
 */
function positionsLookup(db: any, league: LeagueRuleRow, lookup: FactsLookup): FactsLookup {
  if (!bestBallLeagueOn(league.settings)) return lookup;
  return async (ids) => {
    const positions = await eligiblePositionsFor(db, { settings: league.settings, seasonYear: league.seasonYear }, ids);
    return new Map(Array.from(positions, ([id, list]) => [id, { positions: list }]));
  };
}

/** The pick facts for every id the lookup returned; a player it missed has no positions and no team. */
async function pickFactsFor(db: any, league: LeagueRuleRow, lookup: FactsLookup, ids: string[]): Promise<(id: string) => PickFacts> {
  const facts = await positionsLookup(db, league, lookup)(ids);
  return (id) => {
    const f = facts.get(id);
    // A commissioner's position override counts in the draft as it does in a lineup.
    return { positions: positionOverrideOf(league.settings, id) ?? f?.positions ?? [], team: f?.team ?? null };
  };
}

async function draftedBy(db: any, draftId: string, franchiseId: string): Promise<string[]> {
  const rows = await db.select({ playerId: hostedDraftSelections.playerId }).from(hostedDraftSelections)
    .where(and(eq(hostedDraftSelections.draftId, draftId), eq(hostedDraftSelections.franchiseId, franchiseId)));
  return rows.map((r: any) => r.playerId);
}

/**
 * Max Players From One MLB Team for a draft: one check per candidate, or null when the rule is off or the
 * league lets rosters run illegal. The whole holding counts, this draft's picks and the roster the team came in with,
 * so a rookie draft sees the veterans; that is why it sits beside the pick rule, whose season fit reads this draft's
 * picks alone. A draft is checked in Off-Season Mode too: drafts are when the limit matters most.
 */
async function clubCheckFor(db: any, league: LeagueRuleRow | null | undefined, draftId: string, franchiseId: string, ids: string[], lookup: FactsLookup): Promise<((id: string) => string | null) | null> {
  if (!league?.id || !isSeasonKind(league.kind)) return null;
  const rules = resolveRules(league.settings?.rules);
  if (!mlbTeamRuleOn(rules) || resolveLegalityEnforcement(league.settings).allowIllegal) return null;
  const rostered: { playerId: string }[] = await teamPlayerIdsOf(db, league.id, franchiseId);
  const held = Array.from(new Set([...(await draftedBy(db, draftId, franchiseId)), ...rostered.map((r) => r.playerId)]));
  const facts = await lookup(Array.from(new Set([...held, ...ids])));
  const clubOf = (id: string) => facts.get(id)?.team ?? null;
  const clubs = held.map(clubOf);
  return (id) => (held.includes(id) ? null : mlbTeamCountProblem(rules, [...clubs, clubOf(id)], clubs));
}

/** Why a team may not take this player under Max Players From One MLB Team, or null. An auction nomination and bid ask this alone: they have no pick rule. */
export async function mlbTeamPickProblem(db: any, league: LeagueRuleRow | null | undefined, draftId: string, franchiseId: string, playerId: string, lookup: FactsLookup): Promise<string | null> {
  const check = await clubCheckFor(db, league, draftId, franchiseId, [playerId], lookup);
  return check ? check(playerId) : null;
}

/**
 * The players out of `ids` an autopick may take for a team, in the order it takes them, or null when the league's
 * drafts have no limits: the ones the autopick rule allows (autopickRuleFor: the pick rule, or a season league's roster
 * fit, which a manager's own pick never has to meet), in the order given, except that a best ball room moves the
 * players who fill one of the team's empty counted slots ahead of the rest (E6). Positions are looked up for the team's
 * picks and `factsFor` (every id unless a caller caps the lookup); a candidate outside `factsFor` is checked with no
 * positions, so he never fills a slot. Max Players From One MLB Team thins the list but never empties it: an autopick
 * that finds nobody ends the draft for every team, and the morning check flags an overage.
 */
export async function autopickIdsFor(db: any, league: LeagueRuleRow | null | undefined, draftId: string, franchiseId: string, ids: string[], lookup: FactsLookup, factsFor: string[] = ids, opts: { noOverflow?: boolean } = {}): Promise<string[] | null> {
  const rule = autopickRuleFor(league?.kind, league?.settings);
  const club = await clubCheckFor(db, league, draftId, franchiseId, factsFor, lookup);
  const underClubLimit = (list: string[]) => { if (!club) return list; const kept = list.filter((id) => !club(id)); return kept.length ? kept : list; };
  if (!rule || !league) return club ? underClubLimit(ids) : null;
  const have = await draftedBy(db, draftId, franchiseId);
  const factsOf = await pickFactsFor(db, league, lookup, [...have, ...factsFor]);
  const roster = have.map(factsOf);
  const legal = underClubLimit(legalPicks(rule, roster, ids, factsOf));
  // A season league whose roster has no spot for anyone here: the best of them goes to the bench, the draft goes on. A
  // queue-only check (noOverflow, DR13) does not: players who fit may still be on the board past the queue.
  if (!legal.length && ids.length && !opts.noOverflow && autopickMayOverflow(league.kind, league.settings)) return underClubLimit(ids);
  const order = bestBallAutopickOrder(league.settings);
  return order ? order(roster.map((f) => f.positions), legal, (id) => factsOf(id).positions) : legal;
}

/**
 * The league's autopick rule (autopickRuleFor) with the facts of `ids`, read as the pick paths read them, for a check
 * that replays a finished automated draft's picks in order (the admin Test Draft's Roster Limits, testDraft.ts: every
 * pick there is an autopick, so each must have fit); null when the league's drafts have no such rule.
 */
export async function pickRuleWithFacts(db: any, league: LeagueRuleRow | null | undefined, ids: string[], lookup: FactsLookup): Promise<{ rule: PickRule; factsOf: (id: string) => PickFacts } | null> {
  const rule = autopickRuleFor(league?.kind, league?.settings);
  if (!rule || !league) return null;
  return { rule, factsOf: await pickFactsFor(db, league, lookup, ids) };
}

/**
 * Why a team may not draft this player, or null when it may. The pick route, Force Pick, Discord and the app ask it.
 */
export async function pickViolationFor(db: any, league: LeagueRuleRow | null | undefined, draftId: string, franchiseId: string, playerId: string, lookup: FactsLookup): Promise<string | null> {
  const rule = pickRuleFor(league?.kind, league?.settings);
  if (rule && league) {
    const have = await draftedBy(db, draftId, franchiseId);
    const factsOf = await pickFactsFor(db, league, lookup, [...have, playerId]);
    const why = rule(have.map(factsOf), factsOf(playerId));
    if (why) return why;
  }
  return mlbTeamPickProblem(db, league, draftId, franchiseId, playerId, lookup);
}

/**
 * Why a team holding `roster` may not draft each candidate, for display (the football room's greyed rows): one reason
 * per player the league's pick rule refuses, none for the rest, and an empty map when its drafts have no pick rule.
 * The caller supplies the facts; the pick paths above look theirs up.
 */
export function violationsFor(league: Pick<LeagueRuleRow, "kind" | "settings">, roster: readonly PickFacts[], candidates: readonly { id: string; facts: PickFacts }[]): Map<string, string> {
  const out = new Map<string, string>();
  const rule = pickRuleFor(league.kind, league.settings);
  if (!rule) return out;
  for (const c of candidates) {
    const why = rule([...roster], c.facts);
    if (why) out.set(c.id, why);
  }
  return out;
}
