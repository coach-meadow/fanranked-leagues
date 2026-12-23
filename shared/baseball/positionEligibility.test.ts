import { test } from "node:test";
import assert from "node:assert/strict";
import { PROFILES, resolveEligibility, sanitizeDisplayPositions, type PositionGameRow } from "./positionEligibility";
import { normalizePlatformPositions, resolveAllProfiles } from "./platformEligibility";

const row = (season: number, position: PositionGameRow["position"], games: number, gamesStarted = games, level: PositionGameRow["level"] = "MLB", reliefAppearances?: number): PositionGameRow =>
  ({ season, level, position, games, gamesStarted, reliefAppearances: position === "P" ? reliefAppearances ?? games - gamesStarted : null });

// Cal Raleigh 2025 (Stats API): C 121 G / 119 GS, DH 38 G.
const RALEIGH = [row(2025, "C", 121, 119), row(2025, "DH", 38, 38)];

test("Raleigh: standard holds C only, ESPN adds DH", () => {
  const all = resolveAllProfiles({ season: 2026, games: RALEIGH });
  assert.deepEqual(all.standard, { positions: ["C"], primary: "C", basis: "games" });
  assert.deepEqual(all.espn.positions, ["C", "DH"]);
  assert.deepEqual(all.yahoo.positions, ["C"]);
  assert.deepEqual(all.cbs.positions, ["C"]);
});

test("multi-infield utility guy earns every spot he crossed the line at, most games first", () => {
  const games = [row(2025, "2B", 60, 50), row(2025, "SS", 35, 30), row(2025, "3B", 22, 18), row(2025, "1B", 9, 4), row(2025, "LF", 6, 2)];
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "standard").positions, ["2B", "SS", "3B"]);
  // Yahoo: 10 G or 5 starts; 1B has 9 G but 4 GS, LF 6 G but 2 GS.
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "yahoo").positions, ["2B", "SS", "3B"]);
  // Current season 1B 10 G adds it under the in-season threshold.
  const plus = [...games, row(2026, "1B", 10, 6)];
  assert.deepEqual(resolveEligibility({ season: 2026, games: plus }, "standard").positions, ["2B", "SS", "3B", "1B"]);
});

test("fourth outfielder: LF/CF/RF combine into OF before the threshold", () => {
  const games = [row(2025, "LF", 9, 5), row(2025, "CF", 8, 3), row(2025, "RF", 7, 4)];
  const r = resolveEligibility({ season: 2026, games }, "standard");
  assert.deepEqual(r, { positions: ["OF"], primary: "OF", basis: "games" });
  assert.ok(!r.positions.some((p) => ["LF", "CF", "RF"].includes(p)));
});

test("swingman holds SP and RP; the larger role leads", () => {
  const games = [row(2025, "P", 30, 9)]; // 9 starts, 21 relief
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "standard").positions, ["RP", "SP"]);
  const starter = [row(2025, "P", 30, 22)]; // 22 starts, 8 relief
  assert.deepEqual(resolveEligibility({ season: 2026, games: starter }, "standard").positions, ["SP", "RP"]);
});

test("opener: many short starts and a few relief outings", () => {
  const games = [row(2025, "P", 40, 25)]; // 25 GS, 15 relief
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "standard").positions, ["SP", "RP"]);
  const pure = [row(2025, "P", 26, 26)];
  assert.deepEqual(resolveEligibility({ season: 2026, games: pure }, "standard").positions, ["SP"]);
});

test("rookie with only current-season games", () => {
  const games = [row(2026, "SS", 48, 46), row(2026, "2B", 4, 3)];
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "standard"), { positions: ["SS"], primary: "SS", basis: "games" });
  // A September call-up below every line falls back to his most games this season.
  const cup = [row(2026, "3B", 6, 5), row(2026, "1B", 2, 1)];
  assert.deepEqual(resolveEligibility({ season: 2026, games: cup }, "standard"), { positions: ["3B"], primary: "3B", basis: "fallback_most_games" });
});

test("prospect with only minor-league games", () => {
  // Travis Bazzana-like line: 2B in AA/AAA, a few at SS.
  const games = [row(2025, "2B", 70, 68, "AA"), row(2025, "SS", 6, 6, "AA"), row(2026, "2B", 30, 30, "AAA")];
  // Last season's minor-league games count toward the prior-season line.
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "standard"), { positions: ["2B"], primary: "2B", basis: "games_milb" });
  assert.deepEqual(resolveEligibility({ season: 2027, games }, "standard"), { positions: ["2B"], primary: "2B", basis: "games_milb" });
  // A multi-position prospect (Jett Williams 2025: SS 70, 2B 28, CF 27 across AA/AAA).
  const jett = [row(2025, "SS", 54, 54, "AA"), row(2025, "2B", 16, 16, "AA"), row(2025, "CF", 19, 19, "AA"), row(2025, "SS", 16, 16, "AAA"), row(2025, "2B", 12, 12, "AAA"), row(2025, "CF", 8, 6, "AAA")];
  assert.deepEqual(resolveEligibility({ season: 2026, games: jett }, "standard").positions, ["SS", "2B", "OF"]);
  // This season's minor-league games do not count toward the current-season line...
  const current = [row(2026, "3B", 40, 40, "AA"), row(2026, "SS", 15, 15, "AA")];
  assert.deepEqual(resolveEligibility({ season: 2026, games: current }, "standard"), { positions: ["3B"], primary: "3B", basis: "fallback_milb" });
  // ...but Ottoneu counts 20 minor-league games at a position in either season.
  assert.deepEqual(resolveEligibility({ season: 2026, games: current }, "ottoneu"), { positions: ["3B"], primary: "3B", basis: "games_milb" });
});

test("nothing qualifies and no games: MLB primary position, P split by GS ratio, then manual", () => {
  assert.deepEqual(resolveEligibility({ season: 2027, games: [], mlbPrimaryPosition: "LF" }, "standard"),
    { positions: ["OF"], primary: "OF", basis: "fallback_mlb_primary" });
  // Only an older line (outside both seasons): generic P is split by that line's GS ratio.
  const reliever = [row(2024, "P", 50, 0)];
  assert.deepEqual(resolveEligibility({ season: 2027, games: reliever, mlbPrimaryPosition: "P" }, "standard"),
    { positions: ["RP"], primary: "RP", basis: "fallback_mlb_primary" });
  assert.equal(resolveEligibility({ season: 2027, games: [], mlbPrimaryPosition: "P" }, "standard").primary, "SP");
  const milbRelief = [row(2026, "P", 4, 0, "AAA")];
  // MiLB games exist, so the minors fallback wins before primary position.
  assert.deepEqual(resolveEligibility({ season: 2027, games: milbRelief, mlbPrimaryPosition: "P" }, "standard"),
    { positions: ["RP"], primary: "RP", basis: "fallback_milb" });
  assert.deepEqual(resolveEligibility({ season: 2027, games: [], manual: ["SS", "UTIL", "LF"] }, "standard"),
    { positions: ["SS", "OF"], primary: "SS", basis: "fallback_manual" });
  assert.deepEqual(resolveEligibility({ season: 2027, games: [] }, "standard"), { positions: [], primary: null, basis: "none" });
});

test("fallback: most MLB games last season when nothing crosses the line", () => {
  // Chase Dollander 2027: 10 G / 3 GS in an injured 2026, 21 GS in 2025. The P split reads every line on hand.
  const dollander = [row(2025, "P", 21, 21), row(2026, "P", 10, 3)];
  assert.deepEqual(resolveEligibility({ season: 2027, games: dollander }, "standard"), { positions: ["SP"], primary: "SP", basis: "fallback_most_games" });
  const games = [row(2025, "C", 12, 10), row(2025, "1B", 6, 6)];
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "standard"), { positions: ["C"], primary: "C", basis: "fallback_most_games" });
  // Yahoo: 10 G at C qualifies outright.
  assert.equal(resolveEligibility({ season: 2026, games }, "yahoo").basis, "games");
});

test("override wins over games and is sanitized", () => {
  const r = resolveEligibility({ season: 2026, games: RALEIGH, override: ["1B", "C", "UTIL", "P", "CF"] }, "espn");
  assert.deepEqual(r, { positions: ["1B", "C", "OF"], primary: "1B", basis: "override" });
});

test("Ohtani: the DH entity reads the bat, the SP entity reads the arm", () => {
  // Stats API 2025: fielding DH 158, P 14 G / 14 GS; pitching 14 G / 14 GS.
  const games = [row(2025, "DH", 158, 144), row(2025, "P", 14, 14)];
  assert.deepEqual(resolveEligibility({ season: 2026, games, side: "hitter", mlbPrimaryPosition: "TWP" }, "standard").positions, ["DH"]);
  assert.deepEqual(resolveEligibility({ season: 2026, games, side: "pitcher", mlbPrimaryPosition: "TWP" }, "standard").positions, ["SP"]);
  // With no games at all the TWP code still routes by side.
  assert.equal(resolveEligibility({ season: 2026, games: [], side: "pitcher", mlbPrimaryPosition: "TWP" }, "standard").primary, "SP");
  assert.equal(resolveEligibility({ season: 2026, games: [], side: "hitter", mlbPrimaryPosition: "TWP" }, "standard").primary, "DH");
});

test("DH only when no field position qualifies (non-ESPN)", () => {
  const games = [row(2025, "DH", 120, 120), row(2025, "1B", 25, 25)];
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "standard").positions, ["1B"]);
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "espn").positions, ["DH", "1B"]);
});

test("ESPN 25% share with a 5-game floor", () => {
  const games = [row(2025, "SS", 40, 40), row(2025, "3B", 14, 14)]; // 3B = 26% of 54
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "espn").positions, ["SS", "3B"]);
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "standard").positions, ["SS"]);
  const tiny = [row(2025, "SS", 8, 8), row(2025, "3B", 4, 4)]; // 33% but under 5 games
  assert.deepEqual(resolveEligibility({ season: 2026, games: tiny }, "espn").positions, ["SS"]);
});

test("CBS keeps the primary position even when a newer one qualifies", () => {
  const games = [row(2025, "C", 18, 18), row(2025, "1B", 15, 15), row(2026, "1B", 6, 6)];
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "cbs").positions, ["1B", "C"]);
  assert.deepEqual(resolveEligibility({ season: 2026, games }, "standard"), { positions: ["C"], primary: "C", basis: "fallback_most_games" });
});

test("profiles carry the approved thresholds", () => {
  assert.equal(PROFILES.standard.hitterPrior.games, 20);
  assert.equal(PROFILES.standard.hitterCurrent.games, 10);
  assert.deepEqual(PROFILES.standard.sp, { prior: 5, current: 3 });
  assert.deepEqual(PROFILES.standard.rp, { prior: 8, current: 5 });
  assert.equal(PROFILES.cbs.hitterCurrent.games, 5);
  assert.deepEqual(PROFILES.yahoo.sp, { prior: 3, current: 3 });
  assert.equal(PROFILES.ottoneu.minorsGames, 20);
  assert.equal(PROFILES.espn.dhIsPosition, true);
});

test("display + platform normalization", () => {
  assert.deepEqual(sanitizeDisplayPositions(["LF", "CF", "RF", "UTIL", "P", "SP"]), ["OF", "SP"]);
  assert.deepEqual(normalizePlatformPositions("2B,3B,SS,Util"), ["2B", "3B", "SS"]);
  assert.deepEqual(normalizePlatformPositions("LF,CF,RF"), ["OF"]);
  assert.deepEqual(normalizePlatformPositions("SS,INF"), ["SS"]);
  assert.deepEqual(normalizePlatformPositions("SP,RP"), ["SP", "RP"]);
  assert.deepEqual(normalizePlatformPositions("P"), []);
  assert.deepEqual(normalizePlatformPositions(null), []);
});

// ── mostPlayedEligible (Ottoneu roster slots, Nov 4 2026) ────────────────────

test("mostPlayedEligible: the eligible position with the most MLB games last season", async () => {
  const { mostPlayedEligible } = await import("./platformEligibility");
  const g = (position: string, games: number, level = "MLB", season = 2026, gamesStarted = games, reliefAppearances?: number) =>
    ({ season, level, position, games, gamesStarted, reliefAppearances }) as any;
  // 2B/SS: more games at SS.
  assert.equal(mostPlayedEligible(["2B", "SS"], [g("2B", 40), g("SS", 110)], 2026), "SS");
  // LF + CF + RF fold to OF.
  assert.equal(mostPlayedEligible(["1B", "OF"], [g("1B", 50), g("LF", 30), g("RF", 30)], 2026), "OF");
  // UTIL counts DH games (Ohtani's Util/SP: 150 at DH beats 20 starts).
  assert.equal(mostPlayedEligible(["UTIL", "SP"], [g("DH", 150), g("P", 20, "MLB", 2026, 20, 0)], 2026), "UTIL");
  // SP counts starts, RP relief appearances.
  assert.equal(mostPlayedEligible(["SP", "RP"], [g("P", 40, "MLB", 2026, 8, 32)], 2026), "RP");
  assert.equal(mostPlayedEligible(["SP", "RP"], [g("P", 30, "MLB", 2026, 28, 2)], 2026), "SP");
  // Only the asked season counts; a position he is not eligible at never wins.
  assert.equal(mostPlayedEligible(["2B", "SS"], [g("2B", 10), g("SS", 150, "MLB", 2025), g("3B", 140)], 2026), "2B");
  // No MLB games: minor-league games decide.
  assert.equal(mostPlayedEligible(["2B", "SS"], [g("2B", 20, "AAA"), g("SS", 60, "AA")], 2026), "SS");
  // A tie keeps the earlier listed position; no games at all takes the first listed.
  assert.equal(mostPlayedEligible(["3B", "1B"], [g("3B", 50), g("1B", 50)], 2026), "3B");
  assert.equal(mostPlayedEligible(["C", "1B"], [], 2026), "C");
  assert.equal(mostPlayedEligible([], [g("SS", 100)], 2026), null);
});
