/**
 * What players have really done, from MLB's public stats: a season's totals (player_component_seasons, filled by
 * server/players/mlbSeasonStats.ts), rolling windows and any date range. League code reads these through
 * server/hosted/frankValues.ts, and a league site runs them as they are. Frank's projected lines are not here: they are
 * server/projections/lab/valueLines.ts, which shares this file's cache.
 *
 * getActualLines() is the cached entry point (10-min TTL for season, 1h for windows). The
 * cache is a process singleton; keep it in this one module.
 */
import { db } from "../db";
import { sql } from "drizzle-orm";
import { getQualityStarts, qsInWindow } from "../lib/qualityStarts";
import { routeTwoWayRecord } from "@shared/baseball/twoWayListings";
import type { StatLine as ValStatLine } from "../hosted/frankPricing";
import { fetchWithTimeout } from "../lib/http";
import { asOfStatsThrough } from "../lib/clock";
import { ledgerRangeValueLines } from "./ledgerValueLines";
import { createBoundedCache } from "../cache";

type LinesEntry = { at: number; promise: Promise<{ hitters: ValStatLine[]; pitchers: ValStatLine[] }>; refreshing?: boolean };
/** Season, basis and window sets (`season|basis|window`): a handful of keys, kept for the life of the process. */
const valueLinesCache: Map<string, LinesEntry> = new Map();
/**
 * Date-range sets (`season|range|start|end[|gate]`). The range is whatever a team page, the player card or the draft
 * room asks for, so the keys never stop coming (a new end date every day, any range a manager picks); in a plain Map
 * they were never dropped. Bounded: at most RANGE_LINES_MAX_KEYS sets, least
 * recently read out first, and a set nobody read for RANGE_LINES_IDLE_MS goes (each read holds it that long again).
 * The one-hour stale-while-revalidate below is unchanged; only a set left unread that long, or crowded out, loads
 * cold on its next read.
 */
export const RANGE_LINES_MAX_KEYS = 64;
export const RANGE_LINES_IDLE_MS = 2 * 60 * 60 * 1000;
const rangeLinesCache = createBoundedCache<LinesEntry>({ name: "value-lines-ranges", maxEntries: RANGE_LINES_MAX_KEYS });
/** How many date-range sets are held now (the tests; the vitals cache report lists it as value-lines-ranges). */
export function rangeLinesCacheSize(): number { return rangeLinesCache.size; }
export const VALUES_TTL_MS = 10 * 60 * 1000;
/** A finished season's lines barely move (a stat correction at most), so they reload every six hours, not every ten
 *  minutes: each reload is the same four to six seconds of reads as a cold load, run behind the request. */
export const PAST_SEASON_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Sample gate for the valuation pool: a hitter needs 30 PA and a pitcher
 * 10 IP before the engine prices him. The "display" basis (dynasty player
 * universe, Sep 18 2026) reads the same season actuals with NO gate, so a
 * seven-inning starter or a September call-up still shows his real line.
 */
export const VALUE_GATE = { pa: 30, ip: 10 } as const;

/**
 * The statsapi split keys the season actuals read from `raw`. The column holds the
 * whole split plus the Savant exit-velocity distribution, about 2 KB a row, and this
 * load reruns every ten minutes, so reading all of it cost several MB of Supabase
 * egress per run (Oct 2026). Select only these keys; `raw` keeps the same shape for the reader.
 */
export const RAW_STAT_KEYS = [
  "sacFlies", "intentionalWalks", "groundIntoDoublePlay", "sacBunts", "leftOnBase",
  "hitBatsmen", "hitByPitch", "blownSaves", "completeGames", "shutouts", "gamesPitched",
  "gamesStarted", "gamesFinished", "saveOpportunities", "runs", "wildPitches", "balks",
  "numberOfPitches", "pitchesThrown", "atBats", "qualityStarts",
  "groundOuts", "airOuts", "doubles", "triples", "stolenBases", "caughtStealing", "pickoffs", "strikes", "inheritedRunners", "inheritedRunnersScored",
] as const;
const rawStatColumns = () =>
  sql.raw(`jsonb_build_object(${RAW_STAT_KEYS.map((k) => `'${k}', s.raw->'${k}'`).join(", ")})`);

async function loadSeasonLines(season: number, basis: string): Promise<{ hitters: ValStatLine[]; pitchers: ValStatLine[] }> {
  // actuals from the statsapi feature store: full counting components + GAMES
  // (needed for /162 pace and $/G); rates derived so everything is self-consistent
  const gated = basis !== "display";
  const minPa = gated ? VALUE_GATE.pa : 1;
  const minIp = gated ? VALUE_GATE.ip : 0.1;
  const r: any = await db.execute(sql`
    select s.mlbam_id, s.player_type, s.games, s.pa, s.ab, s.ip,
           s.hits, s.doubles, s.triples, s.hr, s.runs, s.rbi, s.sb, s.cs, s.bb, s.so, s.hbp,
           s.so_pitched, s.bb_allowed, s.er, s.hits_allowed, s.wins, s.losses, s.saves, s.holds,
           s.tbf, s.hr_allowed, ${rawStatColumns()} as raw,
           m.internal_player_id, p.name, p.team, p.positions
    from player_component_seasons s
    join player_id_map m on m.mlbam_id = s.mlbam_id and m.internal_player_id is not null
    join players p on p.id = m.internal_player_id
    where s.season=${season} and s.level='MLB' and s.source='statsapi'`);
  const hitters: ValStatLine[] = [], pitchers: ValStatLine[] = [];
  // Real QS from game logs, which no aggregate feed carries. A league site counts them when it loads the season and
  // keeps them on the row (mlbSeasonStats.ts), so waking up does not read every game log again.
  const pitcherMlbams = (r.rows as any[]).filter((x) => x.player_type === "pitcher" && x.raw?.qualityStarts == null).map((x) => Number(x.mlbam_id));
  const qsMap = await getQualityStarts(season, pitcherMlbams);
  for (const row of r.rows as any[]) {
    const nn = (v: any) => (v == null ? null : Number(v));
    // The rest of the statsapi season split (raw), for the stats the ledger also scores (P5). Typed to RAW_STAT_KEYS so a
    // new key fails the typecheck until the select fetches it.
    const raw = (k: (typeof RAW_STAT_KEYS)[number]) => { const v = row.raw?.[k]; return v == null || !Number.isFinite(Number(v)) ? null : Number(v); };
    if (row.player_type === "hitter") {
      const pa = Number(row.pa || 0), ab = Number(row.ab || 0);
      if (pa < minPa) continue;
      const hits = Number(row.hits || 0), dbl = Number(row.doubles || 0), tpl = Number(row.triples || 0), hr = Number(row.hr || 0);
      const bb = Number(row.bb || 0), hbp = Number(row.hbp || 0);
      const tb = hits + dbl + 2 * tpl + 3 * hr;
      // two-way route: the person's HITTER component line belongs to the DH
      // entity even though the id map resolves the mlbam id to one twin
      const routedH = routeTwoWayRecord({ id: String(row.internal_player_id), name: String(row.name) }, "hitter");
      hitters.push({
        playerId: routedH.id, name: routedH.name, team: row.team,
        positions: row.positions ?? [],
        stats: {
          games: nn(row.games), pa, ab,
          hits, doubles: dbl, triples: tpl, hr, runs: nn(row.runs), rbi: nn(row.rbi),
          sb: nn(row.sb), cs: nn(row.cs), nsb: Number(row.sb || 0) - Number(row.cs || 0), bb, so: nn(row.so), hbp, tb,
          sf: raw("sacFlies"), ibb: raw("intentionalWalks"), gidp: raw("groundIntoDoublePlay"), sac: raw("sacBunts"), lob: raw("leftOnBase"), go: raw("groundOuts"), ao: raw("airOuts"),
          avg: ab ? hits / ab : null,
          obp: pa ? (hits + bb + hbp) / pa : null,
          slg: ab ? tb / ab : null,
          ops: ab && pa ? tb / ab + (hits + bb + hbp) / pa : null,
          woba: pa ? (0.69 * bb + 0.72 * hbp + 0.89 * (hits - dbl - tpl - hr) + 1.27 * dbl + 1.62 * tpl + 2.10 * hr) / pa : null,
        },
      });
    } else {
      const ip = Number(row.ip || 0);
      if (ip < minIp) continue;
      const er = Number(row.er || 0), bbA = Number(row.bb_allowed || 0), hA = Number(row.hits_allowed || 0);
      const qs = raw("qualityStarts") ?? qsMap.get(Number(row.mlbam_id))?.total ?? 0;
      const routedP = routeTwoWayRecord({ id: String(row.internal_player_id), name: String(row.name) }, "pitcher");
      pitchers.push({
        playerId: routedP.id, name: routedP.name, team: row.team,
        positions: row.positions ?? [],
        stats: {
          games: nn(row.games), ip,
          so: nn(row.so_pitched), wins: nn(row.wins), losses: nn(row.losses),
          saves: nn(row.saves), holds: nn(row.holds), svhld: Number(row.saves || 0) + Number(row.holds || 0), er,
          // Team page ranges: the walks and hits allowed ride along so WHIP derives from components.
          bb: bbA, h: hA,
          qs,
          wqs: Number(row.wins || 0) + qs,
          // The other stats the ledger scores for a pitcher, so season-range points match the ledger (P5).
          hra: nn(row.hr_allowed), tbf: nn(row.tbf), hbp: raw("hitBatsmen") ?? raw("hitByPitch"), bs: raw("blownSaves"), cg: raw("completeGames"), sho: raw("shutouts"),
          gp: raw("gamesPitched"), gs: raw("gamesStarted"), gf: raw("gamesFinished"), svo: raw("saveOpportunities"), r: raw("runs"), ibb: raw("intentionalWalks"),
          wp: raw("wildPitches"), bk: raw("balks"), pc: raw("numberOfPitches") ?? raw("pitchesThrown"),
          // At-bats against, so BAA (OAVG = H_P / AB_P) reads off the season line as the ledger scores it.
          aba: raw("atBats"),
          ir: raw("inheritedRunners"), irs: raw("inheritedRunnersScored"), sba: raw("stolenBases"), csa: raw("caughtStealing"), pko: raw("pickoffs"), str: raw("strikes"),
          go: raw("groundOuts"), ao: raw("airOuts"), d2a: raw("doubles"), d3a: raw("triples"), gidp: raw("groundIntoDoublePlay"),
          era: ip ? (er / ip) * 9 : null,
          whip: ip ? (bbA + hA) / ip : null,
          // K/9 rides with ERA and WHIP so a K/9 league's column fills.
          k9: ip ? (Number(row.so_pitched || 0) / ip) * 9 : null,
        },
      });
    }
  }
  return { hitters, pitchers };
}

/** Rolling-window actuals from statsapi date-range splits (last 7/14/30/60
 * days). Sample thresholds scale with the window so a two-game cameo doesn't
 * qualify. Names/teams/positions come from the mapped players pool. */
export const WINDOW_DAYS: Record<string, number> = { "7": 7, "14": 14, "30": 30, "60": 60 };
const WINDOW_MIN = {
  "7": { pa: 8, ip: 3 }, "14": { pa: 12, ip: 5 }, "30": { pa: 20, ip: 8 }, "60": { pa: 30, ip: 10 },
} as Record<string, { pa: number; ip: number }>;
const ipDecimal = (v: any) => { const [w, f] = String(v ?? "0").split("."); return Number(w) + Number(f || 0) / 3; };
/** The statsapi split's fields a line names (line field -> split field), each only where the split states a number. */
const statedFields = (st: Record<string, unknown>, fields: Record<string, string>): Record<string, number> =>
  Object.fromEntries(Object.entries(fields).flatMap(([key, field]) => { const v = st[field]; return v != null && Number.isFinite(Number(v)) ? [[key, Number(v)]] : []; }));

async function loadWindowLines(season: number, window: string): Promise<{ hitters: ValStatLine[]; pitchers: ValStatLine[] }> {
  const days = WINDOW_DAYS[window];
  const end = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  return loadDateRangeLines(season, start, end, WINDOW_MIN[window]);
}

/** Sample gate for an arbitrary date range: the closest fixed window's gate,
 *  capped at the 60-day gate for anything longer. */
export function rangeSampleGate(days: number): { pa: number; ip: number } {
  if (days <= 7) return WINDOW_MIN["7"];
  if (days <= 14) return WINDOW_MIN["14"];
  if (days <= 30) return WINDOW_MIN["30"];
  return WINDOW_MIN["60"];
}

/** Actuals over an explicit date range (inclusive ISO dates) from the same
 *  statsapi byDateRange split the rolling windows use. The editor's
 *  since-All-Star-break and season windows come through here. */
export async function loadDateRangeLines(
  season: number,
  start: string,
  end: string,
  minReq: { pa: number; ip: number },
): Promise<{ hitters: ValStatLine[]; pitchers: ValStatLine[] }> {
  const fetchGroup = async (group: "hitting" | "pitching") => {
    const url =
      `https://statsapi.mlb.com/api/v1/stats?stats=byDateRange&group=${group}&season=${season}` +
      `&sportId=1&playerPool=All&limit=2000&startDate=${start}&endDate=${end}`;
    const res = await fetchWithTimeout(url, { timeoutMs: 45_000 });
    if (!res.ok) throw new Error(`window stats ${group}: HTTP ${res.status}`);
    const json: any = await res.json();
    return (json.stats?.[0]?.splits ?? []) as any[];
  };
  const [hitSplits, pitchSplits] = await Promise.all([fetchGroup("hitting"), fetchGroup("pitching")]);

  const mlbamIds = Array.from(new Set(
    [...hitSplits, ...pitchSplits].map((x) => Number(x.player?.id)).filter(Boolean)));
  const meta = new Map<number, { id: string; name: string; team: string | null; positions: string[] }>();
  if (mlbamIds.length) {
    const m: any = await db.execute(sql`
      select m.mlbam_id, p.id, p.name, p.team, p.positions
      from player_id_map m join players p on p.id = m.internal_player_id
      where m.mlbam_id in (${sql.join(mlbamIds.map((id) => sql`${id}`), sql`, `)})`);
    for (const r of m.rows as any[]) {
      meta.set(Number(r.mlbam_id), { id: String(r.id), name: String(r.name), team: r.team ?? null, positions: r.positions ?? [] });
    }
  }

  const hitters: ValStatLine[] = [];
  for (const sp of hitSplits) {
    const info = meta.get(Number(sp.player?.id));
    const st = sp.stat ?? {};
    const pa = Number(st.plateAppearances ?? 0), ab = Number(st.atBats ?? 0);
    if (!info || pa < minReq.pa) continue;
    const hits = Number(st.hits ?? 0), dbl = Number(st.doubles ?? 0), tpl = Number(st.triples ?? 0), hr = Number(st.homeRuns ?? 0);
    const bb = Number(st.baseOnBalls ?? 0), hbp = Number(st.hitByPitch ?? 0);
    const tb = hits + dbl + 2 * tpl + 3 * hr;
    hitters.push({
      playerId: info.id, name: info.name, team: info.team, positions: info.positions,
      stats: {
        games: Number(st.gamesPlayed ?? 0), pa, ab,
        hits, doubles: dbl, triples: tpl, hr, runs: Number(st.runs ?? 0), rbi: Number(st.rbi ?? 0),
        sb: Number(st.stolenBases ?? 0), cs: Number(st.caughtStealing ?? 0), nsb: Number(st.stolenBases ?? 0) - Number(st.caughtStealing ?? 0), bb, so: Number(st.strikeOuts ?? 0), hbp, tb,
        sf: Number(st.sacFlies ?? 0),
        // The rest of the split the season basis carries (ibb, gidp, sac, lob), so a category reading one (wOBA reads
        // intentional walks) has it in a window too.
        ...statedFields(st, { ibb: "intentionalWalks", gidp: "groundIntoDoublePlay", sac: "sacBunts", lob: "leftOnBase" }),
        avg: ab ? hits / ab : null,
        obp: pa ? (hits + bb + hbp) / pa : null,
        slg: ab ? tb / ab : null,
        ops: ab && pa ? tb / ab + (hits + bb + hbp) / pa : null,
        woba: pa ? (0.69 * bb + 0.72 * hbp + 0.89 * (hits - dbl - tpl - hr) + 1.27 * dbl + 1.62 * tpl + 2.10 * hr) / pa : null,
      },
    });
  }
  const pitcherIds = pitchSplits.map((sp: any) => Number(sp.player?.id)).filter(Boolean);
  const windowQsMap = await getQualityStarts(season, pitcherIds);
  const pitchers: ValStatLine[] = [];
  for (const sp of pitchSplits) {
    const info = meta.get(Number(sp.player?.id));
    const st = sp.stat ?? {};
    const ip = ipDecimal(st.inningsPitched);
    if (!info || ip < minReq.ip) continue;
    const er = Number(st.earnedRuns ?? 0), bbA = Number(st.baseOnBalls ?? 0), hA = Number(st.hits ?? 0);
    const qs = qsInWindow(windowQsMap.get(Number(sp.player?.id)), start, end);
    pitchers.push({
      playerId: info.id, name: info.name, team: info.team, positions: info.positions,
      stats: {
        games: Number(st.gamesPlayed ?? 0), ip,
        // Appearances and starts, as the season basis carries them (gp, gs): the Team page's Per Game divides a
        // starter by his starts in the window (Team Page Views, Oct 29 2026).
        gp: Number(st.gamesPitched ?? st.gamesPlayed ?? 0), gs: Number(st.gamesStarted ?? 0),
        // Walks, hit batters and batters faced ride along so the editor can
        // fold a pitcher's Savant contact estimate into a full xwOBA against.
        bb: bbA, h: hA, hbp: Number(st.hitByPitch ?? 0), hra: Number(st.homeRuns ?? 0), bf: Number(st.battersFaced ?? 0),
        // At-bats against and blown saves, as the season basis carries them (aba, bs), so BAA and NSVH read in a window too.
        ...(st.atBats != null ? { aba: Number(st.atBats) } : {}), ...(st.blownSaves != null ? { bs: Number(st.blownSaves) } : {}),
        // Batters faced under the season basis's name (tbf; `bf` stays for the editor), so K% and BB% against read in a
        // window, and the rest of the season basis's stats.
        ...statedFields(st, {
          tbf: "battersFaced", cg: "completeGames", sho: "shutouts", gf: "gamesFinished", svo: "saveOpportunities", r: "runs", ibb: "intentionalWalks",
          wp: "wildPitches", bk: "balks", pc: "numberOfPitches",
        }),
        so: Number(st.strikeOuts ?? 0), wins: Number(st.wins ?? 0), losses: Number(st.losses ?? 0),
        saves: Number(st.saves ?? 0), holds: Number(st.holds ?? 0), svhld: Number(st.saves ?? 0) + Number(st.holds ?? 0), er,
        // Real QS inside this window, from the same game-log map the
        // season basis uses (byDateRange has no qualityStarts either).
        qs,
        wqs: Number(st.wins ?? 0) + qs,
        era: ip ? (er / ip) * 9 : null,
        whip: ip ? (bbA + hA) / ip : null,
        k9: ip ? (Number(st.strikeOuts ?? 0) / ip) * 9 : null,
      },
    });
  }
  return { hitters, pitchers };
}
function loadFor(season: number, basis: string, window: string) {
  return basis === "actuals" && WINDOW_DAYS[window] ? loadWindowLines(season, window) : loadSeasonLines(season, basis);
}

/**
 * Stale-while-revalidate (SCV acceptance, Sep 3 2026): an expired entry is
 * served at once and refreshed behind the request, so a manager opening the
 * Players tab never waits the four to six seconds a cold load costs. Only the
 * very first call after boot loads in the foreground; prewarmValueLines
 * covers that.
 */
/** Cached date-range actuals (1h TTL, stale-while-revalidate like the rolling
 *  windows). Key includes the range so each distinct window caches once. */
export function getRangeValueLines(season: number, start: string, end: string, opts: { gate?: { pa: number; ip: number } } = {}) {
  // Demo leagues: inside a demo league's clock the range ends at the last counted day and is read from
  // the prod ledger (ledgerValueLines.ts), never fetched from the stats API on the request.
  const cut = asOfStatsThrough();
  if (cut) {
    const last = end > cut ? cut : end;
    const span = Math.max(1, Math.round((Date.parse(last) - Date.parse(start)) / 86400_000) + 1);
    return start > last ? Promise.resolve({ hitters: [] as ValStatLine[], pitchers: [] as ValStatLine[] }) : ledgerRangeValueLines(start, last, opts.gate ?? rangeSampleGate(span));
  }
  // Team page ranges pass an open gate: every rostered player shows his line, however short.
  const key = `${season}|range|${start}|${end}${opts.gate ? `|pa${opts.gate.pa}ip${opts.gate.ip}` : ""}`;
  const days = Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / 86400_000) + 1);
  return cachedRangeLines(key, 60 * 60 * 1000, () => loadDateRangeLines(season, start, end, opts.gate ?? rangeSampleGate(days)));
}

/**
 * The date-range cache read: stale-while-revalidate after `ttlMs` (as getActualLines does for its sets), held in the
 * bounded range store. Exported for the tests, which pass their own `load`.
 */
export function cachedRangeLines(key: string, ttlMs: number, load: () => LinesEntry["promise"]): LinesEntry["promise"] {
  const cached = rangeLinesCache.get(key);
  if (!cached) {
    const entry: LinesEntry = { at: Date.now(), promise: load() };
    rangeLinesCache.set(key, entry, RANGE_LINES_IDLE_MS);
    entry.promise.catch(() => { if (rangeLinesCache.get(key) === entry) rangeLinesCache.delete(key); });
    return entry.promise;
  }
  // A read holds the set for another idle window.
  rangeLinesCache.set(key, cached, RANGE_LINES_IDLE_MS);
  if (Date.now() - cached.at > ttlMs && !cached.refreshing) {
    cached.refreshing = true;
    const next = load();
    next.then(() => { rangeLinesCache.set(key, { at: Date.now(), promise: next }, RANGE_LINES_IDLE_MS); })
      .catch((err) => { cached.refreshing = false; console.warn(`[valueLines] refresh failed for ${key}:`, err); });
  }
  return cached.promise;
}

/** Drop every cached line set: the stored stats or projections were just written. */
export function clearValueLinesCache(): void { valueLinesCache.clear(); rangeLinesCache.clear(); }

/** When the cached line set for a key was loaded (for freshness display). */
export function valueLinesLoadedAt(season: number, basis: string, window = "season"): number | null {
  return valueLinesCache.get(`${season}|${basis}|${window}`)?.at ?? null;
}
export function rangeValueLinesLoadedAt(season: number, start: string, end: string): number | null {
  return rangeLinesCache.get(`${season}|range|${start}|${end}`)?.at ?? null;
}

/** Season actuals ("actuals", gated by VALUE_GATE, or "display", every line) or a rolling window's. */
export function getActualLines(season: number, basis: string, window = "season") {
  // Demo leagues: inside a demo league's clock (server/lib/clock.ts asOfStatsThrough) an actual 2026 line
  // is the season so far, through the last day that has counted, or that window's last days, from the ledger
  // (getRangeValueLines). Other seasons and every request outside a demo league read as before.
  const cut = asOfStatsThrough();
  if (cut && (basis === "actuals" || basis === "display") && Number(cut.slice(0, 4)) === season) {
    const days = WINDOW_DAYS[window];
    const start = days ? new Date(Date.parse(`${cut}T12:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10) : `${season}-03-01`;
    return getRangeValueLines(season, start, cut, { gate: { pa: 0, ip: 0 } }) as Promise<{ hitters: ValStatLine[]; pitchers: ValStatLine[] }>;
  }
  return cachedValueLines(season, basis, window, () => loadFor(season, basis, window));
}

/** One season, basis and window set through the cache, loaded by `load`: Frank's projected sets are kept here too (server/projections/lab/valueLines.ts). */
export function cachedValueLines(season: number, basis: string, window: string, load: () => LinesEntry["promise"]): LinesEntry["promise"] {
  const key = `${season}|${basis}|${window}`;
  const cached = valueLinesCache.get(key);
  const ttl = window !== "season" ? 60 * 60 * 1000 // windows hit statsapi — cache longer
    : season < new Date().getFullYear() && (basis === "actuals" || basis === "display") ? PAST_SEASON_TTL_MS : VALUES_TTL_MS;
  if (!cached) {
    const entry: LinesEntry = { at: Date.now(), promise: load() };
    valueLinesCache.set(key, entry);
    entry.promise.catch(() => { if (valueLinesCache.get(key) === entry) valueLinesCache.delete(key); });
    return entry.promise;
  }
  if (Date.now() - cached.at > ttl && !cached.refreshing) {
    cached.refreshing = true;
    const next = load();
    next.then(() => { valueLinesCache.set(key, { at: Date.now(), promise: next }); })
      .catch((err) => { cached.refreshing = false; console.warn(`[valueLines] refresh failed for ${key}:`, err); });
  }
  return cached.promise;
}

/**
 * The season whose actuals feed a league's player pool: the league's own once
 * it has stat lines, else the most recent season that does. A next-year shell
 * league made before Opening Day reads last season until the
 * new one posts a line.
 */
export async function seasonWithValueLines(season: number, basis = "actuals", window = "season"): Promise<{ season: number; lines: Awaited<ReturnType<typeof getActualLines>> }> {
  for (const s of [season, season - 1, season - 2]) {
    const lines = await getActualLines(s, basis, window).catch(() => null);
    if (lines && ((lines.hitters?.length ?? 0) + (lines.pitchers?.length ?? 0)) > 0) return { season: s, lines };
  }
  return { season, lines: await getActualLines(season, basis, window) };
}
