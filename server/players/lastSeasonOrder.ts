/**
 * Last season's stats as a source of player values: every player ranked by what he did last season in the league's own
 * scoring (shared/hosted/lastSeasonRank.ts), with no dollars. What a league site drafts on until it is given values, and
 * how its Players board ranks the season on screen (`statRanks`).
 */
import { eq } from "drizzle-orm";
import { players } from "@shared/schema";
import { isUuid } from "@shared/uuid";
import { TWO_WAY_PLAYERS } from "@shared/baseball/twoWayPlayers";
import { rankByLastSeason, type LastSeasonPlayer } from "@shared/hosted/lastSeasonRank";
import { valueLedgerLine } from "@shared/hosted/ledgerLines";
import { placesOf, type StatRanks } from "@shared/hosted/statRanks";
import type { ValueRow, ValueSource } from "@shared/hosted/valueSource";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { db } from "../db";
import { eligiblePositionsFor } from "../hosted/eligibility";
import { twoWayRule } from "../hosted/twoWay";
import { getActualLines } from "./actualLines";

/** The league a board is ranked for when none is named: a standard 5x5. */
const STANDARD_LEAGUE = { settings: {}, teamCount: 12 };

/** Last season's lines, or the one before while last season's have not been read yet. */
async function lastSeasonLines(season: number) {
  for (const s of [season - 1, season - 2]) {
    const lines = await getActualLines(s, "display");
    if (lines.hitters.length + lines.pitchers.length) return lines;
  }
  return { hitters: [], pitchers: [] };
}

type SeasonLines = Awaited<ReturnType<typeof getActualLines>>;
type RankedLeague = Pick<typeof hostedLeagues.$inferSelect, "settings" | "teamCount" | "seasonYear">;

/** Every player, best first, by what `lines` say he did in the league's scoring. */
async function rankOn(league: RankedLeague, lines: SeasonLines): Promise<(LastSeasonPlayer & { mlbamId: number })[]> {
  const rows = await db.select({ id: players.id, name: players.name, mlbamId: players.mlbamId, level: players.level, age: players.age, positions: players.positions })
    .from(players).where(eq(players.sport, "baseball"));
  const bats = new Map(lines.hitters.map((l) => [l.playerId, l.stats]));
  const arms = new Map(lines.pitchers.map((l) => [l.playerId, l.stats]));
  const played = rows.filter((r) => bats.has(r.id) || arms.has(r.id)).map((r) => r.id);
  const eligible = await eligiblePositionsFor(db as any, league, played);
  // A league that plays a two-way player as one man ranks him on both his lines; otherwise each record has its own.
  const asOne = twoWayRule(league.settings) === "one";
  const armOf = new Map(TWO_WAY_PLAYERS.map((t) => [t.hitterId, t.pitcherId]));
  const armRecords = new Set(armOf.values());

  const pool = new Map(rows.filter((r) => r.mlbamId && !(asOne && armRecords.has(r.id))).map((r) => {
    const bat = bats.get(r.id);
    const arm = arms.get(r.id) ?? (asOne && armOf.has(r.id) ? arms.get(armOf.get(r.id)!) : undefined);
    return [r.id, {
      id: r.id, name: r.name, mlbamId: Number(r.mlbamId), level: r.level, age: r.age, positions: eligible.get(r.id) ?? r.positions ?? [],
      bat: bat ? valueLedgerLine(bat, "H") : null, arm: arm ? valueLedgerLine(arm, "P") : null,
    }] as const;
  }));
  return rankByLastSeason(Array.from(pool.values()), { settings: league.settings, teams: league.teamCount }).map((id) => pool.get(id)!);
}

async function load({ season, leagueId }: { season: number; leagueId: string | null }): Promise<ValueRow[]> {
  // The pricing also asks for a standard league, whose id is a name and has no row (playerValues.standardValueLeague).
  const [saved] = leagueId && isUuid(leagueId) ? await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, leagueId)) : [];
  const order = await rankOn(saved ?? ({ ...STANDARD_LEAGUE, seasonYear: season } as RankedLeague), await lastSeasonLines(season));
  const armRecords = new Set(TWO_WAY_PLAYERS.map((t) => t.pitcherId));
  const ranked = order.map((p, i) => ({ id: p.id, row: { mlbamId: p.mlbamId, rank: i + 1, dollars: null } }));
  // A two-way player's arm is listed after his bat, however they rank (server/hosted/valueOrder.ts placesFrom).
  return [...ranked.filter((r) => !armRecords.has(r.id)), ...ranked.filter((r) => armRecords.has(r.id))].map((r) => r.row);
}

/** Where each player with a line places among his side and among everyone, by the season's stats in the league's scoring. */
export async function statRanks(league: RankedLeague, lines: SeasonLines): Promise<StatRanks> {
  return placesOf(await rankOn(league, lines));
}

export const LAST_SEASON_SOURCE: ValueSource = { name: "Last season's stats", load };
