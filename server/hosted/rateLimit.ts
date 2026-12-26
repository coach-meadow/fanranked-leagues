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

/** A draft room's queue save (PUT .../drafts/:id/queue, POST .../queue/board), on the website or the app. */
const QUEUE_SAVE = /\/drafts\/[^/?]+\/queue(\/board)?\/?(\?|$)/;
export const isQueueSave = (req: { method?: string; originalUrl?: string; url?: string }): boolean =>
  (req.method === "PUT" || req.method === "POST") && QUEUE_SAVE.test(String(req.originalUrl ?? req.url ?? ""));

/**
 * Express middleware: limits authenticated WRITES (POST/PUT/PATCH/DELETE). Queue saves count against a budget of their
 * own the same size, so a manager reordering a queue during a live draft never has a pick or a bid refused for it.
 */
export function hostedWriteLimiter(max = 60, windowMs = 60_000) {
  const writes = createRateLimiter(max, windowMs);
  const queueSaves = createRateLimiter(max, windowMs);
  // A request this limiter already let through. The fun router runs its limiter on every /api/hosted write and many of
  // its routes run the same one again, so without this one write spent two of the budget.
  const counted = new WeakSet<object>();
  return (req: any, res: any, next: any) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
    if (counted.has(req)) return next();
    const key = req.user?.id ?? req.ip ?? "anon";
    if (!(isQueueSave(req) ? queueSaves : writes).allow(key)) {
      return res.status(429).json({ error: "Too many changes at once. Slow down and try again in a minute." });
    }
    counted.add(req);
    next();
  };
}
