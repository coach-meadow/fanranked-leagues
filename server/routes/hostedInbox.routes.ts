/** The in-app inbox and web push (plan 4.2): the same events push and email carry. */
import { Router } from "express";
import { and, desc, eq } from "drizzle-orm";
import { hostedNotifications } from "../../shared/models/hostedLeagues";
import { inboxDelivered, inboxKindOf } from "../hosted/inbox";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { resendConfigured } from "../email/resend";
import { webPushConfigFromEnv, webPushReady, saveSubscription, removeSubscription } from "../hosted/webPush";
import { renderPush } from "../hosted/pushChannel";
import { tableExists } from "../hosted/schemaProbe";
import { asDemoNotice, isDemoLeague } from "../hosted/demoLeagues";
import { writeLimiter, member } from "./hostedFunRequest";

const router = Router();

/** Hardening plan 4.2: the in-app inbox lists the same events push and email carry. */
router.get("/api/hosted/leagues/:id/fun/inbox", isAuthenticated, member(async (m, req) => {
  // TEAM-10 / NOTIF-13: only what reached the member (hosted/inbox.ts, which the app's inbox reads too).
  const rows = await db.select().from(hostedNotifications)
    .where(and(eq(hostedNotifications.userId, m.viewUserId ?? req.user.id), eq(hostedNotifications.leagueId, m.league.id), inboxDelivered()))
    .orderBy(desc(hostedNotifications.scheduledAt)).limit(50);
  const demo = isDemoLeague(m.league);
  return { items: rows.map((n: any) => { const r = renderPush(demo ? asDemoNotice(n) : n); return { id: n.id, type: n.type, kind: inboxKindOf(n.type), title: r.title, body: r.body, url: r.url.replace(/^https?:\/\/[^/]+/, ""), at: n.sentAt ?? n.scheduledAt, status: n.status }; }) };
}));

/** Hardening plan 4.2: web push for the shell. Hidden until the VAPID keys and migration 0073 are in. */
router.get("/api/hosted/push/config", isAuthenticated, async (_req: any, res: any) => {
  const cfg = webPushConfigFromEnv();
  const ready = !!cfg && (await tableExists(db as any, "hosted_push_subscriptions"));
  // `email`: false on a site that cannot send any, so its pages offer no email choices.
  res.json({ enabled: ready, publicKey: ready ? cfg!.publicKey : null, email: resendConfigured() });
});
router.post("/api/hosted/push/subscribe", isAuthenticated, writeLimiter, async (req: any, res: any) => {
  try {
    if (!(await webPushReady(db as any))) return res.status(409).json({ error: "Push is not set up on the site yet." });
    res.json(await saveSubscription(db as any, req.user.id, req.body?.subscription, req.headers["user-agent"]));
  } catch (err) { res.status(400).json({ error: "That subscription could not be saved." }); }
});
router.delete("/api/hosted/push/subscribe", isAuthenticated, async (req: any, res: any) => {
  try { res.json(await removeSubscription(db as any, req.user.id, String(req.body?.endpoint ?? ""))); }
  catch (err) { res.status(400).json({ error: "That subscription could not be removed." }); }
});

export default router;
