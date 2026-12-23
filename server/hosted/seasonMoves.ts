/**
 * Each team's moves in a season: its executed adds, drops, claims and trades, a trade counted once for every team in
 * it, commissioner edits not at all, nor the releases of a keeper cut. The live standings' Moves column (./teamActivity) and a finished season's
 * standings read this one count. Moved here from teamActivity so the
 * season read can use it without loading the waiver and trade engines.
 */
import { and, eq } from "drizzle-orm";
import { hostedTransactions } from "../../shared/models/hostedTransactions";
import { tableExists } from "./schemaProbe";
import type { HostedDb } from "./core/db";

/** A drop the keeper cut wrote for a player not kept (keeperCuts.applyKeeperCuts marks it `ref.keeperCut`). */
export const isKeeperCutRow = (r: { ref?: unknown }): boolean => (r.ref as any)?.keeperCut != null;

/** Franchise id -> moves. `until`: a rollover's moment, after which a move belongs to the next season. */
export async function seasonMovesByTeam(db: HostedDb, leagueId: string, season: number, opts: { until?: Date | null } = {}): Promise<Record<string, number>> {
  const moves: Record<string, number> = {};
  if (!(await tableExists(db, "hosted_transactions"))) return moves;
  const rows = await (db as any)
    .select({ kind: hostedTransactions.kind, franchiseId: hostedTransactions.franchiseId, payload: hostedTransactions.payload, ref: hostedTransactions.ref, createdAt: hostedTransactions.createdAt, executedAt: hostedTransactions.executedAt })
    .from(hostedTransactions)
    .where(and(eq(hostedTransactions.leagueId, leagueId), eq(hostedTransactions.status, "executed")));
  for (const r of rows) {
    const at = r.executedAt ?? r.createdAt;
    if (!at || new Date(at).getUTCFullYear() !== season || r.kind === "commissioner" || isKeeperCutRow(r)) continue;
    if (opts.until && new Date(at).getTime() > opts.until.getTime()) continue;
    const p: any = r.payload ?? {};
    const ids: string[] = r.kind === "trade"
      ? Array.from(new Set((Array.isArray(p.assets) ? p.assets : []).flatMap((a: any) => [a?.from, a?.to]).filter(Boolean).map(String)))
      : [p.franchiseId ?? r.franchiseId].filter(Boolean).map(String);
    for (const id of ids) moves[id] = (moves[id] ?? 0) + 1;
  }
  return moves;
}
