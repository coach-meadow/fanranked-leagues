/**
 * Player notes' limits, shared by their owner (server/hosted/fun/playerNotes.ts), the website's Notes tab
 * (client/src/pages/hosted/fun/PlayerNotes.tsx) and the app's note write and read (shared/mobile/appApi.ts), so the
 * box a client caps and the server's refusal never disagree.
 */

/** The longest player note, private or league, in characters (after trimming). */
export const PLAYER_NOTE_MAX = 1000;
