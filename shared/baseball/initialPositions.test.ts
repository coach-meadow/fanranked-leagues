import { test } from "node:test";
import assert from "node:assert/strict";
import { GAME_LEVELS, initialPositions, resolveEligibility, type PositionGameRow } from "./positionEligibility";
import { platformEligibilityView } from "./platformEligibility";

test("initialPositions: Stats API abbreviations map to display codes", () => {
  assert.deepEqual(initialPositions("SS"), ["SS"]);
  assert.deepEqual(initialPositions("LF"), ["OF"]);
  assert.deepEqual(initialPositions("CF"), ["OF"]);
  assert.deepEqual(initialPositions("RF"), ["OF"]);
  assert.deepEqual(initialPositions("IF"), ["SS"]);
  assert.deepEqual(initialPositions("dh"), ["DH"]);
  assert.deepEqual(initialPositions("6"), ["SS"], "numeric Stats API code");
  assert.deepEqual(initialPositions("O"), ["OF"]);
});

test("initialPositions: generic P splits by GS ratio, SP when nothing is known", () => {
  assert.deepEqual(initialPositions("P"), ["SP"]);
  assert.deepEqual(initialPositions("RHP"), ["SP"]);
  assert.deepEqual(initialPositions("LHP"), ["SP"]);
  assert.deepEqual(initialPositions("P", { games: 60, gamesStarted: 0 }), ["RP"]);
  assert.deepEqual(initialPositions("P", { games: 30, gamesStarted: 28 }), ["SP"]);
  assert.deepEqual(initialPositions("SP"), ["SP"]);
  assert.deepEqual(initialPositions("RP"), ["RP"]);
});

test("initialPositions: two-way by side, both when the side is unknown", () => {
  assert.deepEqual(initialPositions("TWP"), ["DH", "SP"]);
  assert.deepEqual(initialPositions("TWP", { side: "pitcher" }), ["SP"]);
  assert.deepEqual(initialPositions("TWP", { side: "hitter" }), ["DH"]);
  assert.deepEqual(initialPositions("Y"), ["DH", "SP"]);
});

test("initialPositions: never P, UT or UTIL; lists keep order and dedupe", () => {
  assert.deepEqual(initialPositions("UT"), []);
  assert.deepEqual(initialPositions("UTIL"), []);
  assert.deepEqual(initialPositions(""), []);
  assert.deepEqual(initialPositions(null), []);
  assert.deepEqual(initialPositions("UT", { fallback: ["DH"] }), ["DH"]);
  assert.deepEqual(initialPositions("SS/2B"), ["SS", "2B"]);
  assert.deepEqual(initialPositions("UT, SP"), ["SP"]);
  assert.deepEqual(initialPositions("LF/CF/RF"), ["OF"]);
  assert.deepEqual(initialPositions(["2B", "SS", "2B"]), ["2B", "SS"]);
  const valid = ["C", "1B", "2B", "3B", "SS", "OF", "DH", "SP", "RP"];
  for (const code of ["P", "UT", "UTIL", "LF", "CF", "RF", "IF", "TWP", "X", "1", "Y"]) {
    for (const out of initialPositions(code, { fallback: ["DH"] })) assert.ok(valid.includes(out), `${code} -> ${out}`);
  }
});

const row = (season: number, level: PositionGameRow["level"], position: PositionGameRow["position"], games: number, gamesStarted = games): PositionGameRow =>
  ({ season, level, position, games, gamesStarted, reliefAppearances: position === "P" ? games - gamesStarted : null });

test("Rookie ball (ROK) is a game level and counts like any other minor-league level", () => {
  assert.ok((GAME_LEVELS as readonly string[]).includes("ROK"));
  // A DSL shortstop: 40 games at SS last season earns SS through the prior-season minors rule.
  const dsl = [row(2026, "ROK", "SS", 40), row(2026, "ROK", "2B", 8)];
  assert.deepEqual(resolveEligibility({ season: 2027, games: dsl }, "standard"), { positions: ["SS"], primary: "SS", basis: "games_milb" });
  // A complex-league arm with no threshold met falls back to his most minor-league games.
  const arm = [row(2027, "ROK", "P", 4, 4)];
  const r = resolveEligibility({ season: 2027, games: arm }, "standard");
  assert.equal(r.basis, "fallback_milb");
  assert.deepEqual(r.positions, ["SP"]);
});

test("fallback_mlb_primary: TWP with no side lists both DH and SP", () => {
  const r = resolveEligibility({ season: 2027, games: [], mlbPrimaryPosition: "TWP" }, "standard");
  assert.deepEqual(r, { positions: ["DH", "SP"], primary: "DH", basis: "fallback_mlb_primary" });
});

test("platformEligibilityView: platform order, labels, Same On All Platforms", () => {
  const rows = [
    { profile: "standard", positions: ["2B", "SS"] },
    { profile: "ottoneu", positions: ["SS", "2B"] },
    { profile: "espn", positions: ["SS"] },
    { profile: "yahoo", positions: ["2B", "SS", "OF"] },
    { profile: "cbs", positions: ["SS"] },
    { profile: "fantrax", positions: ["2B", "SS"] },
    { profile: "nfbc", positions: ["2B", "SS"] },
  ];
  const v = platformEligibilityView(2027, rows)!;
  assert.equal(v.season, 2027);
  assert.equal(v.sameOnAll, false);
  assert.deepEqual(v.platforms.map((p) => `${p.label} ${p.positions.join(", ")}`), [
    "ESPN SS", "Yahoo 2B, SS, OF", "CBS SS", "Fantrax 2B, SS", "NFBC 2B, SS", "Ottoneu SS, 2B",
  ]);
  assert.deepEqual(v.positions, ["2B", "SS", "OF"], "grid rows: every granted position, display order");
  const same = platformEligibilityView(2027, rows.map((r) => ({ ...r, positions: r.profile === "ottoneu" ? ["SS", "2B"] : ["2B", "SS"] })))!;
  assert.equal(same.sameOnAll, true, "order does not matter, the set does");
  assert.equal(platformEligibilityView(2027, [{ profile: "espn", positions: ["SS"] }]), null, "no standard row");
  assert.equal(platformEligibilityView(2027, [{ profile: "standard", positions: ["SS"] }]), null, "no platform rows");
});
