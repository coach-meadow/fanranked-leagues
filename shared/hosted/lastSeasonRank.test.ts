import test from "node:test";
import assert from "node:assert/strict";
import { lastSeasonWorth, rankByLastSeason, type LastSeasonPlayer } from "./lastSeasonRank";

const player = (id: string, over: Partial<LastSeasonPlayer>): LastSeasonPlayer => ({ id, name: id, positions: ["OF"], level: "MLB", age: 27, bat: null, arm: null, ...over });
const bat = (hr: number, h = 150, more = {}) => ({ PA: 600, AB: 540, H: h, HR: hr, R: 80, RBI: 80, SB: 10, BB: 50, ...more });
const arm = (er: number, k = 180, more = {}) => ({ OUTS: 540, ER: er, H_P: 150, BB_P: 45, K_P: k, W: 12, SV: 0, ...more });
const points = (weights: Record<string, number>, slots: Record<string, number>) => ({ scoring: { format: "h2h_points", weights }, roster: { slots } });

test("a points league ranks on its own weights", () => {
  const pool = [player("slugger", { bat: bat(40, 120) }), player("contact", { bat: bat(5, 200) })];
  assert.deepEqual(rankByLastSeason(pool, { settings: points({ HR: 4 }, { OF: 1 }), teams: 1 }), ["slugger", "contact"]);
  assert.deepEqual(rankByLastSeason(pool, { settings: points({ H: 1 }, { OF: 1 }), teams: 1 }), ["contact", "slugger"]);
});

test("a scarce position is worth what it beats, so the one good catcher goes ahead of better outfielders", () => {
  const pool = [
    player("of1", { bat: bat(40) }), player("of2", { bat: bat(39) }), player("of3", { bat: bat(38) }),
    player("c1", { positions: ["C"], bat: bat(30) }), player("c2", { positions: ["C"], bat: bat(5) }),
  ];
  assert.equal(rankByLastSeason(pool, { settings: points({ HR: 1 }, { C: 1, OF: 2 }), teams: 1 })[0], "c1");
});

test("category leagues weigh a rate by playing time and take low ERA as good", () => {
  const settings = { scoring: { format: "roto_5x5", categories: ["AVG", "HR", "ERA", "K_P"] }, roster: { slots: { OF: 5, SP: 2 } } };
  const pool = [
    // The rest of a league's outfielders: a category is weighed by how far its starters spread.
    ...[10, 15, 25, 30].map((hr, i) => player(`other ${hr}`, { bat: bat(hr, 140 + 8 * i) })),
    player("regular", { bat: bat(20, 175) }), player("average", { bat: bat(20, 145) }),
    player("cup of coffee", { bat: { PA: 10, AB: 10, H: 5, HR: 0 } }),
    player("ace", { positions: ["SP"], arm: arm(50) }), player("hittable", { positions: ["SP"], arm: arm(110) }),
  ];
  const worth = lastSeasonWorth(pool, settings, 1);
  assert.ok(worth.get("regular")! > worth.get("average")!);
  assert.ok(worth.get("regular")! > worth.get("cup of coffee")!, "half his at-bats were hits, but there were ten of them");
  assert.ok(worth.get("ace")! > worth.get("hittable")!);
});

test("players with no line follow: the majors, then prospects from the top level down, youngest first", () => {
  const pool = [
    player("rookie ball", { level: "ROK", age: 18 }), player("aaa old", { level: "AAA", age: 27 }), player("aaa young", { level: "AAA", age: 21 }),
    player("signed", { level: "MLB" }), player("school", { level: "NCAA", age: 20 }), player("bench bat", { bat: { PA: 40, AB: 38, H: 6 } }),
  ];
  assert.deepEqual(rankByLastSeason(pool, { settings: {}, teams: 12 }), ["bench bat", "signed", "aaa young", "aaa old", "rookie ball", "school"]);
});

test("a player who fits no spot in the league goes after everyone who does", () => {
  const pool = [player("dh", { positions: ["DH"], bat: bat(60) }), player("of", { bat: bat(10) })];
  assert.deepEqual(rankByLastSeason(pool, { settings: points({ HR: 1 }, { OF: 1 }), teams: 1 }), ["of", "dh"]);
});

test("no players at all is an empty order", () => assert.deepEqual(rankByLastSeason([], { settings: null, teams: 12 }), []));
