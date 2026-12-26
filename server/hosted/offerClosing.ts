/**
 * Offers that close themselves: expired, past the deadline, their players moved, another copy accepted, or their team
 * left.
 */
import { and, eq, lte, inArray } from "drizzle-orm";
import { hostedWaiverClaims, hostedTrades, type TradeAsset } from "../../shared/models/hostedTransactions";
import { hostedLeagues, hostedDraftPicks, hostedFranchises } from "../../shared/models/hostedLeagues";
import { offerExpired } from "@shared/hosted/transactions";
import { FREE_AGENT_NOTE, CLAIM_CANCELLED, WON_NOTE } from "@shared/hosted/waivers";
import { tradeWindowOpen, tradeClosureKey } from "@shared/hosted/trades";
import { tradeClosedMessage } from "@shared/hosted/leagueGuards";
import { tradesClosedMessage } from "@shared/hosted/seasonMode";
import { resolveCopies } from "@shared/hosted/playerPool";
import { hostedTradesV2 } from "../../shared/models/hostedTradesV2";
import { clockNow } from "../lib/clock";
import { notSampleLeague } from "./leagueScope";
import { jobLeagueRows, type JobScope } from "./jobScope";
import { leagueSettingsOf, savedCalendarOf } from "./rows";
import { DraftEngineError, err } from "./core/errors";
import type { HostedDb } from "./core/db";
import { transitionByRef, playerNamesFor } from "./transactions";
import { etDate } from "./scoring/statSync";
import { seasonModeFor } from "./seasonMode";
import { dropPlayer } from "./rosterEngine";
import { postSystemMessage } from "./fun/onboarding";
import { type TradeRow, tradesV2On, appendThread, involvedFranchises, lockTrade, type LoadedLeague, type WindowSettings } from "./tradeRows";
import { notifyFranchise, resolveReviewNotices, teamNames } from "./moveNotices";
import { movedAssetProblem } from "./tradeChecks";
import { pruneResolvedClaimSettings, type ClaimRow } from "./waiverClaims";

/** Siblings of a shop-to-many offer close as taken once every team accepts one (TR4; plan 2.3), and again as it executes. */
export async function closeGroupSiblings(tx: HostedDb, trade: TradeRow, nowMs: number) {
  if (!(await tradesV2On(tx))) return 0;
  const [me] = await tx.select({ groupId: hostedTradesV2.groupId }).from(hostedTradesV2).where(eq(hostedTradesV2.id, trade.id));
  if (!me?.groupId) return 0;
  const siblings = (await tx.select().from(hostedTradesV2).where(and(eq(hostedTradesV2.groupId, me.groupId), inArray(hostedTradesV2.status, ["offered", "accepted"])))) as TradeRow[];
  let closed = 0;
  for (const s of siblings) {
    if (s.id === trade.id) continue;
    await appendThread(tx, s, { by: "system", at: new Date(nowMs).toISOString(), kind: "note", text: "Taken: another team accepted this package first." });
    await tx.update(hostedTrades).set({ status: "taken", updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, s.id));
    await transitionByRef(tx, "tradeId", s.id, "rejected", { review: { reason: "taken by another team" } }, nowMs);
    for (const f of involvedFranchises(s.payload.assets).filter((x) => x !== trade.proposerFranchiseId)) await notifyFranchise(tx, s.leagueId, f, "trade_taken", { tradeId: s.id }, nowMs);
    closed++;
  }
  return closed;
}

/** What an expired offer says when someone tries to accept, counter or reject it. */
export const OFFER_EXPIRED_MESSAGE = "This offer has expired. Send a new one if you still want the deal.";

/** Mark one open offer expired and tell the teams. Returns false when it was no longer open. The row is locked first. */
async function expireOfferTx(tx: HostedDb, tradeId: string, nowMs: number): Promise<boolean> {
  const [fresh] = (await tx.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId)).for("update")) as TradeRow[];
  if (!fresh || fresh.status !== "offered") return false;
  await tx.update(hostedTrades).set({ status: "expired", updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, tradeId));
  await transitionByRef(tx, "tradeId", tradeId, "expired", { review: { reason: "expired" } }, nowMs);
  for (const f of involvedFranchises(fresh.payload.assets)) await notifyFranchise(tx, fresh.leagueId, f, "trade_expired", { tradeId }, nowMs);
  return true;
}

/**
 * Accept, Counter and Reject all refuse an offer past its deadline, even in the minutes before the
 * sweep gets to it. The offer is marked expired in its own transaction, so the refusal does not roll that back.
 */
export async function refuseIfExpired(db: HostedDb, tradeId: string, nowMs: number) {
  const [t] = await db.select({ status: hostedTrades.status, expiresAt: hostedTrades.expiresAt }).from(hostedTrades).where(eq(hostedTrades.id, tradeId));
  if (!t || !offerExpired(t, nowMs)) return;
  await db.transaction((tx: HostedDb) => expireOfferTx(tx, tradeId, nowMs));
  throw err("expired", OFFER_EXPIRED_MESSAGE);
}

/**
 * An offer whose player or pick moved since it was made closes on the spot, with the reason on the thread, and
 * the team that tried to accept hears the same sentence (never an id).
 */
export async function closeMovedOffer(db: HostedDb, tradeId: string, reason: string, nowMs: number): Promise<DraftEngineError> {
  await db.transaction(async (tx: HostedDb) => {
    const t = await lockTrade(tx, tradeId);
    if (t && (t.status === "offered" || t.status === "accepted")) await closeOffer(tx, t, reason, { reason }, nowMs);
  });
  return err("asset_moved", `${reason} This offer is closed now. Send a new one if you still want a deal.`);
}

/** Offers past their deadline close as expired. Runs for every league from the hosted-trades job. */
export async function expireTrades(db: HostedDb, nowMs: number, scope: JobScope = {}): Promise<{ expired: number }> {
  const due = (await db.select().from(hostedTrades).where(and(eq(hostedTrades.status, "offered"), lte(hostedTrades.expiresAt, new Date(nowMs)), notSampleLeague(hostedTrades.leagueId), jobLeagueRows(hostedTrades.leagueId, scope)))) as TradeRow[];
  let expired = 0;
  for (const trade of due) {
    if (await db.transaction((tx: HostedDb) => expireOfferTx(tx, trade.id, nowMs))) expired++;
  }
  return { expired };
}

/** A player or pick left where an open offer expected it: every such offer closes with a note. Called from executions and drops. */
export async function closeOffersNaming(tx: HostedDb, leagueId: string, what: { playerId?: string; pickId?: string; /** The team whose copy moved (copies of each player, Sep 26 2026). */ franchiseId?: string | null }, exceptTradeId: string | null, nowMs: number): Promise<number> {
  const open = (await tx.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, leagueId), inArray(hostedTrades.status, ["offered", "accepted"])))) as TradeRow[];
  if (!open.length) return 0;
  // With more than one copy, an offer for another team's copy of the player is untouched.
  let copyOf: string | null = null;
  if (what.playerId && what.franchiseId) {
    const lg = await leagueSettingsOf(tx, leagueId);
    if (resolveCopies(lg?.settings) > 1) copyOf = what.franchiseId;
  }
  let closed = 0;
  for (const t of open) {
    if (exceptTradeId && t.id === exceptTradeId) continue;
    const assets: TradeAsset[] = t.payload?.assets ?? [];
    const hit = what.playerId ? assets.find((a) => (a.kind === "player" || a.kind === "drop") && a.playerId === what.playerId && (!copyOf || a.from === copyOf)) : assets.find((a) => a.kind === "pick" && a.pickId === what.pickId);
    if (!hit) continue;
    // The sentence names the player or pick and the team this offer expected to hold it.
    const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, hit.from));
    const team = f?.name ?? "the team in this offer";
    let label = "a pick", reason = `A pick in this offer no longer belongs to ${team}.`;
    if (what.playerId) { label = (await playerNamesFor(tx, [what.playerId]))[what.playerId] ?? "a player"; reason = `${label === "a player" ? "A player in this offer" : label} is no longer on ${team}'s roster.`; }
    else if (what.pickId) { const [p] = await tx.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.id, what.pickId)); if (p) { label = `the ${p.season} round ${p.round} pick`; reason = `${team} no longer owns ${label}.`; } }
    // The row is locked and read again before it is written (respec Must Fix 1): an accept or a comment on it waits,
    // and its drops or thread are never written back over.
    const fresh = await lockTrade(tx, t.id);
    if (!fresh || (fresh.status !== "offered" && fresh.status !== "accepted")) continue;
    await closeOffer(tx, fresh, reason, { label, reason }, nowMs);
    closed++;
  }
  return closed;
}

/** Close one open or parked offer whose deal can no longer happen: the reason on the thread, the ledger row rejected, every team told. */
export async function closeOffer(tx: HostedDb, t: TradeRow, reason: string, notice: Record<string, unknown>, nowMs: number) {
  const assets: TradeAsset[] = t.payload?.assets ?? [];
  await appendThread(tx, t, { by: "system", at: new Date(nowMs).toISOString(), kind: "note", text: `Closed: ${reason}` });
  await tx.update(hostedTrades).set({ status: "closed", updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, t.id));
  await transitionByRef(tx, "tradeId", t.id, "rejected", { review: { reason: `closed: ${reason}` } }, nowMs);
  for (const f of involvedFranchises(assets)) await notifyFranchise(tx, t.leagueId, f, "trade_closed", { tradeId: t.id, ...notice }, nowMs);
  if (t.status === "accepted") await resolveReviewNotices(tx, t.leagueId, t.id, "closed");
}

/**
 * Every open offer whose player or pick has moved closes. The drop, claim, execution and commissioner
 * paths close offers as they move someone; this sweep catches every other way a player leaves a roster (a reversal,
 * keeper cuts, a rollover, a roster refresh) so no one sees an Accept button that can only fail. Offers already
 * accepted into review stay with the blocked-trade path, which retries and tells the commissioner.
 */
export async function closeMovedOffers(db: HostedDb, leagueId: string, nowMs: number): Promise<{ closed: number }> {
  const open = (await db.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, leagueId), eq(hostedTrades.status, "offered")))) as TradeRow[];
  let closed = 0;
  for (const t of open) {
    const moved = await movedAssetProblem(db, leagueId, t.payload?.assets ?? []);
    if (!moved) continue;
    await db.transaction(async (tx: HostedDb) => {
      const fresh = await lockTrade(tx, t.id);
      if (!fresh || fresh.status !== "offered") return;
      const again = await movedAssetProblem(tx, leagueId, fresh.payload?.assets ?? []);
      if (!again) return;
      await closeOffer(tx, fresh, again.message, { reason: again.message }, nowMs);
      closed++;
    });
  }
  return { closed };
}

/** A drop from the roster screen (manager or commissioner): the player leaves and every open offer counting on him closes, in one transaction. */
export async function dropAndCloseOffers(db: HostedDb, leagueId: string, franchiseId: string, playerId: string, season: number, actorUserId?: string, nowMs = clockNow()) {
  return db.transaction(async (tx: HostedDb) => {
    const r = await dropPlayer(tx, leagueId, franchiseId, playerId, season, actorUserId);
    await closeOffersNaming(tx, leagueId, { playerId, franchiseId }, null, nowMs);
    return r;
  });
}

/**
 * A team's seat opened: what its manager left
 * pending goes with them, so nothing runs for a team nobody manages and the next manager starts clean. Its pending
 * claims and queued moves are cancelled, the open offers it sent are withdrawn, and its acceptance comes off other
 * teams' open offers. An offer the commissioner sent for others stays open: it never carried this team's acceptance.
 * Runs in the seat write (server/hosted/openSeats.ts vacateSeat), after the seat is cleared.
 */
export async function clearVacatedTeamMoves(tx: HostedDb, franchiseId: string, nowMs: number = clockNow()): Promise<{ claims: number; withdrawn: number; unaccepted: number }> {
  const [team] = await tx.select({ leagueId: hostedFranchises.leagueId }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
  if (!team) return { claims: 0, withdrawn: 0, unaccepted: 0 };
  const leagueId = team.leagueId as string;
  const pending = await tx.select().from(hostedWaiverClaims).where(and(eq(hostedWaiverClaims.franchiseId, franchiseId), eq(hostedWaiverClaims.status, "pending"))).for("update");
  // A claim already won is the team's: the player joins for whoever manages it next.
  for (const claim of pending.filter((c: ClaimRow) => c.note !== WON_NOTE)) {
    await tx.update(hostedWaiverClaims).set({ status: CLAIM_CANCELLED, resolvedAt: new Date(nowMs), ...(claim.note === FREE_AGENT_NOTE ? { note: null } : {}) }).where(eq(hostedWaiverClaims.id, claim.id));
    await transitionByRef(tx, "claimId", claim.id, "rejected", { review: { reason: CLAIM_CANCELLED } }, nowMs);
  }
  await pruneResolvedClaimSettings(tx, leagueId, pending.filter((c: ClaimRow) => c.note !== WON_NOTE).map((c: ClaimRow) => c.id));
  let withdrawn = 0, unaccepted = 0;
  const open = (await tx.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, leagueId), eq(hostedTrades.status, "offered"))).for("update")) as TradeRow[];
  for (const trade of open) {
    const involved = involvedFranchises(trade.payload?.assets ?? []);
    if (!involved.includes(franchiseId)) continue;
    if (trade.proposerFranchiseId === franchiseId && !trade.payload?.byCommissioner) {
      await appendThread(tx, trade, { by: franchiseId, at: new Date(nowMs).toISOString(), kind: "withdraw", text: "" });
      await tx.update(hostedTrades).set({ status: "withdrawn", updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, trade.id));
      await transitionByRef(tx, "tradeId", trade.id, "rejected", { review: { reason: "withdrawn" } }, nowMs);
      const byTeam = await teamNames(tx, [franchiseId]);
      for (const f of involved.filter((x) => x !== franchiseId)) await notifyFranchise(tx, leagueId, f, "trade_withdrawn", { tradeId: trade.id, by: franchiseId, byTeam, note: null }, nowMs);
      withdrawn++;
      continue;
    }
    const acceptances = ((trade.acceptances as string[] | null) ?? []);
    if (!acceptances.includes(franchiseId)) continue;
    await tx.update(hostedTrades).set({ acceptances: acceptances.filter((x) => x !== franchiseId), updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, trade.id));
    unaccepted++;
  }
  return { claims: pending.length, withdrawn, unaccepted };
}

/**
 * Close review windows that have elapsed: vote-mode trades that were not
 * vetoed and window-mode trades nobody stopped both execute. Called from
 * the list routes so no cron is needed; safe to call any time.
 */
/**
 * Trade deadline: once the window closes, offers still waiting on an answer
 * close too, so no one sees an Accept button that can only fail. Deals both sides already
 * accepted before the deadline finish their review as usual.
 */
export async function closeOffersPastDeadline(db: HostedDb, leagueId: string, nowMs: number, loaded?: LoadedLeague | null): Promise<{ closed: number }> {
  // A caller that already read the league row this request passes it.
  const [league] = loaded && loaded.id === leagueId ? [loaded] : await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  if (!league) return { closed: 0 };
  const w = tradeWindowOpen(savedCalendarOf(league.settings), league.seasonYear, league.mode === "postseason" ? "postseason" : "season", etDate(nowMs), league.settings as WindowSettings);
  // TRADE-19: trades the commissioner closed for the offseason close open offers too, not only the calendar.
  const season = w.open ? await seasonModeFor(db, league, nowMs).catch(() => null) : null;
  const seasonClosed = !!season && !season.tradesOpen;
  if (w.open && !seasonClosed) return { closed: 0 };
  const why = w.open ? tradesClosedMessage(season) : tradeClosedMessage(w, w.reopens);
  // A For Other Teams offer the commissioner sent during this same closure waits for trades to reopen, as they were told.
  const closure = tradeClosureKey(w, seasonClosed);
  const open = (await db.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, leagueId), eq(hostedTrades.status, "offered")))) as TradeRow[];
  let closed = 0;
  const sentThisClosure = (t: TradeRow) => !!closure && (t.payload as { sentWhileClosed?: unknown } | null)?.sentWhileClosed === closure;
  for (const trade of open) {
    if (sentThisClosure(trade)) continue;
    await db.transaction(async (tx: HostedDb) => {
      const [fresh] = (await tx.select().from(hostedTrades).where(eq(hostedTrades.id, trade.id)).for("update")) as TradeRow[];
      if (!fresh || fresh.status !== "offered" || sentThisClosure(fresh)) return;
      await tx.update(hostedTrades).set({ status: "expired", updatedAt: new Date(nowMs), payload: { ...fresh.payload, closedBy: w.open ? "trades_closed" : "trade_deadline" } }).where(eq(hostedTrades.id, trade.id));
      await transitionByRef(tx, "tradeId", trade.id, "expired", { review: { reason: w.open ? "trades closed for the offseason" : "trade deadline passed" } }, nowMs);
      for (const f of involvedFranchises(fresh.payload.assets)) await notifyFranchise(tx, fresh.leagueId, f, "trade_expired", { tradeId: trade.id, reason: w.open ? "trades_closed" : "deadline" }, nowMs);
      closed++;
    });
  }
  if (closed) {
    await db.transaction(async (tx: HostedDb) => {
      await postSystemMessage(tx, leagueId, `${why} ${closed === 1 ? "One open offer was" : `${closed} open offers were`} closed.`);
    }).catch(() => undefined);
  }
  return { closed };
}
