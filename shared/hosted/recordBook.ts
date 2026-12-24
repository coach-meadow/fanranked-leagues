/**
 * Record book rules, pure: each side's score in a stored result, win streaks, the best and worst marks
 * of each result kind, head-to-head records, and titles across archived seasons. recordBook, matchupPreview and
 * seasonAwards in server/hosted/recap.ts load the matchups and the archive and call these.
 */
import { awardKeyOf, seasonKeys } from "./archivedSeason";
import { matchupSide } from "./bracket";
import type { HistoryAliases } from "./historyEdits";
import { wltPct, type WLT } from "./scheduleCompare";
import { beatsCategoryValue, isH2HFormat } from "./scoringFormats";
import { STAT_CATALOG, type StatDef } from "./statCatalog";
import { andList } from "../words";

/** Points a side scored in a stored result, or category wins. */
export function sideScore(result: any, side: "a" | "b"): number {
  if (!result || result.kind === "bye") return 0;
  if (result.kind === "h2h_points") return Number(side === "a" ? result.a : result.b);
  return side === "a" ? Number(result.wins) : Number(result.losses);
}

/** A stored result with only what winnerOf and sideScore read: the Teams core keeps its finals this small, so the
 *  per-category arrays stay out of the cache. Null for no result. */
export interface SlimResult { kind?: unknown; a?: unknown; b?: unknown; winner?: unknown; wins?: unknown; losses?: unknown; ties?: unknown; notCounted?: unknown; tiebreak?: unknown }
const SLIM_KEYS = ["kind", "a", "b", "winner", "wins", "losses", "ties", "notCounted", "tiebreak"] as const;
export function slimResult(result: unknown): SlimResult | null {
  if (!result || typeof result !== "object") return null;
  const r = result as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of SLIM_KEYS) if (r[k] !== undefined) out[k] = r[k];
  return out;
}

export function winnerOf(result: any): "a" | "b" | "tie" | null {
  if (!result || result.kind === "bye" || result.notCounted) return null;
  return matchupSide(result);
}

/** The season a final belongs to: its stamp, else the league's season (an unstamped row is this season's,
 *  matchupScope). Moved from recap.ts recordBook. */
export function finalSeason(m: { seasonYear?: number | null }, leagueSeason: number | string | null | undefined): number | null {
  return m.seasonYear != null ? Number(m.seasonYear) : Number(leagueSeason) || null;
}

/** Every stat key fullSample reads: importedFinals keeps only these per side. A test pins the list to fullSample's
 *  n("X") keys. Moved from recap.ts. */
export const FULL_SAMPLE_STATS = ["H", "R", "RBI", "HR", "K_P", "IP", "W", "L", "SV", "QS"] as const;

/** A rate mark from a week a team barely played (an eliminated playoff team with one game: .500 average, 0.00 ERA) is
 *  no record. Imported weeks carry the team's counting totals (statsA / statsB); a rate needs a real week behind it,
 *  read off whichever counting categories the league scores. Engine weeks carry no totals here and pass. Moved from
 *  recap.ts. */
// Every rate in the stat catalog counts, plus L and BS, which a short week also flatters.
const isRate = (s: StatDef) => s.format === "rate2" || s.format === "rate3" || s.format === "pct";
const HIT_RATES = new Set(["AVG", "OBP", "SLG", "OPS", ...STAT_CATALOG.filter((s) => !s.pitcher && isRate(s)).map((s) => s.key)]);
const PIT_RATES = new Set(["ERA", "WHIP", "K9", "L", "BS", ...STAT_CATALOG.filter((s) => s.pitcher && isRate(s)).map((s) => s.key)]);
export function fullSample(cat: string, stats: Record<string, number> | null | undefined): boolean {
  if (!stats) return true;
  const c = String(cat).toUpperCase();
  const n = (k: string) => (Number.isFinite(Number(stats[k])) ? Number(stats[k]) : null);
  if (HIT_RATES.has(c)) {
    const h = n("H"), r = n("R"), rbi = n("RBI"), hr = n("HR");
    if (h != null) return h >= 20;
    if (r != null && rbi != null) return r + rbi >= 20;
    if (r != null) return r >= 10;
    if (hr != null) return hr >= 3;
    return true;
  }
  if (PIT_RATES.has(c)) {
    const k = n("K_P"), ip = n("IP"), w = n("W"), l = n("L"), sv = n("SV"), qs = n("QS");
    if (ip != null) return ip >= 20;
    if (k != null) return k >= 25;
    if (w != null && l != null) return w + l >= 3;
    if (sv != null || qs != null) return (sv ?? 0) + (qs ?? 0) >= 3;
    return true;
  }
  return true;
}

/** A week's Team of the Week. `of` is null when `n` is points; otherwise `n` is the categories the team led and `of`
 *  the categories scored that week. */
export interface WeekLeader { fid: string; n: number; of: number | null }
/** One game of the week weekLeader reads: the league's own matchup (live or final) or an imported final. */
export interface LeaderGame { franchiseA: string; franchiseB: string | null; result: any; statsA?: Record<string, number> | null; statsB?: Record<string, number> | null }

/**
 * The week's Team of the Week. A categories week goes to the team that ranked first across every
 * team in the league, not just its own matchup, in the most categories; a category two teams share first in counts
 * for both, and a tie on that count goes to the team that won more categories in its own matchup. A rate stat from a
 * week a team barely played (fullSample) leads nothing. A points week, or a categories week whose results keep no
 * category lines, goes to the top score (sideScore). Byes are left out; null when no game is scored.
 */
export function weekLeader(games: readonly LeaderGame[], lower: (cat: string) => boolean): WeekLeader | null {
  const sides: { fid: string; score: number; cats: Map<string, number> }[] = [];
  let byCategory = false;
  for (const g of games) {
    const r = g.result; if (!r || r.kind === "bye") continue;
    const per: any[] = r.kind === "h2h_categories" && Array.isArray(r.perCategory) ? r.perCategory : [];
    if (per.length) byCategory = true;
    for (const [fid, side, stats] of [[g.franchiseA, "a", g.statsA], [g.franchiseB, "b", g.statsB]] as [string | null, "a" | "b", Record<string, number> | null | undefined][]) {
      if (!fid) continue;
      const cats = new Map<string, number>();
      for (const p of per) {
        const cat = String(p?.cat ?? ""); const v = p?.[side] == null ? NaN : Number(p[side]);
        if (cat && Number.isFinite(v) && fullSample(cat, stats)) cats.set(cat, v);
      }
      const score = sideScore(r, side);
      sides.push({ fid, score: Number.isFinite(score) ? score : 0, cats });
    }
  }
  if (!sides.length) return null;
  // Several opponents a period: a team appears once a game with the same lines, so keep one entry per team. A
  // categories team's tie-break score adds the categories it won in each game; a points score is the same in each.
  const merged = new Map<string, { fid: string; score: number; cats: Map<string, number> }>();
  for (const s of sides) {
    const seen = merged.get(s.fid);
    if (!seen) { merged.set(s.fid, { ...s }); continue; }
    if (byCategory) seen.score += s.score;
    // A league page gets a team's category line on one of its games, not all of them (matchupPayload.ts).
    if (!seen.cats.size) seen.cats = s.cats;
  }
  if (merged.size < sides.length) { sides.length = 0; sides.push(...merged.values()); }
  if (!byCategory) { const top = sides.reduce((x, y) => (y.score > x.score ? y : x)); return { fid: top.fid, n: top.score, of: null }; }
  const scored = new Set(sides.flatMap((s) => [...s.cats.keys()]));
  const best = new Map<string, number>();
  for (const s of sides) for (const [cat, v] of s.cats) if (beatsCategoryValue(v, best.get(cat), lower(cat))) best.set(cat, v);
  const led = sides.map((s) => ({ s, n: [...s.cats].filter(([cat, v]) => v === best.get(cat)).length }));
  const top = led.reduce((x, y) => (y.n > x.n || (y.n === x.n && y.s.score > x.s.score) ? y : x));
  return { fid: top.s.fid, n: top.n, of: scored.size };
}

/** The two kinds of matchup result a mark can rank. A points week is never ranked against a categories week. */
export type MarkKind = "h2h_points" | "h2h_categories";
/** One final the record book reads, the league's own or an imported one, with the season it belongs to. */
export interface RecordFinal { franchiseA: string; franchiseB: string | null; week: number; season: number | null; result: any }
/** Finals in season then week order (a final with no season first): the order streaks and head to head read them in.
 *  Moved from recap.ts recordBook. */
export const finalOrder = (x: { season: number | null; week: number }, y: { season: number | null; week: number }): number => (x.season ?? 0) - (y.season ?? 0) || x.week - y.week;
/** One side of a final: its score (points, or categories won) in that result's kind. */
export interface MatchupScore { fid: string; season: number | null; week: number; kind: MarkKind; score: number; margin: number; opp: string | null }
export interface WinStreak { fid: string; length: number; season: number | null; startWeek: number; endWeek: number }

/** Which mark a record line is: a result kind's best, worst, biggest-win and closest-win marks, the longest win streak,
 *  this season's total (League History PR 7c), and All Time's Most Points in a Season (PR 8b). Labels change with the
 *  format; the key does not. */
export type RecordLineKey = "best" | "worst" | "rout" | "closest" | "streak" | "seasonTotal" | "seasonBest";
/**
 * How a record sits among every value of its kind. `n` values from `min` to `max`,
 * their mean and median (to the thousandth), and `bins`: how many values fall in each equal slice of lo..hi, low to
 * high, the line the Record Book draws. lo..hi is min..max, or for whole numbers min - 0.5..max + 0.5 so each value
 * sits mid-slice.
 */
export interface StatSpread { n: number; mean: number; median: number; min: number; max: number; lo: number; hi: number; bins: number[] }
/** A matchup line's spread: the mark's own value (`at`, on the spread's scale) and its average and median worded in
 *  the line's units ("142.3 pts"). */
export interface LineSpread extends StatSpread { at: number; meanText: string; medianText: string; minText: string; maxText: string }

/** One line of the record book's Matchup Records (recordBook in server/hosted/recap.ts). `spread`: every week's score
 *  (or win margin) of the line's kind, for the marks that have one. */
export interface RecordLine { key: RecordLineKey; label: string; franchiseId: string | null; name: string; value: string; week?: number | null; season?: number | null; detail?: string; spread?: LineSpread }
/** The best single-week mark in one scored category; `spread`: every counted team-week in that category. */
export interface BestWeekLine { cat: string; value: number; franchiseId: string; name: string; week: number; season: number | null; spread?: StatSpread }
/** One archived season's champion as the record book lists it. */
export interface RecordChampion { season: number; franchiseId: string | null; name: string; toiletBowlLoser: string | null; places: { place: number; franchiseId: string | null; name: string }[] }
/** GET /records (recordBook in server/hosted/recap.ts): this season's book, every season's (`?scope=all`), or one past
 *  season's (`?season=`, League History PR 7c). Champions and titles are league-wide in every view. */
export interface RecordBookResponse {
  /** A commissioner moved a stored score in this league (shared/hosted/commishOverrides.ts). */
  adjusted?: boolean;
  /** Which book this is (League History PR 8b): "all" for ?scope=all, "past" for a past ?season=, else "current". */
  scope: RecordBookScope;
  /** null for All Time, the book's year otherwise. */
  season: number | null;
  weeks: number;
  lines: RecordLine[];
  bestWeek: BestWeekLine[];
  /** The best full-season total in each category (Season Records); All Time only, else []. */
  bestSeason: BestSeasonLine[];
  /** Most Points in a Season (key "seasonBest"); All Time only, else []. */
  seasonLines: RecordLine[];
  /** The years the book covers; All Time only, else null. */
  cover: RecordCover | null;
  champions: RecordChampion[];
  dynasty: TitleCount[];
}

/** Every side's score and each team's longest run of wins, from finals in season then week order. A streak never
 *  runs across seasons: the count starts over when the season changes. */
export function matchupScores(finals: RecordFinal[]): { scores: MatchupScore[]; streak: WinStreak | null } {
  const scores: MatchupScore[] = [];
  // Several opponents a period: a points team's score is the same in each game, so it counts once a week.
  const pointsSeen = new Set<string>();
  const weeks = new Map<string, Map<string, { season: number | null; week: number; won: number; lost: number }>>();
  for (const m of finals) {
    const r = m.result; if (!r || r.kind === "bye" || r.notCounted || !m.franchiseB) continue;
    const kind: MarkKind = r.kind === "h2h_points" ? "h2h_points" : "h2h_categories";
    const a = sideScore(r, "a"), b = sideScore(r, "b");
    for (const [fid, score, margin, opp] of [[m.franchiseA, a, a - b, m.franchiseB], [m.franchiseB, b, b - a, m.franchiseA]] as [string, number, number, string][]) {
      const key = `${m.season}|${m.week}|${fid}`;
      if (kind === "h2h_points" && pointsSeen.has(key)) continue;
      if (kind === "h2h_points") pointsSeen.add(key);
      scores.push({ fid, season: m.season, week: m.week, kind, score, margin, opp });
    }
    const w = winnerOf(r);
    for (const [fid, won, lost] of [[m.franchiseA, w === "a", w === "b"], [m.franchiseB, w === "b", w === "a"]] as [string, boolean, boolean][]) {
      const byWeek = weeks.get(fid) ?? new Map(); weeks.set(fid, byWeek);
      const wk = byWeek.get(`${m.season}|${m.week}`) ?? { season: m.season, week: m.week, won: 0, lost: 0 };
      if (won) wk.won += 1; if (lost) wk.lost += 1;
      byWeek.set(`${m.season}|${m.week}`, wk);
    }
  }
  // A team's week reads W when it won more games than it lost; a streak is a run of such weeks within a season.
  let streak: WinStreak | null = null;
  for (const [fid, byWeek] of weeks) {
    const s: { season: number | null; cur: number; start: number; best: WinStreak | null } = { season: null, cur: 0, start: 0, best: null };
    const ordered = [...byWeek.values()].sort((x, y) => (x.season ?? -Infinity) - (y.season ?? -Infinity) || x.week - y.week);
    ordered.forEach((wk, i) => {
      if (i === 0 || s.season !== wk.season) { s.season = wk.season; s.cur = 0; }
      if (wk.won > wk.lost) { if (s.cur === 0) s.start = wk.week; s.cur += 1; } else s.cur = 0;
      if (s.cur > (s.best?.length ?? 0)) s.best = { fid, length: s.cur, season: wk.season, startWeek: s.start, endWeek: wk.week };
    });
    if (s.best && s.best.length > (streak?.length ?? 0)) streak = s.best;
  }
  return { scores, streak };
}

/** One final as head to head reads it: a RecordFinal, plus whether it was a playoff meeting (titleBracketGame). */
export interface PairFinal extends RecordFinal { playoff?: boolean }
export interface PairMeeting { season: number | null; week: number; mine: number; theirs: number; result: "W" | "L" | "T"; playoff: boolean }
export interface PairRecord {
  opp: string;
  name: string;
  /** Every meeting (#2768's allTime). */
  all: WLT;
  /** Meetings in `season` (#2768's season); zero when `season` is null. */
  season: WLT;
  /** Playoff meetings. */
  playoff: WLT;
  /** Points, or categories won, summed over every meeting (sideScore). */
  for: number;
  against: number;
  /** Every meeting, season then week order. */
  meetings: PairMeeting[];
  /** The latest meeting (the last of `meetings`). */
  last: PairMeeting | null;
}

/**
 * One team's record against every opponent, from final rows.
 * Either side of a game counts. A bye or one-sided row does not. A game no side won (winnerOf null) is skipped, as the
 * matchup preview's season series skips it (#2768 counted it as a tie). Rows go in season then week order. Best record
 * first (wltPct of `all`), then more wins, then name.
 */
export function pairRecords(finals: readonly PairFinal[], key: string, season: number | null, nameOf: (key: string) => string): PairRecord[] {
  const by = new Map<string, PairRecord>();
  const none = (): WLT => ({ w: 0, l: 0, t: 0 });
  for (const m of [...finals].sort(finalOrder)) {
    const r = m.result;
    if (!r || r.kind === "bye" || !m.franchiseB) continue;
    if (m.franchiseA !== key && m.franchiseB !== key) continue;
    const w = winnerOf(r);
    if (!w) continue;
    const side = m.franchiseA === key ? "a" : "b";
    const opp = side === "a" ? m.franchiseB : m.franchiseA;
    const rec = by.get(opp) ?? { opp, name: nameOf(opp), all: none(), season: none(), playoff: none(), for: 0, against: 0, meetings: [], last: null };
    const result: "W" | "L" | "T" = w === "tie" ? "T" : w === side ? "W" : "L";
    const k = result === "W" ? "w" : result === "L" ? "l" : "t";
    const playoff = !!m.playoff;
    rec.all[k] += 1;
    if (season != null && m.season === season) rec.season[k] += 1;
    if (playoff) rec.playoff[k] += 1;
    const mine = sideScore(r, side), theirs = sideScore(r, side === "a" ? "b" : "a");
    rec.for += mine; rec.against += theirs;
    const meeting: PairMeeting = { season: m.season, week: Number(m.week), mine, theirs, result, playoff };
    rec.meetings.push(meeting);
    rec.last = meeting;
    by.set(opp, rec);
  }
  return [...by.values()].sort((a, b) => wltPct(b.all) - wltPct(a.all) || b.all.w - a.all.w || a.name.localeCompare(b.name));
}

/** Everything one side won and gave up against one rival: categories (won, lost, tied) or points (for, against). */
export interface PairTotals { kind: "categories" | "points"; mine: number; theirs: number; ties: number }

/**
 * `key`'s totals against each rival, by rival key, over the same games pairRecords counts. A league that changed how it
 * scores has both kinds of result; categories and points never add up together, so a rival's totals keep the kind of
 * their newest meeting alone.
 */
export function pairTotals(finals: readonly PairFinal[], key: string): Map<string, PairTotals> {
  const out = new Map<string, PairTotals>();
  for (const m of [...finals].sort(finalOrder)) {
    const r = m.result;
    if (!m.franchiseB || (m.franchiseA !== key && m.franchiseB !== key) || !winnerOf(r)) continue;
    const side = m.franchiseA === key ? "a" : "b";
    const opp = side === "a" ? m.franchiseB : m.franchiseA;
    const kind = r?.kind === "h2h_points" ? "points" : "categories";
    const had = out.get(opp);
    const t = had?.kind === kind ? had : { kind, mine: 0, theirs: 0, ties: 0 } as PairTotals;
    t.mine += sideScore(r, side);
    t.theirs += sideScore(r, side === "a" ? "b" : "a");
    t.ties += kind === "categories" ? Number(r?.ties) || 0 : 0;
    out.set(opp, t);
  }
  return out;
}

/** Equal slices for a spread of fractional values (rates, points). */
export const SPREAD_BINS = 24;
/** Whole-number values spanning at most this many get one slice per value, so a count stat (HR, wins) never leaves
 *  empty slices between its values. */
const WHOLE_SPAN_MAX = 40;
const thousandth = (x: number) => Math.round(x * 1000) / 1000;

/** The spread of a record's values (StatSpread); null with fewer than two finite values. */
export function statSpread(values: Iterable<number>): StatSpread | null {
  const v = Array.from(values).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  const n = v.length;
  if (n < 2) return null;
  const min = v[0], max = v[n - 1];
  const whole = v.every((x) => Number.isInteger(x)) && max - min + 1 <= WHOLE_SPAN_MAX;
  const count = whole ? max - min + 1 : SPREAD_BINS;
  const width = whole ? 1 : (max - min) / SPREAD_BINS;
  const bins = new Array<number>(count).fill(0);
  for (const x of v) bins[width > 0 ? Math.min(count - 1, Math.floor((x - min) / width)) : 0] += 1;
  const median = n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
  return { n, mean: thousandth(v.reduce((t, x) => t + x, 0) / n), median: thousandth(median), min, max, lo: whole ? min - 0.5 : min, hi: whole ? max + 0.5 : max, bins };
}

/** Which values a matchup mark ranks among (matchupMarks): every score of its kind for the best and worst weeks,
 *  every winning margin for the biggest and closest wins. */
export function markValues(scores: readonly MatchupScore[], kind: MarkKind, mark: "best" | "worst" | "rout" | "closest"): number[] {
  const list = scores.filter((s) => s.kind === kind);
  return mark === "best" || mark === "worst" ? list.map((s) => s.score) : list.filter((s) => s.margin > 0).map((s) => s.margin);
}

/** The best, worst, biggest-win and closest-win marks among one kind of result; null when there is none of that kind. */
export function matchupMarks(scores: MatchupScore[], kind: MarkKind) {
  const list = scores.filter((s) => s.kind === kind);
  if (!list.length) return null;
  return {
    best: [...list].sort((x, y) => y.score - x.score)[0],
    worst: [...list].sort((x, y) => x.score - y.score)[0],
    rout: [...list].sort((x, y) => y.margin - x.margin)[0],
    closest: list.filter((x) => x.margin > 0).sort((x, y) => x.margin - y.margin)[0] ?? null,
  };
}

export interface MarkLabels { best: string; worst: string; rout: string; closest: string }
const MARK_LABELS: Record<MarkKind, MarkLabels> = {
  h2h_points: { best: "Best Week", worst: "Lowest Week", rout: "Biggest Win", closest: "Closest Win" },
  h2h_categories: { best: "Most Categories in a Week", worst: "Fewest Categories in a Week", rout: "Biggest Win", closest: "Closest Win" },
};
/** The labels of one result kind's marks, for a league that plays that kind now. */
export const markLabels = (kind: MarkKind): MarkLabels => MARK_LABELS[kind];

/** A mark's score in its kind's units, to the tenth: "1 cat", never "1 cats". */
export function markUnits(kind: MarkKind, n: number): string {
  const v = Math.round(n * 10) / 10;
  return `${v} ${kind === "h2h_points" ? (n === 1 ? "pt" : "pts") : (n === 1 ? "cat" : "cats")}`;
}

/** A league that changed format holds both kinds; the kind it does not play now says which it is. */
const OTHER_KIND_LABELS: Record<MarkKind, MarkLabels> = {
  h2h_points: { best: "Best Points Week", worst: "Lowest Points Week", rout: "Biggest Points Win", closest: "Closest Points Win" },
  h2h_categories: { best: "Most Categories in a Week", worst: "Fewest Categories in a Week", rout: "Biggest Category Win", closest: "Closest Category Win" },
};

/** Which result kinds get marks, and their labels. Points marks and categories marks stay apart: an imported season
 *  keeps its own result kind, so a league that changed format gets each kind's marks, the kind it plays now first. A
 *  season-long format (roto, points) plays neither kind now, so its most recent kind leads. */
export function markKinds(scores: MatchupScore[], format: string): { kind: MarkKind; labels: MarkLabels }[] {
  const latest: MarkKind = scores.length ? scores[scores.length - 1].kind : "h2h_categories";
  const primary: MarkKind = format === "h2h_points" || format === "h2h_categories" ? format : latest;
  const kinds = ([primary, primary === "h2h_points" ? "h2h_categories" : "h2h_points"] as MarkKind[]).filter((k) => scores.some((s) => s.kind === k));
  return kinds.map((kind) => ({ kind, labels: kinds.length > 1 && kind !== primary ? OTHER_KIND_LABELS[kind] : MARK_LABELS[kind] }));
}

/** One franchise's titles across the archived seasons: a current franchise, or a team that left. */
export interface TitleCount {
  /** The franchise key (archivedSeason franchiseKey): a current franchise's id, else a team that left. */
  key: string;
  /** The current franchise; null for a team that left. */
  franchiseId: string | null;
  name: string;
  titles: number;
  seasons: number[];
}

export interface TitleSeason { season: number | string; standings?: unknown; awards?: { champion?: string | null; championName?: string | null } | null }

/**
 * Titles from the archived seasons, most first. Who won is the one identity rule: each season's
 * champion as a franchise key (archivedSeason seasonKeys, awardKeyOf), so a current franchise keeps awardHolder's
 * answer (a renewed league's name-only title goes to the current team of that name, as the trophy case counts it), and
 * a team that left keeps one row across its names (one manager) and apart from another team that left under the same
 * name. `nameOf` names a current franchise; any other key reads under the name of its newest title. `aliases` (the
 * league's cleaned settings.historyAliases) link past teams to current franchises on read.
 */
export function titleCounts(seasons: readonly TitleSeason[], current: readonly { id: string; name: string }[], nameOf: (franchiseId: string) => string | null | undefined = () => null, aliases: HistoryAliases = {}): TitleCount[] {
  const currentIds = new Set(current.map((f) => String(f.id)));
  const titles = new Map<string, { won: { season: number; name: string }[] }>();
  for (const s of seasons) {
    const champion = s.awards?.champion, won = String(s.awards?.championName ?? "").trim();
    const key = awardKeyOf(seasonKeys(s.standings, current, aliases), champion, s.awards?.championName, current, aliases);
    if (!key) continue;
    const t = titles.get(key) ?? { won: [] };
    t.won.push({ season: Number(s.season), name: won });
    titles.set(key, t);
  }
  return Array.from(titles, ([key, t]) => {
    const seasonsWon = t.won.map((w) => w.season).sort((a, b) => a - b);
    const newest = [...t.won].sort((a, b) => b.season - a.season).find((w) => w.name)?.name;
    const franchiseId = currentIds.has(key) ? key : null;
    return { key, franchiseId, name: (franchiseId ? nameOf(franchiseId) : null) || newest || "Team", titles: seasonsWon.length, seasons: seasonsWon };
  }).sort((x, y) => y.titles - x.titles || Math.max(...y.seasons) - Math.max(...x.seasons));
}

/**
 * The teams a short Most Titles line names: the first `n` of titleCounts' order, and every team tied with the last of
 * them, so a tie is never cut by the order the rows happen to sort in.
 */
export function titleLeaders<T extends { titles: number }>(titles: readonly T[], n: number): T[] {
  if (n <= 0 || titles.length <= n) return n <= 0 ? [] : [...titles];
  const least = titles[n - 1].titles;
  return titles.filter((t, i) => i < n || t.titles === least);
}

// ── Season Records, the covered range and the footnote (League History PR 8b) ──

/** The best full-season total in one category. */
export interface BestSeasonLine { cat: string; value: number; franchiseId: string | null; name: string; season: number; spread?: StatSpread }
/** One standings row as Season Records read it, already named by the caller. */
export interface SeasonTotalsRow { franchiseId: string | null; name: string; pointsFor: number | null; stats: Readonly<Record<string, number>> }
/** One imported season's standings (hosted_season_history kind "standings"): its own format, categories and rows. */
export interface SeasonTotals { season: number; format: string; categories: readonly string[]; rows: readonly SeasonTotalsRow[] }
export interface SeasonPointsMark { season: number; franchiseId: string | null; name: string; points: number; spread?: StatSpread }

/** The seasons before the league's own (`leagueSeason`, still being played or set up), split by the season list's
 *  `inProgress`: finished seasons (an archive row) and seasons an import is still reading. Sorted oldest first.
 *  `rows` is seasonHistory's list (server/hosted/rollover.ts). */
export function bookSeasons(rows: readonly { season: number | string; inProgress?: boolean }[], leagueSeason: number): { finished: number[]; inProgress: number[] } {
  const finished: number[] = [], inProgress: number[] = [];
  for (const r of rows) {
    const season = Number(r.season);
    if (!Number.isFinite(season) || season >= leagueSeason) continue;
    (r.inProgress ? inProgress : finished).push(season);
  }
  const up = (a: number, b: number) => a - b;
  return { finished: [...new Set(finished)].sort(up), inProgress: [...new Set(inProgress)].sort(up) };
}

/**
 * Season Records, walking seasons oldest first and each season's rows in order. Each season reads by its own format:
 * - Head-to-head seasons (isH2HFormat) are skipped.
 * - A season-points season ("points") gives Most Points: a finite `pointsFor` above 0 that beatsCategoryValue the
 *   mark so far (higher is better). Its category stats are not read.
 * - Any other season (rotisserie, "roto_5x5") gives category bests: for each of the season's own `categories` and
 *   each row, a finite `stats[cat]` that passes fullSample(cat, stats) and beatsCategoryValue(v, best, lower(cat)).
 * A tie keeps the older mark. `best` comes back in first-seen order (the caller sorts it). `seasons` lists, oldest
 * first, every season that gave at least one value.
 */
export function seasonRecords(seasons: readonly SeasonTotals[], lower: (cat: string) => boolean): { best: BestSeasonLine[]; mostPoints: SeasonPointsMark | null; seasons: number[] } {
  const best = new Map<string, BestSeasonLine>();
  let mostPoints: SeasonPointsMark | null = null;
  const gave = new Set<number>();
  // Every counted team-season, for each mark's spread.
  const seen = new Map<string, number[]>();
  const points: number[] = [];
  const note = (cat: string, v: number) => { const list = seen.get(cat); if (list) list.push(v); else seen.set(cat, [v]); };
  for (const s of [...seasons].sort((a, b) => a.season - b.season)) {
    if (isH2HFormat(s.format)) continue;
    if (s.format === "points") {
      for (const r of s.rows) {
        const p = r.pointsFor == null ? NaN : Number(r.pointsFor);
        if (!Number.isFinite(p) || p <= 0) continue;
        gave.add(s.season);
        points.push(p);
        if (beatsCategoryValue(p, mostPoints?.points, false)) mostPoints = { season: s.season, franchiseId: r.franchiseId, name: r.name, points: p };
      }
      continue;
    }
    for (const cat of s.categories) {
      for (const r of s.rows) {
        const raw = r.stats?.[cat];
        const v = raw == null ? NaN : Number(raw);
        if (!Number.isFinite(v) || !fullSample(cat, r.stats)) continue;
        gave.add(s.season);
        note(cat, v);
        if (beatsCategoryValue(v, best.get(cat)?.value, lower(cat))) best.set(cat, { cat, value: v, franchiseId: r.franchiseId, name: r.name, season: s.season });
      }
    }
  }
  const withSpread = <T extends object>(mark: T, values: number[] | undefined): T => { const spread = statSpread(values ?? []); return spread ? { ...mark, spread } : mark; };
  return {
    best: [...best.values()].map((b) => withSpread(b, seen.get(b.cat))),
    mostPoints: mostPoints ? withSpread(mostPoints, points) : null,
    seasons: [...gave].sort((a, b) => a - b),
  };
}

/** The years the All Time book covers, every list sorted:
 *  `from`/`to`: the first and last year with a mark, a title or season totals.
 *  `gaps`: years between them with none of those and not in progress.
 *  `titlesOnly`: years with a title and no mark or totals.
 *  `totals`: years Season Records read.
 *  `inProgress`: years an import was still reading (from bookSeasons). */
export interface RecordCover { from: number; to: number; gaps: number[]; titlesOnly: number[]; totals: number[]; inProgress: number[] }

const yearsOf = (it: Iterable<number | null>): number[] => [...new Set([...it].filter((y): y is number => y != null && Number.isFinite(Number(y))).map(Number))].sort((a, b) => a - b);

/** null when there is no mark, title or totals at all. A null mark season is skipped. */
export function recordCover(f: { marks: Iterable<number | null>; titles: Iterable<number>; totals: Iterable<number>; inProgress: Iterable<number> }): RecordCover | null {
  const marks = yearsOf(f.marks), titles = yearsOf(f.titles), totals = yearsOf(f.totals), inProgress = yearsOf(f.inProgress);
  const any = yearsOf([...marks, ...titles, ...totals]);
  if (!any.length) return null;
  const from = any[0], to = any[any.length - 1];
  const held = new Set([...any, ...inProgress]);
  const gaps: number[] = [];
  for (let y = from + 1; y < to; y++) if (!held.has(y)) gaps.push(y);
  const played = new Set([...marks, ...totals]);
  return { from, to, gaps, titlesOnly: titles.filter((y) => !played.has(y)), totals, inProgress };
}

/** Years as copy, oldest first, duplicates dropped. A run of three or more reads "2016 to 2018"; anything else is
 *  listed year by year; andList (tradeNotices.ts) joins the pieces. [2019, 2020] -> "2019 and 2020";
 *  [2016, 2017, 2018, 2021] -> "2016 to 2018 and 2021". */
export function yearList(years: Iterable<number>): string {
  const ys = yearsOf(years);
  const pieces: string[] = [];
  for (let i = 0; i < ys.length;) {
    let j = i;
    while (j + 1 < ys.length && ys[j + 1] === ys[j] + 1) j++;
    if (j - i >= 2) pieces.push(`${ys[i]} to ${ys[j]}`);
    else for (let k = i; k <= j; k++) pieces.push(String(ys[k]));
    i = j + 1;
  }
  return andList(pieces);
}

/** Which book a records answer is: every season, the league's own season, or one past season. */
export type RecordBookScope = "all" | "current" | "past";

/** A sentence about `years` with its verb in the singular or plural (more than one year named). */
const yearsSentence = (years: readonly number[], one: string, many: string) => `${yearList(years)} ${new Set(years).size > 1 ? many : one}`;

/** The book's footnote and its empty line. `bestWeek`, `bestSeason`, `seasonRecords`: whether the book has any Best
 *  Week, Best Season or Season Records line. All Time names the range it covers, the years it is missing and where
 *  Season Records come from; a season's book says what Best Week is. Sentence case. */
export function recordBookText(f: { scope: RecordBookScope; season: number | null; cover: RecordCover | null; bestWeek: boolean; bestSeason: boolean; seasonRecords: boolean; /** A commissioner moved a stored score: the numbers count it, so the book says so. */ adjusted?: boolean }): { note: string; empty: string } {
  const adjusted = f.adjusted ? " Commissioner score adjustments count in these numbers." : "";
  if (f.scope === "current") return { note: `Best Week is the top single-week mark in each scored category this season.${adjusted}`, empty: "Records fill in as weeks are scored." };
  if (f.scope === "past") return { note: f.bestWeek ? `Best Week is the top single-week mark in each scored category in ${f.season}.${adjusted}` : "", empty: `No weekly results are stored for ${f.season}.` };
  const c = f.cover;
  const out: string[] = [];
  if (c) {
    out.push(c.from === c.to ? `Covers ${c.from}.` : `Covers ${c.from} to ${c.to}.`);
    if (c.inProgress.length) out.push(yearsSentence(c.inProgress, "was still in progress when it was imported.", "were still in progress when they were imported."));
    if (c.gaps.length) out.push(yearsSentence(c.gaps, "is not in the books.", "are not in the books."));
    if (c.titlesOnly.length) out.push(yearsSentence(c.titlesOnly, "has a champion only.", "have a champion only."));
  }
  if (f.bestWeek) out.push("Best Week is each scored category's top single week.");
  if (c?.totals.length && (f.bestSeason || f.seasonRecords)) {
    const years = yearList(c.totals);
    out.push(f.bestSeason && f.seasonRecords ? `Best Season and Season Records use the full-season team totals stored for ${years}.`
      : f.bestSeason ? `Best Season uses the full-season team totals stored for ${years}.`
        : `Season Records use the full-season team totals stored for ${years}.`);
  }
  out.push("Titles count each past season's champion.");
  return { note: `${out.join(" ")}${adjusted}`, empty: "Records fill in as weeks are scored and seasons finish." };
}

/**
 * A record on its worst-to-best run: the worst value of its
 * kind, and how far from worst to best the average sits (0 to 1). The record is one end of its spread, so the end it is
 * on says which way the stat runs: an ERA record is the lowest value, and the worst week the highest.
 */
export function recordRun(spread: Pick<StatSpread, "min" | "max" | "mean">, record: number): { worst: number; average: number } {
  const lower = Math.abs(record - spread.min) < Math.abs(record - spread.max);
  const span = spread.max - spread.min;
  const up = span > 0 ? Math.min(1, Math.max(0, (spread.mean - spread.min) / span)) : 1;
  return { worst: lower ? spread.max : spread.min, average: lower ? 1 - up : up };
}

/** One bar of How Often: the results it counts from (a whole-number spread's own value), how many, and whether it holds
 *  the lowest or the highest result, which are the records. */
export interface SpreadBar { from: number; n: number; record: boolean }
export function spreadBars(s: StatSpread): SpreadBar[] {
  const width = (s.hi - s.lo) / s.bins.length;
  const whole = width === 1 && s.lo === s.min - 0.5;
  return s.bins.map((n, i) => ({ from: whole ? s.min + i : Math.round(s.lo + i * width), n, record: i === 0 || i === s.bins.length - 1 }));
}

/** One graph of the Matchup Records card: what it counts, its spread and the record lines under it. */
export interface RecordView { key: string; label: string; spread: LineSpread | null; lines: RecordLine[] }
/**
 * The Matchup Records card's graphs: the scores ("Categories in a Week", "Points in a Week") and the winning margins,
 * for each kind of result the league has played (a league that changed format has both, and a second kind's margins say
 * which they are). A line with no spread (the longest streak, a season's total) shows under every graph; with no graph at
 * all, one view holds every line.
 */
export function recordViews(lines: readonly RecordLine[]): RecordView[] {
  const plain = lines.filter((l) => !l.spread);
  const views = new Map<string, RecordView>();
  for (const l of lines) {
    if (!l.spread) continue;
    const cats = /cats?$/.test(l.spread.maxText);
    const of = l.key === "rout" || l.key === "closest" ? "margin" : l.key === "seasonBest" || l.key === "seasonTotal" ? "season" : "score";
    const key = `${of}-${cats ? "cats" : "pts"}`;
    const unit = cats ? "Categories" : "Points";
    const second = [...views.values()].some((v) => v.key.startsWith("margin") && v.key !== key);
    const label = of === "season" ? `${unit} in a Season` : of === "score" ? `${unit} in a Week` : second ? `${cats ? "Category" : "Points"} Margin` : "Winning Margin";
    const v = views.get(key) ?? { key, label, spread: l.spread, lines: [] };
    v.lines.push(l);
    views.set(key, v);
  }
  if (!views.size) return plain.length ? [{ key: "all", label: "Records", spread: null, lines: plain }] : [];
  return [...views.values()].map((v) => ({ ...v, lines: [...v.lines, ...plain] }));
}
