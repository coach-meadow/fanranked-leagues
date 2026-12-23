/**
 * Max Players From One MLB Team (Fantrax parity, Nov 6 2026): the most players a fantasy team may hold from one MLB
 * club, stored at settings.rules.roster.mlbTeamMax; 0 means no limit. Every roster row counts, reserve spots included,
 * the way the rookie rule counts. A player with no MLB club (a free agent, a blank or unknown code) counts for no club.
 *
 * No move may take a club past the limit, or further past it. A team already over (a real MLB trade moved a player onto
 * the club, or the limit was set after the rosters were built) may make every other move, the same give the rookie rule
 * has, so it can always get back under. The nightly sweep lists the overage as mlb_team_over: Notify by default, and
 * never a scoring penalty (legalityEnforcement.ts). Pure, shared by client and server.
 */
import { canonicalMlbTeam } from "./playerPool";
import type { LeagueRules } from "./rules";

type Rules = { roster: Pick<LeagueRules["roster"], "mlbTeamMax"> };
/** A player's club as the players table stores it, any spelling. */
type Club = string | null | undefined;

export interface ClubOverage { club: string; count: number; max: number }

/** Is the rule switched on at all? */
export const mlbTeamRuleOn = (rules: Rules): boolean => rules.roster.mlbTeamMax > 0;

/** How many players a roster holds from each club, by canonical code. */
export function clubCounts(clubs: readonly Club[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of clubs) { const code = canonicalMlbTeam(c); if (code) out.set(code, (out.get(code) ?? 0) + 1); }
  return out;
}

/** The clubs a roster holds too many of, in code order. Empty when the rule is off. */
export function clubOverages(rules: Rules, clubs: readonly Club[]): ClubOverage[] {
  const max = rules.roster.mlbTeamMax;
  if (!(max > 0)) return [];
  return Array.from(clubCounts(clubs)).filter(([, n]) => n > max).map(([club, count]) => ({ club, count, max })).sort((a, b) => (a.club < b.club ? -1 : 1));
}

/**
 * Why a roster of `after` breaks the rule, or null when it fits. With `before`, a team already over may make any move
 * that does not add to the club it is over on; without it, any club past the limit is a problem.
 */
export function mlbTeamCountProblem(rules: Rules, after: readonly Club[], before?: readonly Club[]): string | null {
  const had = before ? clubCounts(before) : null;
  const over = clubOverages(rules, after).find((o) => !had || o.count > (had.get(o.club) ?? 0));
  return over ? `That would put ${over.count} ${over.club} players on the roster; the league allows ${over.max} from one MLB team.` : null;
}

/** The sweep's line for one club a team is over on. */
export const clubOverageLine = (o: ClubOverage): string => `${o.count} players from ${o.club}, over the limit of ${o.max} from one MLB team`;
