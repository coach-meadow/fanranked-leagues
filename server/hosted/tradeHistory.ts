import { siteName } from "../../league-site/identity";
/**
 * Trade history, stage 3: the league's trades, both value
 * modes, for the per-trade report and the League History tab.
 *
 * Built from four stored pieces: the season prices (trade_values), the
 * holding stints (trade_stints), the normalized imported trades with their
 * drafts and price keys (trade_ledger, same fingerprint as the stints), and
 * FanRanked's own trades and picks read live. The whole thing is cached per
 * league in leagueReadCache and dropped by any league write. A first build can
 * take a minute (pricing every past season reads MLB game logs once), so the
 * routes answer "building" and the page polls.
 *
 *  - Build slots: every build, a viewer's or the warm job's, runs in one of
 *    TRADE_HISTORY_BUILD_SLOTS process-wide slots (withBuildSlot), first come,
 *    first served, and reports its stage, so the 202 names the seasons being
 *    priced only while they are priced.
 *  - The stored summary: each build stores the League History summary payload
 *    (kind "trade_summary", tradeSummaryStore.ts) with the inputs it was built
 *    from. A cold read serves it at once, marked refreshing, while the build
 *    runs, but only while every input still holds (readTradeSummary); it is
 *    never put in the read cache.
 *  - The warm join: the warm job (tradeSummaryWarm.ts) rebuilds out-of-date
 *    stored summaries; a viewer's read while one runs joins it, unless a league
 *    write landed since it began.
 *  - A pick answer drops the cached history, the running builds and the stored
 *    decision, so the summary from before it never shows as current.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { players } from "../../shared/models/players";
import { posList } from "../../shared/hosted/playerPositions";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { clockNow } from "../lib/clock";
import { cachedLeagueRead, forgetLeagueRead, keptReadAt, leagueVersion, onLeagueBump, KEPT_RETRY_MS } from "./leagueReadCache";
import { noteCache } from "../lib/serverTiming";
import { tradeValueTable, windowFor, resolvePriceKeys, leaguePricingHash, tradeValuesStamp, type TradeValueTable, type TradedPlayerRef } from "./tradeHistoryValues";
import { leagueStints, loadHistorySeasons, historyFingerprint, type HistorySeason } from "./tradeHistoryStints";
import { loadTradeSummaryMeta, loadTradeSummary, saveTradeSummary, type SaveResult } from "./tradeSummaryStore";
import { hostedDrafts, hostedDraftSelections, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { SEASON_HISTORY_TABLE } from "../../shared/models/hostedSeasonHistory";
import { budgetNote, historyPlayerRef, windowAsOf, partDollars, repriceAt, type SeasonWindow, type TradeValuesRow } from "../../shared/hosted/tradeHistoryPricing";
import { loadTeamLogs } from "./teamLog";
import { overlayTeamLog, type CoveredSeason } from "../../shared/hosted/teamLogStints";
import { dayIndex, scoredSpan, verified as logVerified, type TeamLogSeason, type LogSeg, type LogHold } from "../../shared/hosted/teamLog";
import { stintsByRef, coalesceStints, type Stint } from "../../shared/hosted/tradeHistoryStints";
import { franchiseForDraftPick } from "../../shared/hosted/draftMath";
import {
  TRADE_LEDGER_KIND, TRADE_LEDGER_VERSION, PICK_FIX_KIND, PICK_FIX_SEASON, importedTrades, draftRows, pickHolders, nativeTradeId, isTradeId,
  resolveLeaguePicks, applyPickOverride, draftOrder, slotPick, type DraftRow, type PickMeta, type PickOverride,
} from "../../shared/hosted/tradeHistoryLedger";
import { makeWalker, tradeNets, balanceLines, tradeVerdict, accuracyReasons, fmtDate, FULL_SEASON_DAYS, type PickResult, type PickStatus, type WalkTrade, type TradeValue, type TeamPart } from "../../shared/hosted/tradeHistoryWalk";
import { franchiseLogo } from "../../shared/hosted/franchiseLogo";
import {
  buildingMessage, summaryCode, changedInputs, TRADE_SUMMARY_VERSION,
  type BuildStage, type BuildProgress, type BuildingAnswer, type StoredTradeSummary, type TradeSummaryInputs,
} from "../../shared/hosted/tradeSummaryCache";
import { teamNamesOf, rowsOf } from "./rows";

/** The league read cache name for trade history. */
export const TRADE_HISTORY_READ = "trade-history";
/** How long a read waits for a build before it answers 202 building. */
export const TRADE_HISTORY_WAIT_MS = 8_000;
/** Process-wide: at most this many trade history builds run at once, reads and warm builds alike. */
export const TRADE_HISTORY_BUILD_SLOTS = 3;

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

interface LedgerRow {
  v: number;
  fp: string;
  trades: WalkTrade[];
  drafts: Record<number, DraftRow[]>;
  priceKeys: Record<string, string | null>;
  matched: number;
  unmatched: string[];
}

export interface OwnerView { id: string; name: string; franchiseId: string | null; logoUrl: string | null; names: { season: number; name: string }[] }

export interface TradeHistoryData {
  leagueId: string;
  today: string;
  budget: TradeValueTable["budget"];
  budgetText: string;
  seasons: number[];
  windows: Map<number, SeasonWindow>;
  /** What each season was priced under: its own team count and categories for an imported season. */
  pricing: Map<number, NonNullable<TradeValuesRow["settings"]>>;
  /** Seasons with a Team Log that Value to the Team reads, and how each checked against Yahoo. */
  teamLog: Map<number, { source: "yahoo" | "native"; verified: boolean; matched: string | null }>;
  trades: WalkTrade[];
  owners: Map<string, OwnerView>;
  stints: Map<string, Stint[]>;
  picks: Map<string, PickResult>;
  /** Imported picks: who held each at its draft, and the year, round and original team (the Fix list). */
  pickMeta: Map<string, PickMeta>;
  /** The inferred answer before a commissioner's, for picks that have one. */
  pickInferred: Map<string, PickResult>;
  overrides: Record<string, PickOverride>;
  drafts: Record<number, DraftRow[]>;
  draftAt: Record<number, string>;
  playerName: (ref: string) => string;
  playerIdOf: (ref: string) => string | null;
  value: (id: string) => TradeValue | null;
  gaps: number;
  unmatched: string[];
}

// ── The imported ledger ─────────────────────────────────────────────────────

function refInfo(sources: HistorySeason[]): Map<string, TradedPlayerRef> {
  const out = new Map<string, TradedPlayerRef>();
  const add = (p: any, season: number) => {
    const ref = historyPlayerRef(p);
    const x: TradedPlayerRef = out.get(ref) ?? { ref, name: String(p.name ?? ""), position: p.position ?? null, seasons: [], playerId: p.playerId ?? null };
    if (!x.seasons.includes(season)) x.seasons.push(season);
    if (!x.playerId && p.playerId) x.playerId = p.playerId;
    out.set(ref, x);
  };
  for (const s of sources) {
    for (const m of s.transactions?.items ?? []) if (m.type === "trade") for (const p of m.players) add(p, s.season);
    for (const p of s.draft?.picks ?? []) add(p, s.season);
  }
  return out;
}

async function buildLedger(db: HostedDb, sources: HistorySeason[], replay: { teamOwner: Record<string, string>; owners: Record<string, { names: { season: number; name: string }[] }>; draftAt: Record<number, string> }, fp: string): Promise<LedgerRow> {
  const o = { teamOwner: replay.teamOwner, owners: replay.owners };
  const trades: WalkTrade[] = [];
  const drafts: Record<number, DraftRow[]> = {};
  for (const s of sources) {
    trades.push(...importedTrades(s.season, s.transactions?.items ?? [], o, replay.draftAt[s.season] ?? null));
    const rows = draftRows(s.draft, o);
    if (rows.length) drafts[s.season] = rows;
  }
  const refs = refInfo(sources);
  const keys = await resolvePriceKeys(db, Array.from(refs.values()));
  const priceKeys: Record<string, string | null> = {};
  const unmatched: string[] = [];
  let matched = 0;
  const traded = new Set(trades.flatMap((t) => t.players.map((p) => p.ref)));
  for (const [ref, k] of keys) {
    priceKeys[ref] = k?.key ?? null;
    if (traded.has(ref) && !refs.get(ref)?.playerId) { if (k) matched++; else unmatched.push(refs.get(ref)?.name ?? ref); }
  }
  return { v: TRADE_LEDGER_VERSION, fp, trades, drafts, priceKeys, matched, unmatched };
}

// ── FanRanked's own trades and picks ────────────────────────────────────────

async function nativeTrades(db: HostedDb, leagueId: string, refOf: (playerId: string) => string, names: Map<string, string>): Promise<{ trades: WalkTrade[]; pickIds: string[] }> {
  const r = rowsOf(await db.execute(sql`select id, payload, executed_at from hosted_trades where league_id = ${leagueId} and status = 'executed' and executed_at is not null`));
  const trades: WalkTrade[] = [];
  const pickIds: string[] = [];
  for (const x of r) {
    const assets: any[] = x.payload?.assets ?? [];
    const at = new Date(x.executed_at).toISOString();
    const players = assets.filter((a) => a.kind === "player" && a.playerId && a.from !== a.to).map((a) => ({ ref: refOf(String(a.playerId)), from: String(a.from), to: String(a.to) }));
    const picks = assets.filter((a) => a.kind === "pick" && a.pickId).map((a) => { pickIds.push(String(a.pickId)); return { pick: String(a.pickId), round: 0, year: null as number | null, originalName: null as string | null, from: String(a.from), to: String(a.to) }; });
    const other = assets.filter((a) => a.kind === "faab" || a.kind === "cash" || a.kind === "cap_space" || a.kind === "adds").map((a) => ({ kind: String(a.kind), amount: a.amount != null ? Number(a.amount) : null, from: String(a.from), to: String(a.to) }));
    if (!players.length && !picks.length) continue;
    const involved = Array.from(new Set(assets.flatMap((a) => [String(a.from), String(a.to)])));
    trades.push({ id: nativeTradeId(String(x.id)), source: "native", season: Number(at.slice(0, 4)), at, players, picks, other, names: Object.fromEntries(involved.map((f) => [f, names.get(f) ?? "A team"])) });
  }
  return { trades, pickIds };
}

async function nativePicks(db: HostedDb, leagueId: string, pickIds: string[], refOf: (playerId: string) => string, names: Map<string, string>, trades: WalkTrade[]): Promise<Map<string, PickResult>> {
  const out = new Map<string, PickResult>();
  if (!pickIds.length || !(await tableExists(db, "hosted_draft_picks"))) return out;
  const picks = await db.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, leagueId), inArray(hostedDraftPicks.id, Array.from(new Set(pickIds)))));
  const draftIds = Array.from(new Set(picks.map((p) => p.usedByDraftId).filter(Boolean))) as string[];
  const drafts = draftIds.length ? await db.select().from(hostedDrafts).where(inArray(hostedDrafts.id, draftIds)) : [];
  const sels = draftIds.length ? await db.select().from(hostedDraftSelections).where(inArray(hostedDraftSelections.draftId, draftIds)) : [];
  const draftBy = new Map(drafts.map((d) => [d.id, d]));
  for (const p of picks) {
    // Label the trade's pick moves with the round, year and original team now that the row is known.
    for (const t of trades) for (const m of t.picks) if (m.pick === p.id) { m.round = p.round; m.year = p.season; m.originalName = names.get(p.originalFranchiseId) ?? null; }
    const d: any = p.usedByDraftId ? draftBy.get(p.usedByDraftId) : null;
    if (!d) { out.set(p.id, { ref: null, name: null, owner: null, at: null, inferred: false, note: `The ${p.season} draft has not used this pick yet`, status: "pending" }); continue; }
    const teams = (d.draftOrder as string[] ?? []).length;
    let sel: any = null;
    for (let pn = (p.round - 1) * teams + 1; pn <= p.round * teams && teams; pn++) {
      if (franchiseForDraftPick(pn, d) !== p.originalFranchiseId) continue;
      sel = sels.find((s) => s.draftId === d.id && s.pickNo === pn) ?? null;
      break;
    }
    if (!sel) { out.set(p.id, { ref: null, name: null, owner: null, at: null, inferred: false, note: "The draft shows no selection for this pick", status: "missing" }); continue; }
    out.set(p.id, { ref: refOf(String(sel.playerId)), name: null, owner: String(sel.franchiseId), at: new Date(sel.createdAt).toISOString(), inferred: false, note: null, status: "certain" });
  }
  return out;
}

// ── Commissioner pick answers ───────────────────────────────────────────────

/** The league's pick answers (kind "trade_pickfix", season 0): pick identity to the player it became, or unused. */
export async function loadPickOverrides(db: HostedDb, leagueId: string): Promise<Record<string, PickOverride>> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return {};
  const r = rowsOf(await db.execute(sql`select data from hosted_season_history where league_id = ${leagueId} and kind = ${PICK_FIX_KIND} and season = ${PICK_FIX_SEASON}`));
  const picks = r[0]?.data?.picks;
  return picks && typeof picks === "object" ? picks : {};
}

/** DB time now and the pick-answer stamp (the trade_pickfix row's imported_at, "" when none), in one query. */
export async function pickFixStamp(db: HostedDb, leagueId: string): Promise<{ dbNow: string; stamp: string }> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return { dbNow: new Date().toISOString(), stamp: "" };
  const r = rowsOf(await db.execute(sql`select now()::text as db_now, coalesce((select imported_at::text from hosted_season_history
    where league_id = ${leagueId} and kind = ${PICK_FIX_KIND} and season = ${PICK_FIX_SEASON}), '') as stamp`));
  return { dbNow: String(r[0]?.db_now), stamp: String(r[0]?.stamp ?? "") };
}

/** A pick answer must show at once: drop the cached history and the running builds, the warm build and the stored decision. */
function forgetForPickFix(leagueId: string): void {
  forgetLeagueRead(TRADE_HISTORY_READ, leagueId);
  warmBuilds.delete(leagueId);
  forgetStoredDecision(leagueId);
}

/** Set (or with null, clear) one pick's answer. One jsonb write, so two commissioners saving at once both land. */
export async function savePickOverride(db: HostedDb, leagueId: string, pick: string, o: PickOverride | null): Promise<void> {
  if (!o) {
    await db.execute(sql`update hosted_season_history set data = data #- array['picks', ${pick}]::text[], imported_at = now()
      where league_id = ${leagueId} and kind = ${PICK_FIX_KIND} and season = ${PICK_FIX_SEASON}`);
    forgetForPickFix(leagueId);
    return;
  }
  const val = JSON.stringify(o);
  await db.execute(sql`insert into hosted_season_history (league_id, season, kind, source, data)
    values (${leagueId}, ${PICK_FIX_SEASON}, ${PICK_FIX_KIND}, 'fanranked', jsonb_build_object('v', 1, 'picks', jsonb_build_object(${pick}::text, ${val}::jsonb)))
    on conflict (league_id, season, kind) do update set
      data = jsonb_set(hosted_season_history.data || jsonb_build_object('picks', coalesce(hosted_season_history.data->'picks', '{}'::jsonb)), array['picks', ${pick}]::text[], ${val}::jsonb),
      imported_at = now()`);
  // The commissioner's next read must show the answer, not the build from before it (nor its stored summary,
  // whose pickFix stamp no longer matches).
  forgetForPickFix(leagueId);
}

// ── The Team Log as Value to the Team ─────────────────────

/** A Team Log season is read when it covers the season (a finished one), or runs to within two days of today. */
function logCovers(row: TeamLogSeason, w: SeasonWindow): boolean {
  if (row.source === "native") return (row.coverage ?? 0) >= 0.95;
  if (row.complete) return true;
  if (!row.cursor || !row.holds?.length) return false;
  const lag = (Date.parse(`${w.end}T00:00:00Z`) - Date.parse(`${row.cursor}T00:00:00Z`)) / 86_400_000;
  return lag <= 2;
}

/**
 * What a player earned for a team on the days it started him, from the Team Log's holds and the season's
 * per-stat rates. A hold only partly inside [from, to) counts that share of its active days, the league's scoring
 * days only (scoredSpan: a head-to-head season's days after its last matchup never count). A season the log
 * does not cover, or priced before the rates existed, answers null (the walker then estimates it).
 */
function teamValueFrom(logs: Map<number, TeamLogSeason>, windows: Map<number, SeasonWindow>, rows: Map<number, TradeValuesRow>, priceKey: (ref: string) => string | null) {
  const idx = new Map<number, { row: TeamLogSeason; player: Map<string, number>; owner: Map<string, number>; segs: Map<number, LogSeg[]>; holds: Map<number, LogHold[]> } | null>();
  const indexOf = (season: number) => {
    if (idx.has(season)) return idx.get(season)!;
    const row = logs.get(season), w = windows.get(season);
    let out = null;
    if (row && w && logCovers(row, w)) {
      const segs = new Map<number, LogSeg[]>(), holds = new Map<number, LogHold[]>();
      for (const sg of row.segs) if (sg[4] === "a") (segs.get(sg[0]) ?? segs.set(sg[0], []).get(sg[0])!).push(sg);
      for (const h of row.holds ?? []) (holds.get(h[0]) ?? holds.set(h[0], []).get(h[0])!).push(h);
      out = { row, player: new Map(row.players.map((p, i) => [p.ref, i])), owner: new Map(row.owners.map((o, i) => [o, i])), segs, holds };
    }
    idx.set(season, out);
    return out;
  };
  return (ref: string, owner: string, season: number, from: string, to: string | null): TeamPart | null => {
    const x = indexOf(season);
    const priced = rows.get(season);
    if (!x || !priced?.lin) return null;
    const pi = x.player.get(ref), oi = x.owner.get(owner);
    const none: TeamPart = { amount: 0, line: {}, days: 0, side: pi != null ? x.row.players[pi].side : "H" };
    if (pi == null || oi == null) return none;
    const side = x.row.players[pi].side;
    const lin = priced.lin[side];
    if (!lin) return null;
    const [lo, hi] = scoredSpan(x.row);
    const a = Math.max(lo, dayIndex(x.row.window.start, from.slice(0, 10)));
    const b = Math.min(hi, to ? dayIndex(x.row.window.start, to.slice(0, 10)) - 1 : Number.MAX_SAFE_INTEGER);
    const line: Record<string, number> = {};
    let days = 0;
    for (const h of x.holds.get(pi) ?? []) {
      if (h[1] !== oi || h[3] < a || h[2] > b || !h[4]) continue;
      let inRange = 0;
      for (const sg of x.segs.get(pi) ?? []) {
        if (sg[1] !== oi) continue;
        const lo = Math.max(sg[2], h[2], a), hi = Math.min(sg[3], h[3], b);
        if (hi >= lo) inRange += hi - lo + 1;
      }
      if (!inRange) continue;
      const k = inRange / h[4];
      for (const [stat, v] of Object.entries(h[5])) line[stat] = (line[stat] ?? 0) + v * k;
      days += inRange;
    }
    const key = priceKey(ref);
    const fullPt = key ? priced.pt?.[key] ?? 0 : 0;
    const floored = key && priced.lin.clamped?.includes(key) ? { fullDollars: priced.dollars[key] ?? 0 } : null;
    return { amount: days ? partDollars(lin, side, line, fullPt, floored) : 0, line, days, side };
  };
}

// ── Assembly ────────────────────────────────────────────────────────────────

/**
 * Build it now. `persist: false` for read-only runs (nothing stored). `onStage` hears the seasons left to price as
 * they are priced, then "walking" for the trades. `onSaved` hears what the stored summary's save answered, or null
 * when nothing was saved (persist off, or the stamp or the save failed).
 */
export async function buildTradeHistory(db: HostedDb, league: any, opts: {
  persist?: boolean; rebuild?: boolean; onStage?: (stage: BuildStage, toPrice: number) => void; onSaved?: (result: SaveResult | null) => void;
} = {}): Promise<TradeHistoryData> {
  const persist = opts.persist !== false;
  const rebuild = !!opts.rebuild;
  const nowMs = clockNow();
  const today = isoDay(nowMs);
  // The stored summary's stamps are read before the inputs they describe, so a write during the build makes the
  // stored row unusable, never usable but wrong. A failed stamp only skips the save.
  const start = persist ? await pickFixStamp(db, league.id).catch((e) => { console.warn(`[trade-history] summary stamp ${league.id}:`, e?.message ?? e); return null; }) : null;
  const franchises = await teamNamesOf(db, league.id);
  const fNames = new Map<string, string>(franchises.map((f) => [String(f.id), String(f.name)]));

  // Stints, and the imported ledger with the same fingerprint.
  const st = await leagueStints(db, league, { nowMs, persist, force: rebuild });
  let ledger: LedgerRow | null = null;
  const last = st.importedSeasons[st.importedSeasons.length - 1];
  if (last != null && (await tableExists(db, SEASON_HISTORY_TABLE))) {
    const r = rowsOf(await db.execute(sql`select data from hosted_season_history where league_id = ${league.id} and kind = ${TRADE_LEDGER_KIND} and season = ${last}`));
    const d = r[0]?.data as LedgerRow | undefined;
    if (!rebuild && d && d.v === TRADE_LEDGER_VERSION && d.fp === st.fp) ledger = d;
    if (!ledger) {
      const sources = st.sources ?? (await loadHistorySeasons(db, league.id));
      ledger = await buildLedger(db, sources, st.replay, st.fp);
      if (persist) await db.execute(sql`delete from hosted_season_history where league_id = ${league.id} and kind = ${TRADE_LEDGER_KIND} and season <> ${last}`);
      if (persist) await db.execute(sql`insert into hosted_season_history (league_id, season, kind, source, data)
        values (${league.id}, ${last}, ${TRADE_LEDGER_KIND}, 'fanranked', ${JSON.stringify(ledger)}::jsonb)
        on conflict (league_id, season, kind) do update set data = excluded.data, source = 'fanranked', imported_at = now()`);
    }
  }

  // Native player ids to refs: the ref the import matched, else "p:<id>" (the same rule mergeNativeStints uses).
  const refById = new Map<string, string>();
  for (const [ref, id] of Object.entries(st.replay.playerIds)) if (!refById.has(id)) refById.set(id, ref);
  const refOf = (playerId: string) => refById.get(playerId) ?? `p:${playerId}`;
  const native = await nativeTrades(db, league.id, refOf, fNames).catch((e) => { console.warn("[trade-history] native trades:", e); return { trades: [] as WalkTrade[], pickIds: [] as string[] }; });
  const trades = [...(ledger?.trades ?? []), ...native.trades];

  // Owners: franchises by today's name; unlinked teams by their last name.
  const owners = new Map<string, OwnerView>();
  for (const f of franchises) owners.set(String(f.id), { id: String(f.id), name: String(f.name), franchiseId: String(f.id), logoUrl: franchiseLogo(league.settings, String(f.id)), names: [] });
  for (const [id, o] of Object.entries(st.replay.owners)) {
    const names = o.names.map((n) => ({ season: n.season, name: n.name })).sort((a, b) => a.season - b.season);
    const cur = owners.get(id);
    if (cur) cur.names = names;
    else owners.set(id, { id, name: names[names.length - 1]?.name ?? id, franchiseId: o.franchiseId, logoUrl: null, names });
  }

  // Picks: imported from the drafts, native from the draft rows, then the commissioner's answers over both.
  const picks = new Map<string, PickResult>();
  const pickMeta = new Map<string, PickMeta>();
  const drafts = ledger?.drafts ?? {};
  for (const [pick, r] of resolveLeaguePicks(pickHolders(trades, st.replay.draftAt), drafts, last ?? null, st.replay.draftAt)) {
    const { meta, ...res } = r;
    picks.set(pick, res);
    pickMeta.set(pick, meta);
  }
  for (const [k, v] of await nativePicks(db, league.id, native.pickIds, refOf, fNames, native.trades).catch(() => new Map<string, PickResult>())) picks.set(k, v);
  const overrides = await loadPickOverrides(db, league.id).catch(() => ({} as Record<string, PickOverride>));
  const pickInferred = new Map<string, PickResult>();
  for (const [pick, o] of Object.entries(overrides)) {
    const base = picks.get(pick);
    if (!base || !o) continue;
    const meta = pickMeta.get(pick);
    pickInferred.set(pick, base);
    picks.set(pick, applyPickOverride(base, o, meta?.holder ?? base.owner, meta ? st.replay.draftAt[meta.year] ?? `${meta.year}-03-15T00:00:00.000Z` : null, refOf));
  }

  // Price keys: stored for imported refs; FanRanked-only players resolved now.
  const priceKeys: Record<string, string | null> = { ...(ledger?.priceKeys ?? {}) };
  const nativeRefs = new Set<string>();
  for (const t of native.trades) for (const p of t.players) if (!(p.ref in priceKeys)) nativeRefs.add(p.ref);
  for (const p of picks.values()) if (p.ref && !(p.ref in priceKeys)) nativeRefs.add(p.ref);
  const nativeNames: Record<string, string> = {};
  if (nativeRefs.size) {
    const ids = Array.from(nativeRefs).map((r) => (r.startsWith("p:") ? r.slice(2) : st.replay.playerIds[r] ?? null)).filter(Boolean) as string[];
    const rows = ids.length ? rowsOf(await db.execute(sql`select id, name, positions from players where id in (${sql.join(ids.map((x) => sql`${x}`), sql`, `)})`)) : [];
    const meta = new Map(rows.map((x) => [String(x.id), x]));
    const refs: TradedPlayerRef[] = Array.from(nativeRefs).map((ref) => {
      const id = ref.startsWith("p:") ? ref.slice(2) : st.replay.playerIds[ref] ?? null;
      const m: any = id ? meta.get(id) : null;
      if (m?.name) nativeNames[ref] = String(m.name);
      return { ref, playerId: id, name: String(m?.name ?? ""), position: Array.isArray(m?.positions) ? m.positions.join(",") : null, seasons: [Number(today.slice(0, 4))] };
    });
    for (const [ref, k] of await resolvePriceKeys(db, refs)) priceKeys[ref] = k?.key ?? null;
  }
  for (const p of picks.values()) if (p.ref && !p.name) p.name = nativeNames[p.ref] ?? st.replay.names[p.ref] ?? null;

  // Seasons from the first trade to now, priced.
  const firstSeason = trades.length ? Math.min(...trades.map((t) => Number(t.at.slice(0, 4)))) : Number(today.slice(0, 4));
  const current = Number(today.slice(0, 4));
  const seasons: number[] = [];
  for (let y = firstSeason; y <= current; y++) seasons.push(y);
  let left = new Set<number>();
  const table = await tradeValueTable(db, league, seasons, {
    nowMs, persist, force: rebuild,
    onPlan: (s) => { left = new Set(s); opts.onStage?.(s.length ? "pricing" : "walking", s.length); },
    onPriced: (y) => { if (left.delete(y)) opts.onStage?.(left.size ? "pricing" : "walking", left.size); },
  });
  opts.onStage?.("walking", 0);
  const windows = new Map<number, SeasonWindow>();
  for (const y of seasons) { const w = windowAsOf(await windowFor(db, y), today); if (w && table.seasons.has(y)) windows.set(y, w); }
  const currentStart = (await windowFor(db, current)).start;
  const dollars = (ref: string, season: number) => {
    const key = priceKeys[ref] ?? (ref.startsWith("p:") ? ref.slice(2) : null);
    if (!key) return null;
    const row = table.seasons.get(season);
    if (!row) return null;
    return row.dollars[key] ?? 0;
  };
  const playerName = (ref: string) => st.replay.names[ref] ?? nativeNames[ref] ?? (ref.startsWith("p:") ? "Player" : ref);
  const logs = await loadTeamLogs(db, league.id).catch((e) => { console.warn("[trade-history] team log:", e); return new Map<number, TeamLogSeason>(); });
  // In a season the Team Log covers, who held whom (flip and drop timing, Who Held Them) comes from the real rosters.
  const covered: CoveredSeason[] = [];
  for (const [y, row] of logs) { const w = windows.get(y); if (w && logCovers(row, w)) covered.push({ row, through: row.complete ? row.window.end : row.cursor ?? row.window.start }); }
  const stints = stintsByRef(coalesceStints(overlayTeamLog(st.stints, covered)));
  const teamLog = new Map<number, { source: "yahoo" | "native"; verified: boolean; matched: string | null }>();
  for (const [y, row] of logs) {
    const w = windows.get(y);
    if (!w || !logCovers(row, w) || !table.seasons.get(y)?.lin) continue;
    const c = row.checksum;
    teamLog.set(y, { source: row.source, verified: logVerified(c), matched: c && c.cats ? `${c.matchedCats} of ${c.cats} categories in ${c.teamWeeks} team-weeks` : null });
  }
  const teamValue = teamValueFrom(logs, windows, table.seasons, (ref) => priceKeys[ref] ?? (ref.startsWith("p:") ? ref.slice(2) : null));
  const walker = makeWalker({ trades, stints, windows, dollars, picks, playerName, today, teamValue });
  const valueCache = new Map<string, TradeValue | null>();
  const pricing = new Map<number, NonNullable<TradeValuesRow["settings"]>>();
  for (const [y, row] of table.seasons) if (row.settings) pricing.set(y, row.settings);
  const d: TradeHistoryData = {
    pricing, teamLog,
    leagueId: league.id, today, budget: table.budget, budgetText: budgetNote(table.budget), seasons: Array.from(windows.keys()).sort((a, b) => a - b), windows,
    trades: walker.trades, owners, stints, picks, pickMeta, pickInferred, overrides, drafts, draftAt: st.replay.draftAt, playerName,
    playerIdOf: (ref) => (ref.startsWith("p:") ? ref.slice(2) : st.replay.playerIds[ref] ?? null),
    value: (id) => { if (!valueCache.has(id)) valueCache.set(id, walker.value(id)); return valueCache.get(id)!; },
    gaps: st.replay.gaps.length, unmatched: ledger?.unmatched ?? [],
  };
  // Store the summary payload. st.fp and table.hash are this build's own history
  // fingerprint and pricing hash, so only the prices stamp costs a query, read after pricing.
  let saved = null as SaveResult | null;
  if (start) {
    try {
      const summary = summaryOf(d);
      const inputs: TradeSummaryInputs = {
        code: summaryCode(), history: st.fp, pickFix: start.stamp, season: Number(league.seasonYear),
        pricing: table.hash, prices: await tradeValuesStamp(db, league.id),
      };
      saved = await saveTradeSummary(db, league.id, { meta: { v: TRADE_SUMMARY_VERSION, inputs, startedAt: start.dbNow,
        repriceAt: repriceAt(table.seasons.values(), { missing: table.missing.includes(current), start: currentStart }, nowMs), trades: summary.trades.length }, summary });
    } catch (e: any) { console.warn(`[trade-history] summary save ${league.id}:`, e?.message ?? e); }
  }
  opts.onSaved?.(saved);
  forgetStoredDecision(league.id);
  return d;
}

// ── Build slots and progress ─────────────────────────

let activeBuilds = 0;
const buildQueue: (() => void)[] = [];
const buildProgress = new Map<string, { token: object; p: BuildProgress }>();
const buildFailures = new Map<string, number>();
const MAX_FAILURES = 1_000;

async function acquireBuildSlot(): Promise<void> {
  if (activeBuilds < TRADE_HISTORY_BUILD_SLOTS) { activeBuilds++; return; }
  await new Promise<void>((resolve) => buildQueue.push(resolve));
}

/** Hand the slot to the next build in line, else free it. */
function releaseBuildSlot(): void {
  const next = buildQueue.shift();
  if (next) next(); else activeBuilds--;
}

/**
 * Run a build in a slot (first come, first served), reporting its progress and recording a failure. Every trade
 * history build goes through it, so a deploy's burst of cold reads prices at most TRADE_HISTORY_BUILD_SLOTS
 * leagues at once and the rest wait their turn.
 */
export async function withBuildSlot<T>(leagueId: string, run: (onStage: (stage: BuildStage, toPrice: number) => void) => Promise<T>): Promise<T> {
  const token = {};
  const set = (stage: BuildStage, toPrice: number) => { buildProgress.set(leagueId, { token, p: { stage, toPrice } }); };
  set("waiting", 0);
  await acquireBuildSlot();
  try {
    set("reading", 0);
    const out = await run(set);
    buildFailures.delete(leagueId);
    return out;
  } catch (e) {
    buildFailures.delete(leagueId);
    buildFailures.set(leagueId, Date.now());
    while (buildFailures.size > MAX_FAILURES) buildFailures.delete(buildFailures.keys().next().value as string);
    throw e;
  } finally {
    releaseBuildSlot();
    if (buildProgress.get(leagueId)?.token === token) buildProgress.delete(leagueId);
  }
}

/** Where the league's build is now, or null when none runs. */
export function tradeHistoryProgress(leagueId: string): BuildProgress | null { return buildProgress.get(leagueId)?.p ?? null; }
/** Date.now() of the league's last failed build; a successful build clears it. */
export function tradeHistoryFailedAt(leagueId: string): number | null { return buildFailures.get(leagueId) ?? null; }
export function activeTradeHistoryBuilds(): number { return activeBuilds; }
export function queuedTradeHistoryBuilds(): number { return buildQueue.length; }
/** The 202 body while the league's trade history builds: the message names the seasons only while they are priced. */
export function buildingAnswer(leagueId: string): BuildingAnswer { return { building: true, message: buildingMessage(tradeHistoryProgress(leagueId)) }; }

/** Test hook. */
export function _resetTradeHistoryBuilds(): void {
  activeBuilds = 0; buildQueue.length = 0; buildProgress.clear(); buildFailures.clear(); warmBuilds.clear(); storedDecisions.clear(); storedReads.clear();
}

/** How long a built trade history may still be shown while a newer one builds (history speed pass, Oct 13 2026). */
export const TRADE_HISTORY_KEEP_MS = 7 * 24 * 3_600_000;

/**
 * The league's trade history, cached until a league write; `rebuild` reprices every season and replays the import
 * again. After the first build, a write, a new day or an expired hour answers at once with the last build while
 * the next one runs; `onStale` says so, and the payload then carries `refreshing`. `onMiss` says this read waits
 * for a build. Every build runs in a slot (withBuildSlot).
 */
export function tradeHistory(db: HostedDb, league: any, opts: { rebuild?: boolean; onStale?: () => void; onMiss?: () => void } = {}): Promise<TradeHistoryData> {
  const day = isoDay(clockNow());
  return cachedLeagueRead(TRADE_HISTORY_READ, league.id, [day], { ttlMs: 60 * 60_000, sample: league.visibility === "sample", force: opts.rebuild, keepLastMs: TRADE_HISTORY_KEEP_MS, onStale: opts.onStale, onMiss: opts.onMiss },
    () => {
      // A warm build of this league already running serves this read too (a viewer is here, so it is kept), unless
      // a league write landed since it began or it began on another UTC day (its `today` would be yesterday's,
      // cached under today's key).
      const w = warmBuilds.get(league.id);
      if (w && !opts.rebuild && w.leagueV === leagueVersion(league.id) && w.day === day) return w.p;
      return withBuildSlot(league.id, (onStage) => buildTradeHistory(db, league, { rebuild: opts.rebuild, onStage }));
    });
}

// ── Warm builds ──────────────────────────────────────

/** Running warm builds: the league version and the UTC day each began on, the two things a joining read must match. */
const warmBuilds = new Map<string, { p: Promise<TradeHistoryData>; leagueV: number; day: string }>();

/**
 * A warm job build: stored, never kept in memory unless a reader joins it. It bypasses the read cache on purpose:
 * kept values are large, and the warm job builds leagues nobody may be viewing. `build` is a test seam.
 *
 * It rejects when the build ran but its summary was not stored (the stamp or the save failed), so the warm job
 * backs off instead of rebuilding the league every tick. A reader that joined it still gets the history.
 */
export async function warmBuild(db: HostedDb, league: any, opts: { build?: typeof buildTradeHistory } = {}): Promise<void> {
  const build = opts.build ?? buildTradeHistory;
  let saved = null as SaveResult | null;
  const p = withBuildSlot(league.id, (onStage) => build(db, league, { onStage, onSaved: (r) => { saved = r; } }));
  const entry = { p, leagueV: leagueVersion(league.id), day: isoDay(clockNow()) };
  warmBuilds.set(league.id, entry);
  try { await p; } finally { if (warmBuilds.get(league.id) === entry) warmBuilds.delete(league.id); }
  // "older": a build that started later stored its own, so the league is current all the same.
  if (saved !== "saved" && saved !== "unchanged" && saved !== "older") throw new Error(`the summary was not stored (${saved ?? "the stamp or the save failed"})`);
}

// ── The stored summary's read path ───────────────────

export type TradeSummaryPayload = ReturnType<typeof tradeSummary>;
const SUMMARIES = new WeakMap<TradeHistoryData, TradeSummaryPayload>();

/** tradeSummary(d), computed once per build. Callers never mutate it. */
export function summaryOf(d: TradeHistoryData): TradeSummaryPayload {
  let s = SUMMARIES.get(d);
  if (!s) { s = tradeSummary(d); SUMMARIES.set(d, s); }
  return s;
}

/** The inputs a stored summary built now would carry, read in sequence. */
export async function currentSummaryInputs(db: HostedDb, league: any): Promise<TradeSummaryInputs> {
  return {
    code: summaryCode(),
    history: (await historyFingerprint(db, league.id)).fp,
    pickFix: (await pickFixStamp(db, league.id)).stamp,
    season: Number(league.seasonYear),
    pricing: await leaguePricingHash(db, league),
    prices: await tradeValuesStamp(db, league.id),
  };
}

const STORED_DECISION_MS = 60_000;
const MAX_STORED_DECISIONS = 20;
/** Whether the league's stored summary may be served, for a minute: a burst of cold polls checks the inputs once. */
const storedDecisions = new Map<string, { stored: StoredTradeSummary<TradeSummaryPayload> | null; at: number }>();
/** Stored-decision reads in flight, per league. Forgetting the decision marks them stale, so none memoizes or serves what it read. */
const storedReads = new Map<string, Set<{ stale: boolean }>>();

/** A pick answer, a league write or a finished build: drop the league's stored decision (every league's without an id), including the ones being read now. */
function forgetStoredDecision(leagueId: string | null): void {
  if (leagueId) storedDecisions.delete(leagueId); else storedDecisions.clear();
  for (const [id, reads] of storedReads) if (!leagueId || id === leagueId) for (const r of reads) r.stale = true;
}
onLeagueBump(forgetStoredDecision);

/**
 * The league's stored summary when every input it was built from still holds; null otherwise, or on a DB error
 * (unmemoized). A read the decision was forgotten during answers null unmemoized too: it may have taken its
 * stamps before the write, so the next read decides again.
 */
async function storedFor(db: HostedDb, league: any, now: () => number): Promise<StoredTradeSummary<TradeSummaryPayload> | null> {
  const id = String(league.id);
  const memo = storedDecisions.get(id);
  if (memo && now() - memo.at < STORED_DECISION_MS) return memo.stored;
  const read = { stale: false };
  const reads = storedReads.get(id) ?? new Set<{ stale: boolean }>();
  reads.add(read);
  storedReads.set(id, reads);
  try {
    let stored: StoredTradeSummary<TradeSummaryPayload> | null = null;
    const meta = await loadTradeSummaryMeta(db, id);
    if (meta) {
      const cur = await currentSummaryInputs(db, league);
      // The loaded rows are checked again: a build may have replaced them since the meta read.
      const s = changedInputs(meta.inputs, cur).length ? null : await loadTradeSummary<TradeSummaryPayload>(db, id);
      if (s && !changedInputs(s.meta.inputs, cur).length) stored = s;
      else noteCache("stored-unusable trade-summary");
    }
    if (read.stale) return null;
    storedDecisions.delete(id);
    storedDecisions.set(id, { stored, at: now() });
    while (storedDecisions.size > MAX_STORED_DECISIONS) storedDecisions.delete(storedDecisions.keys().next().value as string);
    return stored;
  } catch (e: any) {
    console.warn(`[trade-history] stored summary ${id}:`, e?.message ?? e);
    return null;
  } finally {
    reads.delete(read);
    if (!reads.size && storedReads.get(id) === reads) storedReads.delete(id);
  }
}

/** Each traded player's positions and club today, by player id, for the desktop's trade cards. Read beside the summary, never stored in it. */
export async function tradedPlayers(db: HostedDb, summary: TradeSummaryPayload): Promise<Record<string, { pos: string | null; team: string | null }>> {
  const ids = Array.from(new Set(summary.trades.flatMap((t) => t.sides.flatMap((s) => s.assets.map((a) => a.playerId))).filter((x): x is string => !!x)));
  if (!ids.length) return {};
  const rows = await db.select({ id: players.id, positions: players.positions, team: players.team }).from(players).where(inArray(players.id, ids));
  return Object.fromEntries(rows.map((r) => [r.id, { pos: posList(r.positions).join("/") || null, team: r.team ?? null }]));
}

export type TradeSummaryRead =
  | { kind: "ready"; summary: TradeSummaryPayload; refreshing: boolean; from: "memory" | "stored" }
  | { kind: "building"; building: BuildingAnswer };

/**
 * The League History summary. In memory (a hit, a stale answer or the kept build) it answers as before. A cold
 * read answers at once with the stored summary, marked refreshing, while the build runs; without a usable one it
 * waits up to `waitMs` for the build, then answers building. A stored answer is never served as fresh and never
 * enters the read cache: the client keeps polling and swaps to the memory answer when the build lands. After a
 * failed build, and while nothing in memory would answer, the stored summary is served without starting another
 * build on every poll (KEPT_RETRY_MS).
 */
export async function readTradeSummary(db: HostedDb, league: any, opts: { waitMs?: number; history?: typeof tradeHistory; now?: () => number } = {}): Promise<TradeSummaryRead> {
  const now = opts.now ?? Date.now;
  const history = opts.history ?? tradeHistory;
  const id = String(league.id);
  const stored = (s: StoredTradeSummary<TradeSummaryPayload>): TradeSummaryRead => { noteCache("stored trade-summary"); return { kind: "ready", summary: s.summary, refreshing: true, from: "stored" }; };
  const failedAt = tradeHistoryFailedAt(id);
  if (failedAt != null && now() - failedAt < KEPT_RETRY_MS && keptReadAt(TRADE_HISTORY_READ, id) == null) {
    const s = await storedFor(db, league, now);
    if (s) return stored(s);
  }
  let refreshing = false as boolean, cold = false as boolean;
  const live = history(db, league, { onStale: () => { refreshing = true; }, onMiss: () => { cold = true; } });
  if (!cold) return { kind: "ready", summary: summaryOf(await live), refreshing, from: "memory" };
  // Handled from here on: a build failing while the stored decision is read is not an unhandled rejection, and
  // within() below still sees it. When the stored summary answers, withBuildSlot records the failure.
  live.catch(() => {});
  const s = await storedFor(db, league, now);
  if (s) return stored(s);
  const d = await within(live, opts.waitMs ?? TRADE_HISTORY_WAIT_MS);
  if (d) return { kind: "ready", summary: summaryOf(d), refreshing: false, from: "memory" };
  return { kind: "building", building: buildingAnswer(id) };
}

/** Resolve within `ms`, else null (the build keeps going and lands in the cache). */
export async function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: any;
  const t = new Promise<null>((res) => { timer = setTimeout(() => res(null), ms); });
  try { return await Promise.race([p, t]); } finally { clearTimeout(timer); }
}

/** The trade history within TRADE_HISTORY_WAIT_MS, or null; `refreshing` is true when the answer is the last build while
 *  a newer one runs. Moved from the website's trade history routes so the app reads it the same way.
 */
export async function loadHistory(db: HostedDb, league: any): Promise<{ d: TradeHistoryData | null; refreshing: boolean }> {
  let refreshing = false;
  const d = await within(tradeHistory(db, league, { onStale: () => { refreshing = true; } }), TRADE_HISTORY_WAIT_MS);
  return { d, refreshing };
}

export type TradeReport = NonNullable<ReturnType<typeof tradeReport>>;
/** One trade's report as the website's route and the app read it: a bad id, a build still running (202), a trade the
 *  history does not have (404), or the report. A FanRanked trade can be named by its hosted_trades id alone (the ledger
 *  and the Trades panel know that one). A trade made since the last build is not in it yet: building, not missing. */
export type TradeReportAnswer =
  | { kind: "bad_id" }
  | { kind: "building"; building: BuildingAnswer }
  | { kind: "missing" }
  | { kind: "ready"; report: TradeReport; refreshing: boolean };
/** A report's trade id from a path: a history id as it stands, or a hosted_trades id as its native history id; null if neither. */
export function reportTradeId(raw: string): string | null {
  const id = /^[0-9a-f-]{36}$/.test(raw) ? nativeTradeId(raw) : raw;
  return isTradeId(id) ? id : null;
}
export async function tradeReportFor(db: HostedDb, league: any, rawId: string): Promise<TradeReportAnswer> {
  const tradeId = reportTradeId(String(rawId ?? ""));
  if (!tradeId) return { kind: "bad_id" };
  const { d, refreshing } = await loadHistory(db, league);
  if (!d) return { kind: "building", building: buildingAnswer(league.id) };
  const report = tradeReport(d, tradeId);
  if (!report) return refreshing ? { kind: "building", building: buildingAnswer(league.id) } : { kind: "missing" };
  return { kind: "ready", report, refreshing };
}

// ── Payloads ────────────────────────────────────────────────────────────────

const ownerOut = (d: TradeHistoryData, id: string, season?: number) => {
  const o = d.owners.get(id);
  const then = season != null ? o?.names.filter((n) => n.season === season).map((n) => n.name)[0] : undefined;
  return { id, name: o?.name ?? id, franchiseId: o?.franchiseId ?? null, logoUrl: o?.logoUrl ?? null, nameThen: then ?? null };
};

/** One trade's report. */
export function tradeReport(d: TradeHistoryData, id: string) {
  const t = d.trades.find((x) => x.id === id);
  if (!t) return null;
  const v = d.value(id)!;
  const season = Number(t.at.slice(0, 4));
  const owners = Array.from(new Set([...t.players.flatMap((m) => [m.from, m.to]), ...t.picks.flatMap((m) => [m.from, m.to]), ...t.other.flatMap((m) => [m.from, m.to])]));
  const sides = owners.map((owner) => ({
    ...ownerOut(d, owner, season), nameThen: t.names[owner] ?? ownerOut(d, owner, season).nameThen,
    players: t.players.filter((m) => m.to === owner).map((m) => ({ ref: m.ref, name: d.playerName(m.ref), playerId: d.playerIdOf(m.ref), from: m.from })),
    picks: t.picks.filter((m) => m.to === owner).map((m) => { const r = d.picks.get(m.pick); return { pick: m.pick, round: m.round, year: m.year, originalName: m.originalName, status: pickStatus(r), player: r?.ref ? { ref: r.ref, name: r.name, playerId: d.playerIdOf(r.ref), inferred: r.inferred, at: r.at } : null, note: r?.note ?? null }; }),
    other: t.other.filter((m) => m.to === owner),
    // The same assets the League History card shows, so the report opens on that card.
    assets: sideAssets(d, t, v, owner),
  }));
  // Who held each player after the trade.
  const refs = new Set<string>(t.players.map((m) => m.ref));
  for (const m of t.picks) { const r = d.picks.get(m.pick); if (r?.ref) refs.add(r.ref); }
  const holders = Array.from(refs).map((ref) => ({
    ref, name: d.playerName(ref),
    stints: (d.stints.get(ref) ?? []).filter((s) => !s.to || s.to > t.at).map((s) => ({ owner: s.owner, ownerName: ownerOut(d, s.owner).name, from: s.from < t.at ? t.at : s.from, to: s.to, out: s.out, gap: s.gap ?? null })),
  }));
  const pace = (total: number) => (v.seasonDays > 0 ? Math.round((total / v.seasonDays) * FULL_SEASON_DAYS * 10) / 10 : null);
  return {
    id, source: t.source, at: t.at, date: fmtDate(t.at), season, today: d.today,
    sides,
    owners: Object.fromEntries(Array.from(d.owners.values()).map((o) => [o.id, { name: o.name, franchiseId: o.franchiseId }])),
    budget: d.budget, budgetText: d.budgetText,
    seasons: d.seasons.filter((y) => y >= season), windows: Object.fromEntries(Array.from(d.windows).filter(([y]) => y >= season)),
    pricingBySeason: Object.fromEntries(Array.from(d.pricing).filter(([y]) => y >= season)),
    accuracy: v.accuracy,
    teamLog: Object.fromEntries(Array.from(d.teamLog).filter(([y]) => y >= season)),
    total: v.total, team: v.team, trees: v.trees, markers: v.markers,
    nets: { total: tradeNets(v, t, "total"), team: tradeNets(v, t, "team") },
    early: v.early ? { ...v.early, pace: { total: Object.fromEntries(v.total.map((s) => [s.owner, pace(s.total)])), team: Object.fromEntries(v.team.map((s) => [s.owner, pace(s.total)])) } } : null,
    seasonDays: v.seasonDays,
    holders,
  };
}

/** A pick's status, for results built before statuses existed: a note without a player is missing, with one a guess. */
const pickStatus = (r: PickResult | undefined): PickStatus => r?.status ?? (!r ? "missing" : r.ref ? (r.note ? "guess" : "certain") : "missing");

/** What one side received, asset by asset, with each asset's dollars in both modes (the League History trade cards
 *  and the top of the trade report). `back` is the part of a player's `team` dollars (or a drafted pick's) that came
 *  back when he was traded on, so a card can show his own earnings apart from the return. `noStats`
 *  marks a player or drafted pick with no season priced at all (never matched to MLB stats), so it reads as that
 *  rather than as $0.0. `flippedOn` dates a pick this side traded away before its draft: its `team` dollars are then
 *  what came back for it, whatever its own draft holds.
 */
function sideAssets(d: TradeHistoryData, t: WalkTrade, v: TradeValue, owner: string) {
  const mine = (sides: TradeValue["team"]) => sides.find((s) => s.owner === owner)?.rows ?? [];
  const sum = (sides: TradeValue["team"], keep: (r: TradeValue["team"][number]["rows"][number]) => boolean = () => true) => {
    const m = new Map<string, number>();
    for (const r of mine(sides)) if (keep(r)) m.set(r.asset, (m.get(r.asset) ?? 0) + r.total);
    return m;
  };
  const team = sum(v.team), total = sum(v.total), back = sum(v.team, (r) => r.kind === "return");
  const noStats = (key: string) => mine(v.total).some((r) => r.asset === key && !!r.unpriced?.length && !Object.keys(r.bySeason).length);
  const r1 = (x: number | undefined) => Math.round((x ?? 0) * 10) / 10;
  const flippedOn = (key: string) => mine(v.team).find((r) => r.asset === key && r.kind === "pick")?.flippedOn ?? null;
  return [
    ...t.players.filter((m) => m.to === owner).map((m) => ({ key: `p:${m.ref}`, kind: "player" as const, from: m.from, pick: null, status: null, name: d.playerName(m.ref), playerId: d.playerIdOf(m.ref), round: null, became: null, note: null, team: r1(team.get(`p:${m.ref}`)), total: r1(total.get(`p:${m.ref}`)), back: r1(back.get(`p:${m.ref}`)), noStats: noStats(`p:${m.ref}`), flippedOn: null })),
    ...t.picks.filter((m) => m.to === owner).map((m) => {
      const r = d.picks.get(m.pick);
      const status = pickStatus(r);
      return { key: `k:${m.pick}`, kind: "pick" as const, from: m.from, pick: m.pick, status, name: `${m.year ? `${m.year} ` : ""}Round ${m.round} Pick`, playerId: null, round: m.round, became: r?.ref ? { name: r.name, guess: status === "guess" } : null, note: r?.ref ? null : r?.note ?? null, team: r1(team.get(`k:${m.pick}`)), total: r1(total.get(`k:${m.pick}`)), back: r1(back.get(`k:${m.pick}`)), noStats: !!r?.ref && noStats(`k:${m.pick}`), flippedOn: flippedOn(`k:${m.pick}`) };
    }),
  ];
}

/** FAAB, cash or cap space a side got: listed on the card, never priced. */
const sideMoney = (t: WalkTrade, owner: string) => t.other.filter((m) => m.to === owner).map((m) => ({ kind: m.kind, amount: m.amount, year: m.year ?? null }));

const PICK_REASONS = new Set(accuracyReasons(new Set(["guess", "missing"])));

/** Every trade with both nets, and each team's lifetime balance: the League History tab. */
export function tradeSummary(d: TradeHistoryData) {
  const trades = d.trades.map((t) => {
    const v = d.value(t.id)!;
    const season = Number(t.at.slice(0, 4));
    const owners = Array.from(new Set([...t.players.flatMap((m) => [m.from, m.to]), ...t.picks.flatMap((m) => [m.from, m.to]), ...t.other.flatMap((m) => [m.from, m.to])]));
    // A pick whose draft is still to come counts nothing yet, so the trade is not judged won or lost until then.
    const pending = t.picks.filter((m) => pickStatus(d.picks.get(m.pick)) === "pending").length;
    return {
      id: t.id, at: t.at, season, source: t.source, early: v.early?.text ?? null, pending, accuracy: v.accuracy.kind,
      // Leave Out Draft Picks: the tag once the picks' own reasons are set aside.
      accuracyNoPicks: v.accuracy.reasons.some((r) => !PICK_REASONS.has(r)) ? "estimated" as const : "exact" as const,
      sides: owners.map((o) => ({ owner: o, nameThen: t.names[o] ?? null, gets: [...t.players.filter((m) => m.to === o).map((m) => d.playerName(m.ref)), ...t.picks.filter((m) => m.to === o).map((m) => `${m.year ? `${m.year} ` : ""}Rd ${m.round}`)], assets: sideAssets(d, t, v, o), other: sideMoney(t, o) })),
      team: tradeNets(v, t, "team"), total: tradeNets(v, t, "total"), own: tradeNets(v, t, "own"),
    };
  });
  const teams = new Map<string, { owner: string; trades: number; team: number; total: number; won: number; lost: number }>();
  for (const t of trades) for (const line of t.team) {
    const x = teams.get(line.owner) ?? { owner: line.owner, trades: 0, team: 0, total: 0, won: 0, lost: 0 };
    x.trades++; x.team += balanceLines(t, false).find((l) => l.owner === line.owner)?.net ?? 0; x.total += t.total.find((l) => l.owner === line.owner)?.net ?? 0;
    if (!t.early && !t.pending) { const verdict = tradeVerdict(line.net); if (verdict === "won") x.won++; else if (verdict === "lost") x.lost++; }
    teams.set(line.owner, x);
  }
  return {
    today: d.today, budgetText: d.budgetText, seasons: Array.from(new Set(trades.map((t) => t.season))).sort((a, b) => b - a),
    owners: Object.fromEntries(Array.from(d.owners.values()).map((o) => [o.id, { name: o.name, franchiseId: o.franchiseId, logoUrl: o.logoUrl }])),
    ownSettings: Array.from(d.pricing.values()).some((p) => p.own),
    trades, teams: Array.from(teams.values()).map((x) => ({ ...x, team: Math.round(x.team * 10) / 10, total: Math.round(x.total * 10) / 10 })).sort((a, b) => b.team - a.team),
    unmatched: d.unmatched.length, gaps: d.gaps,
  };
}

// ── Picks that need a look ────────────────────────────────

export interface PickAnswer { ref: string; name: string; playerId: string | null; year: number; pickNo: number; by: string; why: string }

/**
 * The commissioner's review list: every imported pick read as a guess or not found (and every one already
 * answered, so it can be changed), each with its likely answers first: the player the inference chose, the
 * player at the original team's slot, and what the holder and the original team took in that round, in the
 * pick's year and the next. `only` returns that one pick whatever its status (the Fix link on a card).
 */
export function pickReview(d: TradeHistoryData, only?: string) {
  const name = (o: string) => ownerOut(d, o).name;
  const out = [];
  for (const [pick, meta] of d.pickMeta) {
    if (only && pick !== only) continue;
    const cur = d.picks.get(pick);
    const status = pickStatus(cur);
    if (!only && status !== "guess" && status !== "missing" && status !== "confirmed") continue;
    const answers: PickAnswer[] = [];
    const add = (row: DraftRow | null | undefined, year: number, why: string) => {
      if (!row || answers.some((a) => a.ref === row[3])) return;
      answers.push({ ref: row[3], name: row[4], playerId: d.playerIdOf(row[3]), year, pickNo: row[1], by: name(row[2]), why });
    };
    const inferred = d.pickInferred.get(pick) ?? cur;
    for (const y of [meta.year, meta.year + 1]) {
      const rows = d.drafts[y];
      if (!rows?.length) continue;
      const inRound = rows.filter((r) => r[0] === meta.round);
      if (inferred?.ref) add(inRound.find((r) => r[3] === inferred.ref), y, `${siteName()}'s best guess`);
      const o = draftOrder(rows);
      add(o ? slotPick(rows, o, meta.round, meta.original) : null, y, `At ${name(meta.original)}'s slot in the ${y} draft`);
      for (const r of inRound.filter((x) => x[2] === meta.holder)) add(r, y, `${name(meta.holder)}'s round ${meta.round} pick in ${y}`);
      for (const r of inRound.filter((x) => x[2] === meta.original)) add(r, y, `${name(meta.original)}'s round ${meta.round} pick in ${y}`);
    }
    const trades = d.trades.filter((t) => t.picks.some((m) => m.pick === pick)).map((t) => {
      const m = t.picks.find((x) => x.pick === pick)!;
      return { id: t.id, at: t.at, date: fmtDate(t.at), from: t.names[m.from] ?? name(m.from), to: t.names[m.to] ?? name(m.to) };
    });
    const first = d.trades.find((t) => t.picks.some((m) => m.pick === pick))?.picks.find((m) => m.pick === pick);
    const o = d.overrides[pick];
    out.push({
      pick, year: meta.year, round: meta.round, status,
      label: `${meta.year} Round ${meta.round} Pick${first?.originalName ? ` (${first.originalName})` : ` (${name(meta.original)})`}`,
      holder: name(meta.holder), original: name(meta.original),
      current: { name: cur?.name ?? null, note: cur?.note ?? null, unused: !!o?.unused },
      answers, trades,
    });
  }
  return out.sort((a, b) => (a.status === "confirmed" ? 1 : 0) - (b.status === "confirmed" ? 1 : 0) || b.trades.length - a.trades.length || a.year - b.year || a.round - b.round);
}
