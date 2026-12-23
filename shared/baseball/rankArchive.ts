/**
 * Player page historical archive (Rankings tab): draft price by season,
 * preseason expert spread, projected vs actual, and rank history since 2015.
 *
 * Pure: takes the rows server/storage/rankArchive.storage.ts reads from the
 * historical_ranking_* and historical_projections tables (plus the season
 * lines the Stats tab already serves) and returns the plain payload
 * GET /api/players/:id/rank-archive sends. The client only lays it out.
 *
 * Display rules:
 *   - never shown: underdog_adp (license unclear), cbs_adp (suspect values),
 *     positional lists, ROS and auction lists, AL-only / NL-only lists.
 *   - outside projections are reference only: raw stat lines, never dollars,
 *     never an input to any FanRanked value (AGENTS.md Valuations).
 *   - every expert rank keeps the URL of the list it came from (the Wayback
 *     capture when the list came from one).
 */
import { medianOf } from "../hosted/scoringExtras";
import { fmt, MON } from "../playerStatsCard";
import { type StatDef, HITTER_ROTO, PITCHER_ROTO } from "../playerStatCurves";

export type ArchiveScoring = "roto" | "points";
/** The Draft Price toggle: experts filter by it; $ Earned and Slot Value use roto unless Points. */
export type ArchiveView = "roto" | "points" | "all";
export type ArchiveSide = "hitter" | "pitcher";
export const ARCHIVE_VIEWS: readonly ArchiveView[] = ["roto", "points", "all"];

/** Sources never displayed: underdog_adp (license unclear), cbs_adp (suspect values). */
export const ARCHIVE_HIDDEN_SOURCES: readonly string[] = ["underdog_adp", "cbs_adp"];
/** List types these modules never show. */
export const ARCHIVE_HIDDEN_LIST_TYPES: readonly string[] = ["ros", "auction"];
export const EARNED_SOURCE_KEY = "fanranked_earned";
export const NFBC_SOURCE_KEY = "fangraphs_nfbc_adp";
/**
 * Every NFBC ADP feed in the archive: FanGraphs' copy (the Wayback import,
 * 2015 to 2026) and FanRanked's own nfc.shgn.com scrape, snapshotted from
 * 2026 on by server/archive/tracking.ts. Both are read as one NFBC series.
 */
export const NFBC_SOURCE_KEYS: readonly string[] = [NFBC_SOURCE_KEY, "nfbc_adp"];
export const RT_SOURCE_KEY = "rtsports_adp";

/** Outside projection systems in display order, with their labels. */
export const PROJECTION_SYSTEMS: readonly { key: string; label: string }[] = [
  { key: "steamer", label: "Steamer" },
  { key: "zips", label: "ZiPS" },
  { key: "atc", label: "ATC" },
  { key: "thebat", label: "THE BAT" },
  { key: "thebatx", label: "THE BAT X" },
  { key: "fangraphsdc", label: "Depth Charts" },
  { key: "zipsdc", label: "ZiPS DC" },
  { key: "oopsy", label: "OOPSY" },
];

// ─── Inputs (storage shapes) ─────────────────────────────────────────────────

/** One historical_ranking_entries row joined to its list. Dates are YYYY-MM-DD. */
export interface ArchiveEntryRow {
  listId: string;
  sourceKey: string;
  sourceName: string;
  expert: string | null;
  listType: string;
  scoring: string;
  positionScope: string;
  season: number;
  asOfDate: string;
  url: string;
  snapshotUrl: string | null;
  rank: number | null;
  adp: number | null;
  value: number | null;
  pos: string | null;
  playerId: string | null;
}

/** One historical_projections row (FanGraphs stat keys). */
export interface ArchiveProjectionRow {
  system: string;
  season: number;
  capture: string;
  asOfDate: string;
  playerType: string;
  stats: Record<string, unknown>;
  snapshotUrl: string | null;
}

/** One season's $ Earned list as a curve: values[rank - 1] = $ earned by the player at that rank. */
export interface EarnedCurve {
  season: number;
  scoring: ArchiveScoring;
  values: (number | null)[];
}

/** One merged MLB season line as server/lib/playerStats.ts serves it (runs, hr, ... ip, wins, era). */
export type SeasonLineRow = Record<string, unknown> & { season: number };

export interface RankArchiveInput {
  playerId: string;
  side: ArchiveSide;
  /** A two-way player (Ohtani): rows must match the page's side. */
  twoWay?: boolean;
  /**
   * The secondary side of a two-way pair (the pitcher row when a hitter row
   * shares his MLBAM id). ADP and expert ranks describe the whole player, so
   * Slot Value and Profit are left out here; $ Earned stays per side.
   */
  twoWaySecondary?: boolean;
  /** The newest season the tables run to (the app year). */
  currentSeason: number;
  entries: ArchiveEntryRow[];
  projections: ArchiveProjectionRow[];
  earnedCurves: EarnedCurve[];
  seasonLines: SeasonLineRow[];
  /** MLB debut date (YYYY-MM-DD) when known. */
  debutDate: string | null;
}

// ─── Output (the route payload) ──────────────────────────────────────────────

export interface ArchiveAdp {
  adp: number;
  date: string;
  url: string;
}

export interface ArchiveExpertDot {
  rank: number;
  scoring: string;
  source: string;
  expert: string | null;
  date: string;
  url: string;
}

export type ArchiveTone = "good" | "bad" | "even";

export interface PriceRow {
  season: number;
  nfbc: ArchiveAdp | null;
  rt: ArchiveAdp | null;
  /** The best (lowest) preseason expert rank, with its list. */
  expertBest: ArchiveExpertDot | null;
  /** Rounded median of the preseason expert ranks. */
  expertMedian: number | null;
  expertCount: number;
  /** Rounded median of Feb-Mar dynasty lists, else of prospect lists (prospect = true). */
  dynasty: { rank: number; prospect: boolean; lists: number } | null;
  /** Season line cells in `lineColumns` order, formatted; null when he had no MLB line. */
  line: string[] | null;
  /** mlb = has a line; minors = before his first MLB season; none = no line otherwise. */
  status: "mlb" | "minors" | "none";
  slotValue: number | null;
  earned: number | null;
  earnedRank: number | null;
  /** Earned minus Slot Value, whole dollars. */
  profit: number | null;
  profitTone: ArchiveTone | null;
}

export interface SpreadSeason {
  season: number;
  dots: ArchiveExpertDot[];
  nfbc: ArchiveAdp | null;
  earned: { rank: number; value: number } | null;
  /** Band ends: the best and worst dot rank (null with fewer than two dots). */
  band: { lo: number; hi: number } | null;
}

export interface ProjectionTableRow {
  system: string;
  label: string;
  date: string;
  url: string | null;
  cells: string[];
}

export interface ProjectionSeason {
  season: number;
  rows: ProjectionTableRow[];
  /** Average of the systems; shown when more than one system projected him. */
  average: string[] | null;
  systemCount: number;
  actual: string[] | null;
  /** Actual minus the average (the single system when only one). */
  delta: { text: string; tone: ArchiveTone }[] | null;
}

export interface MonthlyRankPoint {
  /** YYYY-MM */
  month: string;
  /** Mid-month date the chart places the point at. */
  date: string;
  median: number;
  lo: number;
  hi: number;
  /** Lists that month (each source and expert once, its latest list). */
  n: number;
}

export interface RankTimeline {
  start: string;
  end: string;
  dynasty: MonthlyRankPoint[];
  /** Prospect lists, cut at his MLB debut when it is known. */
  prospect: MonthlyRankPoint[];
  nfbc: ArchiveAdp[];
  debutDate: string | null;
  kpis: {
    firstDynasty: { rank: number; month: string } | null;
    dynastyNow: { rank: number; month: string } | null;
    bestProspect: { rank: number; month: string } | null;
    lowestNfbc: { adp: number; date: string } | null;
  };
}

/** The note under Draft Price on the secondary side of a two-way player. */
export const TWO_WAY_SECONDARY_NOTE = "ADP and expert ranks cover both of his roles; Slot Value and Profit show on his hitter page.";

export interface RankArchive {
  side: ArchiveSide;
  lineColumns: string[];
  /** One line the Draft Price card shows under its table (two-way secondary side), else null. */
  priceNote: string | null;
  /** Draft Price by Season, newest first, one list per toggle view. */
  price: Record<ArchiveView, PriceRow[]>;
  /** Preseason Spread by Season, newest first, one list per toggle view (same seasons in each). */
  spread: Record<ArchiveView, SpreadSeason[]>;
  projections: { columns: string[]; seasons: ProjectionSeason[]; defaultSeason: number | null };
  timeline: RankTimeline;
}

// ─── Formatting (shared by every surface that shows these numbers) ───────────

const MISSING = "-";
/** "$53", "-$4"; whole dollars. */
export function fmtDollars(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return MISSING;
  const r = Math.round(v);
  return r < 0 ? `-$${-r}` : `$${r}`;
}
/** "+$12", "-$4", "$0". */
export function fmtSignedDollars(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return MISSING;
  const r = Math.round(v);
  return r > 0 ? `+$${r}` : r < 0 ? `-$${-r}` : "$0";
}
/** ADP to one decimal: "1.6", "142.3". */
export function fmtAdp(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? MISSING : v.toFixed(1);
}
/** "#3"; a median of 14.5 shows as #15. */
export function fmtRank(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? MISSING : `#${Math.round(v)}`;
}
/** "2020-02" or "2020-02-15" -> "Feb 2020". */
export function monthYearLabel(isoOrMonth: string): string {
  return `${MON[Number(isoOrMonth.slice(5, 7)) - 1]} ${isoOrMonth.slice(0, 4)}`;
}

// ─── Row selection ───────────────────────────────────────────────────────────

const dateOf = (d: string) => String(d).slice(0, 10);
const listUrl = (r: { url: string; snapshotUrl: string | null }) => r.snapshotUrl || r.url;
const LEAGUE_ONLY = /\b(AL|NL)-only\b/i;

/** May this list appear in the archive modules at all? */
export function isArchiveDisplayable(r: Pick<ArchiveEntryRow, "sourceKey" | "sourceName" | "expert" | "listType" | "positionScope">): boolean {
  if (r.positionScope !== "overall") return false;
  if (ARCHIVE_HIDDEN_SOURCES.includes(r.sourceKey)) return false;
  if (ARCHIVE_HIDDEN_LIST_TYPES.includes(r.listType)) return false;
  return !LEAGUE_ONLY.test(`${r.sourceName} ${r.expert ?? ""}`);
}

const PITCHER_TOKENS = new Set(["SP", "RP", "P"]);
/** Does a printed position ("SP", "DH", "OF/SS") belong to this side? Blank positions match either side. */
function posMatchesSide(pos: string | null, side: ArchiveSide): boolean {
  if (!pos) return true;
  const pitcher = pos.toUpperCase().split(/[^A-Z0-9]+/).some((t) => PITCHER_TOKENS.has(t));
  return pitcher === (side === "pitcher");
}

/**
 * The player's rows, one per list. Rows tied to another player id are
 * dropped; when a list holds two rows for one MLBAM id (Ohtani's DH and SP
 * rows) the one tied to this player, else the one whose position matches the
 * page's side, wins. For a two-way player (`twoWay`) an unlinked lone row
 * must also match the side, so the SP page never shows the DH's ranks.
 */
export function pickPlayerRows(rows: ArchiveEntryRow[], playerId: string, side: ArchiveSide, twoWay = false): ArchiveEntryRow[] {
  const byList = new Map<string, ArchiveEntryRow[]>();
  for (const r of rows) {
    if (r.playerId != null && r.playerId !== playerId) continue;
    const g = byList.get(r.listId);
    if (g) g.push(r);
    else byList.set(r.listId, [r]);
  }
  const out: ArchiveEntryRow[] = [];
  for (const g of Array.from(byList.values())) {
    if (g.length === 1) {
      if (!twoWay || g[0].playerId === playerId || posMatchesSide(g[0].pos, side)) out.push(g[0]);
      continue;
    }
    const pick = g.find((r) => r.playerId === playerId && posMatchesSide(r.pos, side)) ?? g.find((r) => posMatchesSide(r.pos, side)) ?? g.find((r) => r.playerId === playerId);
    if (pick) out.push(pick);
  }
  return out;
}

/** A row's rank-like figure: ADP lists carry the pick in adp, everything else in rank. */
const rankOf = (r: ArchiveEntryRow): number | null => (r.listType === "adp" ? (r.adp ?? r.rank) : r.rank);

/** Latest row per key (ties broken by URL so the pick is stable). */
function latestPer(rows: ArchiveEntryRow[], keyOf: (r: ArchiveEntryRow) => string): ArchiveEntryRow[] {
  const best = new Map<string, ArchiveEntryRow>();
  for (const r of rows) {
    const k = keyOf(r);
    const cur = best.get(k);
    if (!cur || dateOf(r.asOfDate) > dateOf(cur.asOfDate) || (dateOf(r.asOfDate) === dateOf(cur.asOfDate) && listUrl(r) < listUrl(cur))) best.set(k, r);
  }
  return Array.from(best.values());
}

const inWindow = (r: ArchiveEntryRow, from: string, to: string) => dateOf(r.asOfDate) >= from && dateOf(r.asOfDate) <= to;
const sourceExpertKey = (r: ArchiveEntryRow) => `${r.sourceKey}|${r.expert ?? ""}`;
const toAdp = (r: ArchiveEntryRow): ArchiveAdp | null => {
  const v = rankOf(r);
  return v == null ? null : { adp: v, date: dateOf(r.asOfDate), url: listUrl(r) };
};
const toDot = (r: ArchiveEntryRow): ArchiveExpertDot => ({
  rank: r.rank as number,
  scoring: r.scoring,
  source: r.sourceName,
  expert: r.expert,
  date: dateOf(r.asOfDate),
  url: listUrl(r),
});

/** The last March reading of an ADP source in a season (the latest March list he is on). */
export function lastMarchAdp(rows: ArchiveEntryRow[], season: number): ArchiveAdp | null {
  const march = rows.filter((r) => dateOf(r.asOfDate).startsWith(`${season}-03`) && rankOf(r) != null);
  const [latest] = latestPer(march, () => "one");
  return latest ? toAdp(latest) : null;
}

/** Each source and expert's latest overall redraft list dated Jan 15 to Mar 31 of the season, filtered by the view. */
export function preseasonExperts(redraft: ArchiveEntryRow[], season: number, view: ArchiveView): ArchiveExpertDot[] {
  const rows = redraft.filter((r) => r.rank != null && inWindow(r, `${season}-01-15`, `${season}-03-31`) && (view === "all" || r.scoring === view));
  return latestPer(rows, (r) => `${sourceExpertKey(r)}|${r.scoring}`)
    .map(toDot)
    .sort((a, b) => a.rank - b.rank || a.source.localeCompare(b.source));
}

/** Median of each source's latest list dated Feb 1 to Mar 31 (dynasty, else prospect). */
export function marchDynasty(dynasty: ArchiveEntryRow[], prospect: ArchiveEntryRow[], season: number): PriceRow["dynasty"] {
  const pick = (rows: ArchiveEntryRow[]) => latestPer(rows.filter((r) => r.rank != null && inWindow(r, `${season}-02-01`, `${season}-03-31`)), sourceExpertKey);
  const dyn = pick(dynasty);
  if (dyn.length) return { rank: Math.round(medianOf(dyn.map((r) => r.rank as number)) as number), prospect: false, lists: dyn.length };
  const pro = pick(prospect);
  if (pro.length) return { rank: Math.round(medianOf(pro.map((r) => r.rank as number)) as number), prospect: true, lists: pro.length };
  return null;
}

/** $ Earned at rank round(adp) in that season's list: what the player who finished at his draft slot earned. */
export function slotValueAt(curves: EarnedCurve[], season: number, scoring: ArchiveScoring, adp: number | null): number | null {
  if (adp == null || !Number.isFinite(adp)) return null;
  const curve = curves.find((c) => c.season === season && c.scoring === scoring);
  if (!curve) return null;
  return curve.values[Math.max(1, Math.round(adp)) - 1] ?? null;
}

/** Earned minus Slot Value in whole dollars, with its tone. */
export function profitOf(earned: number | null, slot: number | null): { profit: number | null; tone: ArchiveTone | null } {
  if (earned == null || slot == null) return { profit: null, tone: null };
  const p = Math.round(earned - slot);
  return { profit: p, tone: p > 0 ? "good" : p < 0 ? "bad" : "even" };
}

const earnedScoringFor = (view: ArchiveView): ArchiveScoring => (view === "points" ? "points" : "roto");

// ─── Season lines ────────────────────────────────────────────────────────────

const IP_DEF: StatDef = ["IP", "ip", "f1"];
const lineDefsFor = (side: ArchiveSide): StatDef[] => (side === "pitcher" ? [IP_DEF, ...PITCHER_ROTO] : HITTER_ROTO);
const numOr = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** Innings stored in box-score notation (192.1 = 192 1/3) as true innings. */
export function boxInningsToDecimal(ip: number | null): number | null {
  if (ip == null) return null;
  const whole = Math.trunc(ip);
  return whole + Math.round((ip - whole) * 10) / 3;
}

// ─── Projected vs Actual ─────────────────────────────────────────────────────

type ProjCol = { label: string; proj: string; actual: (l: SeasonLineRow) => number | null; format: (v: number) => string; lowerIsBetter?: boolean; deltaFormat: (v: number) => string };
const signed = (body: (v: number) => string) => (v: number) => `${v > 0 ? "+" : v < 0 ? "-" : ""}${body(Math.abs(v))}`;
const intFmt = (v: number) => String(Math.round(v));
const rate3 = (v: number) => v.toFixed(3).replace(/^0/, "");
const rate2 = (v: number) => v.toFixed(2);
const HITTER_PROJ: ProjCol[] = [
  { label: "PA", proj: "PA", actual: (l) => numOr(l.pa), format: intFmt, deltaFormat: signed(intFmt) },
  { label: "R", proj: "R", actual: (l) => numOr(l.runs), format: intFmt, deltaFormat: signed(intFmt) },
  { label: "HR", proj: "HR", actual: (l) => numOr(l.hr), format: intFmt, deltaFormat: signed(intFmt) },
  { label: "RBI", proj: "RBI", actual: (l) => numOr(l.rbi), format: intFmt, deltaFormat: signed(intFmt) },
  { label: "SB", proj: "SB", actual: (l) => numOr(l.sb), format: intFmt, deltaFormat: signed(intFmt) },
  { label: "AVG", proj: "AVG", actual: (l) => numOr(l.avg), format: rate3, deltaFormat: signed(rate3) },
  { label: "OPS", proj: "OPS", actual: (l) => numOr(l.ops), format: rate3, deltaFormat: signed(rate3) },
];
const PITCHER_PROJ: ProjCol[] = [
  { label: "IP", proj: "IP", actual: (l) => boxInningsToDecimal(numOr(l.ip)), format: (v) => fmt.ip(v), deltaFormat: signed((v) => fmt.ip(v)) },
  { label: "W", proj: "W", actual: (l) => numOr(l.wins), format: intFmt, deltaFormat: signed(intFmt) },
  { label: "SV", proj: "SV", actual: (l) => numOr(l.saves), format: intFmt, deltaFormat: signed(intFmt) },
  { label: "SO", proj: "SO", actual: (l) => numOr(l.so), format: intFmt, deltaFormat: signed(intFmt) },
  { label: "ERA", proj: "ERA", actual: (l) => numOr(l.era), format: rate2, lowerIsBetter: true, deltaFormat: signed(rate2) },
  { label: "WHIP", proj: "WHIP", actual: (l) => numOr(l.whip), format: rate2, lowerIsBetter: true, deltaFormat: signed(rate2) },
];

const cell = (v: number | null, f: (v: number) => string) => (v == null ? MISSING : f(v));

/** Projected vs Actual: each system's final capture per season, their average, his actual line and the gap. */
export function projectionSeasons(projections: ArchiveProjectionRow[], side: ArchiveSide, lines: Map<number, SeasonLineRow>): ProjectionSeason[] {
  const cols = side === "pitcher" ? PITCHER_PROJ : HITTER_PROJ;
  const order = new Map(PROJECTION_SYSTEMS.map((s, i) => [s.key, i]));
  const bySeason = new Map<number, Map<string, ArchiveProjectionRow>>();
  for (const p of projections) {
    if (p.capture !== "final" || p.playerType !== side || !order.has(p.system)) continue;
    const m = bySeason.get(p.season) ?? new Map<string, ArchiveProjectionRow>();
    const cur = m.get(p.system);
    if (!cur || dateOf(p.asOfDate) > dateOf(cur.asOfDate)) m.set(p.system, p);
    bySeason.set(p.season, m);
  }
  const out: ProjectionSeason[] = [];
  for (const season of Array.from(bySeason.keys()).sort((a, b) => b - a)) {
    const systems = Array.from(bySeason.get(season)!.values()).sort((a, b) => order.get(a.system)! - order.get(b.system)!);
    const values = systems.map((s) => cols.map((c) => numOr(s.stats[c.proj])));
    const avg = cols.map((_, i) => {
      const v = values.map((row) => row[i]).filter((x): x is number => x != null);
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    });
    const line = lines.get(season);
    const actual = line ? cols.map((c) => c.actual(line)) : null;
    out.push({
      season,
      rows: systems.map((s, k) => ({
        system: s.system,
        label: PROJECTION_SYSTEMS[order.get(s.system)!].label,
        date: dateOf(s.asOfDate),
        url: s.snapshotUrl,
        cells: cols.map((c, i) => cell(values[k][i], c.format)),
      })),
      average: systems.length > 1 ? cols.map((c, i) => cell(avg[i], c.format)) : null,
      systemCount: systems.length,
      actual: actual ? cols.map((c, i) => cell(actual[i], c.format)) : null,
      delta: actual
        ? cols.map((c, i) => {
            const a = actual[i];
            const p = avg[i];
            if (a == null || p == null) return { text: "", tone: "even" as const };
            const d = a - p;
            const better = c.lowerIsBetter ? d < 0 : d > 0;
            const worse = c.lowerIsBetter ? d > 0 : d < 0;
            const text = c.deltaFormat(d);
            // A gap that rounds to nothing ("+0", "+.000") reads as even.
            if (!/[1-9]/.test(text)) return { text: c.format(0), tone: "even" as const };
            return { text, tone: better ? ("good" as const) : worse ? ("bad" as const) : ("even" as const) };
          })
        : null,
    });
  }
  return out;
}

// ─── Rank history ────────────────────────────────────────────────────────────

/** Monthly median, range and list count: each source and expert counted once a month (its latest list). */
export function monthlyRanks(rows: ArchiveEntryRow[]): MonthlyRankPoint[] {
  const byMonth = new Map<string, ArchiveEntryRow[]>();
  for (const r of rows) {
    if (r.rank == null) continue;
    const m = dateOf(r.asOfDate).slice(0, 7);
    const g = byMonth.get(m);
    if (g) g.push(r);
    else byMonth.set(m, [r]);
  }
  return Array.from(byMonth.keys())
    .sort()
    .map((month) => {
      const ranks = latestPer(byMonth.get(month)!, sourceExpertKey).map((r) => r.rank as number);
      return { month, date: `${month}-15`, median: medianOf(ranks) as number, lo: Math.min(...ranks), hi: Math.max(...ranks), n: ranks.length };
    });
}

/** Every NFBC reading, one per date, oldest first. */
function nfbcSeries(rows: ArchiveEntryRow[]): ArchiveAdp[] {
  return latestPer(rows, (r) => dateOf(r.asOfDate))
    .map(toAdp)
    .filter((a): a is ArchiveAdp => a != null)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function rankTimeline(dynastyRows: ArchiveEntryRow[], prospectRows: ArchiveEntryRow[], nfbcRows: ArchiveEntryRow[], debutDate: string | null, currentSeason: number): RankTimeline {
  const dynasty = monthlyRanks(dynastyRows);
  const prospect = monthlyRanks(debutDate ? prospectRows.filter((r) => dateOf(r.asOfDate) <= debutDate) : prospectRows);
  const nfbc = nfbcSeries(nfbcRows);
  const dates = [...dynasty.map((p) => p.date), ...prospect.map((p) => p.date), ...nfbc.map((p) => p.date)].sort();
  const endFloor = `${currentSeason}-10-31`;
  const start = dates.length ? `${dates[0].slice(0, 4)}-01-01` : `${currentSeason}-01-01`;
  const end = dates.length && dates[dates.length - 1] > endFloor ? dates[dates.length - 1] : endFloor;
  const bestPro = prospect.reduce<MonthlyRankPoint | null>((b, p) => (!b || p.lo < b.lo ? p : b), null);
  const lowNfbc = nfbc.reduce<ArchiveAdp | null>((b, p) => (!b || p.adp < b.adp ? p : b), null);
  const first = dynasty[0];
  const last = dynasty[dynasty.length - 1];
  return {
    start,
    end,
    dynasty,
    prospect,
    nfbc,
    debutDate,
    kpis: {
      firstDynasty: first ? { rank: Math.round(first.median), month: first.month } : null,
      dynastyNow: last ? { rank: Math.round(last.median), month: last.month } : null,
      bestProspect: bestPro ? { rank: bestPro.lo, month: bestPro.month } : null,
      lowestNfbc: lowNfbc ? { adp: lowNfbc.adp, date: lowNfbc.date } : null,
    },
  };
}

/**
 * $ Earned per season for one scoring, from rows already picked for the
 * player (pickPlayerRows + isArchiveDisplayable): the first earned row of
 * that season with both a value and a rank.
 */
export function earnedPerSeason(rows: readonly ArchiveEntryRow[], scoring: ArchiveScoring): Map<number, { value: number; rank: number }> {
  const out = new Map<number, { value: number; rank: number }>();
  for (const r of rows) {
    if (r.sourceKey !== EARNED_SOURCE_KEY || r.listType !== "earned" || r.scoring !== scoring || r.value == null || r.rank == null) continue;
    if (!out.has(r.season)) out.set(r.season, { value: r.value, rank: r.rank });
  }
  return out;
}

// ─── The payload ─────────────────────────────────────────────────────────────

export function buildRankArchive(input: RankArchiveInput): RankArchive {
  const { side, currentSeason } = input;
  const rows = pickPlayerRows(input.entries, input.playerId, side, input.twoWay ?? false).filter(isArchiveDisplayable);
  const of = (pred: (r: ArchiveEntryRow) => boolean) => rows.filter(pred);
  const nfbcRows = of((r) => NFBC_SOURCE_KEYS.includes(r.sourceKey));
  const rtRows = of((r) => r.sourceKey === RT_SOURCE_KEY);
  const redraft = of((r) => r.listType === "redraft");
  const dynastyRows = of((r) => r.listType === "dynasty");
  const prospectRows = of((r) => r.listType === "prospect");
  const earnedRows = of((r) => r.sourceKey === EARNED_SOURCE_KEY && r.listType === "earned");

  const lines = new Map<number, SeasonLineRow>();
  for (const l of input.seasonLines) if (Number.isFinite(Number(l.season))) lines.set(Number(l.season), l);
  const mlbSeasons = Array.from(lines.keys());
  const firstMlb = mlbSeasons.length ? Math.min(...mlbSeasons) : null;
  const defs = lineDefsFor(side);

  const archiveSeasons = [...rows.map((r) => r.season), ...input.projections.filter((p) => p.playerType === side).map((p) => p.season)].filter((s) => s <= currentSeason);
  const firstSeason = archiveSeasons.length ? Math.min(...archiveSeasons) : null;
  const seasons: number[] = [];
  if (firstSeason != null) for (let y = currentSeason; y >= firstSeason; y--) seasons.push(y);

  const earnedBy = { roto: earnedPerSeason(earnedRows, "roto"), points: earnedPerSeason(earnedRows, "points") };
  const earnedOf = (season: number, scoring: ArchiveScoring) => earnedBy[scoring].get(season) ?? null;
  const rtFor = (scoring: ArchiveScoring) => rtRows.filter((r) => r.scoring === scoring);

  const price = {} as Record<ArchiveView, PriceRow[]>;
  const spread = {} as Record<ArchiveView, SpreadSeason[]>;
  const spreadSeasons = seasons.filter((y) => preseasonExperts(redraft, y, "all").length > 0);
  for (const view of ARCHIVE_VIEWS) {
    const sc = earnedScoringFor(view);
    const priceRows: PriceRow[] = [];
    for (const season of seasons) {
      const nfbc = lastMarchAdp(nfbcRows, season);
      const rt = lastMarchAdp(rtFor(sc), season);
      const experts = preseasonExperts(redraft, season, view);
      const earned = earnedOf(season, sc);
      // A whole-player ADP priced against one side's $ Earned would be wrong on the secondary side.
      const slotValue = input.twoWaySecondary ? null : slotValueAt(input.earnedCurves, season, sc, nfbc?.adp ?? rt?.adp ?? null);
      const line = lines.get(season);
      const { profit, tone } = profitOf(earned?.value ?? null, earned ? slotValue : null);
      priceRows.push({
        season,
        nfbc,
        rt,
        expertBest: experts[0] ?? null,
        expertMedian: experts.length ? Math.round(medianOf(experts.map((e) => e.rank)) as number) : null,
        expertCount: experts.length,
        dynasty: marchDynasty(dynastyRows, prospectRows, season),
        line: line ? defs.map(([, key, f]) => fmt[f](line[key])) : null,
        status: line ? "mlb" : firstMlb == null || season < firstMlb ? "minors" : "none",
        slotValue,
        earned: earned?.value ?? null,
        earnedRank: earned?.rank ?? null,
        profit,
        profitTone: tone,
      });
    }
    price[view] = priceRows;
    spread[view] = spreadSeasons.map((season) => {
      const dots = preseasonExperts(redraft, season, view);
      return {
        season,
        dots,
        nfbc: lastMarchAdp(nfbcRows, season),
        earned: earnedOf(season, sc),
        band: dots.length > 1 ? { lo: dots[0].rank, hi: dots[dots.length - 1].rank } : null,
      };
    });
  }

  const projSeasons = projectionSeasons(input.projections, side, lines);
  const withActual = projSeasons.find((s) => s.actual != null);

  return {
    side,
    lineColumns: defs.map(([label]) => label),
    priceNote: input.twoWaySecondary ? TWO_WAY_SECONDARY_NOTE : null,
    price,
    spread,
    projections: {
      columns: (side === "pitcher" ? PITCHER_PROJ : HITTER_PROJ).map((c) => c.label),
      seasons: projSeasons,
      defaultSeason: withActual?.season ?? projSeasons[0]?.season ?? null,
    },
    timeline: rankTimeline(dynastyRows, prospectRows, nfbcRows, input.debutDate, currentSeason),
  };
}

/** Which archive modules have anything to show (each card hides itself otherwise). */
export function archiveSections(a: RankArchive | undefined) {
  const price = a?.price.all ?? [];
  return {
    seasons: price.some((r) => r.nfbc || r.rt || r.expertCount > 0 || r.dynasty || r.earned != null),
    spread: (a?.spread.all.length ?? 0) > 0,
    projections: (a?.projections.seasons.length ?? 0) > 0,
    history: !!a && (a.timeline.dynasty.length > 0 || a.timeline.prospect.length > 0 || a.timeline.nfbc.length > 0),
  };
}

/* ------------------------------------------------ prospect consensus ---- */

/** One historical prospect-list entry with an MLBAM id (the pedigree pool and the write path's archive fallback read these). */
export interface ProspectConsensusRow {
  season: number;
  sourceKey: string;
  asOfDate: string;
  /** Tie-break when a source published two lists on one date. */
  importedAt: string;
  mlbamId: string;
  rank: number;
  pos: string | null;
  playerName: string;
}

/** A player's consensus prospect rank in one archive season. */
export interface ProspectConsensus {
  season: number;
  mlbamId: string;
  /** Median of his latest rank per source. */
  rank: number;
  sources: number;
  /** Every list that ranked him gave a pitcher position (SP, RP, P, LHP, RHP). */
  pitcherOnly: boolean;
  /** Name as the first list printed it. */
  name: string;
}

const PITCHER_POS_CODE = /^(SP|RP|P|LHP|RHP)$/i;
const isPitcherPos = (pos: string | null): boolean => !!pos && pos.split(/[/,\s]+/).filter(Boolean).every((p) => PITCHER_POS_CODE.test(p));

/** `season|mlbamId`, the key of prospectConsensusByPlayer's map. */
export const prospectConsensusKey = (season: number, mlbamId: string): string => `${season}|${mlbamId}`;

/**
 * Consensus prospect rank per (season, player) from overall prospect lists
 *: for each source, the latest list IN
 * WHICH THE PLAYER APPEARS that season (greatest as_of_date, ties by
 * imported_at), then the median across sources, players on at least
 * `minSources` sources. Per-player latest, not the source's latest list, so a
 * source whose last list is a top 60 keeps the players it ranked 61 and up
 * earlier in the year.
 */
export function prospectConsensusByPlayer(rows: readonly ProspectConsensusRow[], minSources = 2): Map<string, ProspectConsensus> {
  const latest = new Map<string, Map<string, ProspectConsensusRow>>(); // season|mlbam -> source -> latest row
  for (const r of rows) {
    if (!(r.rank > 0) || !r.mlbamId) continue;
    const key = prospectConsensusKey(r.season, r.mlbamId);
    let bySource = latest.get(key);
    if (!bySource) latest.set(key, (bySource = new Map()));
    const cur = bySource.get(r.sourceKey);
    if (!cur || r.asOfDate > cur.asOfDate || (r.asOfDate === cur.asOfDate && r.importedAt > cur.importedAt)) bySource.set(r.sourceKey, r);
  }
  const out = new Map<string, ProspectConsensus>();
  for (const [key, bySource] of latest) {
    if (bySource.size < minSources) continue;
    const picks = Array.from(bySource.values());
    const rank = medianOf(picks.map((p) => p.rank));
    if (rank == null) continue;
    out.set(key, { season: picks[0].season, mlbamId: picks[0].mlbamId, rank, sources: picks.length, pitcherOnly: picks.every((p) => isPitcherPos(p.pos)), name: picks[0].playerName });
  }
  return out;
}
