/**
 * Runtime schema probe (dynasty build plan, Sep 2 2026). It merges before the migration lands and switches itself on the
 * moment the table exists. Results are cached per process; a miss re-probes
 * every minute so a freshly applied migration is picked up without a
 * restart.
 */
import { sql } from "drizzle-orm";
import type { HostedDb } from "./core/db";
import { isTransientDbError } from "../lib/dbPoolConfig";

const cache = new Map<string, { ok: boolean; at: number }>();
const MISS_TTL_MS = 60 * 1000;

/**
 * Runs one probe query and caches what it learned. A database that cannot be reached proves nothing about the schema, so that error is thrown and nothing is
 * cached; before, it was cached as "missing" for a minute and the draft clock logged "migration 0029
 * unapplied". Any other error still reads as missing, as before.
 */
async function probe(key: string, run: () => Promise<boolean>): Promise<boolean> {
  const hit = cache.get(key);
  if (hit && (hit.ok || Date.now() - hit.at < MISS_TTL_MS)) return hit.ok;
  let ok = false;
  try {
    ok = await run();
  } catch (e) {
    if (isTransientDbError(e)) throw e;
    ok = false;
  }
  cache.set(key, { ok, at: Date.now() });
  return ok;
}

/** Like `tableExists`, but throws when the database cannot be reached instead of answering "missing". */
export function tableExistsOrThrow(db: HostedDb, table: string): Promise<boolean> {
  return probe(table, async () => {
    const r: any = await (db as any).execute(sql`select to_regclass(${"public." + table}) as t`);
    return !!((r.rows ?? r)[0]?.t);
  });
}

export async function tableExists(db: HostedDb, table: string): Promise<boolean> {
  try { return await tableExistsOrThrow(db, table); } catch { return false; }
}

export async function columnExists(db: HostedDb, table: string, column: string): Promise<boolean> {
  try {
    return await probe(`${table}.${column}`, async () => {
      const r: any = await (db as any).execute(sql`select 1 from information_schema.columns where table_name = ${table} and column_name = ${column} limit 1`);
      return (r.rows ?? r).length > 0;
    });
  } catch { return false; }
}

/** Test hook: forget every probe result. */
export function resetSchemaProbe() { cache.clear(); }
