import { test } from "node:test";
import assert from "node:assert/strict";
import { withPositionLists, type PoolInputs } from "./players.storage";

// A January day in the 2027 off-season: a redraft list counts when it changed on or after Oct 6 2026.
const NOW = new Date("2027-01-15T12:00:00Z");
const FRESH = new Date("2026-11-10T00:00:00Z");
const OLD = new Date("2026-08-01T00:00:00Z");

type Source = PoolInputs["sources"][number];
type Player = PoolInputs["players"][number];

const source = (id: string, modes: string[], over: Partial<Source> = {}): Source =>
  ({ id, name: id, scraperConfig: null, modesSupported: modes, lastChangedAt: FRESH, excludeFromConsensus: false, isDraft: false, ...over }) as Source;
const player = (id: string, positions: string[]): Player => ({ id, positions }) as unknown as Player;
const entry = (sourceId: string, playerId: string, mode: string, rank: number, scrapedPlayerName: string | null = playerId) =>
  ({ sourceId, playerId, mode, rank, scrapedPlayerName });

const PLAYERS = [player("c1", ["C"]), player("c2", ["C", "1B"]), player("c3", ["C"]), player("ss1", ["SS"]), player("of1", ["OF"])];

/** An overall list: of1, ss1, c2, c1, c3 at ranks 1, 2, 30, 60, 250. */
const overallList = (sourceId: string) => [
  entry(sourceId, "of1", "season_long", 1), entry(sourceId, "ss1", "season_long", 2), entry(sourceId, "c2", "season_long", 30),
  entry(sourceId, "c1", "season_long", 60), entry(sourceId, "c3", "season_long", 250),
];

const votes = (inputs: PoolInputs, mode: string) =>
  inputs.entries.flat().filter((e) => e.mode === mode).map((e) => `${e.sourceId}:${e.playerId}:${e.rank}`).sort();

test("a mode that is not a position board comes back untouched", () => {
  const inputs: PoolInputs = { players: PLAYERS, ratings: [], sources: [source("A", ["season_long"])], entries: [overallList("A")] };
  assert.equal(withPositionLists(inputs, "season_long", NOW), inputs);
  assert.equal(withPositionLists(inputs, "dynasty", NOW), inputs);
});

test("an expert with only an overall list votes on the catcher board with that list cut to catchers", () => {
  const inputs: PoolInputs = { players: PLAYERS, ratings: [], sources: [source("A", ["season_long"])], entries: [overallList("A")] };
  const out = withPositionLists(inputs, "season_long_c", NOW);
  assert.deepEqual(votes(out, "season_long_c"), ["A:c1:2", "A:c2:1", "A:c3:3"]);
  assert.deepEqual(out.sources[0].modesSupported, ["season_long", "season_long_c"], "the source counts for the board");
  assert.deepEqual(votes(out, "season_long"), votes(inputs, "season_long"), "the overall list is left as it was");
  assert.deepEqual(inputs.sources[0].modesSupported, ["season_long"], "the shared inputs are not changed");
  // A two-position player is on each of his positions' boards.
  assert.deepEqual(votes(withPositionLists(inputs, "season_long_1b", NOW), "season_long_1b"), ["A:c2:1"]);
});

test("a published position list votes as it is, and its expert's overall list is not cut as well", () => {
  const inputs: PoolInputs = {
    players: PLAYERS,
    ratings: [],
    sources: [
      source("A", ["season_long"]),
      source("A Catchers", ["season_long_c"], { scraperConfig: '{"replacesOverall":"A"}' }),
      source("B", ["season_long"]),
      source("FG Catchers", ["season_long_c"]),
    ],
    entries: [
      overallList("A"), overallList("B"),
      [entry("A Catchers", "c3", "season_long_c", 1), entry("A Catchers", "c1", "season_long_c", 2)],
      [entry("FG Catchers", "c1", "season_long_c", 1)],
    ],
  };
  const out = withPositionLists(inputs, "season_long_c", NOW);
  assert.deepEqual(votes(out, "season_long_c"), [
    "A Catchers:c1:2", "A Catchers:c3:1", // A's own catcher list, untouched
    "B:c1:2", "B:c2:1", "B:c3:3", // B has no catcher list: his overall list, cut
    "FG Catchers:c1:1",
  ]);
  // On another position A has no published list, so his overall list is cut there.
  assert.deepEqual(votes(withPositionLists(inputs, "season_long_ss", NOW), "season_long_ss"), ["A:ss1:1", "B:ss1:1"]);
});

test("a stale published list does not hold its expert's overall list out", () => {
  const inputs: PoolInputs = {
    players: PLAYERS,
    ratings: [],
    sources: [source("A", ["season_long"]), source("A Catchers", ["season_long_c"], { scraperConfig: '{"replacesOverall":"A"}', lastChangedAt: OLD })],
    entries: [overallList("A"), [entry("A Catchers", "c3", "season_long_c", 1)]],
  };
  const cut = votes(withPositionLists(inputs, "season_long_c", NOW), "season_long_c").filter((v) => v.startsWith("A:"));
  assert.deepEqual(cut, ["A:c1:2", "A:c2:1", "A:c3:3"]);
});

test("overall lists that do not count for redraft are not cut: stale, held out, a draft", () => {
  const inputs: PoolInputs = {
    players: PLAYERS,
    ratings: [],
    sources: [
      source("Stale", ["season_long"], { lastChangedAt: OLD }),
      source("Held", ["season_long"], { excludeFromConsensus: true }),
      source("Draft", ["season_long"], { isDraft: true }),
      source("Dynasty", ["dynasty"]),
    ],
    entries: [overallList("Stale"), overallList("Held"), overallList("Draft")],
  };
  assert.equal(withPositionLists(inputs, "season_long_c", NOW), inputs);
});

test("a stored unranked row is a charge, never a rank on the cut list", () => {
  const inputs: PoolInputs = {
    players: PLAYERS,
    ratings: [],
    sources: [source("A", ["season_long"])],
    entries: [[entry("A", "c1", "season_long", 5), entry("A", "c2", "season_long", 301, "unranked"), entry("A", "c3", "season_long", 80)]],
  };
  assert.deepEqual(votes(withPositionLists(inputs, "season_long_c", NOW), "season_long_c"), ["A:c1:1", "A:c3:2"]);
});
