/**
 * Players the box-score feed named that the players table cannot place (WP6 6.4). The statsapi adapter used
 * to skip a player whose MLB id had no FanRanked row with no trace, so a fringe call-up scored nothing until
 * someone noticed. This is the one in-memory owner of that list: the adapter notes each sighting, the admin
 * card lists them, the backfill route and the weekly actives job map them, and an id clears the moment it
 * resolves. Worker-level state only: a restart starts the list empty and the next sync fills it again.
 *
 * Replay finding F17: the game dates each id was skipped on are kept too. When the id leaves the list
 * (it now maps, or a backfill created his row), those dates wait in a re-sync list the stat sync drains, so his
 * skipped games are written even after the seven-day sweep has passed them. Clearing also bumps a generation the
 * MLBAM id map watches, so a backfilled player resolves on the next sync instead of within the hour.
 */

export interface UnmappedPlayer {
  mlbamId: number;
  name: string | null;
  team: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  /** Box scores this player appeared in while unmapped. */
  count: number;
}

/** The list never grows past this; the entry seen longest ago makes room. */
export const UNMAPPED_CAP = 500;

const entries = new Map<number, UnmappedPlayer>();
/** The game dates each listed id was skipped on (F17). */
const skippedOn = new Map<number, Set<string>>();
/** Game dates to sync again: an id skipped there has left the list. */
const resync = new Set<string>();
let generation = 0;

/** A box score named a player the mapping cannot place, in a game on `gameDate` when given. */
export function noteUnmappedPlayer(p: { mlbamId: number; name?: string | null; team?: string | null; gameDate?: string | null }, nowMs = Date.now()): void {
  const id = Number(p.mlbamId);
  if (!Number.isFinite(id)) return;
  const at = new Date(nowMs).toISOString();
  if (p.gameDate) { const s = skippedOn.get(id) ?? new Set<string>(); s.add(p.gameDate); skippedOn.set(id, s); }
  const cur = entries.get(id);
  if (cur) {
    cur.count++;
    cur.lastSeenAt = at;
    if (p.name) cur.name = p.name;
    if (p.team) cur.team = p.team;
    return;
  }
  if (entries.size >= UNMAPPED_CAP) {
    let oldest: UnmappedPlayer | null = null;
    for (const e of entries.values()) if (!oldest || e.lastSeenAt < oldest.lastSeenAt) oldest = e;
    if (oldest) { entries.delete(oldest.mlbamId); skippedOn.delete(oldest.mlbamId); }
  }
  entries.set(id, { mlbamId: id, name: p.name ?? null, team: p.team ?? null, firstSeenAt: at, lastSeenAt: at, count: 1 });
}

/** The mapping placed this id: it is no longer unmapped. */
export function clearUnmappedPlayer(mlbamId: number): boolean {
  const id = Number(mlbamId);
  if (!entries.delete(id)) return false;
  for (const d of Array.from(skippedOn.get(id) ?? [])) resync.add(d);
  skippedOn.delete(id);
  generation++;
  return true;
}

/** Game dates where a player the feed skipped has since left the list, oldest first (F17). */
export function unmappedResyncDates(): string[] {
  return Array.from(resync).sort();
}

/** The stat sync wrote this date again. */
export function markResynced(date: string): void {
  resync.delete(date);
}

/** Bumped whenever an id leaves the list: the MLBAM id map reloads when it moves. */
export function unmappedGeneration(): number {
  return generation;
}

export function clearUnmappedPlayers(mlbamIds: number[]): number {
  let n = 0;
  for (const id of mlbamIds) if (clearUnmappedPlayer(id)) n++;
  return n;
}

/** Most recently seen first. */
export function listUnmappedPlayers(): UnmappedPlayer[] {
  return Array.from(entries.values()).sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt) || b.count - a.count);
}

export function unmappedPlayerIds(): number[] {
  return Array.from(entries.keys());
}

export function unmappedPlayerCount(): number {
  return entries.size;
}

/** Test hook. */
export function resetUnmappedPlayers(): void {
  entries.clear();
  skippedOn.clear();
  resync.clear();
}
