import { test } from "node:test";
import assert from "node:assert/strict";
import { countQueries, createTestDb } from "./testDb";
import { draftPoolTags, draftTagFor, poolRowTags } from "./draftPoolTags";

test("draftTagFor: IL from the live feed or the injury text; prospect only off an active MLB roster", () => {
  assert.deepEqual(draftTagFor({ injuryStatus: "10-Day IL", level: "MLB" }), { onIl: true, prospect: false });
  assert.deepEqual(draftTagFor({ injuryStatus: null, level: "MLB" }, { code: "D60", description: "Injured 60-Day", il: true }), { onIl: true, prospect: false });
  // The live feed wins over stale text.
  assert.deepEqual(draftTagFor({ injuryStatus: "10-Day IL", level: "MLB" }, { code: "A", description: "Active", il: false }), { onIl: false, prospect: false });
  // A prospect or minor leaguer who is not active in the majors.
  assert.deepEqual(draftTagFor({ isProspect: true, level: "AA" }), { onIl: false, prospect: true });
  assert.deepEqual(draftTagFor({ isProspect: false, level: "AAA" }), { onIl: false, prospect: true });
  assert.deepEqual(draftTagFor({ isProspect: true, level: null }), { onIl: false, prospect: true });
  assert.deepEqual(draftTagFor({ isProspect: true, level: "AAA" }, { code: "RM", description: "Reassigned to Minors", il: false }), { onIl: false, prospect: true });
  // A prospect already active in the majors is just a player.
  assert.deepEqual(draftTagFor({ isProspect: true, level: "MLB" }), { onIl: false, prospect: false });
  assert.deepEqual(draftTagFor({ isProspect: true, level: "AAA" }, { code: "A", description: "Active", il: false }), { onIl: false, prospect: false });
  assert.deepEqual(draftTagFor({ isProspect: false, level: "MLB" }), { onIl: false, prospect: false });
  assert.deepEqual(draftTagFor(null), { onIl: false, prospect: false });
});

test("draftPoolTags + poolRowTags: the pool payload carries onIl and prospect per player", async () => {
  const { client, db } = await createTestDb() as any;
  await client.exec(`INSERT INTO players (id, name, team, mlbam_id, is_prospect, injury_status, level) VALUES
    ('tg-il', 'Hurt Guy', 'NYY', '1001', false, '15-Day IL', 'MLB'),
    ('tg-live', 'Feed Hurt', 'LAD', '1002', false, null, 'MLB'),
    ('tg-pro', 'Farm Kid', 'SEA', '1003', true, null, 'AA'),
    ('tg-up', 'Called Up', 'SEA', '1004', true, null, 'AAA'),
    ('tg-ok', 'Plain Vet', 'BOS', '1005', false, null, 'MLB')`);
  const live = new Map([[1002, { code: "D10", description: "Injured 10-Day", il: true }], [1004, { code: "A", description: "Active", il: false }], [1005, { code: "A", description: "Active", il: false }]]);
  const tags = await draftPoolTags(db, ["tg-il", "tg-live", "tg-pro", "tg-up", "tg-ok", "tg-missing"], { live });
  const rows = ["tg-il", "tg-live", "tg-pro", "tg-up", "tg-ok", "tg-missing"].map((id) => ({ id, ...poolRowTags(tags, id) }));
  assert.deepEqual(rows, [
    { id: "tg-il", onIl: true, prospect: false },
    { id: "tg-live", onIl: true, prospect: false },
    { id: "tg-pro", onIl: false, prospect: true },
    { id: "tg-up", onIl: false, prospect: false },
    { id: "tg-ok", onIl: false, prospect: false },
    { id: "tg-missing", onIl: false, prospect: false },
  ]);
  // No feed at all: the text and the affiliate level decide.
  const offline = await draftPoolTags(db, ["tg-live", "tg-up"], { live: null });
  assert.deepEqual([poolRowTags(offline, "tg-live"), poolRowTags(offline, "tg-up")], [{ onIl: false, prospect: false }, { onIl: false, prospect: true }]);
  assert.equal((await draftPoolTags(db, [], { live: null })).size, 0);
});

test("draftPoolTags: with no live map passed, the shared 40-man cache supplies the IL flag", async () => {
  const { resetAvailabilityCache } = await import("./availability");
  resetAvailabilityCache();
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: any) => {
    const u = String(url);
    const body = u.includes("/teams?sportId=1") ? { teams: [{ id: 147 }] }
      : u.includes("/roster") ? { roster: [{ person: { id: 2001 }, status: { code: "D15", description: "Injured 15-Day" } }] }
      : {};
    return { json: async () => body } as any;
  }) as any;
  try {
    const { client, db } = await createTestDb() as any;
    await client.exec(`INSERT INTO players (id, name, team, mlbam_id, is_prospect, injury_status, level) VALUES ('tg-feed', 'Feed Only', 'NYY', '2001', false, null, 'MLB')`);
    const tags = await draftPoolTags(db, ["tg-feed"]);
    assert.deepEqual(poolRowTags(tags, "tg-feed"), { onIl: true, prospect: false });
  } finally { globalThis.fetch = real; resetAvailabilityCache(); }
});

test("draftTagFor: a college, high school or overseas player is tagged a prospect, like a minor leaguer", () => {
  for (const level of ["NCAA", "HS", "NPB", "KBO", "CPBL"]) assert.deepEqual(draftTagFor({ isProspect: false, level, team: "FA" }), { onIl: false, prospect: true }, level);
  assert.deepEqual(draftTagFor({ isProspect: false, level: "MLB" }), { onIl: false, prospect: false });
});

test("draftTagFor: every minor-league status code counts as in the minors (audit RO8)", () => {
  for (const code of ["OPT", "ASG", "DEV", "TAX", "RM", "MIN"]) assert.deepEqual(draftTagFor({ isProspect: false, level: "MLB" }, { code, description: code, il: false }), { onIl: false, prospect: true }, code);
  assert.deepEqual(draftTagFor({ isProspect: false, level: "MLB" }, { code: "DES", description: "Designated for Assignment", il: false }), { onIl: false, prospect: false });
});

test("draftPoolTags: a whole pool's tags are one query, however many players it lists", async () => {
  const { client, db } = await createTestDb() as any;
  await client.exec(`INSERT INTO players (id, name, team, injury_status, level) SELECT 'big-' || i, 'P' || i, 'NYY', CASE WHEN i % 10 = 0 THEN '10-Day IL' END, 'MLB' FROM generate_series(1, 2500) i`);
  const ids = Array.from({ length: 2600 }, (_, i) => `big-${i + 1}`);
  const n = countQueries(client);
  const tags = await draftPoolTags(db, [...ids, ids[0], "it's {odd}, \"quoted\""], { live: null });
  assert.equal(n.q, 1);
  assert.equal(tags.size, 250);
  assert.deepEqual(tags.get("big-2500"), { onIl: true, prospect: false });
});
