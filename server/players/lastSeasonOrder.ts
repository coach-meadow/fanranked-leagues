/**
 * Last season's stats as a source of player values: every player ranked by what he did last season in the league's own
 * scoring (shared/hosted/lastSeasonRank.ts), with no dollars. What a league site drafts on until it is given values.
 */
import { eq } from "drizzle-orm";
import { players } from "@shared/schema";
import { TWO_WAY_PLAYERS } from "@shared/baseball/twoWayPlayers";
import { rankByLastSeason, type LastSeasonPlayer } from "@shared/hosted/lastSeasonRank";
import { valueLedgerLine } from "@shared/hosted/ledgerLines";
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

async function load({ season, leagueId }: { season: number; leagueId: string | null }): Promise<ValueRow[]> {
  const [saved] = leagueId ? await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, leagueId)) : [];
  const league = saved ?? { ...STANDARD_LEAGUE, seasonYear: season };
  const [lines, rows] = await Promise.all([
    lastSeasonLines(season),
    db.select({ id: players.id, name: players.name, mlbamId: players.mlbamId, level: players.level, age: players.age, positions: players.positions })
      .from(players).where(eq(players.sport, "baseball")),
  ]);
  const bats = new Map(lines.hitters.map((l) => [l.playerId, l.stats]));
  const arms = new Map(lines.pitchers.map((l) => [l.playerId, l.stats]));
  const played = rows.filter((r) => bats.has(r.id) || arms.has(r.id)).map((r) => r.id);
  const eligible = await eligiblePositionsFor(db as any, league, played);
  // A league that plays a two-way player as one man ranks him on both his lines; otherwise each record has its own.
  const asOne = twoWayRule(league.settings) === "one";
  const armOf = new Map(TWO_WAY_PLAYERS.map((t) => [t.hitterId, t.pitcherId]));
  const armRecords = new Set(armOf.values());

  const pool = rows.filter((r) => r.mlbamId && !(asOne && armRecords.has(r.id))).map((r): LastSeasonPlayer => {
    const bat = bats.get(r.id);
    const arm = arms.get(r.id) ?? (asOne && armOf.has(r.id) ? arms.get(armOf.get(r.id)!) : undefined);
    return {
      id: r.id, name: r.name, level: r.level, age: r.age, positions: eligible.get(r.id) ?? r.positions ?? [],
      bat: bat ? valueLedgerLine(bat, "H") : null, arm: arm ? valueLedgerLine(arm, "P") : null,
    };
  });
  const mlbamOf = new Map(rows.map((r) => [r.id, Number(r.mlbamId)]));
  const ranked = rankByLastSeason(pool, { settings: league.settings, teams: league.teamCount }).map((id, i) => ({ id, row: { mlbamId: mlbamOf.get(id)!, rank: i + 1, dollars: null } }));
  // A two-way player's arm is listed after his bat, however they rank (server/hosted/valueOrder.ts placesFrom).
  return [...ranked.filter((r) => !armRecords.has(r.id)), ...ranked.filter((r) => armRecords.has(r.id))].map((r) => r.row);
}

export const LAST_SEASON_SOURCE: ValueSource = { name: "Last season's stats", load };
