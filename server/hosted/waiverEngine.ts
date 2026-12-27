/**
 * Waiver scheduling and priority (dynasty build plan 2.2). Wraps the FAAB
 * engine in transactionEngine with the league's waiver mode: the priority
 * order a run uses (rolling list or reverse standings), the scheduled runs
 * a cron sweeps, and the post-drop waiver period that keeps a dropped
 * player off the free-agent list for a few days.
 */
import { and, desc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { patchLeagueSettings } from "./leagueSettings";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit, hostedDrafts } from "../../shared/models/hostedLeagues";
import { hostedWaiverClaims, hostedTransactions } from "../../shared/models/hostedTransactions";
import {
  churnedDrop, droppedPlayer, pickedUpPlayer, resolveWaiverSettings, runDue, nextRunAt, reverseStandingsPriority, normalizePriority, waiversClearAt, usesClaims, claimRunsAt, claimDecidesAt, isQueuedNote, claimWeekFloor, waiverJoinsLine,
  acquisitionOf, claimPoolOf, claimSystemOf, openPickupsStart, openPickupsStatusLine, openPickupsWindow, priorityDecides, splitSystems, switchesToFirstCome, type SettlingClaims, usesRolling, usesFaab, bidTieOrderFor, waiverSystemsLine, type ClaimPool, type PickupClock, type WaiverMode, type WaiverSettings,
} from "@shared/hosted/waivers";
import { applyWaiverOverrides, liveWaiverOverrides, waiverSetIds } from "@shared/hosted/commishOverrides";
import { processWaivers, processInstantAdds, processAllTradeWindows, type WaiverProcessResult } from "./transactionEngine";
import { h2hStandings, nothingScoredYet, seasonStandings } from "./seasonEngine";
import { lastSeasonRanked } from "./draftOrder";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { guillotineOn, cutHoldDays, longestHoldDays } from "@shared/hosted/guillotine";
import { weekWindowOf } from "@shared/hosted/rules";
import { nextLineupLockAfter, weekLock } from "./weeklyRoster";
import { etDate, etMidnightMs } from "@shared/hosted/etTime";
import { tableExists } from "./schemaProbe";
import { notifyWaiverRunFailed } from "./notifyEvents";
import { jobLeagueRows, type JobScope } from "./jobScope";
import { fieldAt, spreadOf } from "@shared/hosted/jsonRead";
import { leagueById, playerNameRows } from "./rows";

/** The league fields the waiver reads take: a hosted_leagues row, or the part of one a caller holds. */
type WaiverLeague = { id: string; settings?: unknown; kind?: string | null; seasonYear?: number | null; mode?: string | null };
type DropAuditRow = { id: string; action: string; payload: unknown; createdAt: Date | string };
/** A JSON payload as the shared rules take one. */
type Payload = Record<string, unknown> | null | undefined;

export function waiverSettingsOf(league: { settings?: unknown; kind?: string | null }): WaiverSettings {
  return resolveWaiverSettings(league.settings, league.kind);
}

/**
 * Franchise ids best-first for a league, from whatever standings it keeps. Until this season has standings (no final
 * matchup, nothing scored) the order is last season's final standings, so a reverse-standings league's offseason and
 * opening week go by how last season ended, not by draft order.
 */
async function rankedFranchises(db: HostedDb, league: WaiverLeague): Promise<string[]> {
  const franchises: { id: string }[] = await db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)).orderBy(hostedFranchises.draftPosition);
  const ids: string[] = franchises.map((f) => f.id);
  try {
    const format = fieldAt(league.settings, "scoring", "format") ?? "h2h_categories";
    if (league.kind && league.kind !== "dynasty") return ids; // fun kinds rank by draft order until their standings feed this
    const lastSeason = async () => lastSeasonRanked(db, league.id, ids, league.settings).catch(() => null);
    if (format === "h2h_categories" || format === "h2h_points") {
      const table = await h2hStandings(db, league.id);
      if (table.every((r) => r.w + r.l + r.t === 0)) { const last = await lastSeason(); if (last) return last; }
      const ranked = table.map((r) => r.franchiseId);
      return normalizePriority(ranked, ids);
    }
    if (await nothingScoredYet(db, league)) { const last = await lastSeason(); if (last) return last; }
    const s = await seasonStandings(db, league.id, `${league.seasonYear}-01-01`, `${league.seasonYear}-12-31`);
    const ranked = s.kind === "points" ? s.standings.map((r) => r.franchiseId) : s.standings.totals.map((r) => r.franchiseId);
    return normalizePriority(ranked, ids);
  } catch {
    return ids;
  }
}

/**
 * PD6: the teams in the order the league's latest startup draft ran (its round-1 order, after any
 * randomizing, lottery, hand-set order or seat swap), then any team that draft left out in seat order. Seat order when
 * the league has no startup draft. Reverse Draft Order, the starting waiver priority and the FAAB tie order reverse it.
 */
export async function draftOrderIds(db: HostedDb, leagueId: string): Promise<string[]> {
  const franchises: { id: string }[] = await db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)).orderBy(hostedFranchises.draftPosition);
  const seats: string[] = franchises.map((f) => String(f.id));
  const [draft]: { draftOrder: unknown }[] = await db.select({ draftOrder: hostedDrafts.draftOrder }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, leagueId), eq(hostedDrafts.type, "startup"))).orderBy(desc(hostedDrafts.createdAt)).limit(1);
  const ran = Array.from(new Set(Array.isArray(draft?.draftOrder) ? (draft.draftOrder as unknown[]).map(String) : [])).filter((id) => seats.includes(id));
  return [...ran, ...seats.filter((id) => !ran.includes(id))];
}

/** The rolling list as the league's settings hold it, unchecked: normalizePriority keeps only the league's own teams. */
const storedOrder = (league: WaiverLeague) => fieldAt(league.settings, "waiverOrder") as string[] | null | undefined;

/** The order a run uses for the waiver mode: worst-first for reverse standings, the stored list for rolling, reverse draft order otherwise. */
export async function priorityOrder(db: HostedDb, league: WaiverLeague): Promise<string[]> {
  return priorityOrderFor(db, league, waiverSettingsOf(league).mode);
}

/**
 * The order one system's claims are decided in. A league whose free agents run on their own system
 * asks once for each: the rolling list is the league's one stored list, whichever system rolls it.
 */
export async function priorityOrderFor(db: HostedDb, league: WaiverLeague, system: WaiverMode, nowMs?: number): Promise<string[]> {
  const ws = { mode: system };
  const ids = await draftOrderIds(db, league.id);
  if (ws.mode === "reverse_standings") return reverseStandingsPriority(await rankedFranchises(db, league));
  if (ws.mode === "faab") {
    // Bid Tie-Breaker: the order that settles equal bids. A random draw is fixed for the run it is made for.
    const tie = waiverSettingsOf(league).bidTieBreak;
    return bidTieOrderFor(tie, {
      reverseDraft: [...ids].reverse(), stored: storedOrder(league),
      ranked: tie === "standings" ? await rankedFranchises(db, league) : null, seed: `${league.id}:${nowMs ?? ""}`,
    });
  }
  if (ws.mode === "rolling") return normalizePriority(storedOrder(league), [...ids].reverse());
  if (ws.mode === "continual") {
    // First come, first served (SCV pass 2): the earliest pending claim wins the player.
    const claims: { franchiseId: string; createdAt: Date }[] = await db.select({ franchiseId: hostedWaiverClaims.franchiseId, createdAt: hostedWaiverClaims.createdAt }).from(hostedWaiverClaims)
      .where(and(eq(hostedWaiverClaims.leagueId, league.id), eq(hostedWaiverClaims.status, "pending"))).orderBy(hostedWaiverClaims.createdAt);
    const first: string[] = [];
    for (const c of claims) if (!first.includes(c.franchiseId)) first.push(c.franchiseId);
    return normalizePriority(first, [...ids].reverse());
  }
  return [...ids].reverse();
}

/**
 * The commissioner resets a rolling league's waiver order: a full order they arranged, or a preset, reverse standings or reverse draft order. Every team appears once;
 * the order stands until the next winning claim rolls it. Only a rolling league keeps a hand-set order.
 */
export async function setWaiverOrder(db: HostedDb, league: WaiverLeague, input: { order?: string[]; preset?: "reverse_standings" | "reverse_draft" }, actorUserId: string, nowMs = clockNow()): Promise<string[]> {
  const ws = waiverSettingsOf(league);
  if (!usesRolling(ws)) throw new DraftEngineError("invalid", "Only a rolling priority league keeps a waiver order the commissioner sets");
  const ids = await draftOrderIds(db, league.id);
  let order: string[];
  if (input.preset === "reverse_standings") order = reverseStandingsPriority(await rankedFranchises(db, league));
  else if (input.preset === "reverse_draft") order = [...ids].reverse();
  else {
    order = Array.isArray(input.order) ? input.order.map(String) : [];
    if (order.length !== ids.length || new Set(order).size !== ids.length || order.some((id) => !ids.includes(id))) {
      throw new DraftEngineError("invalid", "The waiver order must list every team once");
    }
  }
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, waiverOrder: order }), nowMs);
  await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "waiver_order_set", payload: { order, preset: input.preset ?? null } });
  return order;
}

/**
 * Run a league's due claims now, roll the priority list, stamp the run. A league on two systems hands
 * the run an order for each: claims on waived players are decided first, by the waiver mode, then claims on free
 * agents by theirs. Only a win under the rolling system moves that team to the bottom of the list, at once (WA4): the run
 * rolls the list as it goes, and the list saved is the order the run ended on.
 */
export async function runLeagueWaivers(db: HostedDb, league: WaiverLeague, nowMs: number): Promise<WaiverProcessResult> {
  const ws = waiverSettingsOf(league);
  const order = await priorityOrderFor(db, league, ws.mode, nowMs);
  const faSystem = claimSystemOf(ws, "free_agents");
  const faOrder = splitSystems(ws) ? await priorityOrderFor(db, league, faSystem, nowMs) : order;
  const result = await processWaivers(db, league.id, splitSystems(ws) ? { waivers: order, free_agents: faOrder } : order, nowMs);
  const settings = { ...spreadOf(league.settings) };
  if (usesRolling(ws)) {
    // A FAAB pool whose ties go by priority rolls the same list after the rolling pool (processWaivers), so the list the
    // run ended on is the later pool's.
    const sharedWithFaab = splitSystems(ws) && usesFaab(ws) && ws.bidTieBreak === "priority";
    const rollingPool: ClaimPool = ws.mode === "rolling" && !sharedWithFaab ? "waivers" : "free_agents";
    settings.waiverOrder = result.priorityAfter?.[rollingPool] ?? (ws.mode === "rolling" ? order : faOrder);
  } else if (ws.bidTieBreak === "priority" && usesFaab(ws)) {
    // A FAAB league whose ties go by rolling priority keeps that list between runs, rolled by each win.
    const faabPool: ClaimPool = ws.mode === "faab" ? "waivers" : "free_agents";
    settings.waiverOrder = result.priorityAfter?.[faabPool] ?? (ws.mode === "faab" ? order : faOrder);
  }
  const savedOrder = settings.waiverOrder;
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, ...(savedOrder !== undefined ? { waiverOrder: savedOrder } : {}), waivers: { ...(s.waivers ?? {}), lastRunAt: new Date(nowMs).toISOString() } }), nowMs);
  if (result.processed > 0) {
    await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "system", action: "waivers_run", payload: { processed: result.processed, awarded: result.awarded.length, invalid: result.invalid, mode: ws.mode, ...(splitSystems(ws) ? { freeAgentSystem: faSystem } : {}) } });
    // Sep 22 2026: one chat line for the run and one Discord card with a field per team that won something.
    try {
      const { postSystemMessage } = await import("./fun/onboarding");
      const { postWaiverCard, discordInBackground } = await import("./discord");
      const { players } = await import("../../shared/models/players");
      const { inArray } = await import("drizzle-orm");
      const fids = Array.from(new Set(result.awarded.map((a) => a.franchiseId)));
      const pids = Array.from(new Set(result.awarded.map((a) => a.playerId)));
      const franchises: { id: string; name: string }[] = fids.length ? await db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(inArray(hostedFranchises.id, fids)) : [];
      const named: { id: string; name: string }[] = pids.length ? await playerNameRows(db, pids) : [];
      const fname = new Map<string, string>(franchises.map((f) => [f.id, f.name]));
      const pname = new Map<string, string>(named.map((p) => [p.id, p.name]));
      const awards = fids.map((fid) => ({ team: fname.get(fid) ?? "A team", lines: result.awarded.filter((a) => a.franchiseId === fid).map((a) => `${pname.get(a.playerId) ?? "a player"}${a.bid ? ` ($${a.bid})` : ""}`) }));
      const joins = result.joinsAt != null ? waiverJoinsLine(etDate(result.joinsAt)) : null;
      const line = awards.length ? `Waivers ran: ${awards.map((a) => `${a.team} added ${a.lines.join(", ")}`).join("; ")}.${joins ? ` ${joins}` : ""}` : waiverRunNoAwardLine(result, usesClaims(ws));
      await postSystemMessage(db, league.id, line, { discord: false });
      discordInBackground(postWaiverCard(db, league.id, { awards, processed: result.processed, joins }));
    } catch (e) { console.warn("[waivers] announce failed:", fieldAt(e, "message") ?? e); }
  }
  return result;
}

/**
 * The claims a run now would not reach: pending claims whose run time is still ahead, and the first of
 * those times. Queued adds and drops are left out; they land at the day boundary, not at a run. The commissioner's
 * Process Claims says them when nothing was due (shared/hosted/waivers.ts processClaimsToast).
 */
export async function claimsWaiting(db: HostedDb, leagueId: string, nowMs: number): Promise<{ waiting: number; nextClaimAt: string | null }> {
  const rows: { processAfter: Date | string; note: string | null }[] = await db.select({ processAfter: hostedWaiverClaims.processAfter, note: hostedWaiverClaims.note }).from(hostedWaiverClaims)
    .where(and(eq(hostedWaiverClaims.leagueId, leagueId), eq(hostedWaiverClaims.status, "pending"), sql`${hostedWaiverClaims.processAfter} > ${new Date(nowMs)}`));
  const ahead = rows.filter((r) => !isQueuedNote(r.note)).map((r) => new Date(r.processAfter).getTime()).sort((a, b) => a - b);
  return { waiting: ahead.length, nextClaimAt: ahead.length ? new Date(ahead[0]).toISOString() : null };
}

/**
 * The run's chat line when nobody won a player (WAIV-22): claims put off for a game in progress are still pending, so
 * they are not called processed. `scheduled` (WA5): a league that runs claims on a schedule decides them at its first run
 * after midnight, not at midnight itself.
 */
export function waiverRunNoAwardLine(r: Pick<WaiverProcessResult, "processed" | "deferred">, scheduled = false): string {
  const waiting = Math.min(r.deferred?.length ?? 0, r.processed);
  const decided = r.processed - waiting;
  const when = scheduled ? "at the first waiver run after midnight Eastern" : "at the next day boundary";
  const wait = waiting ? `${waiting} claim${waiting === 1 ? "" : "s"} wait${waiting === 1 ? "s" : ""} for a game in progress and run${waiting === 1 ? "s" : ""} ${when}.` : "";
  if (!decided) return `Waivers ran: ${wait}`;
  return `Waivers ran: ${decided} claim${decided === 1 ? "" : "s"} processed, none awarded.${wait ? ` ${wait}` : ""}`;
}

/** States whose rosters move: claims, queued adds and accepted trades run in season, in the
 *  offseason and in predraft after a rollover. A new league in setup and a league that is drafting have nothing to run.
 */
const MOVING_STATES = ["predraft", "in_season", "offseason"];

/**
 * A league still in setup whose teams hold players (one brought over from a host, which sits in setup until its draft
 * or until the commissioner opens the season). Its accepted trades move (F20), and so do its claims and queued moves
 *: once the commissioner opens adds there, a claim was taken and shown with its run time, and
 * the run then skipped the league, so it sat pending for good.
 */
const setupWithRosters = sql`${hostedLeagues.state} = 'setup' and exists (select 1 from hosted_rosters r where r.league_id = ${hostedLeagues.id})`;
async function runsClaims(db: HostedDb, league: { id: string; state: string }): Promise<boolean> {
  if (MOVING_STATES.includes(league.state)) return true;
  if (league.state !== "setup") return false;
  return (await db.select({ id: hostedLeagues.id }).from(hostedLeagues).where(and(eq(hostedLeagues.id, league.id), setupWithRosters)).limit(1)).length > 0;
}

/**
 * What a switch to first come, first served would do with the claims already in (switchesToFirstCome): how many settle
 * with the save, and how many still wait on a dropped player's hold. None for any other change, and none in a locked
 * week, whose claims wait for the next one. `next`: the settings as they would be saved.
 */
export async function settlingClaims(db: HostedDb, league: WaiverLeague & { state: string }, next: unknown, nowMs = clockNow()): Promise<SettlingClaims> {
  const none = { settle: 0, wait: 0 };
  const after = { ...league, settings: next };
  if (!switchesToFirstCome(waiverSettingsOf(league), waiverSettingsOf(after)) || !(await runsClaims(db, league))) return none;
  const rows: { playerId: string; note: string | null }[] = await db.select({ playerId: hostedWaiverClaims.playerId, note: hostedWaiverClaims.note }).from(hostedWaiverClaims)
    .where(and(eq(hostedWaiverClaims.leagueId, league.id), eq(hostedWaiverClaims.status, "pending")));
  const claims = rows.filter((r) => !isQueuedNote(r.note));
  if (!claims.length || (await weekLock(db, after, nowMs)).locked) return none;
  const held = await playersOnWaivers(db, after, nowMs);
  const wait = claims.filter((c) => held.has(c.playerId)).length;
  return { settle: claims.length - wait, wait };
}

/**
 * Settle the claims already in once a switch to first come, first served is saved, so no add after it waits behind them. The save has re-dated them (redatePendingClaims). A run
 * that fails leaves them to the next tick, and never fails the save.
 */
export async function settleAfterSwitch(db: HostedDb, leagueId: string, before: unknown, nowMs = clockNow()): Promise<void> {
  try {
    const league = await leagueById(db, leagueId);
    if (!league || !switchesToFirstCome(waiverSettingsOf({ ...league, settings: before }), waiverSettingsOf(league)) || !(await runsClaims(db, league))) return;
    await runLeagueWaivers(db, league, nowMs);
  } catch (err) { if (runFailedNotice(err) != null) console.error(`[waivers] league ${leagueId}: claims not settled at the switch to first come:`, err); }
}

/**
 * What the commissioners' "waiver run failed" notice says for a run that threw, or null where nothing failed: the
 * league's run was already in progress (the commissioner's Process Claims beside the cron tick, processWaivers' "busy"),
 * and that run decides the claims.
 */
export function runFailedNotice(err: unknown): string | null {
  if (err instanceof DraftEngineError && err.code === "busy") return null;
  return String(fieldAt(err, "message") ?? err);
}

/** Cron entry: every league with pending claims whose scheduled run has passed. */
export async function runDueWaivers(db: HostedDb, nowMs = clockNow(), scope: JobScope = {}): Promise<{ leagues: number; awarded: number }> {
  // Demo leagues (server/hosted/demo) run on their own clock: only their advance runs their claims (scope).
  const pending: { leagueId: string; n: number }[] = await db.select({ leagueId: hostedWaiverClaims.leagueId, n: sql<number>`count(*)` }).from(hostedWaiverClaims)
    .where(and(eq(hostedWaiverClaims.status, "pending"), jobLeagueRows(hostedWaiverClaims.leagueId, scope))).groupBy(hostedWaiverClaims.leagueId);
  let leagues = 0, awarded = 0;
  for (const p of pending) {
    const league = await leagueById(db, p.leagueId);
    if (!league || !(await runsClaims(db, league))) continue;
    const ws = waiverSettingsOf(league);
    // Instant adds taking effect the next day run at the day boundary in every mode.
    try { const r = await processInstantAdds(db, league.id, nowMs); awarded += r.awarded; if (r.processed) leagues++; }
    catch (err) { console.error(`[waivers] league ${league.id} instant adds failed:`, err); }
    // Continual leagues (SCV pass 2) run whenever a claim's hold has cleared; scheduled modes keep their run time.
    const due = usesClaims(ws) ? runDue(ws, ws.lastRunAt, nowMs)
      : ((await db.select({ id: hostedWaiverClaims.id, note: hostedWaiverClaims.note }).from(hostedWaiverClaims)
          .where(and(eq(hostedWaiverClaims.leagueId, league.id), eq(hostedWaiverClaims.status, "pending"), lte(hostedWaiverClaims.processAfter, new Date(nowMs)))).limit(1)) as { id: string; note: string | null }[])
          .filter((c) => !isQueuedNote(c.note)).length > 0;
    if (!due) continue;
    try {
      const r = await runLeagueWaivers(db, league, nowMs);
      leagues++; awarded += r.awarded.length;
    } catch (err) {
      const notice = runFailedNotice(err);
      if (notice == null) { console.warn(`[waivers] league ${league.id}: a run is already in progress; this tick leaves it be`); continue; }
      console.error(`[waivers] league ${league.id} run failed:`, err);
      // WAIV-8: the commissioners hear it, once a day per league; the claims stay pending and the next tick retries.
      await notifyWaiverRunFailed(db, league.id, notice, nowMs);
    }
  }
  // Hardening plan 1.2: a trade whose review window or vote has closed executes on this tick, not
  // when somebody next opens a list.
  // F20: a league still in setup whose teams hold players (one brought over from a host, trading all
  // winter) has its accepted trades moved too (setupWithRosters). An empty new league is not read at all.
  await processAllTradeWindows(db, nowMs, scope, or(inArray(hostedLeagues.state, MOVING_STATES), setupWithRosters));
  return { leagues, awarded };
}

/** He sits on waivers for the league's post-drop days, however the drop ran. */
const DROP_ACTIONS = ["roster_drop", "roster_move", "roster_edit", "transaction_reversed", "waiver_awarded", "queued_drop_run"];

/**
 * Prevent Waiver Churning: The ledger is the record of a pickup: a stint opens tomorrow, so an add
 * dropped the same day has no usable stint, and a reversed pickup is not `executed`.
 */
async function churnedDropRows(db: HostedDb, league: WaiverLeague, drops: { id: string; playerId: string; franchiseId: string; atMs: number }[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!drops.length || !(await tableExists(db, "hosted_transactions"))) return out;
  const dated = drops.map((d) => ({ ...d, periodStartMs: etMidnightMs(weekWindowOf(etDate(d.atMs), league).from) }));
  const since = new Date(Math.min(...dated.map((d) => d.periodStartMs)));
  const rows: { kind: string; franchiseId: string | null; payload: unknown; executedAt: Date | string | null }[] = await db.select({ kind: hostedTransactions.kind, franchiseId: hostedTransactions.franchiseId, payload: hostedTransactions.payload, executedAt: hostedTransactions.executedAt }).from(hostedTransactions)
    .where(and(eq(hostedTransactions.leagueId, league.id), eq(hostedTransactions.status, "executed"), inArray(hostedTransactions.kind, ["add", "add_drop", "waiver"]), gte(hostedTransactions.executedAt, since)));
  const pickups = rows.map((r) => ({ franchiseId: String(r.franchiseId), playerId: pickedUpPlayer(r.kind, r.payload as Payload), atMs: new Date(r.executedAt as Date | string).getTime() }));
  for (const d of dated) if (churnedDrop(d, pickups)) out.add(d.id);
  return out;
}

/**
 * Players recently dropped or cut and still on waivers: playerId -> clears-at ms. Waiver Dates: the
 * commissioner's date for a player is laid on top (applyWaiverOverrides), so every path that asks who is on waivers
 * (the Players list, an add or a claim, the run's claim times, the app and Discord) reads the same answer.
 */
export async function playersOnWaivers(db: HostedDb, league: WaiverLeague, nowMs = clockNow()): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ws = waiverSettingsOf(league);
  // A guillotine cut (X05) sends the cut roster to waivers in every mode, for cutHoldDays.
  const cutHold = { postDropDays: guillotineOn(league.settings) ? cutHoldDays(ws) : 0 };
  const lookbackDays = longestHoldDays(ws, league.settings);
  const overrides = liveWaiverOverrides(league.settings, nowMs);
  if (lookbackDays <= 0 && !overrides.length) return out; // every mode holds dropped players (SCV pass 2)
  const holdSince = nowMs - Math.max(0, lookbackDays) * 86_400_000;
  // An override answers for the drops made before it, so the drops since the oldest one are read too.
  const since = new Date(Math.min(holdSince, ...overrides.map((o) => Date.parse(o.at))));
  const all: DropAuditRow[] = await db.select({ id: hostedLeagueAudit.id, action: hostedLeagueAudit.action, payload: hostedLeagueAudit.payload, createdAt: hostedLeagueAudit.createdAt }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, league.id), gte(hostedLeagueAudit.createdAt, since), inArray(hostedLeagueAudit.action, [...DROP_ACTIONS, "guillotine_cut"])))
    .orderBy(desc(hostedLeagueAudit.createdAt));
  const rows = all.filter((r) => new Date(r.createdAt).getTime() >= holdSince);
  if (!overrides.length) return holdsFrom(db, league, ws, cutHold, rows, out, nowMs);
  const lastDrop = new Map<string, number>();
  for (const r of all) {
    const at = new Date(r.createdAt).getTime();
    const cut = fieldAt(r.payload, "playerIds");
    const ids: string[] = r.action === "guillotine_cut" ? (Array.isArray(cut) ? cut.map(String) : []) : [droppedPlayer(r.action, r.payload as Payload)].filter((x): x is string => !!x);
    for (const id of ids) if (!lastDrop.has(id)) lastDrop.set(id, at);
  }
  return applyWaiverOverrides(lookbackDays > 0 ? await holdsFrom(db, league, ws, cutHold, rows, out, nowMs) : out, overrides, lastDrop, nowMs);
}

/** The league's own holds from its recent drop and cut rows, newest first. */
async function holdsFrom(db: HostedDb, league: WaiverLeague, ws: WaiverSettings, cutHold: { postDropDays: number }, rows: DropAuditRow[], out: Map<string, number>, nowMs: number): Promise<Map<string, number>> {
  // A reversal restores a player, and a cut is not a manager's drop: neither is churn.
  const churned = ws.preventChurn
    ? await churnedDropRows(db, league, rows.filter((r) => r.action !== "guillotine_cut" && r.action !== "transaction_reversed").map((r) => ({ id: String(r.id), playerId: droppedPlayer(r.action, r.payload as Payload), franchiseId: String(fieldAt(r.payload, "franchiseId") ?? ""), atMs: new Date(r.createdAt).getTime() })).filter((d): d is { id: string; playerId: string; franchiseId: string; atMs: number } => !!d.playerId))
    : new Set<string>();
  // The newest drop decides: one that skipped the hold is not put back on it by an older drop of the same player.
  const skipped = new Set<string>();
  for (const r of rows) {
    const p = r.payload ?? {};
    if (r.action === "guillotine_cut") {
      const at = waiversClearAt(cutHold, new Date(r.createdAt).getTime());
      const cut = fieldAt(p, "playerIds");
      for (const id of Array.isArray(cut) ? cut as string[] : []) if (at != null && at > nowMs && !out.has(id)) out.set(id, at);
      continue;
    }
    const dropped = droppedPlayer(r.action, p as Payload);
    if (!dropped || out.has(dropped) || skipped.has(dropped)) continue;
    if (churned.has(r.id)) { skipped.add(dropped); continue; }
    const at = waiversClearAt(ws, new Date(r.createdAt).getTime());
    if (at != null && at > nowMs) out.set(dropped, at);
  }
  return out;
}

/**
 * WA1: the players among these that still have a pending claim a run must decide, each with the pool of the oldest
 * claim on him. An add of one is a claim in that pool until the run, so a player whose hold has cleared is not a free
 * pickup ahead of the bids put in on him. Queued adds and drops are not claims. A first come league with no hold
 * takes no claims at all, so it reads none. `exceptFranchiseId`: the team adding him; its own claim on him does not
 * make its add wait (it could cancel the claim and add him all the same).
 */
export async function pendingClaimPools(db: HostedDb, league: WaiverLeague, playerIds: string[], exceptFranchiseId?: string | null): Promise<Map<string, ClaimPool>> {
  const out = new Map<string, ClaimPool>();
  const ws = waiverSettingsOf(league);
  if (!playerIds.length || (ws.mode === "continual" && longestHoldDays(ws, league.settings) <= 0)) return out;
  const rows: { playerId: string; note: string | null; franchiseId: string }[] = await db.select({ playerId: hostedWaiverClaims.playerId, note: hostedWaiverClaims.note, franchiseId: hostedWaiverClaims.franchiseId }).from(hostedWaiverClaims)
    .where(and(eq(hostedWaiverClaims.leagueId, league.id), eq(hostedWaiverClaims.status, "pending"), inArray(hostedWaiverClaims.playerId, playerIds))).orderBy(hostedWaiverClaims.createdAt);
  for (const r of rows) if (!isQueuedNote(r.note) && r.franchiseId !== exceptFranchiseId && !out.has(r.playerId)) out.set(r.playerId, claimPoolOf(r.note));
  return out;
}

/**
 * WA2: a change to the waiver schedule (run days, run time, mode or hold) moves each pending claim's stored time to the
 * first run under the new settings after the moment it could first be decided (now, or when the player's hold clears),
 * when that is earlier. Older claims then stay in the same run as newer ones on the player instead of waiting a cycle.
 * A later date is never written: a claim already due is taken by whatever run comes next. Queued adds and drops keep
 * their day. `league` carries the settings as saved. Returns how many claims moved.
 */
export async function redatePendingClaims(db: HostedDb, league: WaiverLeague, nowMs = clockNow()): Promise<number> {
  const ws = waiverSettingsOf(league);
  const pending: { id: string; playerId: string; processAfter: Date | string; note: string | null }[] = await db
    .select({ id: hostedWaiverClaims.id, playerId: hostedWaiverClaims.playerId, processAfter: hostedWaiverClaims.processAfter, note: hostedWaiverClaims.note }).from(hostedWaiverClaims)
    .where(and(eq(hostedWaiverClaims.leagueId, league.id), eq(hostedWaiverClaims.status, "pending")));
  const claims = pending.filter((c) => !isQueuedNote(c.note));
  if (!claims.length) return 0;
  const held = await playersOnWaivers(db, league, nowMs);
  let moved = 0;
  for (const c of claims) {
    const at = claimRunsAt(ws, nowMs, held.get(c.playerId));
    if (at == null || at >= new Date(c.processAfter).getTime()) continue;
    await db.update(hostedWaiverClaims).set({ processAfter: new Date(at) }).where(eq(hostedWaiverClaims.id, c.id));
    moved++;
  }
  return moved;
}

/**
 * Waiver Dates: after the commissioner sets or undoes one player's date, the claims already in on him
 * move to the first run under his new status, earlier or later: the run after his new time, or the next run when he is
 * a free agent now (a first come league decides them at once, on the next waiver tick, the earliest claim winning). A
 * locked week still waits for the next week, unless the league decides claims on its Run Days (claimWeekFloor). Until they are decided, an add of him is a claim that joins them (WA1).
 * `league` carries the settings as saved. Returns how many claims moved.
 */
export async function redateClaimsOn(db: HostedDb, league: WaiverLeague, playerId: string, nowMs = clockNow()): Promise<number> {
  const ws = waiverSettingsOf(league);
  const held = await playersOnWaivers(db, league, nowMs);
  let at = claimRunsAt(ws, nowMs, held.get(playerId));
  if (at == null) return 0;
  const wl = await weekLock(db, league, nowMs).catch(() => null);
  at = Math.max(at, claimWeekFloor(ws, wl) ?? at);
  const pending: { id: string; processAfter: Date | string; note: string | null }[] = await db
    .select({ id: hostedWaiverClaims.id, processAfter: hostedWaiverClaims.processAfter, note: hostedWaiverClaims.note }).from(hostedWaiverClaims)
    .where(and(eq(hostedWaiverClaims.leagueId, league.id), eq(hostedWaiverClaims.status, "pending"), eq(hostedWaiverClaims.playerId, playerId)));
  let moved = 0;
  for (const c of pending) {
    if (isQueuedNote(c.note) || new Date(c.processAfter).getTime() === at) continue;
    await db.update(hostedWaiverClaims).set({ processAfter: new Date(at) }).where(eq(hostedWaiverClaims.id, c.id));
    moved++;
  }
  return moved;
}

/** Summary every waivers screen shows. */
/** When each pending claim is decided (claimDecidesAt), as ISO strings keyed by claim id, for the Waivers rows and Pending Moves. */
export function claimDecideTimes(league: { settings?: unknown; kind?: string | null }, claims: { id: string; status: string; processAfter: Date | string; note?: string | null }[]): Record<string, string | null> {
  const ws = waiverSettingsOf(league);
  return Object.fromEntries(claims.filter((c) => c.status === "pending").map((c) => {
    const at = claimDecidesAt(ws, { processAfterMs: new Date(c.processAfter).getTime(), note: c.note });
    return [c.id, at != null ? new Date(at).toISOString() : null];
  }));
}

/**
 * The clock the open pickups window reads, for every path that
 * asks how a free agent is acquired right now. A league without open pickups reads nothing. One with them: the first
 * lineup lock after the run that opened this week's window, where the window ends there, and whether a run that is
 * due still has claims to decide, since pickups open only once the bids and claims put in before it are settled.
 */
export async function pickupClock(db: HostedDb, league: WaiverLeague, nowMs = clockNow()): Promise<PickupClock> {
  const ws = waiverSettingsOf(league);
  const opensAt = openPickupsStart(ws, nowMs);
  if (opensAt == null) return { nowMs };
  const lockAfterOpenMs = ws.openUntil === "lineup_lock" ? await nextLineupLockAfter(db, league, opensAt).catch(() => null) : null;
  if (!openPickupsWindow(ws, { nowMs, lockAfterOpenMs })?.open || !runDue(ws, ws.lastRunAt, nowMs)) return { nowMs, lockAfterOpenMs };
  const waiting: { note: string | null }[] = await db.select({ note: hostedWaiverClaims.note }).from(hostedWaiverClaims)
    .where(and(eq(hostedWaiverClaims.leagueId, league.id), eq(hostedWaiverClaims.status, "pending"), lte(hostedWaiverClaims.processAfter, new Date(nowMs))));
  return { nowMs, lockAfterOpenMs, runPending: waiting.some((c) => !isQueuedNote(c.note)) };
}

const isoOf = (ms: number | null | undefined): string | null => (ms != null ? new Date(ms).toISOString() : null);

/**
 * How a free agent is acquired in this league right now (acquisitionOf), as the Players list, the claim sheets and the
 * app read it: an add at once or a claim, the system that decides a claim on one, and the open pickups window.
 */
export function freeAgentRead(ws: WaiverSettings, clock: PickupClock) {
  const fa = acquisitionOf(ws, {}, clock);
  const win = openPickupsWindow(ws, clock);
  return {
    freeAgents: { how: fa.how, system: claimSystemOf(ws, "free_agents"), runsAt: fa.how === "claim" ? isoOf(fa.runsAt) : null, openUntil: fa.how === "add" ? isoOf(fa.until) : null },
    openPickups: win ? { open: win.open, opensAt: isoOf(win.opensAt), closesAt: isoOf(win.closesAt), nextOpensAt: isoOf(win.nextOpensAt), line: openPickupsStatusLine(ws, clock) } : null,
    systemsLine: waiverSystemsLine(ws),
  };
}

/**
 * Who is on waivers and when a claim on each is decided, without the claim order: a one-player read (the app's player
 * card) needs no priority, which in a reverse-standings league rebuilds the standings.
 */
export async function waiverHolds(db: HostedDb, league: WaiverLeague, nowMs = clockNow()) {
  const ws = waiverSettingsOf(league);
  const map = await playersOnWaivers(db, league, nowMs);
  const held = Array.from(map.entries());
  return {
    settings: ws,
    ...freeAgentRead(ws, await pickupClock(db, league, nowMs)),
    onWaivers: Object.fromEntries(held.map(([id, at]) => [id, new Date(at).toISOString()])) as Record<string, string>,
    // Waiver Dates: the players whose status is the commissioner's, marked wherever it shows (WAIVERS_SET_LINE).
    waiversSet: Array.from(waiverSetIds(league.settings, map, nowMs)),
    // When a claim on each held player is decided: the first run after his hold clears.
    claimRunsAt: Object.fromEntries(held.map(([id, at]) => { const r = claimRunsAt(ws, nowMs, at); return [id, r != null ? new Date(r).toISOString() : null]; })) as Record<string, string | null>,
  };
}

export async function waiverInfo(db: HostedDb, league: WaiverLeague, nowMs = clockNow()) {
  const ws = waiverSettingsOf(league);
  const order = usesClaims(ws) ? await priorityOrder(db, league) : [];
  const { onWaivers, waiversSet, claimRunsAt: claimRunsAtById, freeAgents, openPickups, systemsLine } = await waiverHolds(db, league, nowMs);
  // A league on two systems whose free agents go by a priority order prints that order too.
  const faSystem = claimSystemOf(ws, "free_agents");
  return {
    freeAgents, openPickups, systemsLine,
    freeAgentPriority: splitSystems(ws) && priorityDecides(faSystem) ? await priorityOrderFor(db, league, faSystem) : null,
    claimOrder: (fieldAt(league.settings, "claimOrder") ?? {}) as Record<string, string[]>,
    // Contingency groups and alternate drops, keyed by franchise and by claim.
    claimGroups: (fieldAt(league.settings, "claimGroups") ?? {}) as Record<string, { id: string; name?: string | null; claimIds: string[]; maxAdds: number }[]>,
    claimAltDrops: (fieldAt(league.settings, "claimAltDrops") ?? {}) as Record<string, string[]>,
    settings: ws, nextRunAt: nextRunAt(ws, nowMs) != null ? new Date(nextRunAt(ws, nowMs)!).toISOString() : null, priority: order, onWaivers, waiversSet, claimRunsAt: claimRunsAtById,
  };
}
