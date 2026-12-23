/**
 * The single writer of players.positions for baseball.
 *
 * Left alone:
 *   - rows whose basis is fallback_manual or none (no games, no MLB listing:
 *     the current list is the best we have, e.g. DSL teens before Rookie-ball
 *     games exist);
 *   - players whose list is already identical (same codes, same order).
 *   - players with a position_overrides lock (the admin edit already wrote
 *     players.positions; a stale eligibility row computed before the lock
 *     must never overwrite it).
 *
 * Runs nightly after computePositionEligibility (position-games-daily) and
 * from the CLI server/scripts/applyPositionEligibility.ts (dry run + rollback
 * CSV). Survives the migration gap like the other 0106 jobs.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { players, playerEdits, playerPositionEligibility, positionOverrides } from "@shared/schema";
import { tableExists } from "../hosted/schemaProbe";
import { isMissingTable } from "../lib/missingSchema";
import { invalidateRankingCaches } from "../cache";

export const POSITION_ENGINE_EDITOR = "position-engine";

/** Bases that never overwrite players.positions. */
export const SKIP_BASES = new Set(["fallback_manual", "none"]);

export interface StandardEligibilityRow {
  playerId: string;
  positions: readonly string[];
  basis: string;
}

export interface CurrentPositionsRow {
  id: string;
  name?: string | null;
  positions: readonly string[] | null;
}

export interface PositionChange {
  playerId: string;
  name: string | null;
  oldPositions: string[];
  newPositions: string[];
  basis: string;
}

/**
 * Pure: the players.positions changes the standard profile implies. Skips
 * fallback_manual / none rows, empty lists, locked players, players not in
 * `current` (retired, football, deleted) and lists that are already identical
 * in content and order.
 */
export function diffPositionUpdates(
  current: readonly CurrentPositionsRow[],
  standard: readonly StandardEligibilityRow[],
  locked: ReadonlySet<string> = new Set(),
): PositionChange[] {
  const byId = new Map(current.map((c) => [c.id, c]));
  const out: PositionChange[] = [];
  for (const row of standard) {
    if (SKIP_BASES.has(row.basis) || locked.has(row.playerId)) continue;
    const next = [...row.positions];
    if (next.length === 0) continue;
    const player = byId.get(row.playerId);
    if (!player) continue;
    const old = [...(player.positions ?? [])];
    if (old.length === next.length && old.every((p, i) => p === next[i])) continue;
    out.push({ playerId: row.playerId, name: player.name ?? null, oldPositions: old, newPositions: next, basis: row.basis });
  }
  return out;
}

export interface ApplyPositionEligibilityResult {
  skipped?: "missing_table" | "no_rows";
  season: number;
  standardRows: number;
  changed: number;
  written: number;
  byBasis: Record<string, number>;
  changes: PositionChange[];
}

let warnedMissing = false;

export async function applyPositionEligibility(opts: { season: number; dryRun?: boolean; log?: (l: string) => void }): Promise<ApplyPositionEligibilityResult> {
  const log = opts.log ?? ((l: string) => console.log(`[ApplyPositions] ${l}`));
  const { season } = opts;
  const result: ApplyPositionEligibilityResult = { season, standardRows: 0, changed: 0, written: 0, byBasis: {}, changes: [] };

  if (!(await tableExists(db as any, "player_position_eligibility")) || !(await tableExists(db as any, "position_overrides"))) {
    if (!warnedMissing) { warnedMissing = true; log("migrations/0106_position_eligibility.sql is not applied yet; skipping."); }
    return { ...result, skipped: "missing_table" };
  }

  try {
    const standard = await db
      .select({ playerId: playerPositionEligibility.playerId, positions: playerPositionEligibility.positions, basis: playerPositionEligibility.basis })
      .from(playerPositionEligibility)
      .where(and(eq(playerPositionEligibility.season, season), eq(playerPositionEligibility.profile, "standard")));
    result.standardRows = standard.length;
    if (standard.length === 0) {
      log(`${season}: no standard eligibility rows; nothing to apply.`);
      return { ...result, skipped: "no_rows" };
    }
    const current = await db
      .select({ id: players.id, name: players.name, positions: players.positions })
      .from(players)
      .where(and(eq(players.sport, "baseball"), eq(players.retired, false)));

    const locked = new Set((await db.select({ playerId: positionOverrides.playerId }).from(positionOverrides)).map((r) => r.playerId));

    const changes = diffPositionUpdates(current, standard, locked);
    result.changes = changes;
    result.changed = changes.length;
    for (const c of changes) result.byBasis[c.basis] = (result.byBasis[c.basis] ?? 0) + 1;
    log(`${season}: ${standard.length} standard rows, ${changes.length} players change; basis ${JSON.stringify(result.byBasis)}${opts.dryRun ? " (dry run)" : ""}`);
    if (opts.dryRun || changes.length === 0) return result;

    for (let i = 0; i < changes.length; i += 500) {
      const slice = changes.slice(i, i + 500);
      const payload = JSON.stringify(slice.map((c) => ({ id: c.playerId, positions: c.newPositions })));
      await db.transaction(async (tx) => {
        await tx.execute(sql`
          update players p set positions = array(select json_array_elements_text(v.positions)), updated_at = now()
          from (select * from json_to_recordset(${payload}::json) as x(id text, positions json)) v
          where p.id = v.id`);
        await tx.insert(playerEdits).values(slice.map((c) => ({
          playerId: c.playerId,
          editedBy: null,
          editedByEmail: POSITION_ENGINE_EDITOR,
          fieldName: "positions",
          oldValue: JSON.stringify(c.oldPositions),
          newValue: JSON.stringify(c.newPositions),
        })));
      });
      result.written += slice.length;
    }
    invalidateRankingCaches();
    log(`${season}: ${result.written} players.positions rows written`);
    return result;
  } catch (err) {
    if (isMissingTable(err)) { log("a 0106 table is missing; nothing written."); return { ...result, skipped: "missing_table" }; }
    throw err;
  }
}
