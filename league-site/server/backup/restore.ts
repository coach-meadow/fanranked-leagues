/**
 * Puts a backup into a site nobody owns yet: builds the tables as they were at the backup's version, loads every row,
 * then brings them up to this version, all in one transaction. Anything wrong with the file takes all of it back.
 */
import { readdirSync } from "fs";
import type { Readable } from "stream";
import { buildNewDatabase, migrationsAfterBaseline, updateDatabase, type SetupClient } from "../../../server/setup/newDatabase";
import { AccountError } from "../accounts/accounts";
import { BACKUP_FORMAT, LEFT_OUT_TABLES, linesOf, type BackupAccount, type BackupEnd, type BackupHead, type BackupTable } from "./format";
import { PLAIN_TEXT_SETTINGS } from "./write";

const BATCH_BYTES = 1_000_000;
/** Unpacked. A free database holds 500 MB. */
const MAX_TEXT = 1_500_000_000;
const NAME_RE = /^[a-z_][a-z0-9_]*$/;
const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const notABackup = () => new AccountError("That is not a backup of a league site.");
/** The host is told the file is no good; the log says what was wrong with it. */
const cutOff = (why: string) => {
  console.warn(`[restore] the backup did not load: ${why}`);
  return new AccountError("The backup is damaged or was cut off. Download it again, or use an earlier one.");
};

export interface RestoreClient extends SetupClient {
  /** Inserts the rows in `json`, a JSON array, with `sql`'s one parameter. */
  insert(sql: string, json: string): Promise<unknown>;
}

/** The migration files open and close transactions of their own, and here there is one around everything. */
export const withoutTransactions = (sql: string) => sql.replace(/^[ \t]*(BEGIN|COMMIT)[ \t]*;/gim, "");

/** Every table, function and sequence of the site's own. An extension's are left alone. */
const CLEAR = `
DO $$
DECLARE r record; list text;
BEGIN
  SELECT string_agg(format('public.%I', tablename), ', ') INTO list FROM pg_tables WHERE schemaname = 'public';
  IF list IS NOT NULL THEN EXECUTE 'DROP TABLE ' || list || ' CASCADE'; END IF;
  FOR r IN SELECT p.oid::regprocedure AS f FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') LOOP
    EXECUTE format('DROP ROUTINE %s CASCADE', r.f);
  END LOOP;
  FOR r IN SELECT sequencename AS s FROM pg_sequences WHERE schemaname = 'public' LOOP
    EXECUTE format('DROP SEQUENCE public.%I CASCADE', r.s);
  END LOOP;
END $$;`;

/**
 * Rows come table by table, so a row can come before the one it points at. Turning the checks off takes a superuser,
 * which a Supabase project does not give; its tables' owner can take the constraints off and put them back, which checks
 * every row.
 */
const FOREIGN_KEYS = `SELECT format('ALTER TABLE %s ADD CONSTRAINT %I %s', conrelid::regclass, conname, pg_get_constraintdef(oid)) AS add,
  format('ALTER TABLE %s DROP CONSTRAINT %I', conrelid::regclass, conname) AS drop
  FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`;
const TRIGGERS = `SELECT DISTINCT tgrelid::regclass::text AS t FROM pg_trigger JOIN pg_class c ON c.oid = tgrelid WHERE NOT tgisinternal AND c.relnamespace = 'public'::regnamespace`;
const SEQUENCES = `
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.oid::regclass AS t, a.attname AS col, pg_get_serial_sequence(c.oid::regclass::text, a.attname) AS seq
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND pg_get_serial_sequence(c.oid::regclass::text, a.attname) IS NOT NULL LOOP
    EXECUTE format('SELECT setval(%L, max(%I)) FROM %s HAVING max(%I) IS NOT NULL', r.seq, r.col, r.t, r.col);
  END LOOP;
END $$;`;

export interface Restored { head: BackupHead; accounts: BackupAccount[] }

function readHead(line: string | undefined, known: readonly string[]): BackupHead {
  let head: BackupHead;
  try { head = JSON.parse(line ?? ""); } catch { throw notABackup(); }
  if (typeof head?.leagueSiteBackup !== "number") throw notABackup();
  if (typeof head.owner !== "string" || !head.owner || !Array.isArray(head.migrations)) throw notABackup();
  if (head.leagueSiteBackup > BACKUP_FORMAT || head.migrations.some((f) => !known.includes(f))) {
    throw new AccountError(`This backup was made by a newer version of the site${head.version ? ` (${head.version})` : ""}. Update this site first, then restore it.`, 409);
  }
  return head;
}

/**
 * `text` is the unpacked file. `settle` runs last, with everything in place and nothing kept yet: the accounts are made
 * there, and if they can't be, the database goes back too.
 */
export async function restoreBackup(client: RestoreClient, text: Readable, migrationsDir: string, settle: (r: Restored) => Promise<void>): Promise<Restored> {
  const known = migrationsAfterBaseline(readdirSync(migrationsDir));
  const lines = linesOf(text)[Symbol.asyncIterator]();
  const next = async () => {
    try { const r = await lines.next(); return r.done ? undefined : r.value; }
    catch (e) { throw e instanceof AccountError ? e : cutOff((e as Error).message); }
  };
  const first = await next().catch((e) => { throw e instanceof AccountError && e.status !== 400 ? e : notABackup(); });
  const head = readHead(first, known);
  const inOne: SetupClient = { exec: (sql) => client.exec(withoutTransactions(sql)), rows: (sql) => client.rows(sql) };

  await client.exec(`BEGIN; SET LOCAL lock_timeout = '30s'; ${PLAIN_TEXT_SETTINGS}`);
  try {
    await client.exec(CLEAR);
    await buildNewDatabase(inOne, migrationsDir, head.migrations);
    const keys = await client.rows(FOREIGN_KEYS);
    await client.exec(keys.map((k) => `${String(k.drop)};`).join("\n"));
    const triggers = (await client.rows(TRIGGERS)).map((r) => String(r.t));
    await client.exec(triggers.map((t) => `ALTER TABLE ${t} DISABLE TRIGGER USER;`).join("\n") || "SELECT 1");
    const types = new Map<string, string>((await client.rows(`
      SELECT c.relname || '.' || a.attname AS col, format_type(a.atttypid, a.atttypmod) AS type FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped`)).map((r) => [String(r.col), String(r.type)]));

    const accounts: BackupAccount[] = [];
    const counts: Record<string, number> = {};
    let into: { table: string; sql: string } | null = null;
    let rows: string[] = [], bytes = 0, total = 0, end: BackupEnd | null = null;
    const flush = async () => {
      if (!into || !rows.length) return;
      await client.insert(into.sql, `[${rows.join(",")}]`);
      counts[into.table] += rows.length;
      rows = [];
      bytes = 0;
    };
    for (let line = await next(); line !== undefined; line = await next()) {
      if (end) throw cutOff("lines after the last");
      if ((total += line.length) > MAX_TEXT) throw new AccountError("The backup is too big for this site.", 413);
      if (line.startsWith("[")) {
        if (!into) throw cutOff("rows before a table");
        rows.push(line);
        if ((bytes += line.length) >= BATCH_BYTES) await flush();
        continue;
      }
      await flush();
      let part: { account?: BackupAccount } & Partial<BackupTable> & Partial<BackupEnd>;
      try { part = JSON.parse(line); } catch { throw cutOff("a line that is not JSON"); }
      if (part.account) {
        if (!UUID_RE.test(part.account.id) || typeof part.account.email !== "string") throw cutOff("an account with no id or email");
        accounts.push(part.account);
      } else if (part.table) {
        into = { table: part.table, sql: insertSql(part.table, part.columns ?? [], types) };
        counts[part.table] = 0;
      } else if (part.end) end = part as BackupEnd;
      else throw cutOff("a line of no known kind");
    }
    if (!end || end.accounts !== accounts.length || Object.entries(end.end).some(([t, n]) => counts[t] !== n)) throw cutOff("the counts at its end are missing or do not match");

    await client.exec(keys.map((k) => `${String(k.add)};`).join("\n"));
    await client.exec(triggers.map((t) => `ALTER TABLE ${t} ENABLE TRIGGER USER;`).join("\n") || "SELECT 1");
    await client.exec(SEQUENCES);
    await updateDatabase(inOne, migrationsDir);
    await settle({ head, accounts });
    await client.exec("COMMIT");
    return { head, accounts };
  } catch (e) {
    await client.exec("ROLLBACK").catch(() => {});
    throw readable(e);
  }
}

function insertSql(table: string, columns: readonly string[], types: ReadonlyMap<string, string>): string {
  if (!NAME_RE.test(table) || LEFT_OUT_TABLES.includes(table) || !columns.length || columns.some((c) => !NAME_RE.test(c) || !types.has(`${table}.${c}`))) throw cutOff(`${table} is not a table this version had, or has other columns`);
  return `INSERT INTO public."${table}" (${columns.map((c) => `"${c}"`).join(", ")}) OVERRIDING SYSTEM VALUE
    SELECT ${columns.map((c, i) => `(r->>${i})::${types.get(`${table}.${c}`)}`).join(", ")} FROM json_array_elements($1::json) r`;
}

/** Postgres's own complaint about a value, a key or a row means the file is damaged; a lock that never came is not its fault. */
function readable(e: unknown): unknown {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === "55P03") return new AccountError("The site is busy loading players. Try again in a minute.", 409);
  if (typeof code !== "string" || !/^2[23]/.test(code)) return e;
  return cutOff((e as Error).message);
}
