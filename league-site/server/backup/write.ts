/** Writes a site's backup, a little at a time, from one unchanging view of the database. */
import type { SetupClient } from "../../../server/setup/newDatabase";
import { BACKUP_FORMAT, BLANKED_COLUMNS, LEFT_OUT_TABLES, type BackupAccount, type BackupEnd, type BackupHead } from "./format";

/** About how much of a table is held at once. */
const BATCH_BYTES = 1_000_000;
const MAX_ROWS = 5_000;

const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Text that reads back the same on any server. */
export const PLAIN_TEXT_SETTINGS = "SET LOCAL TimeZone = 'UTC'; SET LOCAL DateStyle = 'ISO, YMD'; SET LOCAL IntervalStyle = 'postgres'; SET LOCAL extra_float_digits = 1; SET LOCAL bytea_output = 'hex';";

export async function* backupLines(client: SetupClient, about: Omit<BackupHead, "leagueSiteBackup" | "migrations">, accounts: readonly BackupAccount[]): AsyncGenerator<string> {
  await client.exec(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; ${PLAIN_TEXT_SETTINGS}`);
  try {
    const migrations = (await client.rows("SELECT file FROM public.league_site_migrations ORDER BY file")).map((r) => String(r.file));
    yield `${JSON.stringify({ leagueSiteBackup: BACKUP_FORMAT, ...about, migrations } satisfies BackupHead)}\n`;
    for (const account of accounts) yield `${JSON.stringify({ account })}\n`;

    const tables = await client.rows(`
      SELECT c.relname AS name, array_to_json(array_agg(a.attname ORDER BY a.attnum))::text AS columns
      FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' GROUP BY c.relname ORDER BY c.relname`);
    const counts: BackupEnd["end"] = {};
    for (const t of tables) {
      const table = String(t.name);
      if (LEFT_OUT_TABLES.includes(table)) continue;
      const columns = JSON.parse(String(t.columns)) as string[];
      const values = columns.map((c) => {
        const blank = BLANKED_COLUMNS[`${table}.${c}`];
        return blank === undefined ? `${quoted(c)}::text` : blank === null ? "NULL" : `'${blank}'`;
      });
      yield `${JSON.stringify({ table, columns })}\n`;
      counts[table] = 0;
      await client.exec(`DECLARE backup_rows NO SCROLL CURSOR FOR SELECT array_to_json(ARRAY[${values.join(", ")}]::text[])::text AS line FROM public.${quoted(table)}`);
      // A row can be a few bytes or hundreds of KB: each batch is sized by the one before it.
      for (let ask = 10; ;) {
        const rows = await client.rows(`FETCH ${ask} FROM backup_rows`);
        if (!rows.length) break;
        const text = rows.map((r) => `${String(r.line)}\n`).join("");
        counts[table] += rows.length;
        ask = Math.max(1, Math.min(MAX_ROWS, Math.floor((rows.length * BATCH_BYTES) / text.length)));
        yield text;
      }
      await client.exec("CLOSE backup_rows");
    }
    yield `${JSON.stringify({ end: counts, accounts: accounts.length } satisfies BackupEnd)}\n`;
  } finally {
    // Read only: there is nothing to keep, whether it finished or the download stopped.
    await client.exec("ROLLBACK").catch(() => {});
  }
}
