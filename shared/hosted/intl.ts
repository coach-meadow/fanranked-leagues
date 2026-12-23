/**
 * International prospects (dynasty build plan 5.4): the overseas watch
 * board's shape and validation. A league tracks NPB, KBO and CPBL players
 * before they post; once FanRanked has the player the row links to him and
 * he is a flagged prospect for the minors slot.
 */
import { nameKey } from "./offlineDraft";

export const INTL_ORIGINS = ["NPB", "KBO", "CPBL", "other"] as const;
export type IntlOrigin = typeof INTL_ORIGINS[number];
export const INTL_ORIGIN_LABELS: Record<IntlOrigin, string> = { NPB: "NPB (Japan)", KBO: "KBO (Korea)", CPBL: "CPBL (Taiwan)", other: "Other" };

export interface IntlEntryInput { name: string; origin: IntlOrigin; club?: string | null; positions?: string[]; age?: number | null; postingYear?: number | null; note?: string | null }

export function validateIntlEntry(v: any): string | null {
  if (v == null || typeof v !== "object") return "entry must be an object";
  if (typeof v.name !== "string" || v.name.trim().length < 2 || v.name.trim().length > 120) return "name must be 2 to 120 characters";
  if (v.origin != null && !(INTL_ORIGINS as readonly string[]).includes(v.origin)) return "origin must be NPB, KBO, CPBL or other";
  if (v.club != null && (typeof v.club !== "string" || v.club.length > 80)) return "club must be at most 80 characters";
  if (v.positions != null && (!Array.isArray(v.positions) || v.positions.length > 6 || v.positions.some((p: any) => typeof p !== "string" || p.length > 4))) return "positions must be a short list";
  if (v.age != null && !(Number.isInteger(v.age) && v.age >= 15 && v.age <= 50)) return "age must be 15 to 50";
  if (v.postingYear != null && !(Number.isInteger(v.postingYear) && v.postingYear >= 2020 && v.postingYear <= 2040)) return "posting year must be 2020 to 2040";
  if (v.note != null && (typeof v.note !== "string" || v.note.length > 280)) return "note must be at most 280 characters";
  return null;
}

export function normalizeIntlEntry(v: any): IntlEntryInput {
  return {
    name: String(v.name).trim(),
    origin: (INTL_ORIGINS as readonly string[]).includes(v.origin) ? v.origin : "NPB",
    club: v.club ? String(v.club).trim() : null,
    positions: Array.isArray(v.positions) ? v.positions.map((p: any) => String(p).toUpperCase().trim()).filter(Boolean) : [],
    age: v.age != null ? Number(v.age) : null,
    postingYear: v.postingYear != null ? Number(v.postingYear) : null,
    note: v.note ? String(v.note).trim() : null,
  };
}

/** Match an overseas name to a database player by loose name. */
export function matchIntlName(name: string, candidates: { id: string; name: string }[]): { id: string; name: string } | null {
  const key = nameKey(name);
  const hits = candidates.filter((c) => nameKey(c.name) === key);
  return hits.length === 1 ? hits[0] : null;
}

// ── The board as the Players tab prints it (moved from client IntlBoard.tsx, Nov 14 2026, so the app prints the same) ──

/** One board row's facts: the overseas entry, and the FanRanked player once it links. */
export interface IntlBoardRow { name: string; club: string | null; positions: string[]; age: number | null; postingYear: number | null; note: string | null; playerId: string | null; player: { name: string; team: string; positions: string[] } | null; rosteredBy: string | null }

export const INTL_TITLE = "Overseas Watch";
/** The board before migration 0069. */
export const INTL_OFF_NOTE = "The overseas board starts once the database is updated.";
/** The line under the board. */
export const INTL_NOTE = "A linked player counts as a prospect for the minors slot. Add him from the Players tab once he is on an MLB club.";
export const INTL_AVAILABLE = "Available · Flagged Prospect";

/** An empty board; the commissioner also reads how to fill it. */
export function intlEmptyNote(isCommissioner: boolean): string {
  return `No overseas players on the board yet.${isCommissioner ? " Add the NPB and KBO names your league is watching; they link on their own once they post." : ""}`;
}

/** The name a row shows: the linked player's, else the entry's. */
export const intlName = (r: IntlBoardRow): string => r.player?.name ?? r.name;

/** The positions a row shows: the linked player's, else the board's. */
export const intlPositions = (r: Pick<IntlBoardRow, "player" | "positions">): string[] => (r.player?.positions?.length ? r.player.positions : r.positions);

/** The line under the name: positions, club, age, posting year, note. */
export function intlLine(r: IntlBoardRow): string {
  return `${intlPositions(r).join(", ")}${r.club ? ` · ${r.club}` : ""}${r.age ? ` · ${r.age}` : ""}${r.postingYear ? ` · posts ${r.postingYear}` : ""}${r.note ? ` · ${r.note}` : ""}`;
}

/** Where he stands here: on a team (its name), available as a flagged prospect, or still overseas. */
export type IntlStatus = "rostered" | "available" | "overseas";
export function intlStatus(r: Pick<IntlBoardRow, "playerId" | "rosteredBy">): IntlStatus {
  return r.playerId ? (r.rosteredBy ? "rostered" : "available") : "overseas";
}
export function intlStatusLabel(r: Pick<IntlBoardRow, "playerId" | "rosteredBy">, teamName: (id: string) => string | null): string {
  const s = intlStatus(r);
  return s === "rostered" ? teamName(r.rosteredBy!) ?? "Rostered" : s === "available" ? INTL_AVAILABLE : "Overseas";
}
