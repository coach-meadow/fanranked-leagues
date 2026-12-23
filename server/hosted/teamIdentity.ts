/**
 * A team's name, abbreviation and logo, as its manager sets them in Team Settings. The website's routes
 * (hostedFun.routes.ts PUT /fun/team, POST and DELETE /fun/team/logo) and the iPhone app's
 * (server/mobile/appTeamSettings.ts) both call these, so a rename or a logo lands the same from either. The name
 * limits are shared/hosted/names.ts and the name screen is server/lib/profanity.ts; the picture is stored by
 * leagueImages.ts; a team's color is teamColor.ts. Nothing here posts to chat or Discord, and nothing is audited: the
 * website's rename never has.
 */
import { eq } from "drizzle-orm";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { clampTeamName, NAME_MIN, nameTooShort } from "../../shared/hosted/names";
import { assertClean } from "../lib/profanity";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { patchLeagueSettings } from "./leagueSettings";
import { teamManagersOf } from "./rows";

/** What a rename writes. `abbrev` left out keeps the team's; null clears it. */
export interface TeamRename { name: string; abbrev?: string | null }

export type TeamRenameRead = { ok: true; rename: TeamRename } | { ok: false; error: string; code: "name_too_short" | "bad_abbrev" };

/**
 * The website's rename rules, in its order. The name is clamped (TEAM_NAME_MAX), and one left out keeps `currentName`.
 * A name under NAME_MIN or an abbreviation that is not 2 to 4 letters or digits is refused here (the routes' 400); a
 * name or abbreviation the language screen catches throws DraftEngineError("profanity") (the routes' 409). An empty
 * abbreviation clears it.
 */
export function readTeamRename(body: { name?: unknown; abbrev?: unknown } | null | undefined, currentName: string): TeamRenameRead {
  const name = clampTeamName(body?.name ?? currentName);
  if (name.length < NAME_MIN) return { ok: false, error: nameTooShort("Team"), code: "name_too_short" };
  assertClean(name, "That team name");
  const rename: TeamRename = { name };
  if (body?.abbrev !== undefined) {
    const abbrev = String(body.abbrev ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
    if (abbrev && abbrev.length < 2) return { ok: false, error: "Abbreviation needs 2 to 4 letters", code: "bad_abbrev" };
    if (abbrev) assertClean(abbrev, "That abbreviation");
    rename.abbrev = abbrev || null;
  }
  return { ok: true, rename };
}

/** Write a rename readTeamRename accepted. */
export async function renameTeam(db: HostedDb, franchiseId: string, rename: TeamRename): Promise<void> {
  await (db as any).update(hostedFranchises).set(rename).where(eq(hostedFranchises.id, franchiseId));
}

/** Why the commissioner cannot name a team: its manager does, from Team Settings. */
export const MANAGED_TEAM_NAME_REFUSAL = "That team has a manager, who names it from Team Settings";

/**
 * The commissioner names a team nobody manages yet: a league set up for other people shows each team
 * under its real name before its manager arrives, and a history or roster sheet matches it by that name. A team with a
 * manager keeps the rule above: its manager names it. The same reads as a manager's own rename (readTeamRename).
 */
export async function renameOpenTeam(db: HostedDb, leagueId: string, franchiseId: string, body: { name?: unknown; abbrev?: unknown } | null | undefined): Promise<TeamRenameRead> {
  // Found among the league's own teams, so an id that is not one of them (or not an id at all) is simply not found.
  const teams: { id: string; name: string; userId: string | null }[] = await teamManagersOf(db, leagueId);
  const f = teams.find((t) => t.id === franchiseId);
  if (!f) throw new DraftEngineError("not_found", "team not found");
  if (f.userId) throw new DraftEngineError("conflict", MANAGED_TEAM_NAME_REFUSAL);
  const read = readTeamRename(body, f.name);
  if (read.ok) await renameTeam(db, f.id, read.rename);
  return read;
}

/**
 * Set a team's logo (an address leagueImages.ts answered) or clear it (null), on the league's settings under logos.
 * Under the league row lock (patchLeagueSettings), so a settings write made during the upload stays (E7: a public
 * room's house teams).
 */
export async function setTeamLogo(db: HostedDb, leagueId: string, franchiseId: string, url: string | null): Promise<void> {
  await patchLeagueSettings(db, leagueId, (s) => {
    if (url != null) return { ...s, logos: { ...(s.logos ?? {}), [franchiseId]: url } };
    const logos = { ...(s.logos ?? {}) }; delete logos[franchiseId];
    return { ...s, logos };
  });
}
