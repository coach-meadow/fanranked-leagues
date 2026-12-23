/**
 * Client-error telemetry: the ErrorBoundary reports every error it catches
 * here, so crashes that only flash briefly in a user's browser leave a full stack in the server logs instead of
 * vanishing. Log-only — always answers ok, never surfaces errors back.
 */
import { Router } from "express";
import { logger } from "../lib/logger";
import { rateLimit } from "../middleware/rateLimit";
import { isStaleChunkError } from "@shared/staleChunk";

const router = Router();

router.post(
  "/api/client-errors",
  rateLimit({ name: "client-errors", windowMs: 60_000, max: 10 }),
  (req, res) => {
    try {
      const b = req.body ?? {};
      const message = String(b.message ?? "").slice(0, 500);
      logger.error(
        {
          kind: "client-error",
          // Stale-build crashes are self-healing noise, not defects. Tagging
          // them makes the split filterable: without this they were
          // indistinguishable from real crashes in the log stream, which is
          // why "how often is this happening?" had no answer on Aug 3 2026.
          staleChunk: isStaleChunkError(message),
          path: String(b.path ?? "").slice(0, 200),
          user: req.user?.email ?? null,
          ua: String(b.ua ?? "").slice(0, 200),
          stack: String(b.stack ?? "").slice(0, 4000),
          componentStack: String(b.componentStack ?? "").slice(0, 4000),
          reqId: req.id,
        },
        message,
      );
    } catch {
      // telemetry must never surface errors
    }
    res.json({ ok: true });
  },
);

export default router;
