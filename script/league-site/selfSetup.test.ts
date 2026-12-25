/** A site started from a whole site key, on an empty database (PGlite): what it does by itself and what it says when it is up. */
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { TestPg } from "../../server/hosted/testDb";
import { drizzle } from "drizzle-orm/pglite";
import { buildNewDatabase } from "../../server/setup/newDatabase";
import { siteUpSchema } from "../../shared/hosted/connectSite";
import { siteTicket } from "../../shared/hosted/siteKey";
import * as schema from "../../shared/schema";

Object.assign(process.env, { PUBLIC_SITE_URL: "https://elm.onrender.com", TOKEN_ENCRYPTION_KEY: "0".repeat(64), SETUP_CODE: "c0de", NEW_SITE_NAME: "Elm Street" });
const pg = new TestPg();
mock.module("../../server/db.ts", { namedExports: { db: drizzle(pg, { schema }) } });
const sent: { url: string; body: unknown }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => { sent.push({ url: String(url), body: JSON.parse(String(init?.body)) }); return new Response(null, { status: 204 }); };
after(async () => { globalThis.fetch = realFetch; await pg.close(); });

const { setItselfUp } = await import("../../league-site/server/setup/selfSetup");
const { saveSiteSettings, siteSettings } = await import("../../league-site/server/settings");
let built = false, loads = 0;
const hooks = {
  isBuilt: () => built, loadPlayers: () => { loads++; },
  build: async () => { await buildNewDatabase({ exec: (q) => pg.exec(q), rows: async (q) => (await pg.query<Record<string, unknown>>(q)).rows }); built = true; },
};

test("it builds its database, takes its name, loads the players and says it is up, never with the code", async () => {
  await setItselfUp(hooks);
  assert.ok(built);
  assert.equal(loads, 1);
  assert.equal(siteSettings().name, "Elm Street");
  assert.deepEqual(siteSettings().choices.steps, { name: true, values: true, notices: true });
  assert.deepEqual(sent.map((s) => s.body), [{ ticket: siteTicket("c0de"), url: "https://elm.onrender.com" }]);
  assert.ok(siteUpSchema.safeParse(sent[0].body).success);
});

test("a site with an owner is left alone", async () => {
  await saveSiteSettings({ name: "Renamed", adminEmails: ["owner@example.com"] });
  await setItselfUp(hooks);
  assert.equal(siteSettings().name, "Renamed");
  assert.equal(sent.length, 1);
});
