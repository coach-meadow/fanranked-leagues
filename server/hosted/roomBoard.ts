/**
 * The Best Ball 40 room board. A public room's draft
 * board and autopick rank players by Frank's projected season points under the room's own scoring, and each row shows
 * the season-long consensus rank beside them. Every member sees the same board; it is never Pro-only.
 *
 * The points are Frank's full-season projection for the room's season (valueLines "preseason" basis, the lines the
 * trade screens' projected values read), each line put in ledger keys by projectedLedgerLine and scored by the
 * scoring owner. Never external projections (AGENTS.md Valuations). Until Frank has projected the season, or for a
 * player he has not projected, the board keeps the season-long consensus order (F4) after the projected players.
 */
import { getValueLines } from "./frankValues";
import { getPlayersWithRankings } from "../storage/players.storage";
import { projectedLedgerLine, type LineRole } from "@shared/hosted/ledgerLines";
import { scoringContext } from "@shared/hosted/scoringFormats";
import { valueLinePoints } from "./fun/dynastyUniverse";
import { partnerOf, twoWayRule } from "./twoWay";

type Line = { playerId: string | number; stats: Record<string, any> };
export type FrankLines = { hitters: Line[]; pitchers: Line[] };
/** Frank's full-season lines for a season (injected by the tests). */
export type LoadFrankLines = (season: number) => Promise<FrankLines>;
const frankLines: LoadFrankLines = (season) => getValueLines(season, "preseason") as Promise<FrankLines>;

/**
 * Pure: each player's projected season points under these weights, rounded to a tenth. A two-way player's records
 * score their own lines (the "two" rule a room plays); under "one" the hitter record adds its twin's pitching line,
 * as the season engine scores him. A player with no line is left out.
 */
export function projectedPointsFrom(lines: FrankLines, ids: readonly string[], settings: any): Map<string, number> {
  const out = new Map<string, number>();
  const weights = settings?.scoring?.weights;
  if (!weights || !Object.keys(weights).length) return out;
  const hitters = new Map(lines.hitters.map((l) => [String(l.playerId), l.stats]));
  const pitchers = new Map(lines.pitchers.map((l) => [String(l.playerId), l.stats]));
  const rule = twoWayRule(settings);
  const ctx = scoringContext(settings?.scoring ?? {});
  for (const id of ids) {
    const parts: { stats: Record<string, any>; role: LineRole }[] = [];
    for (const pid of [id, partnerOf(id, rule)]) {
      if (!pid) continue;
      const h = hitters.get(pid), p = pitchers.get(pid);
      if (h && pid === id) parts.push({ stats: h, role: "H" });
      if (p) parts.push({ stats: p, role: "P" });
    }
    if (parts.length) out.set(id, valueLinePoints(parts, weights, ctx, projectedLedgerLine));
  }
  return out;
}

/** Frank's projected season points for these players in a room; empty until Frank has projected the room's season. */
export async function roomProjectedPoints(league: { seasonYear: number; settings: any }, ids: readonly string[], load: LoadFrankLines = frankLines): Promise<Map<string, number>> {
  const lines = await load(Number(league.seasonYear));
  if (!lines || lines.hitters.length + lines.pitchers.length === 0) return new Map();
  return projectedPointsFrom(lines, ids, league.settings);
}

/** A room board row's extra cell: Frank's projected points and the season-long consensus rank, when it has either. */
export interface RoomPoolExtra { pts?: number; consensus?: number }

/** The extra cells for a room's board rows, by player id (players with neither number are left out). */
export async function roomPoolExtras(league: { seasonYear: number; settings: any }, ids: readonly string[], load: LoadFrankLines = frankLines): Promise<Map<string, RoomPoolExtra>> {
  const [points, board] = await Promise.all([
    roomProjectedPoints(league, ids, load).catch((e) => { console.warn("[room-board] projections:", e?.message ?? e); return new Map<string, number>(); }),
    getPlayersWithRankings("dynasty"),
  ]);
  const consensus = new Map<string, number>();
  for (const p of board as any[]) if (p.seasonLongRank != null) consensus.set(String(p.id), Number(p.seasonLongRank));
  const out = new Map<string, RoomPoolExtra>();
  for (const id of ids) {
    const x: RoomPoolExtra = {};
    if (points.has(id)) x.pts = Math.round(points.get(id)!);
    if (consensus.has(id)) x.consensus = consensus.get(id);
    if (x.pts != null || x.consensus != null) out.set(id, x);
  }
  return out;
}
