/**
 *   GET /api/admin/check         whether the visitor is one of the site's admins, for the menu that links here
 *   GET /api/admin/site-health   how the site is doing (SiteHealth in shared/hosted/siteHealth.ts), for its admins
 */
import { Router } from "express";
import { isAdminEmail, requireAdmin } from "../../../server/routes/middleware";
import { siteHealth } from "./health";

const router = Router();

router.get("/api/admin/check", (req, res) => { res.json({ isAdmin: isAdminEmail(req.user?.email) }); });

router.get("/api/admin/site-health", requireAdmin, async (_req, res, next) => {
  try { res.json(await siteHealth()); } catch (e) { next(e); }
});

export default router;
