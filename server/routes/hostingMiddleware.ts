/**
 * Route guards for the hosting rule (WP2, Oct 3 2026). The rule and the create cap live in hosted/hostingGate.ts;
 * these put them in front of any route that makes a full-season league, so every door says the same thing.
 */
import { db } from "../db";
import { CREATE_CAP_MESSAGE, createCapExceeded, hostingOpenFor, isAdminUser } from "../hosted/hostingGate";

/** Full-season doors (imports, history pulls, clone) make full-season leagues: admin-only until
 *  FULL_SEASON_HOSTING_OPEN flips. Mount after isAuthenticated. */
export const requireFullSeasonHosting = (req: any, res: any, next: any) => {
  const gate = hostingOpenFor("dynasty", req.user);
  return gate.open ? next() : res.status(403).json({ error: gate.reason });
};

/** The per-user create cap (CREATE_CAP_PER_DAY in 24 hours) for a door that creates a league outside
 *  createHostedLeague, which applies it itself. Admins are never capped. Mount after isAuthenticated. */
export const requireCreateCapRoom = async (req: any, res: any, next: any) => {
  try {
    if (!isAdminUser(req.user) && await createCapExceeded(db as any, req.user.id, Date.now())) return res.status(429).json({ error: CREATE_CAP_MESSAGE });
    return next();
  } catch (err) {
    return next(err);
  }
};
