import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { TWO_WAY_PLAYERS } from "@shared/baseball/twoWayPlayers";

mock.module("../db.ts", { namedExports: { db: {} } });
const { placesFrom, setValueSources, valuePlaces, valueSourceNames } = await import("./valueOrder");
const { boardPlaces, compareOnBoard, valuesFirst } = await import("./pool");

const rows = [{ id: "a", mlbamId: "1", name: "A", consensusRank: 1 }, { id: "b", mlbamId: "2", name: "B", consensusRank: 2 }, { id: "c", mlbamId: null, name: "C" }];
const row = (mlbamId: number, rank: number) => ({ mlbamId, rank, dollars: null });
const everyone = { has: () => true };

test("no source plugged in, as on Fantasy Baseball Leagues: no places, and the board's own comparison comes back untouched", async () => {
  assert.equal(await valuePlaces(null, rows), null);
  const compare = compareOnBoard("dynasty");
  assert.equal(valuesFirst(null, compare), compare);
  assert.deepEqual(boardPlaces(rows, everyone, "dynasty"), { a: 1, b: 2, c: 3 });
});

test("a site's values come first and the players they leave out keep the board's order", () => {
  assert.deepEqual(boardPlaces(rows, everyone, "dynasty", new Set(), new Map([["b", 1]])), { b: 1, a: 2, c: 3 });
});

test("a later source places only the players the earlier ones left out", () => {
  assert.deepEqual(Array.from(placesFrom([[row(2, 7)], [row(2, 9), row(1, 1)]], rows)), [["b", 1], ["a", 2]]);
});

test("a two-way player: listed twice, bat then arm; listed once, both", () => {
  const t = TWO_WAY_PLAYERS[0], id = Number(t.mlbamId);
  const his = [{ id: t.pitcherId, mlbamId: t.mlbamId }, { id: t.hitterId, mlbamId: t.mlbamId }, rows[0]];
  assert.deepEqual(Array.from(placesFrom([[row(id, 3), row(1, 2), row(id, 1)]], his).keys()), [t.pitcherId, "a", t.hitterId]);
  assert.deepEqual(new Set(Array.from(placesFrom([[row(id, 1), row(1, 2)]], his).keys()).slice(0, 2)), new Set([t.hitterId, t.pitcherId]));
});

test("a source that fails is passed over, and read again next time when nothing else answered", async () => {
  const warn = mock.method(console, "warn", () => {});
  let calls = 0;
  const broken = { name: "Key", load: async () => { calls++; throw new Error("down"); } };
  setValueSources([broken]);
  assert.deepEqual(valueSourceNames(), ["Key"]);
  assert.equal(await valuePlaces(null, rows), null);
  assert.equal(await valuePlaces(null, rows), null);
  assert.equal(calls, 2);
  setValueSources([broken, { name: "Stats", load: async () => [row(2, 1)] }]);
  assert.deepEqual(Array.from((await valuePlaces(null, rows))!), [["b", 1]]);
  setValueSources([]);
  warn.mock.restore();
});
