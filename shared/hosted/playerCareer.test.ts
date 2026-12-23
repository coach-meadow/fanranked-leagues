/** The player card's Career view: which seasons it prices and how a season's club prints. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAREER_MAX_SEASONS, careerSeasonList, careerTeam } from "./playerCareer";

test("careerSeasonList: each MLB season up to the newest one with lines, once, oldest first", () => {
  // His stats page lists newest first, and can carry a season the league has no lines for yet.
  const rows = [
    { season: 2027, team: "NYY", age: 27 },
    { season: 2026, team: "2 Tms", age: 26 },
    { season: 2025, team: "WSH", age: 25 },
    { season: 2025, team: "WSH", age: 25 },
    { season: 2024, team: "wsh", age: null },
    { season: "2023", team: null, age: "23" },
    { season: "n/a", team: "WSH" },
  ];
  assert.deepEqual(careerSeasonList(rows, 2026), [
    { season: 2023, team: null, age: 23 },
    { season: 2024, team: "WSH", age: null },
    { season: 2025, team: "WSH", age: 25 },
    { season: 2026, team: null, age: 26 },
  ]);
  assert.deepEqual(careerSeasonList([], 2026), []);
  // A very long career keeps its newest seasons.
  const long = Array.from({ length: 26 }, (_, i) => ({ season: 2001 + i, team: "DET", age: 20 + i }));
  const kept = careerSeasonList(long, 2026);
  assert.equal(kept.length, CAREER_MAX_SEASONS);
  assert.deepEqual([kept[0].season, kept[kept.length - 1].season], [2026 - CAREER_MAX_SEASONS + 1, 2026]);
});

test("careerSeasonList: a season with no playing time is not one he played", () => {
  // Luis Garcia's page carried four 0 PA batting rows from 2015 to 2019, before his 2020 debut.
  const rows = [
    { season: 2021, team: "WSN", age: 21, pa: 247 },
    { season: 2020, team: "WSN", age: 20, pa: 139 },
    { season: 2019, team: "LAA", age: 32, pa: 0 },
    { season: 2018, team: "PHI", age: 31, pa: 0 },
    { season: 2017, team: "PHI", age: 30 },
  ];
  assert.deepEqual(careerSeasonList(rows, 2026, "pa").map((f) => f.season), [2017, 2020, 2021], "a row that does not say is kept");
  assert.deepEqual(careerSeasonList(rows, 2026).map((f) => f.season), [2017, 2018, 2019, 2020, 2021], "not asked, every row");
  assert.deepEqual(careerSeasonList([{ season: 2025, ip: 0 }, { season: 2026, ip: 61.1 }], 2026, "ip").map((f) => f.season), [2026]);
});

test("careerTeam: a club's abbreviation, and nothing for a season split between clubs", () => {
  assert.equal(careerTeam("WSH"), "WSH");
  assert.equal(careerTeam(" sd "), "SD");
  for (const split of ["2 Tms", "- - -", "TOT", "", null, undefined, "Washington Nationals"]) assert.equal(careerTeam(split), null, String(split));
});
