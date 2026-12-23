/**
 * The website room's hosted board and league scoring, read the Mock Draft Machine's way. The board and the scoring rule
 * live in shared/mockDraft/liveBoardState.ts, where the app's draft help reads them too; the turn count
 * below is the room's own.
 */
export { liveBoardState, liveRoomScoring, type LiveBoardInput, type LiveSelection } from "@shared/mockDraft/liveBoardState";
export type { LivePoolRow } from "@shared/mockDraft/roomTiers";

/**
 * The picks that count toward "N picks until your turn": every overall the manager's teams own that is still to be
 * made. A pick that already holds a player is nobody's turn, wherever it sits: a keeper seated in one of the team's
 * last picks before the draft starts (the clock steps over it), and, on a last clock in a draft that skips picks, the
 * picks made after the one that is up. Every reader looks only at or after the pick on the clock.
 */
export function turnPicks(x: { total: number; mine: (overall: number) => boolean; made: (overall: number) => boolean }): number[] {
  const out: number[] = [];
  for (let o = 1; o <= x.total; o++) if (x.mine(o) && !x.made(o)) out.push(o);
  return out;
}

/** A season league's roster shape as the room's slot counts; the rule lives in shared, where the app's pool reads it too. */
export { liveRoomSlots } from "@shared/mockDraft/liveRoomSlots";

/** The room's draft mode for a hosted draft; the rule lives with the league type (the server's pool reads it too). */
export { liveRoomMode } from "@shared/hosted/leagueType";
