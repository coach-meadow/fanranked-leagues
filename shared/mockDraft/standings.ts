/**
 * Mock Draft v2 item 8: projected roto standings for a finished BASEBALL mock
 * from in-house rest-of-season projections. Pure: the server route feeds it one stat
 * line per drafted player and it returns per-team category totals, roto
 * points and a ranking. Football never comes here (its "strength" ranking is
 * rank-based, shared/mockDraft/recap.ts).
 *
 * Standard 5x5: R, HR, RBI, SB, AVG / W, SV, K, ERA, WHIP. Counting stats sum;
 * AVG is hits / at-bats when the lines carry them (else PA-weighted avg), ERA
 * and WHIP are IP-weighted. Roto points: N teams -> the best team in a
 * category scores N, the worst 1; ties split the points evenly. Lower is
 * better for ERA and WHIP.
 */

export interface StatLineLike {
  [k: string]: number | null | undefined;
}

export interface TeamLines {
  teamIndex: number;
  hitters: StatLineLike[];
  pitchers: StatLineLike[];
  /** Drafted players with no projection line (counted, not projected). */
  missing: number;
  /** Drafted players in total (hitters + pitchers + missing). */
  total: number;
}

export interface CategoryDef {
  key: string;
  label: string;
  side: "hitting" | "pitching";
  /** Rate stats rank ascending when `lowerIsBetter`. */
  lowerIsBetter?: boolean;
  /** Decimal places for display. */
  digits: number;
}

export const ROTO_5X5: CategoryDef[] = [
  { key: "runs", label: "R", side: "hitting", digits: 0 },
  { key: "hr", label: "HR", side: "hitting", digits: 0 },
  { key: "rbi", label: "RBI", side: "hitting", digits: 0 },
  { key: "sb", label: "SB", side: "hitting", digits: 0 },
  { key: "avg", label: "AVG", side: "hitting", digits: 3 },
  { key: "wins", label: "W", side: "pitching", digits: 0 },
  { key: "saves", label: "SV", side: "pitching", digits: 0 },
  { key: "so", label: "K", side: "pitching", digits: 0 },
  { key: "era", label: "ERA", side: "pitching", lowerIsBetter: true, digits: 2 },
  { key: "whip", label: "WHIP", side: "pitching", lowerIsBetter: true, digits: 2 },
];

export interface TeamStanding {
  teamIndex: number;
  /** 1 = projected first. */
  rank: number;
  points: number;
  /** Category totals (rates as rates). */
  totals: Record<string, number | null>;
  /** Roto points per category. */
  catPoints: Record<string, number>;
  missing: number;
  total: number;
}

const num = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Sum a counting stat, or the weighted rate for avg / era / whip. */
export function categoryTotal(lines: StatLineLike[], cat: CategoryDef): number | null {
  if (cat.key === "avg") {
    let hits = 0, ab = 0, wsum = 0, wt = 0;
    for (const l of lines) {
      if (l.hits != null && l.ab != null && num(l.ab) > 0) {
        hits += num(l.hits);
        ab += num(l.ab);
      } else if (l.avg != null && num(l.pa) > 0) {
        wsum += num(l.avg) * num(l.pa);
        wt += num(l.pa);
      }
    }
    if (ab > 0 && wt > 0) return (hits + wsum) / (ab + wt);
    if (ab > 0) return hits / ab;
    if (wt > 0) return wsum / wt;
    return null;
  }
  if (cat.key === "era" || cat.key === "whip") {
    let wsum = 0, ip = 0;
    for (const l of lines) {
      const w = num(l.ip);
      if (w > 0 && l[cat.key] != null) {
        wsum += num(l[cat.key]) * w;
        ip += w;
      }
    }
    return ip > 0 ? wsum / ip : null;
  }
  let sum = 0;
  for (const l of lines) sum += num(l[cat.key]);
  return sum;
}

/**
 * Several stat lines folded into one line that totals the same in every category `categoryTotal` knows: counting
 * stats summed, AVG as hits over at-bats, ERA and WHIP weighted by innings. A `weight` of -1 takes a line out, and a
 * fraction takes part of one (an average of several players), so a team can be rebuilt after a trade without its
 * players' lines. Rates other than AVG, ERA and WHIP are not carried.
 */
export function foldLines(parts: ReadonlyArray<{ line: StatLineLike; weight?: number }>): StatLineLike {
  const out: Record<string, number> = {};
  let eraSum = 0, eraIp = 0, whipSum = 0, whipIp = 0, avgHits = 0, avgAb = 0;
  for (const { line, weight = 1 } of parts) {
    for (const k of Object.keys(line)) {
      if (k === "avg" || k === "era" || k === "whip") continue;
      out[k] = (out[k] ?? 0) + num(line[k]) * weight;
    }
    const ip = num(line.ip);
    if (ip > 0 && line.era != null) { eraSum += num(line.era) * ip * weight; eraIp += ip * weight; }
    if (ip > 0 && line.whip != null) { whipSum += num(line.whip) * ip * weight; whipIp += ip * weight; }
    // A line with an average but no hits and at-bats counts through its plate appearances, as categoryTotal does.
    if (line.hits != null && line.ab != null && num(line.ab) > 0) { avgHits += num(line.hits) * weight; avgAb += num(line.ab) * weight; }
    else if (line.avg != null && num(line.pa) > 0) { avgHits += num(line.avg) * num(line.pa) * weight; avgAb += num(line.pa) * weight; }
  }
  if (avgAb > 0) {
    out.hits = avgHits;
    out.ab = avgAb;
    out.avg = avgHits / avgAb;
  }
  if (eraIp > 0) out.era = eraSum / eraIp;
  if (whipIp > 0) out.whip = whipSum / whipIp;
  return out;
}

/** Roto points for one category across teams: N for the best, 1 for the
 *  worst, ties split; a null total ranks last. */
export function rotoPoints(values: Array<number | null>, lowerIsBetter = false): number[] {
  const n = values.length;
  const idx = values.map((v, i) => ({ v, i }));
  const key = (v: number | null) => (v == null ? (lowerIsBetter ? Infinity : -Infinity) : v);
  idx.sort((a, b) => (lowerIsBetter ? key(a.v) - key(b.v) : key(b.v) - key(a.v)));
  const out = new Array<number>(n).fill(0);
  let pos = 0;
  while (pos < n) {
    let end = pos;
    while (end + 1 < n && key(idx[end + 1].v) === key(idx[pos].v)) end++;
    // Positions pos..end share the points for ranks pos+1..end+1 (best = N).
    let total = 0;
    for (let r = pos; r <= end; r++) total += n - r;
    const share = total / (end - pos + 1);
    for (let r = pos; r <= end; r++) out[idx[r].i] = share;
    pos = end + 1;
  }
  return out;
}

/** Total roto points per team, rounded to a tenth. `totals[c][t]` is
 *  category c's total for team t (null = no line, ranks last). */
export function teamRotoPoints(totals: ReadonlyArray<ReadonlyArray<number | null>>, categories: CategoryDef[]): number[] {
  const teams = totals[0]?.length ?? 0;
  const sum = new Array<number>(teams).fill(0);
  categories.forEach((cat, c) => {
    rotoPoints([...totals[c]], !!cat.lowerIsBetter).forEach((p, t) => { sum[t] += p; });
  });
  return sum.map(roundPoints);
}

const roundPoints = (p: number) => Math.round(p * 10) / 10;

/** Projected finish of team `i` for display: 1 + the teams with strictly
 *  more points, so tied teams share a place (the room's Pick Impact and
 *  Category Meter). `rotoStandings.rank` orders rows and breaks ties by
 *  team index instead; a finish shown to a user reads this one. */
export function projectedFinish(points: readonly number[], i: number): number {
  const mine = points[i];
  let ahead = 0;
  for (let t = 0; t < points.length; t++) if (t !== i && points[t] > mine + 1e-9) ahead++;
  return ahead + 1;
}

export function rotoStandings(teams: TeamLines[], categories: CategoryDef[] = ROTO_5X5): TeamStanding[] {
  const totals = teams.map((t) => {
    const out: Record<string, number | null> = {};
    for (const cat of categories) out[cat.key] = categoryTotal(cat.side === "hitting" ? t.hitters : t.pitchers, cat);
    return out;
  });
  const catPoints = teams.map(() => ({}) as Record<string, number>);
  for (const cat of categories) {
    const pts = rotoPoints(totals.map((t) => t[cat.key]), !!cat.lowerIsBetter);
    pts.forEach((p, i) => { catPoints[i][cat.key] = p; });
  }
  const rows = teams.map((t, i) => ({
    teamIndex: t.teamIndex,
    rank: 0,
    points: roundPoints(Object.values(catPoints[i]).reduce((a, b) => a + b, 0)),
    totals: totals[i],
    catPoints: catPoints[i],
    missing: t.missing,
    total: t.total,
  }));
  const order = [...rows].sort((a, b) => b.points - a.points || a.teamIndex - b.teamIndex);
  order.forEach((r, i) => { r.rank = i + 1; });
  return rows.sort((a, b) => a.rank - b.rank);
}
