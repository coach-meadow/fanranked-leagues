import type { PoolPlayer } from "@shared/mockDraft/types";

/**
 * Room display helpers for baseball dynasty pools (Mock Draft Machine Phase
 * 2). Only pools built by the dynasty loader carry `age`, so a redraft room
 * renders exactly as before.
 */

type DynastyFields = Pick<PoolPlayer, "age" | "eta" | "level" | "fypd" | "prospect">;

/** True when the pool carries the dynasty fields (the room then shows the age
 *  line and the dynasty filters). The rule lives in shared (the draft-day board reads it too). */
export { isDynastyPool } from "@shared/mockDraft/dynastyPool";

/** "Age 21.3 · AA · ETA 2027 · First-Year". Empty when nothing is known. */
export function dynastyMeta(p: DynastyFields): string {
  const parts: string[] = [];
  // To the tenth, as the pool carries it: "Age 26.4".
  if (p.age != null) parts.push(`Age ${p.age.toFixed(1)}`);
  if (p.prospect && p.level && p.level !== "MLB") parts.push(p.level);
  if (p.prospect && p.eta != null) parts.push(`ETA ${p.eta}`);
  if (p.fypd) parts.push("First-Year");
  return parts.join(" · ");
}

/** Age chips: off, 25 and under, 23 and under. */
export const AGE_LIMITS = [25, 23] as const;
export type AgeLimit = (typeof AGE_LIMITS)[number] | null;

export function ageChipLabel(limit: Exclude<AgeLimit, null>): string {
  return `${limit} and Under`;
}

/** Prospects Only + the age chip. A player with no age never passes an age
 *  limit (the limit is a promise about who shows). */
export function passesDynastyFilter(p: DynastyFields, onlyProspects: boolean, maxAge: AgeLimit): boolean {
  if (onlyProspects && !p.prospect) return false;
  if (maxAge != null && (p.age == null || Math.floor(p.age) > maxAge)) return false;
  return true;
}

/** Value-horizon sort chips (shared/mockDraft/horizon.ts). */
export const HORIZON_CHIP_LABEL: Record<1 | 3 | 5, string> = {
  1: "1-Year Value",
  3: "3-Year Value",
  5: "5-Year Value",
};

/**
 * The room's rank columns in a dynasty pool: FR Rank (the
 * FanRanked staff dynasty board, the number /dynasty-rankings shows) and
 * Expert Consensus, in place of ADP. Dynasty rooms carry no ADP; the bots
 * draft off the chosen board, which orders the list.
 */
export const DYNASTY_RANK_HEADERS = { fr: "FR Rank", consensus: "Expert Consensus" } as const;

/** A rank cell: the number, or "-" when the board does not rank him. */
export function rankCell(rank: number | null | undefined): string {
  return rank != null ? String(rank) : "-";
}

/** What the grader's first lens is called: the room's ADP in redraft, the
 *  chosen board in a dynasty room (its `adp` field holds the board rank). */
export function priceLensLabel(dynasty: boolean): "ADP" | "the board" {
  return dynasty ? "the board" : "ADP";
}
