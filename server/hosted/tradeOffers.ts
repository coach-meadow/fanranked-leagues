/**
 * Offers between managers: propose, shop to several teams, edit, withdraw, decline, counter and comment, and what an
 * open offer holds.
 */
import { and, eq, sql, inArray } from "drizzle-orm";
import crypto from "node:crypto";
import { tierTransactionBlock } from "@shared/hosted/playoffDraftTiers";
import { hostedTrades, type TradeAsset } from "../../shared/models/hostedTransactions";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { offerExpiresAtMs, offerExpired } from "@shared/hosted/transactions";
import {
  validateAssetShape, resolveAssetRules, type TradeMessage, tradeVisibleTo, FOR_OTHERS_CLOSED_WARNING,
  tradeStateMessage, isOwnOffer, OWN_OFFER_ANSWER,
} from "@shared/hosted/trades";
import { tradeHeadline, counterChanges } from "@shared/hosted/tradeNotices";
import { hostedTradesV2 } from "../../shared/models/hostedTradesV2";
import { fieldAt } from "@shared/hosted/jsonRead";
import { clockNow } from "../lib/clock";
import { leagueById, leagueSettingsOf, teamIdsOf } from "./rows";
import { DraftEngineError, err } from "./core/errors";
import type { HostedDb } from "./core/db";
import { recordTransaction, transitionByRef, playerNamesFor, assetLabeller } from "./transactions";
import { tradeLimitProblem } from "./tradeGovernance";
import {
  assertTradeWordsClean, involvedFranchises, tradesV2On, type TradePayload, type TradeRow, appendThread, lockTrade,
  assertNotTestOffer,
} from "./tradeRows";
import {
  assertTradeWindow, assertTradeLegality, validateAssets, assertNoSelfTrade, tradeClosure, assertRosterFit,
  movedAssetProblem,
} from "./tradeChecks";
import { assertTeamsUnlocked, assertTeamsMayTrade } from "./moveGates";
import { tradeSides, notifyFranchise, notifyCommissioners, teamNames } from "./moveNotices";
import { refuseIfExpired, OFFER_EXPIRED_MESSAGE } from "./offerClosing";

/**
 * `forFranchiseId`: with `byCommissioner`, the team the commissioner made the offer for (the builder's left side); the
 * offer is recorded as that team's, made by the commissioner (respec Must Fix 5).
 */
export interface ProposeInput { leagueId: string; proposerFranchiseId: string; assets: TradeAsset[]; expiresAtMs?: number; note?: string | null; counterOf?: string | null; thread?: TradeMessage[]; byCommissioner?: boolean; proposerUserId?: string | null; groupId?: string | null; nowMs?: number; forFranchiseId?: string | null }

/**
 * The team a commissioner's offer is made for, or null for a manager's own offer. The named team when it is in the deal;
 * else, sent as the commissioner with the commissioner's acting team on one side of a two-team deal, the other side (the
 * builder lists every team, the commissioner's own too, Dec 14 2026 live test). An offer between two other teams that
 * names no team stays as it was (the first team in the deal, read as the commissioner's).
 */
function madeForTeam(input: ProposeInput, involved: string[]): string | null {
  if (!input.byCommissioner || input.counterOf) return null;
  const named = input.forFranchiseId ? String(input.forFranchiseId) : null;
  // Made for the commissioner's own acting team: that is the commissioner's own offer.
  if (named && named === input.proposerFranchiseId && involved.includes(named)) return null;
  if (named && involved.includes(named)) return named;
  if (involved.includes(input.proposerFranchiseId) && involved.length === 2) return involved.find((f) => f !== input.proposerFranchiseId) ?? null;
  return null;
}

export async function proposeTrade(db: HostedDb, input: ProposeInput) {
  assertTradeWordsClean(input.note);
  return db.transaction(async (tx: HostedDb) => proposeTradeTx(tx, input));
}

async function proposeTradeTx(tx: HostedDb, input: ProposeInput) {
  const franchises = await teamIdsOf(tx, input.leagueId);
  const [lg] = await tx.select({ settings: hostedLeagues.settings, seasonYear: hostedLeagues.seasonYear, kind: hostedLeagues.kind }).from(hostedLeagues).where(eq(hostedLeagues.id, input.leagueId));
  // Setup tiers: trades only where an Advanced Playoff Draft turned them on. Only a stored tier counts.
  if (!input.byCommissioner) { const tb = tierTransactionBlock(lg?.kind, fieldAt(lg?.settings, "game"), "trades"); if (tb) throw err("not_allowed", tb); }
  const shape = validateAssetShape(input.assets, franchises.map((f: { id: string }) => f.id), resolveAssetRules(lg?.settings, Number(lg?.seasonYear ?? new Date(clockNow()).getUTCFullYear())));
  if (shape) throw err("bad_trade", shape);
  const involved = involvedFranchises(input.assets);
  // Trade engine plan 2.4: the commissioner may propose for teams they do not manage; nobody has accepted yet.
  const forOthers = !!input.byCommissioner && !involved.includes(input.proposerFranchiseId);
  // Respec Must Fix 5: the offer belongs to the team the commissioner made it for, never to the
  // commissioner's own (acting) team. Named by the builder (`forFranchiseId`), or, when the commissioner's own team is one
  // side of a two-team deal sent as the commissioner, the other side. No team's acceptance is filled in for it.
  const madeFor = madeForTeam(input, involved);
  const commissionerOffer = forOthers || !!madeFor;
  // TRADE-2: the commissioner's powers cover deals between other teams only. With the commissioner's own
  // team in the deal every gate runs (window, locks, legality, limits, roster fit), as for any manager.
  const bypass = forOthers;
  const now0 = input.nowMs ?? clockNow();
  await assertTradeWindow(tx, input.leagueId, now0, bypass);
  if (!bypass) await assertTeamsUnlocked(tx, input.leagueId, involved);
  if (!bypass) await assertTeamsMayTrade(tx, input.leagueId, involved, input.proposerFranchiseId);
  if (!bypass) await assertTradeLegality(tx, input.leagueId, input.assets, now0);
  await validateAssets(tx, input.leagueId, input.assets, { byCommissioner: bypass });
  await assertNoSelfTrade(tx, input.leagueId, input.assets);
  if (!forOthers && !involved.includes(input.proposerFranchiseId)) throw err("bad_trade", "proposer is not part of the trade");
  const full = (await leagueById(tx, input.leagueId))!;
  // Trade engine plan 5.3: trade count limits per season and per pair.
  if (!bypass) { const limit = full ? await tradeLimitProblem(tx, full, input.assets, now0, { countAccepted: true }) : null; if (limit) throw err("trade_limit", limit); }
  // An offer between other teams while trading is closed still goes out, but its teams cannot accept it until trades
  // reopen: the commissioner hears that with the result (TRADE-2).
  const closedNow = forOthers ? await tradeClosure(tx, input.leagueId, now0) : null;
  const warning = closedNow ? FOR_OTHERS_CLOSED_WARNING : null;
  // The team sending the offer (a counter included) fits its own roster: the other side cannot fix it on accept. A
  // commissioner's offer has no team that accepted yet: every team fits, or names its drops, as it accepts.
  if (!commissionerOffer) await assertRosterFit(tx, full, input.assets, [input.proposerFranchiseId], now0, () => "proposer");
  const proposer = madeFor ?? (forOthers ? involved[0] : input.proposerFranchiseId);
  // The thread names the team the offer was made for, marked as made by the commissioner; an older For Other Teams offer
  // that named no team stays the commissioner's.
  const opener: TradeMessage = { by: madeFor ?? (forOthers ? "commissioner" : input.proposerFranchiseId), at: new Date(now0).toISOString(), kind: input.counterOf ? "counter" : "offer", text: String(input.note ?? "").slice(0, 500), ...(madeFor ? { byCommissioner: true } : {}) };
  const thread: TradeMessage[] = [...(input.thread ?? []), opener];
  const row = {
    leagueId: input.leagueId,
    proposerFranchiseId: proposer,
    // `ownTeamInDeal`: sent as the commissioner with the commissioner's own team in it, so every gate still runs at accept
    // and execution (TRADE-2); `byCommissioner` alone marks it made by the commissioner (commissionerGatesOff).
    payload: { assets: input.assets, thread, counterOf: input.counterOf ?? null, byCommissioner: commissionerOffer || undefined, ...(madeFor ? { madeFor } : {}), ...(commissionerOffer && !forOthers ? { ownTeamInDeal: true } : {}), ...(closedNow ? { sentWhileClosed: closedNow.key } : {}) },
    acceptances: commissionerOffer ? [] : [input.proposerFranchiseId],
    expiresAt: input.expiresAtMs ? new Date(input.expiresAtMs) : null,
    // The app clock: the app's re-send check and the repeat-pair signal compare it with the clock (demo leagues).
    createdAt: new Date(now0),
  };
  const v2 = await tradesV2On(tx);
  if ((input.groupId || input.proposerUserId) && !v2) throw err("trades_v2_unavailable", "Sending an offer to several teams needs the trades update (migration 0079)");
  const [trade] = v2
    ? await tx.insert(hostedTradesV2).values({ ...row, groupId: input.groupId ?? null, proposerUserId: input.proposerUserId ?? null }).returning()
    : await tx.insert(hostedTrades).values(row).returning();
  const now = clockNow();
  await recordTransaction(tx, {
    leagueId: input.leagueId, kind: "trade", status: "proposed", franchiseId: proposer, actorUserId: input.proposerUserId ?? undefined,
    payload: { assets: input.assets, names: await playerNamesFor(tx, input.assets.map((a) => a.playerId)) },
    ref: { tradeId: trade.id }, nowMs: now,
  });
  // T8: the notice names the team and the deal ("N1 offers Juan Soto for Bobby Witt Jr."); a counter says what changed.
  const sides = await tradeSides(tx, input.leagueId, input.assets);
  const fromTeam = sides.find((s) => s.id === proposer)?.team ?? null;
  const headline = tradeHeadline(sides, proposer, commissionerOffer ? "sends" : "offers");
  const note = String(input.note ?? "").trim().slice(0, 500) || null;
  let type = "trade_offered";
  let changes: string | null = null;
  if (input.counterOf && !forOthers) {
    type = "trade_countered";
    const [prior] = await tx.select({ payload: hostedTrades.payload }).from(hostedTrades).where(eq(hostedTrades.id, input.counterOf));
    const before: TradeAsset[] = (prior?.payload as TradePayload | null | undefined)?.assets ?? [];
    const label = await assetLabeller(tx, [...before, ...input.assets]);
    changes = counterChanges(before.map((a) => ({ ...a, label: label(a) })), input.assets.map((a) => ({ ...a, label: label(a) })), proposer);
  }
  // The commissioner who sent it needs no notice for their own acting team; every other team in the deal hears.
  for (const f of involved.filter((x) => forOthers || x !== input.proposerFranchiseId)) {
    const told = await notifyFranchise(tx, input.leagueId, f, type,
      { tradeId: trade.id, fromFranchiseId: commissionerOffer ? null : input.proposerFranchiseId, byCommissioner: commissionerOffer, fromTeam, headline, note, ...(type === "trade_countered" ? { counterOf: input.counterOf, changes } : {}) }, now);
    // A team with no manager (an imported league's unclaimed teams) has nobody to answer: the people who run the league
    // hear the offer is waiting on it, so it does not sit unseen until it expires. The
    // commissioner's own For Other Teams offer needs no notice to himself, and neither does the one who sent this.
    if (!told && !commissionerOffer && full) {
      const [sender] = await tx.select({ userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.id, input.proposerFranchiseId));
      const senders = new Set<string>([sender?.userId, input.proposerUserId].filter((u): u is string => !!u));
      await notifyCommissioners(tx, full, type, { tradeId: trade.id, fromFranchiseId: input.proposerFranchiseId, fromTeam, headline, note, openTeam: sides.find((s) => s.id === f)?.team ?? null, openFranchiseId: f }, now, senders);
    }
  }
  return warning ? { ...trade, warning } : trade;
}

/** A shop-to-many package as one partner gets it: the deal's own partner's side becomes that partner's. */
function shopPackageFor(assets: TradeAsset[], original: string, partner: string): TradeAsset[] {
  return assets.map((a) => ({ ...a, from: a.from === original ? partner : a.from, to: a.to === original ? partner : a.to }));
}

/**
 * The partners proposeTradeGroup would send no offer of this package now: a partner beyond the deal's own whose copy
 * names a player or pick that team does not have (the same check, so the same answer). Reads only.
 */
export async function shopPartnersLeftOut(db: HostedDb, leagueId: string, assets: TradeAsset[], proposerFranchiseId: string, partners: readonly string[]): Promise<string[]> {
  const others = involvedFranchises(assets).filter((f) => f !== proposerFranchiseId);
  if (others.length !== 1) return [];
  const out: string[] = [];
  for (const partner of Array.from(new Set(partners))) {
    if (partner === others[0] || partner === proposerFranchiseId) continue;
    if ((await movedAssetProblem(db, leagueId, shopPackageFor(assets, others[0], partner)))?.code === "asset_not_owned") out.push(partner);
  }
  return out;
}

/**
 * Shop to many (trade engine plan 2.3): the same offer to several partners,
 * one trade row each, sharing a group. The first team to accept gets the
 * deal; the others close as taken.
 */
export async function proposeTradeGroup(db: HostedDb, input: { leagueId: string; proposerFranchiseId: string; assets: TradeAsset[]; partners: string[]; expiresAtMs?: number; note?: string | null; nowMs?: number }) {
  assertTradeWordsClean(input.note);
  const partners = Array.from(new Set(input.partners.map(String).filter(Boolean)));
  if (partners.length < 1 || partners.length > 6) throw err("bad_request", "send an offer to one to six other teams");
  const others = involvedFranchises(input.assets).filter((f) => f !== input.proposerFranchiseId);
  if (others.length !== 1) throw err("bad_request", "shop a two-team offer: the same package to each partner");
  const original = others[0];
  if (partners.includes(input.proposerFranchiseId)) throw err("bad_request", "you cannot send an offer to yourself");
  return db.transaction(async (tx: HostedDb) => {
    if (!(await tradesV2On(tx))) throw err("trades_v2_unavailable", "Sending an offer to several teams needs the trades update (migration 0079)");
    const groupId = crypto.randomUUID();
    const trades: Awaited<ReturnType<typeof proposeTradeTx>>[] = [];
    for (const partner of Array.from(new Set([original, ...partners]))) {
      const assets = shopPackageFor(input.assets, original, partner);
      // A partner who does not own the package's players simply gets no offer (shopPartnersLeftOut reads the same).
      try { trades.push(await proposeTradeTx(tx, { leagueId: input.leagueId, proposerFranchiseId: input.proposerFranchiseId, assets, expiresAtMs: input.expiresAtMs, note: input.note, groupId, nowMs: input.nowMs })); }
      catch (e) { if (e instanceof DraftEngineError && e.code === "asset_not_owned" && partner !== original) continue; throw e; }
    }
    return { groupId, trades };
  });
}

/**
 * Commissioner edit (trade engine plan 2.4): the assets or the note change,
 * every acceptance resets, the version bumps and the offer goes back out.
 */
export async function editTrade(db: HostedDb, tradeId: string, actorUserId: string, patch: { assets?: TradeAsset[]; note?: string | null; clientId?: string | null }, nowMs: number, leagueId?: string) {
  assertTradeWordsClean(patch.note);
  return db.transaction(async (tx: HostedDb) => {
    const [trade] = (await tx.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId)).for("update")) as TradeRow[];
    if (!trade) throw err("not_found", "trade not found");
    if (leagueId && trade.leagueId !== leagueId) throw err("not_found", "trade not found");
    if (trade.status !== "offered" && trade.status !== "accepted") throw err("bad_state", tradeStateMessage(trade.status));
    const assets: TradeAsset[] = patch.assets ?? trade.payload.assets;
    await assertTeamsUnlocked(tx, trade.leagueId, involvedFranchises(assets));
    const franchises = await teamIdsOf(tx, trade.leagueId);
    const [lg] = await tx.select({ settings: hostedLeagues.settings, seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, trade.leagueId));
    const shape = validateAssetShape(assets, franchises.map((f: { id: string }) => f.id), resolveAssetRules(lg?.settings, Number(lg?.seasonYear ?? new Date(nowMs).getUTCFullYear())));
    if (shape) throw err("bad_trade", shape);
    await validateAssets(tx, trade.leagueId, assets);
    const thread: TradeMessage[] = [...(trade.payload.thread ?? []), { by: "commissioner", at: new Date(nowMs).toISOString(), kind: "edit", text: String(patch.note ?? "").slice(0, 500), ...(patch.clientId ? { clientId: patch.clientId } : {}) }];
    // TR6: the edited deal starts over, so nothing from the old one carries: no go-through day or hold, no block record,
    // no acceptance times, no reminder already sent (the fresh clock and any new review get their own), and a fresh
    // Offer Expiry from now.
    const payload: Record<string, unknown> = { ...trade.payload, assets, thread };
    for (const k of ["effectiveOn", "heldFor", "blocked", "acceptedAt", "acceptedOffseason", "reminded"]) delete payload[k];
    const expiresAt = new Date(offerExpiresAtMs(lg?.settings, nowMs));
    const v2 = await tradesV2On(tx);
    if (v2) await tx.update(hostedTradesV2).set({ payload, acceptances: [], status: "offered", expiresAt, version: sql`${hostedTradesV2.version} + 1`, updatedAt: new Date(nowMs) }).where(eq(hostedTradesV2.id, tradeId));
    else await tx.update(hostedTrades).set({ payload, acceptances: [], status: "offered", expiresAt, updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, tradeId));
    await transitionByRef(tx, "tradeId", tradeId, "proposed", { review: { mode: "none", votes: {}, windowEndsAt: null, reason: "edited by the commissioner" }, actorUserId, payload: { assets, names: await playerNamesFor(tx, assets.map((a) => a.playerId)) } }, nowMs);
    for (const f of involvedFranchises(assets)) await notifyFranchise(tx, trade.leagueId, f, "trade_edited", { tradeId, by: actorUserId }, nowMs);
    const [fresh] = (await tx.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId))) as TradeRow[];
    return fresh;
  });
}

export interface Hold { tradeId: string; teams: string[]; status: string; expiresAt: string | null }

/** Every player and pick sitting in an open offer, so a propose sheet can say so. */
export async function tradeHolds(db: HostedDb, leagueId: string, viewer?: { franchiseIds: readonly string[]; isCommissioner: boolean }): Promise<{ players: Record<string, Hold[]>; picks: Record<string, Hold[]> }> {
  const open = (await db.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, leagueId), inArray(hostedTrades.status, ["offered", "accepted"])))) as TradeRow[];
  const players: Record<string, Hold[]> = {}, picks: Record<string, Hold[]> = {};
  // A viewer sees holds only from trades they may see (T14): another pair's open offer stays private.
  for (const t of open) {
    if (viewer && !tradeVisibleTo(t, viewer)) continue;
    const assets: TradeAsset[] = t.payload?.assets ?? [];
    const hold: Hold = { tradeId: t.id, teams: involvedFranchises(assets), status: t.status, expiresAt: t.expiresAt ? new Date(t.expiresAt).toISOString() : null };
    for (const a of assets) {
      if ((a.kind === "player" || a.kind === "drop") && a.playerId) (players[a.playerId] ??= []).push(hold);
      if (a.kind === "pick" && a.pickId) (picks[a.pickId] ??= []).push(hold);
    }
  }
  return { players, picks };
}

/** The proposer pulls an open offer. */
/**
 * Pull an open offer: the team that made it, or (`byCommissioner`, the route checked it is a commissioner) an offer the
 * commissioner sent for other teams, which has no proposing team of its own (live test, Dec 12 2026). `franchiseId` is
 * ignored for the commissioner's; the thread and every team's notice say the commissioner pulled it.
 */
export async function withdrawTrade(db: HostedDb, tradeId: string, franchiseId: string, nowMs: number, note: string | null = null, opts: { byCommissioner?: boolean } = {}) {
  assertTradeWordsClean(note);
  return db.transaction(async (tx: HostedDb) => {
    const [trade] = (await tx.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId)).for("update")) as TradeRow[];
    if (!trade) throw err("not_found", "trade not found");
    if (trade.status !== "offered") throw err("bad_state", tradeStateMessage(trade.status));
    const byCommissioner = !!opts.byCommissioner;
    if (byCommissioner && !trade.payload?.byCommissioner) throw err("not_allowed", "Only the team that made the offer can withdraw it");
    if (!byCommissioner && trade.proposerFranchiseId !== franchiseId) throw err("not_allowed", "Only the team that made the offer can withdraw it");
    const by = byCommissioner ? "commissioner" : franchiseId;
    await appendThread(tx, trade, { by, at: new Date(nowMs).toISOString(), kind: "withdraw", text: String(note ?? "").slice(0, 500) });
    await tx.update(hostedTrades).set({ status: "withdrawn", updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, tradeId));
    await transitionByRef(tx, "tradeId", tradeId, "rejected", { review: { reason: "withdrawn" } }, nowMs);
    // T8: the notice names who pulled it and carries their note.
    const text = String(note ?? "").trim().slice(0, 500) || null;
    if (byCommissioner) {
      for (const f of involvedFranchises(trade.payload.assets)) await notifyFranchise(tx, trade.leagueId, f, "trade_withdrawn", { tradeId, by, byCommissioner: true, note: text }, nowMs);
      return { status: "withdrawn" };
    }
    const byTeam = await teamNames(tx, [franchiseId]);
    for (const f of involvedFranchises(trade.payload.assets).filter((x) => x !== franchiseId)) await notifyFranchise(tx, trade.leagueId, f, "trade_withdrawn", { tradeId, by: franchiseId, byTeam, note: text }, nowMs);
    return { status: "withdrawn" };
  });
}

/** An involved team turns the offer down. */
export async function declineTrade(db: HostedDb, tradeId: string, franchiseId: string, note: string | null, nowMs: number) {
  assertTradeWordsClean(note);
  await refuseIfExpired(db, tradeId, nowMs);
  return db.transaction(async (tx: HostedDb) => {
    const trade = await lockTrade(tx, tradeId);
    if (!trade) throw err("not_found", "trade not found");
    if (trade.status !== "offered") throw err("bad_state", tradeStateMessage(trade.status));
    if (offerExpired(trade, nowMs)) throw err("expired", OFFER_EXPIRED_MESSAGE);
    const involved = involvedFranchises(trade.payload.assets);
    if (!involved.includes(franchiseId)) throw err("not_involved", "franchise is not part of this trade");
    // Respec Must Fix 4: the proposer withdraws its offer; declining it told the other team the proposer declined.
    if (isOwnOffer(trade, franchiseId)) throw err("own_offer", OWN_OFFER_ANSWER);
    await appendThread(tx, trade, { by: franchiseId, at: new Date(nowMs).toISOString(), kind: "decline", text: String(note ?? "").slice(0, 500) });
    await tx.update(hostedTrades).set({ status: "declined", updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, tradeId));
    await transitionByRef(tx, "tradeId", tradeId, "rejected", { review: { reason: "declined" } }, nowMs);
    // T8: the notice names who declined and carries their note.
    const byTeam = await teamNames(tx, [franchiseId]);
    const text = String(note ?? "").trim().slice(0, 500) || null;
    for (const f of involved.filter((x) => x !== franchiseId)) await notifyFranchise(tx, trade.leagueId, f, "trade_declined", { tradeId, by: franchiseId, byTeam, note: text }, nowMs);
    return { status: "declined" };
  });
}

/**
 * Counter an open offer: the original closes as countered and a new offer carries the thread on. One transaction
 * with the original locked, so a counter that fails leaves the original open and a second counter or
 * an accept racing it waits, then finds it countered.
 */
export async function counterTrade(db: HostedDb, tradeId: string, franchiseId: string, assets: TradeAsset[], note: string | null, nowMs: number) {
  assertTradeWordsClean(note);
  await refuseIfExpired(db, tradeId, nowMs);
  return db.transaction(async (tx: HostedDb) => {
    const trade = await lockTrade(tx, tradeId);
    if (!trade) throw err("not_found", "trade not found");
    if (trade.status !== "offered") throw err("bad_state", tradeStateMessage(trade.status));
    if (offerExpired(trade, nowMs)) throw err("expired", OFFER_EXPIRED_MESSAGE);
    await assertNotTestOffer(tx, trade.leagueId, tradeId);
    const involved = involvedFranchises(trade.payload.assets);
    if (!involved.includes(franchiseId)) throw err("not_involved", "franchise is not part of this trade");
    // Respec Must Fix 4: the proposer does not counter its own offer (it withdraws it and sends a new one).
    if (isOwnOffer(trade, franchiseId)) throw err("own_offer", OWN_OFFER_ANSWER);
    const thread: TradeMessage[] = trade.payload.thread ?? [];
    // A counter is a new offer: it expires on the league's Offers Expire After clock like any other (it used to never expire).
    const lg = await leagueSettingsOf(tx, trade.leagueId);
    const next = await proposeTradeTx(tx, { leagueId: trade.leagueId, proposerFranchiseId: franchiseId, assets, note, counterOf: trade.id, thread, nowMs, expiresAtMs: offerExpiresAtMs(lg?.settings, nowMs) });
    await tx.update(hostedTrades).set({ status: "countered", updatedAt: new Date(nowMs), payload: { ...trade.payload, counteredBy: next.id } }).where(eq(hostedTrades.id, tradeId));
    await transitionByRef(tx, "tradeId", tradeId, "rejected", { review: { reason: "countered" } }, nowMs);
    return next;
  });
}

/**
 * A note in the thread from an involved team, or (`byCommissioner`, respec Must Fix 11) from a commissioner of the
 * league, in or out of the deal, written as "commissioner". The row is locked first (respec Must Fix 1): a comment
 * posted while an accept is saving waits for it and appends to what it saved, never writing an older copy of the trade
 * (its status, acceptances or drops) back over it.
 */
export async function commentTrade(db: HostedDb, tradeId: string, franchiseId: string, text: string, nowMs: number, opts: { byCommissioner?: boolean } = {}) {
  assertTradeWordsClean(text);
  return db.transaction(async (tx: HostedDb) => {
    const trade = await lockTrade(tx, tradeId);
    if (!trade) throw err("not_found", "trade not found");
    // Open or accepted trades only, as mayCommentOnTrade tells the page: a closed trade's thread is its record.
    if (trade.status !== "offered" && trade.status !== "accepted") throw err("bad_state", tradeStateMessage(trade.status));
    const involved = involvedFranchises(trade.payload.assets);
    const by = opts.byCommissioner ? "commissioner" : franchiseId;
    if (!opts.byCommissioner && !involved.includes(franchiseId)) throw err("not_involved", "Only the teams in this trade and the commissioner can comment on it.");
    const clean = String(text ?? "").trim().slice(0, 500);
    if (!clean) throw err("bad_request", "Write a comment first.");
    const payload = await appendThread(tx, trade, { by, at: new Date(nowMs).toISOString(), kind: "note", text: clean });
    for (const f of involved.filter((x) => x !== by)) await notifyFranchise(tx, trade.leagueId, f, "trade_comment", { tradeId, by }, nowMs);
    return { thread: payload.thread };
  });
}
