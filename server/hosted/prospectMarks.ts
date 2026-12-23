/**
 * The orange P and the purple M for a list of players (shared/hosted/prospectMarks.ts has the rule): each player's
 * prospect flag and MLBAM id from the players table, and MLB's minors list as last read (ilStatus.peekMinorsMlbamSet,
 * never a wait on statsapi). The Keepers pages and the app's keeper rows read it; a player the table does not have
 * carries neither mark.
 */
import { inArray } from "drizzle-orm";
import { players } from "../../shared/models/players";
import { prospectMarkFlags, type ProspectMarkFlags } from "@shared/hosted/prospectMarks";
import { peekMinorsMlbamSet } from "../lib/ilStatus";
import { tableExists } from "./schemaProbe";
import type { HostedDb } from "./core/db";

export async function prospectMarksFor(db: HostedDb, ids: readonly string[]): Promise<Map<string, ProspectMarkFlags>> {
  const out = new Map<string, ProspectMarkFlags>();
  const want = Array.from(new Set(ids.map(String)));
  if (!want.length || !(await tableExists(db, "players"))) return out;
  const minors = peekMinorsMlbamSet();
  for (let i = 0; i < want.length; i += 500) {
    const rows: { id: string; isProspect: boolean | null; mlbamId: string | null }[] = await (db as any)
      .select({ id: players.id, isProspect: players.isProspect, mlbamId: players.mlbamId }).from(players)
      .where(inArray(players.id, want.slice(i, i + 500)));
    for (const r of rows) out.set(String(r.id), prospectMarkFlags(!!r.isProspect, r.mlbamId ? Number(r.mlbamId) : null, minors));
  }
  return out;
}
