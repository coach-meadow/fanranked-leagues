/** The nightly affiliate sync when MLB's people lookup, the only thing that tells two same-name players apart, fails. */
import { test, mock } from "node:test";
import assert from "node:assert/strict";

const rows = [{ id: "o", name: "Jose Pena", mlbamId: null, level: "NPB", birthDate: "2000-08-14", retired: false, rosterSource: "overseas_list" }];
mock.module("../db.ts", { namedExports: { db: { select: () => ({ from: () => ({ where: async () => rows }) }) } } });
const { syncMinorLeagueRosters } = await import("./affiliateRosters");

const signed = () => new Map([[7, { mlbamId: 7, name: "Jose Pena", birthDate: null, position: "SS", level: "AA", org: "SEA", affiliate: "" }]]);
const run = (fetchJson: (url: string) => Promise<any>) =>
  syncMinorLeagueRosters({ season: 2026, log: () => {}, rosters: { players: signed(), teams: 1, rostered: 1 }, fetchJson } as never);

test("no answer: he waits for the next run instead of getting a second row", async () => {
  const r = await run(async () => { throw new Error("timed out"); });
  assert.deepEqual([r.created, r.skipped], [0, 1]);
});

test("an answer decides it: the same birth date takes the row, another one makes a new player", async () => {
  const born = (birthDate: string) => async () => ({ people: [{ id: 7, birthDate }] });
  assert.equal((await run(born("2000-08-14"))).idBackfilled, 1);
  assert.equal((await run(born("2003-01-02"))).created, 1);
});
