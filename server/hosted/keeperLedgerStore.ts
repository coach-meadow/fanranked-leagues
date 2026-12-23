/**
 * The keeper ledger's own table (migration 0134, hosted_keeper_ledger): a model lists every column on every insert). Only
 * keeperLedger.ts calls these; it decides when the table is the ledger (tableExists) and what each row means.
 *
 * One row per stint: league, team (the copy), player. `active` while he is on that roster; a row whose player left
 * keeps its facts with active = false and left_at set.
 */
import { sql } from "drizzle-orm";
import type { LedgerEntry } from "@shared/hosted/keeperCost";
import type { LedgerRow } from "@shared/hosted/keeperLedgerRows";
import { tableExists } from "./schemaProbe";
import type { HostedDb } from "./core/db";
import { numOrNull } from "@shared/hosted/jsonRead";
import { rowsOf } from "./rows";

export const KEEPER_LEDGER_TABLE = "hosted_keeper_ledger";

/** The table is the ledger from then on. */
export const ledgerTableOn = (db: HostedDb): Promise<boolean> => tableExists(db, KEEPER_LEDGER_TABLE);

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

function toRow(r: any): LedgerRow {
  const entry: LedgerEntry = {
    via: r.via, round: numOrNull(r.round), season: Number(r.season), kept: Number(r.kept) || 0, keptTotal: Number(r.kept_total) || 0,
    lockedRound: numOrNull(r.locked_round), at: iso(r.at), source: r.source,
    price: numOrNull(r.price), lockedPrice: numOrNull(r.locked_price),
  };
  return { id: String(r.id), franchiseId: r.franchise_id == null ? null : String(r.franchise_id), playerId: String(r.player_id), entry, active: r.active === true || r.active === "t", leftAt: r.left_at == null ? null : iso(r.left_at) };
}

/** Every row of a league, active and past, oldest first. */
export async function selectLedgerRows(db: HostedDb, leagueId: string): Promise<LedgerRow[]> {
  const r = await (db as any).execute(sql`select * from hosted_keeper_ledger where league_id = ${leagueId}::uuid order by at, created_at`);
  return rowsOf(r).map(toRow);
}

/** True when the league has an active row for the player (any team's). */
export async function activeLedgerRowExists(db: HostedDb, leagueId: string, playerId: string): Promise<boolean> {
  const r = await (db as any).execute(sql`select 1 from hosted_keeper_ledger where league_id = ${leagueId}::uuid and player_id = ${playerId} and active limit 1`);
  return rowsOf(r).length > 0;
}

/** A new active row. Returns its id. */
export async function insertLedgerRow(tx: any, leagueId: string, franchiseId: string | null, playerId: string, e: LedgerEntry, nowMs: number): Promise<string> {
  const now = new Date(nowMs).toISOString();
  const r = await tx.execute(sql`insert into hosted_keeper_ledger
    (league_id, franchise_id, player_id, via, round, season, kept, kept_total, locked_round, price, locked_price, source, at, active, created_at, updated_at)
    values (${leagueId}::uuid, ${franchiseId}::uuid, ${playerId}, ${e.via}, ${e.round}, ${e.season}, ${e.kept}, ${e.keptTotal}, ${e.lockedRound},
      ${e.price ?? null}, ${e.lockedPrice ?? null}, ${e.source}, ${e.at}::timestamptz, true, ${now}::timestamptz, ${now}::timestamptz)
    returning id`);
  return String(rowsOf(r)[0].id);
}

/** One entry copied from the old jsonb; a second reader copying at the same moment leaves the first one's row. */
export async function insertCopiedLedgerRow(tx: any, leagueId: string, franchiseId: string | null, playerId: string, e: LedgerEntry, nowMs: number): Promise<void> {
  const now = new Date(nowMs).toISOString();
  await tx.execute(sql`insert into hosted_keeper_ledger
    (league_id, franchise_id, player_id, via, round, season, kept, kept_total, locked_round, price, locked_price, source, at, active, created_at, updated_at)
    values (${leagueId}::uuid, ${franchiseId}::uuid, ${playerId}, ${e.via}, ${e.round}, ${e.season}, ${e.kept}, ${e.keptTotal}, ${e.lockedRound},
      ${e.price ?? null}, ${e.lockedPrice ?? null}, ${e.source}, ${e.at}::timestamptz, true, ${now}::timestamptz, ${now}::timestamptz)
    on conflict do nothing`);
}

/** Rewrite one row's facts (and the team holding it). */
export async function updateLedgerRow(tx: any, id: string, franchiseId: string | null, e: LedgerEntry, nowMs: number): Promise<void> {
  await tx.execute(sql`update hosted_keeper_ledger set franchise_id = ${franchiseId}::uuid, via = ${e.via}, round = ${e.round}, season = ${e.season},
    kept = ${e.kept}, kept_total = ${e.keptTotal}, locked_round = ${e.lockedRound}, price = ${e.price ?? null}, locked_price = ${e.lockedPrice ?? null},
    source = ${e.source}, at = ${e.at}::timestamptz, updated_at = ${new Date(nowMs).toISOString()}::timestamptz
    where id = ${id}::uuid`);
}

/** The player left these rosters: the rows stay, inactive, with the day he left. */
export async function leaveLedgerRows(tx: any, ids: string[], nowMs: number): Promise<void> {
  if (!ids.length) return;
  const now = new Date(nowMs).toISOString();
  for (const id of ids) await tx.execute(sql`update hosted_keeper_ledger set active = false, left_at = ${now}::timestamptz, updated_at = ${now}::timestamptz where id = ${id}::uuid and active`);
}

/** Every row of a league, gone (a sample league's ledger rebuilt from scratch). */
export async function deleteLeagueLedgerRows(tx: any, leagueId: string): Promise<void> {
  await tx.execute(sql`delete from hosted_keeper_ledger where league_id = ${leagueId}::uuid`);
}
