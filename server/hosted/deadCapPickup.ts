/**
 * Cut penalty that clears. With cap.enforcement.cutPenaltyClears on, a
 * player cut this season who is then picked up by ANOTHER team takes his dead money off the cutting
 * team's books. The ledger rows are not deleted: their entry type flips to "dead_cleared" (the cap
 * sheet only sums the types it knows) and ref records who cleared them, so reversing the pickup can
 * flip them back. Option buyouts are real payments and never clear, and neither does a former team's retained share.
 */
import { sql } from "drizzle-orm";
import { resolveEnforcement } from "@shared/hosted/capEnforcement";
import { tableExists } from "./schemaProbe";

export const DEAD_CLEARED = "dead_cleared";

export interface ClearedPenalty { franchiseId: string; season: number; amount: number }

/** Clear another team's current-season cut penalty for `playerId` now that `acquirerFranchiseId` holds him. */
export async function clearCutPenaltyOnPickup(tx: any, league: any, acquirerFranchiseId: string, playerId: string, nowMs: number): Promise<ClearedPenalty[]> {
  if (!resolveEnforcement(league?.settings).cutPenaltyClears) return [];
  if (!(await tableExists(tx, "hosted_cap_ledger"))) return [];
  const season = Number(league.seasonYear);
  const res = await tx.execute(sql`
    UPDATE hosted_cap_ledger
       SET entry_type = ${DEAD_CLEARED},
           ref = coalesce(ref, '{}'::jsonb) || jsonb_build_object('clearedBy', ${acquirerFranchiseId}::text, 'clearedAt', ${new Date(nowMs).toISOString()}::text)
     WHERE league_id = ${league.id}
       AND entry_type = 'dead_cap'
       AND franchise_id <> ${acquirerFranchiseId}
       AND ref->>'playerId' = ${playerId}
       AND (ref->>'cutSeason')::int = ${season}
       AND ref->>'buyout' IS NULL
       AND ref->>'retained' IS NULL
    RETURNING franchise_id, season, amount`);
  const rows: any[] = res?.rows ?? res ?? [];
  return rows.map((r) => ({ franchiseId: String(r.franchise_id), season: Number(r.season), amount: Number(r.amount) }));
}

/** Undo of a pickup: the penalty that pickup cleared goes back on the cutting team's books. */
export async function restoreClearedPenalty(tx: any, leagueId: string, acquirerFranchiseId: string, playerId: string): Promise<number> {
  if (!(await tableExists(tx, "hosted_cap_ledger"))) return 0;
  const res = await tx.execute(sql`
    UPDATE hosted_cap_ledger
       SET entry_type = 'dead_cap', ref = ref - 'clearedBy' - 'clearedAt'
     WHERE league_id = ${leagueId}
       AND entry_type = ${DEAD_CLEARED}
       AND ref->>'playerId' = ${playerId}
       AND ref->>'clearedBy' = ${acquirerFranchiseId}
    RETURNING id`);
  return (res?.rows ?? res ?? []).length;
}
