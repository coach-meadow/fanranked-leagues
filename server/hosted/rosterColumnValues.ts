/**
 * Save one custom roster column value. Values live in
 * settings.rosterColumnValues keyed by player, so they follow him across
 * teams; the write goes through patchLeagueSettings under the row lock so a
 * sweep saving beside it cannot drop either change. The commissioner edits
 * any value; a manager edits a column marked for managers, for a player on
 * his own roster, while his team is not locked.
 */
import { and, eq } from "drizzle-orm";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { normalizeRosterColumns, canEditColumn, coerceColumnValue, columnValuesOf, withColumnValue, type RosterColumnValue } from "@shared/hosted/rosterColumns";
import { patchLeagueSettings } from "./leagueSettings";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";

export interface ColumnValueWho { userId: string; isCommissioner: boolean; franchiseId: string | null; teamLocked?: boolean }

export async function saveRosterColumnValue(
  db: HostedDb,
  league: { id: string; settings: any },
  who: ColumnValueWho,
  input: { playerId: string; columnId: string; value: unknown },
): Promise<{ playerId: string; columnId: string; value: RosterColumnValue | null }> {
  const playerId = String(input.playerId ?? "");
  const col = normalizeRosterColumns(league.settings?.roster?.columns).find((c) => c.id === String(input.columnId ?? ""));
  if (!col) throw err("not_found", "That roster column does not exist");
  if (!playerId) throw err("bad_request", "Pick a player");
  // Copies of each player: any team holding a copy is his manager here.
  const held: { franchiseId: string }[] = await (db as any).select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, playerId)));
  if (!held.length && !who.isCommissioner) throw err("not_found", "That player is not on a roster in this league");
  const ownsPlayer = !!who.franchiseId && held.some((r) => r.franchiseId === who.franchiseId) && !who.teamLocked;
  if (!canEditColumn(col, { isCommissioner: who.isCommissioner, ownsPlayer })) {
    throw err("forbidden", col.managerEdit ? "Only the commissioner or the player's manager can edit this column" : "Only the commissioner can edit this column");
  }
  const coerced = coerceColumnValue(col, input.value);
  if ("error" in coerced) throw err("invalid", coerced.error);
  await patchLeagueSettings(db, league.id, (settings) => ({ ...settings, rosterColumnValues: withColumnValue(columnValuesOf(settings), playerId, col.id, coerced.value) }));
  await (db as any).insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: who.userId, action: "roster_column_set", payload: { playerId, column: col.label, value: coerced.value } }).catch(() => {});
  return { playerId, columnId: col.id, value: coerced.value };
}
