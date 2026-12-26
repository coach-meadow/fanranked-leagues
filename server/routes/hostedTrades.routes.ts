/**
 * Trades (FR-TXN-4, D3 multi-asset): the reads beside an offer (targets, power, odds, the finder, values), offers,
 * the trade page, and what each side and the league does with an open one.
 */
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { hostedTrades } from "@shared/schema";
import {
  tradeVisibleTo, tradeThreadFor, commissionerMayEdit, commissionerMayResolve, commissionerMayVeto, commissionerMayWithdraw,
  flagForCommissionerOffered, viewerIsParty, shopToManyOn, SHOP_TO_MANY_OFF, commentsAsTeam, tradeFlowStatus,
  proposedByOf,
} from "@shared/hosted/trades";
import { hostedTradesV2 } from "../../shared/models/hostedTradesV2";
import { hostedTransactions } from "../../shared/models/hostedTransactions";
import {
  hoursLeft as reviewHoursLeft, myVoteOf, offerExpiresAtMs, clampOfferExpiresAtMs, offerExpired, tradeFlagOpen,
  tradeUnderReview, tradeVoteClosed, type ReviewState,
} from "@shared/hosted/transactions";
import { clockNow } from "../lib/clock";
import { contestActor, outsideContest } from "../hosted/outsideContest";
import { assertMayPost, assertMayPostNote } from "../hosted/chatSuspension";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { isSample } from "../hosted/leagueViewer";
import { DraftEngineError } from "../hosted/core/errors";
import { cachedLeagueRead } from "../hosted/leagueReadCache";
import { listPicks } from "../hosted/picks";
import { tradePreview } from "../hosted/tradePreview";
import {
  commentTrade, counterTrade, declineTrade, processTradeWindows, proposeTrade, withdrawTrade, voteOnTrade, tradeHolds,
  tradeWindowView, faabByTeam, proposeTradeGroup, editTrade, tradesV2On, vetoesNeededFor,
} from "../hosted/transactionEngine";
import { tradePage } from "../hosted/tradePage";
import { balanceTrade } from "../hosted/tradeBalance";
import { retroGrades, lineage } from "../hosted/tradeRetro";
import { flagTrade, listFlags, leagueSignals, shownFlags } from "../hosted/tradeGovernance";
import { ledgerOn } from "../hosted/transactions";
import { tradeDollars, storedTradeDollars } from "../hosted/tradeValues";
import { tradeFinder, finderForViewer } from "../hosted/tradeFinder";
import { cachedLeaguePower } from "../hosted/powerRankings";
import { scheduleCompare } from "../hosted/scheduleCompare";
import { playoffOdds } from "../hosted/playoffOdds";
import { teamTargets } from "../hosted/categoryTargets";
import { replyFailed } from "./hostedMember";
import { playersById, engineErrors, leagueAction, tradeOrReply, tradeSide } from "./hostedRequest";
import { addsLeftByTeam } from "../hosted/legality";

const router = Router();

/** Cap check before proposing (plan 3.4): every involved team's room after the deal. */
/** Category targets and title odds (plan 6.5). */
router.get("/api/hosted/leagues/:id/targets", isAuthenticated, leagueAction("member", (m, req) => teamTargets(db as any, m.league, typeof req.query.franchiseId === "string" && req.query.franchiseId ? String(req.query.franchiseId) : m.mine?.id ?? String(req.query.franchiseId ?? ""))));

/** Power rankings and contend-or-rebuild (plan 6.4). */
router.get("/api/hosted/leagues/:id/power", isAuthenticated, leagueAction("member", (m) => cachedLeaguePower(db as any, m.league)));
// Schedule Comparison: every team's record under every manager's schedule. ?season= for a past year.
router.get("/api/hosted/leagues/:id/schedule-compare", isAuthenticated, leagueAction("member", (m, req) => scheduleCompare(db as any, m.league, { season: req.query?.season ? Number(req.query.season) : null })));
/** Playoff odds: each team's chance at a playoff spot from a simulation of the matchups still to play. */
// Speed pass: concurrent viewers share one simulation; playoffOdds keeps its own ten-minute memory.
router.get("/api/hosted/leagues/:id/playoff-odds", isAuthenticated, leagueAction("member", (m) =>
  cachedLeagueRead("playoff-odds", m.league.id, [], { ttlMs: 10 * 60_000, sample: isSample(m.league) }, () => playoffOdds(db as any, m.league))));

/** Trade finder (plan 6.3): near-even deals from my roster to every other team that fill a need and fit the cap. */
router.get("/api/hosted/leagues/:id/trades/finder", isAuthenticated, leagueAction("team", async (m, req) => finderForViewer(m.league, await tradeFinder(db as any, m.league, m.mine!.id, {
  partner: typeof req.query.partner === "string" && req.query.partner ? req.query.partner : null,
  // Trade engine plan 4.3: picks and FAAB as pieces, two for two, three-team loops, a named target.
  withPicks: req.query.withPicks !== "0", twoForTwo: req.query.twoForTwo === "1", threeWay: req.query.threeWay === "1",
  target: typeof req.query.target === "string" && req.query.target ? req.query.target : null,
}))));

/** Trade engine plan 4.2: the sweeteners that square a deal. */
router.post("/api/hosted/leagues/:id/trades/balance", isAuthenticated, leagueAction("member", (m, req) => balanceTrade(db as any, m.league, Array.isArray(req.body?.assets) ? req.body.assets : [])));

/** Trade engine plan 4.4: how a player or a pick got where it is. */
router.get("/api/hosted/leagues/:id/lineage/:kind/:assetId", isAuthenticated, leagueAction("member", (m, req) => lineage(db as any, m.league, req.params.kind === "pick" ? "pick" : "player", String(req.params.assetId))));

/** Who is asking, for trade privacy (T14): every team the member runs, and whether they are the commissioner. */
const viewerOf = (m: { owned: { id: string }[]; isCommissioner: boolean }) => ({ franchiseIds: m.owned.map((f) => f.id), isCommissioner: m.isCommissioner });

/** The trade in this league's dollars: what each player earned and Frank's projection for next season, picks unpriced, no verdict. */
router.post("/api/hosted/leagues/:id/trades/value", isAuthenticated, leagueAction("member", (m, req) => tradeDollars(db as any, m.league, Array.isArray(req.body?.assets) ? req.body.assets : [])));
router.get("/api/hosted/leagues/:id/trades/:tradeId/value", isAuthenticated, leagueAction("member", async (m, req) => {
  const [row] = await db.select({ status: hostedTrades.status, payload: hostedTrades.payload }).from(hostedTrades).where(eq(hostedTrades.id, String(req.params.tradeId)));
  if (!row || !tradeVisibleTo(row, viewerOf(m))) throw new DraftEngineError("not_found", "trade not found");
  const v = await storedTradeDollars(db as any, m.league, String(req.params.tradeId));
  if (!v) throw new DraftEngineError("not_found", "trade not found");
  return v;
}));

/** Trade engine plan 3.1: the trade page, every block. */
router.get("/api/hosted/leagues/:id/trades/:tradeId/page", isAuthenticated, leagueAction("member", async (m, req) => {
  const page = await tradePage(db as any, m.league, String(req.params.tradeId), { franchiseId: m.mine?.id ?? null, isCommissioner: m.isCommissioner, franchiseIds: viewerOf(m).franchiseIds }, { fresh: req.query.fresh === "1" });
  if (!page) throw new DraftEngineError("not_found", "trade not found");
  return page;
}));

// The roster counts, drops needed, cap check, vetoes needed and keeper side of a deal (hosted/tradePreview.ts).
// `blockers` (respec Must Fix 6) are read for the viewer's acting team, or for the commissioner's offer (`asCommissioner`).
router.post("/api/hosted/leagues/:id/trades/preview", isAuthenticated, leagueAction("member", (m, req) => tradePreview(db as any, m.league, Array.isArray(req.body?.assets) ? req.body.assets : [], { actor: m.mine?.id ?? null, byCommissioner: !!m.isCommissioner && !!req.body?.asCommissioner })));

/** Trade engine plan 1.5: players and picks sitting in open offers. */
router.get("/api/hosted/leagues/:id/trades/holds", isAuthenticated, leagueAction("member", (m) => tradeHolds(db as any, m.league.id, viewerOf(m))));

router.get("/api/hosted/leagues/:id/adds-left", isAuthenticated, leagueAction("member", (m) => addsLeftByTeam(db as any, m.league)));
router.get("/api/hosted/leagues/:id/faab", isAuthenticated, leagueAction("member", (m) => faabByTeam(db as any, m.league.id)));

router.post("/api/hosted/leagues/:id/trades", isAuthenticated, leagueAction("team", async (m, req) => {
  // A suspended member's note is refused (403 suspended, hosted/chatSuspension.ts); the same offer with no note still goes.
  await assertMayPostNote(db as any, req.user.id, req.body?.note);
  const assets = Array.isArray(req.body?.assets) ? req.body.assets : [];
  const offer = await proposeTrade(db as any, {
    leagueId: m.league.id,
    proposerFranchiseId: m.mine!.id,
    assets,
    // Hardening plan 5.4: an offer without a deadline expires after the league's Offers Expire After hours (72 by default).
    expiresAtMs: req.body?.expiresAtMs ? (() => { const n = Number(req.body.expiresAtMs); if (!Number.isFinite(n)) throw new DraftEngineError("bad_request", "expiresAtMs must be a number"); return clampOfferExpiresAtMs(n, clockNow()); })() : offerExpiresAtMs(m.league.settings, clockNow()),
    note: req.body?.note ?? null,
    byCommissioner: !!m.isCommissioner && !!req.body?.asCommissioner,
    proposerUserId: m.isCommissioner && req.body?.asCommissioner ? req.user.id : null,
    // Respec Must Fix 5: the team a commissioner's offer is made for (the builder's left side); the offer is that team's.
    forFranchiseId: m.isCommissioner && req.body?.asCommissioner && req.body?.forFranchiseId ? String(req.body.forFranchiseId) : null,
  });
  // Grand Prize (spec 2.3): the proposing manager's move; one sent as the commissioner does not count.
  if (!req.body?.asCommissioner) outsideContest().noteMove({ leagueId: m.league.id, franchiseId: m.mine!.id, actorUserId: contestActor(req), kind: "trade", atMs: clockNow() });
  return offer;
}));

/** Trade engine plan 2.3: the same package to several teams; the first to accept wins. */
router.post("/api/hosted/leagues/:id/trades/group", isAuthenticated, leagueAction("team", async (m, req) => {
  await assertMayPostNote(db as any, req.user.id, req.body?.note);
  const assets = Array.isArray(req.body?.assets) ? req.body.assets : [];
  const partners = Array.isArray(req.body?.partners) ? req.body.partners.map(String) : [];
  // Shop an Offer to Several Teams is a league setting (settings.trades.shopToMany, on by default); the trade desk hides the
  // option when it is off, and the route refuses it too.
  if (!shopToManyOn(m.league.settings)) throw new DraftEngineError("not_allowed", SHOP_TO_MANY_OFF);
  const group = await proposeTradeGroup(db as any, { leagueId: m.league.id, proposerFranchiseId: m.mine!.id, assets, partners, note: req.body?.note ?? null, expiresAtMs: offerExpiresAtMs(m.league.settings, clockNow()) });
  outsideContest().noteMove({ leagueId: m.league.id, franchiseId: m.mine!.id, actorUserId: contestActor(req), kind: "trade", atMs: clockNow() });
  return group;
}));

router.get("/api/hosted/leagues/:id/trades", isAuthenticated, leagueAction("member", async (m) => {
  const nowMs = clockNow();
  // Reading a sample changes nothing: this sweep would run its open trades on the frozen day.
  if (!isSample(m.league)) await processTradeWindows(db as any, m.league.id, nowMs, m.league).catch((e) => console.warn("[hosted] trade windows:", e));
  // T14: offers nobody has accepted yet show only to their teams and the commissioner.
  const viewer = viewerOf(m);
  const trades = (await db.select().from(hostedTrades).where(eq(hostedTrades.leagueId, m.league.id))).filter((t) => tradeVisibleTo(t, viewer));
  const names = await playersById(trades.flatMap((t) =>
    ((t.payload as any)?.assets ?? []).map((a: any) => a.playerId ?? "")));
  // Offseason Mode: a commissioner who closed offseason trades closes the panel too; a best ball league never trades.
  const window = await tradeWindowView(db as any, m.league, nowMs);
  // Trade engine plan 0.6: the review state (votes, window) rides on each trade so one panel shows the whole offer.
  const reviewByTrade = new Map<string, ReviewState>();
  if (await ledgerOn(db as any)) {
    const rows = await db.select({ ref: hostedTransactions.ref, review: hostedTransactions.review, status: hostedTransactions.status }).from(hostedTransactions).where(and(eq(hostedTransactions.leagueId, m.league.id), eq(hostedTransactions.kind, "trade")));
    for (const r of rows) { const id = (r.ref as any)?.tradeId; if (id) reviewByTrade.set(String(id), r.review as ReviewState); }
  }
  const picksById: Record<string, string> = {};
  for (const p of await listPicks(db as any, m.league.id).catch(() => [])) picksById[p.id] = p.label;
  const mine = m.mine?.id ?? null;
  // Trade engine plan 2.3 / 2.4: group siblings and versions ride along once 0079 is applied.
  const v2: Record<string, { groupId: string | null; version: number }> = {};
  const groupOpen: Record<string, number> = {};
  if (await tradesV2On(db as any)) {
    const rows = await db.select({ id: hostedTradesV2.id, groupId: hostedTradesV2.groupId, version: hostedTradesV2.version, status: hostedTradesV2.status }).from(hostedTradesV2).where(eq(hostedTradesV2.leagueId, m.league.id));
    for (const r of rows) { v2[r.id] = { groupId: r.groupId ?? null, version: r.version }; if (r.groupId && (r.status === "offered" || r.status === "accepted")) groupOpen[r.groupId] = (groupOpen[r.groupId] ?? 0) + 1; }
  }
  // Trade engine plan 4.4: retro grades for the executed deals in the history.
  const retro = await retroGrades(db as any, m.league, { limit: 40, nowMs }).catch(() => ({} as Record<string, any>));
  // Trade engine plan 5.1: disputes and signals per trade (signals for the commissioner and the parties).
  const flags = await listFlags(db as any, m.league.id).catch(() => ({} as Record<string, any[]>));
  // A league vote's veto count, capped at the managers who may vote.
  const vetoesFor: Record<string, number | null> = {};
  for (const t of trades) if (t.status === "accepted" && reviewByTrade.get(t.id)?.mode === "vote") vetoesFor[t.id] = await vetoesNeededFor(db as any, m.league, (t.payload as any)?.assets ?? []).catch(() => null);
  const enriched = trades.map((t) => {
    const assets: any[] = (t.payload as any)?.assets ?? [];
    const involved = Array.from(new Set(assets.filter((a) => a.kind !== "drop").flatMap((a) => [a.from, a.to])));
    const review = reviewByTrade.get(t.id) ?? null;
    // An approved trade waiting for its day is no longer under review (respec Should Fix 12).
    const underReview = tradeUnderReview(t.status, review, t.payload);
    const g = v2[t.id];
    const expired = offerExpired(t, nowMs);
    return {
      ...t,
      // Comments stay with the trade's teams and the commissioner once it is public (tradeThreadFor).
      payload: { ...((t.payload as any) ?? {}), thread: tradeThreadFor((t.payload as any)?.thread ?? [], t, viewer) },
      // Past its deadline but not yet swept: show it as expired, with no Accept, Counter or Reject.
      expired,
      // Respec: one state per chip (shared/hosted/trades.ts tradeFlowStatus), for the viewer's acting team.
      flowStatus: tradeFlowStatus({ status: t.status, acceptances: (t.acceptances as string[] | null) ?? [], payload: t.payload }, { mine, teams: involved, expired, underReview, reviewMode: review?.mode }),
      // Respec Must Fix 5: the team the offer is from, and whether the commissioner made it for that team.
      proposedBy: proposedByOf(t),
      madeByCommissioner: !!(t.payload as any)?.byCommissioner,
      // Held for a weekly lineup lock: the day it goes through (ET date, YYYY-MM-DD), else null.
      effectiveOn: t.status === "accepted" ? ((t.payload as any)?.effectiveOn ?? null) : null,
      heldFor: t.status === "accepted" ? ((t.payload as any)?.heldFor ?? null) : null,
      review: underReview ? { mode: review!.mode, windowEndsAt: review!.windowEndsAt ?? null, hoursLeft: reviewHoursLeft(review, nowMs), votes: review!.votes ?? {}, myVote: myVoteOf(review!.votes, mine, m.owned.map((f) => f.id)), vetoesNeeded: vetoesFor[t.id] ?? null } : null,
      canVote: underReview && review!.mode === "vote" && !tradeVoteClosed(review, t.payload, nowMs) && !!mine && !m.owned.some((f) => involved.includes(f.id)),
      // WP6 6.1: why an accepted trade has not gone through, for the commissioner's Retry and the parties.
      blocked: t.status === "accepted" && (t.payload as any)?.blocked ? { reason: String((t.payload as any).blocked.reason ?? ""), at: (t.payload as any).blocked.at ?? null, firstAt: (t.payload as any).blocked.firstAt ?? null } : null,
      canWithdraw: (t.status === "offered" && !!mine && t.proposerFranchiseId === mine && !(t.payload as any)?.byCommissioner) || commissionerMayWithdraw(t, m),
      canEdit: commissionerMayEdit(t, m),
      // TRADE-6, TRADE-8: Approve or Retry, and Veto, by the rules the trade page and the ledger use. Veto stays on a held
      // trade until it executes; Approve does not (it only parked the trade again).
      canResolve: commissionerMayResolve({ accepted: t.status === "accepted", underReview, blocked: !!(t.payload as any)?.blocked }, { isCommissioner: m.isCommissioner, party: viewerIsParty(involved, m.owned.map((f) => f.id)) }),
      canVeto: commissionerMayVeto({ accepted: t.status === "accepted" }, { isCommissioner: m.isCommissioner, party: viewerIsParty(involved, m.owned.map((f) => f.id)) }),
      version: g?.version ?? 1,
      groupOpen: g?.groupId ? Math.max(0, (groupOpen[g.groupId] ?? 1) - 1) : 0,
      retro: retro[t.id] ?? null,
      // Discord's who-won poll on the completed-trade card: votes are the winner's franchise id or "even".
      won: (() => { const v = Object.values(((t.payload as any)?.won?.votes ?? {}) as Record<string, string>); if (!v.length) return null; return { counts: involved.map((fid) => ({ franchiseId: fid, n: v.filter((x) => x === fid).length })), even: v.filter((x) => x === "even").length, total: v.length }; })(),
      flags: shownFlags(flags[t.id] ?? []).filter((f: any) => f.kind === "dispute" || m.isCommissioner || involved.includes(mine ?? "")).map((f: any) => ({ id: f.id, kind: f.kind, rule: f.rule, reason: f.reason, franchiseId: f.franchiseId, createdAt: f.createdAt })),
      canFlag: tradeFlagOpen(t, m.league.settings, nowMs) && !!mine && !(flags[t.id] ?? []).some((f: any) => f.kind === "dispute" && f.franchiseId === mine) && flagForCommissionerOffered({ isCommissioner: m.isCommissioner, party: viewerIsParty(involved, m.owned.map((f) => f.id)) }),
    };
  });
  return { trades: enriched.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()), playersById: names, picksById, window };
}));

/** Trade engine plan 0.4: the proposer pulls an open offer; any commissioner pulls one the commissioner sent for other teams. */
router.post("/api/hosted/trades/:tradeId/withdraw", isAuthenticated, async (req: any, res) => {
  try {
    const found = await tradeOrReply(req, res);
    if (!found) return;
    const { trade, m } = found;
    if (m && commissionerMayWithdraw(trade, m)) {
      await assertMayPostNote(db as any, req.user.id, req.body?.note);
      return res.json(await withdrawTrade(db as any, trade.id, "commissioner", clockNow(), req.body?.note ?? null, { byCommissioner: true }));
    }
    if (!m?.mine) return res.status(403).json({ error: "You have no team in this league" });
    await assertMayPostNote(db as any, req.user.id, req.body?.note);
    res.json(await withdrawTrade(db as any, trade.id, tradeSide(m, trade, [trade.proposerFranchiseId]), clockNow(), req.body?.note ?? null));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] trade withdraw error:", "Failed to withdraw"); }
});

/** Trade engine plan 2.4: the commissioner edits an open or parked offer; acceptances reset. */
router.patch("/api/hosted/trades/:tradeId", isAuthenticated, async (req: any, res) => {
  try {
    const found = await tradeOrReply(req, res);
    if (!found) return;
    const { trade, m } = found;
    if (!m?.isCommissioner) return res.status(403).json({ error: "Commissioner only" });
    const assets = Array.isArray(req.body?.assets) ? req.body.assets : undefined;
    await assertMayPostNote(db as any, req.user.id, req.body?.note);
    res.json(await editTrade(db as any, trade.id, req.user.id, { assets, note: req.body?.note ?? null }, clockNow(), m.league.id));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] trade edit error:", "Failed to edit the trade"); }
});

/** Trade engine plan 5.1: a manager flags a trade under review with a reason. */
router.post("/api/hosted/trades/:tradeId/flag", isAuthenticated, async (req: any, res) => {
  try {
    const found = await tradeOrReply(req, res);
    if (!found) return;
    const { trade, m } = found;
    if (!m?.mine) return res.status(403).json({ error: "You have no team in this league" });
    res.json(await flagTrade(db as any, trade.id, tradeSide(m, trade), String(req.body?.reason ?? ""), clockNow(), m.league.id));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] trade flag error:", "Failed to flag the trade"); }
});

/** Trade engine plan 5.2: collusion signals for the commissioner. */
router.get("/api/hosted/leagues/:id/trades/signals", isAuthenticated, leagueAction("commissioner", async (m) => (await leagueSignals(db as any, m.league)).map((r) => ({ ...r, signals: shownFlags(r.signals) })).filter((r) => r.signals.length > 0)));

/** Trade engine plan 0.6: vote from the trade itself (the ledger route stays for the transactions panel). */
router.post("/api/hosted/trades/:tradeId/vote", isAuthenticated, async (req: any, res) => {
  try {
    const found = await tradeOrReply(req, res);
    if (!found) return;
    const { trade, m } = found;
    if (!m?.mine) return res.status(403).json({ error: "You have no team in this league" });
    const vote = req.body?.vote === "veto" ? "veto" as const : "approve" as const;
    res.json(await voteOnTrade(db as any, trade.id, m.mine.id, vote, clockNow(), m.league.id, req.user.id));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] trade vote error:", "Failed to record the vote"); }
});

router.post("/api/hosted/trades/:tradeId/decline", isAuthenticated, async (req: any, res) => {
  try {
    const found = await tradeOrReply(req, res);
    if (!found) return;
    const { trade, m } = found;
    if (!m?.mine) return res.status(403).json({ error: "You have no team in this league" });
    await assertMayPostNote(db as any, req.user.id, req.body?.note);
    res.json(await declineTrade(db as any, trade.id, tradeSide(m, trade), req.body?.note ?? null, clockNow()));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] trade decline error:", "Failed to decline"); }
});

router.post("/api/hosted/trades/:tradeId/counter", isAuthenticated, async (req: any, res) => {
  try {
    const found = await tradeOrReply(req, res);
    if (!found) return;
    const { trade, m } = found;
    if (!m?.mine) return res.status(403).json({ error: "You have no team in this league" });
    const assets = Array.isArray(req.body?.assets) ? req.body.assets : [];
    const side = tradeSide(m, trade);
    await assertMayPostNote(db as any, req.user.id, req.body?.note);
    const next = await counterTrade(db as any, trade.id, side, assets, req.body?.note ?? null, clockNow());
    outsideContest().noteMove({ leagueId: trade.leagueId, franchiseId: side, actorUserId: contestActor(req), kind: "trade", atMs: clockNow() });
    res.json(next);
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] trade counter error:", "Failed to counter"); }
});

router.post("/api/hosted/trades/:tradeId/comment", isAuthenticated, async (req: any, res) => {
  try {
    const found = await tradeOrReply(req, res);
    if (!found) return;
    const { trade, m } = found;
    // Respec Must Fix 11: a commissioner comments on any trade in the league; with no team of theirs in it, as the commissioner.
    const side = m?.mine ? tradeSide(m, trade) : null;
    const asCommissioner = !!m?.isCommissioner && !(side && commentsAsTeam(trade, side));
    if (!side && !asCommissioner) return res.status(403).json({ error: "You have no team in this league" });
    await assertMayPost(db as any, req.user.id);
    res.json(await commentTrade(db as any, trade.id, asCommissioner ? "commissioner" : side!, String(req.body?.text ?? ""), clockNow(), { byCommissioner: asCommissioner }));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] trade comment error:", "Failed to comment"); }
});

export default router;
