/**
 * Last 3 Years payload (the live draft room's third stats source, Nov 2026): each season's ungated value lines from
 * the season source's own read, combined per player and side. The value-line read is stubbed, so nothing touches a
 * database.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";

const asked: { season: number; basis: string }[] = [];
type Lines = { playerId: string; stats: Record<string, number> }[];
const LINES: Record<number, { hitters: Lines; pitchers: Lines }> = {
  2024: { hitters: [{ playerId: "h", stats: { ab: 500, hits: 150, hr: 30, pa: 560 } }], pitchers: [] },
  2025: { hitters: [{ playerId: "h", stats: { ab: 100, hits: 20, hr: 2, pa: 110 } }], pitchers: [{ playerId: "p", stats: { ip: 60, er: 20, so: 70 } }] },
  2026: { hitters: [], pitchers: [] },
};
mock.module("./actualLines.ts", {
  namedExports: {
    getActualLines: async (season: number, basis: string) => { asked.push({ season, basis }); return LINES[season] ?? { hitters: [], pitchers: [] }; },
  },
});
const { getLastSeasonsLedger, LAST_SEASONS_COUNT } = await import("./lastSeasons");

test("each season's ungated lines, summed per player and side; a season with no lines yet is left out of the label", async () => {
  const out = await getLastSeasonsLedger([2024, 2025, 2026]);
  assert.equal(LAST_SEASONS_COUNT, 3);
  assert.deepEqual(asked, [{ season: 2024, basis: "display" }, { season: 2025, basis: "display" }, { season: 2026, basis: "display" }]);
  assert.deepEqual(out.seasons, [2024, 2025]);
  assert.deepEqual([out.hitters.h.AB, out.hitters.h.H, out.hitters.h.HR, out.hitters.h.PA], [600, 170, 32, 670]);
  assert.deepEqual([out.pitchers.p.OUTS, out.pitchers.p.ER, out.pitchers.p.K_P], [180, 20, 70]);
  assert.equal(out.pitchers.h, undefined);
  assert.equal(out.hitters.p, undefined);
});
