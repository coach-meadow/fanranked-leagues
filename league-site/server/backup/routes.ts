/**
 * Downloading a backup.
 *
 *   POST /api/admin/site-backup        a link to the file, good once and for a minute (the site's admins)
 *   GET  /api/site-backup/:token       the file, written as it is sent
 *
 * A link, since a browser saves what it links to straight to disk. Asked for with a sign-in header instead, the page
 * would hold the whole file in memory first, which a phone may not have. The link is the only thing that opens the file.
 */
import { randomBytes } from "crypto";
import { Router } from "express";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { createGzip } from "zlib";
import type { SiteBackupLink } from "../../../shared/hosted/siteHealth";
import { reportError } from "../../../server/lib/logger";
import { requireAdmin } from "../../../server/routes/middleware";
import { saveSiteSettings, siteFacts } from "../settings";
import { withBackup } from "./site";

const LINK_MS = 60_000;
const router = Router();
/** One at a time: the newest link, and the download under way. */
let link: { token: string; until: number } | null = null;
let sending = false;

router.post("/api/admin/site-backup", requireAdmin, (_req, res) => {
  if (sending) return void res.status(409).json({ error: "A backup is already downloading." });
  link = { token: randomBytes(32).toString("base64url"), until: Date.now() + LINK_MS };
  res.set("Cache-Control", "no-store").json({ url: `/api/site-backup/${link.token}` } satisfies SiteBackupLink);
});

const fileName = () => `${siteFacts().name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "league"}-backup-${new Date().toISOString().slice(0, 10)}.gz`;

router.get("/api/site-backup/:token", async (req, res, next) => {
  if (sending || !link || link.token !== req.params.token || link.until < Date.now()) return void res.status(404).json({ error: "This link has been used or has run out. Press Download backup again." });
  link = null;
  sending = true;
  try {
    await withBackup(async (lines) => {
      res.set({ "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="${fileName()}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      await pipeline(Readable.from(lines), createGzip(), res);
    });
    await saveSiteSettings({ choices: { backedUpAt: new Date().toISOString() } });
  } catch (e) {
    // Once bytes are out the only honest answer is a broken download: the file must not look whole.
    if (!res.headersSent) return next(e);
    if ((e as { code?: string }).code !== "ERR_STREAM_PREMATURE_CLOSE") reportError(e, { msg: "backup stopped" });
    res.destroy();
  } finally {
    sending = false;
  }
});

export default router;
