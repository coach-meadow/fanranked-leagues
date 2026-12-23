import type { PoolPlayer } from "./types";
import { capPoolSigma } from "./engine";

/**
 * One site's ADP on a redraft board.
 * The room's own ADP is a mix: FanRanked's mock-draft ADP where it has a sample, else the ADP board's blend (NFBC's
 * number, else the mean of the other current feeds). Picking a site prices every player off that site alone; a player
 * it does not list has no ADP. Pure. Only the ADP moves: the board's players, values, ranks and tiers stay.
 */

export type AdpSite = "NFBC" | "Fantrax" | "ESPN" | "CBS";

/** The menu's order. */
export const ADP_SITES: readonly AdpSite[] = ["NFBC", "Fantrax", "ESPN", "CBS"];

/** The part of the ADP board this reads (BaseballAdpApiBoard). */
export interface AdpSiteBoard {
  /** The feeds that count today, by name: a site is offered only while it is here. */
  asOf: Readonly<Record<string, string>>;
  players: readonly { playerId: string; bySite?: Readonly<Record<string, number>> }[];
}

/** The sites the board can price on its own: counted today and carrying per-player readings. */
export function adpSiteOptions(board: AdpSiteBoard | null | undefined): AdpSite[] {
  if (!board) return [];
  return ADP_SITES.filter((s) => board.asOf[s] != null && board.players.some((p) => p.bySite?.[s] != null));
}

export function isAdpSite(v: unknown): v is AdpSite {
  return (ADP_SITES as readonly unknown[]).includes(v);
}

/** `site`'s ADP by player id; a player it does not list is left out. */
export function siteAdpBook(board: AdpSiteBoard, site: AdpSite): Map<string, number> {
  const adp = new Map<string, number>();
  for (const p of board.players) {
    const v = p.bySite?.[site];
    if (v != null) adp.set(p.playerId, v);
  }
  return adp;
}

/** The pool with `site`'s ADP in place of the room's own, spreads re-capped on the new center. */
export function withSiteAdp(pool: readonly PoolPlayer[], board: AdpSiteBoard, site: AdpSite): PoolPlayer[] {
  const adp = siteAdpBook(board, site);
  return capPoolSigma(pool.map((p) => ({ ...p, adp: adp.get(p.id) ?? null })), "redraft", "baseball");
}
