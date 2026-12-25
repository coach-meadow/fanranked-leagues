/**
 * The draft room's outfield tags: only a league with LF / CF / RF spots reads its
 * earned positions for the room's rows; every other league's rows come back untouched, with no read at all.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { withLeagueOutfield } from "./eligibility";

const noDb = new Proxy({}, { get: () => { throw new Error("no read expected"); } }) as any;

test("withLeagueOutfield: a league without LF, CF or RF spots keeps every row as it is and reads nothing", async () => {
  const rows = [{ id: "1", positions: ["OF"] }, { id: "2", positions: ["SS"] }];
  const out = await withLeagueOutfield(noDb, { settings: { roster: { slots: { OF: 5, SS: 1 } } }, seasonYear: 2027 }, rows, (r) => r.id);
  assert.equal(out, rows);
  assert.deepEqual(await withLeagueOutfield(noDb, { settings: { roster: { slots: { LF: 1 } } }, seasonYear: 2027 }, [], (r: { id: string }) => r.id), []);
});
