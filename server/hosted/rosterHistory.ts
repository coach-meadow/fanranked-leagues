/**
 * Roster history (dynasty build plan 1.1, Sep 2 2026).
 *
 * hosted_rosters is the current roster. hosted_roster_history is the ledger
 * of stints: who held a player from which date until which date. Scoring
 * reads the ledger so that
 *   - an add counts from the day it takes effect,
 *   - a drop takes effect today (today's game no longer counts) but every
 *     game already played stays with the team that had him,
 *   - a trade hands the day to exactly one team: the receiver's stint opens the same date the giver's
 *     closes. A player whose game had started at the trade (locked) stays
 *     with the giver through today and joins the receiver tomorrow; any other
 *     player joins the receiver today. Day snapshots follow the same rule
 *     (dayLineups.lockedDayKeeps).
 * Every write path calls recordAcquire / recordRelease inside its own
 * transaction. Until migration 0062 is applied the ledger does not exist,
 * every call is a no-op, and rosterIntervals falls back to "the current
 * roster for the whole window", which is exactly today's behavior.
 */
import { and, eq, inArray, isNull, notInArray } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedRosters, hostedRosterHistory } from "@shared/schema";
import type { HostedDb } from "./core/db";
import { etDate } from "./scoring/statSync";
import { tableExists } from "./schemaProbe";
import { rosterRowsOf, rosteredOwnersOf } from "./rows";

export const HISTORY_TABLE = "hosted_roster_history";

// ── Effective dates (pure) ──────────────────────────────────────────────────

export const shiftIso = (iso: string, days: number) => new Date(Date.parse(iso + "T12:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
/** An add joins the team tomorrow (Eastern). */
export const effectiveAddDate = (nowMs = clockNow()) => shiftIso(etDate(nowMs), 1);
/** A drop leaves today (Eastern): today's game no longer counts. */
export const effectiveDropDate = (nowMs = clockNow()) => etDate(nowMs);

export interface Stint { playerId: string; from: string; to: string | null }
export type Intervals = Map<string, Stint[]>; // franchiseId -> stints

/** Pure: does a stint cover a game date? from inclusive, to exclusive. */
export function stintCovers(s: Stint, gameDate: string): boolean {
  return gameDate >= s.from && (s.to == null || gameDate < s.to);
}

/** Pure: the set of player ids a franchise held on a date. */
export function heldOn(stints: Stint[], gameDate: string): Set<string> {
  return new Set(stints.filter((s) => stintCovers(s, gameDate)).map((s) => s.playerId));
}

// ── Writes ──────────────────────────────────────────────────────────────────

export async function historyEnabled(db: HostedDb): Promise<boolean> {
  return tableExists(db, HISTORY_TABLE);
}

export async function recordAcquire(tx: HostedDb, row: { leagueId: string; franchiseId: string; playerId: string; via: string; on?: string; nowMs?: number }) {
  if (!(await historyEnabled(tx))) return;
  // A league whose ledger is still empty seeds every current row first; when the
  // seed already opened this player's stint there is nothing more to write.
  if (await seedIfEmpty(tx, row.leagueId)) {
    const [open] = await tx.select({ id: hostedRosterHistory.id }).from(hostedRosterHistory)
      .where(and(eq(hostedRosterHistory.leagueId, row.leagueId), eq(hostedRosterHistory.franchiseId, row.franchiseId), eq(hostedRosterHistory.playerId, row.playerId), isNull(hostedRosterHistory.releasedOn)))
      .limit(1);
    if (open) return;
  }
  const on = row.on ?? effectiveAddDate(row.nowMs);
  // Close any stale open stint for the same player first (defensive). Copies of each player:
  // another team that still holds him keeps its stint; with one copy nobody else holds him, as before.
  await closeStaleStints(tx, row.leagueId, row.playerId, on, row.franchiseId);
  await tx.insert(hostedRosterHistory).values({ leagueId: row.leagueId, franchiseId: row.franchiseId, playerId: row.playerId, acquiredOn: on, via: row.via.slice(0, 16) });
}

/** An undone draft pick never happened: its open draft stint is removed rather than closed. */
export async function forgetDraftStint(tx: HostedDb, row: { leagueId: string; franchiseId: string; playerId: string }) {
  if (!(await historyEnabled(tx))) return;
  await tx.delete(hostedRosterHistory).where(and(eq(hostedRosterHistory.leagueId, row.leagueId), eq(hostedRosterHistory.franchiseId, row.franchiseId), eq(hostedRosterHistory.playerId, row.playerId), eq(hostedRosterHistory.via, "draft"), isNull(hostedRosterHistory.releasedOn)));
}

export async function recordRelease(tx: HostedDb, row: { leagueId: string; playerId: string; on?: string; nowMs?: number }) {
  if (!(await historyEnabled(tx))) return;
  await seedIfEmpty(tx, row.leagueId);
  const on = row.on ?? effectiveDropDate(row.nowMs);
  // Every caller deletes (or moves) the roster row first, so the teams still holding him are the other copies.
  await closeStaleStints(tx, row.leagueId, row.playerId, on, null);
}

/**
 * Close the open stints for a player except those of teams that still hold him (copies of each player,
 * Sep 26 2026). With one copy the only holder is the acquiring team, if any, so every open stint closes.
 */
async function closeStaleStints(tx: HostedDb, leagueId: string, playerId: string, on: string, acquiringFranchiseId: string | null) {
  const holders: string[] = (await tx.select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.playerId, playerId))))
    .map((r) => String(r.franchiseId)).filter((f: string) => f !== acquiringFranchiseId);
  await tx.update(hostedRosterHistory).set({ releasedOn: on })
    .where(and(eq(hostedRosterHistory.leagueId, leagueId), eq(hostedRosterHistory.playerId, playerId), isNull(hostedRosterHistory.releasedOn),
      ...(holders.length ? [notInArray(hostedRosterHistory.franchiseId, holders)] : [])));
}

/**
 * Pure: the date a trade moves a player (A4, Oct 12 2026), the giver's stint closing and the receiver's opening on
 * the same day so the trade day belongs to one team. Locked (his game today has started): tomorrow, the giver keeps
 * today. Otherwise today, the receiver has today.
 */
export function transferDate(nowMs: number, locked: boolean): string {
  return locked ? effectiveAddDate(nowMs) : effectiveDropDate(nowMs);
}

/** A trade: the giver's stint closes and the receiver's opens on transferDate. */
export async function recordTransfer(tx: HostedDb, row: { leagueId: string; playerId: string; toFranchiseId: string; nowMs?: number; locked?: boolean }) {
  if (!(await historyEnabled(tx))) return;
  const on = transferDate(row.nowMs ?? clockNow(), !!row.locked);
  await recordRelease(tx, { leagueId: row.leagueId, playerId: row.playerId, on });
  await tx.insert(hostedRosterHistory).values({ leagueId: row.leagueId, franchiseId: row.toFranchiseId, playerId: row.playerId, acquiredOn: on, via: "trade" });
}

/** Close every open stint (draft reset, league delete). */
export async function closeAll(tx: HostedDb, leagueId: string, on?: string) {
  if (!(await historyEnabled(tx))) return;
  await tx.update(hostedRosterHistory).set({ releasedOn: on ?? effectiveDropDate() })
    .where(and(eq(hostedRosterHistory.leagueId, leagueId), isNull(hostedRosterHistory.releasedOn)));
}

/**
 * First look at a league after the migration lands: open a stint for every
 * current roster row, dated from hosted_rosters.acquired_at (the draft fill
 * or the add), so history starts without a manual backfill.
 */
export async function seedIfEmpty(db: HostedDb, leagueId: string) {
  return (await seedMissingStints(db, leagueId)) > 0;
}

/**
 * Open a stint for every roster row that has none (SCV acceptance, Sep 3 2026):
 * an imported league whose ledger already held one add, or any league that
 * predates the migration, fills in from hosted_rosters.acquired_at. Idempotent.
 */
export async function seedMissingStints(db: HostedDb, leagueId: string): Promise<number> {
  if (!(await historyEnabled(db))) return 0;
  const rows = await rosterRowsOf(db, leagueId);
  if (rows.length === 0) return 0;
  const open = await db.select({ franchiseId: hostedRosterHistory.franchiseId, playerId: hostedRosterHistory.playerId })
    .from(hostedRosterHistory).where(and(eq(hostedRosterHistory.leagueId, leagueId), isNull(hostedRosterHistory.releasedOn)));
  const has = new Set(open.map((o) => `${o.franchiseId}:${o.playerId}`));
  const missing = rows.filter((r) => !has.has(`${r.franchiseId}:${r.playerId}`));
  if (missing.length === 0) return 0;
  await db.insert(hostedRosterHistory).values(missing.map((r) => ({
    leagueId, franchiseId: r.franchiseId, playerId: r.playerId,
    acquiredOn: etDate(new Date(r.acquiredAt).getTime()), via: String(r.acquiredVia ?? "draft").slice(0, 16),
  })));
  return missing.length;
}

// ── Reads ───────────────────────────────────────────────────────────────────

/**
 * Stints per franchise overlapping [from, to]. Falls back to the current
 * roster over the whole window when the ledger is absent.
 */
export async function rosterIntervals(db: HostedDb, leagueId: string, from: string, to: string): Promise<Intervals> {
  const out: Intervals = new Map();
  if (await historyEnabled(db)) {
    await seedIfEmpty(db, leagueId);
    const rows = await db.select().from(hostedRosterHistory).where(eq(hostedRosterHistory.leagueId, leagueId));
    for (const r of rows) {
      const s: Stint = { playerId: r.playerId, from: String(r.acquiredOn).slice(0, 10), to: r.releasedOn ? String(r.releasedOn).slice(0, 10) : null };
      if (s.to != null && s.to <= from) continue;
      if (s.from > to) continue;
      const list = out.get(r.franchiseId) ?? [];
      list.push(s); out.set(r.franchiseId, list);
    }
    return out;
  }
  const rows = await rosteredOwnersOf(db, leagueId);
  for (const r of rows) {
    const list = out.get(r.franchiseId) ?? [];
    list.push({ playerId: r.playerId, from: from, to: null }); out.set(r.franchiseId, list);
  }
  return out;
}

/** Player ids rostered by anyone on a date (for "as of" views). */
export async function rosteredOn(db: HostedDb, leagueId: string, gameDate: string, franchiseIds?: string[]): Promise<Map<string, string>> {
  const iv = await rosterIntervals(db, leagueId, gameDate, gameDate);
  const out = new Map<string, string>(); // playerId -> franchiseId
  for (const [fid, stints] of iv) {
    if (franchiseIds && !franchiseIds.includes(fid)) continue;
    for (const p of heldOn(stints, gameDate)) out.set(p, fid);
  }
  return out;
}


// ── Weekly-lineup scoring on closed days (retro moves follow-up, Sep 26 2026) ──
// A league that scores the week from one lineup (the W<week> lineup, or the
// roster when none is set) instead of day snapshots used to count the current
// roster for every day of the week, so a retroactive add, drop or move changed
// the roster history but not the score. On closed days the ledger now bounds
// who counts: a player counts only on days he belonged to the team, and a
// player who left the team counts on the days he was still on it.

export interface LedgerStint { playerId: string; from: string; to: string | null; via: string }

/** Stints whose start only marks when the league began tracking him (the draft fill, an import), not when he joined. */
const OPEN_START_VIA = new Set(["draft", "import"]);

/**
 * Pure: whether the stints say the team held a player on a day. A stint covers its days; one begun by the draft fill
 * or an import also covers the days before it (the ledger began tracking him then, he did not join then). Null when
 * the player has no stint here at all (a ledger gap), so each caller says what a gap means. Shared by the weekly
 * lineup bound below and the Team Log's days on the team (lineupLog.ts).
 */
export function stintHolder(stints: readonly LedgerStint[]): (playerId: string, day: string) => boolean | null {
  const byPlayer = new Map<string, LedgerStint[]>();
  for (const s of stints) (byPlayer.get(s.playerId) ?? byPlayer.set(s.playerId, []).get(s.playerId)!).push(s);
  for (const list of byPlayer.values()) list.sort((a, b) => a.from.localeCompare(b.from));
  const covers = (s: LedgerStint, d: string) => d >= s.from && (s.to == null || d < s.to);
  return (p, d) => {
    const list = byPlayer.get(p);
    if (!list || list.length === 0) return null;
    if (list.some((s) => covers(s, d))) return true;
    return d < list[0].from && OPEN_START_VIA.has(list[0].via);
  };
}

/**
 * Pure: the players who count for a team on each day of a window.
 *  - `base` is the week's scoring players (the W lineup's scoring slots, or the active roster);
 *  - `rosterIds` is everyone on the team's roster now;
 *  - `hasWeekLineup` means base came from a set W lineup, so a player gone from the roster counts only if it seats him.
 * Days on or after `today` keep base. A player with no stint for the team is never bounded (a ledger gap).
 * Returns null when every day equals base, so callers keep the one-query path.
 */
export function heldLineupDays(base: string[], stints: LedgerStint[], rosterIds: Set<string>, hasWeekLineup: boolean, days: string[], today: string): Map<string, string[]> | null {
  const byPlayer = new Map<string, LedgerStint[]>();
  for (const s of stints) (byPlayer.get(s.playerId) ?? byPlayer.set(s.playerId, []).get(s.playerId)!).push(s);
  const covers = (s: LedgerStint, d: string) => d >= s.from && (s.to == null || d < s.to);
  const holder = stintHolder(stints);
  const held = (p: string, d: string) => holder(p, d) ?? true;
  const baseSet = new Set(base);
  const out = new Map<string, string[]>();
  let differs = false;
  for (const d of days) {
    if (d >= today) { out.set(d, base); continue; }
    const set = base.filter((p) => held(p, d));
    if (!hasWeekLineup) for (const [p, list] of byPlayer) if (!rosterIds.has(p) && !baseSet.has(p) && list.some((s) => covers(s, d))) set.push(p);
    if (set.length !== base.length || set.some((p) => !baseSet.has(p))) differs = true;
    out.set(d, set);
  }
  return differs ? out : null;
}

/** Every stint any team has had with these players, with the team and how it began (the Team Log). Empty when the ledger is absent. */
export async function playerStints(db: HostedDb, leagueId: string, playerIds: string[]): Promise<(LedgerStint & { franchiseId: string })[]> {
  if (playerIds.length === 0 || !(await historyEnabled(db))) return [];
  const rows = await db.select({ franchiseId: hostedRosterHistory.franchiseId, playerId: hostedRosterHistory.playerId, acquiredOn: hostedRosterHistory.acquiredOn, releasedOn: hostedRosterHistory.releasedOn, via: hostedRosterHistory.via })
    .from(hostedRosterHistory).where(and(eq(hostedRosterHistory.leagueId, leagueId), inArray(hostedRosterHistory.playerId, playerIds)));
  return rows.map((r) => ({ franchiseId: String(r.franchiseId), playerId: r.playerId, from: String(r.acquiredOn).slice(0, 10), to: r.releasedOn ? String(r.releasedOn).slice(0, 10) : null, via: String(r.via ?? "") }));
}

/** Every stint a franchise has had, with how it began. Empty when the ledger is absent. */
export async function franchiseStints(db: HostedDb, leagueId: string, franchiseId: string): Promise<LedgerStint[]> {
  if (!(await historyEnabled(db))) return [];
  const rows = await db.select({ playerId: hostedRosterHistory.playerId, acquiredOn: hostedRosterHistory.acquiredOn, releasedOn: hostedRosterHistory.releasedOn, via: hostedRosterHistory.via })
    .from(hostedRosterHistory).where(and(eq(hostedRosterHistory.leagueId, leagueId), eq(hostedRosterHistory.franchiseId, franchiseId)));
  return rows.map((r) => ({ playerId: r.playerId, from: String(r.acquiredOn).slice(0, 10), to: r.releasedOn ? String(r.releasedOn).slice(0, 10) : null, via: String(r.via ?? "") }));
}
