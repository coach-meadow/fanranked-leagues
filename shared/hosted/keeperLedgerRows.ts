/**
 * The keeper ledger as rows (migration 0134, Nov 16 2026): pure rules for which row a rostered player reads, which
 * rows stop being his, and what a player's past stints carry into a new one. server/hosted/keeperLedger.ts loads the
 * rows and writes them; the cost rules (keeperCost.ts) see one LedgerEntry per rostered player as before.
 *
 * A row is one stint: a league, a team (a team never holds two copies of one player, so the team names the copy) and
 * a player. It is active while that copy is rostered. The entry follows the player through trades, as the jsonb
 * entry did: a traded player reads the active row his old team left until the next write moves it to his new team.
 */
import type { LedgerEntry } from "./keeperCost";
import { numOrNull } from "./jsonRead";

export interface LedgerRow {
  id: string;
  /** The team holding this copy when the row was last written; null for an entry copied with no team holding him. */
  franchiseId: string | null;
  playerId: string;
  entry: LedgerEntry;
  active: boolean;
  /** When the player left (active false). */
  leftAt: string | null;
}

/** Who holds each player now: player id to the teams rostering a copy. */
export type Holders = Map<string, Set<string>>;

export function holdersOf(rosters: readonly { playerId: string; franchiseId: string }[]): Holders {
  const out: Holders = new Map();
  for (const r of rosters) {
    const pid = String(r.playerId);
    if (!out.has(pid)) out.set(pid, new Set());
    out.get(pid)!.add(String(r.franchiseId));
  }
  return out;
}

/**
 * The active row a rostered copy reads: his team's own row first; else, with one active row for the player, that
 * row (the entry followed him through a trade, or it was copied before a team was known); else the one row whose
 * team no longer holds him (a Copies league trade). Null when nothing fits.
 */
export function activeRowFor(rows: readonly LedgerRow[], playerId: string, franchiseId: string | null | undefined, holders?: Holders): LedgerRow | null {
  const act = rows.filter((r) => r.active && r.playerId === playerId);
  if (!act.length) return null;
  if (franchiseId) {
    const mine = act.find((r) => r.franchiseId === franchiseId);
    if (mine) return mine;
  }
  if (act.length === 1) return act[0];
  if (!franchiseId) return null;
  const held = holders?.get(playerId) ?? new Set<string>();
  // A row of a team that still holds its own copy is that team's; the rest are free to follow a traded copy.
  const free = act.filter((r) => r.franchiseId == null || (r.franchiseId !== franchiseId && !held.has(r.franchiseId)));
  return free.length === 1 ? free[0] : null;
}

/**
 * Seasons kept in all before this stint: the newest row for the player in this league, active or past. Each stint starts from the one before, so
 * the newest row carries the total. In a Copies league (perCopy) only this team's rows count.
 */
export function pastKeptTotal(rows: readonly LedgerRow[], playerId: string, franchiseId: string | null | undefined, perCopy: boolean): number {
  const newest = newestRowFor(rows, playerId, perCopy ? franchiseId : null);
  return newest ? Math.max(0, Number(newest.entry.keptTotal) || 0) : 0;
}

/** A player's newest row in the league, active or past (his latest stint); with `franchiseId`, only that team's rows and team-less ones. */
export function newestRowFor(rows: readonly LedgerRow[], playerId: string, franchiseId?: string | null): LedgerRow | null {
  let newest: LedgerRow | null = null;
  for (const r of rows) {
    if (r.playerId !== playerId) continue;
    if (franchiseId && r.franchiseId != null && r.franchiseId !== franchiseId) continue;
    if (!newest || Date.parse(r.entry.at) >= Date.parse(newest.entry.at)) newest = r;
  }
  return newest;
}

/** The ids of active rows no rostered copy reads any more (the player left, or his copy went to a team with its own row). */
export function orphanedRows(rows: readonly LedgerRow[], holders: Holders): string[] {
  const read = new Set<string>();
  for (const [pid, teams] of holders) for (const fid of teams) { const r = activeRowFor(rows, pid, fid, holders); if (r) read.add(r.id); }
  return rows.filter((r) => r.active && !read.has(r.id)).map((r) => r.id);
}

/** The active entries keyed by player id, the jsonb ledger's shape (a sandbox copy, the old readers). One per player. */
export function ledgerOfRows(rows: readonly LedgerRow[]): Record<string, LedgerEntry> {
  const out: Record<string, LedgerEntry> = {};
  for (const r of rows) if (r.active && !out[r.playerId]) out[r.playerId] = r.entry;
  return out;
}

const VIAS: readonly LedgerEntry["via"][] = ["draft", "keeper", "waiver", "fa", "import", "commissioner"];
const SOURCES: readonly LedgerEntry["source"][] = ["draft", "lock", "import", "commissioner", "pickup"];
const intOr = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : d);

/** An entry from the old jsonb made whole for the table (an older or hand-made entry may lack a field). */
export function normalizeLedgerEntry(raw: any, season: number, nowIso: string): LedgerEntry {
  const at = typeof raw?.at === "string" && Number.isFinite(Date.parse(raw.at)) ? new Date(raw.at).toISOString() : nowIso;
  const kept = intOr(raw?.kept, 0);
  return {
    via: VIAS.includes(raw?.via) ? raw.via : "import",
    round: numOrNull(raw?.round) != null && Number(raw.round) >= 1 ? Math.round(Number(raw.round)) : null,
    season: Number.isInteger(Number(raw?.season)) && Number(raw.season) > 1900 ? Number(raw.season) : season,
    kept, keptTotal: Math.max(kept, intOr(raw?.keptTotal, kept)),
    lockedRound: numOrNull(raw?.lockedRound) != null ? Math.round(Number(raw.lockedRound)) : null,
    at, source: SOURCES.includes(raw?.source) ? raw.source : "import",
    price: numOrNull(raw?.price), lockedPrice: numOrNull(raw?.lockedPrice),
  };
}
