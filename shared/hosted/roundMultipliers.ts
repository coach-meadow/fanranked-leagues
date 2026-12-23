/**
 * Postseason round multipliers every fun format starts with when the league sets none (L-S3, Oct 12 2026). One
 * home for the defaults: the server engine (server/hosted/fun/kinds.ts DEFAULT_MULTIPLIERS, roundMultiplier) reads
 * them, and the settings form shows them for a round the league never set, so the field and the standings agree.
 * Pure; no I/O.
 */
export const MULTIPLIER_ROUNDS = ["WC", "DS", "LCS", "WS"] as const;
export type MultiplierRound = (typeof MULTIPLIER_ROUNDS)[number];

export const DEFAULT_ROUND_MULTIPLIERS: Readonly<Record<MultiplierRound, number>> = Object.freeze({ WC: 1, DS: 1, LCS: 1.5, WS: 2 });
