/**
 * Who may set the site up. Until the site has an owner, that is whoever types the one-time code, which only the host can
 * see: SETUP_CODE in the site's settings, or one printed in its log when that is not set. A right code leaves a cookie.
 * Once an owner's account exists the code opens nothing, and setup is for the site's admins (and an AI agent an owner
 * let in: league-site/server/agent/access.ts).
 */
import { createHmac, randomInt, timingSafeEqual } from "crypto";
import type { Request, RequestHandler, Response } from "express";
import type { SetupVisitor } from "../../../shared/hosted/siteSetup";
import { isAdminEmail } from "../../../server/routes/middleware";
import { siteSettings } from "../settings";

const COOKIE = "site_setup";
/** No 0, 1, I or O: it may be typed off another screen. */
const LETTERS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const randomCode = () => Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join("");

const fromHost = process.env.SETUP_CODE?.trim();
const code = fromHost || randomCode();

/** Pasted codes come with spaces around them. A code of ours is all capitals; the host's own is taken as it is. */
const tidy = (s: string) => (fromHost ? s.trim() : s.replace(/[\s-]/g, "").toUpperCase());
const sign = (s: string) => createHmac("sha256", process.env.TOKEN_ENCRYPTION_KEY ?? "").update(`setup:${s}`).digest("hex");
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(sign(a)), Buffer.from(sign(b)));

export const siteOwned = () => siteSettings().adminEmails.length > 0 || Boolean(process.env.ADMIN_EMAILS);

export function printSetupCode(): void {
  if (siteOwned()) return;
  console.log(fromHost ? "Open the site to set it up. Its one-time code is SETUP_CODE in its settings." : `\nSet up your site: ${process.env.PUBLIC_SITE_URL}/setup#code=${code}\n(One-time code: ${code})\n`);
}

/** The one-time code, while the site still has no owner. */
export const codeIsRight = (typed: string): boolean => !siteOwned() && same(tidy(typed), code);

/** Answers whether the code was right, and if so remembers this browser. */
export function takeCode(typed: unknown, res: Response): boolean {
  if (typeof typed !== "string" || !codeIsRight(typed)) return false;
  res.cookie(COOKIE, sign(code), { httpOnly: true, sameSite: "strict", secure: process.env.PUBLIC_SITE_URL?.startsWith("https:"), path: "/api/setup", maxAge: 24 * 3_600_000 });
  return true;
}

export const forgetCode = (res: Response) => { res.clearCookie(COOKIE, { path: "/api/setup" }); };

export function visitorOf(req: Request): SetupVisitor {
  if (isAdminEmail(req.user?.email)) return "admin";
  const cookie = new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})(?:;|$)`).exec(req.headers.cookie ?? "")?.[1];
  return !siteOwned() && cookie && same(cookie, sign(code)) ? "code" : "stranger";
}

/** Before there is an owner the code does; after, only an admin. */
export const mayFinishSetup: RequestHandler = (req, res, next) => {
  if (visitorOf(req) !== "stranger") return next();
  res.status(401).json({ error: siteOwned() ? "Sign in as the site's owner." : "Enter the one-time code first." });
};
