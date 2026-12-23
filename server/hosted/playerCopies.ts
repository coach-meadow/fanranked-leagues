/**
 * Copies of each player (Fantrax "players on multiple teams", Sep 26 2026).
 * settings.pool.copies lets up to N teams roster the same MLB player; a team
 * never holds him twice. The pure rules live in shared/hosted/playerPool.ts
 * (resolveCopies, holdState, unavailableIds); this module is the database
 * side: who holds a player, whether a team may take him, and the gate for the
 * setting itself.
 *
 * Migration 0090 swaps the one-owner unique indexes for once-per-team ones. The wizard and League Settings offer only 1 until the probe passes;
 * GET /api/hosted/hosting carries the answer as `copiesReady`).
 */
import { and, eq, sql } from "drizzle-orm";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { resolveCopies, holdState, holdProblemMessage, copiesStateLock, MAX_COPIES, type HoldState } from "@shared/hosted/playerPool";
import { copiesConflict, COPIES_NOT_OPEN, COPIES_NOT_OPEN_CREATE } from "@shared/hosted/playerCopies";
import { WON_NOTE, WON_CLAIM_LOCKED, wonHoldMessage } from "@shared/hosted/waivers";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { columnExists } from "./schemaProbe";
import { playerNamesFor } from "./transactions";
import { draftHoldersOf, draftHeldMessage } from "./draftHolds";

export { resolveCopies };

/** The unique indexes migration 0090 creates; both must exist before a league may use copies above 1. */
export const COPIES_INDEXES = ["hosted_rosters_franchise_player_idx", "hosted_selections_franchise_player_idx"] as const;
/**
 * The one-owner unique indexes migration 0090 drops. While either is still there a second copy would be refused at
 * insert time with a raw unique-index error, so a half-applied 0090 is not ready.
 */
export const COPIES_OLD_INDEXES = ["hosted_rosters_player_idx", "hosted_selections_player_idx"] as const;

let probe: { ok: boolean; at: number } | null = null;
const MISS_TTL_MS = 60 * 1000;

/**
 * Whether migration 0090 is fully applied: both COPIES_INDEXES present and both COPIES_OLD_INDEXES gone, read from
 * pg_indexes, probed once and cached (a hit forever, a miss re-probes each minute). A miss is logged once per probe.
 */
export async function copiesIndexReady(db: HostedDb): Promise<boolean> {
  if (probe && (probe.ok || Date.now() - probe.at < MISS_TTL_MS)) return probe.ok;
  let ok = false;
  try {
    const names = [...COPIES_INDEXES, ...COPIES_OLD_INDEXES];
    const r: any = await db.execute(sql`select indexname from pg_indexes where indexname in (${sql.raw(names.map((n) => `'${n}'`).join(", "))})`);
    const found = new Set(((r.rows ?? r) as any[]).map((x) => String(x.indexname)));
    ok = COPIES_INDEXES.every((n) => found.has(n)) && COPIES_OLD_INDEXES.every((n) => !found.has(n));
  } catch { ok = false; }
  if (!ok) console.warn("[copies] migration 0090 is not fully applied; raising copies above 1 is refused");
  probe = { ok, at: Date.now() };
  return ok;
}

/** Test hook: forget the probe result. */
export function resetCopiesProbe() { probe = null; }

/**
 * WA7: hold every add of one player in one league to one at a time until the transaction ends, so two teams adding
 * him at once cannot both pass the owner check. Once migration 0090 swaps the one-owner index for a once-per-team one,
 * nothing in the database stops a second team's row, so every add path calls this inside its transaction before it
 * reads the owners.
 */
export async function lockPlayerForAdd(db: HostedDb, leagueId: string, playerId: string): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${String(leagueId)}), hashtext(${String(playerId)}))`);
}

/**
 * The franchises holding a player in a league, oldest row first, then (PD1, Nov 22 2026) any team that picked him in a
 * draft still running, which holds him until the draft ends and fills its roster, and any team that won him on waivers
 * and gets him when the new week opens. `rosterOnly`: the roster rows alone. `exceptClaimId`: the won claim being landed.
 */
export async function ownersOf(db: HostedDb, leagueId: string, playerId: string, opts: { rosterOnly?: boolean; exceptClaimId?: string } = {}): Promise<string[]> {
  const rows: { franchiseId: string }[] = await db.select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.playerId, playerId)))
    .orderBy(hostedRosters.acquiredAt);
  const owners = rows.map((r) => String(r.franchiseId));
  if (opts.rosterOnly) return owners;
  for (const fid of await draftHoldersOf(db, leagueId, playerId)) if (!owners.includes(fid)) owners.push(fid);
  for (const fid of await wonHoldersOf(db, leagueId, playerId, opts.exceptClaimId)) if (!owners.includes(fid)) owners.push(fid);
  return owners;
}

/** The teams that won a player on waivers this week and get him when the next one opens (WON_NOTE). */
async function wonHoldersOf(db: HostedDb, leagueId: string, playerId: string, exceptClaimId?: string): Promise<string[]> {
  const rows: { id: string; franchiseId: string }[] = await db.select({ id: hostedWaiverClaims.id, franchiseId: hostedWaiverClaims.franchiseId }).from(hostedWaiverClaims)
    .where(and(eq(hostedWaiverClaims.leagueId, leagueId), eq(hostedWaiverClaims.playerId, playerId), eq(hostedWaiverClaims.status, "pending"), eq(hostedWaiverClaims.note, WON_NOTE)));
  return rows.filter((r) => r.id !== exceptClaimId).map((r) => String(r.franchiseId));
}

/**
 * PD1: the refusal when a team may not take a player only because a running draft, or a claim another team has won,
 * holds him (his roster rows alone would leave him open), or null. The add paths say so in place of "already on a roster".
 */
export async function draftHoldProblem(db: HostedDb, leagueId: string, franchiseId: string, playerId: string, copies: number): Promise<string | null> {
  const roster = await ownersOf(db, leagueId, playerId, { rosterOnly: true });
  if (holdState(roster, franchiseId, copies) !== "open") return null;
  const drafted = await draftHoldersOf(db, leagueId, playerId);
  if (holdState([...roster, ...drafted.filter((f) => !roster.includes(f))], franchiseId, copies) === "open") {
    const won = (await wonHoldersOf(db, leagueId, playerId)).filter((f) => !roster.includes(f));
    if (!won.length || holdState([...roster, ...drafted, ...won], franchiseId, copies) === "open") return null;
    return won.includes(franchiseId) ? WON_CLAIM_LOCKED : wonHoldMessage((await playerNamesFor(db, [playerId]))[playerId]);
  }
  const names = await playerNamesFor(db, [playerId]);
  return draftHeldMessage(names[playerId] ?? null, drafted.includes(franchiseId));
}

/** Whether a team may take a player right now: "open", "mine" (already his) or "full" (every copy taken). */
export async function holdStateFor(db: HostedDb, league: { id: string; settings: any }, franchiseId: string | null, playerId: string): Promise<HoldState> {
  return holdState(await ownersOf(db, league.id, playerId), franchiseId, resolveCopies(league.settings));
}

/**
 * Throws DraftEngineError("player_owned") when the team cannot take the player.
 * With one copy the message is the one every add path used before.
 */
export async function assertCanHold(db: HostedDb, league: { id: string; settings: any }, franchiseId: string, playerId: string, opts: { message?: string } = {}): Promise<void> {
  const copies = resolveCopies(league.settings);
  const state = holdState(await ownersOf(db, league.id, playerId), franchiseId, copies);
  if (state === "open") return;
  const drafted = await draftHoldProblem(db, league.id, franchiseId, playerId, copies);
  if (drafted) throw new DraftEngineError("player_owned", drafted);
  if (opts.message && copies <= 1) throw new DraftEngineError("player_owned", opts.message);
  const names = await playerNamesFor(db, [playerId]);
  throw new DraftEngineError("player_owned", holdProblemMessage(state, names[playerId] ?? null, copies) ?? "That player is not available.");
}

/** Insert-if-free for importers that used ON CONFLICT DO NOTHING against the one-owner index: true when the team may take him. */
export async function canHold(db: HostedDb, league: { id: string; settings: any }, franchiseId: string, playerId: string): Promise<boolean> {
  return (await holdStateFor(db, league, franchiseId, playerId)) === "open";
}

/**
 * The refusal for a settings change that sets or keeps copies above 1, or null.
 * `prev` is the league's settings before the patch, `next` after it.
 *  - copies change only before the draft (setup, predraft) or in the offseason;
 *  - raising copies above 1 needs migration 0090 (a league already above 1 is
 *    never refused for keeping its value); a new league (no id) is told to set
 *    it to 1, an existing one that it stays at one copy;
 *  - not with a salary cap (a contract has one owner) or a keeper cost model
 *    (the keeper ledger holds one cost per player);
 *  - lowering copies below the most teams holding one player is refused.
 */
export async function copiesSettingProblem(db: HostedDb, league: { id: string; state: string; kind?: string | null }, prev: any, next: any): Promise<string | null> {
  const before = resolveCopies(prev);
  const after = resolveCopies(next);
  const raw = next?.pool?.copies;
  if (raw != null && !(Number.isInteger(raw) && raw >= 1 && raw <= MAX_COPIES)) return `Copies of Each Player must be 1 to ${MAX_COPIES}.`;
  if (after !== before) { const locked = copiesStateLock(league.state); if (locked) return locked; }
  if (after !== before && league.id) {
    const r: any = await db.execute(sql`select 1 from hosted_drafts where league_id = ${league.id} and status in ('active', 'paused') limit 1`);
    if (((r.rows ?? r) as any[]).length) return "Copies of Each Player cannot change while a draft is running.";
  }
  if (after < before) {
    const r: any = await db.execute(sql`select coalesce(max(n), 0) as n from (select count(distinct franchise_id) as n from hosted_rosters where league_id = ${league.id} group by player_id) t`);
    const most = Number(((r.rows ?? r) as any[])[0]?.n ?? 0);
    if (most > after) return `${most} teams hold the same player right now, so the league needs at least ${most} copies. Clear the extra copies first.`;
  }
  if (after <= 1) return null;
  if (league.kind && league.kind !== "dynasty") return "Copies of Each Player is for dynasty and keeper leagues.";
  if (after > before && !(await copiesIndexReady(db))) return league.id ? COPIES_NOT_OPEN : COPIES_NOT_OPEN_CREATE;
  const conflict = copiesConflict(next);
  if (conflict) return conflict;
  if (league.id && await columnExists(db, "hosted_drafts", "format")) {
    const r: any = await db.execute(sql`select 1 from hosted_drafts where league_id = ${league.id} and format = 'auction' and status in ('scheduled', 'active', 'paused') limit 1`);
    if (((r.rows ?? r) as any[]).length) return "An auction draft sells each player once. Finish or delete the auction draft, or keep one copy.";
  }
  return null;
}
