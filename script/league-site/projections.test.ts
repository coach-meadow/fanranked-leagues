/** A host's own projections, from the spreadsheet to what the league's screens ask for. */
import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import { TestPg } from "../../server/hosted/testDb";
import { drizzle } from "drizzle-orm/pglite";
import { buildNewDatabase } from "../../server/setup/newDatabase";

process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test";

const pg = new TestPg();
await buildNewDatabase({ exec: (sql) => pg.exec(sql), rows: async (sql) => (await pg.query<Record<string, unknown>>(sql)).rows });
mock.module("../../server/db.ts", { namedExports: { db: drizzle(pg), pool: {} } });
// What the league site's bundle does (script/league-site/boundary.ts SWAPS).
const site = await import("../../league-site/server/swaps/frankValues");
mock.module("../../server/hosted/frankValues.ts", { namedExports: { ...site } });
mock.module("../../server/hosted/frankPricing.ts", { namedExports: { ...(await import("../../league-site/server/swaps/frankPricing")) } });
const { loadProjections, removeProjections } = await import("../../league-site/server/values/change");
const { valueSeason } = await import("../../league-site/server/values/current");
const { seasonLongProjections } = await import("../../server/hosted/lineupProjections");
const { roomProjections } = await import("../../server/hosted/draftRoomStatLines");
const { db } = await import("../../server/db");

const SEASON = valueSeason();
const HITTERS = "Name,MLBAMID,AB,H,HR,BB\nAaron Judge,592450,530,155,49,108\nNobody Real,,500,140,20,50";
const PITCHERS = "Name,IP,ERA,SO,W\nTarik Skubal,195,2.5,235,16\nShohei Ohtani,130,3,160,10";
const LEAGUE = { kind: "dynasty", teamCount: 2, seasonYear: SEASON, settings: {} };
const DRAFT = { rounds: 20, draftOrder: ["a", "b"], mode: "live", type: "startup" };

before(async () => {
  await pg.exec(`insert into players (id, name, team, positions, mlbam_id, age) values
    ('judge', 'Aaron Judge', 'NYY', '{OF}', '592450', 27), ('skubal', 'Tarik Skubal', 'DET', '{SP}', '669373', 27)`);
});
after(() => pg.close());

test("nothing uploaded: no projections anywhere", async () => {
  assert.equal(await site.preseasonReady(SEASON), false);
  assert.equal((await site.getLeagueProjectionSet()).kind, "ros");
  assert.equal(await roomProjections(LEAGUE, DRAFT, false), null);
});

test("two sheets, one a side: the draft room, team page and player card read them; no dollars appear", async () => {
  const hitters = await loadProjections(HITTERS), pitchers = await loadProjections(PITCHERS);
  assert.deepEqual([hitters.side, hitters.saved, hitters.problems.map((p) => p.line)], ["hitters", 1, [3]]);
  assert.deepEqual([pitchers.side, pitchers.saved], ["pitchers", 1]);

  assert.deepEqual(await site.getLeagueProjectionSet(), { kind: "preseason", season: SEASON, modelVersion: "given" });
  const { hitters: [judge], pitchers: [skubal] } = await site.getValueLines(SEASON, "preseason");
  assert.deepEqual([judge.playerId, judge.name, judge.stats.hr, skubal.playerId, skubal.stats.so], ["judge", "Aaron Judge", 49, "skubal", 235]);
  assert.deepEqual(await site.getValueLines(SEASON + 1, "preseason"), { hitters: [], pitchers: [] }, "another season has none");

  const room = await roomProjections(LEAGUE, DRAFT, false);
  assert.deepEqual([room?.season, room?.dollars.size, room?.book.get("judge")?.hitter?.HR], [SEASON, 0, 49]);
  const team = await seasonLongProjections(db, { today: `${SEASON - 1}-12-26`, season: SEASON, players: [{ id: "judge", team: "NYY", mlbamId: 592450 }, { id: "skubal", team: "DET", mlbamId: 669373 }] });
  assert.deepEqual([team.available, team.lines.get("judge")?.HR, team.lines.get("skubal")?.OUTS], [true, 49, 585]);
});

test("a new sheet replaces its own side only, and removing them takes them off every screen", async () => {
  await loadProjections("Name,AB,H,HR\nAaron Judge,500,150,40");
  assert.equal((await site.getValueLines(SEASON, "preseason")).hitters[0].stats.hr, 40);
  assert.equal((await site.getValueLines(SEASON, "preseason")).pitchers.length, 1);
  await assert.rejects(loadProjections("Name,AB,H\nNobody Real,1,1"), /None of the players/);
  assert.equal((await site.getValueLines(SEASON, "preseason")).hitters.length, 1, "a refused sheet changes nothing");
  await removeProjections();
  assert.equal(await site.preseasonReady(SEASON), false);
  assert.equal(await roomProjections(LEAGUE, DRAFT, false), null);
});
