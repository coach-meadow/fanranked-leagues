/**
 * What the player page's Splits card shows: the splits and their groups, the
 * columns and stats it can draw, and the "better or worse than his season"
 * comparison it colors by. The lines themselves are counted from Baseball
 * Savant's pitches in ./savantSplits.ts. Pure: plain values in and out, safe
 * for client and server.
 */

export type SplitsKind = "hitter" | "pitcher";

export const SPLIT_MONTH_KEYS = ["mar", "apr", "may", "jun", "jul", "aug", "sep", "oct"] as const;
export type SplitMonthKey = (typeof SPLIT_MONTH_KEYS)[number];
export type SplitKey =
  | "all"
  | "vl" | "vr"
  | "h" | "a"
  | "vlh" | "vla" | "vrh" | "vra"
  | "pre" | "post"
  | SplitMonthKey;

// ─── Lines ────────────────────────────────────────────────────────────────

/** A split as the card shows it. Rates are null when their denominator is 0.
 *  Every *Pct field is a percent (24.3 = 24.3%). */
export interface SplitLine {
  pa: number;
  ab: number;
  h: number;
  doubles: number;
  triples: number;
  hr: number;
  bb: number;
  so: number;
  hbp: number;
  sf: number;
  avg: number | null;
  obp: number | null;
  slg: number | null;
  ops: number | null;
  woba: number | null;
  xwoba: number | null;
  kPct: number | null;
  bbPct: number | null;
  avgEv: number | null;
  barrelPct: number | null;
  hardHitPct: number | null;
  bbe: number;
}

export type SplitLines = Partial<Record<SplitKey, SplitLine>>;

export type SplitsSeason = number | "career";

/** GET /api/players/:id/splits response. */
export interface PlayerSplitsPayload {
  /** The season these splits cover; null when he has no Statcast-era MLB season. */
  season: SplitsSeason | null;
  kind: SplitsKind;
  /** Seasons with MLB stat lines (Statcast era), newest first. Career covers all of them. */
  seasons: number[];
  splits: SplitLines;
  /** The season (or career) line, same values as splits.all. */
  totals: SplitLine | null;
  source: "statcast";
}

// ─── Groups and labels ────────────────────────────────────────────────────

export type SplitGroupId = "plat" | "venue" | "pv" | "half" | "mon";
export interface SplitGroup {
  id: SplitGroupId;
  label: string;
  items: { key: SplitKey; label: string }[];
}

const MONTH_LABELS: Record<SplitMonthKey, string> = {
  mar: "March", apr: "April", may: "May", jun: "June",
  jul: "July", aug: "August", sep: "September", oct: "October",
};
export const SPLIT_MONTH_SHORT: Record<SplitMonthKey, string> = {
  mar: "Mar", apr: "Apr", may: "May", jun: "Jun", jul: "Jul", aug: "Aug", sep: "Sep", oct: "Oct",
};

/** Opponent-hand labels: hitters face pitchers (LHP / RHP), pitchers face batters (LHB / RHB). */
export function platoonLabels(kind: SplitsKind): { vl: string; vr: string } {
  return kind === "pitcher" ? { vl: "vs LHB", vr: "vs RHB" } : { vl: "vs LHP", vr: "vs RHP" };
}

/** The table's split groups in display order. */
export function splitGroups(kind: SplitsKind): SplitGroup[] {
  const { vl, vr } = platoonLabels(kind);
  return [
    { id: "plat", label: "Platoon", items: [{ key: "vl", label: vl }, { key: "vr", label: vr }] },
    { id: "venue", label: "Home / Away", items: [{ key: "h", label: "Home" }, { key: "a", label: "Away" }] },
    {
      id: "pv",
      label: "Platoon × Venue",
      items: [
        { key: "vlh", label: `${vl} at Home` }, { key: "vla", label: `${vl} Away` },
        { key: "vrh", label: `${vr} at Home` }, { key: "vra", label: `${vr} Away` },
      ],
    },
    { id: "half", label: "All-Star Break", items: [{ key: "pre", label: "Pre-All-Star" }, { key: "post", label: "Post-All-Star" }] },
    { id: "mon", label: "By Month", items: SPLIT_MONTH_KEYS.map((m) => ({ key: m, label: MONTH_LABELS[m] })) },
  ];
}

// ─── Every Split's columns ────────────────────────────────────────────────

/** Every Split's two column sets: Standard (the box line and slash) and Quality (wOBA, xwOBA and the batted-ball rates). */
export type SplitColumnSet = "std" | "qual";

/**
 * One column of the Every Split table: the SplitLine field it shows, its label, how it prints (a whole number, a rate
 * without its leading zero, or a percent / mph to the tenth), `tone` when it is colored against the season line
 * (splitTone), and `stat`, the value line field it is for each side (shared/hosted/ledgerLines.ts categoryLineField),
 * so a league's categories can be marked: a pitcher's line is what batters did against him. The player page's Splits
 * card and the app's splits read this one list.
 */
export interface SplitColumn {
  key: keyof SplitLine;
  label: string;
  format: "int" | "rate" | "tenth";
  tone?: SplitStat;
  stat?: Partial<Record<SplitsKind, string>>;
}

const bothSides = (field: string) => ({ hitter: field, pitcher: field });

export const SPLIT_COLUMNS: Readonly<Record<SplitColumnSet, readonly SplitColumn[]>> = {
  std: [
    { key: "pa", label: "PA", format: "int", stat: { hitter: "pa" } },
    { key: "ab", label: "AB", format: "int", stat: { hitter: "ab" } },
    { key: "h", label: "H", format: "int", stat: { hitter: "hits", pitcher: "h" } },
    { key: "doubles", label: "2B", format: "int", stat: { hitter: "doubles" } },
    { key: "hr", label: "HR", format: "int", stat: { hitter: "hr", pitcher: "hra" } },
    { key: "bb", label: "BB", format: "int", stat: bothSides("bb") },
    { key: "so", label: "SO", format: "int", stat: bothSides("so") },
    { key: "avg", label: "AVG", format: "rate", stat: { hitter: "avg" } },
    { key: "obp", label: "OBP", format: "rate", stat: { hitter: "obp" } },
    { key: "slg", label: "SLG", format: "rate", stat: { hitter: "slg" } },
    { key: "ops", label: "OPS", format: "rate", tone: "ops", stat: { hitter: "ops" } },
  ],
  qual: [
    { key: "pa", label: "PA", format: "int" },
    { key: "woba", label: "wOBA", format: "rate", tone: "woba" },
    { key: "xwoba", label: "xwOBA", format: "rate", tone: "xwoba" },
    { key: "kPct", label: "K %", format: "tenth" },
    { key: "bbPct", label: "BB %", format: "tenth" },
    { key: "avgEv", label: "Avg EV", format: "tenth" },
    { key: "barrelPct", label: "Barrel %", format: "tenth" },
    { key: "hardHitPct", label: "Hard-Hit %", format: "tenth" },
    { key: "bbe", label: "BBE", format: "int" },
  ],
};

// ─── Comparison to the season line ───────────────────────────────────────

export type SplitStat = "ops" | "avg" | "obp" | "slg" | "hr" | "woba" | "xwoba" | "kPct" | "bbPct";

/**
 * The grid / month-chart stats. `span` is the delta (in the stat's rate
 * units: HR per PA for HR, percent points for K % and BB %) at which a grid
 * cell reaches full color. `hitterLowerIsBetter` marks stats where less is
 * better for a hitter; a pitcher's view is always the reverse.
 */
export const SPLIT_STATS: Readonly<Record<SplitStat, { label: string; span: number; hitterLowerIsBetter?: boolean }>> = {
  ops: { label: "OPS", span: 0.35 },
  avg: { label: "AVG", span: 0.12 },
  obp: { label: "OBP", span: 0.12 },
  slg: { label: "SLG", span: 0.25 },
  hr: { label: "HR", span: 0.035 },
  woba: { label: "wOBA", span: 0.12 },
  xwoba: { label: "xwOBA", span: 0.12 },
  kPct: { label: "K %", span: 12, hitterLowerIsBetter: true },
  bbPct: { label: "BB %", span: 8 },
};
export const SPLIT_STAT_ORDER: readonly SplitStat[] = ["ops", "avg", "obp", "slg", "hr", "woba", "xwoba", "kPct", "bbPct"];

/** Within this share of `span`, a split reads as even with the season (neutral cell). */
const EVEN_SHARE = 0.08;
/** Table coloring: OPS / wOBA / xwOBA at least this far from the season line. */
export const SPLIT_TABLE_TONE_DELTA = 0.05;
/** Splits under this many PA are a thin sample (faded rows and bars). */
export const THIN_SPLIT_PA = 50;

/** The value a stat displays (HR is the count). */
export function splitStatValue(stat: SplitStat, line: SplitLine): number | null {
  return line[stat];
}

/** The value a stat is compared by (HR compares per PA so a small split is not "worse" for size). */
function splitStatRate(stat: SplitStat, line: SplitLine): number | null {
  if (stat === "hr") return line.pa > 0 ? line.hr / line.pa : null;
  return line[stat];
}

export interface SplitComparison {
  /** Split minus season, in rate units (positive = more of the stat). */
  delta: number;
  /** Better for this player than his season line (ties count as better). */
  better: boolean;
  /** Too close to call: a neutral grid cell. */
  even: boolean;
  /** 0..1 color strength (|delta| / span, capped). */
  intensity: number;
}

const lowerIsBetter = (stat: SplitStat, kind: SplitsKind) =>
  (SPLIT_STATS[stat].hitterLowerIsBetter ?? false) !== (kind === "pitcher");

/** How a split compares with the season line on one stat, from this player's side of the ball. */
export function compareToSeason(stat: SplitStat, split: SplitLine, season: SplitLine, kind: SplitsKind): SplitComparison | null {
  const a = splitStatRate(stat, split);
  const b = splitStatRate(stat, season);
  if (a == null || b == null) return null;
  const delta = a - b;
  const span = SPLIT_STATS[stat].span;
  return {
    delta,
    better: lowerIsBetter(stat, kind) ? delta <= 0 : delta >= 0,
    even: Math.abs(delta) < span * EVEN_SHARE,
    intensity: Math.min(1, Math.abs(delta) / span),
  };
}

export type SplitTone = "better" | "worse" | null;
/** The table colors only these columns. */
export const SPLIT_TONE_STATS: readonly SplitStat[] = ["ops", "woba", "xwoba"];

/** Table cell tone: OPS / wOBA / xwOBA at least SPLIT_TABLE_TONE_DELTA better or worse than the season. */
export function splitTone(stat: SplitStat, split: SplitLine, season: SplitLine, kind: SplitsKind): SplitTone {
  if (!SPLIT_TONE_STATS.includes(stat)) return null;
  const c = compareToSeason(stat, split, season, kind);
  if (!c || Math.abs(c.delta) < SPLIT_TABLE_TONE_DELTA - 1e-9) return null;
  return c.better ? "better" : "worse";
}

export const isThinSplit = (line: SplitLine): boolean => line.pa < THIN_SPLIT_PA;

/** Plate appearances per home run, rounded; null with no HR. */
export function paPerHr(line: SplitLine): number | null {
  return line.hr > 0 ? Math.round(line.pa / line.hr) : null;
}
