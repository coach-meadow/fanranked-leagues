import { clockNow } from "../lib/clock";
/**
 * In-memory sliding-window rate limiter for hosted mutation routes (C9).
 * Per-user, per-window; single-process by design (the app runs one Railway
 * instance). Reads are never limited — drafts poll aggressively on purpose.
 */
export interface RateLimiter {
  /** True when the call is allowed; false when the key is over budget. */
  allow(key: string, nowMs?: number): boolean;
}

export function createRateLimiter(max: number, windowMs: number): RateLimiter {
  const hits = new Map<string, number[]>();
  let lastSweep = 0;
  return {
    allow(key: string, nowMs: number = clockNow()): boolean {
      // Occasional sweep so idle keys don't accumulate forever.
      if (nowMs - lastSweep > windowMs * 10) {
        lastSweep = nowMs;
        const keys = Array.from(hits.keys());
        for (const k of keys) {
          const kept = (hits.get(k) ?? []).filter((t) => nowMs - t < windowMs);
          if (kept.length === 0) hits.delete(k);
          else hits.set(k, kept);
        }
      }
      const recent = (hits.get(key) ?? []).filter((t) => nowMs - t < windowMs);
      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(nowMs);
      hits.set(key, recent);
      return true;
    },
  };
}

/** Express middleware: limits authenticated WRITES (POST/PUT/PATCH/DELETE). */
export function hostedWriteLimiter(max = 60, windowMs = 60_000) {
  const limiter = createRateLimiter(max, windowMs);
  return (req: any, res: any, next: any) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
    const key = req.user?.id ?? req.ip ?? "anon";
    if (!limiter.allow(key)) {
      return res.status(429).json({ error: "Too many changes at once. Slow down and try again in a minute." });
    }
    next();
  };
}
