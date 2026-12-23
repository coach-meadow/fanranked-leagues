/**
 * Warm start for the stamp-gated ranking pools (server/storage/players.storage.ts).
 *
 * The pools live in process memory, so every deploy used to start cold and
 * re-download every board's players, entries, ratings and sources (~5 MB of
 * rows per board). On Sep 29 2026 that was 369 rebuilds in 6 hours with none
 * of the inputs changing, because main was merged 22 times that morning, and
 * it was the largest share of Supabase egress.
 *
 * After each build the pool is gzipped and saved to `pool_snapshots` together
 * with its change stamp. The first cold read of a key in a new process asks
 * for the snapshot WITH the current stamp, so only an exact match comes back
 * (~0.5 MB compressed instead of ~5 MB of rows); anything else rebuilds as
 * before. A Railway volume was ruled out: services with a volume lose
 * zero-downtime deploys.
 *
 * Safety rules:
 *  - One warm start per key per process. Later misses (TTL expiry, explicit
 *    invalidation) rebuild from the tables exactly as before.
 *  - An invalidation (invalidateRankingCaches*) blocks warm starts for every
 *    matching key for the rest of the process and deletes the stored rows, so
 *    an admin edit the stamp cannot see is never undone by a stale snapshot.
 *  - A build that overlaps an invalidation does not save its result.
 *  - Missing table (migration 0094 not applied), a corrupt row or any DB error
 *    reads as "no snapshot". The snapshot can only save work, never break a page.
 */
import { gzip, gunzip } from "zlib";
import { promisify } from "util";
import { sql } from "drizzle-orm";

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/** Snapshots older than this are ignored even when the stamp matches. */
export const SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** After a missing-table error, stop asking for this long. */
const MISSING_TABLE_BACKOFF_MS = 10 * 60 * 1000;

export interface SnapshotStore {
  /** Base64 gzip payload for `key` saved with exactly `stamp` within maxAgeMs, else null. */
  read(key: string, stamp: string, maxAgeMs: number): Promise<string | null>;
  write(key: string, stamp: string, payload: string, bytes: number): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
}

/** Turns a pool into plain JSON and back (the penalty data holds Maps and Sets). */
export interface SnapshotCodec<T> {
  encode(data: T): unknown;
  decode(json: unknown): T;
}

export const jsonCodec: SnapshotCodec<any> = { encode: (d) => d, decode: (j) => j };

/** The penalty data (players.storage getPenaltyRankData) is Maps of Sets. */
export const penaltyCodec: SnapshotCodec<{
  sourceMaxRankByMode: Map<string, number>;
  sourcePlayersByMode: Map<string, Set<string>>;
}> = {
  encode: (d) => ({
    max: Array.from(d.sourceMaxRankByMode),
    players: Array.from(d.sourcePlayersByMode, ([k, s]) => [k, Array.from(s)]),
  }),
  decode: (j) => {
    const { max, players } = j as { max: [string, number][]; players: [string, string[]][] };
    return {
      sourceMaxRankByMode: new Map(max),
      sourcePlayersByMode: new Map(players.map(([k, ids]) => [k, new Set(ids)] as [string, Set<string>])),
    };
  },
};

const isMissingTable = (err: unknown): boolean =>
  (err as { code?: string })?.code === "42P01" ||
  /relation .*pool_snapshots.* does not exist/i.test(String((err as { message?: string })?.message ?? ""));

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : r?.rows ?? []);

/** The real store: one row per cache key in pool_snapshots. */
export function createPgSnapshotStore(): SnapshotStore {
  const exec = async (q: ReturnType<typeof sql>) => {
    const { db } = await import("../db");
    return db.execute(q);
  };
  return {
    async read(key, stamp, maxAgeMs) {
      const r = await exec(sql`
        select payload from pool_snapshots
        where key = ${key} and stamp = ${stamp} and saved_at > now() - (${maxAgeMs} * interval '1 millisecond')`);
      return (rowsOf(r)[0]?.payload as string | undefined) ?? null;
    },
    async write(key, stamp, payload, bytes) {
      await exec(sql`
        insert into pool_snapshots (key, stamp, payload, bytes, saved_at)
        values (${key}, ${stamp}, ${payload}, ${bytes}, now())
        on conflict (key) do update
          set stamp = excluded.stamp, payload = excluded.payload, bytes = excluded.bytes, saved_at = excluded.saved_at`);
    },
    async deletePrefix(prefix) {
      const like = prefix.replace(/[\\%_]/g, (c) => `\\${c}`) + "%";
      await exec(sql`delete from pool_snapshots where key like ${like}`);
    },
  };
}

export class PoolSnapshots {
  private readonly warmTried = new Set<string>();
  private readonly invalidatedPrefixes: string[] = [];
  private generation = 0;
  private disabledUntil = 0;
  private warned = false;

  constructor(
    private readonly store: SnapshotStore,
    private readonly now: () => number = Date.now,
  ) {}

  /** Bumped by every invalidation; a build captures it before it starts. */
  get currentGeneration(): number {
    return this.generation;
  }

  private enabled(): boolean {
    return this.now() >= this.disabledUntil;
  }

  private fail(op: string, err: unknown): void {
    if (isMissingTable(err)) {
      this.disabledUntil = this.now() + MISSING_TABLE_BACKOFF_MS;
      if (!this.warned) {
        this.warned = true;
        console.warn("[pool-snapshots] pool_snapshots table missing (apply migration 0094); warm starts are off");
      }
      return;
    }
    console.warn(`[pool-snapshots] ${op} failed:`, (err as Error)?.message ?? err);
  }

  /** True only for the first cold read of a key that no invalidation has touched. */
  canWarmStart(key: string): boolean {
    if (this.warmTried.has(key)) return false;
    return !this.invalidatedPrefixes.some((p) => key.startsWith(p));
  }

  /** The saved pool for `key` if it was built from exactly `stamp`, else null. Uses up the key's warm start. */
  async read<T>(key: string, stamp: string, codec: SnapshotCodec<T>): Promise<T | null> {
    if (!this.canWarmStart(key)) return null;
    this.warmTried.add(key);
    if (!this.enabled()) return null;
    try {
      const payload = await this.store.read(key, stamp, SNAPSHOT_MAX_AGE_MS);
      if (!payload) return null;
      const json = JSON.parse((await gunzipAsync(Buffer.from(payload, "base64"))).toString("utf8"));
      return codec.decode(json);
    } catch (err) {
      this.fail("read", err);
      return null;
    }
  }

  /** Save a fresh build unless an invalidation happened while it ran. Never throws. */
  async write<T>(key: string, stamp: string, data: T, codec: SnapshotCodec<T>, builtAtGeneration: number): Promise<void> {
    if (builtAtGeneration !== this.generation || !this.enabled()) return;
    try {
      const gz = await gzipAsync(Buffer.from(JSON.stringify(codec.encode(data)), "utf8"));
      if (builtAtGeneration !== this.generation) return;
      await this.store.write(key, stamp, gz.toString("base64"), gz.length);
    } catch (err) {
      this.fail("write", err);
    }
  }

  /** Called by the cache invalidators: no warm start for these keys again, and drop their rows. */
  invalidate(prefix: string): void {
    this.generation++;
    if (!this.invalidatedPrefixes.includes(prefix)) this.invalidatedPrefixes.push(prefix);
    if (!this.enabled()) return;
    this.store.deletePrefix(prefix).catch((err) => this.fail("delete", err));
  }
}

export const poolSnapshots = new PoolSnapshots(createPgSnapshotStore());
