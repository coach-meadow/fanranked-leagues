/**
 * Plain response-shape types for the Ranking Wizard (client + server
 * `server/routes/rankingWizard.routes.ts`). Deliberately separate from
 * shared/models/rankingWizard.ts (the Drizzle table) so these are usable
 * from day one — they don't depend on migrations/0024_ranking_wizard.sql
 * having been applied, unlike the table itself. Exported live from
 * shared/schema.ts.
 *
 * `positions` is `string[]` (not the `Position` union from shared/schema.ts)
 * to avoid a circular import — schema.ts re-exports this module, and every
 * other shared/models/*.ts file with a positions field (e.g. voting.ts's
 * MatchupPlayer) follows the same convention for the same reason.
 */

/** Position filter options for the wizard's session settings — shared by
 *  the client (segmented control) and the server (query validation in
 *  server/routes/rankingWizard.schemas.ts) so the two lists can't drift. */
export const WIZARD_POSITIONS = ["ALL", "C", "1B", "2B", "3B", "SS", "OF", "SP", "RP", "UTIL"] as const;
export type WizardPosition = (typeof WIZARD_POSITIONS)[number];

export const WIZARD_BATCH_SIZE_MIN = 2;
export const WIZARD_BATCH_SIZE_MAX = 10;
export const WIZARD_BATCH_SIZE_DEFAULT = 5;

/** One candidate in a wizard batch. Rating/comparison signals used to pick
 *  the batch are intentionally NOT included here — showing them would bias
 *  the user's ordering (the same reason /vote never shows FRV during a
 *  matchup). */
export interface WizardCandidate {
  id: string;
  name: string;
  team: string;
  positions: string[];
  age: number;
  isProspect: boolean;
  /** True if this player is already an entry on the board. Used client-side
   *  only to decorate the card ("already on your board at #12"); never used
   *  to bias the round's outcome. */
  onBoard: boolean;
  boardRank: number | null;
}

export interface WizardBatchResponse {
  players: WizardCandidate[];
  /** Total players currently on the board, for the progress/convergence
   *  hint — computed client-side from this plus session state. */
  boardEntryCount: number;
}

/** How one player's board position changed as a result of a submitted
 *  round. `previousRank` is null for a brand-new addition. */
export interface WizardRankDelta {
  playerId: string;
  name: string;
  previousRank: number | null;
  newRank: number;
}

export interface WizardRoundResult {
  /** Full new board order, rank-ascending, for the entries that moved —
   *  small unless the round spliced a long-distance move. */
  deltas: WizardRankDelta[];
  boardEntryCount: number;
  /** Ids from the submitted batch that could NOT be added because the
   *  board is at its plan cap (existing entries in the batch still get
   *  reordered/rated normally). */
  skippedPlayerIds: string[];
}
