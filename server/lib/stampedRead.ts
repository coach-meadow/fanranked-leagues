/**
 * A read whose result is the same for every caller until its inputs change: the player name map a league sync matches
 * through, a provider's saved player ids. A nightly run syncs hundreds of leagues one after another, and each one
 * downloaded the same rows again (Nov 2026: the player table alone was 4.9 MB a league, most of the run's egress).
 *
 * `stamp` is a one-row query that changes whenever the inputs do (a count and a newest timestamp). Every read asks for
 * the stamp; the value loaded under that stamp is handed out again while the stamp reads the same, and for at most
 * `maxAgeMs`, so a change the stamp cannot see (an update that leaves the timestamp alone) still lands. Callers at the
 * same moment share one load.
 *
 * The value is SHARED between callers: never change it. Copy first if a caller needs its own.
 */
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

/**
 * A stamp the database works out from the values themselves: one hash over the given columns of every row the query
 * covers. Select it in a query with the same FROM and WHERE as the rows it stands for. It reads differently the
 * moment one of those values changes on any row, or a row comes or goes, whoever wrote it and whether or not a
 * timestamp moved (most writes to `players` leave updated_at alone). One short row comes back, so use it where the
 * rows are few enough to hash on every read (a few thousand); a count and a newest timestamp is the cheaper stamp for
 * a big table whose writers do keep the timestamp.
 */
export function rowsHash(columns: readonly SQLWrapper[], orderBy: SQLWrapper): SQL<string> {
  const values = sql.join(columns.map((c) => sql`${c}`), sql`, `);
  return sql<string>`md5(coalesce(string_agg(md5(row(${values})::text), '' order by ${orderBy}), ''))`;
}

export interface StampedRead<T> {
  read(): Promise<T>;
  /** Forget the held value; the next read loads. */
  clear(): void;
}

export function stampedRead<T>(opts: {
  stamp: () => Promise<string>;
  load: () => Promise<T>;
  maxAgeMs: number;
  /** Test seam. */
  now?: () => number;
}): StampedRead<T> {
  const now = opts.now ?? Date.now;
  let held: { stamp: string; at: number; value: T } | null = null;
  let loading: { stamp: string; promise: Promise<T> } | null = null;

  return {
    async read() {
      // Stamp first, rows second: rows newer than their stamp only cost a reload on the next read, never a stale value.
      const stamp = await opts.stamp();
      if (held && held.stamp === stamp && now() - held.at < opts.maxAgeMs) return held.value;
      if (loading && loading.stamp === stamp) return loading.promise;
      const at = now();
      const entry = {
        stamp,
        promise: opts.load().then((value) => {
          held = { stamp, at, value };
          return value;
        }),
      };
      loading = entry;
      try {
        return await entry.promise;
      } finally {
        if (loading === entry) loading = null;
      }
    },
    clear() {
      held = null;
      loading = null;
    },
  };
}
