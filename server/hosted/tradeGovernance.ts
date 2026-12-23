/**
 * Governance and trust (trade engine plan 5.1 to 5.3): disputes any manager
 * can raise on a trade under review, collusion signals the engine notices
 * (never a block, always a note to the commissioner), trade count limits, a
 * veto reason, and the reversal window. Flags live in hosted_trade_flags
 * (0080) when that table exists.
 */
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedFranchises, hostedLeagueAudit, hostedNotifications, hostedLeagues } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedTrades, hostedTransactions, type TradeAsset } from "../../shared/models/hostedTransactions";
import { hostedTradeFlags } from "../../shared/models/hostedTradeFlags";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { assertChatClean } from "./chatSafetyError";
import { tableExists } from "./schemaProbe";
import { findByRef } from "./transactions";
import { valueTrade, type RankLookup } from "./tradeValues";
import { rankedFranchiseIds } from "./draftOrder";
import { seasonRemaining } from "./categoryTargets";
import { etDate } from "./scoring/statSync";
import { resolveTradeLimits, tradeFlagOpen, FLAG_WINDOW_CLOSED, tradeUrl, type ReviewState } from "@shared/hosted/transactions";
import { commissionerUserIds } from "@shared/hosted/commissioners";
import { leagueSettingsOf, teamNamesOf } from "./rows";

const DAY = 86_400_000;

export const flagsOn = (db: HostedDb) => tableExists(db, "hosted_trade_flags");

/** The teams a deal moves something between: a drop made to fit the deal brings no team in. */
export const involved = (assets: TradeAsset[]) => Array.from(new Set(assets.filter((a) => a.kind !== "drop").flatMap((a) => [a.from, a.to])));

/**
 * Trade count limits (plan 5.3): executed trades this season per team, and per pair. `countAccepted` (TR5, the offer
 * and the final accept): accepted trades waiting to go through count too, so offers sent side by side cannot all land.
 * `excludeTradeId`: the trade being judged, which never counts against itself.
 */
export async function tradeLimitProblem(tx: HostedDb, league: any, assets: TradeAsset[], nowMs: number, opts: { countAccepted?: boolean; excludeTradeId?: string } = {}): Promise<string | null> {
  const limits = resolveTradeLimits(league.settings);
  if (!limits.perSeasonLimit && !limits.perPairLimit) return null;
  const since = new Date(`${league.seasonYear}-01-01T00:00:00Z`);
  const executed = await tx.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, league.id), eq(hostedTrades.status, "executed"), gte(hostedTrades.executedAt, since)));
  const pending: any[] = opts.countAccepted ? await tx.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, league.id), eq(hostedTrades.status, "accepted"))) : [];
  const done = [...executed, ...pending].filter((t) => t.id !== opts.excludeTradeId);
  const teams = involved(assets);
  const names = new Map<string, string>((await teamNamesOf(tx, league.id)).map((f) => [f.id, f.name]));
  for (const fid of teams) {
    const mine = done.filter((t) => involved((t.payload as any)?.assets ?? []).includes(fid));
    if (limits.perSeasonLimit && mine.length >= limits.perSeasonLimit) return `${names.get(fid) ?? "A team"} has ${opts.countAccepted ? "made or agreed to" : "made"} ${mine.length} trades this season, the league limit.`;
    if (limits.perPairLimit) for (const other of teams) {
      if (other === fid) continue;
      const pair = mine.filter((t) => involved((t.payload as any)?.assets ?? []).includes(other));
      if (pair.length >= limits.perPairLimit) return `${names.get(fid) ?? "A team"} and ${names.get(other) ?? "a team"} have ${opts.countAccepted ? "made or agreed to" : "made"} ${pair.length} trades with each other this season, the league limit for one pair.`;
    }
  }
  void nowMs;
  return null;
}

// ── Disputes ────────────────────────────────────────────────────────────────

export interface TradeFlag { id: string; tradeId: string; franchiseId: string | null; kind: "dispute" | "signal"; rule: string | null; reason: string; createdAt: string }

export async function listFlags(db: HostedDb, leagueId: string, tradeIds?: string[]): Promise<Record<string, TradeFlag[]>> {
  const out: Record<string, TradeFlag[]> = {};
  if (!(await flagsOn(db))) return out;
  const rows = await db.select().from(hostedTradeFlags).where(tradeIds?.length ? and(eq(hostedTradeFlags.leagueId, leagueId), inArray(hostedTradeFlags.tradeId, tradeIds)) : eq(hostedTradeFlags.leagueId, leagueId)).orderBy(desc(hostedTradeFlags.createdAt));
  for (const r of rows) (out[r.tradeId] ??= []).push({ id: r.id, tradeId: r.tradeId, franchiseId: r.franchiseId, kind: r.kind as TradeFlag["kind"], rule: r.rule, reason: r.reason, createdAt: new Date(r.createdAt).toISOString() });
  return out;
}

/**
 * A manager flags a trade under review with a reason (plan 5.1), or one that went through while its Reversal Window is
 * open (TR13, tradeFlagOpen). One flag per
 * team per trade. The third dispute extends a timed window by 24 hours, once.
 * The commissioner hears every time. The reason meets the league chat's word
 * filter before anything is read (422 chat_refused, App Review Guideline 1.2).
 */
export async function flagTrade(db: HostedDb, tradeId: string, franchiseId: string, reason: string, nowMs: number, leagueId?: string) {
  assertChatClean(String(reason ?? "").trim().slice(0, 500));
  return db.transaction(async (tx) => {
    if (!(await flagsOn(tx))) throw err("flags_unavailable", "Flags need the trade flags table (migration 0080)");
    const [trade] = await tx.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId));
    if (!trade) throw err("not_found", "trade not found");
    if (leagueId && trade.leagueId !== leagueId) throw err("not_found", "trade not found");
    // TR13: a trade that went through can still be flagged while the commissioner can reverse it (the Reversal Window), so
    // the flag the help says a late reversal needs can be filed.
    const lgFlag = await leagueSettingsOf(tx, trade.leagueId);
    if (!tradeFlagOpen(trade, lgFlag?.settings, nowMs)) throw err("bad_state", trade.status === "executed" ? FLAG_WINDOW_CLOSED : `trade is ${trade.status}`);
    const clean = String(reason ?? "").trim().slice(0, 500);
    if (clean.length < 3) throw err("bad_request", "Say why you are flagging it");
    const existing = await tx.select().from(hostedTradeFlags).where(and(eq(hostedTradeFlags.tradeId, tradeId), eq(hostedTradeFlags.kind, "dispute")));
    if (existing.some((f) => f.franchiseId === franchiseId)) throw err("already_flagged", "You already flagged this trade");
    await tx.insert(hostedTradeFlags).values({ leagueId: trade.leagueId, tradeId, franchiseId, kind: "dispute", rule: null, reason: clean });
    const count = existing.length + 1;
    let extended = false;
    if (count >= 3 && trade.status === "accepted") {
      const row = await findByRef(tx, "tradeId", tradeId);
      const review = (row?.review ?? null) as ReviewState | null;
      if (row && review?.windowEndsAt && !(review as any).extended) {
        const next = { ...review, windowEndsAt: new Date(Date.parse(review.windowEndsAt) + DAY).toISOString(), extended: true };
        await tx.update(hostedTransactions).set({ review: next, updatedAt: new Date(nowMs) }).where(eq(hostedTransactions.id, row.id));
        extended = true;
      }
    }
    const [lg] = await tx.select({ commissionerUserId: hostedLeagues.commissionerUserId, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, trade.leagueId));
    const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
    // TRADE-9: every person who runs the league hears the flag, co-commissioners too (as with trade_review_needed).
    for (const userId of lg ? commissionerUserIds(lg) : []) {
      await tx.insert(hostedNotifications).values({ userId, leagueId: trade.leagueId, draftId: null, type: "trade_flagged", payload: { tradeId, by: franchiseId, byName: f?.name ?? "A team", reason: clean, count, extended, forCommissioner: true, url: tradeUrl(trade.leagueId, tradeId) }, scheduledAt: new Date(nowMs) });
    }
    return { count, extended };
  });
}

// ── Collusion signals ───────────────────────────────────────────────────────

export interface TradeSignal { rule: "lopsided" | "repeat_pair" | "eliminated_to_contender" | "quick_drop" | "new_manager"; text: string }

/**
 * Signals that read the rank-based value (valueTrade: the staff board and consensus dynasty). They still run and
 * are still recorded, but no screen shows them.
 */
const RANK_VALUE_RULES = new Set<string>(["lopsided", "eliminated_to_contender", "new_manager"]);
/** The signals and flags a person may see: disputes, and the signals that do not read rank-based value. */
export function shownFlags<T extends { rule?: string | null }>(rows: T[]): T[] {
  return rows.filter((r) => !r.rule || !RANK_VALUE_RULES.has(r.rule));
}

/** What the engine notices about a trade. Never a block; a note to the commissioner. */
export async function tradeSignals(db: HostedDb, league: any, trade: any, opts: { ranks?: RankLookup; nowMs?: number } = {}): Promise<TradeSignal[]> {
  const nowMs = opts.nowMs ?? clockNow();
  const assets: TradeAsset[] = (trade.payload as any)?.assets ?? [];
  const teams = involved(assets);
  const out: TradeSignal[] = [];
  const franchises = await teamNamesOf(db, league.id);
  const nm = (id: string) => franchises.find((f) => f.id === id)?.name ?? "A team";
  // Lopsided: the verdict favors one side by more than 35%.
  let sides: { franchiseId: string; net: number }[] = [];
  try {
    const v = await valueTrade(db, league, assets, { ranks: opts.ranks });
    sides = v.sides.map((s) => ({ franchiseId: s.franchiseId, net: s.net }));
    if (!v.fairness.even && v.fairness.favorsPct >= 35) out.push({ rule: "lopsided", text: `Favors ${nm(v.fairness.favors!)} by ${v.fairness.favorsPct}% by the staff board.` });
  } catch { /* unpriced */ }
  // Repeat pair: the third trade between the same two teams in 30 days.
  if (teams.length === 2) {
    const since = new Date(nowMs - 30 * DAY);
    const recent = await db.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, league.id), inArray(hostedTrades.status, ["executed", "accepted", "offered"]), gte(hostedTrades.createdAt, since)));
    const pair = recent.filter((t) => t.id !== trade.id && involved((t.payload as any)?.assets ?? []).every((f) => teams.includes(f)) && involved((t.payload as any)?.assets ?? []).length === 2);
    if (pair.length >= 2) out.push({ rule: "repeat_pair", text: `${nm(teams[0])} and ${nm(teams[1])} have ${pair.length} other trades in the last 30 days.` });
  }
  // Eliminated to contender: late in the season a bottom-third team sends value to a top-third team.
  try {
    const remaining = seasonRemaining(league, etDate(nowMs));
    if (remaining <= 0.4 && sides.length) {
      const { ranked, source } = await rankedFranchiseIds(db, league.id);
      if (source === "standings" && ranked.length >= 3) {
        const third = Math.ceil(ranked.length / 3);
        const top = new Set(ranked.slice(0, third)), bottom = new Set(ranked.slice(-third));
        for (const s of sides) if (s.net < 0 && bottom.has(s.franchiseId)) {
          const winner = sides.find((x) => x.net > 0 && top.has(x.franchiseId));
          if (winner) out.push({ rule: "eliminated_to_contender", text: `${nm(s.franchiseId)} sits in the bottom third and sends value to ${nm(winner.franchiseId)} in the top third with ${Math.round(remaining * 100)}% of the season left.` });
        }
      }
    }
  } catch { /* no standings */ }
  // New manager: a team claimed in the last seven days sends value.
  try {
    const claims = await db.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "team_claimed"), gte(hostedLeagueAudit.createdAt, new Date(nowMs - 7 * DAY))));
    for (const s of sides) if (s.net < 0 && claims.some((c) => (c.payload as any)?.franchiseId === s.franchiseId)) out.push({ rule: "new_manager", text: `${nm(s.franchiseId)} claimed the team within the last week and sends value.` });
  } catch {  }
  // Quick drop (executed trades): a received player left the roster within 48 hours.
  if (trade.status === "executed" && trade.executedAt) {
    const at = new Date(trade.executedAt).getTime();
    const got = assets.filter((a) => a.kind === "player" && a.playerId);
    if (got.length) {
      const rows = await db.select({ playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), inArray(hostedRosters.playerId, got.map((a) => a.playerId!))));
      const drops = await db.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), inArray(hostedLeagueAudit.action, ["roster_move", "roster_drop"]), gte(hostedLeagueAudit.createdAt, new Date(at))));
      for (const a of got) {
        const still = rows.some((r) => r.playerId === a.playerId && r.franchiseId === a.to);
        const dropped = drops.find((d) => ((d.payload as any)?.drop === a.playerId || (d.payload as any)?.playerId === a.playerId) && (d.payload as any)?.franchiseId === a.to && new Date(d.createdAt).getTime() - at <= 2 * DAY);
        if (!still && dropped) out.push({ rule: "quick_drop", text: `${nm(a.to)} dropped a player received in this trade within 48 hours.` });
      }
    }
  }
  return out;
}

/** Record the engine's signals as flags (kind signal, one per rule per trade), so they show beside disputes. */
export async function recordSignals(tx: HostedDb, league: any, trade: any, nowMs: number, ranks?: RankLookup): Promise<number> {
  if (!(await flagsOn(tx))) return 0;
  const signals = await tradeSignals(tx, league, trade, { ranks, nowMs });
  if (!signals.length) return 0;
  const existing = await tx.select({ rule: hostedTradeFlags.rule }).from(hostedTradeFlags).where(and(eq(hostedTradeFlags.tradeId, trade.id), eq(hostedTradeFlags.kind, "signal")));
  const have = new Set(existing.map((e) => e.rule));
  const fresh = signals.filter((s) => !have.has(s.rule));
  if (fresh.length) await tx.insert(hostedTradeFlags).values(fresh.map((s) => ({ leagueId: league.id, tradeId: trade.id, franchiseId: null, kind: "signal", rule: s.rule, reason: s.text })));
  return fresh.length;
}

/** Signals for every open or recently executed trade, for the commissioner. */
export async function leagueSignals(db: HostedDb, league: any, nowMs = clockNow()): Promise<{ tradeId: string; status: string; signals: TradeSignal[] }[]> {
  const rows = await db.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, league.id), inArray(hostedTrades.status, ["offered", "accepted", "executed"])));
  const recent = rows.filter((t) => t.status !== "executed" || (t.executedAt && nowMs - new Date(t.executedAt).getTime() <= 30 * DAY));
  const out: { tradeId: string; status: string; signals: TradeSignal[] }[] = [];
  for (const t of recent) {
    const signals = await tradeSignals(db, league, t, { nowMs }).catch(() => [] as TradeSignal[]);
    if (signals.length) out.push({ tradeId: t.id, status: t.status, signals });
  }
  return out;
}

/** Reversal window (plan 5.3): a trade reverses inside the window, or any time while it carries a dispute. */
export async function reversalProblem(db: HostedDb, league: any, trade: any, nowMs: number): Promise<string | null> {
  const limits = resolveTradeLimits(league.settings);
  const at = trade.executedAt ? new Date(trade.executedAt).getTime() : 0;
  if (!at || nowMs - at <= limits.reversalDays * DAY) return null;
  if (await flagsOn(db)) {
    const disputes = await db.select({ id: hostedTradeFlags.id }).from(hostedTradeFlags).where(and(eq(hostedTradeFlags.tradeId, trade.id), eq(hostedTradeFlags.kind, "dispute")));
    if (disputes.length) return null;
  }
  return `This trade took effect more than ${limits.reversalDays} day${limits.reversalDays === 1 ? "" : "s"} ago. A reversal that late needs a flag on the trade.`;
}
