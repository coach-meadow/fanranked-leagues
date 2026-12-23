/**
 * What a trade notice carries beyond the engine's own fields (trade flow respec, Dec 14 2026, the Emails and Notices
 * board): the league's name, the deal by side with each player's club, position, salary and contract years, the team
 * the reader trades with, when the offer expires, when an accepted trade goes through, the league's review, who has not
 * answered, who accepted or commented and what they said. Read once when the notice is queued, so the email, push, the
 * inbox and a Discord DM say the same thing however late they are read. The words themselves are
 * shared/hosted/tradeNotices.ts tradeNotice's; this only gathers facts. Facts, never values: no dollars, ranks or verdicts.
 *
 * Best effort and never in the way of the move that queued it: the reads run in their own savepoint, and anything that
 * fails leaves the notice with the engine's fields only (the words read with what they have).
 */
import { eq } from "drizzle-orm";
import { hostedTrades, type TradeAsset } from "../../shared/models/hostedTransactions";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { assetLabeller, playerRowsFor } from "./transactions";
import { loadContracts, contractYearsFor } from "./contracts";
import { tableExists } from "./schemaProbe";
import { resolveReviewPolicy, reviewWindowHours, BLOCKED_TRADE_EXPIRY_MS } from "@shared/hosted/transactions";
import { resolveCalendar } from "@shared/hosted/calendar";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { fmtMoney } from "@shared/hosted/money";
import type { TradeDealItem, TradeDealSide } from "@shared/hosted/tradeNotices";
import { andList } from "@shared/words";
import { teamNamesOf } from "./rows";

/** What every notice about one trade shares; the reader's own facts are added per notice (factsFor). */
interface TradeBase {
  leagueName: string | null;
  names: Map<string, string>;
  /** Every team in the deal and what it gets, in the deal's order. */
  sides: TradeDealSide[];
  proposerId: string | null;
  acceptances: string[];
  acceptedAt: Record<string, string>;
  thread: { by?: string; text?: string; kind?: string }[];
  expiresAt: string | null;
  effectiveOn: string | null;
  blockedFirstAt: string | null;
  review: { mode: string; hours: number | null };
  tradeDeadline: string | null;
}

const iso = (v: unknown): string | null => {
  const t = v instanceof Date ? v.getTime() : typeof v === "string" || typeof v === "number" ? new Date(v).getTime() : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/** `work` in a savepoint of its own: a read that fails rolls back only itself and answers `fallback`. */
async function own<T>(tx: any, work: (sp: any) => Promise<T>, fallback: T): Promise<T> {
  try { return await tx.transaction(work); } catch { return fallback; }
}

async function readBase(db: any, leagueId: string, tradeId: string): Promise<TradeBase | null> {
  const [trade] = await db.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId));
  if (!trade) return null;
  const [league] = await db.select({ name: hostedLeagues.name, settings: hostedLeagues.settings, seasonYear: hostedLeagues.seasonYear, mode: hostedLeagues.mode }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  const teams: { id: string; name: string | null }[] = await teamNamesOf(db, leagueId);
  const names = new Map<string, string>(teams.map((t) => [t.id, t.name ?? "A team"]));
  const p = (trade.payload as any) ?? {};
  const assets: TradeAsset[] = (Array.isArray(p.assets) ? p.assets : []).filter((a: TradeAsset) => a.kind !== "drop");
  const label = await assetLabeller(db, assets);
  const playerIds = assets.filter((a) => a.kind === "player" && a.playerId).map((a) => a.playerId!);
  const rows: Record<string, { team?: string | null; positions?: string[] | null }> = playerIds.length && await tableExists(db, "players")
    ? await own(db, (sp) => playerRowsFor(sp, playerIds), {})
    : {};
  const season = Number(league?.seasonYear ?? new Date().getUTCFullYear());
  const contracts = playerIds.length ? await own(db, (sp) => loadContracts(sp, leagueId), [] as any[]) : [];
  const salaryOf = new Map<string, number>(contracts.filter((c: any) => playerIds.includes(c.playerId)).map((c: any) => [String(c.playerId), Number(c.salary)]));
  const years = playerIds.length && league ? await own(db, (sp) => contractYearsFor(sp, { id: leagueId, seasonYear: season, settings: league.settings }, playerIds), new Map()) : new Map();
  let unit = "$";
  try { unit = hostedCapConfig(league?.settings, season)?.config.capUnit ?? "$"; } catch { /* the plain dollar sign */ }
  const item = (a: TradeAsset): TradeDealItem => {
    const r = a.playerId ? rows[a.playerId] : undefined;
    const club = String(r?.team ?? "").trim().toUpperCase();
    const salary = a.playerId ? salaryOf.get(a.playerId) : undefined;
    return {
      kind: a.kind, name: label(a), from: a.from,
      ...(a.kind === "player" ? {
        club: club && club !== "FA" ? club : null,
        pos: Array.isArray(r?.positions) && r!.positions!.length ? r!.positions!.join("/") : null,
        salary: salary != null && Number.isFinite(salary) ? fmtMoney(salary, unit) : null,
        years: a.playerId && years.has(a.playerId) ? String((years.get(a.playerId) as { text: string }).text) : null,
      } : {}),
    };
  };
  const ids = Array.from(new Set(assets.flatMap((a) => [a.from, a.to])));
  const sides: TradeDealSide[] = ids.map((id) => ({ id, team: names.get(id) ?? "A team", gets: assets.filter((a) => a.to === id).map(item) }));
  const policy = resolveReviewPolicy(league?.settings);
  let tradeDeadline: string | null = null;
  try { tradeDeadline = resolveCalendar((league?.settings as any)?.calendar, season, league?.mode === "postseason" ? "postseason" : "season").tradeDeadline ?? null; } catch { /* no date to name */ }
  return {
    leagueName: league?.name ?? null, names, sides,
    proposerId: trade.proposerFranchiseId ?? null,
    acceptances: Array.isArray(trade.acceptances) ? trade.acceptances.map(String) : [],
    acceptedAt: p.acceptedAt && typeof p.acceptedAt === "object" ? p.acceptedAt : {},
    thread: Array.isArray(p.thread) ? p.thread : [],
    expiresAt: iso(trade.expiresAt),
    effectiveOn: typeof p.effectiveOn === "string" ? p.effectiveOn : null,
    blockedFirstAt: typeof p.blocked?.firstAt === "string" ? p.blocked.firstAt : null,
    review: { mode: policy.mode, hours: reviewWindowHours(policy) },
    tradeDeadline,
  };
}

/** The reader's facts over the trade's: their side first and marked, the team they trade with, who has not answered. */
export function factsFor(base: TradeBase, recipient: string | null, type: string, payload: Record<string, unknown>, nowMs: number): Record<string, unknown> {
  const out: Record<string, unknown> = { noticeAt: new Date(nowMs).toISOString(), review: base.review };
  if (base.leagueName) out.leagueName = base.leagueName;
  const inDeal = !!recipient && base.sides.some((s) => s.id === recipient);
  out.deal = inDeal
    ? [...base.sides.filter((s) => s.id === recipient).map((s) => ({ ...s, you: true })), ...base.sides.filter((s) => s.id !== recipient)]
    : base.sides;
  const name = (id: string) => base.names.get(id) ?? "A team";
  if (inDeal) {
    out.otherTeam = andList(base.sides.filter((s) => s.id !== recipient).map((s) => s.team));
    out.proposerIsMe = base.proposerId === recipient;
  }
  if (payload.fromTeam === undefined && base.proposerId) out.fromTeam = name(base.proposerId);
  if (payload.expiresAt === undefined && base.expiresAt) out.expiresAt = base.expiresAt;
  if (payload.effectiveOn === undefined && base.effectiveOn) out.effectiveOn = base.effectiveOn;
  // Who has not answered yet, other than the reader (an offer's reminder and its expiry say who).
  const involved = base.sides.map((s) => s.id);
  const waiting = involved.filter((f) => !base.acceptances.includes(f));
  out.waitingOnTeams = waiting.filter((f) => f !== recipient).map(name);
  if (type === "trade_expired" && recipient && waiting.includes(recipient) && base.proposerId !== recipient) out.youDidNotAnswer = true;
  const by = typeof payload.by === "string" ? payload.by : null;
  if (by && payload.byTeam === undefined && base.names.has(by)) out.byTeam = name(by);
  // The team whose accept put the trade into review: the latest accept on the trade.
  if (type === "trade_in_review" && payload.byTeam === undefined) {
    const last = Object.entries(base.acceptedAt).filter(([, at]) => Number.isFinite(Date.parse(at))).sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))[0];
    if (last && base.names.has(last[0])) out.byTeam = name(last[0]);
  }
  if (type === "trade_comment" && by) {
    const said = [...base.thread].reverse().find((m) => m?.by === by && typeof m.text === "string" && m.text.trim());
    if (said) out.comment = String(said.text).trim();
  }
  if (type === "trade_blocked") out.retryUntil = new Date(Date.parse(base.blockedFirstAt ?? new Date(nowMs).toISOString()) + BLOCKED_TRADE_EXPIRY_MS).toISOString();
  if (type === "trade_expired" && payload.reason === "deadline" && base.tradeDeadline) out.tradeDeadline = base.tradeDeadline;
  return out;
}

/** One read of a trade per transaction and notice type: a vote notice to twelve teams reads the deal once. */
const memo = new WeakMap<object, Map<string, Promise<TradeBase | null>>>();

/**
 * The facts a trade notice to `recipient` (a team in the league, or null for a commissioner's copy) carries, to spread
 * under the engine's own payload. Empty for a notice that is not about one trade, or when the reads fail.
 */
export async function tradeNoticeFacts(tx: any, leagueId: string, recipient: string | null, type: string, payload: Record<string, unknown>, nowMs: number): Promise<Record<string, unknown>> {
  const tradeId = typeof payload.tradeId === "string" ? payload.tradeId : null;
  if (!tradeId || !type.startsWith("trade_")) return {};
  let byTx = memo.get(tx);
  if (!byTx) memo.set(tx, (byTx = new Map()));
  const key = `${tradeId}|${type}`;
  let base = byTx.get(key);
  if (!base) {
    base = own(tx, (sp) => readBase(sp, leagueId, tradeId), null);
    byTx.set(key, base);
  }
  const b = await base;
  return b ? factsFor(b, recipient, type, payload, nowMs) : {};
}
