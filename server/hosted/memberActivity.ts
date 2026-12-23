/**
 * The Members screen's facts about each seat that only a commissioner reads: when each manager was last
 * on FanRanked, and in a keeper league the keeper count, the deadline and how many keepers each team has declared. The
 * website's league read (GET /api/hosted/leagues/:id/fun) and the app's commissioner Members screen both read it here.
 */
import { inArray } from "drizzle-orm";
import { users } from "../../shared/models/auth";
import type { HostedDb } from "./core/db";
import { keepersState, rosterCountsByTeam } from "./rollover";
import { keepersSaved } from "../../shared/hosted/keeperCost";

export interface SeatActivity {
  /** Last time on FanRanked by user id (ISO), null when never; empty for a reader who does not run the league. */
  lastActive: Map<string, string | null>;
  /**
   * A dynasty league that keeps players: the count each team keeps, the deadline (YYYY-MM-DD) and whether it is still
   * open. Null once this season's keepers are locked (KE6, Dec 4 2026): the cut resets every flag, so the screen would
   * read "No Keepers Yet" for teams that kept three.
   */
  keepers: { count: number; deadline: string; open: boolean } | null;
  /** Players and declared keepers per team, when `keepers` is set; `saved`: its list was saved this season (KE10). */
  keptByTeam: Map<string, { n: number; keepers: number; saved?: boolean }> | null;
}

export async function seatActivity(db: HostedDb, m: { league: any; franchises: { userId: string | null }[]; isCommissioner: boolean }): Promise<SeatActivity> {
  const { league } = m;
  const seatedIds = m.franchises.map((f) => f.userId).filter(Boolean) as string[];
  const lastActive = new Map<string, string | null>(m.isCommissioner && seatedIds.length
    ? (await (db as any).select({ id: users.id, at: users.lastActiveAt }).from(users).where(inArray(users.id, seatedIds))).map((u: { id: string; at: Date | null }) => [u.id, u.at ? u.at.toISOString() : null] as [string, string | null])
    : []);
  const status = m.isCommissioner && league.kind === "dynasty" ? await keepersState(db, league, null).catch(() => null) : null;
  const on = !!status && status.count > 0 && !status.locked;
  const keptByTeam: Map<string, { n: number; keepers: number; saved?: boolean }> | null = on ? await rosterCountsByTeam(db, league.id).catch(() => new Map<string, { n: number; keepers: number }>()) : null;
  if (keptByTeam) for (const [fid, t] of Array.from(keptByTeam.entries())) t.saved = keepersSaved(league.settings, fid, Number(league.seasonYear));
  return { lastActive, keepers: on ? { count: status!.count, deadline: status!.deadline, open: status!.open } : null, keptByTeam };
}
