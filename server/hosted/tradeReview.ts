import { siteName } from "../../league-site/identity";
/**
 * Trades under review: votes and vetoes, the windows that run out, reminders, a trade that got stuck, and reversing
 * one.
 */
import { and, eq, lte, inArray, type SQL } from "drizzle-orm";
import { hostedTrades, type TradeAsset, hostedTransactions } from "../../shared/models/hostedTransactions";
import { hostedRosters, hostedContracts, hostedCapLedger } from "../../shared/models/hostedRosters";
import { hostedLeagues, hostedLeagueAudit, hostedDraftPicks, hostedFranchises, type HostedLeague } from "../../shared/models/hostedLeagues";
import {
  resolveReviewPolicy, reviewOutcome, tradeVoteClosed, blockedRetryDue, VOTE_CLOSED_MESSAGE, BLOCKED_TRADE_EXPIRY_MS,
  type ReviewState,
} from "@shared/hosted/transactions";
import { tradeStateMessage } from "@shared/hosted/trades";
import { vetoLine, reverseLine } from "@shared/hosted/tradeNotices";
import { ownMoveLockRefusal } from "@shared/hosted/leagueGuards";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { etMidnightMs } from "../../shared/hosted/etTime";
import { fieldAt, spreadOf } from "@shared/hosted/jsonRead";
import { isTeamManager } from "@shared/hosted/coManagers";
import { notSampleLeague } from "./leagueScope";
import { jobLeagueRows, type JobScope } from "./jobScope";
import { leagueById, teamIdsOf } from "./rows";
import { announcePicksTraded, lockLeagueDraftRows, reassignClockAfterPickTrade } from "./draftEngine";
import { DraftEngineError, err, messageOf } from "./core/errors";
import type { HostedDb } from "./core/db";
import { recordAcquire, recordTransfer } from "./rosterHistory";
import { transitionByRef, findByRef, playerNamesFor, getTransaction, reverseRosterMove, reverseWaiverAward, restoreTradeDrop } from "./transactions";
import { canHold } from "./playerCopies";
import { contractsV2On } from "./contracts";
import { lockedPlayerIds } from "./fun/freeAgency";
import { leagueRules } from "./eligibility";
import { reversalProblem } from "./tradeGovernance";
import { detachByTrade } from "./pickConditions";
import { postSystemMessage } from "./fun/onboarding";
import { discordInBackground, updateTradeVoteCard } from "./discord";
import { attachCoManagers } from "./teamManagers";
import {
  type TradeRow, involvedFranchises, tradeLeagueId, lockLeagueTrades, type TeamRow, type LoadedLeague, lockTrade,
  assertTradeWordsClean, type RetainedShare, appendThread,
} from "./tradeRows";
import { notifyFranchise, notifyCommissioners, teamNames, resolveReviewNotices, tradeSides, managerIdsOf } from "./moveNotices";
import { eligibleVoterCount } from "./tradeChecks";
import { holdTradeAndTell, executeTradeTx, holdForWeek } from "./tradeExecution";
import { closeOffersPastDeadline, closeMovedOffers, closeOffer } from "./offerClosing";
import { faabInsert } from "./faab";

const EXPIRY_REMINDER_MS = 12 * 3_600_000;
const REVIEW_REMINDER_MS = 6 * 3_600_000;

/** WP6 6.2: the commissioner hears a day before a review window ends with no decision (48h into the default 72h window). */
const COMMISSIONER_REVIEW_REMINDER_MS = 24 * 3_600_000;

/** Teams that have not answered hear once, twelve hours before an offer expires. */
export async function remindExpiringTrades(db: HostedDb, nowMs: number, scope: JobScope = {}): Promise<{ reminded: number }> {
  const soon = (await db.select().from(hostedTrades).where(and(eq(hostedTrades.status, "offered"), lte(hostedTrades.expiresAt, new Date(nowMs + EXPIRY_REMINDER_MS)), notSampleLeague(hostedTrades.leagueId), jobLeagueRows(hostedTrades.leagueId, scope)))) as TradeRow[];
  let reminded = 0;
  for (const trade of soon) {
    const payload = trade.payload ?? {};
    if (payload.reminded?.expiry || !trade.expiresAt || new Date(trade.expiresAt).getTime() <= nowMs) continue;
    // The row is locked and read again before the mark is written (respec Must Fix 1): a comment, an accept's drops or
    // an edit saved since the list above was read is never written back over with this older copy.
    const sent = await db.transaction(async (tx: HostedDb) => {
      const fresh = await lockTrade(tx, trade.id);
      const p = fresh?.payload ?? {};
      if (!fresh || fresh.status !== "offered" || p.reminded?.expiry || !fresh.expiresAt || new Date(fresh.expiresAt).getTime() <= nowMs) return false;
      const involved = involvedFranchises(p.assets ?? []);
      const acceptances: string[] = (fresh.acceptances as string[]) ?? [];
      await tx.update(hostedTrades).set({ payload: { ...p, reminded: { ...(p.reminded ?? {}), expiry: true } } }).where(eq(hostedTrades.id, fresh.id));
      // TRADE-18: the proposer hears too (`proposer: true`), so their own offer does not lapse unseen.
      for (const f of involved.filter((x) => !acceptances.includes(x) || x === fresh.proposerFranchiseId)) await notifyFranchise(tx, fresh.leagueId, f, "trade_expiring", { tradeId: fresh.id, expiresAt: new Date(fresh.expiresAt).toISOString(), ...(f === fresh.proposerFranchiseId ? { proposer: true } : {}) }, nowMs);
      return true;
    });
    if (sent) reminded++;
  }
  return { reminded };
}

/**
 * Before a review window closes: voters who have not voted hear six hours out in vote mode, the commissioner six
 * hours out in window mode and a day out in commissioner mode (WP6 6.2: the trade goes through with no decision).
 */
export async function remindReviewClosing(db: HostedDb, nowMs: number, scope: JobScope = {}): Promise<{ reminded: number }> {
  const parked = (await db.select().from(hostedTrades).where(and(eq(hostedTrades.status, "accepted"), notSampleLeague(hostedTrades.leagueId), jobLeagueRows(hostedTrades.leagueId, scope)))) as TradeRow[];
  let reminded = 0;
  for (const trade of parked) {
    const payload = trade.payload ?? {};
    // An approved trade waiting for its day is not under review any more (respec Should Fix 12): no "closes soon" reminder.
    if (payload.reminded?.review || payload.effectiveOn) continue;
    const row = await findByRef(db, "tradeId", trade.id);
    const review = row?.review as ReviewState | undefined;
    if (!review?.windowEndsAt) continue;
    const endsMs = Date.parse(review.windowEndsAt);
    const leadMs = review.mode === "commissioner" ? COMMISSIONER_REVIEW_REMINDER_MS : REVIEW_REMINDER_MS;
    if (endsMs <= nowMs || endsMs > nowMs + leadMs) continue;
    const involved = involvedFranchises(payload.assets ?? []);
    const sent = await db.transaction(async (tx: HostedDb) => {
      // Locked and read again first (respec Must Fix 1), so the mark never writes an older copy of the trade back.
      const fresh = await lockTrade(tx, trade.id);
      const p = fresh?.payload ?? {};
      if (!fresh || fresh.status !== "accepted" || p.reminded?.review || p.effectiveOn) return false;
      await tx.update(hostedTrades).set({ payload: { ...p, reminded: { ...(p.reminded ?? {}), review: true } } }).where(eq(hostedTrades.id, fresh.id));
      if (review.mode === "vote") {
        const all = await teamIdsOf(tx, trade.leagueId);
        for (const f of all) if (!involved.includes(f.id) && !(review.votes ?? {})[f.id]) await notifyFranchise(tx, trade.leagueId, f.id, "trade_review_closing", { tradeId: trade.id, closesAt: review.windowEndsAt }, nowMs);
      } else {
        const [lg] = await tx.select({ id: hostedLeagues.id, commissionerUserId: hostedLeagues.commissionerUserId, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, trade.leagueId));
        if (lg) await notifyCommissioners(tx, lg, "trade_review_closing", { tradeId: trade.id, closesAt: review.windowEndsAt, noDecision: review.mode === "commissioner" }, nowMs);
      }
      return true;
    });
    if (sent) reminded++;
  }
  return { reminded };
}

/**
 * Every league with an open offer or a parked trade gets its windows closed; no other league has anything to close.
 * `only` narrows it to the leagues a caller moves (a `where` over hosted_leagues: the waiver job skips a drafting league).
 */
export async function processAllTradeWindows(db: HostedDb, nowMs: number, scope: JobScope = {}, only?: SQL): Promise<{ executed: number; vetoed: number }> {
  // Offers still open are swept too, so the trade deadline closes them.
  // A sample is frozen on its own day (server/hosted/sample.ts): its seeder runs its trades on that day's clock. A demo
  // league lives on its own clock too: only its advance sweeps it (scope).
  const rows = await db.selectDistinct({ leagueId: hostedTrades.leagueId }).from(hostedTrades).where(and(inArray(hostedTrades.status, ["accepted", "offered"]), notSampleLeague(hostedTrades.leagueId), jobLeagueRows(hostedTrades.leagueId, scope),
    only ? inArray(hostedTrades.leagueId, db.select({ id: hostedLeagues.id }).from(hostedLeagues).where(only)) : undefined));
  const out = { executed: 0, vetoed: 0 };
  for (const r of rows) {
    const x = await processTradeWindows(db, r.leagueId, nowMs).catch((e: unknown) => { console.warn(`[hosted] trade windows ${r.leagueId}:`, messageOf(e)); return { executed: 0, vetoed: 0 }; });
    out.executed += x.executed; out.vetoed += x.vetoed;
  }
  return out;
}

async function vetoTradeTx(tx: HostedDb, trade: TradeRow, reason: string, nowMs: number, votes?: Record<string, string>) {
  await tx.update(hostedTrades).set({ status: "vetoed", review: { by: "league", at: new Date(nowMs).toISOString(), reason }, updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, trade.id));
  await transitionByRef(tx, "tradeId", trade.id, "rejected", { review: { reason } }, nowMs);
  // T8: a league vote veto says so, in the notices and the league chat, with the count when there is one.
  const vetoes = Object.values(votes ?? {}).filter((v) => v === "veto").length || null;
  const involved = involvedFranchises(trade.payload.assets);
  for (const f of involved) {
    await notifyFranchise(tx, trade.leagueId, f, "trade_vetoed", { tradeId: trade.id, reason, by: "league", vetoes }, nowMs);
  }
  // The #trades vote card already turns to vetoed (below), so the line is not mirrored to Discord too.
  await postSystemMessage(tx, trade.leagueId, vetoLine(true, { teams: await teamNames(tx, involved), vetoes }), { discord: false });
  await resolveReviewNotices(tx, trade.leagueId, trade.id, "vetoed");
  const sides = await tradeSides(tx, trade.leagueId, trade.payload.assets).catch(() => []);
  discordInBackground(updateTradeVoteCard(tx, trade.leagueId, { id: trade.id, sides, closesAt: null, votes: votes ?? null, status: "vetoed", by: "league" }));
}

/**
 * A manager votes on a trade under league review. Involved teams cannot
 * vote. Enough vetoes kill the trade at once; once it cannot be vetoed any
 * more it executes.
 */
export async function voteOnTrade(db: HostedDb, tradeId: string, franchiseId: string, vote: "approve" | "veto", nowMs: number, leagueId?: string, voterUserId?: string | null) {
  return db.transaction(async (tx: HostedDb) => {
    // The deciding vote can execute the trade: one league's executions run one at a time (lockLeagueTrades).
    const leagueOf = await tradeLeagueId(tx, tradeId);
    if (leagueOf) await lockLeagueTrades(tx, leagueOf);
    const [trade] = (await tx.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId)).for("update")) as TradeRow[];
    if (!trade) throw err("not_found", "trade not found");
    // Hardening plan 0.3: a vote counts only from a team in the trade's own league.
    if (leagueId && trade.leagueId !== leagueId) throw err("not_found", "trade not found");
    if (trade.status !== "accepted") throw err("bad_state", tradeStateMessage(trade.status));
    const row = await findByRef(tx, "tradeId", tradeId);
    if (!row) throw err("bad_state", "this league has no transaction ledger yet");
    const review = row.review as ReviewState;
    if (review.mode !== "vote") throw err("invalid", "This trade is not up for a league vote");
    // TR1: once the window has ended, or the trade was approved and waits for its day, a late veto cannot undo it.
    if (tradeVoteClosed(review, trade.payload, nowMs)) throw err("vote_closed", VOTE_CLOSED_MESSAGE);
    const involved = involvedFranchises(trade.payload.assets);
    if (involved.includes(franchiseId)) throw err("not_allowed", "Teams in the trade do not vote on it");
    const league = (await leagueById(tx, trade.leagueId))!;
    // A locked or cut team does not vote.
    { const locked = ownMoveLockRefusal(league?.settings, franchiseId); if (locked) throw err("team_locked", locked); }
    const policy = resolveReviewPolicy(league?.settings);
    // Multiple teams per manager: one vote per person, and a manager with a team in the deal does not vote.
    // Co-managers count: someone who helps run a team in the deal does not vote on it.
    const teams: TeamRow[] = await attachCoManagers(tx, await tx.select({ id: hostedFranchises.id, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, trade.leagueId)), [trade.leagueId]);
    const voter = voterUserId ?? teams.find((f) => f.id === franchiseId)?.userId ?? null;
    const siblings = voter ? teams.filter((f) => isTeamManager(f, voter)).map((f) => String(f.id)) : [franchiseId];
    if (siblings.some((id: string) => involved.includes(id))) throw err("not_allowed", "You run a team in this trade, so you do not vote on it");
    const prior = Object.fromEntries(Object.entries(review.votes ?? {}).filter(([fid]) => fid === franchiseId || !siblings.includes(fid)));
    const votes = { ...prior, [franchiseId]: vote };
    const next: ReviewState = { ...review, votes };
    await tx.update(hostedTransactions).set({ review: next, updatedAt: new Date(nowMs) }).where(eq(hostedTransactions.id, row.id));
    const outcome = reviewOutcome(policy, next, await eligibleVoterCount(tx, trade.leagueId, involved), nowMs);
    // The public card in #trades follows every vote; the execute and veto paths settle it themselves.
    const tally = async (status: "accepted" | "passed") => discordInBackground(updateTradeVoteCard(tx, trade.leagueId, { id: tradeId, sides: await tradeSides(tx, trade.leagueId, trade.payload.assets).catch(() => []), closesAt: review.windowEndsAt ?? null, votes, status, by: "league", effectiveOn: trade.payload?.effectiveOn ?? null, at: nowMs }));
    if (outcome === "rejected") { await vetoTradeTx(tx, trade, `vetoed by league vote (${Object.values(votes).filter((v) => v === "veto").length} vetoes)`, nowMs, votes); return { status: "vetoed", votes }; }
    if (outcome === "approved") {
      if (await holdTradeAndTell(tx, league, trade, trade.acceptances, nowMs, { type: "trade_approved", approvedBy: "league" })) { await tally("passed"); return { status: "accepted", votes, effectiveOn: trade.payload.effectiveOn, heldFor: trade.payload.heldFor }; }
      await executeTradeTx(tx, trade, nowMs, undefined, votes); return { status: "executed", votes };
    }
    await tally("accepted");
    return { status: "accepted", votes };
  });
}

export async function processTradeWindows(db: HostedDb, leagueId: string, nowMs: number, loaded?: LoadedLeague | null): Promise<{ executed: number; vetoed: number }> {
  const out = { executed: 0, vetoed: 0 };
  await closeOffersPastDeadline(db, leagueId, nowMs, loaded).catch((e: unknown) => console.warn("[hosted] deadline sweep:", messageOf(e)));
  await closeMovedOffers(db, leagueId, nowMs).catch((e: unknown) => console.warn("[hosted] moved-asset sweep:", messageOf(e)));
  const pending = (await db.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, leagueId), eq(hostedTrades.status, "accepted")))) as TradeRow[];
  if (!pending.length) return out;
  const league = (await leagueById(db, leagueId))!;
  const policy = resolveReviewPolicy(league?.settings);
  for (const trade of pending) {
    // One trade that can no longer execute (a roster rule now fails) must not stop the rest of the league's trades; it
    // stays accepted and is retried at the next nightly run. One whose player or pick moved closes instead.
    // Respec Must Fix 10: a blocked trade waits for the next nightly run (12:05 AM ET), never a mid-day sweep.
    if (!blockedRetryDue(trade.payload?.blocked, nowMs)) continue;
    try {
      // Weekly leagues: a trade parked for the week goes through five minutes past ET midnight on its day.
      const effectiveOn = trade.payload?.effectiveOn;
      if (typeof effectiveOn === "string" && effectiveOn) {
        if (nowMs < etMidnightMs(effectiveOn) + 5 * 60_000) continue;
        await db.transaction(async (tx: HostedDb) => {
          await lockLeagueTrades(tx, leagueId);
          const [fresh] = (await tx.select().from(hostedTrades).where(eq(hostedTrades.id, trade.id)).for("update")) as TradeRow[];
          if (!fresh || fresh.status !== "accepted") return;
          // A weekly league: a trade held for the next day whose day falls inside a locked week waits for
          // the next week instead, so players never move while the week's lineups are locked.
          if ((fresh.payload as { heldFor?: string } | null)?.heldFor === "day" && await holdForWeek(tx, league, fresh, fresh.acceptances, nowMs)) return;
          await executeTradeTx(tx, fresh, nowMs); out.executed++;
        });
        continue;
      }
      const row = await findByRef(db, "tradeId", trade.id);
      const review = row?.review as ReviewState | undefined;
      // A commissioner review opened before windows existed (WP6 6.2) has no end: it waits for the person.
      if (!review || !review.windowEndsAt) continue;
      const involved = involvedFranchises(trade.payload.assets);
      const voters = await eligibleVoterCount(db, leagueId, involved);
      const outcome = reviewOutcome(policy, review, voters, nowMs);
      if (outcome === "pending") continue;
      await db.transaction(async (tx: HostedDb) => {
        await lockLeagueTrades(tx, leagueId);
        const [fresh] = (await tx.select().from(hostedTrades).where(eq(hostedTrades.id, trade.id)).for("update")) as TradeRow[];
        if (!fresh || fresh.status !== "accepted") return;
        if (outcome === "rejected") { await vetoTradeTx(tx, fresh, "vetoed by league vote", nowMs, review.votes); out.vetoed++; return; }
        // D7: a commissioner review nobody resolved by the end of its window is approved, and the league hears why.
        if (review.mode === "commissioner") await postSystemMessage(tx, trade.leagueId, "Approved: the commissioner's review window ended with no decision.");
        // The review ended at windowEndsAt (non-null, checked above); the trade takes effect the day after that.
        if (await holdTradeAndTell(tx, league, fresh, fresh.acceptances, nowMs, { type: "trade_approved", approvedBy: review.mode === "commissioner" ? "no_decision" : review.mode === "vote" ? "league" : "window" }, Date.parse(review.windowEndsAt!))) {
          // Parked until the day boundary or the week reopens: a league vote's card closes now, saying when it goes through.
          if (review.mode === "vote") discordInBackground(updateTradeVoteCard(tx, leagueId, { id: fresh.id, sides: await tradeSides(tx, leagueId, fresh.payload.assets).catch(() => []), votes: review.votes ?? null, status: "passed", by: "league", effectiveOn: fresh.payload?.effectiveOn ?? null, at: nowMs }));
        }
        else { await executeTradeTx(tx, fresh, nowMs); out.executed++; }
      });
    } catch (e) {
      console.warn(`[hosted] trade ${trade.id} did not process:`, messageOf(e));
      // Respec Must Fix 2: a player or pick that moved (another trade took him first) closes this one cleanly, "Closed:
      // Juan Soto is no longer on T1's roster.", instead of retrying a deal that can never happen.
      // A player who left every roster (an import, a commissioner fix) keeps the blocked path: the commissioner can put
      // him back and press Retry (WP6 6.1).
      if (e instanceof DraftEngineError && (e.code === "asset_not_owned" || e.code === "pick_used") && await assetNowElsewhere(db, leagueId, trade.payload?.assets ?? []).catch(() => false)) {
        await closeAcceptedTrade(db, trade.id, e.message, nowMs).catch((e2: unknown) => console.warn(`[hosted] trade ${trade.id} not closed:`, messageOf(e2)));
        continue;
      }
      await recordBlockedTrade(db, trade.id, league, blockedReasonOf(e), nowMs).catch((e2: unknown) => console.warn(`[hosted] trade ${trade.id} block not recorded:`, messageOf(e2)));
    }
  }
  return out;
}

/**
 * WP6 6.1: an accepted trade whose execution threw (an asset moved, a roster rule now fails) used to stay
 * `accepted` and be retried every 15 minutes forever, silently. Now the failure sits on the trade
 * (payload.blocked: reason, at, firstAt), every team in the deal and the commissioners hear once, and the
 * trade expires three days after the first failure unless a commissioner resolves it first (the resolve sheet
 * shows the reason and a Retry). The record is written outside the failed transaction, which rolled back.
 */
/**
 * Why a held trade did not go through, as managers read it (respec Should Fix 10): the engine's own sentence, or, for a
 * failure that is not a rule (a database error), a plain line. The raw error stays in the server log.
 */
function blockedReasonOf(e: unknown): string {
  if (e instanceof DraftEngineError && e.message) return e.message;
  return `Something went wrong moving the players. ${siteName()} tries again at the next nightly run.`;
}

/**
 * Did a player or pick in this deal go to another team (another trade or a claim took him first), rather than leave the
 * league's rosters? A used pick counts: it can never be traded again.
 */
async function assetNowElsewhere(db: HostedDb, leagueId: string, assets: TradeAsset[]): Promise<boolean> {
  const q = db;
  for (const a of assets) {
    if ((a.kind === "player" || a.kind === "drop") && a.playerId) {
      const rows: { franchiseId: string }[] = await q.select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.playerId, a.playerId)));
      if (!rows.some((r) => r.franchiseId === a.from) && rows.length > 0) return true;
    }
    const pickIds = a.kind === "pick" ? [[a.pickId, a.from]] : a.kind === "swap" ? [[a.pickId, a.from], [a.otherPickId, a.to]] : [];
    for (const [pickId, owner] of pickIds) {
      if (!pickId) continue;
      const [p] = await q.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.id, pickId));
      if (p && (p.currentFranchiseId !== owner || p.usedByDraftId)) return true;
    }
  }
  return false;
}

/** An accepted trade that can never go through (its player or pick moved) closes, with the reason on its thread. */
async function closeAcceptedTrade(db: HostedDb, tradeId: string, reason: string, nowMs: number) {
  await db.transaction(async (tx: HostedDb) => {
    const t = await lockTrade(tx, tradeId);
    if (t && t.status === "accepted") await closeOffer(tx, t, reason, { reason }, nowMs);
  });
}

async function recordBlockedTrade(db: HostedDb, tradeId: string, league: HostedLeague, reason: string, nowMs: number) {
  await db.transaction(async (tx: HostedDb) => {
    const [fresh] = (await tx.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId)).for("update")) as TradeRow[];
    if (!fresh || fresh.status !== "accepted") return;
    const payload = fresh.payload ?? {};
    const prior = payload.blocked ?? null;
    const at = new Date(nowMs).toISOString();
    const blocked = { reason: String(reason).slice(0, 500), at, firstAt: prior?.firstAt ?? at, notified: !!prior?.notified };
    const involved = involvedFranchises(payload.assets ?? []);
    if (nowMs - Date.parse(blocked.firstAt) >= BLOCKED_TRADE_EXPIRY_MS) {
      await tx.update(hostedTrades).set({ status: "expired", updatedAt: new Date(nowMs), payload: { ...payload, blocked, closedBy: "blocked" } }).where(eq(hostedTrades.id, tradeId));
      await transitionByRef(tx, "tradeId", tradeId, "expired", { review: { reason: `could not go through for three days: ${blocked.reason}` } }, nowMs);
      for (const f of involved) await notifyFranchise(tx, fresh.leagueId, f, "trade_expired", { tradeId, reason: "blocked", blockedReason: blocked.reason }, nowMs);
      await postSystemMessage(tx, fresh.leagueId, `The trade between ${await teamNames(tx, involved)} expired: it could not go through for three days (${blocked.reason}).`);
      await resolveReviewNotices(tx, fresh.leagueId, tradeId, "expired");
      return;
    }
    if (!blocked.notified) {
      blocked.notified = true;
      for (const f of involved) await notifyFranchise(tx, fresh.leagueId, f, "trade_blocked", { tradeId, reason: blocked.reason, teams: await teamNames(tx, involved) }, nowMs);
      if (league) await notifyCommissioners(tx, league, "trade_blocked", { tradeId, reason: blocked.reason, teams: await teamNames(tx, involved) }, nowMs, await managerIdsOf(tx, involved));
    }
    await tx.update(hostedTrades).set({ payload: { ...payload, blocked }, updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, tradeId));
  });
}

/**
 * Reverse an executed trade (commissioner): every asset goes back the way it
 * came, as long as the players are still where the trade put them. Picks,
 * FAAB and cap space reverse with paired ledger entries.
 */
export async function reverseTrade(db: HostedDb, tradeId: string, actorUserId: string, nowMs: number, reason?: string | null) {
  // TRADE-5: a reversal says why, like a veto; the reason goes to the league chat and the two teams.
  const why = String(reason ?? "").trim().slice(0, 500);
  if (why.length < 3) throw err("reason_required", "Say why you are reversing this trade");
  assertTradeWordsClean(why);
  return db.transaction(async (tx: HostedDb) => {
    const [trade] = (await tx.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId)).for("update")) as TradeRow[];
    if (!trade) throw err("not_found", "trade not found");
    if (trade.status !== "executed") throw err("bad_state", tradeStateMessage(trade.status));
    // Trade engine plan 5.3: reversals close after the window unless the trade carries a dispute.
    { const lg = await leagueById(tx, trade.leagueId); const late = lg ? await reversalProblem(tx, lg, trade, nowMs) : null; if (late) throw err("reversal_closed", late); }
    const assets: TradeAsset[] = trade.payload.assets;
    // SD4: as a trade does, the league's draft locks before any pick row moves back.
    if (assets.some((a) => a.kind === "pick")) await lockLeagueDraftRows(tx, trade.leagueId);
    const names = await playerNamesFor(tx, assets.map((a) => a.playerId));
    const nameOf = (id?: string) => names[id ?? ""] ?? "A player in this trade";
    for (const a of assets) {
      if (a.kind === "player") {
        const [row] = await tx.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, trade.leagueId), eq(hostedRosters.franchiseId, a.to), eq(hostedRosters.playerId, a.playerId!)));
        if (!row) throw err("bad_state", `${nameOf(a.playerId)} is no longer with the team that received him, so the trade cannot be reversed.`);
        // Copies of each player: the giver may have picked up another copy since.
        const [back] = await tx.select({ id: hostedRosters.id }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, trade.leagueId), eq(hostedRosters.franchiseId, a.from), eq(hostedRosters.playerId, a.playerId!)));
        if (back) throw err("bad_state", `${nameOf(a.playerId)} is on the team that gave him again, so the trade cannot be reversed.`);
      }
    }
    const lgR = await leagueById(tx, trade.leagueId);
    const reversedLocked = await lockedPlayerIds(tx, assets.filter((a) => a.kind === "player").map((a) => a.playerId!), nowMs, lgR ? leagueRules(lgR) : undefined);
    for (const a of assets) {
      if (a.kind === "player") {
        await tx.update(hostedRosters).set({ franchiseId: a.from, slot: "bench", acquiredVia: "reversal", acquiredAt: new Date(nowMs) })
          .where(and(eq(hostedRosters.leagueId, trade.leagueId), eq(hostedRosters.franchiseId, a.to), eq(hostedRosters.playerId, a.playerId!)));
        await recordTransfer(tx, { leagueId: trade.leagueId, playerId: a.playerId!, toFranchiseId: a.from, nowMs, locked: reversedLocked.has(a.playerId!) });
        await tx.update(hostedContracts).set({ franchiseId: a.from }).where(and(eq(hostedContracts.leagueId, trade.leagueId), eq(hostedContracts.franchiseId, a.to), eq(hostedContracts.playerId, a.playerId!)));
        // Retained salary (step 2b): the share this trade set comes off with it.
        if (Number(a.retainPct ?? 0) > 0 && await contractsV2On(tx)) {
          const [c] = await tx.select().from(hostedContractsV2).where(and(eq(hostedContractsV2.leagueId, trade.leagueId), eq(hostedContractsV2.franchiseId, a.from), eq(hostedContractsV2.playerId, a.playerId!)));
          if (c) await tx.update(hostedContractsV2).set({ retained: ((c.retained as (RetainedShare | null)[]) ?? []).filter((r) => r?.tradeId !== trade.id), updatedAt: new Date(nowMs) }).where(eq(hostedContractsV2.id, c.id));
        }
      } else if (a.kind === "pick") {
        const [pick] = await tx.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.id, a.pickId!));
        if (!pick || pick.currentFranchiseId !== a.to) throw err("bad_state", `${pick ? `The ${pick.season} round ${pick.round} pick` : "A pick in this trade"} has moved again, so the trade cannot be reversed.`);
        const provenance = [...(pick.provenance as unknown[]), { fromFranchiseId: a.to, toFranchiseId: a.from, tradeId: trade.id, reversal: true, at: new Date(nowMs).toISOString() }];
        await tx.update(hostedDraftPicks).set({ currentFranchiseId: a.from, provenance }).where(eq(hostedDraftPicks.id, a.pickId!));
        await reassignClockAfterPickTrade(tx, trade.leagueId, [a.pickId!], nowMs);
      } else if (a.kind === "faab") {
        const [lg] = await tx.select({ seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, trade.leagueId));
        const season = a.season != null ? Number(a.season) : Number(lg?.seasonYear ?? new Date(nowMs).getUTCFullYear());
        await faabInsert(tx, [
          { leagueId: trade.leagueId, franchiseId: a.to, amount: -a.amount!, entryType: "trade_out", ref: { tradeId: trade.id, reversal: true }, season },
          { leagueId: trade.leagueId, franchiseId: a.from, amount: a.amount!, entryType: "trade_in", ref: { tradeId: trade.id, reversal: true }, season },
        ]);
      } else if (a.kind === "drop") {
        // The dropped player comes back only if nobody picked him up, with the contract the drop ended and without its
        // dead money.
        // Copies of each player: he comes back when a copy is left and the team does not have him.
        const [lgc] = await tx.select({ id: hostedLeagues.id, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, trade.leagueId));
        if (lgc && await canHold(tx, lgc, a.from, a.playerId!)) {
          await tx.insert(hostedRosters).values({ leagueId: trade.leagueId, franchiseId: a.from, playerId: a.playerId!, slot: "bench", acquiredVia: "reversal", acquiredAt: new Date(nowMs) });
          await recordAcquire(tx, { leagueId: trade.leagueId, franchiseId: a.from, playerId: a.playerId!, via: "reversal", nowMs });
          await restoreTradeDrop(tx, trade.leagueId, a.from, a.playerId!, actorUserId, nowMs);
        }
      } else if (a.kind === "cap_space") {
        const [lg] = await tx.select({ seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, trade.leagueId));
        const season = a.season != null ? Number(a.season) : Number(lg?.seasonYear ?? new Date(nowMs).getUTCFullYear());
        await tx.insert(hostedCapLedger).values([
          { leagueId: trade.leagueId, franchiseId: a.to, season, entryType: "cap_trade_out", amount: String(a.amount!), ref: { tradeId: trade.id, reversal: true } },
          { leagueId: trade.leagueId, franchiseId: a.from, season, entryType: "cap_trade_in", amount: String(a.amount!), ref: { tradeId: trade.id, reversal: true } },
        ]);
      }
    }
    // Every open draft holding a pick that went back redraws its board (draft room overhaul #12).
    await announcePicksTraded(tx, trade.leagueId, assets.filter((a) => a.kind === "pick" && a.pickId).map((a) => a.pickId!));
    // Trade engine plan 6.1: the trade's conditions and swap rights come off the picks.
    await detachByTrade(tx, trade.leagueId, trade.id);
    await tx.update(hostedTrades).set({ status: "reversed", review: { ...spreadOf(trade.review), reversedBy: actorUserId, reversedAt: new Date(nowMs).toISOString() }, updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, trade.id));
    await transitionByRef(tx, "tradeId", trade.id, "reversed", { review: { resolvedBy: actorUserId, reason: `reversed by the commissioner: ${why}` }, actorUserId }, nowMs);
    await tx.insert(hostedLeagueAudit).values({ leagueId: trade.leagueId, actorUserId, action: "trade_reversed", payload: { tradeId: trade.id, assets, reason: why } });
    await appendThread(tx, trade, { by: "commissioner", at: new Date(nowMs).toISOString(), kind: "note", text: `Reversed: ${why}` });
    await postSystemMessage(tx, trade.leagueId, reverseLine({ teams: await teamNames(tx, involvedFranchises(assets)), reason: why }));
    for (const f of involvedFranchises(assets)) await notifyFranchise(tx, trade.leagueId, f, "trade_reversed", { tradeId: trade.id, reason: why }, nowMs);
    return { status: "reversed" };
  });
}

/** Ledger row for a trade, for routes that key on the ledger id. */
export async function tradeForTransaction(db: HostedDb, txId: string) {
  const row = await getTransaction(db, txId);
  if (!row || row.kind !== "trade") return null;
  const tradeId = fieldAt(row.ref, "tradeId") as string | null | undefined;
  if (!tradeId) return null;
  const [trade] = (await db.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId))) as TradeRow[];
  return trade ? { row, trade } : null;
}

/**
 * The commissioner reverses one ledger move (TRADE-4): a trade (with its reason, and the reversal window's check in
 * reverseTrade), a waiver award, or an add or drop. The website's ledger route and the app call this one function, so
 * the gate is one: the commissioner of this league, then the engine's own refusals. Moved from the website's route,
 * unchanged but for the refusals now carrying a code.
 */
export async function reverseLedgerRow(db: HostedDb, leagueId: string, txId: string, actor: { userId: string; isCommissioner: boolean }, nowMs: number, reason?: string | null) {
  if (!actor.isCommissioner) throw err("not_allowed", "Commissioner only");
  const row = await getTransaction(db, txId);
  if (!row || row.leagueId !== leagueId) throw err("not_found", "Transaction not found");
  if (row.kind === "trade") {
    const pair = await tradeForTransaction(db, row.id);
    if (!pair) throw err("not_found", "Trade not found");
    return reverseTrade(db, pair.trade.id, actor.userId, nowMs, reason ?? null);
  }
  if (row.kind === "waiver") return reverseWaiverAward(db, row.id, actor.userId, nowMs);
  return reverseRosterMove(db, row.id, actor.userId, nowMs);
}
