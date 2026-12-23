/**
 * The standings' Moves and Waiver columns. Moves counts each team's executed adds,
 * drops, claims and trades in the league's season (a trade counts once for every team in it;
 * commissioner edits do not count). The waiver column is the team's place in the claim order
 * a run would use now, or its FAAB left this season in a FAAB league; first-come leagues have
 * no order, so no column, and neither do best ball leagues, which make no moves (W018).
 */
import { claimSystems, priorityDecides, usesClaims, usesFaab, bidLimitOf, type BidLimit } from "@shared/hosted/waivers";
import { bestBallLeagueOn } from "@shared/hosted/bestBallLeague";
import { waiverSettingsOf, priorityOrderFor } from "./waiverEngine";
import { faabByTeam } from "./transactionEngine";
import { seasonMovesByTeam } from "./seasonMoves";
import type { HostedDb } from "./core/db";

export interface TeamActivity {
  season: number;
  /** Franchise id -> moves this season. */
  moves: Record<string, number>;
  /**
   * "priority": 1 claims first. "faab": dollars left to bid this season: FAAB, or in a contract league cap room (`limit`
   * says which; faabByTeam answers either). Null when the league has no claim order.
   */
  waiver: { kind: "priority" | "faab"; byTeam: Record<string, number>; limit?: BidLimit } | null;
}

/** A team's place in the waiver order: `position` 1 claims first; `faab` its FAAB left this season, in a FAAB league only. */
export interface WaiverPlace { franchiseId: string; position: number; faab: number | null }

/**
 * What a league's waiver standing is read in: "faab" (dollars left, with the claim order breaking ties), "priority" (the
 * claim order alone), or null where the league keeps no order: first come, first served leagues, and best ball leagues,
 * which are draft and hold (W018).
 */
function waiverKindOf(league: any): "priority" | "faab" | null {
  const ws = waiverSettingsOf(league);
  if (bestBallLeagueOn(league.settings) || !usesClaims(ws)) return null;
  return usesFaab(ws) ? "faab" : "priority";
}

/**
 * The waiver order a run would use now, first claim first, each team with its FAAB left in a FAAB league (where the
 * higher bid wins, then more FAAB left, then this order). Null where the league keeps none (waiverKindOf). The app's
 * claims read it; the standings' Waiver column reads the same kind.
 */
export async function waiverOrderOf(db: HostedDb, league: any): Promise<WaiverPlace[] | null> {
  const kind = waiverKindOf(league);
  if (!kind) return null;
  // A league on two systems shows the order of the one that goes by priority; a league on one, its mode's order as before.
  const ws = waiverSettingsOf(league);
  const [order, f] = await Promise.all([priorityOrderFor(db, league, claimSystems(ws).find(priorityDecides) ?? ws.mode), kind === "faab" ? faabByTeam(db, league.id) : null]);
  const left = new Map((f?.teams ?? []).map((t) => [t.franchiseId, t.thisSeason]));
  return order.map((franchiseId, i) => ({ franchiseId, position: i + 1, faab: f ? left.get(franchiseId) ?? null : null }));
}

export async function teamActivity(db: HostedDb, league: any): Promise<TeamActivity> {
  const season = Number(league.seasonYear);
  let waiver: TeamActivity["waiver"] = null;
  try {
    const kind = waiverKindOf(league);
    if (kind === "faab") {
      const f = await faabByTeam(db, league.id);
      waiver = { kind: "faab", byTeam: Object.fromEntries(f.teams.map((t) => [t.franchiseId, t.thisSeason])), limit: bidLimitOf(league.settings) };
    } else if (kind === "priority") {
      const places = (await waiverOrderOf(db, league)) ?? [];
      waiver = { kind: "priority", byTeam: Object.fromEntries(places.map((p) => [p.franchiseId, p.position])) };
    }
  } catch { /* the column stays empty */ }

  const moves = await seasonMovesByTeam(db, league.id, season);
  return { season, moves, waiver };
}
