/**
 * Phone column presets for the Players tab (usability plan piece 4). A
 * phone fits a name and four numbers, so each slot starts with the four a
 * manager checks first, and a Columns sheet picks others. The choice is
 * kept per device and per slot.
 */
import { catsAfterLead, orderCats } from "@shared/hosted/categoryOrder";

export const DEFAULT_COLS: Record<"H" | "P", string[]> = { H: ["R", "HR", "RBI", "AVG"], P: ["W", "K_P", "ERA", "WHIP"] };
/** Two non-stat columns the sheet can add back on the phone. */
export const EXTRA_COLS = ["G", "next"] as const;

const KEY = (slot: string) => `fr_fun_players_cols:${slot}`;

export function defaultColumns(slot: "H" | "P", slotCats: string[]): string[] {
  const picked = DEFAULT_COLS[slot].filter((c) => slotCats.includes(c));
  return picked.length ? picked : slotCats.slice(0, 4);
}

export function readColumns(slot: "H" | "P"): string[] | null {
  try {
    const raw = localStorage.getItem(KEY(slot));
    const arr = raw ? JSON.parse(raw) : null;
    return Array.isArray(arr) && arr.every((x) => typeof x === "string") ? arr : null;
  } catch { return null; }
}

export function writeColumns(slot: "H" | "P", cols: string[] | null) {
  try { if (cols) localStorage.setItem(KEY(slot), JSON.stringify(cols)); else localStorage.removeItem(KEY(slot)); } catch { /* storage blocked */ }
}

/** The columns to show: the stored pick trimmed to what this league scores, else the slot default. Never empty. */
export function visibleColumns(slot: "H" | "P", slotCats: string[], stored: string[] | null): string[] {
  const allowed = new Set<string>([...slotCats, ...EXTRA_COLS]);
  const kept = (stored ?? []).filter((c) => allowed.has(c));
  return kept.length ? kept : defaultColumns(slot, slotCats);
}

/** Every column the sheet offers, in the order the table would show them. */
export function pickableColumns(slotCats: string[]): { key: string; label: string }[] {
  return [...slotCats.map((c) => ({ key: c, label: c === "K_P" ? "K" : c })), { key: "G", label: "G (Games)" }, { key: "next", label: "Next Game" }];
}

/** The numbers a phone row shows: the stored pick among those on offer, topped up from `first`, never more than `n`. */
export function pickedColumns(offered: string[], first: string[], stored: string[] | null, n = 4): string[] {
  const kept = (stored ?? []).filter((c) => offered.includes(c));
  return Array.from(new Set([...kept, ...first.filter((c) => offered.includes(c))])).slice(0, n);
}

export const gutterLabel = (claim: boolean) => (claim ? "Claim" : "Add");

/** The desktop board's lead cell: H/AB for hitters, IP for pitchers, a prospect's level in the Minors pool. */
export interface BoardLead { key: "lead"; sortKey: "IP" | "AB"; label: string }

/**
 * The Stats group's columns on the desktop Players board: the lead cell, then the league's categories for the side
 * in the one order (orderCats), fantasy points first where the board shows them. The lead's own stat never repeats (a
 * league that scores IP shows a pitcher's innings once, first), and the lead has a column key of its own, so no two
 * columns share a key. React keys the head, the colgroup and the cells by it: the IP lead and the IP category shared
 * one, and every Hitters to Pitchers switch left one more IP head behind (Dave Thomas Memorial League, Dec 9 2026).
 */
export function boardStatColumns(slotCats: readonly string[], slot: "H" | "P", opts: { minors?: boolean; points?: boolean } = {}): { lead: BoardLead; stats: string[] } {
  const pitcher = slot === "P";
  const lead: BoardLead = { key: "lead", sortKey: pitcher ? "IP" : "AB", label: opts.minors ? "Lvl" : pitcher ? "IP" : "H/AB" };
  // The lead shows innings unless it shows a prospect's level; then a league's IP category keeps its own column.
  const rest = slotCats.filter((c) => c !== "PTS");
  const cats = opts.minors ? orderCats(rest, slot) : catsAfterLead(rest, slot);
  return { lead, stats: Array.from(new Set([...(opts.points ? ["PTS"] : []), ...cats])) };
}
