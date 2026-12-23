/**
 * Trade history, stage 1: the pure half of pricing every
 * season a league has history for. What a player earned in a season is the
 * league's own auction dollars for his real line; this module holds the parts
 * that need no database: season windows (Opening Day to the last day, for
 * prorating a season by days on a roster), the league's budget, name matching
 * for traded players the import could not tie to a FanRanked player, and the
 * shape of the stored table (hosted_season_history kind "trade_values").
 */

import { STANDARD_AUCTION_BUDGET } from "./auction";
import { resolveSalaryCap } from "./keeperSalaryCap";

/** hosted_season_history.kind for the per-season dollar table (varchar 16). */
export const TRADE_VALUES_KIND = "trade_values";
/** Bump when the stored shape or the pricing changes: rows with another version are recomputed. 2: each season's own settings. 3: per-stat rates. 5: rate stats at full weight. */
export const TRADE_VALUES_VERSION = 5;

// ── Season windows ──────────────────────────────────────────────────────────

export interface SeasonWindow { season: number; start: string; end: string }

/** Regular seasons before the schedule table starts (2015): the main Opening Day, not an overseas opener. */
const KNOWN_WINDOWS: Record<number, [string, string]> = {
  2008: ["2008-03-31", "2008-09-28"], 2009: ["2009-04-05", "2009-10-04"], 2010: ["2010-04-04", "2010-10-03"],
  2011: ["2011-03-31", "2011-09-28"], 2012: ["2012-04-04", "2012-10-03"], 2013: ["2013-03-31", "2013-09-29"],
  2014: ["2014-03-30", "2014-09-28"],
};

/** A season's window from its game dates: the first day with a full slate (an overseas opener is two games) to the last game. */
export function windowFromGameDays(season: number, days: { date: string; games: number }[]): SeasonWindow | null {
  const sorted = days.filter((d) => d.date && d.games > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (!sorted.length) return null;
  const opener = sorted.find((d) => d.games >= 4) ?? sorted[0];
  return { season, start: opener.date, end: sorted[sorted.length - 1].date };
}

/** The window for a season: the schedule's when it has one, a known one before 2015, else late March to late September. */
export function seasonWindow(season: number, fromSchedule?: SeasonWindow | null): SeasonWindow {
  if (fromSchedule) return fromSchedule;
  const k = KNOWN_WINDOWS[season];
  if (k) return { season, start: k[0], end: k[1] };
  return { season, start: `${season}-03-28`, end: `${season}-09-29` };
}

const DAY = 86_400_000;
const dayMs = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Days in [start, end], both inclusive. */
export function daysInclusive(start: string, end: string): number {
  return Math.max(0, Math.round((dayMs(end) - dayMs(start)) / DAY) + 1);
}

/**
 * The window as it stands on `today`: a season in progress runs to today, so its dollars (earned to date)
 * are spread over the days played so far. Null before Opening Day.
 */
export function windowAsOf(w: SeasonWindow, today: string): SeasonWindow | null {
  if (today < w.start) return null;
  return today < w.end ? { ...w, end: today } : w;
}

/**
 * The share of a season a hold covers: days held inside the window over the window's days. A hold is
 * [from, to): `to` is the day he left (null = still there), so a player traded on July 1 counts for the
 * old team through June 30.
 */
export function heldShare(w: SeasonWindow, from: string, to: string | null): number {
  const total = daysInclusive(w.start, w.end);
  if (!total) return 0;
  const a = Math.max(dayMs(w.start), dayMs(from));
  const lastHeld = to == null ? dayMs(w.end) : dayMs(to) - DAY;
  const b = Math.min(dayMs(w.end), lastHeld);
  if (b < a) return 0;
  return (Math.round((b - a) / DAY) + 1) / total;
}

// ── Each season's own settings ────────────────────────────

/**
 * What an imported season was played under, from its standings row: its scoring categories, its format and
 * its team count. Roster slots and the budget are not stored per season, so they stay today's.
 */
export interface SeasonSettings { categories: string[] | null; format: string | null; teams: number | null }

/**
 * The league as it stood in a season, for pricing: that season's categories, format and team count over
 * today's settings. Nothing to override (a season played here) returns the league itself.
 */
export function seasonLeague<L extends { teamCount?: number | null; settings?: any }>(league: L, s: SeasonSettings | null | undefined): L {
  if (!s) return league;
  const cats = Array.isArray(s.categories) ? s.categories.filter((c) => typeof c === "string" && c.trim()) : [];
  const teams = Number(s.teams);
  if (!cats.length && !s.format && !(teams >= 2)) return league;
  const settings = league.settings ?? {};
  const scoring = { ...(settings.scoring ?? {}) };
  if (cats.length) scoring.categories = cats;
  if (s.format) scoring.format = s.format;
  return { ...league, teamCount: teams >= 2 ? teams : league.teamCount, settings: { ...settings, scoring } };
}

// ── Budget ──────────────────────────────────────────────────────────────────

export type BudgetSource = "auction_draft" | "espn_import" | "settings" | "salary_cap" | "default";
export interface LeagueBudget { budget: number; source: BudgetSource }

const okBudget = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n >= 1 && n <= 100_000 ? n : null; };

/**
 * The league's auction budget per team: its newest auction draft's, then the budget its settings save, then its team
 * salary cap, then a budget an import carried in, else the $260 standard. `draftBudgets` is newest first.
 *
 * The salary cap: a league that keeps
 * players for a salary under a cap and saved no auction budget (a snake draft) pays its salaries in cap dollars, so its
 * player values price on the cap, the same scale an auction falls back to (auction.ts resolveAuctionSettings).
 */
export function resolveAuctionBudget(settings: any, draftBudgets: unknown[] = []): LeagueBudget {
  for (const b of draftBudgets) { const n = okBudget(b); if (n) return { budget: n, source: "auction_draft" }; }
  const s = settings ?? {};
  const set = okBudget(s.draft?.auction?.budget) ?? okBudget(s.auction?.budget) ?? okBudget(s.draft?.budget);
  if (set) return { budget: set, source: "settings" };
  const cap = resolveSalaryCap(s);
  const capBudget = cap.enabled ? okBudget(cap.amount) : null;
  if (capBudget) return { budget: capBudget, source: "salary_cap" };
  const espn = okBudget(s.espnDraft?.auctionBudget);
  if (espn) return { budget: espn, source: "espn_import" };
  return { budget: STANDARD_AUCTION_BUDGET, source: "default" };
}

export function budgetNote(b: LeagueBudget): string {
  switch (b.source) {
    case "auction_draft": return `$${b.budget} budget from the league's auction draft`;
    case "settings": return `$${b.budget} budget from the league's settings`;
    case "salary_cap": return `$${b.budget} budget from the league's salary cap`;
    case "espn_import": return `$${b.budget} budget from the league's ESPN settings`;
    default: return `$${b.budget} budget, the standard (the league has no auction budget set)`;
  }
}

/** A stable fingerprint of what the prices depend on, so a settings change reprices every season. */
export function pricingHash(parts: { cfg: Record<string, unknown>; budget: number; h2h: boolean }): string {
  const json = JSON.stringify({ v: TRADE_VALUES_VERSION, b: parts.budget, h: parts.h2h, c: sortKeys(parts.cfg) });
  let h = 5381;
  for (let i = 0; i < json.length; i++) h = ((h << 5) + h + json.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
function sortKeys(v: any): any {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}

// ── Stored table ────────────────────────────────────────────────────────────

/** hosted_season_history.data for kind "trade_values": one season's dollars for every priced player. */
export interface TradeValuesRow {
  v: number;
  hash: string;
  budget: number;
  budgetSource: BudgetSource;
  computedAt: string;
  /**
   * True only when the season ended more than three days ago (seasonIsFinal) and every quality-start game log
   * was read. A final row is never repriced. Any other row, the current season or a past season priced while
   * statsapi failed, is repriced once it ages out (rowIsFresh): a past season is fixed only when this is true.
   */
  final: boolean;
  window: SeasonWindow;
  /** Price key (a FanRanked player id, or "mlb:<MLBAM id>" for a player outside our universe) to dollars. */
  dollars: Record<string, number>;
  /** Names for the "mlb:" keys, so a report can name a player we never stored. */
  names?: Record<string, string>;
  /** What the season was priced under (v2): its team count and categories, and whether they were the season's own. */
  settings?: { teams: number; categories: number; points: boolean; own: boolean };
  /** v3: the season's dollars as a linear rate per stat, per side, for pricing part of a season (the Team Log). */
  lin?: LinearRates;
  /** v3: each priced key's playing time that season (hitters PA, pitchers outs), to share the constant out. */
  pt?: Record<string, number>;
}

// ── Part of a season ──────────────────────────────────────
// The valuation engine's dollars are linear in a player's raw stats: a counting category adds its stat, a
// rate category adds (numerator - pool rate x playing time) (AVG: H - r x AB; ERA: 9 ER - r x IP), each over
// the pool's spread, and dollars are a straight line of the total. So a season's pricing is exactly a rate per
// stat plus a constant, read back from every priced line by least squares (tenths rounding is the only noise).
// Part of a season is priced as rates x its stats plus the constant's share by playing time, so a player's
// active and inactive stretches add up to his full-season dollars.

export const LIN_FEATURES = {
  H: ["runs", "hits", "doubles", "triples", "hr", "rbi", "sb", "cs", "bb", "so", "hbp", "ab", "pa"],
  P: ["wins", "losses", "saves", "holds", "so", "er", "bb", "h", "ip", "qs"],
} as const;
export interface LinearSide { coef: Record<string, number>; icpt: number; /** Largest miss refitting the priced lines, in dollars. */ fit: number; n: number }
export interface LinearRates { H?: LinearSide; P?: LinearSide; /** Keys whose season sat at the pricing floor: their parts are shared out by playing time. */ clamped?: string[] }

/** Least squares of y on the named features plus a constant (features with no spread are left out). */
export function fitLinear(rows: { x: Record<string, number>; y: number }[], features: readonly string[]): LinearSide | null {
  const used = features.filter((f) => rows.some((r) => Number(r.x[f] ?? 0) !== Number(rows[0]?.x[f] ?? 0)));
  const k = used.length + 1;
  if (rows.length < k + 5) return null;
  const A = Array.from({ length: k }, () => new Array(k + 1).fill(0));
  const vec = (r: { x: Record<string, number> }) => [...used.map((f) => Number(r.x[f] ?? 0)), 1];
  for (const r of rows) {
    const v = vec(r);
    for (let i = 0; i < k; i++) { for (let j = 0; j < k; j++) A[i][j] += v[i] * v[j]; A[i][k] += v[i] * r.y; }
  }
  for (let i = 0; i < k; i++) A[i][i] += 1e-9;
  // Gaussian elimination with partial pivoting.
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c] || 1e-12;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = A[r][c] / d;
      if (f) for (let j = c; j <= k; j++) A[r][j] -= f * A[c][j];
    }
  }
  const beta = A.map((row, i) => row[k] / (row[i] || 1e-12));
  const coef: Record<string, number> = {};
  used.forEach((f, i) => { coef[f] = beta[i]; });
  const icpt = beta[k - 1];
  let fit = 0;
  for (const r of rows) fit = Math.max(fit, Math.abs(linearValue({ coef, icpt, fit: 0, n: 0 }, r.x, 1) - r.y));
  return { coef, icpt, fit: Math.round(fit * 100) / 100, n: rows.length };
}

/** Rates x stats plus `share` of the constant. */
export function linearValue(l: LinearSide, x: Record<string, number>, share: number): number {
  let v = l.icpt * share;
  for (const [f, b] of Object.entries(l.coef)) v += b * Number(x[f] ?? 0);
  return v;
}

/** A Team Log line (game-log keys, pitchers in outs) as the engine's stat keys. */
export function engineStats(side: "H" | "P", line: Record<string, number>): Record<string, number> {
  if (side === "H") return { ...line };
  const { outs, ...rest } = line;
  return { ...rest, ip: Number(outs ?? 0) / 3 };
}

/** A line's playing time for sharing the constant: plate appearances, or outs. */
export const playingTime = (side: "H" | "P", line: Record<string, number>) => Number(side === "H" ? line.pa ?? 0 : line.outs ?? Math.round(Number(line.ip ?? 0) * 3));

/**
 * Dollars for part of a season: the rates on its stats, plus the constant in proportion to its playing time
 * over the season's (`fullPt`). Parts that cover the season add up to the season's dollars (within rounding).
 */
export function partDollars(lin: LinearSide, side: "H" | "P", part: Record<string, number>, fullPt: number, floored?: { fullDollars: number } | null): number {
  const pt = playingTime(side, part);
  // A season at the floor is not on the rates' line: its dollars go to the parts by playing time.
  if (floored) return fullPt > 0 ? (floored.fullDollars * pt) / fullPt : 0;
  return linearValue(lin, engineStats(side, part), fullPt > 0 ? pt / fullPt : 0);
}

/** How long a non-final trade_values row is served before it is priced again. */
export const TRADE_VALUES_MAX_AGE_MS = 20 * 3_600_000;

/** Whether a stored row can be served: same pricing, and either final or computed within the day. */
export function rowIsFresh(row: Partial<TradeValuesRow> | null | undefined, hash: string, nowMs: number, maxAgeMs = TRADE_VALUES_MAX_AGE_MS): boolean {
  if (!row || row.v !== TRADE_VALUES_VERSION || row.hash !== hash || !row.dollars) return false;
  if (row.final) return true;
  const at = Date.parse(String(row.computedAt ?? ""));
  return Number.isFinite(at) && nowMs - at < maxAgeMs;
}

/** One season of a build's plan: served as stored (`fresh`), past this MLB year (`future`), and its Opening Day when it will be priced. */
export interface SeasonPlan { season: number; fresh: boolean; future: boolean; start: string | null }

/** The seasons a build prices now: not fresh, not past this year, and begun (a season before Opening Day has no lines). */
export function seasonsToPrice(plan: readonly SeasonPlan[], today: string): number[] {
  return plan.filter((p) => !p.fresh && !p.future && p.start != null && p.start <= today).map((p) => p.season);
}

/**
 * When a build's prices go stale, as an ISO string:
 *  - the earliest computedAt + maxAgeMs over the non-final rows (the moment rowIsFresh turns false; a row with no
 *    readable computedAt is stale already, so now);
 *  - when the current MLB year (UTC year of nowMs) priced nothing (`current.missing`): its Opening Day
 *    (`${current.start}T00:00:00.000Z`) while that is still ahead, else nowMs + maxAgeMs;
 *  - null when every row is final and the current year is not missing.
 * The result is the minimum of these. Missing past years are ignored: they never gain lines by themselves.
 */
export function repriceAt(rows: Iterable<Pick<TradeValuesRow, "final" | "computedAt">>, current: { missing: boolean; start: string }, nowMs: number, maxAgeMs = TRADE_VALUES_MAX_AGE_MS): string | null {
  const due: number[] = [];
  for (const row of rows) {
    if (row.final) continue;
    const computed = Date.parse(String(row.computedAt ?? ""));
    due.push(Number.isFinite(computed) ? computed + maxAgeMs : nowMs);
  }
  if (current.missing) {
    const opening = Date.parse(`${current.start}T00:00:00.000Z`);
    due.push(Number.isFinite(opening) && opening > nowMs ? opening : nowMs + maxAgeMs);
  }
  return due.length ? new Date(Math.min(...due)).toISOString() : null;
}

/** A season is final once it ended more than three days ago (late stat corrections settle). */
export function seasonIsFinal(w: SeasonWindow, today: string): boolean {
  return dayMs(today) - dayMs(w.end) > 3 * DAY;
}

// ── Name matching ───────────────────────────────────────────────────────────

/** Lower case, accents off, a "(Pitcher)" / "(Batter)" tag and Jr./Sr./II off, letters only. "Ronald Acuña Jr." -> "ronaldacuna". */
export function compactName(name: string | null | undefined): string {
  let s = String(name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  s = s.replace(/\((pitcher|batter|hitter|p|b)\)/g, " ");
  s = s.replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, " ");
  return s.replace(/[^a-z]/g, "");
}

/** The last word of a name (after the suffix is gone) and the first letter, for the looser second pass. */
export function lastAndInitial(name: string | null | undefined): { last: string; initial: string } {
  const s = String(name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\((pitcher|batter|hitter|p|b)\)/g, " ").replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, " ").replace(/[^a-z\s-]/g, "").trim();
  const words = s.split(/\s+/).filter(Boolean);
  return { last: (words[words.length - 1] ?? "").replace(/-/g, ""), initial: (words[0] ?? "").charAt(0) };
}

export type LineSide = "H" | "P";
/** A player MLB has season lines for: his price key, his register name, and the seasons and sides he has lines in. */
export interface MatchCandidate { key: string; first: string | null; last: string | null; seasons: Record<number, { H?: number; P?: number }> }
/** A traded player without a FanRanked id: his name and position as the import stored them, and the seasons he showed up in. */
export interface UnmatchedRef { ref: string; name: string; position: string | null; seasons: number[] }
export interface MatchResult { key: string; how: "name" | "name_season" | "initial_season" }

const isPitcherPos = (pos: string | null) => { const p = String(pos ?? "").toUpperCase(); return /\b(SP|RP|P)\b/.test(p) && !/\b(C|1B|2B|3B|SS|OF|LF|CF|RF|DH|UTIL)\b/.test(p); };

/**
 * Tie traded players the import could not match to MLB's register by name, without creating a player. First
 * pass: the full name, letters only. Second: last name and first initial (Mike / Michael). A candidate must
 * be on the right side of the ball when the position says so; when several remain, the one with playing time
 * in the seasons the player was moved wins, and a tie between those is left unmatched rather than guessed.
 */
export function matchHistoryPlayers(refs: UnmatchedRef[], candidates: MatchCandidate[]): Map<string, MatchResult | null> {
  const byFull = new Map<string, MatchCandidate[]>();
  const byLast = new Map<string, MatchCandidate[]>();
  for (const c of candidates) {
    const full = compactName(`${c.first ?? ""} ${c.last ?? ""}`);
    if (full) { const l = byFull.get(full) ?? []; l.push(c); byFull.set(full, l); }
    const li = lastAndInitial(`${c.first ?? ""} ${c.last ?? ""}`);
    if (li.last) { const k = `${li.last}|${li.initial}`; const l = byLast.get(k) ?? []; l.push(c); byLast.set(k, l); }
  }
  const out = new Map<string, MatchResult | null>();
  for (const r of refs) {
    const side: LineSide | null = r.position ? (isPitcherPos(r.position) ? "P" : "H") : null;
    const near = (c: MatchCandidate, slack: number) => r.seasons.some((s) => {
      for (let y = s - slack; y <= s + slack; y++) { const l = c.seasons[y]; if (l && (!side || l[side] != null)) return true; }
      return false;
    });
    const sided = (list: MatchCandidate[]) => (side ? list.filter((c) => Object.values(c.seasons).some((l) => l[side] != null)) : list);
    const pick = (list: MatchCandidate[] | undefined, loose: boolean): MatchResult | null => {
      if (!list?.length) return null;
      const onSide = sided(list);
      if (!onSide.length) return null;
      // Playing time in or right around the seasons he was moved.
      const inSeason = onSide.filter((c) => near(c, 0));
      if (inSeason.length === 1) return { key: inSeason[0].key, how: loose ? "initial_season" : "name_season" };
      if (inSeason.length > 1) return null;
      const around = onSide.filter((c) => near(c, 2));
      if (around.length === 1) return { key: around[0].key, how: loose ? "initial_season" : "name_season" };
      if (around.length > 1) return null;
      // A prospect moved years before his debut: only a unique full-name match, never the loose pass.
      if (!loose && onSide.length === 1) {
        const first = Math.min(...Object.keys(onSide[0].seasons).map(Number));
        if (first >= Math.min(...r.seasons)) return { key: onSide[0].key, how: "name" };
      }
      return null;
    };
    const full = compactName(r.name);
    let hit = pick(byFull.get(full), false);
    if (!hit && !byFull.get(full)?.length) {
      const li = lastAndInitial(r.name);
      hit = li.last ? pick(byLast.get(`${li.last}|${li.initial}`), true) : null;
    }
    out.set(r.ref, hit);
  }
  return out;
}

/** The reference a traded player is matched under: his provider id when the import kept one, else his name. */
export function historyPlayerRef(p: { yahooPlayerId?: string | null; providerPlayerId?: string | null; name?: string | null }): string {
  if (p.yahooPlayerId) return `y:${p.yahooPlayerId}`;
  if (p.providerPlayerId) return `x:${p.providerPlayerId}`;
  return `n:${compactName(p.name)}`;
}
