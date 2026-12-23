/**
 * A team's morning auto-start choice: on, off, or null to follow the league default. Moved out of POST
 * /api/hosted/leagues/:id/fun/roster/auto-start so the iPhone app saves it the same way. `before` is the
 * team's own choice before this save, for the app's repeat answer; the website route leaves it out.
 */
import type { HostedDb } from "../core/db";
import { patchLeagueSettings } from "../leagueSettings";
import { autoStartOn } from "./startActive";

export async function saveAutoStart(db: HostedDb, leagueId: string, franchiseId: string, on: boolean | null): Promise<{ franchiseId: string; on: boolean; leagueDefault: boolean; before: boolean | null }> {
  let before: boolean | null = null;
  const settings = await patchLeagueSettings(db, leagueId, (s: any) => {
    const next = { ...(s.autoStart ?? {}) };
    before = typeof next[franchiseId] === "boolean" ? next[franchiseId] : null;
    if (on === null) delete next[franchiseId]; else next[franchiseId] = on;
    return { ...s, autoStart: next };
  });
  return { franchiseId, on: autoStartOn(settings, franchiseId), leagueDefault: settings?.autoStart?.default === true, before };
}
