/**
 * Whether a team may move at all: team locks, Team Permissions and the can't-drop list, asked by claims and trades
 * alike.
 */
import { eq } from "drizzle-orm";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { teamLockOf, teamLockMessage, cantDropEntry, cantDropMessage, teamMoveOff, teamMoveOffMessage, type TeamMoveKind } from "@shared/hosted/leagueGuards";
import { LEGALITY_LOCK_BY } from "@shared/hosted/legalityEnforcement";
import { leagueSettingsOf } from "./rows";
import { err } from "./core/errors";
import type { HostedDb } from "./core/db";
import { playerNamesFor } from "./transactions";
import { etDate } from "./scoring/statSync";

/** Team locks: a locked team cannot be part of a new, accepted or edited deal. */
export async function assertTeamsUnlocked(tx: HostedDb, leagueId: string, franchiseIds: string[], opts: { dropOnly?: boolean } = {}) {
  const league = await leagueSettingsOf(tx, leagueId);
  for (const fid of franchiseIds) {
    const lock = teamLockOf(league?.settings, fid);
    if (!lock) continue;
    // Illegal-roster enforcement: a team the sweep locked can still drop its way back to legal.
    if (opts.dropOnly && lock.by === LEGALITY_LOCK_BY) continue;
    const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, fid));
    throw err("team_locked", teamLockMessage(f?.name, lock));
  }
}

/** The kinds of move a claim makes (Team Permissions): an add, a drop with it, or a queued drop alone. */
export function claimMoveKinds(c: { dropOnly?: boolean; dropPlayerId?: string | null }): TeamMoveKind[] {
  return c.dropOnly ? ["drops"] : c.dropPlayerId ? ["adds", "drops"] : ["adds"];
}

/** Team Permissions: no team in a deal may be one whose trades the commissioner turned off. */
export async function assertTeamsMayTrade(tx: HostedDb, leagueId: string, franchiseIds: string[], mine: string | null = null) {
  const league = await leagueSettingsOf(tx, leagueId);
  for (const fid of franchiseIds) {
    if (!teamMoveOff(league?.settings, fid, ["trades"])) continue;
    const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, fid));
    throw err("move_off", teamMoveOffMessage("trades", f?.name, fid === mine));
  }
}

/** Can't-drop list: refuse a drop of a protected player unless the commissioner makes it. */
export async function assertDroppable(tx: HostedDb, settings: unknown, playerIds: (string | null | undefined)[], nowMs: number) {
  const today = etDate(nowMs);
  for (const id of playerIds) {
    if (!id) continue;
    const e = cantDropEntry(settings, id, today);
    if (!e) continue;
    const names = await playerNamesFor(tx, [id]);
    throw err("cant_drop", cantDropMessage(names[id], e));
  }
}
