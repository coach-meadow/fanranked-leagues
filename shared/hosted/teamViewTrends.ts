/**
 * The desktop Team tab's Trends view: a Recent
 * Form sparkline per row, then each metric over the window with its change from the season under it.
 *
 *  - Hitters: AVG, OPS, HR, SB and RBI per 600 plate appearances, and K %.
 *  - Pitchers: ERA, WHIP, K %, BB % and K-BB % (per batter faced).
 *  - Recent Form: hitters, the rolling 7-game OPS game by game since the 30-day window's start against the season's
 *    OPS (dashed); starters, their last 10 Game Scores (Bill James v1, 50 average); relievers, their last 14 outings
 *    (green scoreless, red with runs, solid when a save).
 *
 * The lines are the player pool's value lines (raw statsapi keys: pa, ab, hits, so, bf or tbf ...); the game rows are
 * the player's MLB game log (server/lib/playerGameLog.ts). Pure.
 */
import type { ViewCells } from "./teamViewCells";

type Raw = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const per = (a: unknown, b: unknown, scale: number): number | null => { const x = num(a), y = num(b); return x != null && y ? (x / y) * scale : null; };
/** Batters faced: the date-range lines say bf, the season lines tbf. */
const bf = (s: Raw) => num(s.bf) ?? num(s.tbf);

export interface TrendMetric {
  key: string;
  label: string;
  /** Higher is better (AVG, K % for a pitcher); false where lower is (ERA, a hitter's K %). */
  hi: boolean;
  /** Places the value and its change print to (and are rounded to here). */
  digits: number;
  of: (s: Raw) => number | null;
}

export const TREND_METRICS: { H: readonly TrendMetric[]; P: readonly TrendMetric[] } = {
  H: [
    { key: "AVG", label: "AVG", hi: true, digits: 3, of: (s) => per(s.hits, s.ab, 1) },
    { key: "OPS", label: "OPS", hi: true, digits: 3, of: (s) => num(s.ops) },
    { key: "HR600", label: "HR/600", hi: true, digits: 1, of: (s) => per(s.hr, s.pa, 600) },
    { key: "SB600", label: "SB/600", hi: true, digits: 1, of: (s) => per(s.sb, s.pa, 600) },
    { key: "RBI600", label: "RBI/600", hi: true, digits: 0, of: (s) => per(s.rbi, s.pa, 600) },
    { key: "KPCT", label: "K %", hi: false, digits: 1, of: (s) => per(s.so, s.pa, 100) },
  ],
  P: [
    { key: "ERA", label: "ERA", hi: false, digits: 2, of: (s) => num(s.era) },
    { key: "WHIP", label: "WHIP", hi: false, digits: 2, of: (s) => num(s.whip) },
    { key: "KPCT", label: "K %", hi: true, digits: 1, of: (s) => per(s.so, bf(s), 100) },
    { key: "BBPCT", label: "BB %", hi: false, digits: 1, of: (s) => per(s.bb, bf(s), 100) },
    { key: "KBBPCT", label: "K-BB %", hi: true, digits: 1, of: (s) => { const b = bf(s), k = num(s.so), w = num(s.bb); return b && k != null && w != null ? ((k - w) / b) * 100 : null; } },
  ],
};

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

export type TrendTone = "up" | "down" | "flat";
/** One metric cell: the window's value, its change from the season, and whether that change is good. */
export interface TrendCell { v: number; d: number | null; t: TrendTone | null }

/**
 * The window's value and its change from the season. A change under 4% of the season's value reads flat (muted);
 * otherwise green when it is the good direction, red when not. No season value: the value alone.
 */
export function trendCell(m: TrendMetric, cur: Raw | null | undefined, base: Raw | null | undefined): TrendCell | null {
  const c = cur ? m.of(cur) : null;
  if (c == null) return null;
  const b = base ? m.of(base) : null;
  if (b == null) return { v: round(c, m.digits), d: null, t: null };
  const d = c - b;
  const rel = Math.abs(d) / (Math.abs(b) || 1);
  return { v: round(c, m.digits), d: round(d, m.digits), t: rel < 0.04 ? "flat" : (d > 0) === m.hi ? "up" : "down" };
}

/** A row's metric cells, keyed as TREND_METRICS. */
export function trendCells(cur: Raw | null | undefined, base: Raw | null | undefined, pitcher: boolean): ViewCells {
  const out: ViewCells = {};
  for (const m of TREND_METRICS[pitcher ? "P" : "H"]) { const c = trendCell(m, cur, base); out[m.key] = c ? { ...c } : null; }
  return out;
}

// ── Recent Form ──────────────────────────────────────────────────────────────

/** One game of a player's MLB game log, as server/lib/playerGameLog.ts states it (value-line keys). */
export interface FormGame { date: string; stats: Record<string, number> }

export type FormTone = "good" | "bad" | "even";
export interface FormPoint { d: string; v: number; t: FormTone; sv?: boolean }
/** The sparkline: a rolling OPS line, Game Score bars or relief outing squares, colored here, drawn by the client. */
export interface FormSpark { kind: "ops" | "gs" | "rp"; base: number | null; tone: FormTone; pts: FormPoint[] }

/** The cell key Recent Form rides under. */
export const FORM_KEY = "FORM";
/** How many games the rolling OPS spans, how many starts and relief outings the bars and squares show. */
export const FORM_ROLL = 7, FORM_STARTS = 10, FORM_OUTINGS = 14;
/** A pitcher is a starter (Game Score bars here; outlined starts on Schedule) once he has more than three starts. */
export const isStarterBy = (starts: number) => starts > 3;

const md = (iso: string) => iso.slice(5, 10);

/** OPS over a run of games: on-base (H, BB, HBP over AB, BB, HBP, SF) plus slugging (TB over AB). */
export function opsOver(games: readonly FormGame[]): number | null {
  let ab = 0, h = 0, bb = 0, hbp = 0, sf = 0, tb = 0;
  for (const g of games) { const s = g.stats; ab += s.ab ?? 0; h += s.hits ?? 0; bb += s.bb ?? 0; hbp += s.hbp ?? 0; sf += s.sf ?? 0; tb += s.tb ?? 0; }
  const den = ab + bb + hbp + sf;
  if (!den || !ab) return null;
  return (h + bb + hbp) / den + tb / ab;
}

/**
 * Bill James' Game Score (v1): 50, plus an out, two per inning completed after the fourth and one per strikeout;
 * less two per hit, four per earned run, two per unearned run and one per walk.
 */
export function gameScore(s: Record<string, number>): number {
  const outs = Math.round((s.ip ?? 0) * 3);
  const er = s.er ?? 0, unearned = Math.max(0, (s.r ?? er) - er);
  return 50 + outs + 2 * Math.max(0, Math.floor(outs / 3) - 4) + (s.so ?? 0) - 2 * (s.h ?? 0) - 4 * er - 2 * unearned - (s.bb ?? 0);
}

/** The rolling OPS line from `from` through `to`: one point per game, each the OPS of it and the six before it. */
export function hitterForm(log: readonly FormGame[], from: string, to: string, seasonOps: number | null): FormSpark | null {
  const games = log.filter((g) => g.date <= to);
  const pts: FormPoint[] = [];
  games.forEach((g, i) => {
    if (g.date < from) return;
    const v = opsOver(games.slice(Math.max(0, i - FORM_ROLL + 1), i + 1));
    if (v != null) pts.push({ d: md(g.date), v: round(v, 3), t: "even" });
  });
  if (pts.length < 2) return null;
  const end = pts[pts.length - 1].v;
  const tone: FormTone = seasonOps == null ? "even" : end >= seasonOps * 1.05 ? "good" : end <= seasonOps * 0.95 ? "bad" : "even";
  return { kind: "ops", base: seasonOps == null ? null : round(seasonOps, 3), tone, pts };
}

/** A starter's last ten Game Scores through `to`, or a reliever's last fourteen outings. */
export function pitcherForm(log: readonly FormGame[], to: string): FormSpark | null {
  const games = log.filter((g) => g.date <= to);
  if (!games.length) return null;
  const starts = games.filter((g) => (g.stats.gs ?? 0) > 0);
  if (isStarterBy(starts.length)) {
    const pts = starts.slice(-FORM_STARTS).map((g): FormPoint => {
      const v = gameScore(g.stats);
      return { d: md(g.date), v, t: v >= 60 ? "good" : v >= 45 ? "even" : "bad" };
    });
    return { kind: "gs", base: 50, tone: "even", pts };
  }
  const pts = games.slice(-FORM_OUTINGS).map((g): FormPoint => {
    const er = g.stats.er ?? 0;
    return { d: md(g.date), v: er, t: er > 0 ? "bad" : "good", ...(g.stats.saves ? { sv: true } : {}) };
  });
  return { kind: "rp", base: null, tone: "even", pts };
}

/** The Recent Form window's first day: 30 days ending on the date. */
export const formFrom = (to: string): string => new Date(Date.parse(`${to}T12:00:00Z`) - 29 * 86400_000).toISOString().slice(0, 10);
