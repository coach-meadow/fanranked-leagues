/**
 * Test harness: an in-memory Postgres (pglite) loaded with the hosted_*
 * schema, wrapped in drizzle. The engine runs the exact same code paths as
 * prod; only the driver differs. Never touches the real database.
 */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { createHash } from "crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { migrationsAfterBaseline, NEW_DATABASE_BASELINE } from "../setup/newDatabase";

/**
 * The Postgres every test uses, in place of pglite's own class. After a query, Postgres sets a 10 s timer to flush its
 * statistics, which pglite runs as a plain setTimeout. It held every test process open, idle, for 10 s after its last
 * test, and kept the database's memory with it. Worse, when it fires after a test has mocked Date, Postgres sets it
 * again for as long as the clock is off, so a shared process stayed open for hours (Dec 2026). Queries run synchronously
 * inside this method, so only Postgres's own timers are dropped here. No query can time out in pglite either way.
 */
export class TestPg extends PGlite {
  override execProtocolRawSync(message: Uint8Array): Uint8Array {
    const setTimer = globalThis.setTimeout;
    globalThis.setTimeout = (() => 0) as unknown as typeof setTimer;
    try {
      return super.execProtocolRawSync(message);
    } finally {
      globalThis.setTimeout = setTimer;
    }
  }
}

const migration = (m: string) => readFileSync(join(process.cwd(), "migrations", m), "utf-8");

/** A test names only what it is about: a player needs no more than an id, and nothing needs an account to belong to. */
const LOOSER = `DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'players' AND is_nullable = 'NO' AND column_name <> 'id' LOOP
    EXECUTE format('ALTER TABLE public.players ALTER COLUMN %I DROP NOT NULL', r.c);
  END LOOP;
  FOR r IN SELECT conrelid::regclass AS t, conname FROM pg_constraint WHERE contype = 'f' AND confrelid IN ('public.players'::regclass, 'public.users'::regclass) LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.t, r.conname);
  END LOOP;
END $$;`;

/** Parts a site can run without, which a test asks for by name. */
const ASKED_FOR: Record<string, string> = { coManagers: "hosted_team_manager_invites, hosted_team_managers", keeperLedger: "hosted_keeper_ledger" };

/** The DDL a test database runs, in order: a new site's. */
const schemaDdl = (opts: Record<string, unknown>): string[] => [...[NEW_DATABASE_BASELINE, ...migrationsAfterBaseline(readdirSync("migrations"))].map((m) => migration(m).replace(/\bCONCURRENTLY\b/gi, "")), LOOSER,
  ...Object.entries(ASKED_FOR).filter(([part]) => !opts[part]).map(([, tables]) => `DROP TABLE ${tables}`)];

/**
 * Booting pglite and running the migrations takes about 2 s; restoring a data directory that already holds the schema
 * takes about 0.4 s, and the suite builds about 800 test databases. So the schema is built once, dumped, and every
 * test database restores from the dump. The dump is cached on disk, keyed by the DDL itself and the pglite version, so
 * the suite's parallel test processes share it and any change to a migration or the options builds a new one.
 */
const templates = new Map<string, Promise<Blob>>();
const STARTUP_TIMER_OFF = "ALTER SYSTEM SET log_startup_progress_interval = 0";

function template(ddl: string[]): Promise<Blob> {
  const { version } = JSON.parse(readFileSync(join(process.cwd(), "node_modules", "@electric-sql", "pglite", "package.json"), "utf-8"));
  const key = createHash("sha256").update(version).update([...ddl, STARTUP_TIMER_OFF].join("\n;\n")).digest("hex").slice(0, 32);
  let pending = templates.get(key);
  if (!pending) {
    pending = (async () => {
      const dir = join(tmpdir(), "league-site-test-db");
      const file = join(dir, `${key}.tar`);
      if (existsSync(file)) return new Blob([readFileSync(file)]);
      const client = new TestPg();
      for (const sql of ddl) await client.exec(sql);
      // A restored data directory starts in recovery, and its 10 s startup-progress timer keeps re-arming, which holds
      // the test process open after its last test. Off in the dump's config, every restore exits cleanly.
      await client.exec(STARTUP_TIMER_OFF);
      const dump = await client.dumpDataDir("none");
      await client.close();
      mkdirSync(dir, { recursive: true });
      // Write then rename, so a parallel process never reads a half-written dump.
      const partial = `${file}.${process.pid}.partial`;
      writeFileSync(partial, Buffer.from(await dump.arrayBuffer()));
      renameSync(partial, file);
      return dump;
    })();
    templates.set(key, pending);
  }
  return pending;
}

/**
 * `coManagers` and `keeperLedger` keep those tables; a test without them reads the older way. Every other part is always there.
 */
export async function createTestDb(opts: { copies?: boolean; projections?: boolean; football?: boolean; grandPrize?: boolean; coManagers?: boolean; keeperLedger?: boolean; contractHistory?: boolean } = {}) {
  const client = new TestPg({ loadDataDir: await template(schemaDdl(opts)) });
  const db = drizzle(client);
  return { db, client };
}

/** Count every SELECT the pglite client runs, with the rows it returned. `log` keeps the statements when set. */
export function countQueries(client: any) {
  const n = { q: 0, rows: 0, writes: 0, log: null as string[] | null };
  const orig = client.query.bind(client);
  client.query = async (text: string, ...rest: any[]) => {
    const r = await orig(text, ...rest);
    if (/^\s*select/i.test(text)) { n.q++; n.rows += r?.rows?.length ?? 0; n.log?.push(text); }
    if (/^\s*(update|insert)/i.test(text)) n.writes++;
    return r;
  };
  return n;
}

/**
 * Every statement the pglite client runs, in order, at the top level and inside transactions (whose queries skip
 * client.query), for tests that pin the order rows are locked and written in.
 */
export function logStatements(client: any): string[] {
  const log: string[] = [];
  const logged = (exec: (text: string, ...rest: any[]) => Promise<any>) => (text: string, ...rest: any[]) => { log.push(text); return exec(text, ...rest); };
  client.query = logged(client.query.bind(client));
  const transaction = client.transaction.bind(client);
  client.transaction = (fn: (tx: any) => Promise<unknown>) => transaction((tx: any) => {
    const query = logged(tx.query.bind(tx));
    return fn(new Proxy(tx, { get: (t, k) => (k === "query" ? query : Reflect.get(t, k)) }));
  });
  return log;
}
