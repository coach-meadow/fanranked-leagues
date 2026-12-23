/**
 * Set a hosted league's visibility: Private or Public, from
 * the commissioner settings of every kind. The one write path: the fun
 * settings PUT and the season settings PATCH both forward here, before they
 * write anything else, so a bad value leaves the league untouched. What
 * Public means lives in shared/hosted/visibility.ts. A sample league keeps
 * "sample".
 */
import { eq } from "drizzle-orm";
import { hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { validateVisibility, type LeagueVisibility } from "../../shared/hosted/visibility";
import { visibilitySheetChange } from "../../shared/hosted/settingsSheet";
import { clockNow } from "../lib/clock";
import type { HostedDb } from "./core/db";
import { postSystemMessage } from "./fun/onboarding";
import { bustOpenLeaguesCache } from "./openLeagues";
import { isDemoLeague } from "./demoLeagues";

/** A refused visibility change. Always a 400: the routes answer it with its status and message. */
export class VisibilityError extends Error {
  readonly status = 400;
  constructor(message: string) { super(message); this.name = "VisibilityError"; }
}

export const isVisibilityError = (e: unknown): e is VisibilityError => e instanceof VisibilityError;

/** The league-chat line for a change. */
export const visibilityMessage = (to: LeagueVisibility) => `The commissioner made the league ${to}.`;

export async function setLeagueVisibility(
  db: HostedDb,
  league: { id: string; visibility: string | null; settings?: unknown },
  value: unknown,
  actorUserId: string,
): Promise<{ changed: boolean; visibility: LeagueVisibility }> {
  const bad = validateVisibility(value);
  if (bad) throw new VisibilityError(bad);
  if (league.visibility === "sample") throw new VisibilityError("A sample league's visibility cannot change");
  // A demo league (server/hosted/demo) stays private: invite only, never on a public list.
  if (isDemoLeague(league) && value !== "private") throw new VisibilityError("A demo league stays private");
  const to = value as LeagueVisibility;
  if (league.visibility === to) return { changed: false, visibility: to };
  await (db as any).update(hostedLeagues).set({ visibility: to, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
  // `changes`: the League Sheet's row for it, which the members' League Settings Changes email lists (settingsChangeNotices.ts).
  const change = visibilitySheetChange(league.visibility, to);
  await (db as any).insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "visibility_changed", payload: { from: league.visibility, to, changes: change ? [change] : [] } });
  bustOpenLeaguesCache();
  await postSystemMessage(db as any, league.id, visibilityMessage(to)).catch(() => {});
  return { changed: true, visibility: to };
}
