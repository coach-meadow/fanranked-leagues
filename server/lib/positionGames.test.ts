import { test } from "node:test";
import assert from "node:assert/strict";
import { getCareerTotalsReport, getCareerTotals } from "./positionGames";

test("career totals (audit RO9): a failed lookup is reported and not cached, so the next call asks again", async () => {
  const real = globalThis.fetch;
  let down = true;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    if (down) return { ok: false, status: 503, json: async () => ({}) } as any;
    return { ok: true, json: async () => ({ people: [{ id: 880001, stats: [{ group: { displayName: "hitting" }, splits: [{ stat: { atBats: 42, gamesPlayed: 12 } }] }] }] }) } as any;
  }) as any;
  const warn = console.warn;
  console.warn = () => {};
  try {
    const first = await getCareerTotalsReport([880001]);
    assert.equal(first.totals.size, 0);
    assert.deepEqual([...first.failed], [880001], "the failure is reported");
    down = false;
    const second = await getCareerTotalsReport([880001]);
    assert.equal(calls, 2, "the failed id was not cached as having no career");
    assert.deepEqual(second.totals.get(880001), { ab: 42, ip: 0, games: 12, hitGames: 12, pitchGames: 0 });
    assert.equal(second.failed.size, 0);
    // A good line is cached as before.
    assert.deepEqual((await getCareerTotals([880001])).get(880001), { ab: 42, ip: 0, games: 12, hitGames: 12, pitchGames: 0 });
    assert.equal(calls, 2);
  } finally { globalThis.fetch = real; console.warn = warn; }
});
