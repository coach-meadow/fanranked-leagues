/**
 * "Rank By" for the Dynasty Management tab: every way a manager may want to order a
 * roster, with each player's number under each. Dynasty consensus, each of the viewer's own boards,
 * last season's Player Values (dollars and rank) and Frank's projected next season (dollars and rank).
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { rankingSources, rankingEntries } from "../../shared/models/rankings";
import { type HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { valuesFor, type FrankLeaguePricing } from "./playerValues";
import { leagueFrankPricing, frankSeasonsFor, frankSeasonPool } from "./leagueFrank";

export type MetricKind = "rank" | "dollars";
export interface MetricOption { key: string; label: string; short: string; kind: MetricKind; note?: string }
export interface RankMetrics { options: MetricOption[]; byPlayer: Record<string, Record<string, number>>; boardsUrl: string }

/** Which season the Player Values describe: this one once it has stats, otherwise the last one that does. */
async function valueSeasonOf(league: any): Promise<number> {
  const { seasonWithValueLines } = await import("./frankValues");
  return (await seasonWithValueLines(Number(league.seasonYear)).catch(() => ({ season: Number(league.seasonYear) - 1 }))).season;
}

export async function consensusRanks(ids: Set<string>): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  try {
    // Lazy import: the rankings pool reads the site database, which the hosted test harness does not have.
    const { getPlayersWithRankings } = await import("../storage/players.storage");
    const pool = (await getPlayersWithRankings("dynasty")) as any[];
    for (const p of pool) if (ids.has(p.id) && p.consensusRank != null) out.set(p.id, Number(p.consensusRank));
  } catch (e: any) { console.warn("[rankMetrics] consensus unavailable:", e?.message ?? e); }
  return out;
}

/**
 * FanRanked Staff Rankings: the newest live staff board with a dynasty list, read the way the
 * public page reads it (published snapshot, capped at its published rank limit). Same pick as a board seeded from staff.
 */
export async function staffRanks(db: HostedDb, ids: string[]): Promise<{ name: string; ranks: Map<string, number> } | null> {
  if (!ids.length || !(await tableExists(db, "ranking_sources"))) return null;
  const rows = await (db as any).select({ id: rankingSources.id, name: rankingSources.name, modes: rankingSources.modesSupported, updated: rankingSources.lastUpdated, limit: rankingSources.publishedRankLimit })
    .from(rankingSources).where(and(eq(rankingSources.scraperType, "manual"), isNull(rankingSources.userId), eq(rankingSources.isArchived, false), eq(rankingSources.isActive, true), eq(rankingSources.isDraft, false)));
  const src = rows.filter((s: any) => (s.modes as string[]).includes("dynasty"))
    .sort((a: any, b: any) => new Date(b.updated ?? 0).getTime() - new Date(a.updated ?? 0).getTime())[0];
  if (!src) return null;
  const want = new Set(ids);
  let order: { playerId: string; rank: number }[] | null = null;
  try {
    const { getPublishedRanks } = await import("../lib/publishSnapshots");
    order = await getPublishedRanks(src.id, src.limit);
  } catch { order = null; }
  if (!order) {
    const live = await (db as any).select({ playerId: rankingEntries.playerId, rank: rankingEntries.rank }).from(rankingEntries)
      .where(and(eq(rankingEntries.sourceId, src.id), eq(rankingEntries.mode, "dynasty"), inArray(rankingEntries.playerId, ids))).orderBy(asc(rankingEntries.rank));
    order = live.filter((x: any) => src.limit == null || x.rank <= src.limit);
  }
  return { name: src.name, ranks: new Map(order!.filter((x) => want.has(x.playerId)).map((x) => [x.playerId, Number(x.rank)])) };
}

async function userBoards(db: HostedDb, userId: string | null, ids: string[]): Promise<{ options: MetricOption[]; ranks: Map<string, Map<string, number>> }> {
  const ranks = new Map<string, Map<string, number>>();
  const options: MetricOption[] = [];
  if (!userId || !ids.length || !(await tableExists(db, "ranking_sources"))) return { options, ranks };
  const boards = await (db as any).select({ id: rankingSources.id, name: rankingSources.name, updated: rankingSources.lastUpdated })
    .from(rankingSources).where(and(eq(rankingSources.userId, userId), eq(rankingSources.isActive, true))).orderBy(desc(rankingSources.lastUpdated));
  // Two boards can share a name (several users have two "My Dynasty Rankings"), so repeats carry their size and date.
  const named = new Map<string, number>();
  for (const b of boards) named.set(b.name, (named.get(b.name) ?? 0) + 1);
  for (const b of boards) {
    const rows = await (db as any).select({ playerId: rankingEntries.playerId, rank: rankingEntries.rank })
      .from(rankingEntries).where(and(eq(rankingEntries.sourceId, b.id), inArray(rankingEntries.playerId, ids)));
    const m = new Map<string, number>(rows.map((r: any) => [r.playerId, Number(r.rank)]));
    const key = `board:${b.id}`;
    ranks.set(key, m);
    let tag = "";
    if ((named.get(b.name) ?? 0) > 1) {
      const [{ n }] = await (db as any).select({ n: sql<number>`count(*)::int` }).from(rankingEntries).where(eq(rankingEntries.sourceId, b.id));
      const day = b.updated ? new Date(b.updated).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : null;
      tag = ` (${n} players${day ? `, updated ${day}` : ""})`;
    }
    options.push({ key, label: `My Board: ${b.name}${tag}`, short: "My Rank", kind: "rank", note: m.size ? undefined : "None of these players are on this board yet." });
  }
  return { options, ranks };
}

/**
 * Year one of Frank's seven-year set (sevenYearStore owns the read): each player's next-season dollars and rank. Priced
 * in the league's own settings where `pricing` moves them; the rank is then his place by
 * those dollars among every player in Frank's set. Otherwise the rank is the set's own.
 */
async function projections(db: HostedDb, ids: string[], pricing: FrankLeaguePricing): Promise<{ season: number | null; dollars: Map<string, number>; rank: Map<string, number> }> {
  const dollars = new Map<string, number>(); const rank = new Map<string, number>();
  if (!ids.length || !(await tableExists(db, "player_projections"))) return { season: null, dollars, rank };
  let season: number | null = null;
  for (const [id, rows] of Array.from(await frankSeasonsFor(db, ids, pricing))) {
    const one = rows.find((r) => r.yearsOut === 1);
    if (!one) continue;
    season = Math.max(season ?? 0, one.season);
    if (one.dollars != null) dollars.set(id, one.dollars);
    if (one.rank != null) rank.set(id, one.rank);
  }
  if (pricing.kind === "league" && season === pricing.season) {
    // Every player's dollars that season, high to low: a player's rank is one more than the count priced above him.
    const pool = Array.from((await frankSeasonPool(db, season, pricing)).values()).sort((a, b) => b - a);
    const above = (d: number) => { let lo = 0, hi = pool.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (pool[mid] > d) lo = mid + 1; else hi = mid; } return lo; };
    rank.clear();
    for (const [id, d] of Array.from(dollars)) rank.set(id, above(d) + 1);
  }
  return { season, dollars, rank };
}

/** `earned: false` (a synced league in the league look, Nov 3 2026) leaves out last season's Player Values: they price
 *  the hosted league's own scoring settings, which a synced league does not have. `pricing`: how Frank's projection is
 *  priced, where the caller read it (a synced league's own settings, server/leagues/syncLeagueFrank.ts); without it a
 *  hosted league prices in its own settings and `earned: false` keeps Frank's standard dollars. */
export async function rankMetrics(db: HostedDb, league: any, userId: string | null, playerIds: string[], opts: { earned?: boolean; pricing?: FrankLeaguePricing } = {}): Promise<RankMetrics> {
  const ids = Array.from(new Set(playerIds));
  const earned = opts.earned ?? true;
  // A league prices Frank's projection in its own settings.
  const pricing: FrankLeaguePricing = opts.pricing ?? (earned ? await leagueFrankPricing(league) : { kind: "standard" });
  const ownSettings = (earned || opts.pricing != null) && pricing.kind !== "unavailable";
  const [consensus, staff, boards, proj, values, vs] = await Promise.all([
    consensusRanks(new Set(ids)),
    staffRanks(db, ids).catch(() => null),
    userBoards(db, userId, ids).catch(() => ({ options: [] as MetricOption[], ranks: new Map() })),
    projections(db, ids, pricing).catch(() => ({ season: null, dollars: new Map<string, number>(), rank: new Map<string, number>() })),
    earned && ids.length ? valuesFor(league, ids).catch(() => ({} as Record<string, any>)) : Promise.resolve({} as Record<string, any>),
    earned ? valueSeasonOf(league) : Promise.resolve(Number(league.seasonYear)),
  ]);
  const ps = proj.season ?? Number(league.seasonYear);
  const options: MetricOption[] = [
    { key: "consensus", label: "Dynasty Consensus", short: "Consensus", kind: "rank" },
    ...(staff ? [{ key: "staff", label: "Staff Rankings", short: "Staff Rank", kind: "rank" as const, note: "The staff dynasty board. Lower is better; players off the board sit at the bottom." }] : []),
    ...boards.options,
    ...(earned ? [
      { key: "value", label: `${vs} $ Earned`, short: `${vs} $`, kind: "dollars" as const, note: `What each player earned in ${vs} in this league's scoring.` },
      { key: "valueRank", label: `${vs} Rank`, short: `${vs} Rank`, kind: "rank" as const },
    ] : []),
    { key: "proj", label: `${ps} Projected $`, short: `${ps} Proj $`, kind: "dollars", note: ownSettings ? `Frank's ${ps} projection, priced in this league's settings.` : `Frank's ${ps} projection, priced for dynasty.` },
    { key: "projRank", label: `${ps} Projected Rank`, short: `${ps} Proj Rank`, kind: "rank" },
  ];
  const byPlayer: Record<string, Record<string, number>> = {};
  for (const id of ids) {
    const m: Record<string, number> = {};
    const c = consensus.get(id); if (c != null) m.consensus = c;
    const st = staff?.ranks.get(id); if (st != null) m.staff = st;
    for (const [key, map] of boards.ranks) { const r = map.get(id); if (r != null) m[key] = r; }
    const v = (values as any)[id];
    if (v) { m.value = Math.round(Number(v.dollars) * 10) / 10; m.valueRank = Number(v.rank); }
    const pd = proj.dollars.get(id); if (pd != null) m.proj = pd;
    const pr = proj.rank.get(id); if (pr != null) m.projRank = pr;
    byPlayer[id] = m;
  }
  return { options, byPlayer, boardsUrl: "/rankings/mine" };
}
