import { test } from "node:test";
import assert from "node:assert/strict";
import {
  winsorizedAverage, medianOf, chargesThatCount, consensusRanks, redraftListsNeeded, positionListsNeeded, derivePositionList, derivedListSources, overallListReplacedBy, positionBoardLists,
  chargedForMissingLists, twoWayDynastyVoice,
} from "./consensusMath";
import { TWO_WAY_PLAYERS } from "@shared/baseball/twoWayPlayers";

test("winsorizedAverage clamps one extreme per side", () => {
  // 598 clamps to 100, 16 clamps to 17 — the deep-list outlier no longer
  // defines the value (plain mean would be 93).
  const caceres = [16, 17, 29, 29, 30, 31, 44, 51, 70, 97, 100, 598];
  assert.equal(winsorizedAverage(caceres), 51);
});

test("winsorizedAverage: two bad signals still punish", () => {
  const oneMiss = [10, 12, 14, 501];
  const twoMisses = [10, 12, 501, 501];
  // With two 501s only one is clamped (to the other 501), so the value stays high.
  assert.equal(winsorizedAverage(oneMiss), Math.round((12 + 12 + 14 + 14) / 4));
  assert.equal(winsorizedAverage(twoMisses), Math.round((12 + 12 + 501 + 501) / 4));
});

test("winsorizedAverage small-n fallback to plain mean", () => {
  assert.equal(winsorizedAverage([]), undefined);
  assert.equal(winsorizedAverage([7]), 7);
  assert.equal(winsorizedAverage([10, 20]), 15);
  // n=3 winsorizes both extremes to the middle value = median
  assert.equal(winsorizedAverage([1, 50, 400]), 50);
});

test("winsorizedAverage does not mutate its input", () => {
  const input = [30, 10, 20];
  winsorizedAverage(input);
  assert.deepEqual(input, [30, 10, 20]);
});

test("medianOf: odd, even, empty", () => {
  assert.equal(medianOf([]), undefined);
  assert.equal(medianOf([5]), 5);
  assert.equal(medianOf([1, 3, 100]), 3);
  assert.equal(medianOf([1, 3, 4, 100]), 3.5);
  assert.equal(medianOf([100, 1, 3]), 3); // unsorted input
});

// Real players off the live dynasty board, Nov 20 2026.
test("chargesThatCount: a charge better than the player's own standing is dropped", () => {
  // Jurrangelo Cijntje: five real ranks, standing 382, charged 102, 202, 302 and 402.
  const real = [347, 355, 394, 404, 427];
  assert.equal(winsorizedAverage(real), 382);
  assert.deepEqual(chargesThatCount(real, [102, 202, 302, 402]), [402]);
  // Old value 335 (lifted by the short lists); now his real ranks and the one real miss.
  assert.equal(winsorizedAverage([...real, 102, 202, 302, 402]), 335);
  assert.equal(winsorizedAverage(consensusRanks(real, [102, 202, 302, 402])), 386);
});

test("chargesThatCount: a player left off a list he belongs on is charged in full", () => {
  // Logan Webb: standing 77, left off a top 100.
  const webb = [42, 51, 56, 60, 76, 78, 84, 89, 90, 105, 122];
  assert.deepEqual(chargesThatCount(webb, [101]), [101]);
  // A star missing two deep lists still sinks: nothing is capped.
  assert.deepEqual(chargesThatCount([10, 12, 14], [501, 598]), [501, 598]);
});

test("chargesThatCount: one deep real rank keeps only the deeper charges", () => {
  // Brailyn Antunez: one real rank, 568. Was shown at 406.
  assert.deepEqual(chargesThatCount([568], [102, 202, 302, 402, 501, 501, 676]), [676]);
  assert.equal(winsorizedAverage(consensusRanks([568], [102, 202, 302, 402, 501, 501, 676])), 622);
});

test("chargesThatCount: a charge equal to the standing is dropped, one rank worse counts", () => {
  assert.deepEqual(chargesThatCount([50, 52], [51, 52]), [52]);
});

test("chargesThatCount: with no real rank only the deepest charge counts", () => {
  // Dropped by every list: he sits below all of them, so below the deepest.
  assert.deepEqual(chargesThatCount([], [102, 838, 501]), [838]);
  assert.deepEqual(consensusRanks([], [102, 838, 501]), [838]);
  assert.deepEqual(chargesThatCount([], []), []);
});

test("consensusRanks: with no charges it is the real ranks", () => {
  assert.deepEqual(consensusRanks([3, 9, 4], []), [3, 9, 4]);
});

// ── Two-way players ─────────────────────────────────────────────────────────

test("chargedForMissingLists: every registry two-way record is never charged, anyone else is", () => {
  for (const t of TWO_WAY_PLAYERS) {
    assert.equal(chargedForMissingLists(t.hitterId), false, t.hitterName);
    assert.equal(chargedForMissingLists(t.pitcherId), false, t.pitcherName);
    // His MLBAM id is not a player record.
    assert.equal(chargedForMissingLists(t.mlbamId), true);
  }
  assert.equal(chargedForMissingLists("someone-else"), true);
});

test("twoWayDynastyVoice: the staff board's published rank, else the redraft lists, for a two-way record no dynasty list ranks", () => {
  for (const t of TWO_WAY_PLAYERS) {
    const lists = (counts: Record<string, number>) => (id: string) => counts[id] ?? 0;
    // Every dynasty list names him once, on the hitter record.
    const onHitter = lists({ [t.hitterId]: 12 });
    assert.equal(twoWayDynastyVoice(t.pitcherId, onHitter, 153), "staff");
    assert.equal(twoWayDynastyVoice(t.pitcherId, onHitter, undefined), "redraft");
    assert.equal(twoWayDynastyVoice(t.hitterId, onHitter, 7), null);
    // A dynasty list that ranks the pitcher record on its own: his dynasty ranks stand, the staff board stays out.
    assert.equal(twoWayDynastyVoice(t.pitcherId, lists({ [t.hitterId]: 12, [t.pitcherId]: 1 }), 153), null);
    // No dynasty list ranks either record: nothing speaks for him.
    assert.equal(twoWayDynastyVoice(t.pitcherId, lists({}), 153), null);
    // The same the other way round, should a pair ever be listed on its pitcher record.
    assert.equal(twoWayDynastyVoice(t.hitterId, lists({ [t.pitcherId]: 3 }), 9), "staff");
  }
  // Anyone else: the staff board never speaks for him.
  assert.equal(twoWayDynastyVoice("someone-else", () => 0, 40), null);
});

// ── Redraft position boards ─────────────────────────────────────────────────

test("derivePositionList cuts an overall list to a position and numbers it 1..n in the list's order", () => {
  const overall = [
    { playerId: "ss1", rank: 2 }, { playerId: "c1", rank: 14 }, { playerId: "of1", rank: 1 },
    { playerId: "c3", rank: 240 }, { playerId: "c2", rank: 90 },
  ];
  const catchers = new Set(["c1", "c2", "c3"]);
  assert.deepEqual(derivePositionList(overall, (id) => catchers.has(id)), [
    { playerId: "c1", rank: 1 }, { playerId: "c2", rank: 2 }, { playerId: "c3", rank: 3 },
  ]);
  assert.deepEqual(derivePositionList(overall, () => false), [], "a list with nobody at the position votes with nothing");
  assert.equal(overall[3].playerId, "c3", "the overall list is not reordered");
});

test("overallListReplacedBy reads the overall list a published position list stands in for", () => {
  assert.equal(overallListReplacedBy('{"replacesOverall":"ESPN Karabell"}'), "ESPN Karabell");
  assert.equal(overallListReplacedBy('{"replacesOverall":"  "}'), null);
  assert.equal(overallListReplacedBy('{"other":1}'), null);
  assert.equal(overallListReplacedBy("not json"), null);
  assert.equal(overallListReplacedBy(null), null);
});

test("derivedListSources: an expert with a published position list does not also vote with a cut of his overall list", () => {
  const overall = [{ name: "ESPN Karabell" }, { name: "NBC Sports Top 300" }, { name: "RotoChamp" }];
  const published = [
    { scraperConfig: '{"replacesOverall":"ESPN Karabell"}' }, // Karabell's own catcher list
    { scraperConfig: null }, // FanGraphs: no overall list here
  ];
  assert.deepEqual(derivedListSources(overall, published).map((s) => s.name), ["NBC Sports Top 300", "RotoChamp"]);
  assert.deepEqual(derivedListSources(overall, []).map((s) => s.name), ["ESPN Karabell", "NBC Sports Top 300", "RotoChamp"]);
});

test("positionBoardLists: the lists published for the position that count, and the overall lists that vote by a cut", () => {
  const now = new Date("2026-11-24T12:00:00Z");
  const fresh = "2026-11-20T00:00:00Z";
  const list = (name: string, modes: string[], more: Record<string, unknown> = {}) =>
    ({ name, modesSupported: modes, lastChangedAt: fresh, excludeFromConsensus: false, isDraft: false, scraperConfig: null, ...more });
  const sources = [
    list("ESPN Karabell", ["season_long"]),
    list("ESPN Karabell (C)", ["season_long_c"], { scraperConfig: '{"replacesOverall":"ESPN Karabell"}' }),
    list("FanGraphs (C)", ["season_long_c"]),
    list("NBC Sports Top 300", ["season_long"]),
    list("Last Season's Top 300", ["season_long"], { lastChangedAt: "2026-09-30T00:00:00Z" }),
    list("Staff Board", ["season_long"], { excludeFromConsensus: true }),
    list("Held Back (C)", ["season_long_c"], { isDraft: true, scraperConfig: '{"replacesOverall":"NBC Sports Top 300"}' }),
    list("A Dynasty List", ["dynasty"]),
  ];
  const names = (rows: { name: string }[]) => rows.map((s) => s.name);
  const catchers = positionBoardLists(sources, "season_long_c", now);
  assert.deepEqual(names(catchers.published), ["ESPN Karabell (C)", "FanGraphs (C)"]);
  assert.deepEqual(names(catchers.cut), ["NBC Sports Top 300"], "Karabell votes with his catcher list; a list that does not count replaces nothing");
  // No list is published for shortstop here, so every counted overall list is cut to it.
  const shortstops = positionBoardLists(sources, "season_long_ss", now);
  assert.deepEqual(names(shortstops.published), []);
  assert.deepEqual(names(shortstops.cut), ["ESPN Karabell", "NBC Sports Top 300"]);
});

test("a position board ranks a player whom at least a third of its lists carry", () => {
  assert.equal(positionListsNeeded(10), 4);
  assert.equal(positionListsNeeded(11), 4);
  assert.equal(positionListsNeeded(8), 3);
  assert.equal(positionListsNeeded(3), 1);
  assert.equal(positionListsNeeded(0), 0, "a board with no lists ranks nobody anyway");
});

test("the overall redraft board ranks a player whom at least half its lists carry", () => {
  assert.equal(redraftListsNeeded(8), 4);
  assert.equal(redraftListsNeeded(9), 5, "half of an odd count rounds up");
  assert.equal(redraftListsNeeded(1), 1);
  assert.equal(redraftListsNeeded(0), 0, "a board with no lists ranks nobody anyway");
});
