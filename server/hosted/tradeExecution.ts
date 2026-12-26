/**
 * A deal accepted: the last checks, the hold for review or a locked week, the commissioner's word, and moving every
 * asset.
 */
import { and, eq, inArray } from "drizzle-orm";
import { keeperCutKind, resolveKeeperSettings, tradeKeeperNote } from "@shared/hosted/keeperCost";
import { tierTransactionBlock } from "@shared/hosted/playoffDraftTiers";
import { hostedTrades, type TradeAsset } from "../../shared/models/hostedTransactions";
import { hostedRosters, hostedContracts, hostedCapLedger } from "../../shared/models/hostedRosters";
import { hostedLeagues, hostedLeagueAudit, hostedDraftPicks, hostedDrafts, hostedFranchises, type HostedLeague } from "../../shared/models/hostedLeagues";
import { usesPickRows } from "../../shared/hosted/draftMath";
import { isSeasonKind } from "../../shared/hosted/funRules";
import {
  liveDraftPickTrade, liveDraftPickTradeLine, tradeHeldToNextDay, tradeEffectiveOn, resolveReviewPolicy,
  openReviewState, reviewWindowHours, offerExpired,
} from "@shared/hosted/transactions";
import { dayBoundaryRunAt } from "@shared/hosted/waivers";
import { partyResolveRefusal, tradeStateMessage, commissionerGatesOff } from "@shared/hosted/trades";
import { vetoLine, type TradeApprovedBy } from "@shared/hosted/tradeNotices";
import { resolveLegalityEnforcement } from "@shared/hosted/legalityEnforcement";
import { resolveEnforcement, retainedThroughSeason } from "@shared/hosted/capEnforcement";
import { retainedOn } from "@shared/hosted/keeperSalaryCap";
import { contractYearsLeft } from "@shared/hosted/contractMode";
import { resolveCalendar } from "@shared/hosted/calendar";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { fieldAt } from "@shared/hosted/jsonRead";
import { leagueById, teamIdsOf, savedCalendarOf } from "./rows";
import { activeRosterCount, ceilingFor } from "./fun/dynastyMoves";
import { announcePicksTraded, lockLeagueDraftRows, reassignClockAfterPickTrade } from "./draftEngine";
import { DraftEngineError, err, messageOf } from "./core/errors";
import type { HostedDb } from "./core/db";
import { recordTransfer } from "./rosterHistory";
import { transitionByRef, findByRef, playerNamesFor } from "./transactions";
import { etDate } from "./scoring/statSync";
import { recordContractEvents } from "./contractHistory";
import { rosterRulesPaused } from "./seasonMode";
import { contractsV2On } from "./contracts";
import { lockedPlayerIds } from "./fun/freeAgency";
import { isWeekly, weekLock, dayLabel } from "./weeklyRoster";
import { dropPlayer } from "./rosterEngine";
import { leagueRules } from "./eligibility";
import { tradeLimitProblem, recordSignals } from "./tradeGovernance";
import { attachCondition, grantSwapRight } from "./pickConditions";
import { postSystemMessage } from "./fun/onboarding";
import { postTradeCard, discordInBackground, postTradeVoteCard, updateTradeVoteCard, postCommissionerReviewCard } from "./discord";
import { tradeReviewFeedLine } from "./discordFeeds";
import { refuseIfExpired, closeMovedOffer, OFFER_EXPIRED_MESSAGE, closeGroupSiblings, closeOffersNaming } from "./offerClosing";
import {
  tradeLeagueId, lockLeagueTrades, lockTrade, assertNotTestOffer, involvedFranchises, type TradeRow,
  assertTradeWordsClean, appendThread, type RetainedShare,
} from "./tradeRows";
import {
  movedAssetProblem, validateAssets, inAnotherTradeProblem, assertNoSelfTrade, assertTradeWindow, assertTradeLegality,
  assertRosterFit, vetoesNeededFor, rosterLimitOn, overLimitMessage, assertRookieRule, assertMlbTeamRule,
} from "./tradeChecks";
import { assertTeamsUnlocked, assertTeamsMayTrade } from "./moveGates";
import { notifyFranchise, teamNames, notifyCommissioners, managerIdsOf, tradeSides, resolveReviewNotices } from "./moveNotices";
import { faabInsert } from "./faab";

/** Accept on behalf of a franchise. When every involved franchise has
 *  accepted: execute immediately, or park as accepted when the league uses
 *  commissioner review (settings.trades.review === "commissioner"). */
export async function acceptTrade(db: HostedDb, tradeId: string, franchiseId: string, nowMs: number, opts: { drops?: string[] } = {}) {
  await refuseIfExpired(db, tradeId, nowMs);
  try {
    return await acceptTradeTx(db, tradeId, franchiseId, nowMs, opts);
  } catch (e) {
    if (e instanceof DraftEngineError && e.code === "asset_moved") throw await closeMovedOffer(db, tradeId, e.message, nowMs);
    throw e;
  }
}

async function acceptTradeTx(db: HostedDb, tradeId: string, franchiseId: string, nowMs: number, opts: { drops?: string[] }) {
  return db.transaction(async (tx: HostedDb) => {
    const leagueOf = await tradeLeagueId(tx, tradeId);
    if (leagueOf) await lockLeagueTrades(tx, leagueOf);
    let trade = await lockTrade(tx, tradeId);
    if (!trade) throw err("not_found", "trade not found");
    if (trade.status !== "offered") throw err("bad_state", tradeStateMessage(trade.status));
    if (offerExpired(trade, nowMs)) throw err("expired", OFFER_EXPIRED_MESSAGE);
    await assertNotTestOffer(tx, trade.leagueId, tradeId);
    // A team that already accepted (a double tap, or the site and Discord at once) changes nothing: the same answer, no
    // second round of notices, and its first accept's drops and time stand.
    { const involved0 = involvedFranchises(trade.payload.assets ?? []); const prior = (trade.acceptances ?? []) as string[];
      if (involved0.includes(franchiseId) && prior.includes(franchiseId)) return { status: "offered", acceptances: prior, waitingOn: involved0.filter((f) => !prior.includes(f)) }; }
    { const [lgT] = await tx.select({ settings: hostedLeagues.settings, kind: hostedLeagues.kind }).from(hostedLeagues).where(eq(hostedLeagues.id, trade.leagueId)); const tb = tierTransactionBlock(lgT?.kind, fieldAt(lgT?.settings, "game"), "trades"); if (tb) throw err("not_allowed", tb); }
    // Every player and pick still where the offer expects it; one that moved closes the offer.
    { const moved = await movedAssetProblem(tx, trade.leagueId, trade.payload.assets ?? []); if (moved) throw err("asset_moved", moved.message); }
    // Trade engine plan 1.4: the accepting team can name the drops that make the deal fit.
    const drops = Array.from(new Set((opts.drops ?? []).map(String).filter(Boolean)));
    if (drops.length) {
      const assets0: TradeAsset[] = trade.payload.assets ?? [];
      if (!involvedFranchises(assets0).includes(franchiseId)) throw err("not_involved", "franchise is not part of this trade");
      const assets = [...assets0.filter((a) => !(a.kind === "drop" && a.from === franchiseId)), ...drops.map((playerId) => ({ kind: "drop" as const, playerId, from: franchiseId, to: franchiseId }))];
      await validateAssets(tx, trade.leagueId, assets, { dropsJudgedFor: franchiseId });
      const payload = { ...trade.payload, assets };
      await tx.update(hostedTrades).set({ payload, updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, tradeId));
      trade = { ...trade, payload };
    } else {
      // The rest of what proposing checked (FAAB, cap room, rookie counts) can have changed since; check it again.
      await validateAssets(tx, trade.leagueId, trade.payload.assets ?? [], { dropsChecked: true });
    }
    const involved = involvedFranchises(trade.payload.assets);
    if (!involved.includes(franchiseId)) throw err("not_involved", "franchise is not part of this trade");
    // Respec Must Fix 2: a player or pick already in another accepted trade cannot be accepted away a second time.
    { const clash = await inAnotherTradeProblem(tx, trade.leagueId, trade.id, trade.payload.assets ?? []); if (clash) throw err("in_another_trade", clash.message); }
    await assertNoSelfTrade(tx, trade.leagueId, trade.payload.assets ?? []);
    await assertTradeWindow(tx, trade.leagueId, nowMs);
    await assertTeamsUnlocked(tx, trade.leagueId, involved);
    await assertTeamsMayTrade(tx, trade.leagueId, involved, franchiseId);
    await assertTradeLegality(tx, trade.leagueId, trade.payload.assets ?? [], nowMs);
    const acceptances: string[] = Array.from(new Set([...(trade.acceptances as string[]), franchiseId]));
    const everyoneIn = involved.every((f) => acceptances.includes(f));
    // The accepting team fits its roster (or names drops); on the final accept every team does, before any review starts.
    { const lgFit = (await leagueById(tx, trade.leagueId))!; await assertRosterFit(tx, lgFit, trade.payload.assets ?? [], everyoneIn ? involved : [franchiseId], nowMs, (fid) => (fid === franchiseId ? "acceptor" : "other")); }
    // Trade engine plan 3.3: the timeline needs to know when each team said yes.
    const stamped = { ...trade.payload, acceptedAt: { ...(trade.payload.acceptedAt ?? {}), [franchiseId]: new Date(nowMs).toISOString() } };
    await tx.update(hostedTrades).set({ payload: stamped }).where(eq(hostedTrades.id, tradeId));
    trade = { ...trade, payload: stamped };
    if (!everyoneIn) {
      await tx.update(hostedTrades).set({ acceptances, updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, tradeId));
      // Trade engine plan 0.3: the other teams hear who is in and who is still out.
      const waitingOn = involved.filter((f) => !acceptances.includes(f));
      for (const f of involved.filter((x) => x !== franchiseId)) {
        await notifyFranchise(tx, trade.leagueId, f, "trade_accepted", { tradeId, by: franchiseId, waitingOn }, nowMs);
      }
      return { status: "offered", acceptances, waitingOn };
    }
    const league = (await leagueById(tx, trade.leagueId))!;
    // TR5: the trade limits count this deal against every accepted one too, so offers sent side by side cannot all land.
    if (league && !commissionerGatesOff(trade.payload)) { const limit = await tradeLimitProblem(tx, league, trade.payload.assets ?? [], nowMs, { countAccepted: true, excludeTradeId: trade.id }); if (limit) throw err("trade_limit", limit); }
    // TR4: Shop to Many goes to the first team to accept: the package's other copies close as taken now, not at midnight.
    await closeGroupSiblings(tx, trade, nowMs);
    // TR10: a deal every team accepted while Offseason Mode paused roster limits lands under that rule, even when it goes
    // through on or after Opening Day (after a review, or at the next day boundary).
    if (league && !resolveLegalityEnforcement(league.settings).allowIllegal && await rosterRulesPaused(tx, league, nowMs)) {
      const payload = { ...trade.payload, acceptedOffseason: true };
      await tx.update(hostedTrades).set({ payload }).where(eq(hostedTrades.id, tradeId));
      trade = { ...trade, payload };
    }
    // Review policy (plan 1.4): commissioner approval, a league vote, or a
    // timed window all park the trade as `accepted` in hosted_trades and
    // `review` in the ledger; the policy decides what ends the wait. A trade of only the running draft's own picks
    // skips it: it goes through now, before the picks come up, and the commissioner can reverse it.
    const liveDraft = !!league && await tradesRunningDraftPicksOnly(tx, league, trade.payload.assets ?? []);
    const policy = liveDraft ? { ...resolveReviewPolicy(league?.settings), mode: "none" as const } : resolveReviewPolicy(league?.settings);
    if (liveDraft) await postSystemMessage(tx, trade.leagueId, liveDraftPickTradeLine(await teamNames(tx, involved)));
    if (policy.mode !== "none") {
      await tx.update(hostedTrades).set({ status: "accepted", acceptances, updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, tradeId));
      // Trade engine plan 5.2: what the engine notices sits beside the trade for the commissioner and the voters.
      if (league) await recordSignals(tx, league, { ...trade, status: "accepted" }, nowMs).catch(() => 0);
      const teams = await teamNames(tx, involved);
      await postSystemMessage(tx, trade.leagueId, policy.mode === "vote" ? `A trade between ${teams} is up for a league vote.` : `A trade between ${teams} is under review.`);
      await transitionByRef(tx, "tradeId", tradeId, "review", {
        review: openReviewState(policy, nowMs),
        fallback: { leagueId: trade.leagueId, kind: "trade", franchiseId: trade.proposerFranchiseId, payload: { assets: trade.payload.assets } },
      }, nowMs);
      const closesAt = new Date(nowMs + (reviewWindowHours(policy) ?? policy.windowHours) * 3_600_000).toISOString();
      // A league with fewer voters than Votes to Veto: every voter vetoing blocks it (vetoesNeeded).
      const votesToVeto = (await vetoesNeededFor(tx, { id: trade.leagueId, settings: league?.settings }, trade.payload.assets ?? [])) ?? policy.votesToVeto;
      // T8: the teams in the deal hear what it waits on and when that ends; the team that just accepted saw it on screen.
      for (const f of involved.filter((x) => x !== franchiseId)) {
        await notifyFranchise(tx, trade.leagueId, f, "trade_in_review", { tradeId: trade.id, mode: policy.mode, closesAt, votesToVeto: policy.mode === "vote" ? votesToVeto : null, teams }, nowMs);
      }
      if (policy.mode === "vote") {
        const all = await teamIdsOf(tx, trade.leagueId);
        for (const f of all) if (!involved.includes(f.id)) await notifyFranchise(tx, trade.leagueId, f.id, "trade_vote_open", { tradeId: trade.id, closesAt, teams }, nowMs);
      }
      // WP6 6.2: the commissioner and co-commissioners hear a trade is waiting on them, with the two teams and when the window ends.
      if (policy.mode === "commissioner" && league) {
        // TRADE-6: a commissioner who runs a team in the deal heard as a manager and does not decide it.
        await notifyCommissioners(tx, league, "trade_review_needed", { tradeId: trade.id, teams, closesAt, leagueName: league.name }, nowMs, await managerIdsOf(tx, involved));
      }
      // Discord: the vote card with Approve and Veto in #trades, or the review card in #commissioner.
      const sidesForCard = await tradeSides(tx, trade.leagueId, trade.payload.assets).catch(() => []);
      // The commissioners' channel on the site gets the same review notice the server's does, saved with the trade.
      if (sidesForCard.length && policy.mode !== "vote") await tradeReviewFeedLine(tx, trade.leagueId, sidesForCard).catch((e: unknown) => console.warn("[discord-feeds] review line not written:", messageOf(e)));
      if (sidesForCard.length) discordInBackground(policy.mode === "vote" ? postTradeVoteCard(tx, trade.leagueId, { id: trade.id, sides: sidesForCard, closesAt, votes: {} }) : postCommissionerReviewCard(tx, trade.leagueId, { id: trade.id, sides: sidesForCard, closesAt }));
      return { status: "accepted", acceptances, review: policy.mode, closesAt, votesToVeto };
    }
    if (await holdTradeAndTell(tx, league, trade, acceptances, nowMs, { type: "trade_accepted", by: franchiseId })) return { status: "accepted", acceptances, effectiveOn: trade.payload.effectiveOn, heldFor: trade.payload.heldFor };
    await executeTradeTx(tx, trade, nowMs);
    return { status: "executed", acceptances };
  });
}

/**
 * Is this deal made only of the league's running draft's own picks (shared/hosted/transactions liveDraftPickTrade)? The
 * running draft is a startup or rookie draft on the season's pick rows, active or paused; its picks are the rows of the
 * league's current season.
 */
async function tradesRunningDraftPicksOnly(tx: HostedDb, league: { id: string; kind?: string | null; state: string; seasonYear: number }, assets: TradeAsset[]): Promise<boolean> {
  if (league.state !== "drafting" || !assets.length || assets.some((a) => a.kind !== "pick")) return false;
  const drafts: { type: string; status: string }[] = await tx.select({ type: hostedDrafts.type, status: hostedDrafts.status }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
  const running = drafts.some((d) => (d.status === "active" || d.status === "paused") && usesPickRows({ seasonKind: isSeasonKind(league.kind), type: d.type }));
  if (!running) return false;
  const ids = assets.map((a) => a.pickId).filter((x): x is string => !!x);
  const picks: { id: string; season: number }[] = ids.length ? await tx.select({ id: hostedDraftPicks.id, season: hostedDraftPicks.season }).from(hostedDraftPicks).where(inArray(hostedDraftPicks.id, ids)) : [];
  const seasonOf = new Map(picks.map((p) => [String(p.id), Number(p.season)]));
  return liveDraftPickTrade(league.state, Number(league.seasonYear), assets, (a) => seasonOf.get(String((a as TradeAsset).pickId ?? "")));
}

/**
 * Weekly leagues: a trade accepted (or approved) while the week is locked parks as
 * `accepted` with payload.effectiveOn = the next week's first day; the 15-minute sweep executes it then.
 * `lockAtMs` is when the lock is read: the moment the players would otherwise move (holdTrade), so a trade that goes
 * final before the week locks but would move after it waits for the next week from the start.
 * Returns true when the trade was parked.
 */
export async function holdForWeek(tx: HostedDb, league: HostedLeague, trade: TradeRow, acceptances: string[] | null | undefined, nowMs: number, lockAtMs: number = nowMs): Promise<boolean> {
  if (!league || !isWeekly(league)) return false;
  const wl = await weekLock(tx, league, lockAtMs);
  if (!wl.locked || !wl.nextStartsOn) return false;
  const payload = { ...trade.payload, effectiveOn: wl.nextStartsOn, heldFor: "week" };
  trade.payload = payload;
  await tx.update(hostedTrades).set({ status: "accepted", acceptances: acceptances ?? trade.acceptances, payload, updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, trade.id));
  await postSystemMessage(tx, trade.leagueId, `A trade between ${await teamNames(tx, involvedFranchises(payload.assets))} is accepted and takes effect ${dayLabel(wl.nextStartsOn)}, when the ${wl.unit ?? "week"}'s lineups reopen.`);
  return true;
}

/**
 * Every trade that is final (all teams accepted, any review over) parks until the next day boundary: `accepted` with payload.effectiveOn = tomorrow, and the trade sweep
 * (processTradeWindows) moves the players five minutes past Eastern midnight, so the trade day's stats stay with the
 * teams that had the players. A weekly league whose week is locked by then parks until the week reopens instead (holdForWeek).
 * `finalMs` is when the review ended (a window seen by a later sweep): the trade takes effect the day after it, so one
 * that closed just before midnight still moves on the next day.
 * Returns true when the trade was parked; false only during a live draft, where a traded pick moves at once.
 */
async function holdTrade(tx: HostedDb, league: HostedLeague, trade: TradeRow, acceptances: string[] | null | undefined, nowMs: number, finalMs: number = nowMs): Promise<boolean> {
  const due = tradeEffectiveOn(nowMs, finalMs);
  const nextDay = !!league && tradeHeldToNextDay(league.state);
  // The week's lock as it will stand when the players would move (the day boundary; now during a live draft): a
  // Monday-morning trade in a week that locks Monday night waits for the next week from the start, not after the
  // midnight sweep finds the week locked (that re-park stays the backstop for a lock that moves).
  if (await holdForWeek(tx, league, trade, acceptances, nowMs, nextDay ? Math.max(nowMs, dayBoundaryRunAt(due)) : nowMs)) return true;
  if (!nextDay) return false;
  // A deal that could not go through now is refused now (as executeTradeTx would), not discovered at midnight. Its drops
  // were judged when they were added (TR2): a roster that shrank since does not refuse the deal.
  await validateAssets(tx, trade.leagueId, trade.payload.assets, { dropsChecked: true, settled: true });
  const payload = { ...trade.payload, effectiveOn: due, heldFor: "day" };
  trade.payload = payload;
  await tx.update(hostedTrades).set({ status: "accepted", acceptances: acceptances ?? trade.acceptances, payload, updatedAt: new Date(nowMs) }).where(eq(hostedTrades.id, trade.id));
  const names = await teamNames(tx, involvedFranchises(payload.assets));
  // A review that closed just before midnight, seen just after it: the players move at this boundary, not the next.
  await postSystemMessage(tx, trade.leagueId, payload.effectiveOn === etDate(nowMs)
    ? `A trade between ${names} is accepted and takes effect in the next few minutes, before today's games.`
    : `A trade between ${names} is accepted and takes effect after midnight Eastern. Today's stats stay with the teams that have the players now.`);
  return true;
}

/**
 * Must Fix 7 (trade flow respec, Dec 14 2026): holdTrade, and once the trade is parked its teams hear when it goes
 * through. An accept in a league with no review tells the other teams (the one that accepted saw it on screen); an
 * approval (the commissioner, the league's vote, a review window that closed) tells every team in the deal.
 */
export async function holdTradeAndTell(tx: HostedDb, league: HostedLeague, trade: TradeRow, acceptances: string[] | null | undefined, nowMs: number, notice: { type: "trade_accepted"; by: string } | { type: "trade_approved"; approvedBy: TradeApprovedBy }, finalMs: number = nowMs): Promise<boolean> {
  if (!(await holdTrade(tx, league, trade, acceptances, nowMs, finalMs))) return false;
  const p = trade.payload ?? {};
  const when = { effectiveOn: p.effectiveOn ?? null, heldFor: p.heldFor ?? null };
  for (const f of involvedFranchises(p.assets ?? [])) {
    if (notice.type === "trade_accepted" && f === notice.by) continue;
    await notifyFranchise(tx, trade.leagueId, f, notice.type, { tradeId: trade.id, ...when, ...(notice.type === "trade_accepted" ? { by: notice.by, final: true } : { approvedBy: notice.approvedBy }) }, nowMs);
  }
  return true;
}

export async function commissionerResolveTrade(
  db: HostedDb,
  tradeId: string,
  action: "approve" | "veto",
  actorUserId: string,
  nowMs: number,
  leagueId?: string,
  reason?: string | null,
) {
  // A veto's reason goes on the thread, to league chat and to both teams: the word filter refuses it first, as a trade note.
  if (action === "veto") assertTradeWordsClean(String(reason ?? "").trim().slice(0, 500));
  return db.transaction(async (tx: HostedDb) => {
    // Approve can execute the trade: one league's executions run one at a time (lockLeagueTrades).
    const leagueOf = await tradeLeagueId(tx, tradeId);
    if (leagueOf) await lockLeagueTrades(tx, leagueOf);
    const trade = await lockTrade(tx, tradeId);
    if (!trade) throw err("not_found", "trade not found");
    // Hardening plan 0.3: a commissioner resolves trades in their own league only.
    if (leagueId && trade.leagueId !== leagueId) throw err("not_found", "trade not found");
    if (trade.status !== "accepted") throw err("bad_state", tradeStateMessage(trade.status));
    // TRADE-6: a commissioner or co-commissioner who runs a team in the deal does not decide it.
    if ((await managerIdsOf(tx, involvedFranchises(trade.payload.assets ?? []))).has(actorUserId)) {
      const row = await findByRef(tx, "tradeId", trade.id).catch(() => null);
      throw err("party_to_trade", partyResolveRefusal((fieldAt(row?.review, "mode") ?? null) as Parameters<typeof partyResolveRefusal>[0]));
    }
    if (action === "veto") {
      // Trade engine plan 5.3: a veto says why, and the reason goes on the thread.
      const why = String(reason ?? "").trim().slice(0, 500);
      if (why.length < 3) throw err("reason_required", "Say why you are vetoing this trade");
      await appendThread(tx, trade, { by: "commissioner", at: new Date(nowMs).toISOString(), kind: "note", text: `Vetoed: ${why}` });
      await tx.update(hostedTrades).set({
        status: "vetoed", review: { by: actorUserId, at: new Date(nowMs).toISOString(), reason: why }, updatedAt: new Date(nowMs),
      }).where(eq(hostedTrades.id, tradeId));
      await transitionByRef(tx, "tradeId", tradeId, "rejected", { review: { resolvedBy: actorUserId, reason: `vetoed by the commissioner: ${why}` }, actorUserId }, nowMs);
      await postSystemMessage(tx, trade.leagueId, vetoLine(false, { teams: await teamNames(tx, involvedFranchises(trade.payload.assets)), reason: why }));
      for (const f of involvedFranchises(trade.payload.assets)) {
        await notifyFranchise(tx, trade.leagueId, f, "trade_vetoed", { tradeId: trade.id, reason: why, by: "commissioner" }, nowMs);
      }
      await resolveReviewNotices(tx, trade.leagueId, trade.id, "vetoed");
      // A veto during a league vote closes the #trades vote card (a trade with no vote card has nothing to edit).
      discordInBackground(updateTradeVoteCard(tx, trade.leagueId, { id: trade.id, sides: await tradeSides(tx, trade.leagueId, trade.payload.assets).catch(() => []), votes: null, status: "vetoed", by: "commissioner" }));
      return { status: "vetoed" };
    }
    const lg = (await leagueById(tx, trade.leagueId))!;
    if (await holdTradeAndTell(tx, lg, trade, trade.acceptances, nowMs, { type: "trade_approved", approvedBy: "commissioner" })) {
      discordInBackground(updateTradeVoteCard(tx, trade.leagueId, { id: trade.id, sides: await tradeSides(tx, trade.leagueId, trade.payload.assets).catch(() => []), votes: null, status: "passed", by: "commissioner", effectiveOn: trade.payload.effectiveOn ?? null, at: nowMs }));
      return { status: "accepted", effectiveOn: trade.payload.effectiveOn, heldFor: trade.payload.heldFor };
    }
    await executeTradeTx(tx, trade, nowMs, actorUserId);
    return { status: "executed" };
  });
}

/**
 * KEV1: what an executed trade did to each team's keeper list, by franchise (keeperCost.tradeKeeperNote):
 * who arrived unmarked, which saved keepers left (`keptBefore`: "franchise:player" for the marks the trade cleared),
 * and the team's count now. Read after the rosters moved; nothing once the keeper deadline has passed.
 */
async function tradeKeeperNotes(tx: HostedDb, league: HostedLeague, assets: TradeAsset[], keptBefore: ReadonlySet<string>, nowMs: number): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const moved = assets.filter((a) => a.kind === "player" && a.playerId);
  if (!moved.length) return out;
  const deadline = resolveCalendar(savedCalendarOf(league.settings), Number(league.seasonYear), league.mode === "postseason" ? "postseason" : "season").keeperDeadline ?? null;
  // Only while this season's keepers can still be saved: after the deadline (a season under way) there is no list to change.
  if (deadline && etDate(nowMs) > deadline) return out;
  const names = await playerNamesFor(tx, moved.map((a) => a.playerId!));
  const nameOf = (pid: string) => names[pid] ?? pid;
  const count = resolveKeeperSettings(league.settings).count;
  const flagged: { franchiseId: string }[] = await tx.select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.keeper, true)));
  for (const f of involvedFranchises(assets)) {
    const note = tradeKeeperNote({
      arrived: moved.filter((a) => a.to === f).map((a) => nameOf(a.playerId!)),
      lostKept: moved.filter((a) => a.from === f && keptBefore.has(`${a.from}:${a.playerId}`)).map((a) => nameOf(a.playerId!)),
      kept: flagged.filter((r) => r.franchiseId === f).length, count, deadline,
    });
    if (note) out.set(f, note);
  }
  return out;
}

export async function executeTradeTx(tx: HostedDb, trade: TradeRow, nowMs: number, reviewer?: string, votes?: Record<string, string>) {
  const assets: TradeAsset[] = trade.payload.assets;
  // SD4: the league's draft locks before the pick rows are checked, so a pick made in the same instant cannot be spent
  // and traded at once, and the two writes never deadlock.
  if (assets.some((a) => a.kind === "pick" || a.kind === "swap")) await lockLeagueDraftRows(tx, trade.leagueId);
  await validateAssets(tx, trade.leagueId, assets, { dropsChecked: true, settled: true }); // re-validate at execution (drops were judged when added, TR2)
  const lg0 = await leagueById(tx, trade.leagueId);
  // TR5: a deal accepted before the limits counted accepted trades is held to the executed ones here.
  if (lg0 && !commissionerGatesOff(trade.payload)) { const limit = await tradeLimitProblem(tx, lg0, assets, nowMs, { excludeTradeId: trade.id }); if (limit) throw err("trade_limit", limit); }
  // Team Permissions: a held or reviewed trade whose team had its trades turned off since does not go
  // through; the blocked-trade record carries the reason. The commissioner's own trade for other teams is not held.
  if (!commissionerGatesOff(trade.payload)) await assertTeamsMayTrade(tx, trade.leagueId, involvedFranchises(assets));
  const season0 = Number(lg0?.seasonYear ?? new Date(nowMs).getUTCFullYear());
  // Drops first (trade engine plan 1.4), so the roster ceiling check below sees the room they make.
  for (const a of assets) {
    if (a.kind !== "drop") continue;
    const locked = await lockedPlayerIds(tx, [a.playerId!], nowMs, lg0 ? leagueRules(lg0) : undefined);
    if (locked.has(a.playerId!)) { const nm = await playerNamesFor(tx, [a.playerId]); throw err("locked", `${nm[a.playerId!] ?? "That player"} has a game under way. Drops reopen tomorrow, and the trade can go through then.`); }
    await dropPlayer(tx, trade.leagueId, a.from, a.playerId!, season0, reviewer ?? "system");
  }
  // A player whose game today has started keeps today with the giver.
  const movedLocked = await lockedPlayerIds(tx, assets.filter((a) => a.kind === "player").map((a) => a.playerId!), nowMs, lg0 ? leagueRules(lg0) : undefined);
  // A keeper league's declaration is the giving team's: a traded player arrives undeclared.
  const clearKeeper = !!lg0 && keeperCutKind(lg0) === "keepers";
  // KEV1: while this season's keepers are still open, each team hears what the trade did to its list.
  const keepersOpen = clearKeeper && Number((lg0.settings as { keepers?: { cutSeason?: unknown } } | null)?.keepers?.cutSeason) !== Number(lg0.seasonYear);
  const tradedIds = assets.filter((a) => a.kind === "player" && a.playerId).map((a) => a.playerId!);
  const keptBefore = new Set<string>(keepersOpen && tradedIds.length
    ? (await tx.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId }).from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, trade.leagueId), inArray(hostedRosters.playerId, tradedIds), eq(hostedRosters.keeper, true)))).map((r: { franchiseId: string; playerId: string }) => `${r.franchiseId}:${r.playerId}`)
    : []);
  for (const a of assets) {
    if (a.kind === "player") {
      // Copies of each player: the giver's own row moves, never another team's copy.
      await tx.update(hostedRosters)
        .set({ franchiseId: a.to, slot: "bench", acquiredVia: "trade", acquiredAt: new Date(nowMs), ...(clearKeeper ? { keeper: false } : {}) })
        .where(and(eq(hostedRosters.leagueId, trade.leagueId), eq(hostedRosters.franchiseId, a.from), eq(hostedRosters.playerId, a.playerId!)));
      await recordTransfer(tx, { leagueId: trade.leagueId, playerId: a.playerId!, toFranchiseId: a.to, nowMs, locked: movedLocked.has(a.playerId!) });
      const moved = await tx.update(hostedContracts)
        .set({ franchiseId: a.to })
        .where(and(eq(hostedContracts.leagueId, trade.leagueId), eq(hostedContracts.franchiseId, a.from), eq(hostedContracts.playerId, a.playerId!)))
        .returning({ salary: hostedContracts.salary, years: hostedContracts.years, startSeason: hostedContracts.startSeason });
      // Retained salary (contract leagues with the switch on, step 2b): the giver keeps paying its share, through the season
      // retainedThroughSeason sets, tagged with the trade so a reversal takes it back off.
      let retain: { pct: number; through: number } | null = null;
      if (moved.length && lg0 && await contractsV2On(tx)) {
        const [c] = await tx.select().from(hostedContractsV2).where(and(eq(hostedContractsV2.leagueId, trade.leagueId), eq(hostedContractsV2.franchiseId, a.to), eq(hostedContractsV2.playerId, a.playerId!)));
        // Traded back to a team that retained a share: it carries the whole deal again, so its own share comes off (CO11).
        const had = (c?.retained ?? []) as (RetainedShare | null)[];
        const kept = had.filter((r) => r?.franchiseId !== a.to);
        if (c && Number(a.retainPct ?? 0) > 0 && retainedOn(lg0.settings)) {
          const through = retainedThroughSeason(a, season0, resolveEnforcement(lg0.settings), contractYearsLeft({ years: Number(c.years), startSeason: Number(c.startSeason) }, season0));
          retain = { pct: Number(a.retainPct), through };
          kept.push({ franchiseId: a.from, pct: retain.pct, throughSeason: through, tradeId: trade.id });
        }
        if (c && (retain || kept.length !== had.length)) await tx.update(hostedContractsV2).set({ retained: kept, updatedAt: new Date(nowMs) }).where(eq(hostedContractsV2.id, c.id));
      }
      // Contract history: the deal moves unchanged.
      if (moved.length && lg0) await recordContractEvents(tx, lg0, [{ playerId: a.playerId!, franchiseId: a.to, event: "traded", season: season0, salary: Number(moved[0].salary), years: Number(moved[0].years), startSeason: Number(moved[0].startSeason), actorUserId: reviewer ?? "system", detail: { fromFranchiseId: a.from, toFranchiseId: a.to, ...(retain ? { retainPct: retain.pct, retainThrough: retain.through } : {}) } }], nowMs);
    } else if (a.kind === "pick") {
      const [pick] = await tx.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.id, a.pickId!));
      const provenance = [...(pick.provenance as unknown[]), {
        fromFranchiseId: a.from, toFranchiseId: a.to, tradeId: trade.id, at: new Date(nowMs).toISOString(),
      }];
      await tx.update(hostedDraftPicks)
        .set({ currentFranchiseId: a.to, provenance })
        .where(eq(hostedDraftPicks.id, a.pickId!));
      if (a.condition) await attachCondition(tx, a.pickId!, a.condition, trade.id, a.to, nowMs);
    } else if (a.kind === "swap") {
      await grantSwapRight(tx, a, trade.id, nowMs);
    } else if (a.kind === "faab") {
      const season = a.season != null ? Number(a.season) : season0;
      await faabInsert(tx, [
        { leagueId: trade.leagueId, franchiseId: a.from, amount: -a.amount!, entryType: "trade_out", ref: { tradeId: trade.id }, season },
        { leagueId: trade.leagueId, franchiseId: a.to, amount: a.amount!, entryType: "trade_in", ref: { tradeId: trade.id }, season },
      ]);
    } else if (a.kind === "cap_space") {
      // Reuse the cap ledger semantics from rosterEngine (paired entries), in the season the asset names (plan 1.2).
      const season = a.season != null ? Number(a.season) : season0;
      await tx.insert(hostedCapLedger).values([
        { leagueId: trade.leagueId, franchiseId: a.from, season, entryType: "cap_trade_out", amount: String(a.amount!), ref: { tradeId: trade.id } },
        { leagueId: trade.leagueId, franchiseId: a.to, season, entryType: "cap_trade_in", amount: String(a.amount!), ref: { tradeId: trade.id } },
      ]);
    }
  }
  // In-room pick trades: a pick that changed hands while on the clock pings its new owner, and
  // every open draft holding a moved pick redraws its board.
  const tradedPickIds = assets.filter((a) => a.kind === "pick" && a.pickId).map((a) => a.pickId!);
  if (tradedPickIds.length) {
    await reassignClockAfterPickTrade(tx, trade.leagueId, tradedPickIds, nowMs);
    await announcePicksTraded(tx, trade.leagueId, tradedPickIds);
  }
  // Hardening plan 0.8: a trade that leaves a team over the roster ceiling does not execute.
  {
    const lg = (await leagueById(tx, trade.leagueId))!;
    // Off-Season Mode: roster rules are paused, so an uneven deal lands without a drop. TR10: so does
    // one accepted while they were paused that lands in season.
    if (await rosterLimitOn(tx, lg, nowMs)) {
      if (!trade.payload?.acceptedOffseason) for (const fid of involvedFranchises(assets)) {
        const max = await ceilingFor(tx, lg, fid, nowMs);
        const active = await activeRosterCount(tx, trade.leagueId, fid);
        if (active > max) {
          const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, fid));
          throw err("full", overLimitMessage(f?.name ?? "A team", active, max, "other"));
        }
      }
      // Rookie roster rule: rosters may have changed since the proposal, so check once more before it lands.
      await assertRookieRule(tx, lg, assets, { applied: true });
      await assertMlbTeamRule(tx, lg, assets, { applied: true });
    }
  }
  // Trade engine plan 2.3: siblings of a shopped offer close as taken before the holds sweep sees them.
  await closeGroupSiblings(tx, trade, nowMs);
  // Trade engine plan 1.5: every other open offer that named a player or pick in this deal closes.
  for (const a of assets) {
    if ((a.kind === "player" || a.kind === "drop") && a.playerId) await closeOffersNaming(tx, trade.leagueId, { playerId: a.playerId, franchiseId: a.from }, trade.id, nowMs);
    if (a.kind === "pick" && a.pickId) await closeOffersNaming(tx, trade.leagueId, { pickId: a.pickId }, trade.id, nowMs);
  }
  await tx.update(hostedTrades).set({
    status: "executed",
    executedAt: new Date(nowMs),
    updatedAt: new Date(nowMs),
    review: reviewer ? { by: reviewer, at: new Date(nowMs).toISOString() } : trade.review,
  }).where(eq(hostedTrades.id, trade.id));
  await tx.insert(hostedLeagueAudit).values({
    leagueId: trade.leagueId, actorUserId: reviewer ?? "system", action: "trade_executed",
    payload: { tradeId: trade.id, assets },
  });
  await transitionByRef(tx, "tradeId", trade.id, "executed", {
    review: reviewer ? { resolvedBy: reviewer } : undefined, actorUserId: reviewer ?? null,
    fallback: { leagueId: trade.leagueId, kind: "trade", franchiseId: trade.proposerFranchiseId, payload: { assets, names: await playerNamesFor(tx, assets.map((a) => a.playerId)) } },
  }, nowMs);
  const keeperNotes = keepersOpen ? await tradeKeeperNotes(tx, lg0, assets, keptBefore, nowMs).catch(() => new Map<string, string>()) : new Map<string, string>();
  for (const f of involvedFranchises(assets)) {
    await notifyFranchise(tx, trade.leagueId, f, "trade_executed", { tradeId: trade.id, ...(keeperNotes.has(f) ? { keeperNote: keeperNotes.get(f) } : {}) }, nowMs);
  }
  await resolveReviewNotices(tx, trade.leagueId, trade.id, "executed");
  const sides = await tradeSides(tx, trade.leagueId, assets);
  await postSystemMessage(tx, trade.leagueId, `Trade completed: ${sides.map((s) => `${s.team} sends ${s.sends.join(", ") || "nothing"}`).join("; ")}.`, { discord: false });
  discordInBackground(postTradeCard(tx, trade.leagueId, { title: "Trade completed", sides, poll: { tradeId: trade.id } }));
  discordInBackground(updateTradeVoteCard(tx, trade.leagueId, { id: trade.id, sides, closesAt: null, votes: votes ?? null, status: "executed", by: votes ? "league" : reviewer ? "commissioner" : null }));
}
