/**
 * Team color I/O (Team Page Views spec "Team color", Oct 29 2026): the color a manager picks for their team in Team
 * Settings, on hosted_franchises.color (migration 0115). The rule (palette, format, the block's colors) is
 * shared/hosted/teamColor.ts.
 */
import { and, eq, isNotNull } from "drizzle-orm";
import type { HostedDb } from "./core/db";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { normalizeTeamColor } from "../../shared/hosted/teamColor";

/** Franchise id -> "#RRGGBB" for every team in the league that has a color. */
export async function teamColorsFor(db: HostedDb, leagueId: string): Promise<Map<string, string>> {
  const rows = await db.select({ id: hostedFranchises.id, color: hostedFranchises.color }).from(hostedFranchises)
    .where(and(eq(hostedFranchises.leagueId, leagueId), isNotNull(hostedFranchises.color)));
  const out = new Map<string, string>();
  for (const row of rows as { id: string; color: string | null }[]) {
    const color = normalizeTeamColor(row.color);
    if (color) out.set(row.id, color);
  }
  return out;
}

/** Set (a "#RRGGBB" the caller validated with readTeamColorInput) or clear (null) one team's color. */
export async function setTeamColor(db: HostedDb, franchiseId: string, color: string | null): Promise<void> {
  await db.update(hostedFranchises).set({ color }).where(eq(hostedFranchises.id, franchiseId));
}
