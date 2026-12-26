/** A site started from a whole site key whose first boot could not build its database: the Build press finishes the rest. */
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { TestPg } from "../../server/hosted/testDb";
import { drizzle } from "drizzle-orm/pglite";
import { buildNewDatabase } from "../../server/setup/newDatabase";
import * as schema from "../../shared/schema";

Object.assign(process.env, { PUBLIC_SITE_URL: "https://elm.onrender.com", TOKEN_ENCRYPTION_KEY: "0".repeat(64), SETUP_CODE: "c0de", NEW_SITE_NAME: "Elm Street" });
const pg = new TestPg();
mock.module("../../server/db.ts", { namedExports: { db: drizzle(pg, { schema }) } });
mock.module("../../server/lib/logger.ts", { namedExports: { reportError: () => {} } });
const realFetch = globalThis.fetch;
globalThis.fetch = async () => new Response(null, { status: 204 });
after(async () => { globalThis.fetch = realFetch; await pg.close(); });

const { setItselfUp, buildAndTakeKey } = await import("../../league-site/server/setup/selfSetup");
const { siteSettings } = await import("../../league-site/server/settings");
let built = false, fails = true;
const build = async () => {
  if (fails) throw new Error("the database was not ready");
  await buildNewDatabase({ exec: (q) => pg.exec(q), rows: async (q) => (await pg.query<Record<string, unknown>>(q)).rows });
  built = true;
};

test("a first boot that could not build: the owner's Build press still takes the key's name and free choices", async () => {
  await setItselfUp({ isBuilt: () => built, build, loadPlayers: () => {} });
  assert.equal(built, false);
  fails = false;
  await buildAndTakeKey(build);
  assert.equal(siteSettings().name, "Elm Street");
  assert.deepEqual(siteSettings().choices.steps, { name: true, values: true, notices: true });
});
