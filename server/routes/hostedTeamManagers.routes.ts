/**
 * Co-managers on the website: the Managers card in Team Settings, and the co-manager link's page. Every
 * route runs server/hosted/coManagers.ts, which the app's routes (appApiTeamManagers.routes.ts) run too.
 *
 *   GET    /api/hosted/leagues/:id/teams/:fid/managers                    the Managers card (any member)
 *   POST   /api/hosted/leagues/:id/teams/:fid/managers/invite             a new link (owner or commissioner)
 *   DELETE /api/hosted/leagues/:id/teams/:fid/managers/invite             turn the link off
 *   DELETE /api/hosted/leagues/:id/teams/:fid/managers/:userId            remove a co-manager, or leave (your own id)
 *   POST   /api/hosted/leagues/:id/teams/:fid/managers/:userId/owner      hand the team to that co-manager (owner only)
 *   GET    /api/hosted/co-manage/:code                                    what the link offers the signed-in person
 *   POST   /api/hosted/co-manage/:code/accept                             join the team as a co-manager
 */
import { Router } from "express";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { DraftEngineError } from "../hosted/core/errors";
import { loadMembership } from "../hosted/membership";
import { hostedWriteLimiter } from "../hosted/rateLimit";
import {
  acceptCoManagerInvite, coManagerErrorStatus, coManagerInvitePreview, createCoManagerInvite, handOverTeam, removeTeamManager,
  revokeCoManagerInvite, teamManagersRead,
} from "../hosted/coManagers";

const router = Router();
const writeLimiter = hostedWriteLimiter();

/** Runs a co-manager call and answers its refusal with its own status and code. */
function handler(label: string, run: (req: any) => Promise<unknown>) {
  return async (req: any, res: any) => {
    try {
      res.json(await run(req));
    } catch (err) {
      if (err instanceof DraftEngineError) return res.status(coManagerErrorStatus(err.code)).json({ error: err.message, code: err.code });
      console.error(`[co-managers] ${label}:`, err);
      res.status(500).json({ error: "Something went wrong. Try again." });
    }
  };
}

async function member(req: any) {
  const m = await loadMembership(db as any, String(req.params.id), req.user.id);
  if (!m) throw new DraftEngineError("not_found", "League not found");
  return m;
}

const base = "/api/hosted/leagues/:id/teams/:fid/managers";

router.get(base, isAuthenticated, handler("read", async (req) => teamManagersRead(db as any, await member(req), String(req.params.fid), req.user.id)));

router.post(`${base}/invite`, isAuthenticated, writeLimiter, handler("invite", async (req) => {
  const m = await member(req);
  await createCoManagerInvite(db as any, m, String(req.params.fid), req.user.id);
  return teamManagersRead(db as any, await member(req), String(req.params.fid), req.user.id);
}));

router.delete(`${base}/invite`, isAuthenticated, writeLimiter, handler("stop link", async (req) => {
  const m = await member(req);
  await revokeCoManagerInvite(db as any, m, String(req.params.fid), req.user.id);
  return teamManagersRead(db as any, await member(req), String(req.params.fid), req.user.id);
}));

router.delete(`${base}/:userId`, isAuthenticated, writeLimiter, handler("remove", async (req) => {
  const m = await member(req);
  const { left } = await removeTeamManager(db as any, m, String(req.params.fid), String(req.params.userId), req.user.id);
  // Someone who left no longer reads the card as a manager; they still read it as a member when they have a seat.
  const after = await member(req);
  return { left, managers: after.isMember ? await teamManagersRead(db as any, after, String(req.params.fid), req.user.id) : null };
}));

router.post(`${base}/:userId/owner`, isAuthenticated, writeLimiter, handler("hand over", async (req) => {
  const m = await member(req);
  await handOverTeam(db as any, m, String(req.params.fid), String(req.params.userId), req.user.id);
  return teamManagersRead(db as any, await member(req), String(req.params.fid), req.user.id);
}));

router.get("/api/hosted/co-manage/:code", isAuthenticated, handler("preview", async (req) => coManagerInvitePreview(db as any, String(req.params.code), req.user.id)));

router.post("/api/hosted/co-manage/:code/accept", isAuthenticated, writeLimiter, handler("accept", async (req) => acceptCoManagerInvite(db as any, String(req.params.code), req.user.id)));

export default router;
