/**
 * Production PlayerLookup / LineupLookup for the fun engines: players table
 * -> PlayerFacts (team id via the static MLB map), mlb_lineups -> posted
 * lineup sets. Engines take these as injected functions so tests stay on
 * the hosted-only pglite schema.
 */
import { and, eq, inArray } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { db } from "../../db";
import { players, mlbLineups } from "@shared/schema";
import { teamIdFor } from "./mlbTeams";
import { etDate } from "../scoring/statSync";

/** `team`: the players table's own team text (an MLB club, or an NFL abbreviation for a football player), when the lookup reads it. */
export interface PlayerFacts { id: string; mlbamId: number | null; teamId: number | null; positions: string[]; team?: string | null }
export type PlayerLookup = (ids: string[]) => Promise<Map<string, PlayerFacts>>;
/** Posted lineup for a game+team (mlbam ids), or null when not posted yet. */
export type LineupLookup = (gamePk: number, teamId: number) => Promise<Set<number> | null>;

export const lookupPlayerFacts: PlayerLookup = (ids) => lookupPlayerFactsIn(db)(ids);

/** The same lookup read through `dbx`: a check inside an open transaction (an auction lot's) reads through it, never a second connection. */
export const lookupPlayerFactsIn = (dbx: any): PlayerLookup => async (ids) => {
  const out = new Map<string, PlayerFacts>();
  if (ids.length === 0) return out;
  const rows: { id: string; team: string | null; positions: string[] | null; mlbamId: string | null }[] = await dbx
    .select({ id: players.id, team: players.team, positions: players.positions, mlbamId: players.mlbamId })
    .from(players)
    .where(inArray(players.id, ids));
  for (const r of rows) {
    out.set(r.id, {
      id: r.id,
      mlbamId: r.mlbamId != null && r.mlbamId !== "" ? Number(r.mlbamId) : null,
      teamId: teamIdFor(r.team),
      positions: r.positions ?? [],
      team: r.team ?? null,
    });
  }
  return out;
};

const postedLineup = async (gamePk: number, teamId: number) => db
  .select({ mlbamId: mlbLineups.mlbamId })
  .from(mlbLineups)
  .where(and(eq(mlbLineups.gamePk, gamePk), eq(mlbLineups.teamId, teamId)));

// The scheduled lineup sync runs once a day, hours before clubs post. A pick
// locks at first pitch, when the lineup is out, so pull today's lineups on a
// miss (at most every 5 minutes) before calling the lineup unknown.
const LINEUP_PULL_TTL_MS = 5 * 60_000;
let lineupPullAt = 0;

/** Posted lineup for a game+team, or null when nothing has been posted yet. */
export const lookupLineup: LineupLookup = async (gamePk, teamId) => {
  let rows = await postedLineup(gamePk, teamId);
  if (rows.length === 0 && Date.now() - lineupPullAt > LINEUP_PULL_TTL_MS) {
    lineupPullAt = clockNow();
    const { syncLineups } = await import("../../ingestors/LineupsIngestor");
    const today = etDate(clockNow());
    await syncLineups(today, today).catch(() => 0);
    rows = await postedLineup(gamePk, teamId);
  }
  if (rows.length === 0) return null;
  return new Set(rows.map((r) => Number(r.mlbamId)));
};
