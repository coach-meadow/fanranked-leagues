/**
 * The ranking modes (consensus boards). This is THE list: `RankingMode` is
 * derived from it, `rankingSourceSchema` (shared/schema.ts) builds its zod
 * enum from it, and rankingModes.test.ts pins it to the per-sport `modes`
 * lists in shared/constants/sports.ts. Values are stored on
 * ranking_entries.mode, votes.mode, ranking_sources.modes_supported, etc.
 *
 * Baseball had the unprefixed modes first. Football dynasty AND redraft are
 * format-split (1QB vs superflex value QBs so differently they are separate
 * consensus boards); rookie is the dynasty rookie-class board.
 *
 * The season_long_<position> modes are the redraft position boards: one consensus per position, built from the position lists experts
 * publish (stored under these modes) and, for an expert with only an overall
 * list, from that list cut down to the position. See POSITION_BOARD_MODES.
 */
export const RANKING_MODES = [
  "season_long",
  "dynasty",
  "prospects",
  "season_long_c",
  "season_long_1b",
  "season_long_2b",
  "season_long_3b",
  "season_long_ss",
  "season_long_of",
  "season_long_dh",
  "season_long_sp",
  "season_long_rp",
  "football_dynasty",
  "football_dynasty_sf",
  "football_redraft",
  "football_redraft_sf",
  "football_rookie",
] as const;

export type RankingMode = (typeof RANKING_MODES)[number];

/** The baseball boards (legacy unprefixed modes). Baseball-only UI such as
 *  the player share card narrows to this. */
export type BaseballRankingMode = Extract<RankingMode, "season_long" | "dynasty" | "prospects">;
/** The redraft position boards, one per position a baseball list is cut by. */
export const POSITION_BOARD_POSITIONS = ["C", "1B", "2B", "3B", "SS", "OF", "DH", "SP", "RP"] as const;
export type PositionBoardPosition = (typeof POSITION_BOARD_POSITIONS)[number];
export type PositionBoardMode = Extract<RankingMode, `season_long_${string}`>;

/** The mode a position's redraft board and its lists are stored under. */
export function positionBoardMode(position: PositionBoardPosition): PositionBoardMode {
  return `season_long_${position.toLowerCase()}` as PositionBoardMode;
}

export const POSITION_BOARD_MODES: readonly PositionBoardMode[] = POSITION_BOARD_POSITIONS.map(positionBoardMode);

const POSITION_BY_BOARD_MODE = new Map<string, PositionBoardPosition>(POSITION_BOARD_POSITIONS.map((p) => [positionBoardMode(p), p]));

/** The position a redraft position board ranks, or null for every other mode. */
export function positionOfBoardMode(mode: string | null | undefined): PositionBoardPosition | null {
  return POSITION_BY_BOARD_MODE.get(mode ?? "") ?? null;
}

export function isPositionBoardMode(mode: string | null | undefined): mode is PositionBoardMode {
  return POSITION_BY_BOARD_MODE.has(mode ?? "");
}

/** One value per position board, for a table that is keyed by every ranking mode. */
export function perPositionBoard<T>(valueOf: (position: PositionBoardPosition) => T): Record<PositionBoardMode, T> {
  return Object.fromEntries(POSITION_BOARD_POSITIONS.map((p) => [positionBoardMode(p), valueOf(p)])) as Record<PositionBoardMode, T>;
}

/** A position board's name wherever boards are listed by name: "Redraft C", "Redraft SP". */
export const POSITION_BOARD_LABELS: Record<PositionBoardMode, string> = perPositionBoard((p) => `Redraft ${p}`);

/** A redraft mode: the overall redraft board or one of its position boards. One-year lists, so the same rules on
 *  how old a list may be apply to all of them (shared/constants/staleness.ts). */
export function isBaseballRedraftMode(mode: string | null | undefined): boolean {
  return mode === "season_long" || isPositionBoardMode(mode);
}

/** The football boards. */
export type FootballRankingMode = Exclude<RankingMode, BaseballRankingMode | PositionBoardMode>;

export function isRankingMode(value: unknown): value is RankingMode {
  return typeof value === "string" && (RANKING_MODES as readonly string[]).includes(value);
}
