/**
 * What the hosted league routes ask before they do anything: the caller's membership in :id, checked for what the route
 * needs, or null after the refusal has been sent. The refusals' status and words live here, once.
 */
import { db } from "../db";
import { loadMembership, type Membership, type MembershipOptions } from "../hosted/membership";
import { parseSeasonYear } from "@shared/hosted/seasonView";

/** The one answer for a season that is not a year: a history part's route param, a `?season=` query. */
export const BAD_SEASON_ERROR = "Season must be a year";

/** `?season=` is absent or a four-digit year (parseSeasonYear); anything else, a repeated param included, answers 400
 *  before the handler (League History PR 7c: /records and /awards). */
export function seasonQuery(req: any, res: any, next: () => void): void {
  const v = req.query?.season;
  if (v === undefined || parseSeasonYear(v) != null) return next();
  res.status(400).json({ error: BAD_SEASON_ERROR });
}

/** Sends a refusal and answers null, so a check can `return refuse(...)`. */
export function refuse(res: any, status: number, error: string): null {
  res.status(status).json({ error });
  return null;
}

/** A member with a team here: `mine` is there. */
export type TeamMembership = Membership & { mine: NonNullable<Membership["mine"]> };

/**
 * The checks for one router. `opts` says whether a public league counts every signed-in visitor as a member
 * (`publicReads`), as the fun, history and transaction routes do and the core ones do not.
 */
export function leagueChecks(opts: MembershipOptions) {
  /** The caller's place in the league; 404 when there is no such league. */
  async function leagueOrReply(req: any, res: any): Promise<Membership | null> {
    return (await loadMembership(db as any, req.params.id, req.user.id, opts)) ?? refuse(res, 404, "League not found");
  }
  /** A member's; 403 for anyone else. */
  async function memberOrReply(req: any, res: any): Promise<Membership | null> {
    const m = await leagueOrReply(req, res);
    return !m || m.isMember ? m : refuse(res, 403, "Not a member of this league");
  }
  /** A commissioner's or co-commissioner's; 403 for anyone else. */
  async function commissionerOrReply(req: any, res: any): Promise<Membership | null> {
    const m = await leagueOrReply(req, res);
    return !m || m.isCommissioner ? m : refuse(res, 403, "Commissioner only");
  }
  /** A manager's, with the team they act as; 403 for anyone with no team here. */
  async function teamOrReply(req: any, res: any): Promise<TeamMembership | null> {
    const m = await leagueOrReply(req, res);
    return !m || m.mine ? (m as TeamMembership | null) : refuse(res, 403, "You have no team in this league");
  }
  return { leagueOrReply, memberOrReply, commissionerOrReply, teamOrReply };
}

/** The last line of a route's catch: the error in the server log under `what`, and a 500 with the member's message. */
export function replyFailed(res: any, err: unknown, what: string, error: string): void {
  console.error(what, err);
  res.status(500).json({ error });
}

/** The checks of the routers where a public league reads for any signed-in visitor: fun, history, trades, transactions. */
export const { leagueOrReply, memberOrReply, commissionerOrReply, teamOrReply } = leagueChecks({ publicReads: true });
