/**
 * League dues and prizes (D11): the season's dues, who has paid, online payment and its Stripe webhook, and the prize
 * board.
 */
import { Router } from "express";
import { ledgerMethodFor } from "@shared/hosted/duesCollection";
import { db } from "../db";
import { env } from "../config";
import { isAuthenticated } from "../auth/middleware";
import { DraftEngineError } from "../hosted/core/errors";
import { openDuesSeason, markDuesPaid, duesSummary, createDuesCheckout, setDuesAmounts, setDuesStatus, recordDuesPayment } from "../hosted/duesImport";
import { prizeBoard, savePrizes, setPrizePaid, setPrizeWinner, remindUnpaidDues } from "../hosted/prizeBoard";
import { leagueAction } from "./hostedRequest";

const router = Router();

router.get("/api/hosted/leagues/:id/dues", isAuthenticated, leagueAction("member", (m, req) =>
  duesSummary(db as any, m.league.id, Number(req.query.season) || m.league.seasonYear),
));

router.post("/api/hosted/leagues/:id/dues/open", isAuthenticated, leagueAction("commissioner", (m, req) =>
  openDuesSeason(db as any, m.league.id, Number(req.body?.season) || m.league.seasonYear, Number(req.body?.amount)),
));

router.post("/api/hosted/leagues/:id/dues/mark-paid", isAuthenticated, leagueAction("commissioner", (m, req) =>
  markDuesPaid(db as any, m.league.id, String(req.body?.franchiseId ?? ""),
    Number(req.body?.season) || m.league.seasonYear, ledgerMethodFor(m.league.settings), req.user.id),
));

/** Per-team dues: { amounts: { [franchiseId]: number | "" } }; a blank clears the team's own amount. */
router.post("/api/hosted/leagues/:id/dues/amounts", isAuthenticated, leagueAction("commissioner", (m, req) => {
  const amounts = req.body?.amounts;
  if (!amounts || typeof amounts !== "object" || Array.isArray(amounts)) throw new DraftEngineError("bad_request", "amounts must map teams to dollars");
  return setDuesAmounts(db as any, m.league.id, Number(req.body?.season) || m.league.seasonYear, amounts, req.user.id);
}));

/** Waive, refund (a record only; no money moves) or undo back to unpaid. */
router.post("/api/hosted/leagues/:id/dues/status", isAuthenticated, leagueAction("commissioner", (m, req) => {
  const to = String(req.body?.status ?? "");
  if (!["waived", "refunded", "pending"].includes(to)) throw new DraftEngineError("bad_request", "status must be waived, refunded or pending");
  return setDuesStatus(db as any, m.league.id, String(req.body?.franchiseId ?? ""), Number(req.body?.season) || m.league.seasonYear, to as any, req.user.id);
}));

/** A part payment the commissioner took by hand; reaching the full amount marks the team paid. */
router.post("/api/hosted/leagues/:id/dues/payment", isAuthenticated, leagueAction("commissioner", (m, req) =>
  recordDuesPayment(db as any, m.league.id, String(req.body?.franchiseId ?? ""), Number(req.body?.season) || m.league.seasonYear, Number(req.body?.amount), req.user.id),
));

/** One dues notice per team still owing, through the notification outbox. */
router.post("/api/hosted/leagues/:id/dues/remind", isAuthenticated, leagueAction("commissioner", (m, req) =>
  remindUnpaidDues(db as any, m.league, Number(req.body?.season) || m.league.seasonYear, req.user.id),
));

// ── Prizes ─────────────────────────────────────────────────────

router.get("/api/hosted/leagues/:id/prizes", isAuthenticated, leagueAction("member", (m, req) =>
  prizeBoard(db as any, m.league, req.query.season ? Number(req.query.season) : undefined, { shared: true }),
));

router.put("/api/hosted/leagues/:id/prizes", isAuthenticated, leagueAction("commissioner", (m, req) =>
  savePrizes(db as any, m.league.id, req.body?.prizes, req.user.id),
));

router.post("/api/hosted/leagues/:id/prizes/:prizeId/paid", isAuthenticated, leagueAction("commissioner", (m, req) =>
  setPrizePaid(db as any, m.league.id, String(req.params.prizeId), req.body?.paid !== false, req.user.id),
));

router.post("/api/hosted/leagues/:id/prizes/:prizeId/winner", isAuthenticated, leagueAction("commissioner", (m, req) =>
  setPrizeWinner(db as any, m.league.id, String(req.params.prizeId), req.body?.franchiseId ? String(req.body.franchiseId) : null, req.user.id),
));

router.post("/api/hosted/leagues/:id/dues/checkout", isAuthenticated, leagueAction("team", (m, req) => {
  // Fixed site origin, never the request's Host header, so a forged header
  // cannot send a payer back to another domain after checkout.
  const base = env.PUBLIC_SITE_URL.replace(/\/$/, "");
  return createDuesCheckout(db as any, {
    leagueId: m.league.id,
    franchiseId: m.mine!.id,
    season: Number(req.body?.season) || m.league.seasonYear,
    successUrl: `${base}/leagues/fun/${m.league.id}?dues=paid`,
    cancelUrl: `${base}/leagues/fun/${m.league.id}`,
  }); // 503 dues_stripe_unconfigured until STRIPE_SECRET_KEY + league payout account exist
}));

/** Stripe webhook for dues checkouts (separate endpoint secret from the Pro
 *  billing webhook). Marks the ledger row paid on checkout completion. */
router.post("/api/hosted/dues/webhook", async (req: any, res) => {
  const key = process.env.STRIPE_SECRET_KEY;
  const secret = process.env.STRIPE_HOSTED_DUES_WEBHOOK_SECRET;
  if (!key || !secret) return res.status(503).end();
  const sig = req.headers["stripe-signature"];
  const raw = req.rawBody as Buffer | undefined;
  if (!sig || !raw) return res.status(400).send("Missing signature or body");
  try {
    const Stripe = (await import("stripe")).default;
    const stripe = new Stripe(key);
    const event = stripe.webhooks.constructEvent(raw, sig, secret);
    if (event.type === "checkout.session.completed") {
      const session: any = event.data.object;
      const md = session.metadata ?? {};
      if (md.kind === "hosted_dues" && md.leagueId && md.franchiseId && md.season) {
        await markDuesPaid(db as any, md.leagueId, md.franchiseId, Number(md.season), "stripe", "stripe-webhook", session.id);
        console.log(`[hosted-dues] paid via Stripe: league ${md.leagueId} franchise ${md.franchiseId}`);
      }
    }
    res.json({ received: true });
  } catch (err: any) {
    console.error("[hosted-dues] webhook error:", err?.message ?? err);
    res.status(400).send("Webhook error");
  }
});

export default router;
