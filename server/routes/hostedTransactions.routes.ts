/**
 * Transaction ledger routes (dynasty build plan 1.4), shared by every hosted
 * league kind: the list every screen reads, league votes on trades under
 * review, commissioner approve / veto / reverse. Trades and waivers keep
 * their engine routes in hosted.routes.ts; this is the one place a move's
 * whole life (proposed, review, executed, reversed) shows up.
 */
import { Router } from "express";
import { clockNow } from "../lib/clock";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { queryLimit } from "./hostedQuery";
import { DraftEngineError } from "../hosted/core/errors";
import { chatSafetyResponse } from "../hosted/chatSafetyError";
import { hostedWriteLimiter } from "../hosted/rateLimit";
import { listTransactions, visibleTransactions, isUnacceptedOffer, ledgerOn, ledgerLookups, claimsViewFor } from "../hosted/transactions";
import { voteOnTrade, processTradeWindows, commissionerResolveTrade, tradeForTransaction, reverseLedgerRow } from "../hosted/transactionEngine";
import { resolveReviewPolicy, hoursLeft, myVoteOf, type ReviewState } from "@shared/hosted/transactions";
import { commissionerMayResolve, commissionerMayReverse, commissionerMayVeto, viewerIsParty } from "@shared/hosted/trades";
import { ledgerTeams } from "@shared/hosted/historyMoves";
import { coManagerActors } from "../hosted/coManagers";

const router = Router();
import { commissionerOrReply, leagueOrReply, memberOrReply, teamOrReply } from "./hostedMember";
import { settingsViewerOf } from "../hosted/leagueApi";
import { franchiseLogo } from "../../shared/hosted/franchiseLogo";
const writeLimiter = hostedWriteLimiter();

function fail(res: any, err: unknown, fallback: string) {
  // A chat safety refusal (the word filter on a veto or reversal reason: 422 chat_refused) carries its own status, as in hosted.routes.ts.
  const safety = chatSafetyResponse(err);
  if (safety) return res.status(safety.status).json(safety.body);
  if (err instanceof DraftEngineError) {
    const status = err.code === "not_found" ? 404 : err.code === "not_allowed" ? 403 : err.code === "bad_state" || err.code === "conflict" ? 409 : 400;
    return res.status(status).json({ error: err.message, code: err.code });
  }
  console.error("[hosted-tx]", fallback, err);
  return res.status(500).json({ error: fallback });
}

router.get("/api/hosted/leagues/:id/transactions", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const nowMs = clockNow();
    await processTradeWindows(db as any, m.league.id, nowMs, m.league).catch((e) => console.warn("[hosted-tx] windows:", e));
    const rows = visibleTransactions(await listTransactions(db as any, m.league.id, { limit: queryLimit(req.query.limit, 100, 300) }) as any[], m.owned.map((f: any) => f.id), { isCommissioner: m.isCommissioner, othersClaims: claimsViewFor(m.league, settingsViewerOf(m)) })
      .filter((r: any) => !isUnacceptedOffer(r));
    const policy = resolveReviewPolicy(m.league.settings);
    const mine = m.mine?.id ?? null;
    // Co-managers: a move a co-manager made names them (`actedBy`); absent for every other row.
    const actedBy = await coManagerActors(db as any, m.franchises, rows as any[]);
    const items = rows.map((r: any) => {
      const review = (r.review ?? {}) as ReviewState;
      const involved = ledgerTeams(r);
      const canVote = r.kind === "trade" && r.status === "review" && review.mode === "vote" && !!mine && !m.owned.some((f) => involved.includes(f.id));
      return {
        id: r.id, kind: r.kind, status: r.status, franchiseId: r.franchiseId, createdAt: r.createdAt, executedAt: r.executedAt, reversedAt: r.reversedAt,
        // The trade behind a trade row, for its report (trade history, Sep 27 2026).
        tradeId: r.kind === "trade" ? (r.ref as any)?.tradeId ?? null : null,
        payload: r.payload, review: { mode: review.mode ?? null, windowEndsAt: review.windowEndsAt ?? null, hoursLeft: hoursLeft(review, nowMs), votes: review.votes ?? {}, reason: review.reason ?? null, myVote: myVoteOf(review.votes, mine, m.owned.map((f) => f.id)) },
        involved, canVote,
        ...(actedBy.has(r.id) ? { actedBy: actedBy.get(r.id) } : {}),
        // TRADE-6, TRADE-8: the Trades panel's rule. A ledger row in review is an accepted trade under review; a held
        // trade with no review stays `proposed` here and is not listed.
        canResolve: r.kind === "trade" && commissionerMayResolve({ accepted: r.status === "review", underReview: r.status === "review", blocked: false }, { isCommissioner: m.isCommissioner, party: viewerIsParty(involved, m.owned.map((f: any) => f.id)) }),
        canVeto: r.kind === "trade" && commissionerMayVeto({ accepted: r.status === "review" }, { isCommissioner: m.isCommissioner, party: viewerIsParty(involved, m.owned.map((f: any) => f.id)) }),
        canReverse: commissionerMayReverse({ executed: r.status === "executed" }, { isCommissioner: m.isCommissioner }),
      };
    });
    res.json({
      ledger: await ledgerOn(db as any), policy, myFranchiseId: mine, isCommissioner: m.isCommissioner,
      franchises: m.franchises.map((f) => ({ id: f.id, name: f.name, abbrev: f.abbrev ?? null, draftPosition: f.draftPosition ?? null, logoUrl: franchiseLogo(m.league.settings, f.id) })),
      transactions: items,
      ...(await ledgerLookups(db as any, rows)),
    });
  } catch (err) { fail(res, err, "Failed to load transactions"); }
});

router.post("/api/hosted/leagues/:id/transactions/:txId/vote", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await teamOrReply(req, res);
    if (!m) return;
    const vote = req.body?.vote === "veto" ? "veto" as const : "approve" as const;
    const pair = await tradeForTransaction(db as any, req.params.txId);
    if (!pair || pair.trade.leagueId !== m.league.id) return res.status(404).json({ error: "Transaction not found" });
    res.json(await voteOnTrade(db as any, pair.trade.id, m.mine.id, vote, clockNow(), m.league.id, req.user.id));
  } catch (err) { fail(res, err, "Failed to record the vote"); }
});

router.post("/api/hosted/leagues/:id/transactions/:txId/resolve", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    const action = req.body?.action === "veto" ? "veto" as const : "approve" as const;
    const pair = await tradeForTransaction(db as any, req.params.txId);
    if (!pair || pair.trade.leagueId !== m.league.id) return res.status(404).json({ error: "Transaction not found" });
    res.json(await commissionerResolveTrade(db as any, pair.trade.id, action, req.user.id, clockNow(), m.league.id, req.body?.reason ?? null));
  } catch (err) { fail(res, err, "Failed to resolve the trade"); }
});

router.post("/api/hosted/leagues/:id/transactions/:txId/reverse", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await leagueOrReply(req, res);
    if (!m) return;
    // One gate with the app (reverseLedgerRow): the commissioner, then the engine's own refusals.
    res.json(await reverseLedgerRow(db as any, m.league.id, req.params.txId, { userId: req.user.id, isCommissioner: m.isCommissioner }, clockNow(), req.body?.reason ?? null));
  } catch (err) { fail(res, err, "Failed to reverse the transaction"); }
});

export default router;
