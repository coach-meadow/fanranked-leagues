/**
 * The league draft room's tiers, pure: the adapter between a hosted draft's pool (GET /api/hosted/drafts/:id/pool rows,
 * server/hosted/draftPoolRows.ts) and the tier rule in tiers.ts. The website's room (LiveMockDraft through
 * client/src/lib/mockDraft/liveDraftState.ts and DraftTiers.tsx useRoomTiers) and the app's draft pool
 * (server/hosted/draftRoomStats.ts) both read tiers through here, so a player sits in the same tier on both.
 *
 * Tiers depend on the pool alone (every player on the board, drafted ones included), never on what is still available,
 * so a board's tiers are worked out once per board: roomTierBook keeps each position view the first time it is asked.
 */
import type { DraftState, PoolPlayer } from "./types";
import { tierPlayers, type TieredPlayer } from "./tiers";

/** One hosted pool row as the room reads it. */
export interface LivePoolRow { id: string; rank?: number | null; name: string; team?: string | null; positions?: string[] | null; posOverride?: boolean; onIl?: boolean; prospect?: boolean; age?: number | null; /** The redraft market's ADP (draftPoolRows). */ adp?: number | null; /** Where a player no MLB club holds plays (draftPoolRows); absent for everyone else. */ club?: string | null }

/**
 * A pool row as the room's player: his adp and consensus rank are both his place on the draft's whole board (`rank`,
 * which holds still as players are drafted), so tiers and the overall rank hold still. The market's ADP rides apart as
 * `marketAdp` for Best Value; it never moves a rank. Moved here from liveDraftState.ts unchanged.
 */
export function livePoolPlayer(p: LivePoolRow, fallbackPosition: string): PoolPlayer {
  return {
    id: p.id, name: p.name, position: (p.positions ?? [])[0] ?? fallbackPosition, positions: p.positions ?? [], ...(p.posOverride ? { posOverride: true } : {}),
    team: p.team ?? null, bye: null, adp: p.rank ?? null, adpStdev: null, consensusRank: p.rank ?? null, marketRank: null,
    onIl: !!p.onIl, prospect: !!p.prospect, ...(p.age != null ? { age: p.age } : {}), ...(p.adp != null ? { marketAdp: p.adp } : {}),
    ...(p.club ? { club: p.club } : {}),
  };
}

/** The baseball room's position chips over its player list, in order ("ALL" sits before them). DH is left out on
 *  purpose: a DH-only bat still shows under All. */
export const BASEBALL_ROOM_CHIPS: readonly string[] = ["C", "1B", "2B", "3B", "SS", "OF", "SP", "RP"];

/**
 * The tiers the room's list shows under one position chip: the whole pool's ("ALL"), else that position's. A baseball
 * player is tiered under every position he is eligible at; a football player under his one.
 */
export function roomTierView(state: Pick<DraftState, "pool" | "available">, position: string, sport: string): TieredPlayer[] {
  return position === "ALL"
    ? tierPlayers(state)
    : tierPlayers(state, { position, eligibility: sport === "baseball" ? "any" : "primary" });
}

/** A board's tiers by position chip: each player's tier under that chip (null with no signal, or not at that position). */
export type RoomTierBook = (position: string) => ReadonlyMap<string, number | null>;

/** Each chip's view worked out the first time it is asked, then kept: one pass per chip per board. */
export function roomTierBook(state: Pick<DraftState, "pool" | "available">, sport: string): RoomTierBook {
  const views = new Map<string, Map<string, number | null>>();
  return (position) => {
    let view = views.get(position);
    if (!view) {
      view = new Map(roomTierView(state, position, sport).map((t) => [t.player.id, t.tier]));
      views.set(position, view);
    }
    return view;
  };
}
