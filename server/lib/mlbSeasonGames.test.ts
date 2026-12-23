/**
 * The season's games from statsapi in bulk: the schedule's final scores, the starters off the starting pitchers' game logs, and each of a
 * player's games read from his club's side.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clearSeasonGames, fetchSeasonGames, gameFactsFor, seasonGames } from "./mlbSeasonGames";

const SCHEDULE = { dates: [{ games: [
  { gamePk: 1, status: { abstractGameState: "Final" }, teams: { home: { score: 5 }, away: { score: 3 } } },
  { gamePk: 2, status: { abstractGameState: "Preview" }, teams: { home: {}, away: {} } },
] }] };
const POOL = { stats: [{ splits: [{ player: { id: 10 }, stat: { gamesStarted: 2 } }, { player: { id: 11 }, stat: { gamesStarted: 1 } }, { player: { id: 12 }, stat: { gamesStarted: 0 } }] }] };
const PEOPLE = { people: [
  { id: 10, fullName: "Tarik Skubal", pitchHand: { code: "L" }, stats: [{ splits: [
    { isHome: true, game: { gamePk: 1 }, stat: { gamesStarted: 1 } },
    { isHome: false, game: { gamePk: 3 }, stat: { gamesStarted: 0 } },
  ] }] },
  { id: 11, fullName: "An Opener", pitchHand: { code: "S" }, stats: [{ splits: [{ isHome: false, game: { gamePk: 1 }, stat: { gamesStarted: 1 } }] }] },
] };

function fakeFetch(fail: "people" | null = null) {
  const urls: string[] = [];
  const fetcher = async (url: string) => {
    urls.push(url);
    if (url.includes("/schedule?")) return SCHEDULE;
    if (url.includes("/stats?")) return POOL;
    if (url.includes("/people?")) { if (fail === "people") throw new Error("HTTP 503"); return PEOPLE; }
    throw new Error(`unexpected ${url}`);
  };
  return { fetcher, urls };
}

test("fetchSeasonGames: final scores, and each side's starter from the starters' own game logs", async () => {
  const { fetcher, urls } = fakeFetch();
  const { games, complete } = await fetchSeasonGames(2025, fetcher);
  assert.equal(complete, true);
  assert.deepEqual(games.get(1), { score: { home: 5, away: 3 }, starters: { home: { mlbamId: 10, name: "Tarik Skubal", hand: "L" }, away: { mlbamId: 11, name: "An Opener", hand: null } } });
  assert.deepEqual(games.get(2), { score: null, starters: { home: null, away: null } }, "a game not final has no score");
  assert.equal(urls.length, 3, "a schedule, the season's starters, one chunk of game logs: never a box score per game");
  assert.ok(urls[2].includes("personIds=10,11"), "only pitchers who started a game");
});

test("fetchSeasonGames: a failed chunk marks the read incomplete, and the scores still stand", async () => {
  const { games, complete } = await fetchSeasonGames(2025, fakeFetch("people").fetcher);
  assert.equal(complete, false);
  assert.deepEqual(games.get(1)?.score, { home: 5, away: 3 });
  assert.equal(games.get(1)?.starters.home, null);
});

/** A players table that knows Skubal by his MLBAM id, as a hitting row and his pitching row. */
const db = {
  select: () => ({ from: () => ({ where: async () => [{ id: "skubal-h", name: "Tarik Skubal (H)", mlbamId: "10", positions: ["DH"] }, { id: "skubal", name: "Tarik Skubal", mlbamId: "10", positions: ["SP"] }] }) }),
};

test("gameFactsFor: the score from his club's side and the other club's starter, ours by id where we carry him", async () => {
  clearSeasonGames();
  const { fetcher } = fakeFetch();
  const facts = await gameFactsFor(db, 2025, [{ gamePk: 1, home: false }], { fetcher });
  assert.deepEqual(facts.get(1), { score: { team: 3, opponent: 5 }, oppStarter: { id: "skubal", name: "Tarik Skubal", hand: "L" } }, "the away side faced the home starter; a two-way player's pitching row");
  const home = await gameFactsFor(db, 2025, [{ gamePk: 1, home: true }, { gamePk: null, home: true }, { gamePk: 99, home: true }], { fetcher });
  assert.deepEqual(home.get(1), { score: { team: 5, opponent: 3 }, oppStarter: { id: null, name: "An Opener", hand: null } }, "a starter we do not carry keeps MLB's name and no id");
  assert.equal(home.size, 1, "a game with no id or not in the season is left out");
});

test("seasonGames: a season held answers at once; a cold one with waitMs answers null and keeps reading", async () => {
  clearSeasonGames();
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const { fetcher } = fakeFetch();
  const slow = async (url: string) => { await gate; return fetcher(url); };
  assert.equal(await seasonGames(2024, { waitMs: 5, fetcher: slow }), null);
  release();
  const later = await seasonGames(2024, { fetcher: slow });
  assert.equal(later?.get(1)?.score?.home, 5);
  let calls = 0;
  const counting = async (url: string) => { calls++; return fetcher(url); };
  assert.equal((await seasonGames(2024, { waitMs: 5, fetcher: counting }))?.size, 2);
  assert.equal(calls, 0, "a finished season held is never read again");
  clearSeasonGames();
});
