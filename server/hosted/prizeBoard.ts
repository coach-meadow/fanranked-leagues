/**
 * Prize board and dues reminders. Reads the prize list at
 * settings.prizes.list, the dues pot, the standings and the scored weeks, and
 * names the winner or leader of every prize. The commissioner edits the list,
 * picks side-prize winners and marks prizes paid (a record only; no money
 * moves). "Remind unpaid teams" drops one dues notice per team still owing
 * into the notification outbox.
 */
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { playoffsWithPodium } from "@shared/hosted/commishOverrides";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedDuesLedger } from "../../shared/models/hostedDues";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { duesSummary, paidAmountOf } from "./duesImport";
import { rankedFranchiseIds, standingsBasis } from "./draftOrder";
import { seasonStandings } from "./seasonEngine";
import { cachedSeasonStandings } from "./seasonReadCache";
import { seasonAwards } from "./recap";
import { resolvePrizes, resolvePrizeWinners, prizeTotals, validatePrizes, PRIZE_KIND_LABELS, type Prize, type PrizeContext, type StatLine, type WeekTop } from "@shared/hosted/prizes";
import { isPointsFormat, scoringContext } from "@shared/hosted/scoringFormats";
import { payoutTotal, resolvePayouts } from "@shared/hosted/payouts";
import { notifyPrizePaid, notifyPrizeWinner } from "./notifyEvents";
import { teamTag } from "./actingFranchise";
import { duesCollection } from "@shared/hosted/duesCollection";
import { ARCHIVED_LEAGUE_STATE, awardsState } from "@shared/hosted/seasonAwards";
import { lockLeagueSettings, teamNamesOf } from "./rows";

/**
 * How a prize read takes the season (SC9). `final`: the season being archived, read as its final standings, so a roto
 * league's season-long minimums count before the last scored day has passed (a rollover the commissioner forces early
 * archives the board), and as over (ARCHIVED_LEAGUE_STATE), so a prize with a winner reads "won", not "leads".
 * `shared`: a screen's read, from the standings copy the Standings page keeps (draftOrder.ts standingsBasis).
 */
export interface PrizeReadOptions { final?: boolean; shared?: boolean }

/** Season category totals per team, only when a prize needs them. Points leagues report PTS. */
async function seasonStatLines(db: HostedDb, league: any, opts: PrizeReadOptions = {}): Promise<Record<string, StatLine[]>> {
  const y = Number(league.seasonYear);
  try {
    const s: any = opts.shared && !opts.final ? await cachedSeasonStandings(db, league) : await seasonStandings(db, league.id, `${y}-01-01`, `${y}-12-31`, opts.final ? { final: true } : {});
    if (s.kind === "points") return { PTS: (s.standings ?? []).map((r: any) => ({ franchiseId: String(r.franchiseId), value: Number(r.points) })) };
    const out: Record<string, StatLine[]> = {};
    for (const [cat, lines] of Object.entries<any[]>(s.standings?.categories ?? {})) out[cat] = lines.map((l) => ({ franchiseId: String(l.franchiseId), value: l.value == null ? null : Number(l.value) }));
    return out;
  } catch { return {}; }
}

/** Everything the pure resolver needs, from the league as it stands. */
export async function prizeContext(db: HostedDb, league: any, prizes: Prize[], pot: number, opts: PrizeReadOptions = {}): Promise<PrizeContext> {
  const s: any = league.settings ?? {};
  // SC9: a final read ranks the standings prizes on the final standings too (standingsBasis with final).
  const basis = opts.final ? { basis: await standingsBasis(db, league, { final: true }).catch(() => null) } : { shared: opts.shared };
  const { ranked, source } = await rankedFranchiseIds(db, league.id, basis).catch(() => ({ ranked: [] as string[], source: null }));
  // The commissioner's decision names the champion a prize pays (shared/hosted/commishOverrides.ts).
  const champion: string | null = playoffsWithPodium(s, Number(league.seasonYear))?.playoffs?.champion ?? null;
  // The awards owner decides (awardsState, Oct 14 2026): a prize is won only once the season is final, and before a game
  // is final the order is last season's finish or draft position, so nobody leads yet (a league fresh from rollover).
  const state = awardsState({ played: source === "standings", decided: !!champion, leagueState: opts.final ? ARCHIVED_LEAGUE_STATE : league.state });
  const final = state === "final";
  let weeks: WeekTop[] = [];
  if (prizes.some((p) => p.kind === "weekly_high")) {
    const a = await seasonAwards(db, league, { shared: opts.shared && !opts.final }).catch(() => null);
    weeks = (a?.weekly ?? []).map((w: any) => ({ week: Number(w.week), franchiseId: String(w.franchiseId), score: Number(w.score) }));
  }
  const stats = prizes.some((p) => p.kind === "season_stat") ? await seasonStatLines(db, league, opts) : {};
  return { pot, ranked: state === "unplayed" ? [] : ranked, champion, final, weeks, stats, scoring: scoringContext(league.settings) };
}

/** The prize board: each prize, its dollars, and the winner or leader by name. */
export async function prizeBoard(db: HostedDb, league: any, season?: number, opts: PrizeReadOptions = {}) {
  const s: any = league.settings ?? {};
  const yr = season ?? Number(league.seasonYear);
  const summary = await duesSummary(db, league.id, yr);
  const pot = summary.collected;
  const prizes = resolvePrizes(s);
  const franchises = await teamNamesOf(db, league.id);
  const names = new Map<string, string>(franchises.map((f: any) => [String(f.id), String(f.name)] as [string, string]));
  const lines = prizes.length ? resolvePrizeWinners(prizes, await prizeContext(db, league, prizes, pot, opts)) : [];
  const totals = prizeTotals(prizes, pot);
  const standingsPct = payoutTotal(resolvePayouts(s));
  const standingsAmount = Math.round(pot * standingsPct) / 100;
  const categories: string[] = Array.isArray(s.scoring?.categories) ? s.scoring.categories.map(String) : [];
  return {
    season: yr, pot, expected: summary.expected,
    /** Who holds the pot: the commissioner or the treasury partner. */
    collection: summary.collection,
    kinds: PRIZE_KIND_LABELS,
    categories: isPointsFormat(s.scoring?.format) ? ["PTS"] : categories,
    prizes: lines.map((l) => ({ ...l, winnerName: l.winnerFranchiseId ? names.get(l.winnerFranchiseId) ?? "Team" : null })),
    promised: totals.promised,
    standingsAmount,
    /** Prizes plus the standings split promise more than the pot holds. */
    over: pot > 0 && totals.promised + standingsAmount > pot + 0.001,
  };
}

async function lockSettings(tx: HostedDb, leagueId: string) {
  const league = await lockLeagueSettings(tx, leagueId);
  if (!league) throw err("not_found", "league not found");
  return (league.settings ?? {}) as any;
}

/** Save the prize list. Paid marks stay with the prize they were made on; the list itself never sets them. */
export async function savePrizes(db: HostedDb, leagueId: string, list: unknown, actorUserId: string) {
  const clean = Array.isArray(list) ? list.map((p: any) => ({ ...p, paid: undefined })) : list;
  const problem = validatePrizes(clean);
  if (problem) throw err("bad_settings", problem);
  return db.transaction(async (tx) => {
    const s = await lockSettings(tx, leagueId);
    // Standings places stop at the league's team count (up to 64); the check above only knows the 64 cap.
    const [row] = await tx.select({ teamCount: hostedLeagues.teamCount }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
    const placeProblem = validatePrizes(clean, row?.teamCount ?? null);
    if (placeProblem) throw err("bad_settings", placeProblem);
    const before = new Map(resolvePrizes(s).map((p) => [p.id, p] as [string, Prize]));
    const next: Prize[] = (clean as any[]).map((p) => {
      const out: any = { id: p.id, name: String(p.name).trim(), kind: p.kind };
      for (const k of ["amount", "pct", "place", "week", "stat", "winnerFranchiseId"] as const) if (p[k] != null && p[k] !== "") out[k] = p[k];
      const paid = before.get(p.id)?.paid; if (paid) out.paid = paid;
      return out as Prize;
    });
    await tx.update(hostedLeagues).set({ settings: { ...s, prizes: { ...(s.prizes ?? {}), list: next } }, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "prizes_saved", payload: { count: next.length, ids: next.map((p) => p.id) } });
    return { prizes: next };
  });
}

async function patchPrize(db: HostedDb, leagueId: string, prizeId: string, actorUserId: string, action: string, fn: (p: Prize) => Prize, payload: Record<string, unknown>) {
  return db.transaction(async (tx) => {
    const s = await lockSettings(tx, leagueId);
    const list = resolvePrizes(s);
    const i = list.findIndex((p) => p.id === prizeId);
    if (i < 0) throw err("not_found", "no prize with that id");
    const next = [...list]; next[i] = fn(list[i]);
    await tx.update(hostedLeagues).set({ settings: { ...s, prizes: { ...(s.prizes ?? {}), list: next } }, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action, payload: { prizeId, name: list[i].name, ...payload } });
    return { prize: next[i] };
  });
}

/** Paid toggle: records who marked it and when; turning it off clears the mark. No money moves. */
export async function setPrizePaid(db: HostedDb, leagueId: string, prizeId: string, paid: boolean, actorUserId: string, nowMs = clockNow()) {
  const out = await patchPrize(db, leagueId, prizeId, actorUserId, paid ? "prize_paid" : "prize_unpaid",
    (p) => ({ ...p, paid: paid ? { at: new Date(nowMs).toISOString(), by: actorUserId } : null }), { paid });
  if (paid) await notifyPrizePaid(db, leagueId, prizeId, nowMs);
  return out;
}

/** The commissioner names the winner of a side prize (or clears it with null). */
export async function setPrizeWinner(db: HostedDb, leagueId: string, prizeId: string, franchiseId: string | null, actorUserId: string) {
  if (franchiseId) {
    const [f] = await db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(and(eq(hostedFranchises.leagueId, leagueId), eq(hostedFranchises.id, franchiseId)));
    if (!f) throw err("not_found", "that team is not in this league");
  }
  const out = await patchPrize(db, leagueId, prizeId, actorUserId, "prize_winner", (p) => {
    if (p.kind !== "side") throw err("bad_state", "only side prizes take a picked winner");
    return { ...p, winnerFranchiseId: franchiseId };
  }, { franchiseId });
  if (franchiseId) await notifyPrizeWinner(db, leagueId, out.prize, franchiseId);
  return out;
}

/** What the season archive keeps of the board at rollover and at the close: the season's final standings (SC9). */
export async function prizeArchive(db: HostedDb, league: any) {
  if (resolvePrizes(league.settings).length === 0) return null;
  const b = await prizeBoard(db, league, undefined, { final: true });
  return b.prizes.map((p) => ({ id: p.id, name: p.name, kind: p.kind, amount: p.amountDue, winnerFranchiseId: p.winnerFranchiseId, winnerName: p.winnerName, status: p.status, detail: p.detail, paid: p.paid ?? null }));
}

/** Double clicks inside this window do not send a second notice. */
const REMIND_WINDOW_MS = 2 * 60_000;

/** One dues notice per team that still owes this season, through the notification outbox. */
export async function remindUnpaidDues(db: HostedDb, league: any, season: number, actorUserId: string, nowMs = clockNow()) {
  const rows = await db.select().from(hostedDuesLedger).where(and(eq(hostedDuesLedger.leagueId, league.id), eq(hostedDuesLedger.season, season), eq(hostedDuesLedger.status, "pending")));
  if (rows.length === 0) return { sent: 0, skipped: 0, unclaimed: 0 };
  const franchises = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(and(eq(hostedFranchises.leagueId, league.id), inArray(hostedFranchises.id, rows.map((r: any) => r.franchiseId))));
  const byId = new Map<string, any>(franchises.map((f: any) => [String(f.id), f]));
  const users = franchises.map((f: any) => f.userId).filter(Boolean) as string[];
  const recent = users.length ? await db.select({ userId: hostedNotifications.userId, payload: hostedNotifications.payload }).from(hostedNotifications).where(and(
    eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "dues_reminder"),
    gte(hostedNotifications.scheduledAt, new Date(nowMs - REMIND_WINDOW_MS)), inArray(hostedNotifications.userId, users),
    sql`${hostedNotifications.payload}->>'season' = ${String(season)}`,
  )) : [];
  // Keyed by team (multiple teams per manager, Sep 26 2026): a manager with two owing teams hears about each.
  const already = new Set(recent.map((r: any) => `${r.userId}:${r.payload?.forFranchiseId ?? ""}`));
  const partial = (league.settings as any)?.dues?.partial ?? {};
  const collection = duesCollection(league.settings);
  let sent = 0, skipped = 0, unclaimed = 0;
  for (const r of rows) {
    const f = byId.get(String(r.franchiseId));
    if (!f?.userId) { unclaimed++; continue; }
    const key = `${f.userId}:${f.id}`;
    if (already.has(key) || already.has(`${f.userId}:`)) { skipped++; continue; }
    already.add(key);
    const owed = Math.round((Number(r.amount) - paidAmountOf(r, partial)) * 100) / 100;
    await db.insert(hostedNotifications).values({
      userId: f.userId, leagueId: league.id, draftId: null, type: "dues_reminder",
      payload: { ...(await teamTag(db, league.id, f)), season: String(season), leagueName: league.name, teamName: f.name, amount: Number(r.amount), owed, url: `/leagues/fun/${league.id}`, collect: collection.mode, payUrl: collection.partnerUrl },
      scheduledAt: new Date(nowMs),
    });
    sent++;
  }
  await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "dues_reminded", payload: { season, sent, skipped, unclaimed } });
  return { sent, skipped, unclaimed };
}
