import { test } from "node:test";
import assert from "node:assert/strict";
import { leaguePageOf } from "./leaguePage";
import { defaultLeaguePage, sameLeaguePage } from "../../shared/hosted/leaguePage";

test("leaguePageOf: null when the member never saved one", () => {
  assert.equal(leaguePageOf({}, "u1"), null);
  assert.equal(leaguePageOf({ memberPrefs: { u2: { leaguePage: defaultLeaguePage() } } }, "u1"), null);
  assert.equal(leaguePageOf(null, "u1"), null);
});

test("leaguePageOf: the member's own layout, normalized", () => {
  const saved = { v: 1, zones: { main: ["standings", "nope"], rail: ["liveGames"] }, hidden: ["matchups"] };
  const l = leaguePageOf({ memberPrefs: { u1: { hidden: true, leaguePage: saved } } }, "u1");
  assert.ok(l);
  assert.equal(l!.zones.main[0], "standings");
  assert.ok(!l!.zones.main.includes("nope"));
  assert.ok(l!.hidden.includes("matchups"));
  assert.ok(!sameLeaguePage(l!, defaultLeaguePage()));
});

test("leaguePageOf: a layout saved before League History (Oct 14 2026) reads with League History in the old cards' slot", () => {
  const saved = { v: 1, zones: { main: ["matchups"], moreMain: ["seasonHistory", "picks"] }, hidden: ["recordBook", "awards"] };
  const l = leaguePageOf({ memberPrefs: { u1: { leaguePage: saved } } }, "u1");
  assert.deepEqual(l!.zones.moreMain.filter((id) => id === "leagueHistory" || id === "picks"), ["leagueHistory", "picks"]);
  assert.ok(!l!.hidden.includes("recordBook") && !l!.hidden.includes("awards") && !l!.hidden.includes("leagueHistory"));
});
