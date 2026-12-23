/**
 * How the trade page's consequence blocks read (trade engine plan 3.1, 3.2): Roster Fit, Lineup After This Deal,
 * Cap Room After This Deal and Category Standings After This Deal. server/hosted/tradePage.ts computes the blocks;
 * this module holds the rules that turn a block's numbers into what a reader sees: what a deal fills and opens at a
 * position, who enters and leaves a lineup, whether a team lands under the cap, and whether a category place moves.
 * The app's trade detail and preview (server/mobile/appTradePageViews.ts) read those blocks. The website's trade page
 * (client/src/pages/hosted/fun/TradePage.tsx) shows facts only since the trade flow respec and uses the salary facts at the end of this file. Pure.
 */

import { andList } from "../words";

/** The block titles, as the app heads them. */
export const TRADE_BLOCK_TITLES = {
  roster: "Roster Fit",
  lineup: "Lineup After This Deal",
  cap: "Cap Room After This Deal",
  categories: "Category Standings After This Deal",
} as const;

export interface FitSide { needs: string[]; extras: string[] }
export interface FitRow { franchiseId: string; before: FitSide; after: FitSide }

/** A team's starters after the deal: "short at C, SS" or "starters covered", and "; extra OF" for a surplus. */
export function fitNeedsText(after: FitSide): string {
  return `${after.needs.length ? `short at ${after.needs.join(", ")}` : "starters covered"}${after.extras.length ? `; extra ${after.extras.join(", ")}` : ""}`;
}

/** What the deal changes at the team's thin spots: "fills C; opens SS". Empty when nothing changes. */
export function fitChange(r: { before: FitSide; after: FitSide }): string {
  const filled = r.before.needs.filter((n) => !r.after.needs.includes(n));
  const opened = r.after.needs.filter((n) => !r.before.needs.includes(n));
  return [filled.length ? `fills ${filled.join(", ")}` : null, opened.length ? `opens ${opened.join(", ")}` : null].filter(Boolean).join("; ");
}

export interface LineupMove { playerId: string; name: string; slot: string }
export interface LineupRow { franchiseId: string; enters: LineupMove[]; leaves: LineupMove[] }

/** Who the deal puts in the team's starting lineup: "Juan Soto starts at OF". Empty with nobody. */
export const lineupEnters = (r: LineupRow): string => r.enters.map((p) => `${p.name} starts at ${p.slot}`).join(", ");
/** Who it takes out: "Aaron Judge leaves OF". Empty with nobody. */
export const lineupLeaves = (r: LineupRow): string => r.leaves.map((p) => `${p.name} leaves ${p.slot}`).join(", ");
/** No team's starting lineup moves. */
export const lineupUnchanged = (rows: readonly LineupRow[]): boolean => rows.every((r) => !r.enters.length && !r.leaves.length);
export const LINEUP_UNCHANGED = "No starting lineup changes.";

/** A team's Roster Fit line as the trade page reads it: "Rally Boys: short at C; extra OF (fills SS)". */
export function fitLine(r: FitRow, name: string): string {
  const change = fitChange(r);
  return `${name}: ${fitNeedsText(r.after)}${change ? ` (${change})` : ""}`;
}
/** A team's lineup line as the trade page reads it: "Rally Boys: Juan Soto starts at OF; Aaron Judge leaves OF", or ": no change". */
export function lineupLine(r: LineupRow, name: string): string {
  const enters = lineupEnters(r), leaves = lineupLeaves(r);
  return `${name}${enters ? `: ${enters}` : ""}${leaves ? `${enters ? "; " : ": "}${leaves}` : ""}${!enters && !leaves ? ": no change" : ""}`;
}

/** A team over the cap after the deal: the trade page prints its room in red. */
export const capShort = (room: number): boolean => room < 0;

export interface CategoryPlace { value: number | null; rank: number | null }
/** A category place after the deal against now: up (a better place), down, or the same (or not ranked). */
export function categoryMove(c: { before: CategoryPlace; after: CategoryPlace }): "up" | "down" | "same" {
  if (c.before.rank == null || c.after.rank == null) return "same";
  return c.after.rank < c.before.rank ? "up" : c.after.rank > c.before.rank ? "down" : "same";
}
/** The line under the category table, before the block's own note. */
export const CATEGORY_PLACES_NOTE = "Each team's place in the category, now and after the deal.";

// ── The trade flow's facts: salary in and out, no verdict ──

/** A deal asset as the facts read it (shared/hosted/trades.ts TradeDealAsset). */
export interface SalaryAsset { kind: string; label: string; contract?: { salary: number; years?: string | null } | null }

/** The salary these players carry, whole league dollars; null when none of them has a salary in this league. */
export function salaryOf(assets: readonly SalaryAsset[]): number | null {
  const paid = assets.filter((a) => a.kind === "player" && a.contract);
  return paid.length ? paid.reduce((s, a) => s + Number(a.contract!.salary || 0), 0) : null;
}

/** A player's last name as a fact line names him: "Reynolds", "Witt Jr.". */
export function lastNameOf(label: string): string {
  const w = label.trim().split(/\s+/);
  if (w.length > 2 && /^(jr\.?|sr\.?|ii|iii|iv)$/i.test(w[w.length - 1])) return `${w[w.length - 2]} ${w[w.length - 1]}`;
  return w[w.length - 1] ?? label;
}

/**
 * The line under a salary tile: who carries it and for how long. "Reynolds, final year"; "Both final year" for two
 * on the same term; "Reynolds and Aranda" otherwise; "Nobody" with no players.
 */
export function salaryNote(assets: readonly SalaryAsset[]): string {
  const players = assets.filter((a) => a.kind === "player");
  if (!players.length) return "No players";
  const years = players.map((p) => p.contract?.years ?? null);
  const same = years.every((y) => y && y === years[0]);
  if (players.length === 1) return years[0] ? `${lastNameOf(players[0].label)}, ${years[0].toLowerCase()}` : lastNameOf(players[0].label);
  if (same) return `${players.length === 2 ? "Both" : `All ${players.length}`} ${years[0]!.toLowerCase()}`;
  const names = players.map((p) => lastNameOf(p.label));
  return names.length <= 3 ? andList(names) : `${names.length} players`;
}

/** Cap room as a tile prints it: "-$9", "$31". */
export const capRoomText = (n: number, unit = "$"): string => `${n < 0 ? "−" : ""}${unit}${Math.abs(n)}`;
