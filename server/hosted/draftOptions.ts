/**
 * Per-draft options (draft room parity, Sep 26 2026): order kind, round clocks,
 * days off and the pick-from-queue teams. They live under `options` in the
 * draft's existing pool_filter jsonb (next to the two-way rule and the league
 * pool), so no migration is needed and every loaded draft row carries them.
 * Read them with draftOptionsOf from shared/hosted/draftMath.
 */
import { and, eq } from "drizzle-orm";

import { hostedDrafts } from "../../shared/models/hostedLeagues";
import { draftOptionsOf, draftStarting, type DraftOptions } from "../../shared/hosted/draftMath";
import { isPublicRoom } from "../../shared/hosted/publicRooms";

/** Merge a patch into the draft's options; a null or undefined value removes that key. */
export async function saveDraftOptions(tx: any, draftId: string, patch: Partial<DraftOptions>): Promise<DraftOptions> {
  const [row] = await tx.select({ poolFilter: hostedDrafts.poolFilter }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
  if (!row) throw new Error(`draft ${draftId} not found`);
  const pf: any = row.poolFilter && typeof row.poolFilter === "object" ? row.poolFilter : { kind: "universe" };
  const next: any = { ...draftOptionsOf({ poolFilter: pf }), ...patch };
  for (const k of Object.keys(next)) if (next[k] == null) delete next[k];
  await tx.update(hostedDrafts).set({ poolFilter: { ...pf, options: next }, updatedAt: new Date() }).where(eq(hostedDrafts.id, draftId));
  return next as DraftOptions;
}

/**
 * A public room's startup drafts, read for the options a room keeps on its draft: the copy of its house teams (Best
 * Ball 40 plan E7) that a stale write of the whole settings object can't drop. Pass them to houseTeamsOf and the rules
 * built on it. Any other league has none, with no read. Here, below the rooms owner, because the final order
 * (draftOrder.ts) reads them and the rooms owner already imports draftOrder.ts for its order draw.
 */
export async function roomStartupDrafts(db: any, league: { id: string; settings?: unknown }): Promise<{ poolFilter: unknown }[]> {
  if (!isPublicRoom(league.settings)) return [];
  return db.select({ poolFilter: hostedDrafts.poolFilter }).from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, league.id), eq(hostedDrafts.type, "startup")));
}

const sameOrder = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x, i) => String(x) === String(b[i]));

/**
 * SW1: the MiLB draft made with a startup draft picks in the startup draft's seats. The create route makes the pair in
 * one transaction, so they share a created time. When a scheduled startup draft's order changes before its start (the
 * waiting draw, Shuffle, Reverse Standings, a lottery, a hand-set order, a seat swap), the paired MiLB draft, still
 * scheduled, takes the new order while its own order still equals the startup draft's old one. A MiLB order the
 * commissioner set by hand stays as it is, and the MiLB draft never draws on its own. The ids of the drafts it moved.
 * Here, below the order owner, because the order tools (draftOrder.ts) and the seat swap (draftEngine.ts) both call it.
 */
export async function followStartupOrder(tx: any, startup: { id: string; leagueId: string; type?: string | null; createdAt?: Date | string | null }, before: readonly string[], after: readonly string[], nowMs: number): Promise<string[]> {
  if (startup.type !== "startup" || startup.createdAt == null || sameOrder(before, after)) return [];
  const made = new Date(startup.createdAt).getTime();
  const rows: { id: string; status: string; draftOrder: unknown; poolFilter: unknown; createdAt: Date | string }[] = await tx.select({ id: hostedDrafts.id, status: hostedDrafts.status, draftOrder: hostedDrafts.draftOrder, poolFilter: hostedDrafts.poolFilter, createdAt: hostedDrafts.createdAt }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, startup.leagueId), eq(hostedDrafts.type, "reserve"), eq(hostedDrafts.status, "scheduled")));
  const moved: string[] = [];
  for (const r of rows) {
    if (new Date(r.createdAt).getTime() !== made || draftStarting(r, nowMs) || !Array.isArray(r.draftOrder) || !sameOrder(r.draftOrder, before)) continue;
    const done = await tx.update(hostedDrafts).set({ draftOrder: [...after], updatedAt: new Date(nowMs) })
      .where(and(eq(hostedDrafts.id, r.id), eq(hostedDrafts.status, "scheduled"))).returning({ id: hostedDrafts.id });
    if (done.length) moved.push(r.id);
  }
  return moved;
}
