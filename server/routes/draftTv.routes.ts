/**
 * TV draft board: the public read-only feed behind /draft-tv/:id?k=<key>. No login: the key in
 * the link (hosted/draftTvToken.ts) is the access check. The commissioner gets the link from
 * GET /api/hosted/drafts/:id/tv-link (hosted.routes.ts, commissioner only).
 */
import { Router } from "express";
import { rateLimit } from "../middleware/rateLimit";
import { db } from "../db";
import { draftTvKeyOk, loadDraftTvBoard } from "../hosted/draftTvBoard";

const router = Router();

// The page itself is a private link: never indexed, and the key never rides out in a Referer header.
router.get(/^\/draft-tv\/[^/]+\/?$/, (_req, res, next) => {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});

// A TV polls every 3 seconds (20 a minute); 120 leaves room for a few screens behind one connection.
router.get(
  "/api/draft-tv/:id",
  rateLimit({ name: "draft-tv", windowMs: 60_000, max: 120 }),
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    try {
      const id = String(req.params.id ?? "");
      if (!draftTvKeyOk(id, req.query.k)) {
        return res.status(403).json({ error: "This TV link is not valid. Ask the commissioner for a new one." });
      }
      const out = await loadDraftTvBoard(db as any, id);
      if (!out) return res.status(404).json({ error: "Draft not found" });
      res.json(out);
    } catch (err) {
      console.error("[draft-tv] board error:", err);
      res.status(500).json({ error: "The board did not load" });
    }
  },
);

export default router;
