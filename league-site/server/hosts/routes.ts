/**
 *   GET    /api/admin/site-leagues        every league on the site (SiteLeague[] in shared/hosted/siteLeagues.ts), for its admins
 *   GET    /api/admin/hosting             who may start a league (SiteHosting); PUT { whoStarts } changes it
 *   POST   /api/admin/hosting/link        a new invite link, which ends the last; DELETE turns it off
 *   DELETE /api/admin/hosting/people/:id  takes one person's invite back
 *   GET    /api/site/start/:token         whether an invite link still works; POST takes it up, signed in
 */
import { Router } from "express";
import { db } from "../../../server/db";
import { isAuthenticated } from "../../../server/auth/middleware";
import { rateLimit } from "../../../server/middleware/rateLimit";
import { requireAdmin } from "../../../server/routes/middleware";
import { answer } from "../accounts/routes";
import { acceptStartLink, changeStartLink, dropStarter, setWhoStarts, siteHosting, siteLeagues, startLinkStands } from "./hosts";

const router = Router();
const linkLimit = rateLimit({ name: "site-start-link", windowMs: 15 * 60_000, max: 60 });

router.get("/api/admin/site-leagues", requireAdmin, answer((req) => siteLeagues(db, req.user!.id)));
router.get("/api/admin/hosting", requireAdmin, answer(() => siteHosting(db)));
router.put("/api/admin/hosting", requireAdmin, answer(async (req) => { await setWhoStarts(req.body?.whoStarts); return siteHosting(db); }));
router.post("/api/admin/hosting/link", requireAdmin, answer(async () => { await changeStartLink(true); return siteHosting(db); }));
router.delete("/api/admin/hosting/link", requireAdmin, answer(async () => { await changeStartLink(false); return siteHosting(db); }));
router.delete("/api/admin/hosting/people/:id", requireAdmin, answer(async (req) => { await dropStarter(String(req.params.id)); return siteHosting(db); }));

router.get("/api/site/start/:token", linkLimit, answer(async (req) => ({ works: startLinkStands(req.params.token) })));
router.post("/api/site/start/:token", isAuthenticated, linkLimit, answer(async (req) => { await acceptStartLink(req.params.token, req.user!.id); return { ok: true }; }));

export default router;
