/** The count a league site sends once a day, on a new site's database (PGlite): what is in it, when it goes and its switch. */
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { TestPg } from "../../server/hosted/testDb";
import { drizzle } from "drizzle-orm/pglite";
import { buildNewDatabase } from "../../server/setup/newDatabase";
import { siteCountSchema } from "../../shared/hosted/siteCount";
import * as schema from "../../shared/schema";

process.env.PUBLIC_SITE_URL = "https://league.example";
process.env.TOKEN_ENCRYPTION_KEY = "0".repeat(64);
process.env.SITE_VERSION = "1.4.0";

const pg = new TestPg();
await buildNewDatabase({ exec: (q) => pg.exec(q), rows: async (q) => (await pg.query<Record<string, unknown>>(q)).rows });
const db = drizzle(pg, { schema });
mock.module("../../server/db.ts", { namedExports: { db } });
const sent: { url: string; body: Record<string, unknown> }[] = [];
let answers = 204;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => { sent.push({ url: String(url), body: JSON.parse(String(init?.body)) }); return new Response(null, { status: answers }); };
after(async () => { globalThis.fetch = realFetch; await pg.close(); });

const { sendDailyCount } = await import("../../league-site/server/health/dailyCount");
const { saveSiteSettings } = await import("../../league-site/server/settings");
const { createHostedLeague } = await import("../../server/hosted/leagueCreate");
const at = (day: string) => new Date(`${day}T12:00:00Z`);

test("nothing is sent before the owner has been through setup", async () => {
  await saveSiteSettings({ name: "Elm Street", adminEmails: ["owner@example.com"] });
  assert.equal(await sendDailyCount(at("2027-01-01")), null);
  assert.equal(sent.length, 0);
});

test("a day's count is the version, the leagues and the teams with someone in them, once", async () => {
  await db.insert(schema.users).values([{ id: "owner", email: "owner@example.com" }]);
  for (const name of ["One", "Two"]) await createHostedLeague(db as never, { id: "owner", email: "owner@example.com" } as never, { name, leagueType: "dynasty", teamCount: 10 });
  await saveSiteSettings({ choices: { finished: true } });
  await sendDailyCount(at("2027-01-01"));
  await sendDailyCount(at("2027-01-01"));
  assert.equal(sent.length, 1);
  const { site, ...rest } = sent[0].body;
  assert.deepEqual(rest, { version: "1.4.0", leagues: 2, teams: 2 }, "and no name or email");
  assert.ok(siteCountSchema.safeParse(sent[0].body).success);
  await sendDailyCount(at("2027-01-02"));
  assert.equal(sent[1].body.site, site, "the same site the next day");
});

test("a count that did not go through is tried again, and one turned off is never sent", async () => {
  answers = 500;
  assert.equal(await sendDailyCount(at("2027-01-03")), null);
  answers = 204;
  assert.equal((await sendDailyCount(at("2027-01-03")))?.leagues, 2);
  await saveSiteSettings({ choices: { noDailyCount: true } });
  const before = sent.length;
  assert.equal(await sendDailyCount(at("2027-01-04")), null);
  assert.equal(sent.length, before);
});
