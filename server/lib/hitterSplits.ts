import { siteHost } from "../../league-site/identity";
/**
 * Season hitting splits by internal player id — vs LHP, vs RHP, home, away —
 * for the My Lineups board's split lines. One statsapi hydrate call per 100
 * uncached hitters, cached per ET day (season splits only move overnight),
 * same convention as todayLineups' slash-vs-hand cache.
 *
 * xwOBA rides along from Savant's aggregate search (statsapi has no expected
 * stats): eight small league-wide CSVs per day — the four hand × venue
 * quadrants plus the four single-dimension cuts (vs L, vs R, Home, Road).
 * Because each CSV is the WHOLE league for that cut, every player's split
 * xwOBA also gets a percentile within that same cut's qualified population
 * (midrank, Savant-style) — "his .365 vs RHP is 78th among hitters vs RHP".
 */
import { db } from "../db";
import { sql } from "drizzle-orm";
import { createBoundedCache, dayKey, DAY_KEYED_TTL_MS } from "../cache";
import { fetchWithTimeout } from "./http";

export interface SeasonSplit {
  /** "avg/obp/slg" or null when the sample doesn't exist. */
  slash: string | null;
  ops: string | null;
  pa: number | null;
  /** Savant expected wOBA for this cut (".365"), null when unavailable. */
  xwoba: string | null;
  /** Percentile of that xwOBA within the league's same cut (0–100), null
   *  when the player misses the cut's PA floor or Savant failed today. */
  xwobaPct: number | null;
}
export interface PlayerSplits {
  vl: SeasonSplit; vr: SeasonSplit; h: SeasonSplit; a: SeasonSplit;
  /** Compound splits (hand × venue) — from Savant's aggregate search, which
   *  is the only free source that intersects the two dimensions. */
  vlh: SeasonSplit; vla: SeasonSplit; vrh: SeasonSplit; vra: SeasonSplit;
}

const EMPTY_SPLIT: SeasonSplit = { slash: null, ops: null, pa: null, xwoba: null, xwobaPct: null };
const EMPTY: PlayerSplits = {
  vl: EMPTY_SPLIT, vr: EMPTY_SPLIT, h: EMPTY_SPLIT, a: EMPTY_SPLIT,
  vlh: EMPTY_SPLIT, vla: EMPTY_SPLIT, vrh: EMPTY_SPLIT, vra: EMPTY_SPLIT,
};

// key = ET day + mlbam id; the day prefix is the rollover (see dayKey).
const cache = createBoundedCache<PlayerSplits>({ name: "hitter-splits", maxEntries: 3_000 });

// ─── Savant segments: quadrants (hand × venue) + single-dimension cuts ──────
// statcast_search/csv with group_by=name (and NO type=details) returns one
// aggregate row per batter for the filtered cut — ba/obp/slg/pa/woba/xwoba
// included. Eight small CSVs cover the whole league; cached per ET day
// alongside the statsapi splits.

type SegKey = "vl" | "vr" | "h" | "a" | "vlh" | "vla" | "vrh" | "vra";
const SEGMENTS: { key: SegKey; throws?: "L" | "R"; venue?: "Home" | "Road"; paMin: number }[] = [
  // Half-season-ish samples — a higher floor keeps the percentile population honest.
  { key: "vl", throws: "L", paMin: 30 },
  { key: "vr", throws: "R", paMin: 30 },
  { key: "h", venue: "Home", paMin: 30 },
  { key: "a", venue: "Road", paMin: 30 },
  // Quarter-samples: hand × venue.
  { key: "vlh", throws: "L", venue: "Home", paMin: 15 },
  { key: "vla", throws: "L", venue: "Road", paMin: 15 },
  { key: "vrh", throws: "R", venue: "Home", paMin: 15 },
  { key: "vra", throws: "R", venue: "Road", paMin: 15 },
];

type SegMap = Map<number, Partial<Record<SegKey, SeasonSplit>>>;
// One league-wide segment table per ET day (getOrCompute shares the load
// between concurrent callers); the bound is a guard, not a budget.
const segCache = createBoundedCache<SegMap>({ name: "hitter-splits-segments", maxEntries: 2 });

/** Minimal CSV row split that honors quotes (player_name carries a comma). */
function csvCells(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

const rate3 = (v: string): string | null => {
  const n = Number(v);
  return Number.isFinite(n) && v !== "" ? n.toFixed(3).replace(/^0\./, ".") : null;
};

/** Midrank percentile (count below + half of ties), same convention as
 *  statPercentiles.ts — a sorted-array binary search. */
function percentileOf(sorted: number[], value: number): number {
  if (sorted.length === 0) return 0;
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  const below = lo;
  let lo2 = 0, hi2 = sorted.length;
  while (lo2 < hi2) {
    const mid = (lo2 + hi2) >>> 1;
    if (sorted[mid] <= value) lo2 = mid + 1;
    else hi2 = mid;
  }
  const equal = lo2 - below;
  return Math.round(((below + equal / 2) / sorted.length) * 100);
}

async function loadSegment(season: number, seg: (typeof SEGMENTS)[number], into: SegMap): Promise<void> {
  const url =
    `https://baseballsavant.mlb.com/statcast_search/csv?all=true&hfSea=${season}%7C&hfGT=R%7C` +
    `&player_type=batter` +
    (seg.throws ? `&pitcher_throws=${seg.throws}` : "") +
    (seg.venue ? `&home_road=${seg.venue}` : "") +
    `&group_by=name&min_pas=1&sort_col=pa&sort_order=desc&minors=false`;
  const res = await fetchWithTimeout(url, {
    timeoutMs: 45_000,
    headers: { "User-Agent": `Mozilla/5.0 (LeagueSite lineup splits; contact ${siteHost()})` },
  });
  if (!res.ok) throw new Error(`savant segment ${seg.key}: HTTP ${res.status}`);
  const text = await res.text();
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return;
  const header = csvCells(lines[0].replace(/^﻿/, "")).map((c) => c.replace(/"/g, ""));
  const col = (...names: string[]) => {
    for (const n of names) { const i = header.indexOf(n); if (i >= 0) return i; }
    return -1;
  };
  const iId = col("player_id"), iBa = col("ba"), iObp = col("obp"), iSlg = col("slg"), iPa = col("pa");
  // Savant has renamed this column before — accept every alias it has used.
  const iXw = col("est_woba", "xwoba", "estimated_woba_using_speedangle");
  if (iId < 0 || iBa < 0 || iObp < 0 || iSlg < 0) return;

  // First pass: parse rows + collect the qualified xwOBA population for this cut.
  const parsed: { mlbam: number; split: SeasonSplit; xw: number | null; pa: number | null }[] = [];
  const population: number[] = [];
  for (let li = 1; li < lines.length; li++) {
    const cells = csvCells(lines[li]);
    const mlbam = Number(cells[iId]);
    if (!mlbam) continue;
    const ba = rate3(cells[iBa]), obp = rate3(cells[iObp]), slg = rate3(cells[iSlg]);
    const pa = iPa >= 0 && cells[iPa] !== "" ? Number(cells[iPa]) : null;
    const xwStr = iXw >= 0 ? rate3(cells[iXw]) : null;
    const xw = xwStr != null ? Number(`0${xwStr}`) : null;
    const split: SeasonSplit = {
      slash: ba && obp && slg ? `${ba}/${obp}/${slg}` : null,
      ops: obp && slg ? (Number(obp) + Number(slg)).toFixed(3).replace(/^0\./, ".") : null,
      pa,
      xwoba: xwStr,
      xwobaPct: null,
    };
    parsed.push({ mlbam, split, xw, pa });
    if (xw != null && pa != null && pa >= seg.paMin) population.push(xw);
  }
  population.sort((a, b) => a - b);

  // Second pass: percentile for players who meet the cut's PA floor.
  for (const row of parsed) {
    if (row.xw != null && row.pa != null && row.pa >= seg.paMin && population.length >= 25) {
      row.split.xwobaPct = percentileOf(population, row.xw);
    }
    const entry = into.get(row.mlbam) ?? {};
    entry[seg.key] = row.split;
    into.set(row.mlbam, entry);
  }
}

/** Load all eight segments once per ET day; concurrent callers share one
 *  in-flight load, and a failed segment just leaves its splits empty. */
function getSegments(day: string, season: number): Promise<SegMap> {
  return segCache.getOrCompute(day, DAY_KEYED_TTL_MS, async () => {
    const map: SegMap = new Map();
    const results = await Promise.allSettled(SEGMENTS.map((s) => loadSegment(season, s, map)));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed) console.warn(`[splits] ${failed}/8 savant segments failed today`);
    return map;
  });
}

/** The "baseball day" runs on US Eastern time. */
function todayEt(): string {
  return dayKey("America/New_York");
}

async function fetchJson(url: string): Promise<any> {
  const res = await fetchWithTimeout(url, { timeoutMs: 30_000 });
  if (!res.ok) throw new Error(`statsapi: HTTP ${res.status}`);
  return res.json();
}

function fmtSplit(stat: any): SeasonSplit {
  const avg = stat?.avg, obp = stat?.obp, slg = stat?.slg, ops = stat?.ops;
  const pa = stat?.plateAppearances != null ? Number(stat.plateAppearances) : null;
  if (!avg || !obp || !slg) return { ...EMPTY_SPLIT, ops: ops ?? null, pa };
  return { slash: `${avg}/${obp}/${slg}`, ops: ops ?? null, pa, xwoba: null, xwobaPct: null };
}

// ─── Whole split lines (Team page Splits view, Oct 30 2026) ─────────────────
// The Team page's Splits view prints each split's counting line (PA, H/AB, HR, RBI ... and, for pitchers, batters
// faced, K and BB against each batter hand), which the board's slash lines above do not carry. Same statsapi
// statSplits read, both groups, cached per ET day like the slash lines: pitcher splits by batter hand only move
// overnight too, so no stored nightly pull is needed.

export type SplitCode = "vl" | "vr" | "h" | "a";
/** One player's statSplits lines as statsapi states them, by group and split code. */
export interface SplitLines { hitting: Partial<Record<SplitCode, Record<string, unknown>>>; pitching: Partial<Record<SplitCode, Record<string, unknown>>> }

const lineCache = createBoundedCache<SplitLines>({ name: "split-lines", maxEntries: 3_000 });
const SPLIT_CODES = new Set<string>(["vl", "vr", "h", "a"]);

/** The line to keep for a code: a traded player has one per club plus the season's; the season's has no team. */
function pickSplit(prev: { stat: any; team: boolean } | undefined, next: { stat: any; team: boolean }) {
  if (!prev) return next;
  if (prev.team !== next.team) return prev.team ? next : prev;
  const size = (s: any) => Number(s?.plateAppearances ?? s?.battersFaced ?? 0);
  return size(next.stat) > size(prev.stat) ? next : prev;
}

/** Each MLBAM id's vs L, vs R, home and away lines for a season, hitting and pitching. */
export async function getSplitLines(mlbamIds: readonly number[], season: number, fetcher: (url: string) => Promise<any> = fetchJson): Promise<Map<number, SplitLines>> {
  const day = todayEt();
  const keyOf = (id: number) => `${day}:${season}:${id}`;
  const ids = Array.from(new Set(mlbamIds.filter((id) => Number.isFinite(id) && id > 0)));
  const wanted = ids.filter((id) => !lineCache.has(keyOf(id)));
  for (let i = 0; i < wanted.length; i += 100) {
    const chunk = wanted.slice(i, i + 100);
    const json: any = await fetcher(
      `https://statsapi.mlb.com/api/v1/people?personIds=${chunk.join(",")}` +
      `&hydrate=stats(group=%5Bhitting,pitching%5D,type=%5BstatSplits%5D,sitCodes=%5Bvl,vr,h,a%5D,season=${season})`,
    ).catch(() => null);
    for (const p of json?.people ?? []) {
      const id = Number(p?.id ?? 0);
      if (!id) continue;
      const picked: Record<"hitting" | "pitching", Partial<Record<SplitCode, { stat: any; team: boolean }>>> = { hitting: {}, pitching: {} };
      for (const st of p?.stats ?? []) {
        const group = st?.group?.displayName === "pitching" ? "pitching" : st?.group?.displayName === "hitting" ? "hitting" : null;
        if (!group) continue;
        for (const sp of st?.splits ?? []) {
          const code = sp?.split?.code;
          if (!SPLIT_CODES.has(code) || !sp?.stat) continue;
          picked[group][code as SplitCode] = pickSplit(picked[group][code as SplitCode], { stat: sp.stat, team: !!sp.team });
        }
      }
      const lines: SplitLines = { hitting: {}, pitching: {} };
      for (const g of ["hitting", "pitching"] as const) for (const [code, v] of Object.entries(picked[g])) lines[g][code as SplitCode] = v!.stat;
      lineCache.set(keyOf(id), lines, DAY_KEYED_TTL_MS);
    }
    // A failed or empty answer is not cached, so the next view asks again.
  }
  const out = new Map<number, SplitLines>();
  for (const id of ids) { const v = lineCache.get(keyOf(id)); if (v) out.set(id, v); }
  return out;
}

/** Splits for a set of INTERNAL player ids. Unknown/unmapped ids come back
 *  with empty splits rather than being dropped, so the client can cache the
 *  miss too. */
export async function getHitterSplits(internalIds: string[]): Promise<Record<string, PlayerSplits>> {
  const day = todayEt();
  const season = Number(day.slice(0, 4));
  const keyOf = (mlbam: number) => `${day}:${mlbam}`;

  const ids = Array.from(new Set(internalIds)).slice(0, 400);
  const out: Record<string, PlayerSplits> = {};
  if (!ids.length) return out;

  const inList = sql.join(ids.map((id) => sql`${String(id)}`), sql`, `);
  const rows: any = await db.execute(sql`
    select internal_player_id, mlbam_id from player_id_map
    where internal_player_id in (${inList}) and mlbam_id is not null`).catch(() => ({ rows: [] }));
  const mlbamByInternal = new Map<string, number>();
  for (const r of rows.rows as any[]) mlbamByInternal.set(String(r.internal_player_id), Number(r.mlbam_id));

  const wanted = Array.from(new Set(Array.from(mlbamByInternal.values()))).filter((m) => !cache.has(keyOf(m)));
  for (let i = 0; i < wanted.length; i += 100) {
    const chunk = wanted.slice(i, i + 100);
    const json: any = await fetchJson(
      `https://statsapi.mlb.com/api/v1/people?personIds=${chunk.join(",")}` +
      `&hydrate=stats(group=[hitting],type=[statSplits],sitCodes=[vl,vr,h,a],season=${season})` +
      `&fields=people,id,stats,splits,split,code,stat,avg,obp,slg,ops,plateAppearances`,
    ).catch(() => null);
    for (const p of json?.people ?? []) {
      const id = Number(p?.id ?? 0);
      if (!id) continue;
      const entry: PlayerSplits = { ...EMPTY };
      for (const st of p?.stats ?? []) {
        for (const sp of st?.splits ?? []) {
          const code = sp?.split?.code;
          if (code === "vl") entry.vl = fmtSplit(sp?.stat);
          else if (code === "vr") entry.vr = fmtSplit(sp?.stat);
          else if (code === "h") entry.h = fmtSplit(sp?.stat);
          else if (code === "a") entry.a = fmtSplit(sp?.stat);
        }
      }
      cache.set(keyOf(id), entry, DAY_KEYED_TTL_MS);
    }
    // An answer without him is his "no splits" for the day; a failed call is not, so the next view asks again.
    if (json) for (const id of chunk) if (!cache.has(keyOf(id))) cache.set(keyOf(id), EMPTY, DAY_KEYED_TTL_MS);
  }

  const segMap: SegMap = await getSegments(day, season).catch(() => new Map());

  for (const internalId of ids) {
    const mlbam = mlbamByInternal.get(internalId);
    const base = (mlbam != null ? cache.get(keyOf(mlbam)) : undefined) ?? EMPTY;
    const segs = mlbam != null ? segMap.get(mlbam) : undefined;
    /** statsapi slash/PA is authoritative for the single cuts (it counts every
     *  PA; Savant's search misses a few event types) — graft only Savant's
     *  xwOBA + percentile onto it. Quadrants are Savant end to end. */
    const withXw = (s: SeasonSplit, seg: SeasonSplit | undefined): SeasonSplit =>
      seg?.xwoba != null ? { ...s, xwoba: seg.xwoba, xwobaPct: seg.xwobaPct } : s;
    out[internalId] = {
      vl: withXw(base.vl, segs?.vl),
      vr: withXw(base.vr, segs?.vr),
      h: withXw(base.h, segs?.h),
      a: withXw(base.a, segs?.a),
      vlh: segs?.vlh ?? EMPTY_SPLIT,
      vla: segs?.vla ?? EMPTY_SPLIT,
      vrh: segs?.vrh ?? EMPTY_SPLIT,
      vra: segs?.vra ?? EMPTY_SPLIT,
    };
  }
  return out;
}
