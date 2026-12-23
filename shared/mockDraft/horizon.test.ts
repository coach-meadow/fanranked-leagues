import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dynastyWindow, firstSeasonOf, hasHorizon, horizonRanks, horizonValue, windowRead, windowValues,
} from "./horizon";
import { advance, createDraft } from "./engine";
import { DEFAULT_BASEBALL_SLOTS, totalRosterSpots, type PoolPlayer } from "./types";

function player(over: Partial<PoolPlayer>): PoolPlayer {
  return {
    id: "x", name: "X", position: "SS", team: null, bye: null, adp: null, adpStdev: null,
    consensusRank: null, marketRank: null, age: 26, redraftRank: 20, dynastyValueRank: 20, ...over,
  };
}

const hz = (h1: number, h3: number, h5: number, window: number[], season = 2027) => ({ season, h1, h3, h5, window });

test("reads the shipped values; no value math, zeros when none shipped", () => {
  const vet = player({ horizon: hz(24, 16.7, 11.8, [24, 16, 10]) });
  assert.equal(horizonValue(vet, 1), 24);
  assert.equal(horizonValue(vet, 5), 11.8);
  assert.deepEqual(windowValues(vet), [24, 16, 10]);
  const old = player({});
  assert.equal(horizonValue(old, 3), 0);
  assert.deepEqual(windowValues(old), [0, 0, 0]);
  assert.equal(hasHorizon([old]), false, "a draft saved before Oct 6 2026 has no horizon");
  assert.equal(hasHorizon([old, vet]), true);
});

test("horizon order: the vet wins one year, the prospect wins five", () => {
  const vet = player({ id: "vet", age: 32, horizon: hz(24, 16.7, 11.8, [24, 16, 10]) });
  const kid = player({ id: "kid", age: 20, prospect: true, eta: 2028, horizon: hz(8, 12, 16.4, [8, 10, 18]) });
  const pool = [vet, kid];
  assert.deepEqual([...horizonRanks(pool, 1).entries()], [["vet", 1], ["kid", 2]]);
  assert.deepEqual([...horizonRanks(pool, 5).entries()], [["kid", 1], ["vet", 2]]);
});

test("firstSeasonOf: the season the values were built for, then the frozen season", () => {
  assert.equal(firstSeasonOf({ config: { dynastySeason: 2031 }, pool: [player({ horizon: hz(1, 1, 1, [1, 1, 1], 2030) })] } as never), 2030);
  assert.equal(firstSeasonOf({ config: { dynastySeason: 2031 }, pool: [] } as never), 2031);
  assert.equal(firstSeasonOf({ config: {}, pool: [] } as never, new Date("2026-11-01T00:00:00Z")), 2027);
});

test("dynasty window: per-season strength, ranks and the win-now read", () => {
  const positions = ["C", "1B", "2B", "3B", "SS", "OF", "OF", "OF", "SP", "SP", "SP", "RP"];
  const pool: PoolPlayer[] = Array.from({ length: 400 }, (_, k) => {
    const i = k + 1;
    const young = i % 2 === 0;
    return player({
      id: `p${i}`, name: `P${i}`, position: positions[i % positions.length], adp: i, consensusRank: i,
      age: young ? 21 : 33, prospect: young && i % 4 === 0, eta: young && i % 4 === 0 ? 2029 : null,
      redraftRank: young && i % 4 === 0 ? null : i, dynastyValueRank: i,
      horizon: young
        ? hz(0, 2.7, 6.4, [0, 2, 6].map((d) => d * (400 - i) / 400))
        : hz(20, 15, 10.8, [20, 15, 10].map((d) => d * (400 - i) / 400)),
    });
  });
  const slots = { ...DEFAULT_BASEBALL_SLOTS, BN: 5 };
  const state = advance(createDraft({
    mode: "startup", sport: "baseball", teams: 10, rounds: totalRosterSpots(slots), order: "snake",
    userTeams: [], slots, seed: 99, dynastySeason: 2027,
  }, pool)).state;
  const w = dynastyWindow(state, 2027);
  assert.equal(w.teams.length, 10);
  for (let k = 0; k < 3; k++) {
    assert.deepEqual(w.teams.map((t) => t.ranks[k]).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  }
  for (const t of w.teams) assert.ok(t.horizons[1] > 0 && t.horizons[5] > 0);
  assert.equal(windowRead({ ranks: [1, 3, 4] }), "win-now");
  assert.equal(windowRead({ ranks: [6, 4, 3] }), "later");
  assert.equal(windowRead({ ranks: [3, 2, 4] }), "balanced");
  assert.deepEqual(dynastyWindow(state, 2027), w, "pure");
});

test("dynasty window: a prospect-heavy roster reads later, not win now; its 1/3/5 sort value is unchanged", async () => {
  const { playerHorizon } = await import("./horizonValue");
  // Server-built values: elite prospects (ETA 2029, no Frank line) and steady vets.
  const prospects = Array.from({ length: 5 }, (_, i) => player({
    id: `kid${i}`, prospect: true, eta: 2029, dynastyValueRank: i + 1,
    horizon: playerHorizon({ prospect: true, eta: 2029, dynastyValueRank: i + 1 }, null, 2027, 1),
  }));
  const vets = Array.from({ length: 15 }, (_, i) => player({
    id: `vet${i}`, dynastyValueRank: 50 + i,
    horizon: playerHorizon({ prospect: false, dynastyValueRank: 50 + i }, { from: 2027, dollars: [12, 12, 12, 10, 9] }, 2027, 1),
  }));
  assert.deepEqual(prospects[0].horizon!.window.slice(0, 2), [0, 0], "0 before the ETA season");
  assert.ok(prospects[0].horizon!.window[2] > 30, "full value from the ETA season");
  assert.ok(prospects[0].horizon!.h1 > 30, "the 1/3/5 sort keeps the full rank-based value");
  const pool = [...prospects, ...vets];
  const state = createDraft({
    mode: "rookie", sport: "baseball", teams: 4, rounds: 5, order: "linear", userTeams: [], slots: {}, seed: 1, dynastySeason: 2027,
  }, pool);
  const owners = [...prospects.map(() => 0), ...vets.map((_, i) => 1 + (i % 3))];
  state.picks = pool.map((p, i) => ({ overall: i + 1, round: 1, slotInRound: 1, teamIndex: owners[i], playerId: p.id, auto: true }));
  const w = dynastyWindow(state, 2027);
  const kids = w.teams[0];
  assert.deepEqual(kids.seasons.slice(0, 2), [0, 0]);
  assert.equal(kids.ranks[2], 1);
  assert.equal(windowRead(kids), "later");
});

test("horizonPlace and topByHorizon", async () => {
  const { horizonPlace } = await import("./horizon");
  const w = { firstSeason: 2027, teams: [
    { teamIndex: 0, seasons: [], ranks: [], horizons: { 1: 5, 3: 2, 5: 1 } },
    { teamIndex: 1, seasons: [], ranks: [], horizons: { 1: 3, 3: 4, 5: 6 } },
  ] };
  assert.equal(horizonPlace(w, 0, 1), 1);
  assert.equal(horizonPlace(w, 0, 5), 2);
});

test("rosterOf: a traded-pick prospect draft counts only the human's controlled picks", async () => {
  const { rosterOf } = await import("./horizon");
  const pool: PoolPlayer[] = Array.from({ length: 60 }, (_, k) => player({ id: `q${k + 1}`, adp: k + 1, consensusRank: k + 1 }));
  const state = advance(createDraft({
    mode: "rookie", sport: "baseball", teams: 4, rounds: 3, order: "linear", userTeams: [1],
    userPicks: [2, 3], slots: {}, seed: 5,
  }, pool)).state;
  // Human on the clock at 2: nothing of theirs drafted yet, the CPU made pick 1.
  assert.equal(rosterOf(state, 1).length, 0);
  assert.equal(rosterOf(state, 0).length, 1);
});
