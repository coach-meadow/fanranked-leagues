import test from "node:test";
import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";
import type { PlayerComparison } from "@shared/schema";
import { playerKeys } from "./players";
import { seedPlayerPageQueries } from "./playerSiteQueries";

test("seedPlayerPageQueries fills the per-resource keys the page's cards read", () => {
  const qc = new QueryClient();
  const comparison = { player: { id: "259" } } as unknown as PlayerComparison;
  const staff = { takes: [], nearby: [], nearbyPosition: [] };
  const dyn = [{ date: "2026-10-01", averageRank: 12 }];
  const red = [{ date: "2026-10-01", averageRank: 30 }];
  const frv = [{ date: "2026-10-01", frv: 61.2 }];
  // A comparison already cached (opened from a board popover) is kept.
  const cached = { player: { id: "259" }, cached: true };
  qc.setQueryData(playerKeys.comparison("259"), cached);

  seedPlayerPageQueries(qc, {
    id: "259",
    slug: "pete-crow-armstrong",
    comparison,
    staffTakes: staff,
    history: { consensus: { dynasty: dyn, season_long: red }, frv },
  });

  assert.equal(qc.getQueryData(playerKeys.comparison("259")), cached);
  assert.equal(qc.getQueryData(playerKeys.staffTakes("259", "dynasty")), staff);
  assert.equal(qc.getQueryData(playerKeys.consensusHistory("259", "dynasty")), dyn);
  assert.equal(qc.getQueryData(playerKeys.consensusHistory("259", "season_long")), red);
  assert.equal(qc.getQueryData(playerKeys.consensusHistory("259", "prospects")), undefined);
  assert.equal(qc.getQueryData(playerKeys.frvHistory("259", "dynasty")), frv);
});

test("a football payload seeds only the comparison", () => {
  const qc = new QueryClient();
  const comparison = { player: { id: "f1", sport: "football" } } as unknown as PlayerComparison;
  seedPlayerPageQueries(qc, { id: "f1", slug: "josh-allen", comparison });
  assert.equal(qc.getQueryData(playerKeys.comparison("f1")), comparison);
  assert.equal(qc.getQueryData(playerKeys.staffTakes("f1", "dynasty")), undefined);
  assert.equal(qc.getQueryData(playerKeys.frvHistory("f1", "dynasty")), undefined);
});
