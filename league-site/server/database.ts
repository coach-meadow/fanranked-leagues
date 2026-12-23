/** The site's database: whether it is built, building it from the setup page, and bringing it up to a newer version. */
import path from "path";
import pg from "pg";
import { buildNewDatabase, updateDatabase, type SetupClient } from "../../server/setup/newDatabase";
import type { RestoreClient } from "./backup/restore";

/** "other": tables are there, and they are not a league site's. */
export type DatabaseState = "empty" | "built" | "other";

export const MIGRATIONS = process.env.MIGRATIONS_DIR ?? path.join(process.cwd(), "migrations");
/** Any number, the same in every copy of the site: only one builds or updates at a time. */
const LOCK = 705_158;

/** A connection of its own: building takes longer than the site's pool lets a statement run. `alone`: nothing else that builds or restores runs beside it. */
export async function withClient<T>(work: (client: RestoreClient) => Promise<T>, { alone = true } = {}): Promise<T> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 15_000 });
  // Without a listener a dropped connection stops the server; the query under way fails with it anyway.
  client.on("error", (e) => console.warn("[database] connection dropped:", e.message));
  await client.connect();
  try {
    if (alone) await client.query("select pg_advisory_lock($1)", [LOCK]);
    return await work({ exec: (sql) => client.query(sql), rows: async (sql) => (await client.query(sql)).rows, insert: (sql, json) => client.query(sql, [json]) });
  } finally {
    await client.end();
  }
}

export const stateOf = async (client: SetupClient): Promise<DatabaseState> => {
  const [r] = await client.rows("select to_regclass('public.league_site_migrations') is not null as ours, exists (select 1 from pg_tables where schemaname = 'public') as some");
  return r.ours ? "built" : r.some ? "other" : "empty";
};

/** Brings a built database up to date, and says how it stands. */
export const readyDatabase = () => withClient(async (client) => {
  const state = await stateOf(client);
  if (state === "built") {
    const ran = await updateDatabase(client, MIGRATIONS);
    if (ran.length) console.log(`[database] updated: ${ran.join(", ")}`);
  }
  return state;
});

/** Builds an empty database, or leaves a built one alone (a second press of the button). */
export const buildDatabase = () => withClient(async (client) => {
  const state = await stateOf(client);
  if (state === "empty") await buildNewDatabase(client, MIGRATIONS);
  return state === "other" ? state : "built";
});
