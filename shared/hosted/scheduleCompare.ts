/**
 * Schedule Comparison. Pure: built from the league's final regular-season matchups, no stat recompute.
 *
 * Cell [T][S] is team T's weekly numbers played against manager S's opponents: each week S played O, T faces
 * O, or S when O is T. Weeks S had a bye, or T has no numbers for, are skipped. The diagonal is T's real
 * head-to-head record (league median games are not part of it).
 *
 * A pairing that really happened uses its stored result (category winners, or the points winner), not a
 * re-comparison: imported Yahoo rates are rounded to three places and can flip a close category. Only
 * pairings that never happened compare the stored weekly numbers. So the diagonal is exactly the standings.
 *
 * Records by format: H2H points, the week is one game decided by points; H2H categories in each-category
 * mode, every category is a game; one-win (h2hMode "most_categories"), the week is one game decided by
 * categories won. Categories compare the way h2hCategories does: a null side (voided rate) loses, a gap under
 * 1e-9 ties, lower-is-better categories invert.
 */

import { isZeroZero } from "./scoringFormats";
import { winPct } from "./standings";

export interface WLT { w: number; l: number; t: number }

export interface CompareMatchup {
  week: number;
  a: string;
  b: string | null;
  /** The stored result: { kind: "h2h_points", a, b } or { kind: "h2h_categories", perCategory: [{ cat, a, b }] }; a
   *  category result may carry `hostCounts` (side a's categories won, lost and tied as the host scored the real game),
   *  which the real game's record reads in place of the per-category winners. */
  result: any;
}

export type CompareMode = "points" | "each_category" | "most_categories";

export interface CompareSummary {
  franchiseId: string;
  actual: WLT;
  /** Mean record across every manager's schedule, the team's own included. */
  avg: { w: number; l: number; t: number };
  /** Actual wins minus average wins: positive means the real schedule helped. */
  luck: number;
  /** Schedules that would have given a better or worse win percentage than the real one. */
  better: number;
  worse: number;
  bestSchedule: string | null;
  worstSchedule: string | null;
  /** The weekly all-play record: the team's numbers each week against every other team that played that week. */
  allPlay: AllPlay;
}

/**
 * All-play: each week a team plays every other team that has numbers
 * that week, not just its opponent. `pct` is that record's win share (ties half), `luck` the real record's wins (ties
 * half) less what `pct` would give over the same games, to the tenth: positive means the real opponents were kind.
 */
export interface AllPlay { record: WLT; pct: number; luck: number }

export interface CompareMatrix {
  mode: CompareMode;
  weeks: number[];
  teams: string[];
  /** cells[i][j]: team teams[i] playing teams[j]'s schedule. */
  cells: WLT[][];
  summary: CompareSummary[];
}

type Side = { points?: number; cats?: Map<string, number | null>; order?: string[]; /** The stored result against the real opponent, this side's view, category-level (or one game for points). */ real?: WLT;
  /** The provider's own one-game verdict for that real game, when it stores one (a synced Fantrax one-win league breaks an even category split). */ realGame?: WLT };

/** A stored category or points result seen from one side, as a record in the league's terms. */
function asMode(mode: CompareMode, r: WLT): WLT {
  if (mode !== "most_categories") return r;
  return r.w > r.l ? { w: 1, l: 0, t: 0 } : r.l > r.w ? { w: 0, l: 1, t: 0 } : { w: 0, l: 0, t: 1 };
}

export const wltPct = (r: WLT) => winPct(r.w, r.l, r.t);

/** One week, T's numbers against an opponent's, as a record in the league's terms. */
export function weekRecord(mode: CompareMode, t: Side, o: Side, lowerBetter: (cat: string) => boolean, skipZeroZero = false): WLT {
  if (mode === "points") {
    const a = Number(t.points ?? 0), b = Number(o.points ?? 0);
    if (skipZeroZero && isZeroZero(a, b)) return { w: 0, l: 0, t: 0 };
    return Math.abs(a - b) < 1e-9 ? { w: 0, l: 0, t: 1 } : a > b ? { w: 1, l: 0, t: 0 } : { w: 0, l: 1, t: 0 };
  }
  const cats = t.order ?? Array.from(t.cats?.keys() ?? []);
  let w = 0, l = 0, tie = 0, skipped = 0;
  for (const cat of cats) {
    const a = t.cats?.get(cat) ?? null, b = o.cats?.get(cat) ?? null;
    if (skipZeroZero && isZeroZero(a, b)) { skipped++; continue; }
    if (a == null && b == null) tie++;
    else if (a == null) l++;
    else if (b == null) w++;
    else if (Math.abs(a - b) < 1e-9) tie++;
    else if (lowerBetter(cat) ? a < b : a > b) w++;
    else l++;
  }
  if (mode === "each_category") return { w, l, t: tie };
  if (skipped && !w && !l && !tie) return { w: 0, l: 0, t: 0 };
  return w > l ? { w: 1, l: 0, t: 0 } : l > w ? { w: 0, l: 1, t: 0 } : { w: 0, l: 0, t: 1 };
}

/** Each team's numbers and opponent per week, from the stored results. */
function weekly(matchups: CompareMatchup[]) {
  const sides = new Map<number, Map<string, Side>>();
  // Several opponents a week: the team's numbers are the same in each game, so `sides` keeps them once, `opp` lists
  // every opponent, and `games` keeps each game's own stored result (its `real`) by opponent.
  const opp = new Map<number, Map<string, string[]>>();
  const games = new Map<number, Map<string, Map<string, Side>>>();
  const put = (week: number, id: string, side: Side, vs: string) => {
    if (!sides.has(week)) { sides.set(week, new Map()); opp.set(week, new Map()); games.set(week, new Map()); }
    if (!sides.get(week)!.has(id)) { sides.get(week)!.set(id, side); opp.get(week)!.set(id, []); games.get(week)!.set(id, new Map()); }
    opp.get(week)!.get(id)!.push(vs); games.get(week)!.get(id)!.set(vs, side);
  };
  for (const m of matchups) {
    const r = m.result;
    if (!m.b || !r || r.kind === "bye") continue;
    if (r.kind === "h2h_points") {
      const a = Number(r.a ?? 0), b = Number(r.b ?? 0);
      const win = r.notCounted ? null : r.winner ?? (Math.abs(a - b) < 1e-9 ? "tie" : a > b ? "a" : "b");
      put(m.week, m.a, { points: a, real: { w: win === "a" ? 1 : 0, l: win === "b" ? 1 : 0, t: win === "tie" ? 1 : 0 } }, m.b);
      put(m.week, m.b, { points: b, real: { w: win === "b" ? 1 : 0, l: win === "a" ? 1 : 0, t: win === "tie" ? 1 : 0 } }, m.a);
    } else if (Array.isArray(r.perCategory)) {
      const order = r.perCategory.map((c: any) => String(c.cat));
      const ca = new Map<string, number | null>(), cb = new Map<string, number | null>();
      for (const c of r.perCategory) { ca.set(String(c.cat), c.a == null ? null : Number(c.a)); cb.set(String(c.cat), c.b == null ? null : Number(c.b)); }
      // The host's own count for the real game, when the caller has it (a synced Yahoo week: the stored categories won,
      // which can differ from a compare of rounded values); else the categories' own winners. Hosted leagues never set it.
      const host = r.hostCounts as WLT | undefined;
      const w = host ? host.w : r.perCategory.filter((c: any) => c.winner === "a").length, l = host ? host.l : r.perCategory.filter((c: any) => c.winner === "b").length;
      const t = host ? host.t : r.perCategory.length - w - l - r.perCategory.filter((c: any) => c.notCounted).length;
      const g = r.winner === "a" ? { w: 1, l: 0, t: 0 } : r.winner === "b" ? { w: 0, l: 1, t: 0 } : r.winner === "tie" ? { w: 0, l: 0, t: 1 } : undefined;
      put(m.week, m.a, { cats: ca, order, real: { w, l, t }, realGame: g }, m.b);
      put(m.week, m.b, { cats: cb, order, real: { w: l, l: w, t }, realGame: g && { w: g.l, l: g.w, t: g.t } }, m.a);
    }
  }
  return { sides, opp, games };
}

export function scheduleMatrix(teams: string[], matchups: CompareMatchup[], mode: CompareMode, lowerBetter: (cat: string) => boolean, /** Weeks whose 0-0 results do not count (Count 0-0 Results). */ skipZeroZero: (week: number) => boolean = () => false): CompareMatrix {
  const { sides, opp, games } = weekly(matchups);
  const weeks = Array.from(sides.keys()).sort((x, y) => x - y);
  const cells: WLT[][] = teams.map((T) => teams.map((S) => {
    const rec: WLT = { w: 0, l: 0, t: 0 };
    for (const wk of weeks) {
      const Os = opp.get(wk)!.get(S);
      if (!Os) continue; // S had the bye
      for (const O of Os) {
        const foe = T === S ? O : O === T ? S : O;
        const mine = sides.get(wk)!.get(T), theirs = sides.get(wk)!.get(foe);
        if (!mine || !theirs) continue; // T had the bye, so no numbers that week
        addRecord(rec, pairingRecord(mode, games.get(wk)!.get(T)!.get(foe), mine, theirs, lowerBetter, skipZeroZero(wk)));
      }
    }
    return rec;
  }));
  const n = teams.length;
  const allPlay = allPlayRecords(teams, mode, lowerBetter, skipZeroZero, { sides, games, weeks });
  const summary: CompareSummary[] = teams.map((T, i) => {
    const row = cells[i], actual = row[i];
    const avg = { w: row.reduce((s, c) => s + c.w, 0) / n, l: row.reduce((s, c) => s + c.l, 0) / n, t: row.reduce((s, c) => s + c.t, 0) / n };
    const ap = wltPct(actual);
    let better = 0, worse = 0, best = -1, worst = -1;
    row.forEach((c, j) => {
      if (j === i) return;
      const p = wltPct(c);
      if (p > ap + 1e-9) better++; else if (p < ap - 1e-9) worse++;
      if (best < 0 || p > wltPct(row[best])) best = j;
      if (worst < 0 || p < wltPct(row[worst])) worst = j;
    });
    return { franchiseId: T, actual, avg, luck: Math.round((actual.w - avg.w) * 10) / 10, better, worse, bestSchedule: best >= 0 ? teams[best] : null, worstSchedule: worst >= 0 ? teams[worst] : null, allPlay: allPlayOf(allPlay[i], actual) };
  });
  return { mode, weeks, teams, cells, summary };
}

/**
 * One team's record against another in a week: the stored result when the two really met, so a real game counts the way
 * the standings counted it, else their weekly numbers compared (weekRecord).
 */
function pairingRecord(mode: CompareMode, game: Side | undefined, mine: Side, theirs: Side, lowerBetter: (cat: string) => boolean, skipZeroZero: boolean): WLT {
  if (!game?.real) return weekRecord(mode, mine, theirs, lowerBetter, skipZeroZero);
  return mode === "most_categories" && game.realGame ? game.realGame : asMode(mode, game.real);
}

const addRecord = (to: WLT, r: WLT): void => { to.w += r.w; to.l += r.l; to.t += r.t; };

/**
 * Each team's all-play record, in `teams` order: every week, its numbers against each other team with numbers that
 * week. A pairing that really happened that week reads its stored result, as the matrix does, so a real game counts
 * the way the standings counted it; every other pairing compares the stored weekly numbers (weekRecord).
 */
function allPlayRecords(teams: string[], mode: CompareMode, lowerBetter: (cat: string) => boolean, skipZeroZero: (week: number) => boolean, w: { sides: Map<number, Map<string, Side>>; games: Map<number, Map<string, Map<string, Side>>>; weeks: number[] }): WLT[] {
  return teams.map((T) => {
    const rec: WLT = { w: 0, l: 0, t: 0 };
    for (const wk of w.weeks) {
      const mine = w.sides.get(wk)!.get(T);
      if (!mine) continue; // a bye: no numbers that week
      for (const O of teams) {
        if (O === T) continue;
        const theirs = w.sides.get(wk)!.get(O);
        if (!theirs) continue;
        addRecord(rec, pairingRecord(mode, w.games.get(wk)!.get(T)!.get(O), mine, theirs, lowerBetter, skipZeroZero(wk)));
      }
    }
    return rec;
  });
}

/** A team's all-play record with its win share and its luck against the real record (AllPlay). */
export function allPlayOf(record: WLT, actual: WLT): AllPlay {
  const pct = wltPct(record);
  const games = actual.w + actual.l + actual.t;
  return { record, pct: Math.round(pct * 1000) / 1000, luck: Math.round((actual.w + actual.t / 2 - pct * games) * 10) / 10 };
}

/** The All-Play line ready to print: "All-Play 41-22-2 (.646). 1.5 wins more than that rate gives over the real games." */
export function allPlayLine(a: AllPlay): string {
  const r = `All-Play ${a.record.w}-${a.record.l}-${a.record.t} (${a.pct.toFixed(3).replace(/^0/, "")}).`;
  if (Math.abs(a.luck) < 0.05) return `${r} The real record matches that rate.`;
  const n = Math.abs(a.luck).toFixed(1);
  return `${r} ${n} ${n === "1.0" ? "win" : "wins"} ${a.luck > 0 ? "more" : "fewer"} than that rate gives over the real games.`;
}

/** What the All-Play columns mean, under the website's table and the app's. */
export const ALL_PLAY_EXPLAINER = "All-Play: each team's weekly numbers against every other team that week. All-Play Luck: real wins above or below what the all-play rate gives over the same games.";

/**
 * An imported Yahoo season (hosted_season_history kinds "matchups" and "standings") in the matrix's terms.
 * Teams are keyed by franchise id, or by Yahoo team key for a manager who never joined here. Regular season =
 * weeks before playoffStartWeek. The season's own mode comes from its standings: a record that adds up to the
 * number of weeks played was one game a week (one-win); a bigger one counted every category.
 */
export function fromYahooHistory(matchupsData: any, standingsData: any): { matchups: CompareMatchup[]; teams: { id: string; name: string; manager: string | null }[]; mode: CompareMode; standings: Map<string, WLT> } {
  const playoffStart = Number(matchupsData?.playoffStartWeek ?? 0) || Infinity;
  const idByKey = new Map<string, string>();
  const names = new Map<string, string>();
  const managers = new Map<string, string>();
  const idOf = (side: any): string | null => {
    if (!side) return null;
    const id = side.franchiseId ? String(side.franchiseId) : side.teamKey ? `yahoo:${side.teamKey}` : null;
    if (id && side.teamKey) idByKey.set(String(side.teamKey), id);
    if (id && side.name) names.set(id, String(side.name));
    // Yahoo writes "none" for a team whose manager left; that is no manager, so the column falls back to the team name.
    if (id && side.manager && String(side.manager).trim().toLowerCase() !== "none") managers.set(id, String(side.manager));
    return id;
  };
  const matchups: CompareMatchup[] = [];
  const regularWeeks = new Set<number>();
  for (const w of matchupsData?.weeks ?? []) {
    const week = Number(w.week);
    if (!(week < playoffStart)) continue;
    for (const g of w.games ?? []) {
      const a = idOf(g.a), b = idOf(g.b);
      if (!a) continue;
      regularWeeks.add(week);
      matchups.push({ week, a, b, result: g.result ?? null });
    }
  }
  const standings = new Map<string, WLT>();
  for (const r of standingsData?.rows ?? []) {
    const id = r.franchiseId ? String(r.franchiseId) : r.teamKey ? idByKey.get(String(r.teamKey)) ?? `yahoo:${r.teamKey}` : null;
    if (!id) continue;
    standings.set(id, { w: Number(r.wins ?? 0), l: Number(r.losses ?? 0), t: Number(r.ties ?? 0) });
    if (r.name && !names.has(id)) names.set(id, String(r.name));
    if (r.manager && String(r.manager).trim().toLowerCase() !== "none" && !managers.has(id)) managers.set(id, String(r.manager));
  }
  const fmt = String(matchupsData?.format ?? standingsData?.format ?? "h2h_categories");
  const games = Array.from(standings.values()).map((s) => s.w + s.l + s.t);
  const mode: CompareMode = fmt === "h2h_points" ? "points" : games.length && games.every((n) => n <= regularWeeks.size) ? "most_categories" : "each_category";
  const ids = Array.from(new Set(matchups.flatMap((m) => [m.a, m.b]).filter((x): x is string => !!x)));
  return { matchups, teams: ids.map((id) => ({ id, name: names.get(id) ?? "Former team", manager: managers.get(id) ?? null })), mode, standings };
}
