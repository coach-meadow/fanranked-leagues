/**
 * Two-way players by league rule (dynasty build plan 7.9). The site keeps
 * two records for a two-way player (Ohtani DH, Ohtani SP). Under the
 * default rule ("one") a league treats them as one player: the hitter
 * record is the roster entry, the pitcher record is hidden from pools and
 * adds, scoring counts both stat lines from the one roster spot (only the
 * pitching when he sits in a pitcher seat: nobody hits from one, R8), and the
 * one record is eligible at both sets of positions. Under "two" the league
 * drafts and rosters the two records separately, as before.
 *
 * A new league starts on "two" unless it picks "one"; a missing value reads as "one".
 * The rule changes only before the draft and while no team holds a two-way
 * player (twoWayChangeProblem), so no roster ever holds a record the rule hides.
 */
import { sql } from "drizzle-orm";
import { TWO_WAY_PLAYERS, twoWayFor } from "../lib/twoWayPlayers";
import { resolveRules, twoWayStateLock } from "@shared/hosted/rules";
import type { HostedDb } from "./core/db";

export type TwoWayRule = "one" | "two";

/** The words for a Two-Way Players change refused because a team already holds a two-way player. */
export const TWO_WAY_HELD = "A team already holds a two-way player, so Two-Way Players cannot change. Drop him first.";

/**
 * Why this league's Two-Way Players rule cannot change now, or null: only before the draft (twoWayStateLock), and never
 * while a roster holds either record of a two-way player, which the new rule would hide or split.
 */
export async function twoWayChangeProblem(db: HostedDb, league: { id: string; state: string | null }): Promise<string | null> {
  const locked = twoWayStateLock(league.state);
  if (locked) return locked;
  const ids = TWO_WAY_PLAYERS.flatMap((t) => [t.hitterId, t.pitcherId]);
  const r: any = await (db as any).execute(sql`select 1 from hosted_rosters where league_id = ${league.id} and player_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)}) limit 1`);
  return ((r.rows ?? r) as any[]).length ? TWO_WAY_HELD : null;
}

export function twoWayRule(settings: any): TwoWayRule {
  return resolveRules(settings?.rules).roster.twoWay === "two" ? "two" : "one";
}

/** The id a league stores for a player: the hitter record under "one". */
export function canonicalPlayerId(id: string, rule: TwoWayRule): string {
  if (rule !== "one") return id;
  const t = twoWayFor(id);
  return t ? t.hitterId : id;
}

/** The partner record for a canonical id, when the rule merges them. */
export function partnerOf(id: string, rule: TwoWayRule): string | null {
  if (rule !== "one") return null;
  const t = twoWayFor(id);
  return t && t.hitterId === id ? t.pitcherId : null;
}

/** Pitcher records that never show in pools or free agents under "one". */
export function hiddenTwoWayIds(rule: TwoWayRule): Set<string> {
  return rule === "one" ? new Set(TWO_WAY_PLAYERS.map((t) => t.pitcherId)) : new Set();
}

/** Player ids whose stats count for a team: the roster plus each two-way partner under "one". */
export function expandForScoring(ids: string[], rule: TwoWayRule): string[] {
  if (rule !== "one") return ids;
  const out = [...ids];
  const seen = new Set(ids);
  for (const id of ids) {
    const p = partnerOf(id, rule);
    if (p && !seen.has(p)) { seen.add(p); out.push(p); }
  }
  return out;
}

/** Fold the partner's positions into the canonical record's list. */
export function mergeTwoWayPositions(positions: Map<string, string[]>, requested: string[], rule: TwoWayRule): Map<string, string[]> {
  if (rule !== "one") return positions;
  const out = new Map(positions);
  for (const id of requested) {
    const p = partnerOf(id, rule);
    if (!p) continue;
    const merged = Array.from(new Set([...(out.get(id) ?? []), ...(out.get(p) ?? [])]));
    out.set(id, merged);
  }
  for (const t of TWO_WAY_PLAYERS) if (!requested.includes(t.pitcherId)) out.delete(t.pitcherId);
  return out;
}
