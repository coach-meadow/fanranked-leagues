/**
 * Dynasty leagues on the Playoff Draft shell (dynasty build plan 2.7). The
 * Playoff Draft screens (day view, available board, slot moves) read a
 * `game` object off settings.game; a dynasty league keeps its rules in
 * settings.scoring / roster / waivers. This module presents a dynasty
 * league to those routes as if it were a game, and maps the two roster
 * slot vocabularies (dynasty: bench / il / il60 / minors; slots: BN / IR / IR60 / MiLB).
 */
import { poolMovesOf, withOverridePositions } from "@shared/hosted/commishOverrides";
import { SLOT_KEYS, isReserveSlot, normalizeCustomSlots, type CustomSlot, type RosterSlots, type SlotKey } from "@shared/hosted/rosterSlots";
import { DEFAULT_ROTO_CATS, DEFAULT_POINTS_WEIGHTS, isPointsFormat, scoringContext } from "@shared/hosted/scoringFormats";
import { ranksWithoutDollars, seasonWithValueLines, getValueLines } from "../frankValues";
import { leaguePlayerValues } from "../playerValues";
import { twoWayRule } from "../twoWay";
import { dynastyUniverse, buildDynastyBoard, type BoardPool, type DynastyBoardRow } from "./dynastyUniverse";
import { resolvePool } from "@shared/hosted/playerPool";

export function isDynasty(league: { kind?: string | null }): boolean {
  return !league.kind || league.kind === "dynasty";
}

/** Commissioner-defined starting slots (settings.roster.customSlots, Sep 26 2026), cleaned. Any league kind. */
export function customSlotsFor(league: { settings: any } | null | undefined): CustomSlot[] {
  return normalizeCustomSlots(league?.settings?.roster?.customSlots ?? league?.settings?.customSlots);
}

/**
 * Dynasty rosters move in season, in the offseason and in predraft after a rollover (#2216 opened waivers and
 * queued adds in those states server-side), so the add and drop buttons show then too. Null for the other
 * formats, which keep their in-season rule.
 */
export function dynastyMovesOpen(league: { kind?: string | null; state: string; settings?: any }): boolean | null {
  if (!isDynasty(league)) return null;
  // Predraft opens only after a rollover: a new league waiting on its startup draft has no rosters to move yet.
  if (league.state === "predraft") return !!league.settings?.history?.lastRollover;
  return ["in_season", "offseason"].includes(league.state);
}

/** settings.roster.slots keys (IL, IL60, MiLB, BN, C, ...) -> RosterSlots (IR, IR60, MiLB, BN, ...). DH is its own slot since Sep 26 2026. */
export function dynastySlots(settings: any): RosterSlots | null {
  const src: Record<string, number> = settings?.roster?.slots ?? {};
  const out: RosterSlots = {};
  let any = false;
  for (const [k, n] of Object.entries(src)) {
    const key = (k === "IL" ? "IR" : k === "IL60" ? "IR60" : k) as SlotKey;
    if (!(SLOT_KEYS as readonly string[]).includes(key)) continue;
    const v = Number(n) || 0;
    if (v <= 0) continue;
    out[key] = (out[key] ?? 0) + v; any = true;
  }
  return any ? out : null;
}

/** The game-shaped view of a dynasty league the fun routes read. */
export function gameFor(league: { kind?: string | null; settings: any }): any {
  if (!isDynasty(league)) return league.settings?.game ?? {};
  const s = league.settings ?? {};
  const format: string = s.scoring?.format ?? "roto_5x5";
  const points = isPointsFormat(format);
  const slots = dynastySlots(s);
  const customSlots = customSlotsFor(league);
  const rounds = slots ? Object.entries(slots).filter(([k]) => !isReserveSlot(k)).reduce((a, [, n]) => a + Number(n), 0) + customSlots.reduce((a, c) => a + c.count, 0) : 26;
  return {
    kind: "dynasty",
    format: points ? "points" : "roto",
    categories: s.scoring?.categories ?? DEFAULT_ROTO_CATS,
    weights: s.scoring?.weights ?? DEFAULT_POINTS_WEIGHTS,
    rosterSlots: slots,
    customSlots,
    rounds: Math.max(1, rounds),
    moves: "open",
    multipliers: { WC: 1, DS: 1, LCS: 1, WS: 1 },
  };
}

/** Dynasty roster slot -> fun slot vocabulary. */
export function toFunSlot(slot: string | null | undefined): string {
  if (slot === "il") return "IR";
  if (slot === "il60") return "IR60";
  if (slot === "minors") return "MiLB";
  if (slot === "bench" || !slot) return "auto";
  return slot;
}

/** Fun slot vocabulary -> dynasty roster slot. */
export function fromFunSlot(slot: string | null | undefined): string {
  if (slot === "IR") return "il";
  if (slot === "IR60") return "il60";
  if (slot === "MiLB") return "minors";
  if (slot === "auto" || !slot) return "bench";
  return slot;
}

export const VAL_KEY: Record<string, string> = {
  "1B": "singles", R: "runs", H: "hits", BB: "bb", HR: "hr", RBI: "rbi", SB: "sb", AVG: "avg", OBP: "obp", SLG: "slg", OPS: "ops", "2B": "doubles", "3B": "triples", HBP: "hbp", TB: "tb", K_B: "so",
  W: "wins", K_P: "so", K: "so", ERA: "era", WHIP: "whip", K9: "k9", HLD: "holds", SV: "saves", SVHD: "svhld", QS: "qs", IP: "ip", L: "losses", ER: "er",
  NSB: "nsb", CS_B: "cs",
};

/**
 * The whole MLB universe for a slot, ranked by Player Values under the
 * league's scoring, with season-to-date stats in the league's categories.
 */
/** The stats season the pool shows: the league's own once it has lines, else the last one that does. */
export async function dynastyPoolSeason(league: any): Promise<number> {
  return (await seasonWithValueLines(league.seasonYear)).season;
}

/**The board is the whole dynasty universe (dynastyUniverse.ts),
 * joined to the season's ungated actuals for display and to Player Values for
 * the rank and dollars. A player with no line or no price still gets a row.
 */
export async function dynastyAvailableRows(
  league: any, game: any, rosteredIds: string[], scope: "fa" | "all", slot: "H" | "P",
  opts: { pool?: BoardPool; onIl?: Set<string>; tagPools?: boolean } = {},
): Promise<DynastyBoardRow[]> {
  const season = await dynastyPoolSeason(league);
  const [universe, lines, values] = await Promise.all([
    dynastyUniverse(twoWayRule(league.settings)),
    getValueLines(season, "display", "season").catch(() => ({ hitters: [], pitchers: [] })),
    leaguePlayerValues(league),
  ]);
  const statRanks = values.size ? null : await ranksWithoutDollars(league, lines);
  return buildDynastyBoard({
    // The universe is shared by every league: a commissioner's override goes on a copy of the rows.
    universe: withOverridePositions(universe, league.settings, (p) => p.id), lines, values, statRanks, slot, scope, pool: opts.pool ?? "mlb", rostered: new Set(rosteredIds), onIl: opts.onIl,
    leaguePool: resolvePool(league.settings), poolMoves: poolMovesOf(league.settings),
    cats: (game.categories ?? []).map((c: string) => String(c).toUpperCase()), weights: game.weights ?? {},
    twoWay: twoWayRule(league.settings), ctx: scoringContext(league.settings), tagPools: opts.tagPools,
  });
}
