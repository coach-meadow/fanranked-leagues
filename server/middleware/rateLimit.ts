import type { Request, Response, NextFunction } from "express";
import type { ParamsDictionary } from "express-serve-static-core";
import type { ParsedQs } from "qs";
import { clientAddressCached } from "../lib/verifiedBots";

/**
 * Fixed-window in-memory rate limiter keyed by client IP (or user id if auth'd).
 *
 * This is intentionally zero-dependency and single-process. It's strictly better
 * than no protection at all — primary purpose is to block trivial automated abuse
 * of the voting/AI endpoints (FRV rating manipulation, Anthropic cost control).
 * If the app scales to multiple instances, replace the in-memory Map with a
 * Redis-backed store so the window is shared across dynos.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  /** Identifier used in error messages and log lines. */
  name: string;
  /** Window length in milliseconds. */
  windowMs: number;
  /** Max allowed requests per window. */
  max: number;
  /** Optional custom key extractor. Defaults to user id if present, else IP. */
  keyFn?: (req: Request) => string;
  /** The 429 body's `error` text. Defaults to "Too many requests". */
  message?: string;
  /** How many units of the budget one request spends (at least 1). Defaults to 1. */
  cost?: (req: Request) => number;
}

// Each limiter gets its own Map so buckets don't collide across endpoints.
const storesByName = new Map<string, Map<string, Bucket>>();

function getStore(name: string): Map<string, Bucket> {
  let store = storesByName.get(name);
  if (!store) {
    store = new Map();
    storesByName.set(name, store);
  }
  return store;
}

export function defaultKey(req: Request): string {
  const userId = (req as unknown as { user?: { id?: string } }).user?.id;
  if (userId) return `u:${userId}`;
  // req.ip is what Express derives under `trust proxy` (server/index.ts): the
  // last hop the trusted proxy appended, so a client cannot dodge the limiter
  // by writing its own X-Forwarded-For value. Behind Cloudflare that hop is a
  // Cloudflare edge, shared by every visitor routed through it, so the real
  // client comes from CF-Connecting-IP, trusted only when req.ip is inside
  // Cloudflare's published ranges (server/lib/verifiedBots.ts).
  return `ip:${clientAddressCached(req) || "unknown"}`;
}

/**
 * Generic over the route's params/body/query for the same reason as
 * isAuthenticated: a plain RequestHandler in a route chain pins the router's
 * inferred params to ParamsDictionary and turns every `req.params.x` in the
 * handlers after it into `string | string[]`.
 */
export type RateLimitHandler = <P = ParamsDictionary, ResBody = any, ReqBody = any, ReqQuery = ParsedQs>(
  req: Request<P, ResBody, ReqBody, ReqQuery>,
  res: Response<ResBody>,
  next: NextFunction,
) => void;

export function rateLimit(options: RateLimitOptions): RateLimitHandler {
  const store = getStore(options.name);
  const keyFn = options.keyFn ?? defaultKey;

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
    const now = Date.now();
    const key = keyFn(req);
    let bucket = store.get(key);

    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      store.set(key, bucket);
    }

    const cost = options.cost ? Math.max(1, Math.floor(options.cost(req)) || 1) : 1;
    bucket.count += cost;

    res.set("X-RateLimit-Limit", String(options.max));
    res.set("X-RateLimit-Remaining", String(Math.max(0, options.max - bucket.count)));
    res.set("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > options.max) {
      const retryAfterSec = Math.ceil((bucket.resetAt - now) / 1000);
      res.set("Retry-After", String(retryAfterSec));
      return res.status(429).json({
        error: options.message ?? "Too many requests",
        limit: options.max,
        windowMs: options.windowMs,
        retryAfterSec,
      });
    }

    next();
  } as RateLimitHandler;
}

/** The account a request says it is from, read off its token without checking it; null with no token. */
function claimedAccount(req: Request): string | null {
  const token = /^Bearer [^.]+\.([^.]+)\./.exec(req.headers.authorization ?? "")?.[1];
  if (!token) return null;
  try { return String(JSON.parse(Buffer.from(token, "base64url").toString()).sub ?? "") || null; } catch { return null; }
}

/**
 * A league site's cap on all API calls, ahead of sign-in (FanRanked keeps its own, server/index.ts): 600 a minute for each person, so a league drafting on one wifi does not
 * share it. A token is not checked yet here and could be made up, so an address has a cap of its own whoever it says it is.
 */
export const apiLimits = [
  rateLimit({ name: "api-address", windowMs: 60_000, max: 1_500 }),
  rateLimit({ name: "api-global", windowMs: 60_000, max: 600, keyFn: (req) => `${defaultKey(req)}|${claimedAccount(req) ?? ""}` }),
];

/**
 * Shared per-user limiters for the routes that do expensive or sensitive work
 * on demand. One bucket per name across every router that imports it, so a
 * user syncing through five providers still shares one "league-sync" budget.
 * Anonymous callers fall back to the req.ip key.
 */
export const limiters = {
  /** Stripe checkout, portal, claim and subscription sync. */
  billing: rateLimit({ name: "billing", windowMs: 60_000, max: 10 }),
  /** Trade proposals and votes. */
  tradeWrite: rateLimit({ name: "trade-write", windowMs: 60_000, max: 30 }),
  /** Public trade evaluations (anonymous allowed). */
  tradeEval: rateLimit({ name: "trade-eval", windowMs: 60_000, max: 30 }),
  /** Provider syncs, history backfills, transaction and standings pulls. */
  leagueSync: rateLimit({ name: "league-sync", windowMs: 60_000, max: 30 }),
  /** League discovery, imports and provider credential saves. */
  leagueImport: rateLimit({ name: "league-import", windowMs: 60_000, max: 20 }),
};

/**
 * Periodically evict expired buckets so the Map doesn't grow unbounded under
 * churny IP traffic. Safe to call from server bootstrap.
 */
export function startRateLimitGc(intervalMs: number = 60_000): NodeJS.Timeout {
  return setInterval(() => {
    const now = Date.now();
    storesByName.forEach((store) => {
      store.forEach((bucket, key) => {
        if (now >= bucket.resetAt) store.delete(key);
      });
    });
  }, intervalMs).unref();
}
