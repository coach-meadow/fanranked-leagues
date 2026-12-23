/**
 * The player stats card's own drawing: which stats and curves each side shows, the bell curves and the rank history line.
 * Shared with the ChatGPT app's Player card (widgets/src/player.tsx) so both draw the same thing. How a stat prints and
 * where it ranks is ./playerStatsCard.ts. No React, no DOM.
 */
import { fmt, type StatDistribution, MON } from "./playerStatsCard";

export type Fmt = keyof typeof fmt;

export type StatDef = [label: string, key: string, format: Fmt];
export const HITTER_ROTO: StatDef[] = [["R", "runs", "i"], ["HR", "hr", "i"], ["RBI", "rbi", "i"], ["SB", "sb", "i"], ["AVG", "avg", "a3"]];
export const PITCHER_ROTO: StatDef[] = [["W", "wins", "i"], ["SV", "saves", "i"], ["K", "so", "i"], ["ERA", "era", "f2"], ["WHIP", "whip", "f2"]];
export const HITTER_LINE: StatDef[] = [["OPS", "ops", "a3"], ["wRC+", "wrcPlus", "i"], ["fWAR", "warFangraphs", "f1"], ["ISO", "iso", "a3"], ["BABIP", "babip", "a3"], ["PA", "pa", "i"]];
export const PITCHER_LINE: StatDef[] = [["FIP", "fip", "f2"], ["xERA", "xera", "f2"], ["SIERA", "siera", "f2"], ["fWAR", "warFangraphs", "f1"], ["BABIP", "babip", "a3"], ["LOB %", "lobPct", "frac"]];
export const HITTER_CURVES: [string, StatDef[]][] = [
  ["Quality of Contact", [["xwOBA", "xwoba", "a3"], ["xBA", "xba", "a3"], ["xSLG", "xslg", "a3"], ["Avg EV", "exitVelocity", "f1"], ["Barrel %", "barrelPct", "pct"], ["Hard-Hit %", "hardHitPct", "pct"], ["Sweet Spot %", "sweetSpotPct", "pct"], ["Sprint Speed", "sprintSpeed", "f1"]]],
  ["Plate Discipline", [["K %", "kPct", "frac"], ["BB %", "bbPct", "frac"], ["Chase %", "chaseRate", "pct"], ["Whiff %", "whiffPct", "pct"]]],
];
export const PITCHER_CURVES: [string, StatDef[]][] = [
  ["Stuff", [["Stuff+", "stuffPlus", "i"], ["Location+", "locationPlus", "i"], ["Pitching+", "pitchingPlus", "i"], ["FB Velo", "avgFastballVelocity", "f1"], ["Spin Rate", "avgSpinRate", "i"], ["xERA", "xera", "f2"]]],
  ["Strikeouts and Walks", [["K %", "kPct", "frac"], ["BB %", "bbPct", "frac"], ["K-BB %", "kBbPct", "frac"], ["CSW %", "cswPct", "pct"], ["Whiff %", "whiffPct", "pct"], ["Chase %", "chaseRate", "pct"]]],
];

/** Every stat key a card reads for one player kind (roto, line, slash, curves, header). */
export function statKeysFor(kind: "hitter" | "pitcher"): string[] {
  const defs = kind === "pitcher" ? [...PITCHER_ROTO, ...PITCHER_LINE] : [...HITTER_ROTO, ...HITTER_LINE];
  const curves = (kind === "pitcher" ? PITCHER_CURVES : HITTER_CURVES).flatMap(([, d]) => d);
  const extra = kind === "pitcher" ? ["ip", "gamesStarted", "team", "season", "seasons"] : ["obp", "slg", "team", "season", "seasons"];
  return Array.from(new Set([...defs, ...curves].map((d) => d[1]).concat(extra)));
}

/** The curve stat keys for one player kind (what league distributions are needed for). */
export function curveKeysFor(kind: "hitter" | "pitcher"): string[] {
  return (kind === "pitcher" ? PITCHER_CURVES : HITTER_CURVES).flatMap(([, d]) => d.map((x) => x[1]));
}

/**
 * Smooth the 40-bucket histogram into a curve: a 9-tap Gaussian (sigma of two
 * buckets), which reads like a density curve without inventing detail.
 * Normalized so the peak is 1.
 */
export function smoothBins(bins: number[]): number[] {
  const k = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((d) => Math.exp(-(d * d) / 8));
  const sum = k.reduce((a, b) => a + b, 0);
  const s = bins.map((_, i) => k.reduce((acc, w, j) => acc + (w / sum) * (bins[i + j - 4] ?? 0), 0));
  const max = Math.max(...s) || 1;
  return s.map((v) => v / max);
}

/** Percent above or below the league average, and whether that's good. */
export function versusAverage(value: number, avg: number, lowerIsBetter: boolean): { diff: number; tone: "even" | "good" | "bad"; label: string } {
  const diff = ((value - avg) / Math.abs(avg || 1)) * 100;
  const better = lowerIsBetter ? diff < 0 : diff > 0;
  const tone = Math.abs(diff) < 1.5 ? "even" : better ? "good" : "bad";
  const label = `${diff > 0 ? "+" : diff < 0 ? "−" : ""}${Math.abs(diff).toFixed(0)}%`;
  return { diff, tone, label };
}

/** SVG geometry for one bell curve in a W x H box. */
export function bellGeometry(value: number, dist: StatDistribution, W = 300, H = 46) {
  const { avg } = dist;
  const BASE = H - 4;
  const lo = Math.min(dist.lo, value, avg);
  const hi = Math.max(dist.hi, value, avg);
  const X = (x: number) => 4 + ((W - 8) * (x - lo)) / (hi - lo || 1);
  const smooth = smoothBins(dist.bins);
  const binW = (dist.hi - dist.lo) / dist.bins.length;
  const pts = smooth.map((y, i) => [dist.lo + binW * (i + 0.5), y] as const);
  const Y = (y: number) => BASE - (H - 10) * y;
  const area =
    `M${X(lo)} ${BASE} L${X(dist.lo)} ${BASE} ` +
    pts.map(([x, y]) => `L${X(x).toFixed(1)} ${Y(y).toFixed(1)}`).join(" ") +
    ` L${X(dist.hi)} ${BASE} L${X(hi)} ${BASE} Z`;
  const near = pts.reduce((a, b) => (Math.abs(b[0] - value) < Math.abs(a[0] - value) ? b : a), pts[0]);
  const pinY = value < dist.lo || value > dist.hi ? BASE - 2 : Y(near[1]);
  return { W, H, BASE, area, px: X(value), avgX: X(avg), pinY };
}

/* ---------------------------------------------------------- rank history ---- */

export type RankRange = "all" | "90" | "30";

/** Minimum distance (chart units, about px) between two x-axis month labels. */
export const MONTH_LABEL_GAP = 24;

/**
 * The rank-history chart model: staff rank at every board publish against the
 * consensus average, cut to a range, with scales, ticks, month labels and the
 * Now / Best / Low / net-move readout.
 */
export function rankHistoryModel(
  staff: { date: string; rank: number }[],
  expert: { date: string; averageRank: number }[],
  range: RankRange,
  box = { W: 330, H: 130, L: 34, R: 12, T: 14, B: 22 },
) {
  const { W, H, L, R, T, B } = box;
  const end = staff[staff.length - 1].date;
  const days = range === "30" ? 30 : range === "90" ? 90 : 100000;
  const cut = new Date(new Date(end).getTime() - days * 864e5).toISOString().slice(0, 10);
  const st = staff.filter((p) => p.date >= cut);
  const series = st.length >= 2 ? st : staff.slice(-2);
  const ex = expert.filter((p) => p.date >= series[0].date && p.date <= end);

  const all = series.map((p) => p.rank).concat(ex.map((p) => p.averageRank));
  const lo = Math.max(1, Math.min(...all) - 2), hi = Math.max(...all) + 2;
  const t0 = new Date(series[0].date).getTime(), t1 = new Date(end).getTime();
  const X = (d: string) => L + ((W - L - R) * (new Date(d).getTime() - t0)) / (t1 - t0 || 1);
  const Y = (r: number) => T + ((H - T - B) * (r - lo)) / (hi - lo || 1);
  const step = hi - lo > 40 ? 20 : hi - lo > 16 ? 10 : hi - lo > 8 ? 5 : 2;
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(Math.max(1, v));
  // Always label at least the top, middle and bottom of the chart.
  if (ticks.length < 3) { ticks.length = 0; ticks.push(lo, Math.round((lo + hi) / 2), hi); }
  const months: string[] = [];
  series.forEach((p) => { const m = p.date.slice(0, 7); if (!months.includes(m)) months.push(m); });
  // Month labels on the x axis. The first month is clamped to the range start, so a range that
  // starts late in a month (90 Days from Jun 28) would print "Jun" on top of "Jul": a label
  // closer than MONTH_LABEL_GAP to the one before is dropped, and when the crowded one is
  // the partial first month, that is the one that goes.
  const monthLabels: { key: string; x: number; label: string }[] = [];
  for (const m of months) {
    const partial = `${m}-01` < series[0].date;
    const x = X(partial ? series[0].date : `${m}-01`);
    if (x > W - R - 10) continue;
    const prev = monthLabels[monthLabels.length - 1];
    if (prev && x - prev.x < MONTH_LABEL_GAP) {
      if (prev.key === months[0] && `${prev.key}-01` < series[0].date) monthLabels.pop();
      else continue;
    }
    monthLabels.push({ key: m, x, label: MON[Number(m.slice(5)) - 1] });
  }
  const path = (pts: [string, number][]) => pts.map(([d, r], i) => `${i ? "L" : "M"}${X(d).toFixed(1)} ${Y(r).toFixed(1)}`).join(" ");
  const last = series[series.length - 1];
  const best = series.reduce((a, b) => (b.rank < a.rank ? b : a));
  const worst = series.reduce((a, b) => (b.rank > a.rank ? b : a));
  const net = series[0].rank - last.rank;
  const expertNow = ex.length ? ex[ex.length - 1].averageRank : null;
  /** Publish point nearest a note date, for the note-went-live rings. */
  const nearest = (d: string) =>
    series.reduce((a, b) => (Math.abs(+new Date(b.date) - +new Date(d)) < Math.abs(+new Date(a.date) - +new Date(d)) ? b : a));
  return { box, series, ex, lo, hi, X, Y, ticks, months, monthLabels, path, last, best, worst, net, expertNow, nearest };
}
