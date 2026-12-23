/**
 * The draft room's position filter, pure: the chips the classic room shows over its player list and what
 * each one keeps. The room (client/src/pages/hosted/fun/FunDraftRoom.tsx) and the app's draft pool
 * (server/mobile/appDraft.ts) both filter with it. Moved here from the room unchanged.
 */

/** The filter's chips, in the room's order. */
export const DRAFT_POOL_POSITIONS = ["ALL", "C", "1B", "2B", "3B", "SS", "OF", "DH", "UTIL", "SP", "RP"] as const;

/** LF, CF and RF: chips only where the pool carries them, a league with LF, CF or RF spots (its earned positions). */
export const SPLIT_OUTFIELD_POSITIONS = ["LF", "CF", "RF"] as const;

/** Every position the filter takes: the chips, and LF, CF and RF. */
export function isPoolPosition(pos: string): boolean {
  return (DRAFT_POOL_POSITIONS as readonly string[]).includes(pos) || (SPLIT_OUTFIELD_POSITIONS as readonly string[]).includes(pos);
}

/** The chips for one pool: the filter's chips, with LF, CF and RF after OF where a player in it carries one. */
export function poolPositionChips(pool: readonly { positions?: readonly string[] | null }[]): string[] {
  const split = SPLIT_OUTFIELD_POSITIONS.filter((pos) => pool.some((r) => r.positions?.includes(pos)));
  return DRAFT_POOL_POSITIONS.flatMap((pos) => (pos === "OF" ? ["OF", ...split] : [pos]));
}

const PITCHER_POS = new Set(["SP", "RP", "P"]);

/** Position filter: OF takes LF, CF and RF too; UTIL is any hitter; DH is a listed DH. */
export function matchesPos(positions: string[] | null | undefined, pos: string): boolean {
  const ps = positions ?? [];
  if (pos === "ALL") return true;
  if (pos === "OF") return ps.some((p) => p === "OF" || p === "LF" || p === "CF" || p === "RF");
  if (pos === "UTIL") return ps.some((p) => !PITCHER_POS.has(p));
  return ps.includes(pos);
}

/** A player's IL and prospect tags, as the pool rows carry them. */
export interface DraftStatusFlags { onIl?: boolean | null; prospect?: boolean | null }

/**
 * "Hide IL" / "Hide Prospects": true keeps the player in the list. Moved here from
 * client/src/components/draft/DraftStatusTags.tsx unchanged, so the app's pool hides the same players.
 */
export function passesStatusFilter(p: DraftStatusFlags, hideIl: boolean, hideProspects: boolean): boolean {
  return !(hideIl && p.onIl) && !(hideProspects && p.prospect);
}

/**
 * How a room opens its Hide IL and Hide Prospects chips. Hide IL starts off in every room, live or classic, of every
 * league type. Hide Prospects starts on in a live room, except that a room that shows prospects (a season league's) keeps them in; the classic room hides neither.
 * The website's room (MockDraftRoom.tsx) starts from these, and the app's pool reports them.
 */
export function statusFilterDefaults(room: { live: boolean; showProspects: boolean }): { hideIl: boolean; hideProspects: boolean } {
  return { hideIl: false, hideProspects: room.live && !room.showProspects };
}
