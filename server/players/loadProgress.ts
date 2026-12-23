/**
 * Where a league site's player load stands, for its setup page and for picking up a load the server stopped in the
 * middle of. One row of projection_config, so it outlives the process and needs no table of its own.
 */
import { sql } from "drizzle-orm";
import { db } from "../db";

const PROGRESS_KEY = "player_load";

export interface PlayerLoadProgress {
  status: "never" | "running" | "done" | "failed";
  /** Steps finished in this load, of `total`. */
  done: number;
  total: number;
  /** What is being read now, in words. */
  step: string | null;
  /** Why the last load stopped, until one finishes. */
  lastError: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** When a running load was last heard from. */
  heardAt: string | null;
  /** The steps this load has finished, by key: a restart skips them. */
  finished: string[];
  /** Finished seasons already read, which are never read again. */
  settled: string[];
}

export const NEVER_LOADED: PlayerLoadProgress = {
  status: "never", done: 0, total: 0, step: null, lastError: null, startedAt: null, finishedAt: null, heardAt: null, finished: [], settled: [],
};

/** A running load says so this often; one silent for HEARD_LIMIT_MS was stopped with its server. */
export const HEARTBEAT_MS = 15_000;
const HEARD_LIMIT_MS = 60_000;
/** A load stopped longer ago than this starts over: the feed has moved on. */
const RESUME_LIMIT_MS = 12 * 3_600_000;

const ageMs = (iso: string | null, now: number) => (iso ? now - Date.parse(iso) : Infinity);

/** Pure: a load is running somewhere, in this process or another. */
export const isLoading = (p: PlayerLoadProgress, now = Date.now()): boolean => p.status === "running" && ageMs(p.heardAt, now) < HEARD_LIMIT_MS;

/** Pure: the steps a new load may skip, because the last one finished them and then stopped. */
export const resumableSteps = (p: PlayerLoadProgress, now = Date.now()): string[] =>
  (p.status === "failed" || p.status === "running") && ageMs(p.startedAt, now) < RESUME_LIMIT_MS ? p.finished : [];

export async function readPlayerLoad(): Promise<PlayerLoadProgress> {
  const r = await db.execute(sql`select config_value as v from projection_config where config_key = ${PROGRESS_KEY}`);
  const saved = (r.rows[0] as { v?: Partial<PlayerLoadProgress> } | undefined)?.v;
  return { ...NEVER_LOADED, ...saved };
}

export async function savePlayerLoad(p: PlayerLoadProgress): Promise<void> {
  await db.execute(sql`
    insert into projection_config (config_key, config_value, updated_by) values (${PROGRESS_KEY}, ${JSON.stringify(p)}::jsonb, 'player-load')
    on conflict (config_key) do update set config_value = excluded.config_value, updated_by = excluded.updated_by, updated_at = now()`);
}
