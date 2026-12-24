/**
 * A member's saved League tab layout and My Team rail. They
 * live on the league settings JSON at memberPrefs[userId].leaguePage and .teamRail, next to the hide-this-league flag, so no migration; redactSettings already
 * shows each viewer only their own memberPrefs entry. The layout rules are in shared/hosted/leaguePage.ts.
 */
import { eq, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { normalizeLeaguePage, type LeaguePageLayout } from "../../shared/hosted/leaguePage";
import { normalizeTeamRailPrefs, type TeamRailPrefs } from "../../shared/hosted/teamRail";
import type { HostedDb } from "./core/db";

/** The member's saved layout, or null when they have never saved one (the page draws the default). */
export function leaguePageOf(settings: any, userId: string): LeaguePageLayout | null {
  const saved = settings?.memberPrefs?.[userId]?.leaguePage;
  return saved ? normalizeLeaguePage(saved) : null;
}

/**
 * Save (or, with null, clear) one key of the member's prefs. The key is merged in SQL rather than the settings blob
 * written back, so a commissioner's settings edit or another member's save in the same moment is never lost.
 */
export async function setMemberPref(db: HostedDb, leagueId: string, userId: string, key: "leaguePage" | "teamRail" | "showEmail", value: unknown | null): Promise<void> {
  const s = hostedLeagues.settings;
  if (value == null) {
    await (db as any).update(hostedLeagues).set({
      settings: sql`coalesce(${s}, '{}'::jsonb) #- array['memberPrefs', ${userId}::text, ${key}::text]`,
      updatedAt: new Date(clockNow()),
    }).where(eq(hostedLeagues.id, leagueId));
    return;
  }
  await (db as any).update(hostedLeagues).set({
    settings: sql`coalesce(${s}, '{}'::jsonb) || jsonb_build_object('memberPrefs',
      coalesce(${s}->'memberPrefs', '{}'::jsonb) || jsonb_build_object(${userId}::text,
        coalesce(${s}->'memberPrefs'->${userId}::text, '{}'::jsonb) || jsonb_build_object(${key}::text, ${JSON.stringify(value)}::jsonb)))`,
    updatedAt: new Date(clockNow()),
  }).where(eq(hostedLeagues.id, leagueId));
}

/** Save (or, with null, clear) the member's League tab layout. */
export async function setLeaguePage(db: HostedDb, leagueId: string, userId: string, layout: unknown | null): Promise<LeaguePageLayout | null> {
  const next = layout == null ? null : normalizeLeaguePage(layout);
  await setMemberPref(db, leagueId, userId, "leaguePage", next);
  return next;
}

/** The member's My Team rail order and hidden cards, or null for the default rail. */
export function teamRailOf(settings: any, userId: string): TeamRailPrefs | null {
  return normalizeTeamRailPrefs(settings?.memberPrefs?.[userId]?.teamRail);
}

/** Save the member's rail; a value that says nothing (or null) clears it back to the default. */
export async function setTeamRail(db: HostedDb, leagueId: string, userId: string, prefs: unknown | null): Promise<TeamRailPrefs | null> {
  const next = normalizeTeamRailPrefs(prefs);
  await setMemberPref(db, leagueId, userId, "teamRail", next);
  return next;
}
