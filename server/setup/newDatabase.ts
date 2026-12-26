/**
 * Builds the database of a new baseball site: the baseline file (migrations/baseline), then every migration written after
 * it, in order. The project's football migrations are left out, by name. Only ever on an empty database. updateDatabase then brings a
 * site that is already running up to a newer version, by the files its league_site_migrations table does not have.
 */
import { readFileSync, readdirSync } from "fs";
import { join } from "path";

export const NEW_DATABASE_BASELINE = "baseline/0154_new_baseball_site.sql";
const BASELINE_THROUGH = 154;

/** What building needs of a connection: node-postgres and pglite both fit once wrapped. */
export interface SetupClient {
  /** Runs a file of statements as one transaction. */
  exec(sql: string): Promise<unknown>;
  rows(sql: string): Promise<Record<string, unknown>[]>;
}

const migrationNumber = (file: string) => Number(/^(\d{4})/.exec(file)?.[1] ?? NaN);
/** Numbers up to this are the project's; a host numbers their own from 9001 (script/league-site/repo/UPDATING.md). */
const PROJECT_THROUGH = 9000;
/** One of FanRanked's football migrations, which a baseball site never runs. A host's own file is never one. */
const isProjectFootball = (file: string) => migrationNumber(file) <= PROJECT_THROUGH && file.includes("football");

/** The migrations a new site runs after the baseline: numbered past it, and not one of the project's football ones. */
export function migrationsAfterBaseline(files: readonly string[]): string[] {
  return files
    .filter((f) => f.endsWith(".sql") && migrationNumber(f) > BASELINE_THROUGH && !isProjectFootball(f))
    .sort();
}

/**
 * Supabase serves every table in `public` to anyone holding the site's public key unless row level security is on. The
 * server connects as the tables' owner, which it does not apply to, and the browser never reads a table directly.
 */
const LOCK_TABLES = `
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND NOT rowsecurity LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;`;

const countTables = async (client: SetupClient) => Number((await client.rows("SELECT count(*) AS n FROM pg_tables WHERE schemaname = 'public'"))[0].n);

// A file's name is ours, never a visitor's: four digits, words and .sql.
const markRun = (files: readonly string[]) => files.map((f) => `INSERT INTO league_site_migrations (file) VALUES ('${f}') ON CONFLICT DO NOTHING;`).join("\n");

/**
 * Builds every table and answers how many there are. Throws, changing nothing, when the database already has tables.
 * `only`: the migrations to run after the baseline, for the tables an older version had.
 */
export async function buildNewDatabase(client: SetupClient, migrationsDir = join(process.cwd(), "migrations"), only?: readonly string[]): Promise<number> {
  const existing = await countTables(client);
  if (existing > 0) throw new Error(`This database already has ${existing} tables. A new site needs an empty one.`);

  const read = (file: string) => readFileSync(join(migrationsDir, file), "utf-8");
  // CONCURRENTLY cannot run inside a transaction, and an empty table has nobody to keep waiting.
  const later = migrationsAfterBaseline(readdirSync(migrationsDir)).filter((f) => !only || only.includes(f));
  for (const sql of [read(NEW_DATABASE_BASELINE), ...later.map((f) => read(f).replace(/\bCONCURRENTLY\b/gi, "")), LOCK_TABLES, markRun(later)]) await client.exec(sql);
  return countTables(client);
}

/** Runs the migrations a newer version brought, oldest first, and answers their names. One that fails stops the rest. */
export async function updateDatabase(client: SetupClient, migrationsDir = join(process.cwd(), "migrations")): Promise<string[]> {
  const ran = new Set((await client.rows("SELECT file FROM league_site_migrations")).map((r) => String(r.file)));
  const due = migrationsAfterBaseline(readdirSync(migrationsDir)).filter((f) => !ran.has(f));
  for (const file of due) {
    await client.exec(readFileSync(join(migrationsDir, file), "utf-8").replace(/\bCONCURRENTLY\b/gi, ""));
    await client.exec(`${LOCK_TABLES}\n${markRun([file])}`);
  }
  return due;
}
