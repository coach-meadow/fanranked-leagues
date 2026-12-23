/**
 * Guarded bulk upserts. A nightly ingestor that re-upserts every row
 * rewrites thousands of unchanged rows: each one is a new tuple version, WAL
 * and later vacuum work, for nothing. guardedSet adds a WHERE to the ON
 * CONFLICT DO UPDATE so a row is only rewritten when one of its data columns
 * actually changed (`is distinct from`, so NULL to NULL counts as unchanged).
 *
 * Bookkeeping stamps (updatedAt by default) are written along with a real
 * change but never count as one, so on an unchanged row they keep the time
 * of the last change rather than the last ingest.
 */
import { getTableColumns, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

/** Postgres's limit on bind parameters in one statement. */
export const PG_MAX_BIND_PARAMS = 65_535;

/** `set` plus a `setWhere` that skips the update when no non-stamp column in `set` changed. */
export function guardedSet<S extends Record<string, unknown>>(
  table: PgTable,
  set: S,
  opts: { ignore?: string[] } = {},
): { set: S; setWhere: SQL } {
  const ignore = new Set(opts.ignore ?? ["updatedAt"]);
  const columns = getTableColumns(table) as Record<string, { name: string }>;
  const keys = Object.keys(set).filter((k) => !ignore.has(k));
  if (keys.length === 0) throw new Error("guardedSet: no data columns to compare");
  const parts = keys.map((k) => {
    const col = columns[k];
    if (!col) throw new Error(`guardedSet: ${k} is not a column of this table`);
    return sql`${col} is distinct from excluded.${sql.identifier(col.name)}`;
  });
  return { set, setWhere: sql`(${sql.join(parts, sql` or `)})` };
}

/**
 * Rows per multi-row insert into `table`: up to `max`, but never more than
 * the bind-parameter limit allows (a Drizzle insert binds every model column
 * of every row).
 */
export function upsertBatchSize(table: PgTable, max = 500): number {
  const perRow = Object.keys(getTableColumns(table)).length;
  return Math.max(1, Math.min(max, Math.floor(PG_MAX_BIND_PARAMS / perRow)));
}

/**
 * One row per conflict key, the last one winning (what sequential upserts of
 * the duplicates would leave behind). Postgres rejects a multi-row upsert
 * that touches the same row twice, so a bigger batch must not carry two
 * rows that two source ids matched to the same player.
 */
export function lastPerKey<T>(rows: T[], key: (row: T) => string): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const k = key(row);
    byKey.delete(k);
    byKey.set(k, row);
  }
  return Array.from(byKey.values());
}
