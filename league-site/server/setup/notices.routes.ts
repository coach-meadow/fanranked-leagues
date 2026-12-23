/**
 * Setup's Choose Member Notices step, for the site's admins. Keys are tried before they are saved, work at once, and are
 * never sent back.
 *
 *   GET    /api/setup/notices              SiteNotices (shared/hosted/siteSetup.ts)
 *   POST   /api/setup/notices/alerts/test  one alert to this admin's browsers: { sent }
 *   PUT    /api/setup/notices/discord      { clientId, clientSecret, botToken, publicKey? }: SiteDiscordSaved
 *   DELETE /api/setup/notices/discord      turns it off
 *   PUT    /api/setup/notices/email        { apiKey, from }: sends this admin a test email, then SiteEmailSaved
 *   DELETE /api/setup/notices/email        turns it off
 */
import { Router } from "express";
import { rateLimit } from "../../../server/middleware/rateLimit";
import { requireAdmin } from "../../../server/routes/middleware";
import { connectDiscord, connectEmail } from "./actions";
import { mayChange, saveDiscord, saveEmail, sendTestAlert, siteNotices } from "./notices";
import type { Answer } from "./routes";

export function noticesRoutes(answer: Answer): Router {
  const router = Router();
  // Each try calls another service, and wrong keys tried over and over get a site shut out there.
  const tries = rateLimit({ name: "setup-notices", windowMs: 60_000, max: 20 });

  router.get("/api/setup/notices", requireAdmin, answer(async () => siteNotices()));
  router.post("/api/setup/notices/alerts/test", requireAdmin, tries, answer(async (req) => ({ sent: await sendTestAlert(req.user!.id) })));

  router.put("/api/setup/notices/discord", requireAdmin, tries, answer((req) => connectDiscord(req.body)));
  router.delete("/api/setup/notices/discord", requireAdmin, answer(async () => {
    mayChange("discord");
    await saveDiscord(null);
    return siteNotices();
  }));

  router.put("/api/setup/notices/email", requireAdmin, tries, answer((req) => connectEmail(req.body, req.user!.email)));
  router.delete("/api/setup/notices/email", requireAdmin, answer(async () => {
    mayChange("email");
    await saveEmail(null);
    return siteNotices();
  }));

  return router;
}
