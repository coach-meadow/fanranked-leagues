/**
 * H2H points matchup board: the pure rules behind the points
 * matchup screen, so the screen only displays numbers it is handed (AGENTS.md invariant 3).
 *
 *  - withBoxPoints: every recap box row's points (rounded to a tenth, as the recap rounds), and each side's hitter
 *    and pitcher points from the rows that contributed. Together they add up to the matchup score.
 *  - starterPoints: a day's points from the seated starters only (not bench, IL, minors, NA or taxi). The starters'
 *    days add up to the week's official score.
 *  - pairBySlot: the two lineups side by side, slot by slot in roster order, with the slot's leader.
 *  - leadSide: which side's number is the better one (the shaded cell), or null on a tie.
 */
import { pointsScoreRaw, type ScoringContext, type StatLine } from "./scoringFormats";
import { isNonScoringSlot, slotRank } from "./rosterSlots";
import { shiftIsoDay } from "./etTime";
import { cents, tenths } from "./money";

export type Lead = "a" | "b" | null;

interface BoxRow { line: StatLine; contributed: boolean }

/** Points on every box row, plus the contributed rows' hitter and pitcher points. */
export function withBoxPoints<R extends BoxRow>(box: { hitters: R[]; pitchers: R[] }, weights: Record<string, number>, ctx?: ScoringContext | null) {
  // Unrounded per row; each shown row and each side total rounds once (P9: no cent rounding before the tenth).
  const score = (rows: R[]) => rows.map((x) => ({ row: x, raw: pointsScoreRaw(x.line ?? {}, weights, ctx) }));
  const h = score(box.hitters), p = score(box.pitchers);
  const sum = (list: { row: R; raw: number }[]) => tenths(list.filter((x) => x.row.contributed).reduce((s, x) => s + x.raw, 0));
  return {
    hitters: h.map((x) => ({ ...x.row, pts: tenths(x.raw) })),
    pitchers: p.map((x) => ({ ...x.row, pts: tenths(x.raw) })),
    hitPts: sum(h),
    pitPts: sum(p),
  };
}

/**
 * A day's points from the seated starters only. A row with no slot (a league without lineup slots) counts. Hand it
 * unrounded row points where they exist (dayRowScore's rawPoints): it sums them and rounds once (P2).
 */
export function starterPoints(rows: { slot?: string | null; points?: number | null }[]): number {
  return cents(rows.reduce((s, x) => s + (isNonScoringSlot(x.slot) ? 0 : Number(x.points ?? 0)), 0));
}

/** The leader of a slot: the higher points, or any points above zero against an empty side. */
export function slotLead(a: number | null | undefined, b: number | null | undefined): Lead {
  if (a != null && a > (b ?? 0)) return "a";
  if (b != null && b > (a ?? 0)) return "b";
  return null;
}

/** The better of two totals (the shaded cell), null when they are level. */
export function leadSide(a: number | null | undefined, b: number | null | undefined): Lead {
  const x = Number(a ?? 0), y = Number(b ?? 0);
  return x > y ? "a" : y > x ? "b" : null;
}

export interface SlotPair<T> { slot: string; a: T | null; b: T | null; lead: Lead }

/**
 * Both lineups paired slot by slot, in roster order (C, 1B, 2B, 3B, SS, OF, UTIL, DH, SP, RP, P); within a slot the
 * rows keep the order they came in. A slot one side fills more often than the other pairs with an empty side.
 */
export function pairBySlot<T extends { slot?: string | null }>(a: T[], b: T[], pts: (x: T) => number | null | undefined): SlotPair<T>[] {
  const groups = new Map<string, { a: T[]; b: T[] }>();
  const add = (x: T, side: "a" | "b") => { const k = String(x.slot ?? ""); const g = groups.get(k) ?? { a: [], b: [] }; g[side].push(x); groups.set(k, g); };
  a.forEach((x) => add(x, "a"));
  b.forEach((x) => add(x, "b"));
  const out: SlotPair<T>[] = [];
  for (const k of Array.from(groups.keys()).sort((x, y) => slotRank(x) - slotRank(y))) {
    const g = groups.get(k)!;
    for (let i = 0; i < Math.max(g.a.length, g.b.length); i++) {
      const pa = g.a[i] ?? null, pb = g.b[i] ?? null;
      out.push({ slot: k, a: pa, b: pb, lead: slotLead(pa ? pts(pa) : null, pb ? pts(pb) : null) });
    }
  }
  return out;
}

/**
 * The most days a matchup lists: a guard against a bad date, never a real matchup's length. A monthly league's first
 * period folds an Opening Day stub into April (37 days) and a custom period can run longer, so a 31-day cap cut the
 * last days of those matchups off the Day view.
 */
const MAX_MATCHUP_DAYS = 366;

/** The matchup's days that have started: from its first day through its last, or through today while it runs. */
export function matchupDays(startsOn: string, endsOn: string, today: string): string[] {
  const out: string[] = [];
  const last = endsOn < today ? endsOn : today;
  for (let d = startsOn.slice(0, 10); d <= last.slice(0, 10) && out.length < MAX_MATCHUP_DAYS; d = shiftIsoDay(d, 1)) out.push(d);
  return out;
}

/**
 * The slot each player scored from over the week, from each counted day's seats in date order:
 * the slot he started in on the most days, the latest day breaking a tie.
 */
export function tallyScoredSlots(days: Record<string, string>[]): Record<string, string> {
  const counts = new Map<string, Map<string, number>>();
  const best: Record<string, string> = {};
  for (const day of days) {
    for (const [pid, slot] of Object.entries(day)) {
      const c = counts.get(pid) ?? new Map<string, number>();
      const n = (c.get(slot) ?? 0) + 1;
      c.set(slot, n);
      counts.set(pid, c);
      const lead = best[pid] != null ? c.get(best[pid]) ?? 0 : 0;
      if (n >= lead) best[pid] = slot;
    }
  }
  return best;
}

const HIT_SLOT_OF: Record<string, string> = { C: "C", "1B": "1B", "2B": "2B", "3B": "3B", SS: "SS", OF: "OF", LF: "OF", CF: "OF", RF: "OF" };

/**
 * The slot a contributed player's week row pairs under: the slot he scored from, else his roster slot when it scores,
 * else one his positions name (a hitter's first fielding spot or UTIL; a pitcher's SP, RP or P). Never the bench, IL
 * or minors: he scored, so he started somewhere.
 */
export function weekSlot(scored: string | null | undefined, current: string | null | undefined, positions: string[] | null | undefined, pitcher: boolean): string {
  if (scored && !isNonScoringSlot(scored)) return scored;
  if (current && !isNonScoringSlot(current)) return current;
  const list = (positions ?? []).map((p) => String(p).toUpperCase());
  if (pitcher) return list.includes("SP") ? "SP" : list.includes("RP") ? "RP" : "P";
  for (const p of list) if (HIT_SLOT_OF[p]) return HIT_SLOT_OF[p];
  return "UTIL";
}

export interface MedianCell { outcome: "win" | "loss" | "tie"; margin: number }
const MEDIAN_OUTCOME: Record<string, MedianCell["outcome"]> = { w: "win", l: "loss", t: "tie" };

/**
 * The points matchup's "vs Median" row: the league median of the week (to a tenth, as shown) and
 * each side's result against it with its margin from that median. Reads the median game the week scorer stores on
 * the result (`result.median`, pointsVsMedian); null when the league plays no median game or it is not known yet.
 */
export function pointsMedianRow(median: { a?: any; b?: any } | null | undefined): { value: number; a: MedianCell | null; b: MedianCell | null } | null {
  const sideOk = (s: any) => s && s.kind === "points" && Number.isFinite(Number(s.points)) && Number.isFinite(Number(s.median));
  const ref = sideOk(median?.a) ? median!.a : sideOk(median?.b) ? median!.b : null;
  if (!ref) return null;
  const value = tenths(Number(ref.median));
  const cell = (s: any): MedianCell | null => (sideOk(s) ? { outcome: MEDIAN_OUTCOME[s.outcome] ?? "tie", margin: tenths(Number(s.points) - value) } : null);
  return { value, a: cell(median?.a), b: cell(median?.b) };
}

/** A stat line less other lines, stat by stat; a stat that nets to 0 is dropped. */
export function lessLines(total: StatLine, lines: readonly StatLine[]): StatLine {
  const out: StatLine = { ...total };
  for (const line of lines) for (const [k, v] of Object.entries(line)) { const n = (out[k] ?? 0) - Number(v ?? 0); if (Math.abs(n) < 1e-9) delete out[k]; else out[k] = n; }
  return out;
}

/** What a cap left out of one player's lines: starts, other pitching outings, and hitter games. */
export interface LeftOutTally { starts: number; outings: number; games: number }

/**
 * One side's counted lines (by player) less the lines its caps left out of the score, and what
 * was left out of each player's. The box score summed every seated day, so past a 10 start cap the 11th start still
 * showed in the player's row and the Pitchers subtotal while the score at the top left it out. A left-out line for a
 * player the side does not list is skipped. Pure; the server reads the left-out lines (seasonEngine matchupCapLeftOut).
 */
export function lessLeftOut(side: ReadonlyMap<string, StatLine>, left: readonly { key: string; line: StatLine; pitch: boolean }[]): { side: Map<string, StatLine>; tally: Map<string, LeftOutTally> } {
  const out = new Map(Array.from(side, ([pid, line]) => [pid, { ...line }] as [string, StatLine]));
  const tally = new Map<string, LeftOutTally>();
  for (const l of left) {
    const cur = out.get(l.key);
    if (!cur) continue;
    out.set(l.key, lessLines(cur, [l.line]));
    const t = tally.get(l.key) ?? { starts: 0, outings: 0, games: 0 };
    if (!l.pitch) t.games += 1;
    else if (Number(l.line.GS ?? 0) > 0) t.starts += Number(l.line.GS);
    else t.outings += 1;
    tally.set(l.key, t);
  }
  return { side: out, tally };
}

/** One team's week: its score, and the hitter and pitcher points in it once its matchup's box score is read. */
export interface WeekScore { franchiseId: string; total: number; hit: number | null; pit: number | null; /** The bar's share of the week's best score, 0 to 1. */ share: number; /** The hitters' share of the bar, 0 to 1. */ hitShare: number }

/** Every score of a points week, best first. `splitOf` gives a side's box score
 *  points; a side without them keeps its total alone. A bye and a matchup with no result have no score.
 */
export function weekScores<M extends { franchiseA: string; franchiseB?: string | null; result?: any }>(matchups: readonly M[], splitOf: (m: M, side: "a" | "b") => { hit: number; pit: number } | null): WeekScore[] {
  const rows = matchups.filter((m) => m.franchiseB && m.result?.kind === "h2h_points").flatMap((m) => (["a", "b"] as const).map((side) => {
    const split = splitOf(m, side);
    return { franchiseId: (side === "a" ? m.franchiseA : m.franchiseB) as string, total: Number(m.result[side] ?? 0), hit: split?.hit ?? null, pit: split?.pit ?? null };
  })).sort((x, y) => y.total - x.total);
  const best = rows[0]?.total ?? 0;
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  return rows.map((r) => ({ ...r, share: best > 0 ? clamp(r.total / best) : 0, hitShare: r.hit != null && r.pit != null && r.hit + r.pit > 0 ? clamp(r.hit / (r.hit + r.pit)) : 0 }));
}
