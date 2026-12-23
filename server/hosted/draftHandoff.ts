/**
 * The league state follows the draft (WP8): a league in predraft moves to `drafting` the moment its draft starts, and
 * at completion the rosters are built from the board and the league opened (ensureRostersFromDraft) inside the same
 * transaction that marks the draft complete, so nobody has to load a page for the hand-off. One module so the snake
 * engine, the auction engine and the offline entry all hand off the same way; the page load and the fun worker keep
 * calling ensureRostersFromDraft as fallbacks for a draft that completed while the server was down.
 *
 * Both helpers run inside the caller's transaction (`tx`). transitionLeagueState and ensureRostersFromDraft open
 * their own transactions, which Drizzle nests as savepoints, so the state change and the roster fill commit with
 * the draft row or roll back with it.
 */
import { eq } from "drizzle-orm";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { transitionLeagueState } from "./seasonEngine";
import { ensureRostersFromDraft } from "./draftRosters";
import { leagueById } from "./rows";

/**
 * The draft is under way: predraft -> drafting (a league still in setup takes the setup -> predraft step first).
 * A league already in season (a supplemental or reserve draft) or anywhere else stays where it is. Returns the
 * league state after the call, or null when the league is gone.
 */
export async function leagueEntersDraft(tx: any, leagueId: string): Promise<string | null> {
  const [league] = await tx.select({ state: hostedLeagues.state, commissionerUserId: hostedLeagues.commissionerUserId }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  if (!league) return null;
  let state: string = league.state;
  if (state === "setup") state = (await transitionLeagueState(tx, leagueId, "predraft", league.commissionerUserId)).to;
  if (state === "predraft") state = (await transitionLeagueState(tx, leagueId, "drafting", league.commissionerUserId)).to;
  return state;
}

/**
 * The draft row reads complete: fill the rosters from the board and open the league (drafting -> in_season) for the
 * kinds that start at the draft's end. Idempotent (ensureRostersFromDraft only adds what is missing). Runs in its
 * own savepoint and never fails the completing pick: a hand-off that throws is logged and left to the page load or
 * the worker, with the draft complete either way.
 */
export async function handOffCompletedDraft(tx: any, leagueId: string): Promise<{ populated: boolean } | null> {
  const league = await leagueById(tx, leagueId);
  if (!league) return null;
  try {
    return await tx.transaction((inner: any) => ensureRostersFromDraft(inner, league));
  } catch (e) {
    console.warn(`[hosted] draft hand-off for league ${leagueId} failed; the page load or the worker fills the rosters:`, e);
    return null;
  }
}
