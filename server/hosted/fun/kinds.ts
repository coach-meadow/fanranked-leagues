/**
 * Fun-league formats: kinds, default
 * settings, and the validators the settings write path uses for the `game`
 * and `membership` sections. Pure module; no db.
 */
import { validateRosterSlots, hasSlots, type RosterSlots } from "@shared/hosted/rosterSlots";
import { roundsProblem } from "@shared/hosted/draftMath";
import { isRealTeam } from "./mlbTeams";
import { isSetupTier, stable } from "@shared/hosted/playoffDraftTiers";
import { DEFAULT_ROUND_MULTIPLIERS, MULTIPLIER_ROUNDS, type MultiplierRound } from "@shared/hosted/roundMultipliers";
import { OAD_HITTER_WEIGHTS, OAD_PITCHER_WEIGHTS, PLAYOFF_DRAFT_WEIGHTS } from "@shared/hosted/funWeights";
import { addOnRules, kindInfo, FUN_KINDS, isFunKind, type FunKind } from "@shared/hosted/funRules";
import type { LongBallGame, OctoberBoxGame, OneAndDoneGame, PlayoffDraftGame } from "@shared/hosted/games/addOnRules";
import { fieldAt, spreadOf } from "@shared/hosted/jsonRead";
import type { SettingsSection } from "@shared/hosted/settingsValidation";

export type LeagueMode = "season" | "postseason";
// The MLB fun kinds have one home, the kind registry's module; re-exported for this module's callers.
export { FUN_KINDS, isFunKind, type FunKind };

/** Postseason rounds as stored on hosted_day_schedule.series_round. */
export const ROUNDS = MULTIPLIER_ROUNDS;
export type Round = MultiplierRound;
/** The engine defaults; the one copy lives in shared/hosted/roundMultipliers.ts so the settings form reads it too. */
export const DEFAULT_MULTIPLIERS: Readonly<Record<Round, number>> = DEFAULT_ROUND_MULTIPLIERS;

// One and Done and Playoff Draft scoring (spec §3.1) live in shared/hosted/funWeights.ts.
export { OAD_HITTER_WEIGHTS, OAD_PITCHER_WEIGHTS, PLAYOFF_DRAFT_WEIGHTS };

export type { LongBallGame, OneAndDoneGame, OctoberBoxGame, PlayoffDraftGame };
export type { BoxDef } from "@shared/hosted/games/addOnRules";
export type GameSettings = LongBallGame | OneAndDoneGame | OctoberBoxGame | PlayoffDraftGame;
export interface MembershipSettings { openJoin: boolean; maxMembers: number; /** One user may run several teams. Off by default. */ multiTeam?: boolean }

export function defaultGameSettings(kind: FunKind, mode: LeagueMode): GameSettings {
  return gameRules(kind).settings(mode) as GameSettings;
}

export function defaultMembership(kind: FunKind): MembershipSettings {
  return { openJoin: true, maxMembers: gameRules(kind).maxMembers };
}

const gameRules = (kind: FunKind) => {
  const game = addOnRules(kind);
  if (!game) throw new Error(`This site does not play ${kind}`);
  return game;
};

/** Long Ball draft rounds when the draft request names none: 10 for a season, 6 for October (spec, L-D1 Oct 12 2026). */
export function longBallDefaultRounds(mode: string | null | undefined): number {
  return mode === "postseason" ? 6 : 10;
}

/** The rounds the draft form starts at for a fun league (the meta's defaultDraftRounds): Long Ball only, null otherwise. */
export function funDraftDefaultRounds(kind: string, mode: string | null | undefined): number | null {
  return kind === "long_ball" ? longBallDefaultRounds(mode) : null;
}

/** Draft-based kinds have a fixed team count; pick-based kinds grow on join (the kind registry's `draftKind`). */
export const isDraftKind = (kind: string) => kindInfo(kind)?.draftKind === true;

/**
 * The commissioner's membership patch (fun settings PUT), cleaned (WP10 10.6, Oct 3 2026): every kind may set
 * open join (anyone with the invite link takes a seat) and the multi-team and nudge switches. A draft kind's
 * seat count is its team count, so its maxMembers stays what the league already holds; the pick-based kinds
 * take the new cap. Keys the settings do not know are dropped. Pure.
 */
export function normalizeMembershipPatch(kind: string | null | undefined, cur: Partial<MembershipSettings> | null | undefined, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(cur ?? {}) };
  for (const key of ["openJoin", "multiTeam", "nudge"] as const) if (patch[key] !== undefined) out[key] = patch[key];
  if (patch.maxMembers !== undefined && !isDraftKind(kind ?? "")) out.maxMembers = patch.maxMembers;
  return out;
}

/** A whole number, as Number.isInteger reads it. */
const isInt = (x: unknown): x is number => Number.isInteger(x);
/** `list.includes(x)` for a value no schema has checked. */
const oneOf = (list: readonly unknown[], x: unknown): boolean => list.includes(x);

const isWeights = (w: unknown) =>
  w && typeof w === "object" && Object.entries(w).length <= 40 &&
  Object.entries(w).every(([k, v]) => k && k.length <= 12 && typeof v === "number" && Number.isFinite(v));
const isMultipliers = (m: unknown) =>
  m && typeof m === "object" && ROUNDS.every((r) => {
    const x = fieldAt(m, r);
    return x == null || (typeof x === "number" && x >= 0 && x <= 10);
  });

export function validateGameSection(section: unknown): string | null {
  if (!section || typeof section !== "object") return "game must be an object";
  const v = section as SettingsSection;
  if (v.kind != null && !isFunKind(v.kind as string)) return `unknown game kind ${v.kind}`;
  if (v.multipliers != null && !isMultipliers(v.multipliers)) return "multipliers must map WC/DS/LCS/WS to 0-10";
  for (const key of ["weights", "hitterWeights", "pitcherWeights"]) {
    if (v[key] != null && !isWeights(v[key])) return `${key} must map stat names (<=12 chars) to finite numbers`;
  }
  if (v.hrFloorFt != null && (typeof v.hrFloorFt !== "number" || v.hrFloorFt < 0 || v.hrFloorFt > 450)) return "hrFloorFt must be 0-450";
  if (v.longestBombBonus != null && (typeof v.longestBombBonus !== "number" || v.longestBombBonus < 0 || v.longestBombBonus > 500)) return "longestBombBonus must be 0-500";
  if (v.fallbackDistanceFt != null && (typeof v.fallbackDistanceFt !== "number" || v.fallbackDistanceFt < 300 || v.fallbackDistanceFt > 450)) return "fallbackDistanceFt must be 300-450";
  if (v.moves != null && !oneOf(["none", "weekly_swap", "open"], v.moves)) return "moves must be none|weekly_swap|open";
  if (v.trades != null && !oneOf(["none", "open"], v.trades)) return "trades must be none or open";
  if (v.format != null && !oneOf(["points", "roto"], v.format)) return "format must be points or roto";
  if (v.lineups != null && !oneOf(["starters", "all"], v.lineups)) return "lineups must be starters or all";
  if (v.setupTier != null && !isSetupTier(v.setupTier)) return "setupTier must be simple, medium or advanced";
  if (v.categories != null && (!Array.isArray(v.categories) || v.categories.length < 1 || v.categories.length > 20 || v.categories.some((c: unknown) => typeof c !== "string" || c.length > 12))) return "categories must be 1-20 stat names";
  // Real clubs only: a statsapi placeholder slot (4614, 5528...) is never a field team.
  if (v.teamIds != null && (!Array.isArray(v.teamIds) || v.teamIds.length > 30 || v.teamIds.some((t: unknown) => !isInt(t) || !isRealTeam(t)))) return "teamIds must be MLB team ids";
  if (v.boxesFieldIds != null && (!Array.isArray(v.boxesFieldIds) || v.boxesFieldIds.length > 30 || v.boxesFieldIds.some((t: unknown) => !isInt(t) || t <= 0))) return "boxesFieldIds must be MLB team ids";
  const rounds = v.rounds != null ? roundsProblem(v.rounds) : null;
  if (rounds) return rounds;
  if (v.usesPerPlayer != null && !oneOf([1, 2], v.usesPerPlayer)) return "usesPerPlayer must be 1 or 2";
  if (v.pickAheadDays != null && (!isInt(v.pickAheadDays) || v.pickAheadDays < 1 || v.pickAheadDays > 14)) return "pickAheadDays must be 1-14";
  if (v.minGames != null && (!isInt(v.minGames) || v.minGames < 1 || v.minGames > 15)) return "minGames must be 1-15";
  if (v.mulligans != null && (!isInt(v.mulligans) || v.mulligans < 0 || v.mulligans > 10)) return "mulligans must be 0-10";
  if (v.autoPickDays != null && (!isInt(v.autoPickDays) || v.autoPickDays < 0 || v.autoPickDays > 60)) return "autoPickDays must be 0-60";
  if (v.alternates != null && typeof v.alternates !== "boolean") return "alternates must be boolean";
  if (v.maxPerTeam != null && (!isInt(v.maxPerTeam) || v.maxPerTeam < 1 || v.maxPerTeam > 30)) return "maxPerTeam must be 1-30";
  if (v.swapsAfterDS != null && (!isInt(v.swapsAfterDS) || v.swapsAfterDS < 0 || v.swapsAfterDS > 10)) return "swapsAfterDS must be 0-10";
  if (v.boxesStandIn != null && typeof v.boxesStandIn !== "boolean") return "boxesStandIn must be true or false";
  if (v.boxes != null) {
    if (!Array.isArray(v.boxes) || v.boxes.length > 14) return "boxes must be a list of at most 14";
    const ids = new Set<string>();
    for (const box of v.boxes as unknown[]) {
      const id = fieldAt(box, "id");
      if (!box || typeof id !== "string" || !id || id.length > 12) return "each box needs an id (<=12 chars)";
      const b = box as SettingsSection;
      if (ids.has(id)) return `duplicate box id ${id}`;
      ids.add(id);
      if (typeof b.label !== "string" || b.label.length > 40) return `box ${id} needs a label (<=40 chars)`;
      if (!oneOf(["H", "P"], b.slot)) return `box ${id} slot must be H or P`;
      if (!Array.isArray(b.playerIds) || b.playerIds.length < 2 || b.playerIds.length > 30) return `box ${id} needs 2-30 players`;
      if (new Set(b.playerIds).size !== b.playerIds.length) return `box ${id} lists a player twice`;
    }
  }
  if (v.bracket != null) {
    if (typeof v.bracket !== "object") return "bracket must be an object";
    const bracket = v.bracket as SettingsSection;
    if (bracket.enabled != null && typeof bracket.enabled !== "boolean") return "bracket.enabled must be boolean";
    if (bracket.points != null && !isMultipliers(bracket.points)) return "bracket.points must map rounds to 0-10";
  }
  if (v.h2h != null) {
    if (typeof v.h2h !== "object") return "h2h must be an object";
    const h2h = v.h2h as SettingsSection;
    if (h2h.enabled != null && typeof h2h.enabled !== "boolean") return "h2h.enabled must be boolean";
    if (h2h.endDate != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(h2h.endDate))) return "h2h.endDate must be YYYY-MM-DD";
  }
  if (v.rosterSlots != null) {
    const bad = validateRosterSlots(v.rosterSlots);
    if (bad) return bad;
  }
  if (v.positionLimits != null) {
    if (typeof v.positionLimits !== "object") return "positionLimits must be an object";
    const limits = v.positionLimits as SettingsSection;
    for (const k of ["maxPitchers", "maxHitters"]) {
      const x = limits[k];
      if (x != null && (!isInt(x) || x < 0 || x > 40)) return `positionLimits.${k} must be 0-40`;
    }
  }
  if (v.promo != null) {
    if (typeof v.promo !== "object") return "promo must be an object";
    const promo = v.promo as SettingsSection;
    if (!isInt(promo.threshold) || promo.threshold < 1 || promo.threshold > 100000) return "promo.threshold must be 1-100000";
    if (typeof promo.prizeText !== "string" || promo.prizeText.length > 40) return "promo.prizeText must be <=40 chars";
  }
  return null;
}

export function validateMembershipSection(section: unknown): string | null {
  if (!section || typeof section !== "object") return "membership must be an object";
  const v = section as SettingsSection;
  if (v.openJoin != null && typeof v.openJoin !== "boolean") return "openJoin must be boolean";
  if (v.nudge != null && typeof v.nudge !== "boolean") return "nudge must be boolean";
  if (v.multiTeam != null && typeof v.multiTeam !== "boolean") return "multiTeam must be boolean";
  if (v.emailOff != null && typeof v.emailOff !== "boolean") return "emailOff must be boolean";
  if (v.maxMembers != null && (!isInt(v.maxMembers) || v.maxMembers < 2 || v.maxMembers > 100000)) return "maxMembers must be 2-100000";
  return null;
}

/**
 * The commissioner's game patch (fun settings PUT), cleaned: keys set through their own screens are dropped, and
 * a Playoff Draft league whose game will have no roster shape stores lineups "all". "starters" with
 * no seats scores like "all" anyway; storing it would flip scoring to starters-only the day a shape is added.
 */
export function normalizeGamePatch(kind: string | null | undefined, cur: unknown, patch: unknown): any {
  const game = { ...spreadOf(patch) };
  delete game.kind; delete game.boxes; delete game.boxesStandIn; delete game.boxesFieldIds; delete game.teamIds;
  if (kind === "playoff_draft") {
    const slots = game.rosterSlots !== undefined ? game.rosterSlots : fieldAt(cur, "rosterSlots");
    const lineups = game.lineups !== undefined ? game.lineups : fieldAt(cur, "lineups");
    if (lineups === "starters" && !hasSlots(slots as RosterSlots | null | undefined)) game.lineups = "all";
  }
  // A Long Ball league that stored the never-built weekly swap is healed to "none" on its next save.
  if (kind === "long_ball") {
    const moves = game.moves !== undefined ? game.moves : fieldAt(cur, "moves");
    if (moves === "weekly_swap") game.moves = longBallMoves({ moves });
  }
  return game;
}

/** L-S2: Long Ball has no in-season moves until the weekly swap ships, so only "none" is stored. */
export const LONG_BALL_MOVES_ERROR = "Long Ball rosters are set at the draft, so in-season moves must be none";
function longBallMovesProblem(moves: unknown): string | null {
  return moves != null && moves !== "none" ? LONG_BALL_MOVES_ERROR : null;
}

/** The game keys that change how a fun league scores. Locked once the season is closed (L-S4). */
export const SCORING_GAME_KEYS = ["weights", "hitterWeights", "pitcherWeights", "multipliers", "hrFloorFt", "longestBombBonus", "fallbackDistanceFt", "format", "categories", "lineups", "bracket"] as const;
export const SCORING_LOCKED_ERROR = "Scoring is locked once the season is closed, so the final standings stay the record.";

/**
 * The commissioner's cleaned game patch (after normalizeGamePatch), checked against the league as it stands: the
 * kind and state rules the section validator cannot see. A Long Ball league takes no new in-season moves (L-S2), and
 * a closed season (state offseason, after closeSeason) keeps its scoring so the standings match the frozen
 * champion (L-S4); a scoring key sent back unchanged is fine. Returns the refusal with its HTTP status, or null. Pure.
 */
export function gamePatchProblem(league: { kind: string | null | undefined; state: string | null | undefined }, cur: unknown, game: unknown): { status: number; error: string } | null {
  // A value already stored (an older league saved "open") echoed back is not a change, so the form still saves.
  if (league.kind === "long_ball" && fieldAt(game, "moves") !== fieldAt(cur, "moves")) { const mp = longBallMovesProblem(fieldAt(game, "moves")); if (mp) return { status: 400, error: mp }; }
  if (league.state === "offseason" && isFunKind(league.kind)) {
    // Compare with the stored game as normalizeGamePatch heals it, so the form echoing a healed value is not a change.
    const base: Record<string, unknown> = { ...spreadOf(cur), ...normalizeGamePatch(league.kind, cur, cur ?? {}) };
    for (const k of SCORING_GAME_KEYS) {
      const sent = fieldAt(game, k);
      if (sent !== undefined && stable(sent) !== stable(base[k])) return { status: 409, error: SCORING_LOCKED_ERROR };
    }
  }
  return null;
}

/**
 * Long Ball in-season moves as the engine reads them: the weekly swap was promised in the
 * settings and the rules copy but never built, so it is off until it ships for 2027. A league that saved
 * "weekly_swap" reads as "none" here; this is the one place that mapping lives.
 */
export function longBallMoves(game: { moves?: string | null } | null | undefined): LongBallGame["moves"] {
  const m = game?.moves;
  return m == null || m === "weekly_swap" ? "none" : (m as LongBallGame["moves"]);
}

/** Points multiplier for a ledger event's round (null round = regular season = 1). */
export function roundMultiplier(game: { multipliers?: Partial<Record<Round, number>> } | undefined, round: string | null | undefined): number {
  if (!round) return 1;
  const m = game?.multipliers?.[round as Round];
  return typeof m === "number" ? m : DEFAULT_MULTIPLIERS[round as Round] ?? 1;
}

/** The multiplier on a team-day row's points: the game's postseason round, never in a dynasty league (L23, from the team-day route). */
export function dayRowMultiplier(game: { multipliers?: Partial<Record<Round, number>> } | undefined, round: string | null | undefined, dynasty: boolean): number {
  return round && !dynasty ? roundMultiplier(game, round) : 1;
}

/** Hitter vs pitcher from a FanRanked positions array. Two-way players qualify for both. */
/**
 * Is this pitcher confirmed for his game? true = the listed probable; false = a starter who is not the
 * probable; null = no probable listed yet, or a reliever. Pure.
 */
export function pitcherConfirmed(positions: string[] | null | undefined, mlbamId: number | string | null | undefined, probable: number | null | undefined): boolean | null {
  if (probable == null) return null;
  if (mlbamId != null && probable === Number(mlbamId)) return true;
  const pos = (positions ?? []).map((p) => String(p).toUpperCase());
  return pos.includes("RP") ? null : false;
}

export function slotEligibility(positions: string[] | null | undefined): { H: boolean; P: boolean } {
  const pos = (positions ?? []).map((p) => String(p).toUpperCase());
  const P = pos.some((p) => p === "SP" || p === "RP" || p === "P");
  const H = pos.some((p) => p !== "SP" && p !== "RP" && p !== "P") || pos.length === 0;
  return { H, P };
}

/** A roto game needs at least two categories to rank. Null when the patch is fine. */
export const rotoCategoriesProblem = (game: { format?: unknown; categories?: unknown }): string | null =>
  (game.format === "roto" && Array.isArray(game.categories) && game.categories.length < 2 ? "Pick at least two categories." : null);

/**
 * May this player be on a Long Ball roster? Hitters only (two-way players qualify). The one rule behind the Long
 * Ball draft pool (playoffPool.ts hitterPool) and the commissioner's roster add (commish.ts, L-S5). Pure.
 */
export function isLongBallHitter(positions: string[] | null | undefined): boolean {
  const pos = positions ?? [];
  return slotEligibility(pos).H && !(slotEligibility(pos).P && !pos.some((x) => !["SP", "RP", "P"].includes(String(x).toUpperCase())));
}
