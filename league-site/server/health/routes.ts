/**
 *   GET /api/admin/check         whether the visitor is one of the site's admins, for the menu that links here
 *   GET /api/admin/site-health   how the site is doing (SiteHealth in shared/hosted/siteHealth.ts), for its admins
 *   GET /api/admin/visitor-address  the asker's address as the site reads it, and every one its host's proxies passed on
 *   GET /api/admin/update        a newer version that is out (SiteUpdate), or null
 *   PUT /api/admin/daily-count   { on } whether the site sends its daily count
 *   PUT /api/admin/version       { sourceUrl } the site's own changed code, { updateEmail } whether new versions are emailed
 */
import { Router } from "express";
import { isAdminEmail, requireAdmin } from "../../../server/routes/middleware";
import { answer } from "../accounts/routes";
import { siteHealth } from "./health";
import { saveVersionChoices } from "./updateNews";
import { saveSiteSettings } from "../settings";
import { newerVersion } from "./updates";
import { SITE_VERSION } from "./version";

const router = Router();

router.get("/api/admin/check", (req, res) => { res.json({ isAdmin: isAdminEmail(req.user?.email) }); });

router.get("/api/admin/site-health", requireAdmin, async (_req, res, next) => {
  try { res.json(await siteHealth()); } catch (e) { next(e); }
});

router.get("/api/admin/visitor-address", requireAdmin, (req, res) => {
  res.json({ read: req.ip ?? null, passedOn: req.headers["x-forwarded-for"] ?? null, from: req.socket.remoteAddress ?? null });
});

router.get("/api/admin/update", requireAdmin, answer(() => newerVersion(SITE_VERSION.number)));
router.put("/api/admin/version", requireAdmin, answer((req) => saveVersionChoices(req.body ?? {})));

router.put("/api/admin/daily-count", requireAdmin, answer(async (req) => { await saveSiteSettings({ choices: { noDailyCount: req.body?.on !== true } }); return { ok: true }; }));

export default router;
