/**
 * Players tab stat ranges (desktop Players tab, Sep 27 2026): "Last 30 / 14 / 7
 * Days" beside the season line on GET /fun/available. A range reads the hosted
 * scoring ledger, the same rows every league score is summed from, over the
 * last N days ending on the league's effective today (a sample league's frozen
 * clock included), so a range line matches what the player scored in hosted
 * leagues over that span.
 *
 * One grouped ledger read per request covers every player with rows in the
 * window; nobody is queried by id, so a dynasty board of thousands costs the
 * same as a playoff board of a hundred. The read is cached per league, range
 * and day in leagueReadCache and goes stale on any ledger write.
 */
import { and, gte, lte, sql } from "drizzle-orm";
import { hostedScoringEvents } from "../../../shared/models/hostedScoring";
import { derivedStat, pointsScore, type ScoringContext, type StatLine } from "@shared/hosted/scoringFormats";
import { exclusionKey, floorRead, leagueScoringRead, type GameExclusion } from "@shared/hosted/scoringExtras";
import { shiftIsoDay } from "@shared/hosted/etTime";
import { roundStat } from "@shared/hosted/numberFormats";
import { addToLine, exclusionWhere, gameFloorTotals, perGameAdds } from "../scoring/ledger";
import { ledgerRows } from "../scoring/foldedLedger";
import { cachedLeagueRead } from "../leagueReadCache";
import type { HostedDb } from "../core/db";

export type PlayersRange = "season" | "l30" | "l14" | "l7";
export const RANGE_DAYS: Record<Exclude<PlayersRange, "season">, number> = { l30: 30, l14: 14, l7: 7 };
const LABELS: Record<PlayersRange, string> = { season: "Season", l30: "Last 30 Days", l14: "Last 14 Days", l7: "Last 7 Days" };

/** The `range` query value, or "season" for anything this module does not serve. */
export function parseRange(v: unknown): PlayersRange {
  const s = String(v ?? "").toLowerCase();
  return s === "l30" || s === "l14" || s === "l7" ? s : "season";
}

export interface RangeMeta { range: PlayersRange; from: string | null; to: string | null; label: string }

/** The window a range covers: N days ending on (and including) `today`. Season has no window here. */
export function rangeMeta(range: PlayersRange, today: string): RangeMeta {
  if (range === "season") return { range, from: null, to: null, label: LABELS.season };
  return { range, from: shiftIsoDay(today, -(RANGE_DAYS[range] - 1)), to: today, label: LABELS[range] };
}

export interface RangeTotals {
  /** Summed ledger line, every stat the player logged in the window (hitting and pitching keys together). */
  line: StatLine;
  /** Games he batted in (distinct games with a plate appearance). */
  hitG: number;
  /** Games he pitched in (the ledger's G_P, else distinct games with an out or a batter faced). */
  pitchG: number;
}

/**
 * Every player's ledger totals over [from, to] in ONE grouped read. A game is
 * its gamePk, or its date for imported lines without one.
 */
export async function ledgerRangeTotals(db: HostedDb, from: string, to: string, exclude?: GameExclusion | null): Promise<Map<string, RangeTotals>> {
  const e = hostedScoringEvents;
  const rows: { playerId: string; stat: string; total: string; games: string | number }[] = await (db as any)
    .select({
      playerId: e.playerId,
      stat: e.stat,
      total: sql<string>`sum(${e.value})`,
      games: sql<number>`count(distinct coalesce(cast(${e.gamePk} as text), cast(${e.gameDate} as text)))`,
    })
    .from(ledgerRows())
    .where(and(gte(e.gameDate, from), lte(e.gameDate, to), ...exclusionWhere(exclude)))
    .groupBy(e.playerId, e.stat);
  const games = new Map<string, Record<string, number>>();
  const out = new Map<string, RangeTotals>();
  for (const r of rows) {
    const t = out.get(r.playerId) ?? { line: {}, hitG: 0, pitchG: 0 };
    t.line[r.stat] = (t.line[r.stat] ?? 0) + Number(r.total);
    out.set(r.playerId, t);
    const g = games.get(r.playerId) ?? {};
    g[r.stat] = Number(r.games);
    games.set(r.playerId, g);
  }
  for (const [id, t] of out) {
    const g = games.get(id)!;
    t.hitG = g.PA ?? g.AB ?? 0;
    t.pitchG = t.line.G_P != null && t.line.G_P > 0 ? Math.round(t.line.G_P) : Math.max(g.OUTS ?? 0, g.TBF ?? 0);
    // Reversed rows leave zero sums behind: drop them so a corrected-away stat reads as absent.
    for (const [k, v] of Object.entries(t.line)) if (Math.abs(v) < 1e-9) delete t.line[k];
  }
  // Only the floor: this read feeds the table's points, and games come from the counts above.
  if (exclude?.perGame?.floor) for (const g of await perGameAdds(db, [gte(e.gameDate, from), lte(e.gameDate, to), ...exclusionWhere(exclude)], { ...exclude.perGame, games: false })) addToLine(out.get(g.playerId)?.line, g.add);
  return out;
}

/** The league's range totals, cached per league + range + day, stale on ledger writes (a sample league keeps them for hours). */
export async function leagueRangeTotals(db: HostedDb, league: { id: string; settings: any; visibility?: string | null; mode?: string | null }, meta: RangeMeta): Promise<Map<string, RangeTotals>> {
  if (meta.range === "season" || !meta.from || !meta.to) return new Map();
  const ex = leagueScoringRead(league);
  return cachedLeagueRead("players-range", league.id, [meta.range, meta.from, meta.to, exclusionKey(ex)],
    { ttlMs: 5 * 60_000, ledger: true, sample: league.visibility === "sample", survivesWrites: league.visibility !== "sample" },
    () => ledgerRangeTotals(db, meta.from!, meta.to!, ex));
}

/**
 * What the league's per-game floor (Minimum Fantasy Points per Game) added to every player over a season, for the
 * Players table's Season view: that view reads each player's MLB season line, which cannot see a single game. Empty
 * with no floor. A season's games are a heavy read for one column, so it runs in two-week reads, only for a league with
 * a floor, and is kept for half an hour.
 */
export async function leagueSeasonFloors(db: HostedDb, league: { id: string; settings: any; visibility?: string | null }, season: number, today: string): Promise<Map<string, number>> {
  const read = floorRead(league.settings);
  if (!read) return new Map();
  const last = today < `${season}-12-31` ? today : `${season}-12-31`;
  return cachedLeagueRead("players-floors", league.id, [season, today, exclusionKey(read)],
    { ttlMs: 30 * 60_000, sample: league.visibility === "sample", survivesWrites: league.visibility !== "sample" },
    () => gameFloorTotals(db, `${season}-01-01`, last, read, { spanDays: 14 }));
}

export interface RangeStats { ytd: Record<string, number | null>; cats: Record<string, number | null>; points: number }

/**
 * One player's range line in the shapes the season path sends: `cats` keyed by
 * the league's categories (rates recomputed from components by derivedStat,
 * exactly as standings compute them), `ytd` the fixed stat columns plus the
 * categories, and fantasy points under the league's weights. G is games played
 * in the window. No ledger rows: counting stats 0, rates null, G 0.
 */
export function rangeStatsFor(t: RangeTotals | undefined, slot: "H" | "P", categories: string[], weights: Record<string, number>, ctx?: ScoringContext | null): RangeStats {
  const line = t?.line ?? {};
  // Rounded as fmtStat prints (roundStat): BAA keeps three places, not a tenth.
  const d = (k: string) => roundStat(k, derivedStat(k, line, ctx), ctx?.custom.get(k)?.def.precision);
  const cats: Record<string, number | null> = {};
  for (const c of categories) { const k = String(c).toUpperCase(); cats[c] = d(k === "K" ? "K_P" : k); }
  const fixed: Record<string, number | null> = slot === "P"
    ? { G: t?.pitchG ?? 0, IP: d("IP"), W: d("W"), L: d("L"), SV: d("SV"), HLD: d("HLD"), SVHD: d("SVHD"), QS: d("QS"), K_P: d("K_P"), K: d("K_P"), ERA: d("ERA"), WHIP: d("WHIP"), K9: d("K9") }
    : { G: t?.hitG ?? 0, PA: d("PA"), AB: d("AB"), H: d("H"), R: d("R"), HR: d("HR"), RBI: d("RBI"), SB: d("SB"), CS_B: d("CS_B"), NSB: d("NSB"), BB: d("BB"), SO: d("K_B"), AVG: d("AVG"), OBP: d("OBP"), SLG: d("SLG"), OPS: d("OPS") };
  const points = t ? Math.round(pointsScore(line, weights ?? {}, ctx) * 10) / 10 : 0;
  return { ytd: { ...cats, ...fixed }, cats, points };
}
