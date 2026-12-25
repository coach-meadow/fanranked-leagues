/**
 * The season free-agent search (GET /api/hosted/leagues/:id/free-agents and the app's blind auction nomination search,
 * GET /api/app/v1/leagues/:id/contracts/blind-auction/players). Moved here unchanged from the website's handler so both doors run one search: ranked players on no roster in this league (the copies rule decides who is taken),
 * inside the league's player pool, matching the typed name, the first 50 on FanRanked's dynasty board. The blind daily
 * Free-Agent Auction's picker (`auction: "blind"`) also leaves out prospect-eligible players, whom a contract league's
 * auctions do not offer (rules v2, rule 8); the nomination refuses one all the same.
 *
 * A module of its own because it is neither the auction's rule (the website's waiver panel runs the same search with no
 * auction) nor the player pool's (shared/hosted/playerPool.ts holds the pure pool test this calls).
 */
import { resolvePool, playerInLeaguePool, resolveCopies, unavailableIds } from "@shared/hosted/playerPool";
import { poolMovesOf, positionOverrideOf } from "@shared/hosted/commishOverrides";
import { getPlayersWithRankings } from "../storage/players.storage";
import type { HostedDb } from "./core/db";
import { auctionProspectIds } from "./rosterStatus";
import { draftHeldRows, milbHeldIds } from "./draftHolds";
import { rosteredOwnersOf } from "./rows";

/** One free agent as the search returns him. `rank`: his place on FanRanked's dynasty board (1 is the best). */
export interface FreeAgentHit { id: string; name: string; team: string | null; positions: string[]; rank: number; frv: number | null }

/** How many players one search returns at most. */
export const FREE_AGENT_SEARCH_LIMIT = 50;

/**
 * Free agents in this league matching `q` (any part of the name, case aside; empty: the best on the board). `franchiseId`:
 * the caller's team, which the copies rule reads (a copy his own team holds is taken for him).
 */
export async function searchFreeAgents(db: HostedDb, league: { id: string; kind?: string | null; settings: any; name?: string }, opts: { q?: string; franchiseId: string | null; auction?: "blind" | null }): Promise<{ players: FreeAgentHit[] }> {
  const q = String(opts.q ?? "").trim().toLowerCase();
  const rostered = await rosteredOwnersOf(db, league.id);
  // PD1: a player picked in a draft still running is held for that team, so he is no free agent.
  rostered.push(...await draftHeldRows(db, league.id));
  // Copies of each player: with one copy this is every rostered player, as before.
  const taken = new Set(unavailableIds(rostered, opts.franchiseId, resolveCopies(league.settings)));
  // PD2: a player the split league's MiLB draft still holds is no free agent until it is complete.
  for (const id of await milbHeldIds(db, league.id)) taken.add(id);
  const all = await getPlayersWithRankings("dynasty");
  const lp = resolvePool(league.settings);
  const moves = poolMovesOf(league.settings);
  const out: FreeAgentHit[] = [];
  // The blind auction leaves prospects out before the list is cut to its limit, a batch at a time.
  let batch: FreeAgentHit[] = [];
  const keepBatch = async () => {
    const prospects = opts.auction === "blind" ? await auctionProspectIds(db, league, batch.map((p) => String(p.id))) : new Set<string>();
    out.push(...batch.filter((p) => !prospects.has(String(p.id))));
    batch = [];
  };
  for (let i = 0; i < (all as any[]).length; i++) {
    const p: any = (all as any[])[i];
    if (taken.has(p.id)) continue;
    if (!playerInLeaguePool(p, lp, moves)) continue;
    if (q && !String(p.name ?? "").toLowerCase().includes(q)) continue;
    batch.push({
      id: p.id, name: p.name, team: p.team, positions: positionOverrideOf(league.settings, p.id) ?? p.positions ?? [],
      rank: i + 1, frv: p.dynastyFrv ?? p.frvRating ?? null,
    });
    if (batch.length < FREE_AGENT_SEARCH_LIMIT) continue;
    await keepBatch();
    if (out.length >= FREE_AGENT_SEARCH_LIMIT) break;
  }
  if (batch.length) await keepBatch();
  return { players: out.slice(0, FREE_AGENT_SEARCH_LIMIT) };
}
