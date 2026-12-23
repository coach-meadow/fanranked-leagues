/**
 * buildPlayerNameMap over a fake db: a run of league syncs downloads the player table once, and a new player or a new
 * name mapping (a moved stamp) loads it again, so a sync never matches against a list that has changed.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { players } from "@shared/schema";

const row = (id: string, name: string, team: string, positions: string[]) =>
  ({ id, name, team, positions, sport: "baseball", level: "MLB", rosterSource: null });

let stamp: Record<string, unknown> = { p_n: "2", p_t: "2026-11-20 21:14:02.11", m_n: "0", m_t: null };
let playerRows = [row("judge", "Aaron Judge", "NYY", ["OF"]), row("skenes", "Paul Skenes", "PIT", ["SP"])];
let mappingRows: { scrapedName: string; playerId: string }[] = [];
const reads = { stamp: 0, players: 0, mappings: 0 };
const db = {
  execute: async () => { reads.stamp++; return { rows: [stamp] }; },
  select: () => ({
    from: (table: unknown) => {
      if (table === players) return { where: async () => { reads.players++; return playerRows; } };
      reads.mappings++;
      return Promise.resolve(mappingRows);
    },
  }),
};
mock.module("../db.ts", { namedExports: { db } });
const { buildPlayerNameMap, matchPlayerFromMap } = await import("./playerMapping");

test("a run of syncs downloads the player table once and shares one map", async () => {
  const first = await buildPlayerNameMap();
  const second = await buildPlayerNameMap();
  const third = await buildPlayerNameMap();
  assert.equal(first, second);
  assert.equal(second, third);
  assert.deepEqual(reads, { stamp: 3, players: 1, mappings: 1 });
  assert.equal(matchPlayerFromMap(first, "Aaron Judge", { position: "OF" })?.id, "judge");
});

test("a new player moves the stamp: the table is read again and he is matched", async () => {
  const before = await buildPlayerNameMap();
  assert.equal(matchPlayerFromMap(before, "Konnor Griffin", { position: "SS" }), null);
  playerRows = [...playerRows, row("griffin", "Konnor Griffin", "PIT", ["SS"])];
  stamp = { ...stamp, p_n: "3", p_t: "2026-11-24 09:00:00.5" };
  const after = await buildPlayerNameMap();
  assert.notEqual(after, before);
  assert.equal(reads.players, 2);
  assert.equal(matchPlayerFromMap(after, "Konnor Griffin", { position: "SS" })?.id, "griffin");
});

test("a new name mapping moves the stamp too", async () => {
  const before = await buildPlayerNameMap();
  mappingRows = [{ scrapedName: "The Judge", playerId: "judge" }];
  stamp = { ...stamp, m_n: "1", m_t: "2026-11-24 09:05:00" };
  const after = await buildPlayerNameMap();
  assert.notEqual(after, before);
  assert.equal(reads.players, 3);
  assert.equal(after.byDbMapping.get("The Judge")?.id, "judge");
  assert.equal(await buildPlayerNameMap(), after);
  assert.equal(reads.players, 3);
});
