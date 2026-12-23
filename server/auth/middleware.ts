import type { Express, Request, Response, NextFunction, RequestHandler } from "express";
import type { ParamsDictionary } from "express-serve-static-core";
import type { ParsedQs } from "qs";
import type { User as SupabaseUser } from "@supabase/supabase-js";
import { createHash } from "crypto";
import { supabaseAdmin } from "./supabaseAdmin";
import { db } from "../db";
import { users } from "@shared/schema";
import { hasProAccess } from "./pro";
import { eq } from "drizzle-orm";
import { getAdminEmails, isAdminEmail } from "../routes/middleware";
import { noteActivity } from "../activity/tracker";
import { isActivityToken, verifyActivityToken } from "../discord/activitySession";
import { linkForUser } from "../discord/link";
import { SITE_AREA } from "@shared/activityEvents";
import { createBoundedCache } from "../cache";
import { isUniqueViolation, settleEmailConflict } from "./emailConflict";

// Extend Express Request to include our user shape
declare module "express-serve-static-core" {
  interface Request {
    user?: {
      id: string;
      email: string;
    };
  }
}

/**
 * Short-TTL cache of verified tokens so the auth middleware does not make a
 * network round-trip to Supabase (`auth.getUser`) on every authenticated
 * request. Keyed by a SHA-256 of the bearer token; only successful lookups are
 * cached. TTL is 60s, capped further by the JWT's own `exp` claim so a token
 * is never honored past its expiry. Bounded to MAX_ENTRIES with least-
 * recently-used eviction (TtlLruCache).
 *
 * Nothing is invalidated on sign-out, on purpose: Supabase access tokens are
 * short-lived JWTs (1h default) and a 60s window after logout is acceptable.
 * The previous behavior (verify every request) also accepted a still-valid
 * JWT after sign-out, since Supabase does not revoke access tokens server-side.
 */
const TOKEN_CACHE_TTL_MS = 60_000;
const TOKEN_CACHE_MAX_ENTRIES = 5_000;
const tokenCache = createBoundedCache<SupabaseUser>({ name: "auth-verified-tokens", maxEntries: TOKEN_CACHE_MAX_ENTRIES });

function jwtExpiryMs(token: string): number | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof json.exp === "number" ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * Verifications in flight, by token hash (speed pass, Sep 26 2026). A league page fires a dozen calls at
 * once with the same token; after the 60s cache lapses each one used to make its own round-trip to
 * Supabase Auth. Now the first one does and the rest wait on it.
 */
const verifying = new Map<string, Promise<SupabaseUser | null>>();

/**
 * Accounts being deleted (server/account/deleteAccount.ts). While one is, a request on any of its tokens is signed
 * out: the token cache above can vouch for a token for 60 seconds after Supabase stops, and the profile upsert below
 * would put the users row back, email and all, after the person asked for it to go. Held well past that 60 seconds,
 * and released only when the deletion failed before the users row went, so the person can sign in and retry. When the
 * Supabase user outlives the row, the hold runs longer (`forMs`) and the sign-in removal job renews it until that user
 * is gone (server/account/signInRemoval.ts).
 */
const CLOSED_ACCOUNT_HOLD_MS = 5 * 60_000;
const closedAccounts = createBoundedCache<true>({ name: "auth-closed-accounts", maxEntries: 1_000 });

export function holdClosedAccount(userId: string, forMs: number = CLOSED_ACCOUNT_HOLD_MS): void { closedAccounts.set(userId, true, forMs); }
export function releaseClosedAccount(userId: string): void { closedAccounts.delete(userId); }

async function getVerifiedUser(token: string): Promise<SupabaseUser | null> {
  const user = await verifiedByToken(token);
  return user && closedAccounts.get(user.id) ? null : user;
}

async function verifiedByToken(token: string): Promise<SupabaseUser | null> {
  const key = createHash("sha256").update(token).digest("hex");
  const hit = tokenCache.get(key);
  if (hit) return hit;
  const pending = verifying.get(key);
  if (pending) return pending;
  const p = (async () => {
    const now = Date.now();
    const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !user) return null;
    const jwtExp = jwtExpiryMs(token);
    const expiresAt = Math.min(now + TOKEN_CACHE_TTL_MS, jwtExp ?? Number.POSITIVE_INFINITY);
    if (expiresAt > now) tokenCache.set(key, user, expiresAt - now);
    return user;
  })();
  verifying.set(key, p);
  try { return await p; } finally { verifying.delete(key); }
}

/**
 * The users-row upsert (profile + lastActiveAt heartbeat) ran, awaited, on every authenticated request.
 * It now runs once per user per profile per minute (speed pass, Sep 26 2026); concurrent requests share
 * the one in flight. A failed upsert is forgotten so the next request tries again.
 *
 * Every 10 minutes since Oct 3 2026 (was every minute): nothing reads
 * users.last_active_at or users.updated_at finer than days (admin user detail
 * shows "x ago", engagement and the upgrade-offer audience use day windows),
 * and a profile change still writes at once because it changes the fingerprint.
 */
const PROFILE_UPSERT_EVERY_MS = 10 * 60_000;
const profileUpserts = createBoundedCache<Promise<void>>({ name: "auth-profile-upserts", maxEntries: TOKEN_CACHE_MAX_ENTRIES });

export function profileUpsertOnce(fingerprint: string, run: () => Promise<void>): Promise<void> {
  const hit = profileUpserts.get(fingerprint);
  if (hit) return hit;
  const p = run();
  profileUpserts.set(fingerprint, p, PROFILE_UPSERT_EVERY_MS);
  p.catch(() => profileUpserts.delete(fingerprint));
  return p;
}

/**
 * The address a request may act on for this Supabase user. Admin rights hang off the email allowlist (ADMIN_EMAILS):
 * an account that signed up with an admin's address but never confirmed it must not inherit that access, so its
 * address is blanked, and every admin check reads req.user.email and sees nothing to match. The profile upsert stores
 * this same address, so an unconfirmed admin address never reaches users.email either.
 */
export function requestEmail(u: Pick<SupabaseUser, "email" | "email_confirmed_at">): string {
  const email = u.email ?? "";
  return !u.email_confirmed_at && isAdminEmail(email) ? "" : email;
}

/** Admin addresses Supabase confirmed for a Discord Activity session, by user id and address, for ten minutes. */
const ACTIVITY_ADMIN_CONFIRMED_MS = 10 * 60_000;
const activityAdminConfirmed = createBoundedCache<true>({ name: "auth-activity-admin-confirmed", maxEntries: 100 });

/**
 * A Discord Activity session's address. It comes from the users row, which has no confirmation flag, so an admin
 * address there counts only once Supabase says this account confirmed it (the same rule as `requestEmail`); otherwise,
 * or when Supabase cannot say, it is blanked. Every other address passes as it is, with no extra lookup.
 */
async function activityEmail(userId: string, email: string): Promise<string> {
  if (!isAdminEmail(email)) return email;
  const key = `${userId}:${email.toLowerCase()}`;
  if (activityAdminConfirmed.get(key)) return email;
  try {
    const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
    const u = data?.user;
    if (u && requestEmail(u).toLowerCase() === email.toLowerCase()) {
      activityAdminConfirmed.set(key, true, ACTIVITY_ADMIN_CONFIRMED_MS);
      return email;
    }
  } catch (err) {
    console.warn(`[auth] could not confirm the admin address of activity session ${userId}; admin access withheld:`, err);
  }
  return "";
}

/**
 * The member behind a Discord Activity token (phase 4), or null. The iframe cannot reach Supabase Auth, so a member
 * whose Discord is linked gets a signed token instead. It is good only while that link stands: the token names the
 * Discord account it was minted for, and once the member unlinks (or links another Discord account) every token minted
 * before stops working at once. The users row already exists (they linked from a signed-in session).
 */
async function activitySessionUser(token: string): Promise<{ id: string; email: string } | null> {
  const s = verifyActivityToken(token);
  if (!s || closedAccounts.get(s.userId)) return null;
  const link = await linkForUser(db as any, s.userId);
  if (!link || link.discordUserId !== s.discordUserId) return null;
  const [u] = await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, s.userId));
  return u ? { id: u.id, email: await activityEmail(u.id, u.email ?? "") } : null;
}

/**
 * The signed-in user behind a request's bearer token, or null. Never rejects
 * and never writes: for middleware that needs to know who is asking without
 * gating anonymous requests (the hosted acting-team check). Reuses the same
 * verification and token cache as setupAuth, so it costs no extra round-trip.
 */
export async function userFromRequest(req: { user?: { id: string; email: string }; headers?: Record<string, any> }): Promise<{ id: string; email: string } | null> {
  if (req.user?.id) return req.user;
  const authHeader = req.headers?.authorization;
  if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7);
  try {
    if (isActivityToken(token)) return await activitySessionUser(token);
    const u = await getVerifiedUser(token);
    return u ? { id: u.id, email: requestEmail(u) } : null;
  } catch {
    return null;
  }
}

export async function setupAuth(app: Express) {
  // Middleware that extracts and verifies Supabase JWT from Authorization header
  app.use(async (req: Request, _res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      return next();
    }

    const token = authHeader.slice(7);
    // Discord Activity session (phase 4): see activitySessionUser.
    if (isActivityToken(token)) {
      const u = await activitySessionUser(token);
      if (u) req.user = u;
      return next();
    }
    try {
      const supabaseUser = await getVerifiedUser(token);
      if (!supabaseUser) {
        return next();
      }

      req.user = {
        id: supabaseUser.id,
        email: requestEmail(supabaseUser),
      };

      // An unconfirmed account presenting an admin's address (see requestEmail).
      if (supabaseUser.email && !req.user.email) {
        console.warn(`[auth] unconfirmed account presenting admin email ${supabaseUser.email}; admin access withheld`);
      }

      // The address the users row stores: the request's, so an unconfirmed admin address is never saved there, where
      // a Discord Activity session or any read of users.email could pick it up.
      const email = req.user.email || null;
      const metadata = supabaseUser.user_metadata ?? {};

      // Upsert user profile in our users table. `withEmail` false leaves the
      // email out (a new row gets none, an existing row keeps its own): only
      // used when another row already holds this email, see below.
      const upsertProfile = (withEmail = true) =>
        db
          .insert(users)
          .values({
            id: supabaseUser.id,
            email: withEmail ? email : null,
            firstName: metadata.first_name ?? metadata.full_name?.split(" ")[0] ?? null,
            lastName: metadata.last_name ?? metadata.full_name?.split(" ").slice(1).join(" ") ?? null,
            profileImageUrl: metadata.avatar_url ?? metadata.picture ?? null,
            lastActiveAt: new Date(),
          })
          .onConflictDoUpdate({
            target: users.id,
            set: {
              ...(withEmail ? { email } : {}),
              firstName: metadata.first_name ?? metadata.full_name?.split(" ")[0] ?? undefined,
              lastName: metadata.last_name ?? metadata.full_name?.split(" ").slice(1).join(" ") ?? undefined,
              profileImageUrl: metadata.avatar_url ?? metadata.picture ?? undefined,
              // Activity heartbeat — free: this upsert already runs per request.
              lastActiveAt: new Date(),
              updatedAt: new Date(),
            },
          });

      const writeProfile = async () => {
      try {
        await upsertProfile();
      } catch (err) {
        // users.email is UNIQUE, so another row holding this email fails the
        // upsert with 23505. The person is saved anyway and no other account
        // is ever deleted. See server/auth/emailConflict.ts.
        if (email && isUniqueViolation(err)) {
          await settleEmailConflict({
            userId: supabaseUser.id,
            email,
            emailConfirmed: Boolean(supabaseUser.email_confirmed_at),
            saveWithEmail: async () => { await upsertProfile(true); },
            saveWithoutEmail: async () => { await upsertProfile(false); },
          });
        } else {
          throw err;
        }
      }
      };
      await profileUpsertOnce(JSON.stringify([supabaseUser.id, email, metadata.first_name ?? null, metadata.last_name ?? null, metadata.full_name ?? null, metadata.avatar_url ?? null, metadata.picture ?? null]), writeProfile);

      // Daily visit history (user_activity_daily) — the heartbeat behind the
      // admin drill-down's frequency/streak view. Synchronous buffer bump, no
      // added latency. Admins and view-as traffic are member-behavior noise,
      // so they are skipped.
      if (
        !req.headers["x-admin-view-as"] &&
        !isAdminEmail(supabaseUser.email)
      ) {
        noteActivity(supabaseUser.id, SITE_AREA);
      }
    } catch {
      // Token invalid or expired — continue as unauthenticated
    }

    // Admin "view as user" (support mode): a verified admin sending
    // X-Admin-View-As has req.user swapped to the target so every existing
    // ownership check just works and READS return exactly what that user
    // sees (their leagues, their Pro state, their gates). Deliberately
    // narrow: GET/HEAD only (writes always act as the admin and fail the
    // target's ownership checks), and never on /api/admin/* so the admin
    // dashboard itself keeps working while the mode is on.
    const viewAsId = req.headers["x-admin-view-as"];
    if (
      req.user &&
      typeof viewAsId === "string" &&
      viewAsId.length > 0 &&
      (req.method === "GET" || req.method === "HEAD") &&
      !req.path.startsWith("/api/admin") &&
      // GETs that start a flow on the target's behalf (Yahoo OAuth state) are
      // writes in disguise, so view-as never applies to them.
      !req.path.startsWith("/api/yahoo/auth") &&
      getAdminEmails().includes(req.user.email.toLowerCase())
    ) {
      try {
        const [target] = await db
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(eq(users.id, viewAsId));
        if (target) {
          console.log(`[ViewAs] ${req.user.email} reading ${req.path} as ${target.email ?? target.id}`);
          req.user = { id: target.id, email: target.email ?? "" };
        }
      } catch (err) {
        console.error("[ViewAs] target lookup failed — continuing as admin:", err);
      }
    }

    next();
  });
}

/**
 * 401 unless a Supabase session put `req.user` on the request. Generic over the
 * route's params/body/query so it composes with typed handlers: a plain
 * `RequestHandler` here would pin the router's inferred `P` to
 * `ParamsDictionary` and turn every `req.params.x` after it into
 * `string | string[]`.
 */
export function isAuthenticated<P = ParamsDictionary, ResBody = any, ReqBody = any, ReqQuery = ParsedQs>(
  req: Request<P, ResBody, ReqBody, ReqQuery>,
  res: Response<ResBody>,
  next: NextFunction,
): void {
  if (!req.user) {
    res.status(401).json({ error: "Unauthorized" } as ResBody);
    return;
  }
  next();
}

/**
 * Build a `requirePro` bound to a Pro predicate. The export below binds the
 * real `hasProAccess` (subscriber or admin); route contract tests pass a fake
 * so the 401/403 wire shape is pinned without a database.
 */
export function makeRequirePro(isPro: (user: { id: string; email: string }) => Promise<boolean>): RequestHandler {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    try {
      if (!(await isPro(req.user))) {
        return res.status(403).json({ message: "Pro subscription required" });
      }
      next();
    } catch {
      return res.status(403).json({ message: "Pro subscription required" });
    }
  };
}

/**
 * Gate a route behind Pro access (a subscriber or a site admin, see
 * `hasProAccess`). 401 if not signed in, 403 otherwise. Loads the
 * subscription fields fresh (req.user only carries id/email).
 */
export const requirePro: RequestHandler = makeRequirePro((user) => hasProAccess(user));
