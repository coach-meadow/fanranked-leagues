import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { TestPg } from "../../server/hosted/testDb";
import { buildNewDatabase } from "../../server/setup/newDatabase";
import { linesOf } from "../../league-site/server/backup/format";
import type { RestoreClient, Restored } from "../../league-site/server/backup/restore";
import { backupLines } from "../../league-site/server/backup/write";

process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test";
const { restoreBackup, withoutTransactions } = await import("../../league-site/server/backup/restore");

/** The site's own migrations and one more, with a column of every kind that is easy to get wrong. */
const MIGRATIONS = mkdtempSync(join(tmpdir(), "migrations-"));
cpSync(join(process.cwd(), "migrations"), MIGRATIONS, { recursive: true });
writeFileSync(join(MIGRATIONS, "9000_odd.sql"), `BEGIN;
CREATE TABLE odd_values (id serial PRIMARY KEY, nothing text, empty text, json_null jsonb, json jsonb, bytes bytea, words text[],
  number numeric, float double precision, at timestamptz, twice int GENERATED ALWAYS AS (id * 2) STORED);
COMMIT;`);
const HOST = "00000000-0000-4000-8000-000000000001";
const ODD = "two\nlines\r\n\ttab \u2028 \"quoted\" \\N \\ é 😀 {a,b}";

const wrap = (pg: TestPg): RestoreClient => ({
  exec: (sql) => pg.exec(sql),
  rows: async (sql) => (await pg.query<Record<string, unknown>>(sql)).rows,
  insert: (sql, json) => pg.query(sql, [json]),
});

/** Every row of every table, in one order. */
async function contents(client: RestoreClient) {
  const all: Record<string, unknown[]> = {};
  for (const { tablename: t } of await client.rows("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")) {
    const rows = await client.rows(`SELECT t::text AS row FROM public."${t}" t ORDER BY 1`);
    if (rows.length) all[String(t)] = rows.map((r) => r.row);
  }
  return all;
}

const without = (all: Record<string, unknown[]>, ...tables: string[]) => Object.fromEntries(Object.entries(all).filter(([t]) => !tables.includes(t)));

test("a backup holds every row as it was, and a bad one leaves the site as it was", async () => {
  const from = new TestPg(), to = new TestPg();
  try {
    const a = wrap(from), b = wrap(to);
    await buildNewDatabase(a, MIGRATIONS);
    await from.query("INSERT INTO users (id, email, first_name) VALUES ($1, 'host@example.com', $2)", [HOST, ODD]);
    await from.query("INSERT INTO article_comments (slug, user_id, body) VALUES ('s', $1, $2)", [HOST, ODD]);
    // A comment's user comes after it in the file.
    await from.query("INSERT INTO article_comments (slug, user_id, body, parent_id) SELECT 's', user_id, '', id FROM article_comments");
    await a.exec(`
      INSERT INTO odd_values (empty, json_null, json, bytes, words, number, float, at) VALUES
        ('', 'null', '{"a": [1, null, "\\\\n"]}', '\\\\x00ff0a', ARRAY['a,b', NULL, '"c"', ''], 1.50, 0.1::float8 + 0.2::float8, '2026-12-22 01:02:03.123456+00');
      INSERT INTO user_discord_links (user_id, discord_user_id, discord_username, access_token, refresh_token) VALUES ('${HOST}', '1', 'host', 'a secret', 'another secret');`);

    const file = async () => {
      let text = "";
      for await (const part of backupLines(a, { madeAt: "2026-12-22T00:00:00.000Z", site: "Proof", owner: "host@example.com", version: "1.0.0" }, [{ id: HOST, email: "host@example.com", name: ODD }])) text += part;
      return text;
    };
    const good = await file();
    assert.ok(!/a secret|another secret/.test(good), "a sign-in to another service is in the file");

    let settled = 0;
    const load = (text: string, dir = MIGRATIONS, settle = async (_r: Restored) => { settled++; }) => restoreBackup(b, Readable.from([Buffer.from(text)]), dir, settle);

    const lines = good.split("\n");
    const comment = lines.findIndex((l) => l.startsWith('{"table":"article_comments"')) + 1;
    const bad: [string, string, RegExp][] = [
      ["something else", "hello\nthere\n", /not a backup/],
      ["nothing", "", /not a backup/],
      ["cut off between rows", lines.slice(0, -2).join("\n"), /damaged/],
      ["cut off inside one", good.slice(0, good.length * 0.7 | 0), /damaged/],
      ["a row gone", lines.filter((_, i) => i !== comment).join("\n"), /damaged/],
      ["a row pointing nowhere", lines.map((l, i) => (i === comment ? l.replace(HOST, HOST.replace(/1$/, "2")) : l)).join("\n"), /damaged/],
      ["a table of its own", good.replace('{"table":"article_comments"', '{"table":"pg_authid"'), /damaged/],
      ["a newer version", good.replace('"migrations":[', '"migrations":["9001_later.sql",'), /newer version of the site \(1\.0\.0\)/],
    ];
    for (const [what, text, says] of bad) await assert.rejects(load(text), says, what);
    assert.equal(settled, 0, "accounts made from a bad file");
    assert.deepEqual(await contents(b), {}, "something was left behind");
    assert.equal((await b.rows("SELECT 1 FROM pg_tables WHERE schemaname = 'public'")).length, 0);

    await assert.rejects(load(good, MIGRATIONS, async () => { throw new Error("no accounts"); }), /no accounts/);
    assert.equal((await b.rows("SELECT 1 FROM pg_tables WHERE schemaname = 'public'")).length, 0, "the accounts failed and the rows stayed");

    // A site that is one version on: the tables are built as they were, loaded, then brought up to date.
    const later = mkdtempSync(join(tmpdir(), "migrations-"));
    cpSync(MIGRATIONS, later, { recursive: true });
    writeFileSync(join(later, "9001_later.sql"), "BEGIN; ALTER TABLE users ADD COLUMN later text; UPDATE users SET later = 'from ' || email; COMMIT;");
    await load(good, later);
    assert.deepEqual(await b.rows("SELECT later FROM users"), [{ later: "from host@example.com" }]);

    // And over a site already built.
    const { accounts } = await load(good);
    assert.deepEqual(accounts, [{ id: HOST, email: "host@example.com", name: ODD }]);
    assert.equal(settled, 2);
    const [was, is] = [await contents(a), await contents(b)];
    assert.deepEqual(without(is, "league_site_migrations", "user_discord_links"), without(was, "league_site_migrations", "user_discord_links"));
    assert.deepEqual(await b.rows("SELECT access_token, refresh_token FROM user_discord_links"), [{ access_token: "", refresh_token: null }]);
    await b.exec("INSERT INTO odd_values (empty) VALUES ('next')");
    assert.deepEqual(await b.rows("SELECT id, twice FROM odd_values WHERE empty = 'next'"), [{ id: 2, twice: 4 }], "numbers go on from the last one");
    const keys = "SELECT conrelid::regclass::text || conname || pg_get_constraintdef(oid) AS c FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1";
    assert.deepEqual(await b.rows(keys), await a.rows(keys), "a rule was not put back");
  } finally {
    await from.close();
    await to.close();
  }
});

test("a migration's own transaction is taken out, and a function's BEGIN is not", () => {
  assert.equal(withoutTransactions("BEGIN;\nSET LOCAL lock_timeout = '5s';\nSELECT 1;\nCOMMIT;\n").trim(), "SET LOCAL lock_timeout = '5s';\nSELECT 1;");
  const fn = "CREATE FUNCTION f() RETURNS int AS $$\nBEGIN\n  RETURN 1;\nEND $$ LANGUAGE plpgsql;";
  assert.equal(withoutTransactions(fn), fn);
});

test("lines come whole, however the stream is cut", async () => {
  const bytes = Buffer.from("one\ntwo é\u2028 more\n\nlast");
  const lines: string[] = [];
  for await (const l of linesOf(Readable.from([...bytes].map((b) => Buffer.from([b]))))) lines.push(l);
  assert.deepEqual(lines, ["one", "two é\u2028 more", "", "last"]);
});
