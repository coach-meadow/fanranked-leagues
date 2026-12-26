import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { TestPg } from "../../server/hosted/testDb";
import { drizzle } from "drizzle-orm/pglite";
import { buildNewDatabase } from "../../server/setup/newDatabase";
import { SITE_SOURCES } from "../../shared/hosted/siteSources";

process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test";

const pg = new TestPg();
await buildNewDatabase({ exec: (sql) => pg.exec(sql), rows: async (sql) => (await pg.query<Record<string, unknown>>(sql)).rows });
mock.module("../../server/db.ts", { namedExports: { db: drizzle(pg), pool: {} } });
const { forgetAnswers, siteSources } = await import("../../league-site/server/setup/sources");
const { loadSiteSettings, saveSiteSettings } = await import("../../league-site/server/settings");
const { saveValueSettings, noteProblem } = await import("../../league-site/server/values/store");
const { saveProjections } = await import("../../league-site/server/values/projections");
const { valueSeason } = await import("../../league-site/server/values/current");
after(() => pg.close());

const asked: string[] = [];
let savantUp = true;
mock.method(globalThis, "fetch", async (url: string) => {
  asked.push(new URL(url).host);
  if (url.includes("savant") && !savantUp) throw new Error("down");
  return new Response("{}");
});

test("before the database is built: MLB is tried, and what setup has yet to choose waits", async () => {
  const now = await siteSources(false);
  assert.deepEqual(Object.keys(now).sort(), SITE_SOURCES.map((s) => s.id).sort());
  assert.deepEqual([now.scores.state, now.splits.state, now.values.state, now.database.state, now.projections.state], ["working", "working", "waiting", "waiting", "waiting"]);
  assert.deepEqual(asked.sort(), ["baseballsavant.mlb.com", "statsapi.mlb.com"]);
  await siteSources(false);
  assert.equal(asked.length, 2, "opening the page again asks nobody");
});

test("a built site: what is in use, what is off and what went wrong", async () => {
  await loadSiteSettings();
  await saveSiteSettings({ choices: { steps: { values: true }, noDailyCount: true } });
  await saveValueSettings({ source: "sheet" });
  savantUp = false; forgetAnswers();
  let now = await siteSources(true);
  assert.deepEqual([now.values.using, now.values.state], ["Your Spreadsheet", "on"]);
  assert.deepEqual([now.splits.state, now.splits.note], ["problem", "Baseball Savant did not answer."]);
  assert.deepEqual([now.email, now.dailyCount.state, now.players.state, now.projections.state], [{ using: null, state: "off" }, "off", "waiting", "off"]);
  await saveProjections("hitters", valueSeason(), [{ mlbamId: 592450, stats: { ab: 1 } }]);
  assert.deepEqual([(await siteSources(true)).projections.using, (await siteSources(true)).projections.note], ["Your Spreadsheet", `${valueSeason()}: 1 hitters, 0 pitchers`]);
  await saveProjections("hitters", valueSeason() - 1, []);
  assert.equal((await siteSources(true)).projections.state, "off", "last year's show nowhere");
  await noteProblem("no answer");
  now = await siteSources(true);
  assert.deepEqual([now.values.state, now.values.note], ["problem", "no answer"]);
  for (const s of SITE_SOURCES) if (now[s.id].using) assert.ok((s.from as readonly string[]).includes(now[s.id].using!), `${s.id}: ${now[s.id].using}`);
});
