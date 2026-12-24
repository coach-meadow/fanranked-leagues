/**
 * L23: CategoryStandings.tsx's roto board math moved into scoringFormats (rotoCategoryRanks,
 * rotoPointsIn, rotoPointsOver, rotoTeamCount). The reference functions are the component's old inline code, copied
 * verbatim; every case runs through both and must agree exactly.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { rotoCategoryRanks, rotoPointsIn, rotoPointsOver, rotoRankBand, rotoSharedRanks, rotoStandings, rotoTeamCount, type StatLine } from "./scoringFormats";

// ── Reference copies of CategoryStandings.tsx before the move (main at d57fac5) ────────────────────────────────
function oldRankIn(data: any, cats: string[]) {
  const rankIn = new Map<string, Map<string, { value: number | null; rank: number }>>();
  for (const c of cats) {
    const lines: { franchiseId: string; value: number | null; points: number }[] = data.standings.categories[c] ?? [];
    const ordered = [...lines].sort((a, b) => b.points - a.points);
    const m = new Map<string, { value: number | null; rank: number }>();
    ordered.forEach((l, i) => m.set(l.franchiseId, { value: l.value, rank: i + 1 }));
    rankIn.set(c, m);
  }
  return rankIn;
}
const oldPtsOf = (data: any, fid: string, cs: string[]) => cs.reduce((sum, c) => sum + Number((data.standings.categories[c] ?? []).find((l: any) => l.franchiseId === fid)?.points ?? 0), 0);
const oldPointsOf = (data: any, c: string, fid: string) => Number((data.standings.categories[c] ?? []).find((l: any) => l.franchiseId === fid)?.points ?? 0);

const CATS = ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K_P", "ERA", "WHIP"];
function league(n: number, seed: number) {
  return Array.from({ length: n }, (_, i) => {
    const k = (i * 7 + seed) % 5; // repeats make ties
    const totals: StatLine = { R: 50 + k * 3, HR: 10 + (i % 3), RBI: 40 + k, SB: (i + seed) % 4, AB: 400 + k * 10, H: 100 + k * 4, W: 5 + (i % 2), SV: k, K_P: 100 + i, OUTS: i === 0 && seed % 2 ? 0 : 300 + k * 9, ER: 40 + k, H_P: 90 + i, BB_P: 30 };
    return { franchiseId: `f${i}`, totals };
  });
}

test("roto board helpers match CategoryStandings' old inline math", () => {
  for (const n of [2, 4, 8, 10, 12, 14]) for (let seed = 0; seed < 4; seed++) {
    const standings = rotoStandings(league(n, seed), CATS);
    const data = JSON.parse(JSON.stringify({ standings })); // the client reads it over JSON
    const cats = [...CATS, "MISSING"];
    assert.deepEqual(rotoCategoryRanks(data.standings.categories, cats), oldRankIn(data, cats));
    const fids = [...standings.totals.map((t) => t.franchiseId), "nobody"];
    for (const fid of fids) {
      for (const c of cats) assert.equal(rotoPointsIn(data.standings.categories, c, fid), oldPointsOf(data, c, fid));
      for (const cs of [CATS.slice(0, 5), CATS.slice(5), cats, []]) assert.equal(rotoPointsOver(data.standings.categories, fid, cs), oldPtsOf(data, fid, cs));
    }
    assert.equal(rotoTeamCount(data.standings), n);
  }
});

test("rotoTeamCount: the team count the first place pays, from the totals or the category lines", () => {
  assert.equal(rotoTeamCount({ categories: {}, totals: [] }), 0);
  assert.equal(rotoTeamCount({ categories: { HR: [{ franchiseId: "a", value: 1, points: 3 }, { franchiseId: "b", value: 0, points: 2 }, { franchiseId: "c", value: null, points: 1 }] } }), 3);
  assert.equal(rotoTeamCount(rotoStandings(league(12, 1), CATS)), 12);
});

test("rotoCategoryRanks: most points ranks first, a missing team is absent", () => {
  const cats = { HR: [{ franchiseId: "a", value: 1, points: 1 }, { franchiseId: "b", value: 5, points: 3 }, { franchiseId: "c", value: 3, points: 2 }] };
  const r = rotoCategoryRanks(cats, ["HR", "SB"]);
  assert.deepEqual(r.get("HR")?.get("b"), { value: 5, rank: 1 });
  assert.deepEqual(r.get("HR")?.get("a"), { value: 1, rank: 3 });
  assert.equal(r.get("SB")?.size, 0);
  assert.equal(rotoPointsOver(cats, "c", ["HR", "SB"]), 2);
  assert.equal(rotoPointsIn(cats, "SB", "c"), 0);
});

test("rotoRankBand marks the top three, and the bottom three once more than six teams keep the two apart", () => {
  const n12 = Array.from({ length: 12 }, (_, i) => rotoRankBand(i + 1, 12));
  assert.deepEqual(n12, ["top", "top", "top", null, null, null, null, null, null, "bottom", "bottom", "bottom"]);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((r) => rotoRankBand(r, 6)), ["top", "top", "top", null, null, null]);
  assert.deepEqual([3, 4, 5, 6, 7].map((r) => rotoRankBand(r, 7)), ["top", null, "bottom", "bottom", "bottom"]);
});

test("shared ranks: tied teams hold one place and the next team counts them all", () => {
  const line = (franchiseId: string, value: number | null, points: number) => ({ franchiseId, value, points });
  const ranks = rotoSharedRanks({ ERA: [line("a", 2.5, 4), line("b", 3, 2.5), line("c", 3, 2.5), line("d", null, 1)] }, ["ERA", "MISSING"]);
  assert.deepEqual(["a", "b", "c", "d"].map((f) => ranks.get("ERA")!.get(f)!.rank), [1, 2, 2, 4]);
  assert.equal(ranks.get("ERA")!.get("nobody"), undefined);
  assert.equal(ranks.get("MISSING")!.size, 0);
});
