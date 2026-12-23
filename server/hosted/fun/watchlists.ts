/**
 * Watchlists on the server (hardening plan 5.4), kept in settings.watchlists (no migration), so a
 * drop of a watched player can reach the watcher by inbox, push and email wherever they are.
 *
 * One list per team (multiple teams per manager, Sep 26 2026): settings.watchlists["team:<fid>"].
 * The older per-person list at settings.watchlists[userId] is migrated on read: it is the list of
 * that person's first team (by draft position) until that team saves its own, which drops the old
 * key. A commissioner with no team keeps a per-person list.
 */
import { eq } from "drizzle-orm";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../../shared/models/hostedLeagues";
import type { HostedDb } from "../core/db";
import { patchLeagueSettings } from "../leagueSettings";
import { playerNamesFor } from "../transactions";
import { prefsOf, wantsNotification } from "./notifyPrefs";

export const WATCH_MAX = 60;

export const teamKey = (franchiseId: string) => `team:${franchiseId}`;
const listAt = (settings: any, key: string): string[] | null => {
  const l = settings?.watchlists?.[key];
  return Array.isArray(l) ? l.map(String) : null;
};

/** Which team's list: the acting team, and whether it is the person's first team (the one that inherits the old per-person list). */
export interface WatchTeam { franchiseId: string | null; isFirstTeam: boolean }

/** The WatchTeam for a membership: the acting team and whether it is the first of the person's teams. */
export function watchTeamOf(m: { mine: { id: string } | null; owned?: { id: string }[] }): WatchTeam | null {
  if (!m.mine) return null;
  const first = m.owned?.[0]?.id ?? m.mine.id;
  return { franchiseId: m.mine.id, isFirstTeam: first === m.mine.id };
}

/**
 * The list for a team, or for a person with no team. A first team with no list of its own reads
 * the person's old list (migrate on read); any other team starts empty.
 */
export function watchlistOf(settings: any, userId: string, team?: WatchTeam | null): string[] {
  if (!team?.franchiseId) return listAt(settings, userId) ?? [];
  const own = listAt(settings, teamKey(team.franchiseId));
  if (own) return own;
  return team.isFirstTeam ? listAt(settings, userId) ?? [] : [];
}

const cleanList = (ids: unknown): string[] => Array.from(new Set((Array.isArray(ids) ? ids : []).map((x) => String(x ?? "").trim()).filter(Boolean))).slice(0, WATCH_MAX);

/** Settings with this person's or team's list replaced by `clean`. */
function withList(s: any, userId: string, clean: string[], team?: WatchTeam | null): any {
  const lists: Record<string, unknown> = { ...(s?.watchlists ?? {}) };
  if (!team?.franchiseId) lists[userId] = clean;
  else {
    lists[teamKey(team.franchiseId)] = clean;
    // The first team now owns what the old per-person list held.
    if (team.isFirstTeam) delete lists[userId];
  }
  return { ...s, watchlists: lists };
}

export async function setWatchlist(db: HostedDb, leagueId: string, userId: string, ids: unknown, team?: WatchTeam | null): Promise<string[]> {
  const clean = cleanList(ids);
  await patchLeagueSettings(db, leagueId, (s) => withList(s, userId, clean, team));
  return clean;
}

/**
 * Watch or stop watching one player (the iPhone app, Nov 7 2026). The list is read inside the same locked update that
 * writes it, so two quick toggles never undo each other. `watched` is what the list holds after: an add past WATCH_MAX
 * does not land. `changed` is false when the list already said so.
 */
export async function setWatched(db: HostedDb, leagueId: string, userId: string, playerId: string, on: boolean, team?: WatchTeam | null): Promise<{ ids: string[]; watched: boolean; changed: boolean }> {
  let ids: string[] = [];
  let had = false;
  await patchLeagueSettings(db, leagueId, (s) => {
    const cur = watchlistOf(s, userId, team);
    had = cur.includes(playerId);
    ids = cleanList(on ? [...cur, playerId] : cur.filter((x) => x !== playerId));
    return withList(s, userId, ids, team);
  });
  const watched = ids.includes(playerId);
  return { ids, watched, changed: watched !== had };
}

/**
 * A watched player was dropped: one inbox row per watching person (never the manager who dropped
 * him), naming the watching team for someone who runs several. Runs inside the drop's transaction.
 */
export async function notifyWatchers(tx: any, leagueId: string, playerId: string, byFranchiseId: string | null): Promise<number> {
  const [league] = await tx.select({ id: hostedLeagues.id, name: hostedLeagues.name, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  const lists: Record<string, unknown> = league?.settings?.watchlists ?? {};
  const watching = Object.entries(lists).filter(([, ids]) => Array.isArray(ids) && ids.map(String).includes(playerId)).map(([k]) => k);
  if (!watching.length) return 0;
  const franchises: { id: string; name: string; userId: string | null; draftPosition: number | null }[] = await tx.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId, draftPosition: hostedFranchises.draftPosition }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));
  const dropper = byFranchiseId ? franchises.find((f) => f.id === byFranchiseId) : null;
  const firstTeam = (u: string) => franchises.filter((f) => f.userId === u).sort((a, b) => (a.draftPosition ?? 1e9) - (b.draftPosition ?? 1e9))[0] ?? null;
  // Watching person -> the names of their teams that watch him. An old per-person list counts for
  // the first team only while that team has no list of its own.
  const byUser = new Map<string, string[]>();
  for (const key of watching) {
    if (key.startsWith("team:")) {
      const f = franchises.find((x) => x.id === key.slice(5));
      if (!f?.userId) continue;
      byUser.set(f.userId, [...(byUser.get(f.userId) ?? []), f.name]);
    } else {
      const first = firstTeam(key);
      if (first && lists[teamKey(first.id)] !== undefined) continue;
      byUser.set(key, [...(byUser.get(key) ?? []), ...(first ? [first.name] : [])]);
    }
  }
  if (!byUser.size) return 0;
  const names = await playerNamesFor(tx, [playerId]);
  const playerName = names[playerId] ?? "A player you watch";
  let sent = 0;
  for (const [userId, teams] of Array.from(byUser.entries())) {
    if (dropper?.userId === userId) continue;
    if (!wantsNotification("watch_drop", prefsOf(league.settings, userId))) continue;
    const multi = franchises.filter((f) => f.userId === userId).length > 1;
    const forTeam = teams.length ? Array.from(new Set(teams)).join(", ") : null;
    const where = multi && forTeam ? `the ${forTeam} watchlist` : "your watchlist";
    await tx.insert(hostedNotifications).values({
      userId, leagueId, type: "watch_drop",
      payload: { playerId, playerName, by: dropper?.name ?? null, leagueName: league.name, url: `/leagues/fun/${leagueId}?tab=players`, text: `${playerName} was dropped${dropper ? ` by ${dropper.name}` : ""}. He is on ${where}.`, ...(forTeam ? { forTeam } : {}), ...(multi ? { multiTeam: true } : {}) },
    });
    sent++;
  }
  return sent;
}
