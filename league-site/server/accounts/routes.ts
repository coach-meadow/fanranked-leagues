/**
 * Accounts with a password, and no email sent.
 *
 *   POST /api/site/sign-up                   { name, email, password, invite }: `invite` is the page of a live invite
 *   POST /api/site/forgot                    { email }: emails a reset link, where the site sends email
 *   POST /api/site/password                  { current, password }: a signed-in member's own
 *   GET  /api/site/reset/:token              whose link it is
 *   POST /api/site/reset/:token              { password }: works once
 *   GET  /api/admin/members                  everyone with an account (admins)
 *   POST /api/admin/members/:id/reset-link   a one-time link to hand to them (admins)
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { ResetLink } from "../../../shared/hosted/siteAccounts";
import { isAuthenticated } from "../../../server/auth/middleware";
import { db } from "../../../server/db";
import { reportError } from "../../../server/lib/logger";
import { rateLimit } from "../../../server/middleware/rateLimit";
import { requireAdmin } from "../../../server/routes/middleware";
import { sendsEmail } from "../settings";
import { AccountError, createAccount, passwordIsRight, readNewAccount, readPassword, setPassword } from "./accounts";
import { emailResetLink } from "./forgot";
import { inviteStands } from "./invites";
import { endSessions, listMembers, makeResetLink, mustBeResettable, resetLinkOwner, resetUrl, spendResetLink } from "./members";

const router = Router();
export const answer = (work: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try { res.set("Cache-Control", "no-store").json(await work(req)); }
  catch (e) { if (e instanceof AccountError) res.status(e.status).json({ error: e.message }); else next(e); }
};

const HOUR = 3_600_000;
// A whole league can sign up from one room on draft day.
const signUpLimit = rateLimit({ name: "site-sign-up", windowMs: HOUR, max: 40, message: "Too many tries. Wait a while and try again." });
const passwordLimit = rateLimit({ name: "site-password", windowMs: 15 * 60_000, max: 10, message: "Too many tries. Wait a few minutes and try again." });
const forgotLimit = rateLimit({ name: "site-forgot", windowMs: HOUR, max: 10, message: "Too many tries. Wait a while and try again." });
const resetLimit = rateLimit({ name: "site-reset", windowMs: 15 * 60_000, max: 30 });

router.post("/api/site/sign-up", signUpLimit, answer(async (req) => {
  // Asked first, so a stranger learns nothing about who has an account.
  if (!(await inviteStands(db, req.body?.invite))) throw new AccountError("You need an invite to make an account. Ask your commissioner for a new link.", 403);
  await createAccount(readNewAccount(req.body));
  return { ok: true };
}));

/** The session a token belongs to, as Supabase names it inside. The token itself was checked before this is read. */
function sessionOf(req: Request): string | null {
  try { return JSON.parse(Buffer.from(req.headers.authorization!.split(".")[1], "base64url").toString()).session_id ?? null; } catch { return null; }
}

router.post("/api/site/password", isAuthenticated, passwordLimit, answer(async (req) => {
  const password = readPassword(req.body?.password);
  const { id, email } = req.user!;
  if (typeof req.body.current !== "string" || !(await passwordIsRight(email, req.body.current))) throw new AccountError("That is not your current password.", 403);
  await setPassword(id, password);
  await endSessions(db, id, sessionOf(req));
  return { ok: true };
}));

router.post("/api/site/forgot", forgotLimit, answer(async (req) => {
  if (!sendsEmail()) throw new AccountError("This site does not send email. Ask the person who runs it for a reset link.", 409);
  // Not waited for: how long it takes would tell whether the address has an account.
  void emailResetLink(db, req.body?.email).catch((e) => reportError(e, { msg: "reset email" }));
  return { ok: true };
}));

router.get("/api/site/reset/:token", resetLimit, answer((req) => resetLinkOwner(db, String(req.params.token))));
router.post("/api/site/reset/:token", resetLimit, answer(async (req) => {
  const password = readPassword(req.body?.password);
  const { id, email } = await spendResetLink(db, String(req.params.token), async (userId) => ({ id: userId, ...(await setPassword(userId, password)) }));
  await endSessions(db, id);
  return { email };
}));

router.get("/api/admin/members", requireAdmin, answer((req) => listMembers(db, req.user!.id)));
router.post("/api/admin/members/:id/reset-link", requireAdmin, answer(async (req): Promise<ResetLink> => {
  const id = String(req.params.id);
  await mustBeResettable(db, req.user!.id, id);
  const { token, expiresAt } = await makeResetLink(db, id);
  return { url: resetUrl(token), expiresAt };
}));

export default router;
