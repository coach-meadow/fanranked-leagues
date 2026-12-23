/**
 * Who is in a first-year class (the read for shared/hosted/rookieClass.ts). One home for it: a rookie draft's pool
 * (server/hosted/pool.ts) and the FYPD consensus board (server/baseball/fypdBoard.ts) both ask here.
 *
 * The class is the seeded MLB draft class (draft_prospects) and everyone the feed stamped with that class
 * (players.rookie_class, server/players/rookieClasses.ts): every signed pick of that summer's draft, then the
 * players who signed before the next draft (the following January's international class, arrivals from overseas).
 */
import { eq, sql } from "drizzle-orm";
import type { db } from "../db";
import { draftProspects } from "@shared/schema";
import { ROOKIE_CLASS_COLUMN } from "@shared/hosted/rookieClass";
import { columnExists } from "./schemaProbe";

/** The players stamped with this first-year class (players.rookie_class); none until migration 0138 is applied. */
async function stampedClassIds(h: typeof db, year: number): Promise<string[]> {
  try {
    if (!(await columnExists(h as any, "players", ROOKIE_CLASS_COLUMN))) return [];
    const r: any = await h.execute(sql`select id from players where sport = 'baseball' and retired = false and ${sql.raw(ROOKIE_CLASS_COLUMN)} = ${year}`);
    return (r.rows ?? r).map((x: any) => String(x.id));
  } catch (e) { console.warn("[rookie-class] first-year class read failed; the seeded class stands:", e); return []; }
}

/** The player ids of one first-year class, each once: the seeded draft class first, then the stamped players. */
export async function rookieClassPlayerIds(h: typeof db, year: number): Promise<string[]> {
  const seeded: { playerId: string | null }[] = await h
    .select({ playerId: draftProspects.playerId })
    .from(draftProspects)
    .where(eq(draftProspects.year, year));
  const ids = new Set<string>();
  for (const row of seeded) if (row.playerId != null) ids.add(row.playerId);
  for (const id of await stampedClassIds(h, year)) ids.add(id);
  return [...ids];
}
