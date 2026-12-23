/**
 * Who is already taken in a draft: every pick made and every player held off the board, for a league with one copy of
 * each player or several.
 */
import { eq } from "drizzle-orm";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { resolveCopies } from "@shared/hosted/playerPool";
import { hostedDraftSelections, hostedLeagues as hostedLeaguesForRules } from "../../shared/models/hostedLeagues";
import { draftHeldRows } from "./draftHolds";
import { rosteredOwnersOf } from "./rows";
import type { HostedDb } from "./core/db";

export async function takenPlayerIds(tx: HostedDb, draftId: string): Promise<Set<string>> {
  const rows: { playerId: string }[] = await tx
    .select({ playerId: hostedDraftSelections.playerId })
    .from(hostedDraftSelections)
    .where(eq(hostedDraftSelections.draftId, draftId));
  return new Set(rows.map((r) => r.playerId));
}

/**
 * Copies of each player: the players a team may no longer draft. With one copy
 * (every league before this) that is every drafted player, the same set takenPlayerIds gives.
 * With more, a player is gone for a team once the team has him (drafted here or already on its
 * roster) or once every copy is held across the draft and the rosters.
 */
export interface TakenTracker { copies: number; forTeam(franchiseId: string): Set<string>; add(playerId: string, franchiseId: string): void }

export async function takenTracker(tx: HostedDb, draft: { id: string; leagueId: string }): Promise<TakenTracker> {
  const [lg] = await tx.select({ settings: hostedLeaguesForRules.settings }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  const copies = resolveCopies(lg?.settings);
  if (copies <= 1) {
    const set = await takenPlayerIds(tx, draft.id);
    // PD1: a player already on a roster, or picked in another running draft of the league, cannot be
    // drafted either; the fill at completion would skip him. A "universe" pool does not read the rosters on its own.
    for (const r of await tx.select({ playerId: hostedRosters.playerId }).from(hostedRosters).where(eq(hostedRosters.leagueId, draft.leagueId))) set.add(String(r.playerId));
    for (const r of await draftHeldRows(tx, draft.leagueId)) set.add(r.playerId);
    return { copies, forTeam: () => set, add: (pid) => { set.add(pid); } };
  }
  const owners = new Map<string, Set<string>>();
  const own = (pid: string, fid: string) => { let s = owners.get(pid); if (!s) { s = new Set(); owners.set(pid, s); } s.add(fid); };
  for (const r of await tx.select({ playerId: hostedDraftSelections.playerId, franchiseId: hostedDraftSelections.franchiseId }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id))) own(String(r.playerId), String(r.franchiseId));
  for (const r of await rosteredOwnersOf(tx, draft.leagueId)) own(String(r.playerId), String(r.franchiseId));
  return {
    copies,
    forTeam(fid) { const out = new Set<string>(); for (const [pid, s] of Array.from(owners)) if (s.has(fid) || s.size >= copies) out.add(pid); return out; },
    add(pid, fid) { own(pid, fid); },
  };
}
