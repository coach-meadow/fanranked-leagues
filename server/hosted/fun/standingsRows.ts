/**
 * One ranked list per fun format, in a shape shared by close-season history,
 * nightly snapshots and anything else that needs "who is where right now".
 */
import type { HostedDb } from "../core/db";
import { addOnGame } from "../addOnGames";
import type { PlayerLookup } from "./playerFacts";

export type StandingsRow = { rank: number; franchiseId: string; name: string; userId: string | null; total: number | null };
type Franchise = { id: string; name: string; userId: string | null };

/** Season window the ledger is read over. Postseason mode starts late September. */
export function windowFor(league: { seasonYear: number; mode: string }) {
  return league.mode === "postseason"
    ? { from: `${league.seasonYear}-09-25`, to: `${league.seasonYear}-11-15` }
    : { from: `${league.seasonYear}-03-15`, to: `${league.seasonYear}-11-15` };
}

export async function standingsRows(
  db: HostedDb,
  league: { id: string; kind?: string | null; mode: string; seasonYear: number; settings: any },
  franchises: Franchise[],
  lookup: PlayerLookup,
): Promise<StandingsRow[]> {
  const played = addOnGame(league.kind);
  if (!played) return [];
  return (await played.standings(db, league, franchises, lookup))
    .map((s, i) => { const f = franchises.find((x) => x.id === s.franchiseId); return { rank: i + 1, franchiseId: s.franchiseId, name: f?.name ?? "Team", userId: f?.userId ?? null, total: s.total }; });
}
