import { dynastyTradeRank } from "../rankValue";
import { upcomingSeasonYear } from "../constants/sports";
import type { BoardPlayer } from "./boards";
import { playerHorizon, type PlayerHorizon, type SevenYearDollars } from "./horizonValue";
import type { PoolPlayer } from "./types";

/**
 * Baseball dynasty mock pool (Mock Draft Machine Phase 2): MLB players and
 * prospects in one pool, with age, ETA, level and the prospect / first-year
 * flags, plus each player's rank on every board the blender can use. Pure:
 * the server loader (server/baseball/dynastyMockPool.ts) feeds it plain rows
 * from the consensus owner, the staff board, the draft class and FanRanked's
 * own ADP; the client turns the rows into the draft pool (boards.ts).
 *
 * Each row also carries its finished value horizon (horizonValue.ts), built
 * here from Frank's seven-year dollars when the server passes them. The raw
 * seven-year dollars never go on a row: they are admin-only.
 *
 *   startup   every ranked player (dynasty consensus, staff or ADP), MLB and
 *             minors together, capped at the best `limit` by any board.
 *   prospect  first-year player draft + prospect draft: prospects and the
 *             newest draft class only. Rostered players come off in the
 *             client when a synced league is applied (keepers locked).
 */

export type DynastyPoolKind = "startup" | "prospect";
export const DYNASTY_POOL_KINDS: readonly DynastyPoolKind[] = ["startup", "prospect"];

/** Pool caps: deep enough for a 15-team, 40-round startup (600 picks) and
 *  small enough that a finished draft fits the save route (400 KB body). */
export const DYNASTY_POOL_LIMIT: Record<DynastyPoolKind, number> = { startup: 800, prospect: 600 };

/** One player as the consensus owner reports him (getPlayersWithRankings
 *  for the pool's mode, plus the prospect flag fields). */
export interface DynastySourcePlayer {
  id: string;
  name: string;
  team: string | null;
  positions: string[];
  age: number | null;
  isProspect: boolean;
  prospectEta: string | null;
  level: string | null;
  /** Consensus rank in the pool's mode (dynasty for startup, prospects for prospect). */
  consensusRank: number | null;
  /** Dynasty consensus rank (the value engine's fallback rank). */
  dynastyRank: number | null;
  /** Season-long consensus rank (the one-year lens). */
  seasonLongRank: number | null;
  /** Best and worst rank among the expert lists in the pool's mode. */
  rankRange: { min: number; max: number } | null;
  /** How many expert lists rank him in the pool's mode. */
  modeSourceCount: number | null;
}

export interface DynastyPoolRow {
  id: string;
  name: string;
  team: string | null;
  positions: string[];
  age: number | null;
  prospect: boolean;
  /** First year expected in MLB, when a source says. */
  eta: number | null;
  level: string | null;
  /** In the newest first-year player draft class. */
  fypd: boolean;
  /** Raw rank on each board that ranks him (boards.ts re-ranks in the pool). */
  ranks: { consensus?: number; staff?: number; adp?: number };
  sourceRange: { min: number; max: number; count: number } | null;
  /** Season-long consensus rank (value horizon, year one). */
  redraftRank: number | null;
  /** Staff board first, dynasty consensus fallback (shared/rankValue). */
  dynastyValueRank: number | null;
  /** Dynasty expert consensus rank (consensus owner), the room's Expert
   *  Consensus column in both rooms. A prospect draft's `ranks.consensus` is
   *  the prospect lists' rank instead; this one stays on the dynasty scale
   *  so it reads beside FR Rank (`ranks.staff`). Optional only for pool
   *  bodies cached before Oct 7 2026. */
  expertRank?: number | null;
  /** Finished 1/3/5-season values + Dynasty Window seasons (null when the
   *  builder was given no horizon inputs). */
  horizon: PlayerHorizon | null;
}

export interface DynastyPoolInputs {
  kind: DynastyPoolKind;
  players: DynastySourcePlayer[];
  /** Staff dynasty board: playerId -> staff rank. */
  staff: Map<string, number>;
  /** Player ids in the newest first-year draft class. */
  fypdIds: Set<string>;
  /** FanRanked ADP for the pool's draft type when published. The pages load
   *  it themselves today (toBoardPlayers); a caller holding it may pass it so
   *  ADP-only players make the cut. */
  adp?: Map<string, number> | null;
  /** Records never offered (the pitcher half of a two-way player). */
  hiddenIds?: Set<string>;
  /** Value horizon inputs (server only): Frank's seven-year dollars by
   *  player id, the season the values start at, and the rank-to-dollars
   *  calibration (horizonValue.ts `rankDollarScaleFor`). */
  horizon?: { sevenYear: Map<string, SevenYearDollars>; firstSeason: number; rankDollarScale: number } | null;
  limit?: number;
}

/** True when a draft pool is a dynasty pool: only pools built from these rows carry `age` (the client's rowsToPool),
 *  so a redraft room renders, grades and reads the draft-day board exactly as before. In a dynasty pool `adp` is the
 *  chosen board's rank (boards.ts applyBoard), the recap's "vs Board" lens. */
export function isDynastyPool(pool: readonly Pick<PoolPlayer, "age">[]): boolean {
  return pool.some((p) => p.age != null);
}

/** The season a dynasty draft held on `date` is for: the next one from
 *  October on (frozen into `DraftConfig.dynastySeason` at start). The rule
 *  lives in shared/constants/sports.ts. */
export function draftSeason(date: Date): number {
  return upcomingSeasonYear("baseball", date);
}

/** "2027", "2027-28", "Late 2026" -> the first four-digit year, else null. */
export function parseEta(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = /(19|20)\d{2}/.exec(raw);
  return m ? Number(m[0]) : null;
}

function positive(n: number | null | undefined): number | undefined {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined;
}

/** A player's dynasty value rank: staff board first, dynasty consensus
 *  fallback (shared/rankValue.ts), ignoring non-positive ranks. */
export function dynastyValueRankOf(staffRank: number | null | undefined, dynastyRank: number | null | undefined): number | null {
  return dynastyTradeRank(positive(staffRank) ?? null, positive(dynastyRank) ?? null);
}

export function buildDynastyPoolRows(input: DynastyPoolInputs): DynastyPoolRow[] {
  const limit = input.limit ?? DYNASTY_POOL_LIMIT[input.kind];
  const rows: DynastyPoolRow[] = [];
  for (const p of input.players) {
    if (input.hiddenIds?.has(p.id)) continue;
    const fypd = input.fypdIds.has(p.id);
    if (input.kind === "prospect" && !p.isProspect && !fypd) continue;
    const ranks: DynastyPoolRow["ranks"] = {};
    const consensus = positive(p.consensusRank);
    const staff = positive(input.staff.get(p.id));
    const adp = positive(input.adp?.get(p.id));
    if (consensus != null) ranks.consensus = consensus;
    if (staff != null) ranks.staff = staff;
    if (adp != null) ranks.adp = adp;
    // A first-year draftee the lists have not caught up with still belongs
    // in a prospect draft; everyone else needs a board.
    if (consensus == null && staff == null && adp == null && !(input.kind === "prospect" && fypd)) continue;
    if (!p.positions.length) continue;
    const count = p.modeSourceCount ?? 0;
    const prospect = p.isProspect;
    const eta = parseEta(p.prospectEta);
    const dynastyValueRank = dynastyValueRankOf(staff, p.dynastyRank);
    const h = input.horizon;
    rows.push({
      id: p.id,
      name: p.name,
      team: p.team,
      positions: p.positions,
      age: p.age != null && p.age > 0 ? Math.round(p.age * 10) / 10 : null,
      prospect,
      eta,
      level: p.level ?? null,
      fypd,
      ranks,
      sourceRange: p.rankRange && count >= 2 ? { min: p.rankRange.min, max: p.rankRange.max, count } : null,
      redraftRank: positive(p.seasonLongRank) ?? null,
      dynastyValueRank,
      expertRank: positive(p.dynastyRank) ?? null,
      horizon: h ? playerHorizon({ prospect, eta, dynastyValueRank }, h.sevenYear.get(p.id), h.firstSeason, h.rankDollarScale) : null,
    });
  }
  // Keep the best `limit` by any board (unranked draftees last, by name).
  const best = (r: DynastyPoolRow) => Math.min(r.ranks.consensus ?? Infinity, r.ranks.staff ?? Infinity, r.ranks.adp ?? Infinity);
  rows.sort((a, b) => best(a) - best(b) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return rows.slice(0, limit);
}

/** Rows -> blender input. The client adds the boards it loads itself: My
 *  Rankings (signed in) and FanRanked's Dynasty ADP (only when published). */
export function toBoardPlayers(
  rows: DynastyPoolRow[],
  extra: { mine?: Map<string, number> | null; adp?: Map<string, number> | null } = {},
): BoardPlayer[] {
  return rows.map((r) => {
    const ranks: BoardPlayer["ranks"] = { ...r.ranks };
    const mine = positive(extra.mine?.get(r.id));
    const adp = positive(extra.adp?.get(r.id));
    if (mine != null) ranks.mine = mine;
    if (adp != null) ranks.adp = adp;
    return { id: r.id, ranks, sourceRange: r.sourceRange };
  });
}
