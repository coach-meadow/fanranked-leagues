import { test } from "node:test";
import assert from "node:assert/strict";
import { routePositionGames } from "./syncPositionGames";
import { buildEligibilityRows, targetEligibilitySeason } from "./computePositionEligibility";
import { TWO_WAY_PLAYERS } from "@shared/baseball/twoWayPlayers";
import type { PersonPositionGames } from "../lib/seasonPositionGames";

const OHTANI = TWO_WAY_PLAYERS[0];

test("routePositionGames: Ohtani's bat goes to the DH entity, his arm to the SP entity", () => {
  const rows: PersonPositionGames[] = [
    { mlbamId: 660271, season: 2025, level: "MLB", position: "DH", games: 158, gamesStarted: 144, reliefAppearances: null },
    { mlbamId: 660271, season: 2025, level: "MLB", position: "P", games: 14, gamesStarted: 14, reliefAppearances: 0 },
    { mlbamId: 663728, season: 2025, level: "MLB", position: "C", games: 121, gamesStarted: 119, reliefAppearances: null },
    { mlbamId: 999999, season: 2025, level: "MLB", position: "SS", games: 40, gamesStarted: 40, reliefAppearances: null },
  ];
  const ids = new Map<string, string[]>([["660271", [OHTANI.hitterId, OHTANI.pitcherId]], ["663728", ["raleigh", "raleigh-dup"]]]);
  const out = routePositionGames(rows, ids);
  const dh = out.filter((r) => r.playerId === OHTANI.hitterId);
  const sp = out.filter((r) => r.playerId === OHTANI.pitcherId);
  assert.deepEqual(dh.map((r) => r.position), ["DH"]);
  assert.deepEqual(sp.map((r) => r.position), ["P"]);
  assert.equal(out.filter((r) => r.position === "C").length, 2); // both rows carrying the id
  assert.equal(out.some((r) => r.playerId === "999999"), false);
});

test("buildEligibilityRows: overrides, two-way sides and fallbacks", () => {
  const games = new Map([
    [OHTANI.hitterId, [{ season: 2025, level: "MLB" as const, position: "DH" as const, games: 158, gamesStarted: 144 }]],
    [OHTANI.pitcherId, [{ season: 2025, level: "MLB" as const, position: "P" as const, games: 14, gamesStarted: 14, reliefAppearances: 0 }]],
  ]);
  const rows = buildEligibilityRows(2026, [
    { id: OHTANI.hitterId, mlbamId: "660271", positions: ["DH"] },
    { id: OHTANI.pitcherId, mlbamId: "660271", positions: ["SP"] },
    { id: "locked", mlbamId: null, positions: ["SS"] },
    { id: "nothing", mlbamId: "1", positions: [] },
  ], games, new Map([["locked", ["2B", "SS"]]]), new Map([[1, "C"]]));
  const std = (id: string) => rows.find((r) => r.playerId === id && r.profile === "standard");
  assert.deepEqual(std(OHTANI.hitterId)?.positions, ["DH"]);
  assert.deepEqual(std(OHTANI.pitcherId)?.positions, ["SP"]);
  assert.deepEqual(std("locked"), { playerId: "locked", season: 2026, profile: "standard", positions: ["2B", "SS"], primaryPosition: "2B", basis: "override" });
  assert.equal(std("nothing")?.basis, "fallback_mlb_primary");
  assert.equal(rows.filter((r) => r.playerId === "locked").length, 7);
});

test("targetEligibilitySeason: next season once the regular season ends", () => {
  assert.equal(targetEligibilitySeason(new Date("2026-10-09T12:00:00Z"), "2026-09-27"), 2027);
  assert.equal(targetEligibilitySeason(new Date("2026-07-01T12:00:00Z"), "2026-09-27"), 2026);
  assert.equal(targetEligibilitySeason(new Date("2026-10-01T12:00:00Z"), null), 2027);
});
