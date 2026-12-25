/**
 * Pins the exact `/api/players*`, `/api/player-ratings*` and `/api/vote/stats*`
 * strings the hooks issue. The cache key IS the URL; drift here splits caches.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { playerKeys, playerUrls, playerKeyPredicates } from "./players.keys";
import { playerRatingKeys, voteKeys, votingKeyPredicates } from "./voting.keys";

const ID = "9b7d3c1a-0000-4000-8000-0123456789ab";

test("list: one string per mode, bare list without a mode", () => {
  assert.deepEqual(playerKeys.list("dynasty"), ["/api/players?mode=dynasty"]);
  assert.deepEqual(playerKeys.list("season_long"), ["/api/players?mode=season_long"]);
  assert.deepEqual(playerKeys.list("prospects"), ["/api/players?mode=prospects"]);
  assert.deepEqual(playerKeys.list("football_dynasty"), ["/api/players?mode=football_dynasty"]);
  assert.deepEqual(playerKeys.list("football_dynasty_sf"), ["/api/players?mode=football_dynasty_sf"]);
  assert.deepEqual(playerKeys.list("football_redraft"), ["/api/players?mode=football_redraft"]);
  assert.deepEqual(playerKeys.list("football_rookie"), ["/api/players?mode=football_rookie"]);
  assert.deepEqual(playerKeys.list(), ["/api/players"]);
  assert.deepEqual(playerKeys.list(undefined), ["/api/players"]);
});

test("ranked + listed: the list's own URL with one flag, refreshed with every mode list", () => {
  assert.deepEqual(playerKeys.ranked("dynasty"), ["/api/players?mode=dynasty&ranked=1"]);
  assert.deepEqual(playerKeys.listed("season_long"), ["/api/players?mode=season_long&listed=1"]);
  for (const k of [playerKeys.ranked("dynasty"), playerKeys.listed("season_long")]) {
    assert.equal(playerKeyPredicates.any(k), true);
    assert.equal(playerKeyPredicates.lists(k), true);
  }
});

test("per-player sub-resources", () => {
  assert.deepEqual(playerKeys.comparison(ID), [`/api/players/${ID}/comparison`]);
  assert.deepEqual(playerKeys.consensusHistory(ID, "dynasty"), [`/api/players/${ID}/consensus-history?mode=dynasty`]);
  assert.deepEqual(playerKeys.frvHistory(ID, "dynasty"), [`/api/players/${ID}/frv-history?mode=dynasty`]);
  assert.deepEqual(playerKeys.rankingHistory(ID, "prospects"), [`/api/players/${ID}/ranking-history?mode=prospects`]);
  assert.deepEqual(playerKeys.sourceHistory(ID), [`/api/players/${ID}/source-history`]);
  assert.deepEqual(playerKeys.ownership(ID), [`/api/players/${ID}/ownership`]);
  assert.deepEqual(playerKeys.staffTakes(ID, "dynasty"), [`/api/players/${ID}/staff-takes?mode=dynasty`]);
  assert.deepEqual(playerKeys.stats(ID), [`/api/players/${ID}/stats`]);
  assert.deepEqual(playerKeys.splits(ID), [`/api/players/${ID}/splits`]);
  assert.deepEqual(playerKeys.splits(ID, 2025), [`/api/players/${ID}/splits?season=2025`]);
  assert.deepEqual(playerKeys.splits(ID, "career"), [`/api/players/${ID}/splits?season=career`]);
  assert.deepEqual(playerKeys.arsenal(ID), [`/api/players/${ID}/arsenal`]);
  assert.deepEqual(playerKeys.arsenal(ID, 2025), [`/api/players/${ID}/arsenal?season=2025`]);
  assert.deepEqual(playerKeys.externalProjections(ID, 2026), [`/api/players/${ID}/external-projections?season=2026`]);
  assert.deepEqual(playerKeys.v3Projections(ID), [`/api/players/${ID}/v3-projections`]);
  assert.deepEqual(playerKeys.votes(ID, 500), [`/api/players/${ID}/votes?limit=500`]);
  assert.deepEqual(playerKeys.votes(ID, 500, "football_dynasty"), [`/api/players/${ID}/votes?limit=500&mode=football_dynasty`]);
  // baseball player page rebuild (server/routes/playerExtras.routes.ts)
  assert.deepEqual(playerKeys.redraftHistory(ID), [`/api/players/${ID}/redraft-history`]);
  assert.deepEqual(playerKeys.boardMoves(ID, "dynasty"), [`/api/players/${ID}/board-moves?mode=dynasty`]);
  assert.deepEqual(playerKeys.boardHistory(ID, "season_long"), [`/api/players/${ID}/board-history?mode=season_long`]);
  assert.deepEqual(playerKeys.gameLog(ID, 2026), [`/api/players/${ID}/game-log?season=2026`]);
  assert.deepEqual(playerKeys.gameLog(ID, 2026, "pitching"), [`/api/players/${ID}/game-log?season=2026&group=pitching`]);
  assert.deepEqual(playerKeys.ilStatus(ID), [`/api/players/${ID}/il-status`]);
  assert.deepEqual(playerKeys.newsFeed(ID), [`/api/players/${ID}/news-feed`]);
  assert.deepEqual(playerKeys.rankArchive(ID), [`/api/players/${ID}/rank-archive`]);
  assert.deepEqual(playerKeys.sevenYear(ID), [`/api/players/${ID}/seven-year`]);
  assert.deepEqual(playerKeys.marketAdp(ID), [`/api/players/${ID}/market-adp`]);
  // disabled-query keys keep the literal "undefined" the sites produced
  assert.deepEqual(playerKeys.comparison(undefined), ["/api/players/undefined/comparison"]);
});

test("slug resolution + custom consensus", () => {
  assert.deepEqual(playerKeys.bySlug("shohei-ohtani", "baseball"), ["/api/players/by-slug/shohei-ohtani"]);
  assert.deepEqual(playerKeys.bySlug("josh-allen", "football"), ["/api/players/by-slug/josh-allen?sport=football"]);
  assert.deepEqual(playerKeys.page("pete-crow-armstrong", "baseball"), ["/api/players/page/pete-crow-armstrong"]);
  assert.deepEqual(playerKeys.page("josh-allen", "football"), ["/api/players/page/josh-allen?sport=football"]);
  assert.ok(playerKeyPredicates.any(playerKeys.page("x", "baseball")));
  assert.deepEqual(playerKeys.customConsensus("dynasty", ["a", "b"]), ["/api/players/custom-consensus?mode=dynasty&sources=a,b"]);
  assert.deepEqual(playerKeys.customConsensus("season_long", undefined), ["/api/players/custom-consensus?mode=season_long&sources="]);
  assert.equal(playerUrls.daySplits(), "/api/players/day-splits");
});

test("keys are 1-tuples under /api/players (default queryFn contract)", () => {
  for (const [name, fn] of Object.entries(playerKeys)) {
    // second arg doubles as mode/sport/sources/limit; an array stringifies to its item
    const k = (fn as (...a: unknown[]) => readonly string[])(ID, ["dynasty"]);
    assert.equal(k.length, 1, `${name} must be a 1-tuple`);
    assert.ok(k[0].startsWith("/api/players"), `${name} must live under /api/players`);
  }
});

test("player predicates: prefix semantics the old exact keys lacked", () => {
  assert.equal(playerKeyPredicates.any(["/api/players"]), true);
  assert.equal(playerKeyPredicates.any(["/api/players?mode=dynasty"]), true);
  assert.equal(playerKeyPredicates.any([`/api/players/${ID}/comparison`]), true);
  assert.equal(playerKeyPredicates.any(["/api/player-ratings?mode=dynasty"]), false);
  assert.equal(playerKeyPredicates.any(["/api/rankings"]), false);
  assert.equal(playerKeyPredicates.lists(["/api/players"]), true);
  assert.equal(playerKeyPredicates.lists(["/api/players?mode=football_rookie"]), true);
  assert.equal(playerKeyPredicates.lists([`/api/players/${ID}/comparison`]), false);
  assert.equal(playerKeyPredicates.lists([{ nope: true }]), false);
});

test("player-ratings + vote/stats keys and predicates", () => {
  assert.deepEqual(playerRatingKeys.list("dynasty"), ["/api/player-ratings?mode=dynasty"]);
  assert.deepEqual(playerRatingKeys.list(), ["/api/player-ratings"]);
  assert.deepEqual(voteKeys.stats(), ["/api/vote/stats"]);
  assert.deepEqual(voteKeys.stats("football_dynasty"), ["/api/vote/stats?mode=football_dynasty"]);
  assert.equal(votingKeyPredicates.anyPlayerRatings(["/api/player-ratings?mode=dynasty"]), true);
  assert.equal(votingKeyPredicates.anyPlayerRatings(["/api/player-ratings"]), true);
  assert.equal(votingKeyPredicates.anyPlayerRatings(["/api/players?mode=dynasty"]), false);
  assert.equal(votingKeyPredicates.anyVoteStats(["/api/vote/stats"]), true);
  assert.equal(votingKeyPredicates.anyVoteStats(["/api/vote/stats?mode=football_dynasty"]), true);
  assert.equal(votingKeyPredicates.anyVoteStats(["/api/votes/feed-insights"]), false);
});
