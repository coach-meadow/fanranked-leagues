/**
 * One team's roster as the trade screens show it: slot, club and positions, current-season rank and dollars, and the season line the Players tab shows
 * (hitters R HR RBI SB AVG OBP, pitchers IP W K SV ERA WHIP), plus age and ETA for the minors. The "My trade
 * block" picker reads the viewer's team; the trade table reads every team in the deal.
 * `stats` is the same season line in the league's own categories, the numbers the team page's Season view shows. A minor leaguer
 * carries `prospect`: FanRanked's consensus prospect rank, how many sources rank him and their low and high
 *.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { players } from "../../shared/models/players";
import { valuesFor } from "./playerValues";
import { dynastyPoolSeason, gameFor, customSlotsFor } from "./fun/dynastyShell";
import { tradeLineupSlots } from "../../shared/hosted/tradeImpact";
import { NO_LINEUP_VIEWER, type LineupViewer } from "../../shared/hosted/lineupVisibility";
import { seatMask } from "./lineupVisibility";
import type { RosterSlots, CustomSlot } from "../../shared/hosted/rosterSlots";
import { rangeLinesFor } from "./fun/rangeLines";
import { catStats } from "../../shared/hosted/ledgerLines";
import { withSingles } from "./fun/roundTotals";
import { getValueLines } from "./frankValues";
import { isPitcherStat, scoringContext } from "../../shared/hosted/scoringFormats";
import { getPlayersWithRankings } from "../storage/players.storage";
import { playerCostsFor } from "./keeperLedger";
import { playerCostKind, PLAYER_COST_HEAD, type PlayerCostView } from "../../shared/hosted/keeperCost";

export interface TradeRosterPlayer {
  playerId: string; slot: string; name: string; team: string | null; positions: string[]; pitcher: boolean;
  minors: boolean; age: number | null; eta: string | number | null; rank: number | null; dollars: number | null;
  line: Record<string, number | null> | null;
  /** The league's categories for his side (hitCats or pitCats), season to date. */
  stats: Record<string, number | null>;
  /** Minors only: the consensus prospect board's rank, source count and range, or null when unranked. */
  prospect: { rank: number; sources: number; lo: number | null; hi: number | null } | null;
  /** A team's roster only (tradeRoster): his salary or keeper pick (keeperLedger.playerCostsFor), null where keeping is free. */
  cost?: PlayerCostView | null;
}

const isPitcher = (pos: string[]) => pos.length > 0 && pos.every((x) => ["SP", "RP", "P"].includes(String(x).toUpperCase()));

export interface TradeRows { season: number; hitCats: string[]; pitCats: string[]; lineupSlots: RosterSlots; customSlots: CustomSlot[]; players: TradeRosterPlayer[]; /** A team's roster only: the cost column's head ("Salary", "Keeper Cost"), null where keeping is free. */ costHead?: string | null }

export async function tradeRoster(db: any, league: any, franchiseId: string, viewer: LineupViewer = NO_LINEUP_VIEWER): Promise<TradeRows> {
  const rows = await db.select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot, acquiredVia: hostedRosters.acquiredVia, acquiredAt: hostedRosters.acquiredAt }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId)));
  // Each player's salary or keeper pick beside his line, so a deal is weighed on what it costs too.
  const [out, costs] = await Promise.all([tradePlayerRows(db, league, rows), playerCostsFor(db, league, rows)]);
  const kind = playerCostKind(league);
  // Hide Rosters Until the Deadline: any team's roster shows here; its seats wait for their lock.
  const seatOf = await seatMask(db, league, viewer, out.players.map((p) => ({ franchiseId, playerId: p.playerId })));
  return { ...out, costHead: kind ? PLAYER_COST_HEAD[kind] : null, players: out.players.map((p) => ({ ...p, slot: seatOf(franchiseId, p.playerId, p.slot) ?? "", cost: costs.get(p.playerId)?.view ?? null })) };
}

/** The same rows for any players and their roster slots: one team's roster, or the players in a deal (tradeDollars). */
export async function tradePlayerRows(db: any, league: any, rows: { playerId: string; slot: string | null }[]): Promise<TradeRows> {
  const ids = rows.map((r: any) => r.playerId);
  // A players table without the newer columns (the hosted test harness) still names everyone.
  const facts = ids.length ? await db.select({ id: players.id, name: players.name, team: players.team, positions: players.positions, mlbamId: players.mlbamId, age: players.age, eta: players.prospectEta }).from(players).where(inArray(players.id, ids))
    .catch(() => db.select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, ids))) : [];
  const byId = new Map<string, any>(facts.map((f: any) => [f.id, f]));
  const values: Record<string, any> = await valuesFor(league, ids).catch(() => ({}));
  const season = await dynastyPoolSeason(league).catch(() => Number(league.seasonYear));
  const mlbams = facts.map((f: any) => Number(f.mlbamId)).filter((x: number) => Number.isFinite(x) && x > 0);
  const lines = new Map<string, Record<string, number | null>>();
  if (mlbams.length) {
    const yr: any = await db.execute(sql.raw(`
      select mlbam_id, player_type, games, ab, hits, doubles, triples, hr, bb, hbp, sb, rbi, runs, ip, wins, saves, er, hits_allowed, bb_allowed, so_pitched
      from player_component_seasons
      where level='MLB' and season=${Number(season)} and source='statsapi' and mlbam_id in (${mlbams.join(",")})`));
    const r3 = (x: number) => Math.round(x * 1000) / 1000;
    const r2 = (x: number) => Math.round(x * 100) / 100;
    for (const row of yr.rows as any[]) {
      const n = (k: string) => Number(row[k] ?? 0);
      if (row.player_type === "pitcher") {
        const ip = n("ip");
        lines.set(`${row.mlbam_id}:P`, { G: n("games"), IP: Math.round(ip * 1000) / 1000, W: n("wins"), K: n("so_pitched"), SV: n("saves"), ERA: ip > 0 ? r2((n("er") * 9) / ip) : null, WHIP: ip > 0 ? r2((n("hits_allowed") + n("bb_allowed")) / ip) : null });
      } else {
        const ab = n("ab"), h = n("hits"), bb = n("bb"), hbp = n("hbp"), den = ab + bb + hbp;
        lines.set(`${row.mlbam_id}:H`, { G: n("games"), R: n("runs"), HR: n("hr"), RBI: n("rbi"), SB: n("sb"), AVG: ab > 0 ? r3(h / ab) : null, OBP: den > 0 ? r3((h + bb + hbp) / den) : null });
      }
    }
  }
  const categories: string[] = (gameFor(league)?.categories ?? []).map(String);
  const sctx = scoringContext(league.settings);
  const hitCats = categories.filter((c) => !isPitcherStat(c, sctx));
  const pitCats = categories.filter((c) => isPitcherStat(c, sctx));
  const vl: any = categories.length && ids.length ? await getValueLines(season, "display").catch(() => null) : null;
  const cat = vl ? rangeLinesFor(ids, vl) : null;
  const minorIds = new Set(rows.filter((r: any) => r.slot === "minors").map((r: any) => r.playerId));
  const board = minorIds.size ? await getPlayersWithRankings("prospects").catch(() => []) : [];
  const prospects = new Map(board.filter((p: any) => minorIds.has(p.id) && p.prospectsRank != null).map((p: any) => [p.id, { rank: Number(p.prospectsRank), sources: Number(p.modeSourceCount ?? 0), lo: p.rankRange?.min ?? null, hi: p.rankRange?.max ?? null }]));
  return {
    season, hitCats, pitCats,
    // What Changes for You: the slots lineImpact seats each roster into, so only starters count.
    lineupSlots: tradeLineupSlots(league.settings), customSlots: customSlotsFor(league),
    players: rows.map((r: any) => {
      const f = byId.get(r.playerId);
      const pos = (f?.positions as string[] | null) ?? [];
      const pitcher = isPitcher(pos);
      return {
        playerId: r.playerId, slot: r.slot ?? "", name: f?.name ?? r.playerId, team: f?.team ?? null, positions: pos, pitcher,
        minors: r.slot === "minors", age: f?.age ?? null, eta: f?.eta ?? null,
        rank: values[r.playerId]?.rank ?? null, dollars: values[r.playerId]?.dollars ?? null,
        line: f?.mlbamId ? lines.get(`${Number(f.mlbamId)}:${pitcher ? "P" : "H"}`) ?? null : null,
        prospect: prospects.get(r.playerId) ?? null,
        stats: cat ? catStats(pitcher ? pitCats : hitCats, withSingles(cat.lines.get(r.playerId) ?? {}), cat.rates.get(r.playerId), sctx, cat.unknown.get(r.playerId)) : {},
      };
    }),
  };
}
