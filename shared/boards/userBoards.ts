/**
 * Member rankings boards (My Boards, /rankings/mine): the default-board rule and what a board's mode is called. The plan
 * limits are ./boardLimits.ts, a CSV import and the board comparisons ./boardImport.ts. Pure, so the server routes, the
 * storage reads and the client pages all apply the same rule.
 */

export const BOARD_MODES = ["dynasty", "season_long", "prospects"] as const;
export type BoardMode = (typeof BOARD_MODES)[number];

export const BOARD_MODE_LABEL: Record<BoardMode, string> = {
  dynasty: "Dynasty",
  season_long: "Redraft",
  prospects: "Prospects",
};

/** The format tag that marks a member's default board for its mode (ranking_sources.format_tags). User boards
 *  always carry "user-board"; the default one also carries this. Stored as a tag so no column is needed. */
export const DEFAULT_BOARD_TAG = "default";

/** The format tag that says the member turned his default off for a mode: he
 *  keeps the boards, and nothing on the site reads one of them by itself. Every board of the mode carries it, so
 *  deleting one never turns a default back on. Picking a default again clears it.
 */
export const NO_DEFAULT_TAG = "no-default";

/** "432 players". */
export const playerCount = (n: number): string => `${n.toLocaleString()} ${n === 1 ? "player" : "players"}`;

export interface DefaultCandidate {
  id: string;
  mode: string | null;
  isDefault: boolean;
  /** The board carries NO_DEFAULT_TAG: the member turned the default off for its mode. */
  defaultOff: boolean;
  createdAt: string | Date | null;
  updatedAt: string | Date | null;
}

const ms = (v: string | Date | null, missing: number): number => (v == null ? missing : new Date(v).getTime());

/**
 * Whether the member turned his default off for a mode: he has boards of it, none is marked default and one carries
 * the off tag. A marked board always wins, so picking a default turns it back on even if a stale tag is left behind.
 */
export function defaultTurnedOff(boards: DefaultCandidate[], mode: string): boolean {
  const ofMode = boards.filter((b) => b.mode === mode);
  return !ofMode.some((b) => b.isDefault) && ofMode.some((b) => b.defaultOff);
}

/**
 * The board every feature reads for a mode: the one the member marked default (the oldest marked one if a race ever
 * marked two), or none when he turned the default off (defaultTurnedOff). A mode with no marked board that was never
 * turned off falls back to the most recently edited board, which is what every feature read before defaults existed;
 * the storage layer pins that board as the default the first time it sees the mode unmarked (userBoards.storage.ts
 * listUserBoards), so from then on editing another board never moves it.
 */
export function pickDefaultBoard<T extends DefaultCandidate>(boards: T[], mode: string): T | null {
  const ofMode = boards.filter((b) => b.mode === mode);
  if (ofMode.length === 0) return null;
  const marked = ofMode.filter((b) => b.isDefault);
  if (marked.length) {
    return [...marked].sort((a, b) => ms(a.createdAt, Infinity) - ms(b.createdAt, Infinity) || a.id.localeCompare(b.id))[0];
  }
  if (defaultTurnedOff(ofMode, mode)) return null;
  return [...ofMode].sort((a, b) => ms(b.updatedAt, -Infinity) - ms(a.updatedAt, -Infinity) || a.id.localeCompare(b.id))[0];
}

/** The modes that have boards, no marked default and were never turned off (the storage layer pins
 *  pickDefaultBoard's choice for each). */
export function unpinnedModes(boards: DefaultCandidate[]): string[] {
  const modes = new Set(boards.map((b) => b.mode).filter((m): m is string => !!m));
  return Array.from(modes).filter((m) => !boards.some((b) => b.mode === m && b.isDefault) && !defaultTurnedOff(boards, m));
}

/**
 * The same question from a board list as the site returns it (each board's `isDefault` already decided by
 * pickDefaultBoard): the member has boards of the mode and none is the default. Reading the list pins a default for
 * any mode that was never turned off, so "boards but no default" there can only mean he turned it off.
 */
export function listedDefaultOff(boards: { mode: string | null; isDefault: boolean }[], mode: string): boolean {
  const ofMode = boards.filter((b) => b.mode === mode);
  return ofMode.length > 0 && !ofMode.some((b) => b.isDefault);
}
