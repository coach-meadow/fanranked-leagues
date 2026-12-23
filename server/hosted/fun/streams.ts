/**
 * Streams (hardening plan 5.1): free agents ranked by what my team needs this week. Every
 * category in the league gets a weight from the targets engine (push counts double, punt
 * counts nothing), each free agent's season line is scaled across the pool, and the score is
 * multiplied by the games (hitters) or probable starts (pitchers) he has in the next seven days.
 */
import { inArray } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { players } from "../../../shared/models/players";
import { etDate, shiftIsoDay } from "../../../shared/hosted/etTime";
import { isPitcherStat, poolCategoryScale, scoringContext, statShort } from "../../../shared/hosted/scoringFormats";
import type { HostedDb } from "../core/db";
import { teamTargets } from "../categoryTargets";
import { streamsNeedsLine } from "../../../shared/hosted/categoryTargets";
import { gamesBetween } from "./daySchedule";
import { teamIdFor } from "./mlbTeams";
import { getRawAvailability } from "../availability";
import { dynastyAvailableRows, gameFor } from "./dynastyShell";
import type { DynastyBoardRow } from "./dynastyUniverse";
import { draftHeldRows, milbHeldIds } from "../draftHolds";

const WEIGHT: Record<string, number> = { push: 2, hold: 1.2, even: 1, safe: 0.6, punt: 0 };

export interface StreamRow {
  id: string; name: string; team: string; positions: string[]; rank: number | null; dollars: number | null; games: number; starts: number; startDays: string[]; score: number; why: string[];
  /** His season line, fantasy points and the Rate and Net reads, as the Available board sends them, so the phone
   *  Players tab draws a streamer on the same two-line row.
   */
  ytd: Record<string, number | null>; points: number | null; rate: number | null; net: number | null; rateRank: number | null; netRank: number | null;
}
/** `push` and `punt`: the categories the team's needs push and let go, by stat key, as `line` names them (empty with no team or no roto targets). */
export interface StreamsResult { slot: "H" | "P"; from: string; to: string; line: string; push: string[]; punt: string[]; rows: StreamRow[] }

export async function streamsFor(db: HostedDb, league: any, franchiseId: string | null, rosteredIds: string[], slot: "H" | "P", nowMs = clockNow()): Promise<StreamsResult> {
  const game = gameFor(league);
  const from = etDate(nowMs), to = shiftIsoDay(from, 6);
  const sctx = scoringContext(league.settings);
  const cats: string[] = (game.categories ?? []).map((c: string) => String(c).toUpperCase()).filter((c: string) => isPitcherStat(c, sctx) === (slot === "P"));
  const weights: Record<string, number> = Object.fromEntries(cats.map((c) => [c, 1]));
  let line = "Ranked by production in this league's categories.";
  let push: string[] = [], punt: string[] = [];
  if (franchiseId) {
    const t = await teamTargets(db, league, franchiseId).catch(() => null);
    if (t && t.kind === "roto" && t.targets.length) {
      for (const tg of t.targets) if (tg.cat in weights) weights[tg.cat] = WEIGHT[tg.label] ?? 1;
      push = t.targets.filter((x) => x.label === "push" && x.cat in weights).map((x) => x.cat);
      punt = t.targets.filter((x) => x.label === "punt" && x.cat in weights).map((x) => x.cat);
      // `push` and `punt` stay keys in the answer (the phone's green heads); only the words name them.
      line = streamsNeedsLine(push, punt, (c) => statShort(c, sctx));
    }
  }
  // PD1 and PD2: a player picked in a draft still running, or held by the split league's MiLB draft, is no free agent to stream.
  const held = [...(await draftHeldRows(db, league.id)).map((r) => r.playerId), ...(await milbHeldIds(db, league.id))];
  const pool: DynastyBoardRow[] = (await dynastyAvailableRows(league, game, held.length ? [...rosteredIds, ...held] : rosteredIds, "fa", slot)).slice(0, 300);
  const [games, avail] = await Promise.all([
    gamesBetween(db, from, to).catch(() => [] as any[]),
    slot === "P" ? getRawAvailability(from, to).catch(() => null) : Promise.resolve(null),
  ]);
  const gamesByTeam = new Map<number, number>();
  for (const g of games as any[]) for (const tid of [Number(g.homeTeamId), Number(g.awayTeamId)]) gamesByTeam.set(tid, (gamesByTeam.get(tid) ?? 0) + 1);
  const mlbam = new Map<string, number>();
  if (slot === "P" && pool.length) {
    const rows: { id: string; mlbamId: string | null }[] = await (db as any).select({ id: players.id, mlbamId: players.mlbamId }).from(players).where(inArray(players.id, pool.map((p) => p.id)));
    for (const r of rows) if (r.mlbamId) mlbam.set(r.id, Number(r.mlbamId));
  }
  // Scale every category across the pool to 0..1, the way the category reads.
  const scaled = poolCategoryScale(cats, pool, (p, c) => p.cats[c], sctx);
  const rows: StreamRow[] = pool.map((p) => {
    const tid = teamIdFor(p.team);
    const gamesWeek = tid != null ? (gamesByTeam.get(Number(tid)) ?? 0) : 0;
    const startDays = slot === "P" ? ((avail?.probablesByMlbam.get(mlbam.get(p.id) ?? -1) ?? []).filter((d) => d >= from && d <= to).sort()) : [];
    const parts = cats.map((c) => ({ c, v: scaled(c, p.cats[c]) * (weights[c] ?? 1) })).sort((a, b) => b.v - a.v);
    const base = parts.reduce((s, x) => s + x.v, 0) / Math.max(1, cats.length);
    const play = slot === "P" ? (startDays.length ? 1 + 0.35 * (startDays.length - 1) : 0.15) : Math.min(7, gamesWeek) / 6;
    return { id: p.id, name: p.name, team: p.team, positions: p.positions, rank: p.rank, dollars: p.dollars, games: gamesWeek, starts: startDays.length, startDays, score: Math.round(base * play * 1000) / 10, why: parts.slice(0, 2).filter((x) => x.v > 0).map((x) => x.c),
      ytd: p.ytd, points: p.points ?? null, rate: p.rate ?? null, net: p.net ?? null, rateRank: p.rateRank ?? null, netRank: p.netRank ?? null };
  });
  rows.sort((a, b) => b.score - a.score || (a.rank ?? 1e9) - (b.rank ?? 1e9));
  return { slot, from, to, line, push, punt, rows: rows.slice(0, 40) };
}
