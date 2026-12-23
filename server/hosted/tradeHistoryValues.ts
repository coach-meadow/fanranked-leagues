/**
 * Trade history, stage 1: what every player earned in every
 * season a league has history for, in the league's own auction dollars.
 *
 * - The lines are every MLB season line in player_component_seasons, not only
 *   the players our universe knows: a retired player is keyed "mlb:<MLBAM id>"
 *   and named from the register (player_id_map), so the pricing pool of 2015
 *   is 2015's real player pool and a traded veteran gets a real price.
 * - The prices run through the league's Player Values engine (playerValues.ts
 *   configFor + priceLines: its categories or point weights, roster shape and
 *   team count) with the league's own auction budget in place of the $260
 *   default when it has one.
 * - Each season is stored once in hosted_season_history (kind "trade_values").
 *   A row is final (never repriced) only when the season ended more than three
 *   days ago and every QS game log was read; any other row, the current season
 *   or a past season priced while statsapi failed, is repriced once it ages out
 *   (rowIsFresh). A settings change reprices everything (the pricing hash).
 * - Each imported season is priced as it was played: its own
 *   categories, format and team count from its standings row, over today's
 *   roster slots and budget. Seasons played here use the league's settings.
 */
import { sql } from "drizzle-orm";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { configFor, priceLines } from "./playerValues";
import { seasonShare, type StatLine } from "./frankPricing";
import { VALUE_GATE } from "./frankValues";
import { getQualityStartsReport, fetchQsMap } from "../lib/qualityStarts";
import { routeTwoWayId, twoWayFor } from "../lib/twoWayPlayers";
import { SEASON_HISTORY_TABLE } from "../../shared/models/hostedSeasonHistory";
import {
  TRADE_VALUES_KIND, TRADE_VALUES_VERSION, resolveAuctionBudget, pricingHash, rowIsFresh, seasonIsFinal, seasonWindow, windowFromGameDays, seasonsToPrice,
  matchHistoryPlayers, seasonLeague, fitLinear, LIN_FEATURES, type LinearRates, type LeagueBudget, type MatchCandidate, type MatchResult, type SeasonPlan, type SeasonSettings, type SeasonWindow, type TradeValuesRow, type UnmatchedRef,
} from "../../shared/hosted/tradeHistoryPricing";
import { rowsOf } from "./rows";

const todayIso = (nowMs = Date.now()) => new Date(nowMs).toISOString().slice(0, 10);

// ── Season windows ──────────────────────────────────────────────────────────

let windowsCache: { at: number; map: Map<number, SeasonWindow> } | null = null;

/** Opening Day to the last regular-season game for every season the schedule table has, cached six hours. */
export async function scheduleWindows(db: HostedDb): Promise<Map<number, SeasonWindow>> {
  if (windowsCache && Date.now() - windowsCache.at < 6 * 3_600_000) return windowsCache.map;
  const map = new Map<number, SeasonWindow>();
  try {
    const r = rowsOf(await db.execute(sql`select season, to_char(game_date, 'YYYY-MM-DD') d, count(*)::int n from mlb_games where game_type = 'R' group by season, game_date`));
    const by = new Map<number, { date: string; games: number }[]>();
    for (const x of r) { const l = by.get(Number(x.season)) ?? []; l.push({ date: String(x.d), games: Number(x.n) }); by.set(Number(x.season), l); }
    for (const [season, days] of by) { const w = windowFromGameDays(season, days); if (w) map.set(season, w); }
  } catch (err) { console.warn("[trade-values] schedule windows:", err); }
  windowsCache = { at: Date.now(), map };
  return map;
}

export async function windowFor(db: HostedDb, season: number): Promise<SeasonWindow> {
  return seasonWindow(season, (await scheduleWindows(db)).get(season) ?? null);
}

// ── Budget ──────────────────────────────────────────────────────────────────

/**
 * The league's auction budget: its newest auction draft (hosted_drafts.auction, migration 0067), else settings, else $260.
 * A MiLB (reserve) auction's budget is its own, so it never stands in for the league's.
 */
export async function leagueBudget(db: HostedDb, league: any): Promise<LeagueBudget> {
  let drafts: unknown[] = [];
  try {
    const r = rowsOf(await db.execute(sql`select auction from hosted_drafts where league_id = ${league.id} and format = 'auction' and type <> 'reserve' order by created_at desc limit 3`));
    drafts = r.map((x) => (x.auction as any)?.budget);
  } catch { /* no auction columns yet */ }
  return resolveAuctionBudget(league.settings, drafts);
}

// ── Lines ───────────────────────────────────────────────────────────────────

export interface UniverseLines {
  hitters: StatLine[];
  pitchers: StatLine[];
  names: Map<string, string>;
  /** The league scores QS and some starters' game logs could not be read: those starters carry 0 QS, so the season is not final. */
  qsIncomplete?: boolean;
}

/** Price key for a register player: his FanRanked id (routed to the right twin for a two-way player) or "mlb:<id>". */
export function priceKey(internalId: string | null | undefined, mlbamId: number, side: "hitter" | "pitcher"): string {
  return internalId ? routeTwoWayId(String(internalId), side) ?? String(internalId) : `mlb:${mlbamId}`;
}

/**
 * Every MLB line of a season, gated like the Player Values page (30 PA, 10 IP), keyed by price key. QS come
 * from game logs only when the league scores them: the season cache for the current season, a one-off fetch
 * for a past one (it is stored with the prices, so it runs once). A starter whose game log could not be read
 * marks the lines `qsIncomplete`, so the season is stored as not final and priced again once that row ages
 * out (rowIsFresh), like the current season.
 */
export async function loadUniverseLines(db: HostedDb, season: number, opts: { qs: boolean; current: boolean }): Promise<UniverseLines> {
  const r = rowsOf(await db.execute(sql`
    select s.mlbam_id, s.player_type, s.games, s.games_started, s.pa, s.ab, s.ip,
           s.hits, s.doubles, s.triples, s.hr, s.runs, s.rbi, s.sb, s.cs, s.bb, s.so, s.hbp,
           s.so_pitched, s.bb_allowed, s.er, s.hits_allowed, s.wins, s.losses, s.saves, s.holds,
           m.internal_player_id, coalesce(p.name, trim(concat(m.name_first, ' ', m.name_last))) as name, p.positions
    from player_component_seasons s
    left join player_id_map m on m.mlbam_id = s.mlbam_id
    left join players p on p.id = m.internal_player_id
    where s.season = ${season} and s.level = 'MLB' and s.source = 'statsapi'`));
  let qsMap = new Map<number, { total: number }>();
  let qsIncomplete = false;
  if (opts.qs) {
    const starters = r.filter((x) => x.player_type === "pitcher" && Number(x.games_started || 0) > 0 && Number(x.ip || 0) >= VALUE_GATE.ip).map((x) => Number(x.mlbam_id));
    try {
      const got = opts.current ? await getQualityStartsReport(season, starters) : await fetchQsMap(season, starters);
      qsMap = got.map;
      qsIncomplete = got.failed.length > 0;
      if (qsIncomplete) console.warn(`[trade-values] ${season} QS: ${got.failed.length} of ${starters.length} starters unread; the season stays open`);
    } catch (err) {
      qsIncomplete = true;
      console.warn(`[trade-values] ${season} QS:`, err);
    }
  }
  const hitters: StatLine[] = [], pitchers: StatLine[] = [];
  const names = new Map<string, string>();
  const n = (v: any) => (v == null ? null : Number(v));
  for (const x of r) {
    const side = x.player_type === "pitcher" ? "pitcher" : "hitter";
    const key = priceKey(x.internal_player_id, Number(x.mlbam_id), side);
    const name = String(x.name ?? "").trim() || key;
    if (side === "hitter") {
      const pa = Number(x.pa || 0), ab = Number(x.ab || 0);
      if (pa < VALUE_GATE.pa) continue;
      const hits = Number(x.hits || 0), dbl = Number(x.doubles || 0), tpl = Number(x.triples || 0), hr = Number(x.hr || 0), bb = Number(x.bb || 0), hbp = Number(x.hbp || 0);
      const tb = hits + dbl + 2 * tpl + 3 * hr;
      hitters.push({ playerId: key, name, positions: x.positions ?? [], stats: {
        games: n(x.games), pa, ab, hits, doubles: dbl, triples: tpl, singles: hits - dbl - tpl - hr, hr, runs: n(x.runs), rbi: n(x.rbi), sb: n(x.sb), cs: n(x.cs),
        nsb: Number(x.sb || 0) - Number(x.cs || 0), bb, so: n(x.so), hbp, tb,
        avg: ab ? hits / ab : null, obp: pa ? (hits + bb + hbp) / pa : null, slg: ab ? tb / ab : null, ops: ab && pa ? tb / ab + (hits + bb + hbp) / pa : null,
      } });
    } else {
      const ip = Number(x.ip || 0);
      if (ip < VALUE_GATE.ip) continue;
      const er = Number(x.er || 0), bbA = Number(x.bb_allowed || 0), hA = Number(x.hits_allowed || 0);
      pitchers.push({ playerId: key, name, positions: x.positions ?? [], stats: {
        games: n(x.games), ip, so: n(x.so_pitched), wins: n(x.wins), losses: n(x.losses), saves: n(x.saves), holds: n(x.holds),
        svhld: Number(x.saves || 0) + Number(x.holds || 0), er, bb: bbA, h: hA, qs: qsMap.get(Number(x.mlbam_id))?.total ?? 0,
        era: ip ? (er / ip) * 9 : null, whip: ip ? (bbA + hA) / ip : null, k9: ip ? (Number(x.so_pitched || 0) / ip) * 9 : null,
      } });
    }
    if (key.startsWith("mlb:")) names.set(key, name);
  }
  return { hitters, pitchers, names, qsIncomplete };
}

/**
 * One season's dollars per price key. A key with lines on both sides (a pitcher who batted in an NL park, a
 * position player who mopped up) keeps the side he mostly played.
 */
export function priceSeason(lines: UniverseLines, cfg: ReturnType<typeof configFor>, h2h: boolean): Record<string, number> {
  return priceSeasonFull(lines, cfg, h2h).dollars;
}

/**
 * The season's dollars, plus the same pricing as a rate per stat for each side, read back
 * from every priced line (fitLinear), and each kept key's playing time: what the Team Log needs to price the
 * days a player was started.
 */
export function priceSeasonFull(lines: UniverseLines, cfg: ReturnType<typeof configFor>, h2h: boolean): { dollars: Record<string, number>; lin: LinearRates; pt: Record<string, number> } {
  const P = "#P";
  const priced = priceLines({ hitters: lines.hitters, pitchers: lines.pitchers.map((l) => ({ ...l, playerId: l.playerId + P })) }, cfg, { h2h });
  const lin: LinearRates = {};
  // priceLines floors a season for missed time or at a share of one roster slot; the rates are read from the lines above it.
  const clampedIds = new Set<string>();
  const byId = (list: StatLine[], suffix: string, _type: "hitter" | "pitcher") => list.map((l) => {
    const v = priced.get(l.playerId + suffix);
    const y = v?.dollars;
    if (v?.floored) clampedIds.add(l.playerId + suffix);
    return { id: l.playerId + suffix, x: Object.fromEntries(Object.entries(l.stats).map(([k, v]) => [k, Number(v ?? 0)])), y };
  }).filter((r): r is { id: string; x: Record<string, number>; y: number } => r.y != null && Number.isFinite(r.y) && !clampedIds.has(r.id));
  lin.H = fitLinear(byId(lines.hitters, "", "hitter"), LIN_FEATURES.H) ?? undefined;
  lin.P = fitLinear(byId(lines.pitchers, P, "pitcher"), LIN_FEATURES.P) ?? undefined;
  const hShare = new Map(lines.hitters.map((l) => [l.playerId, seasonShare("hitter", l.stats as any).share]));
  const pShare = new Map(lines.pitchers.map((l) => [l.playerId, seasonShare("pitcher", l.stats as any).share]));
  const out: Record<string, number> = {};
  for (const [id, v] of priced) {
    const pitch = id.endsWith(P);
    const key = pitch ? id.slice(0, -P.length) : id;
    const mine = pitch ? pShare.get(key) ?? 0 : hShare.get(key) ?? 0;
    const other = pitch ? hShare.get(key) : pShare.get(key);
    if (other != null && other > mine) continue;
    if (other != null && other === mine && !pitch) continue;
    out[key] = v.dollars;
  }
  const pt: Record<string, number> = {};
  for (const l of lines.hitters) if (out[l.playerId] != null && !(pitchKept(l.playerId))) pt[l.playerId] = Number(l.stats.pa ?? 0);
  for (const l of lines.pitchers) if (out[l.playerId] != null && pitchKept(l.playerId)) pt[l.playerId] = Math.round(Number(l.stats.ip ?? 0) * 3);
  const clamped = Object.keys(pt).filter((k) => clampedIds.has(pitchKept(k) ? k + P : k));
  if (clamped.length) lin.clamped = clamped;
  return { dollars: out, lin, pt };
  function pitchKept(key: string) { return pitchedMore(hShare.get(key), pShare.get(key)); }
}

/** Whether a key's playing time and rates read from his pitcher side (priceSeasonFull's `pt`): he pitched more of the
 *  season than he batted, by seasonShare. */
export function pitchedMore(h: number | undefined, p: number | undefined): boolean { return p != null && (h == null || p > h); }

// ── The table ───────────────────────────────────────────────────────────────

export interface TradeValueTable {
  budget: LeagueBudget;
  hash: string;
  seasons: Map<number, TradeValuesRow>;
  /** Seasons with no lines at all (before MLB data starts, or before Opening Day). */
  missing: number[];
}

function pricingFor(league: any, budget: LeagueBudget) {
  const cfg = { ...configFor(league), budget: budget.budget };
  const fmt = String(league.settings?.scoring?.format ?? league.settings?.game?.format ?? "");
  const h2h = fmt.startsWith("h2h");
  const qs = cfg.mode === "points" ? Number((cfg.pointsWeights as any)?.pitchers?.qs ?? 0) !== 0 : cfg.pitcherCats.includes("qs");
  return { cfg, h2h, qs, hash: pricingHash({ cfg: cfg as any, budget: budget.budget, h2h }) };
}

/** Each imported season's categories, format and team count, from its standings row (not the ones FanRanked wrote). */
export async function importedSeasonSettings(db: HostedDb, leagueId: string): Promise<Map<number, SeasonSettings>> {
  const out = new Map<number, SeasonSettings>();
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return out;
  const r = rowsOf(await db.execute(sql`select season, data->'categories' cats, data->>'format' fmt, data->>'teams' teams, jsonb_array_length(coalesce(data->'rows', '[]'::jsonb)) nrows
    from hosted_season_history where league_id = ${leagueId} and kind = 'standings' and source <> 'fanranked'`));
  for (const x of r) {
    const teams = Number(x.teams) || Number(x.nrows) || null;
    out.set(Number(x.season), { categories: Array.isArray(x.cats) ? x.cats.map(String) : null, format: x.fmt ? String(x.fmt) : null, teams });
  }
  return out;
}

const inflight = new Map<string, Promise<TradeValuesRow | null>>();

/**
 * The league's dollar table for `seasons`: stored rows when fresh, else priced now and stored (unless
 * `persist` is false, for read-only runs). A season the lines do not reach is listed in `missing`.
 *
 * Two passes with one result: the plan (which seasons are served as stored, past this year, or priced now) and
 * then the pricing, so a caller learns how many seasons it waits on (`onPlan`) before the first one is priced,
 * and each one as it settles (`onPriced`).
 */
export async function tradeValueTable(db: HostedDb, league: any, seasons: number[], opts: {
  nowMs?: number; persist?: boolean; force?: boolean;
  /** Called once, before any pricing job, with seasonsToPrice(plan, today); also with []. */
  onPlan?: (seasons: number[]) => void;
  /** Called after each non-fresh, non-future season's job settles (a row or null). */
  onPriced?: (season: number) => void;
} = {}): Promise<TradeValueTable> {
  const nowMs = opts.nowMs ?? Date.now();
  const today = todayIso(nowMs);
  const budget = await leagueBudget(db, league);
  const p = pricingFor(league, budget);
  const on = await tableExists(db, SEASON_HISTORY_TABLE);
  const own = on ? await importedSeasonSettings(db, league.id).catch(() => new Map<number, SeasonSettings>()) : new Map<number, SeasonSettings>();
  const stored = new Map<number, TradeValuesRow>();
  if (on && seasons.length) {
    const r = rowsOf(await db.execute(sql`select season, data from hosted_season_history where league_id = ${league.id} and kind = ${TRADE_VALUES_KIND}`));
    for (const x of r) stored.set(Number(x.season), x.data as TradeValuesRow);
  }
  const out: TradeValueTable = { budget, hash: p.hash, seasons: new Map(), missing: [] };
  const currentMlb = new Date(nowMs).getUTCFullYear();
  // The plan: what each season needs. windowFor is cached six hours, so the job body's own call below is a cache hit.
  const plan: (SeasonPlan & { have?: TradeValuesRow; sl?: any; ps?: ReturnType<typeof pricingFor> })[] = [];
  for (const season of Array.from(new Set(seasons)).sort((a, b) => a - b)) {
    if (season > currentMlb) { plan.push({ season, fresh: false, future: true, start: null }); continue; }
    const have = stored.get(season);
    const sl = seasonLeague(league, own.get(season));
    const ps = sl === league ? p : pricingFor(sl, budget);
    const fresh = !opts.force && rowIsFresh(have, ps.hash, nowMs);
    plan.push({ season, fresh, future: false, start: fresh ? null : (await windowFor(db, season)).start, have, sl, ps });
  }
  opts.onPlan?.(seasonsToPrice(plan, today));
  for (const step of plan) {
    const season = step.season;
    if (step.future) { out.missing.push(season); continue; }
    if (step.fresh) { out.seasons.set(season, step.have!); continue; }
    const sl = step.sl, ps = step.ps!;
    const key = `${league.id}|${season}|${ps.hash}`;
    let job = inflight.get(key);
    if (!job) {
      job = (async () => {
        const window = await windowFor(db, season);
        const lines = await loadUniverseLines(db, season, { qs: ps.qs, current: season === currentMlb });
        if (!lines.hitters.length && !lines.pitchers.length) return null;
        const row: TradeValuesRow = {
          v: TRADE_VALUES_VERSION, hash: ps.hash, budget: budget.budget, budgetSource: budget.source, computedAt: new Date(nowMs).toISOString(),
          // A season priced with unread QS is never final: a later build reads them again and reprices it.
          final: seasonIsFinal(window, today) && !lines.qsIncomplete, window, ...priceSeasonFull(lines, ps.cfg, ps.h2h), names: Object.fromEntries(lines.names),
          settings: { teams: ps.cfg.teams, categories: ps.cfg.mode === "points" ? 0 : ps.cfg.hitterCats.length + ps.cfg.pitcherCats.length, points: ps.cfg.mode === "points", own: sl !== league },
        };
        if (on && opts.persist !== false) {
          await db.execute(sql`insert into hosted_season_history (league_id, season, kind, source, data)
            values (${league.id}, ${season}, ${TRADE_VALUES_KIND}, 'fanranked', ${JSON.stringify(row)}::jsonb)
            on conflict (league_id, season, kind) do update set data = excluded.data, source = 'fanranked', imported_at = now()`);
        }
        return row;
      })();
      inflight.set(key, job);
      job.then(() => inflight.delete(key), () => inflight.delete(key));
    }
    const row = await job;
    if (row) out.seasons.set(season, row); else out.missing.push(season);
    opts.onPriced?.(season);
  }
  return out;
}

/** The league's own pricing hash now (settings and auction budget): the stored summary compares it. Equals tradeValueTable(...).hash. */
export async function leaguePricingHash(db: HostedDb, league: any): Promise<string> {
  return pricingFor(league, await leagueBudget(db, league)).hash;
}

/** "count:max(imported_at)" over the league's trade_values rows; "" without the table. A reprice changes it. */
export async function tradeValuesStamp(db: HostedDb, leagueId: string): Promise<string> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return "";
  const r = rowsOf(await db.execute(sql`select count(*)::text || ':' || coalesce(max(imported_at)::text, '') s from hosted_season_history where league_id = ${leagueId} and kind = ${TRADE_VALUES_KIND}`));
  return String(r[0]?.s ?? "");
}

// ── Matching traded players we have no id for ───────────────────────────────

let candidatesCache: { at: number; list: MatchCandidate[]; internal: Map<string, string | null> } | null = null;

/** Every register player with an MLB line since 2008: his price key, register name and playing time by season and side. */
export async function registerCandidates(db: HostedDb): Promise<MatchCandidate[]> {
  if (candidatesCache && Date.now() - candidatesCache.at < 6 * 3_600_000) return candidatesCache.list;
  const r = rowsOf(await db.execute(sql`
    select m.mlbam_id, m.name_first, m.name_last, m.internal_player_id, s.season, s.player_type, coalesce(s.pa, 0) pa, coalesce(s.ip, 0) ip
    from player_component_seasons s join player_id_map m on m.mlbam_id = s.mlbam_id
    where s.level = 'MLB' and s.source = 'statsapi'`));
  const by = new Map<number, MatchCandidate>();
  for (const x of r) {
    const id = Number(x.mlbam_id);
    let c = by.get(id);
    if (!c) { c = { key: x.internal_player_id ? String(x.internal_player_id) : `mlb:${id}`, first: x.name_first ?? null, last: x.name_last ?? null, seasons: {} }; by.set(id, c); }
    const s = (c.seasons[Number(x.season)] ??= {});
    if (x.player_type === "pitcher") s.P = Number(x.ip); else s.H = Number(x.pa);
  }
  const list = Array.from(by.values());
  candidatesCache = { at: Date.now(), list, internal: new Map() };
  return list;
}

/** Match traded players without a FanRanked id to MLB's register (no player rows are created). */
export async function matchUnmatched(db: HostedDb, refs: UnmatchedRef[]): Promise<Map<string, MatchResult | null>> {
  if (!refs.length) return new Map();
  const matched = matchHistoryPlayers(refs, await registerCandidates(db));
  // A match on a FanRanked player keeps his id, routed to the twin the position names for a two-way player.
  for (const r of refs) {
    const m = matched.get(r.ref);
    if (m && !m.key.startsWith("mlb:")) {
      const side = /\b(SP|RP|P)\b/i.test(String(r.position ?? "")) && !/\b(C|1B|2B|3B|SS|OF|UTIL|DH)\b/i.test(String(r.position ?? "")) ? "pitcher" : "hitter";
      matched.set(r.ref, { ...m, key: routeTwoWayId(m.key, side) ?? m.key });
    }
  }
  return matched;
}

const twoWayTwin = (id: string) => !!twoWayFor(id);

export interface TradedPlayerRef extends UnmatchedRef { playerId: string | null }

/**
 * The price key of every traded player: his FanRanked id when it reaches MLB's register (or is a two-way
 * twin), else a name match. A FanRanked id without a register row (a player added by hand) goes through the
 * name match too, so Carlos Martínez 2018 still gets his line.
 */
export async function resolvePriceKeys(db: HostedDb, refs: TradedPlayerRef[]): Promise<Map<string, (MatchResult & { via: "id" | "match" }) | null>> {
  const out = new Map<string, (MatchResult & { via: "id" | "match" }) | null>();
  const ids = Array.from(new Set(refs.map((r) => r.playerId).filter((x): x is string => !!x)));
  const mapped = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const r = rowsOf(await db.execute(sql`select internal_player_id from player_id_map where internal_player_id in (${sql.join(chunk.map((x) => sql`${x}`), sql`, `)})`));
    for (const x of r) mapped.add(String(x.internal_player_id));
  }
  const toMatch: UnmatchedRef[] = [];
  for (const r of refs) {
    if (r.playerId && (mapped.has(r.playerId) || twoWayTwin(r.playerId))) out.set(r.ref, { key: r.playerId, how: "name", via: "id" });
    else toMatch.push(r);
  }
  const m = await matchUnmatched(db, toMatch);
  for (const r of toMatch) { const hit = m.get(r.ref); out.set(r.ref, hit ? { ...hit, via: "match" } : null); }
  return out;
}
