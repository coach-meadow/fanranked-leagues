/** What the hosted league routers share: the write limit, the engine's refusals, and the caller's league. */
import { db } from "../db";
import { DraftEngineError } from "../hosted/core/errors";
import { chatSafetyResponse } from "../hosted/chatSafetyError";
import { hostedWriteLimiter } from "../hosted/rateLimit";
import { loadMembership as loadLeagueMembership, type Membership } from "../hosted/membership";
import { keeperCutConfirmResponse } from "../hosted/draftStartGuard";
import { adminSpectatorMembership } from "../hosted/draftAccess";
import { nameMap as playerNameMap } from "../hosted/fun/teamDay";
import { outsideContest } from "../hosted/outsideContest";
import { commissionerOrReply, memberOrReply, replyFailed } from "./hostedMember";

export const writeLimiter = hostedWriteLimiter(60, 60_000);

export function engineErrors(res: any, err: unknown): boolean {
  if (err instanceof DraftEngineError) {
    const status = err.code === "not_found" ? 404 : err.code === "wrong_kind" || err.code === "bad_franchise" ? 403 : 409;
    res.status(status).json({ error: err.message, code: err.code });
    return true;
  }
  // A chat safety refusal carries its own status, as in hosted.routes.ts: the word filter's 422 chat_refused, or a
  // suspended commissioner's note or league message (403 suspended).
  const safety = chatSafetyResponse(err);
  if (safety) {
    res.status(safety.status).json(safety.body);
    return true;
  }
  return false;
}

/** Load a league and the caller's role in it (hosted/membership.ts); a public league reads for any signed-in visitor. */
export const loadMembership = (idOrNumber: string, userId: string | null) => loadLeagueMembership(db as any, idOrNumber, userId, { publicReads: true });

/** Commissioner action with engine error codes (`commish` maps them its own way). */
export const commishAct = (handler: (m: Membership, req: any) => Promise<unknown>) => async (req: any, res: any) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await handler(m, req));
  } catch (err) {
    // A draft change the Grand Prize guard held, or a start the keeper confirm held: a 409 with the warning for the confirm dialog.
    const held = outsideContest().heldSaveResponse(err) ?? keeperCutConfirmResponse(err);
    if (held) return res.status(held.status).json(held.body);
    if (err instanceof DraftEngineError) {
      const status = err.code === "not_found" ? 404 : err.code === "bad_franchise" ? 403 : err.code === "bad_request" || err.code === "invalid" ? 400 : err.code === "locked" ? 423 : 409;
      return res.status(status).json({ error: err.message, code: err.code });
    }
    replyFailed(res, err, "[hosted-fun] setup error:", "Request failed");
  }
};

/** The player card's reads (profile, card, career, moves, trend). An admin viewing a league he is not in
 *  "should be able to" open the card, as the draft room already lets him watch: he reads as a spectator, a member with no
 *  team and no commissioner powers (draftAccess.ts adminSpectatorMembership). Anyone else reads as loadMembership says.
 */
export const loadCardMembership = async (idOrNumber: string, user: { id: string; email?: string | null }) => {
  const m = await loadMembership(idOrNumber, user.id);
  return m ? adminSpectatorMembership(m, user.id, user.email ?? null) ?? m : null;
};

/** Commissioner action, its refusals through engineErrors. */
export const commish = (handler: (m: Membership, req: any) => Promise<unknown>) => async (req: any, res: any) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await handler(m, req));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] commish error:", "Request failed"); }
};
/** Member read; anything thrown is a 500. */
export const member = (handler: (m: Membership, req: any) => Promise<unknown>) => async (req: any, res: any) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    res.json(await handler(m, req));
  } catch (err) { replyFailed(res, err, "[hosted-fun] feed error:", "Request failed"); }
};

/** Names for player ids. */
export const nameMap = (ids: string[]) => playerNameMap(db, ids);
