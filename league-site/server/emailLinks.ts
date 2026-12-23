/**
 * Where the links in this site's emails go: a page that turns them off, and the button mail apps show for it (RFC 8058). FanRanked's page has switches for its other emails (server/routes/emailPreferences.routes.ts); a league
 * site sends no others. Opening the link changes nothing, since mail scanners open links too: the button does.
 */
import { timingSafeEqual } from "crypto";
import { Router, type Request } from "express";
import { escapeHtml } from "../../shared/escapeHtml";
import { db } from "../../server/db";
import { emailUnsubToken } from "../../server/email/address";
import { turnOffCategory } from "../../server/email/categoryOptouts";
import { addToSuppressionList, verifyCategoryUnsubscribeToken } from "../../server/email/unsubscribe";
import { rateLimit } from "../../server/middleware/rateLimit";
import { siteName } from "../identity";

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;color:#16243d;margin:0;background:#fff}main{max-width:560px;margin:0 auto;padding:40px 16px}h1{font-size:28px;margin:0 0 8px}button{font:600 16px system-ui,sans-serif;padding:12px 20px;border:0;border-radius:8px;background:#16243d;color:#fff;cursor:pointer}</style></head>
<body><main><h1>${title}</h1>${body}</main></body></html>`;

const router = Router();
const limited = rateLimit({ name: "email-links", windowMs: 60_000, max: 30 });
const BAD_LINK = page("This Link Does Not Work", "<p>Open the link in the newest email again.</p>");

interface EmailLink { email: string; /** What stops, as the page says it. */ what: string; turnOff: () => Promise<unknown> }

/** A league email's link, or null when nobody was sent it. */
function leagueEmailLink(req: Request): EmailLink | null {
  const held = verifyCategoryUnsubscribeToken(req.query.token);
  return held && { email: held.email, what: "league emails", turnOff: () => turnOffCategory(db, { email: held.email }, held.category) };
}

/** An invite's link: whoever got one may have no account, so it stops every email to the address. */
function inviteLink(req: Request): EmailLink | null {
  const email = String(req.query.e ?? "").trim().toLowerCase();
  const sent = Buffer.from(String(req.query.t ?? "")), real = Buffer.from(emailUnsubToken(email));
  if (!email || sent.length !== real.length || !timingSafeEqual(sent, real)) return null;
  return { email, what: "email", turnOff: () => addToSuppressionList(db, { email }) };
}

for (const [paths, linkOf] of [[["/email/preferences", "/api/email/category-unsubscribe"], leagueEmailLink], [["/unsubscribe"], inviteLink]] as const) {
  router.use([...paths], limited, (_req, res, next) => { res.set("Cache-Control", "no-store").type("html"); next(); });
  router.get([...paths], (req, res) => {
    const link = linkOf(req);
    if (!link) return void res.status(400).send(BAD_LINK);
    res.send(page("Stop These Emails", `<p>${escapeHtml(siteName())} will send no more ${link.what} to ${escapeHtml(link.email)}.</p><form method="post"><button>Stop these emails</button></form>`));
  });
  router.post([...paths], async (req, res) => {
    const link = linkOf(req);
    if (!link) return void res.status(400).send(BAD_LINK);
    await link.turnOff();
    res.send(page("Emails Are Off", `<p>${escapeHtml(link.email)} gets no more ${link.what} from ${escapeHtml(siteName())}.</p>`));
  });
}

export default router;
