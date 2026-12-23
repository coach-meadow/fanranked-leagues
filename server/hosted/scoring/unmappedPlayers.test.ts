/** WP6 6.4: the in-memory list of players the box-score feed named that the mapping cannot place. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { noteUnmappedPlayer, clearUnmappedPlayer, clearUnmappedPlayers, listUnmappedPlayers, unmappedPlayerIds, unmappedPlayerCount, resetUnmappedPlayers, UNMAPPED_CAP } from "./unmappedPlayers";

const T0 = Date.UTC(2027, 5, 1, 12, 0, 0);

beforeEach(() => resetUnmappedPlayers());

test("a sighting is recorded once per id, counts repeat sightings, keeps the first and last time, and fills in a name later", () => {
  noteUnmappedPlayer({ mlbamId: 700001, name: null, team: "NYY" }, T0);
  noteUnmappedPlayer({ mlbamId: 700001, name: "Call Up", team: null }, T0 + 60_000);
  noteUnmappedPlayer({ mlbamId: 700002, name: "Other Guy", team: "BOS" }, T0 + 30_000);
  assert.equal(unmappedPlayerCount(), 2);
  const list = listUnmappedPlayers();
  assert.deepEqual(list.map((p) => p.mlbamId), [700001, 700002], "most recently seen first");
  assert.deepEqual(list[0], { mlbamId: 700001, name: "Call Up", team: "NYY", firstSeenAt: new Date(T0).toISOString(), lastSeenAt: new Date(T0 + 60_000).toISOString(), count: 2 });
  assert.deepEqual(unmappedPlayerIds().sort(), [700001, 700002]);
});

test("an id clears once it maps; clearing a batch reports how many were listed", () => {
  noteUnmappedPlayer({ mlbamId: 1 }, T0);
  noteUnmappedPlayer({ mlbamId: 2 }, T0);
  assert.equal(clearUnmappedPlayer(1), true);
  assert.equal(clearUnmappedPlayer(1), false);
  assert.equal(clearUnmappedPlayers([2, 3]), 1);
  assert.equal(unmappedPlayerCount(), 0);
  noteUnmappedPlayer({ mlbamId: Number.NaN }, T0);
  assert.equal(unmappedPlayerCount(), 0, "a non-numeric id is ignored");
});

test("the list is capped: the entry seen longest ago makes room for a new one", () => {
  for (let i = 1; i <= UNMAPPED_CAP; i++) noteUnmappedPlayer({ mlbamId: 100_000 + i }, T0 + i * 1000);
  assert.equal(unmappedPlayerCount(), UNMAPPED_CAP);
  noteUnmappedPlayer({ mlbamId: 999_999 }, T0 + (UNMAPPED_CAP + 1) * 1000);
  assert.equal(unmappedPlayerCount(), UNMAPPED_CAP);
  const ids = new Set(unmappedPlayerIds());
  assert.ok(ids.has(999_999));
  assert.ok(!ids.has(100_001), "the oldest sighting dropped out");
  assert.ok(ids.has(100_002));
});
