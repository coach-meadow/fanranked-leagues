/**
 * The market's ADP for a hosted draft's pool (Best Value, Nov 2026): the solo redraft mock's board, only once it holds
 * NFBC drafts for the season being drafted, and only for a draft that reads the market.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { blendAdp, boardFromFeeds, marketAdpFor, marketAdpForDraft, twoWayFrankPrices, type AdpFeedRow } from "./adpService";
import { TWO_WAY_PLAYERS } from "@shared/baseball/twoWayPlayers";

const board = (nfbc: string | null) => ({
  players: [
    { playerId: "judge", name: "Aaron Judge", team: "NYY", positions: ["OF"], adp: 2.41, adpStdev: 0.5, sources: ["NFBC"] },
    { playerId: "witt", name: "Bobby Witt Jr.", team: "KC", positions: ["SS"], adp: 1.2, adpStdev: 0.3, sources: ["NFBC", "CBS"] },
  ],
  asOf: { ...(nfbc ? { NFBC: nfbc } : {}), CBS: "2026-10-30T12:00:00.000Z" },
});

test("the board's ADP by player once NFBC holds drafts for the season (from Sep 1 the year before)", () => {
  const adp = marketAdpFor(board("2026-10-25T00:00:00.000Z"), 2027)!;
  assert.equal(adp.get("judge"), 2.41);
  assert.equal(adp.get("witt"), 1.2);
  assert.equal(adp.size, 2);
});

test("no market for the season yet: last March's NFBC, or none at all, gives nothing (the solo mock prices off Projected then)", () => {
  assert.equal(marketAdpFor(board("2026-03-29T00:00:00.000Z"), 2027), null);
  assert.equal(marketAdpFor(board(null), 2027), null, "CBS alone never stands in for the season's market");
  assert.equal(marketAdpFor(board("2026-10-25T00:00:00.000Z"), Number.NaN), null);
});

test("blendAdp: NFBC's reading when it has one, else the mean of the rest, to two decimals", () => {
  assert.equal(blendAdp([{ source: "CBS", adp: 40 }, { source: "NFBC", adp: 31.456 }]), 31.46);
  assert.equal(blendAdp([{ source: "CBS", adp: 40 }, { source: "ESPN", adp: 45 }, { source: "Fantrax", adp: 41 }]), 42);
  assert.equal(blendAdp([{ source: "ESPN", adp: 7 }]), 7);
});

const NOV_4 = new Date("2026-11-04T20:00:00.000Z");
const NFBC_SCRAPE = "2026-11-04T16:08:01.600Z";
const CBS_AUG = "2026-08-20T00:35:06.133Z";
const ohtani = TWO_WAY_PLAYERS[0];

function row(source: string, player_id: string, rank: number, changed: string, scraped_player_name: string | null = null): AdpFeedRow {
  return { source, player_id, rank, notes: null, scraped_player_name, updated_at: changed, last_changed_at: changed, name: player_id, team: null, positions: ["OF"] };
}

test("an old side feed never prices a player: the Nov 4 2026 board", () => {
  const board = boardFromFeeds([
    row("NFBC ADP", "wood", 10, NFBC_SCRAPE),
    row("CBS ADP", "wood", 40, CBS_AUG),
    row("CBS ADP", "prospect", 325, CBS_AUG),
    row("ESPN ADP", "veteran", 500, "2026-02-19T20:36:03.485Z"),
  ], NOV_4);
  assert.deepEqual(board.players.map((p) => p.playerId), ["wood"]);
  assert.deepEqual(board.players[0].sources, ["NFBC"]);
  assert.deepEqual(board.asOf, { NFBC: NFBC_SCRAPE }, "only the feeds that count report an age");
});

test("a side feed with 2027 lists counts again, and fills NFBC's gaps", () => {
  const cbsOct = "2026-10-20T12:00:00.000Z";
  const board = boardFromFeeds([
    row("NFBC ADP", "wood", 10, NFBC_SCRAPE),
    row("CBS ADP", "wood", 40, cbsOct),
    row("CBS ADP", "prospect", 180, cbsOct),
  ], NOV_4);
  assert.deepEqual(board.players.map((p) => [p.playerId, p.adp]), [["wood", 10], ["prospect", 180]], "NFBC still wins where it has a reading");
  assert.deepEqual(board.players[0].sources, ["NFBC", "CBS"]);
  assert.deepEqual(board.players.map((p) => p.bySite), [{ NFBC: 10, CBS: 40 }, { CBS: 180 }], "each feed keeps its own number for the ADP menu");
  assert.equal(board.asOf.CBS, cbsOct);
});

test("NFBC counts however old, so the Projected board's test still reads its date", () => {
  const march = "2026-03-30T06:00:01.723Z";
  const board = boardFromFeeds([row("NFBC ADP", "wood", 10, march)], NOV_4);
  assert.equal(board.asOf.NFBC, march);
  assert.equal(marketAdpFor(board, 2027), null);
});

test("with no Projected price, the two-way pitcher record stays on its old feed reading, without calling that feed current", () => {
  const board = boardFromFeeds([
    row("NFBC ADP", ohtani.hitterId, 4, NFBC_SCRAPE),
    row("CBS ADP", ohtani.pitcherId, 325, CBS_AUG),
    row("CBS ADP", "prospect", 325, CBS_AUG),
  ], NOV_4);
  assert.deepEqual(board.players.map((p) => p.playerId), [ohtani.hitterId, ohtani.pitcherId]);
  assert.equal(board.players[1].adp, 325);
  assert.deepEqual(Object.keys(board.asOf), ["NFBC"]);
});

test("a current side feed's unranked rows stay off: a new list carries them over, and they are not prices", () => {
  const cbsOct = "2026-10-20T12:00:00.000Z";
  const board = boardFromFeeds([
    row("NFBC ADP", "wood", 10, NFBC_SCRAPE),
    row("CBS ADP", "wood", 40, cbsOct),
    row("CBS ADP", "dropped", 301, cbsOct, "unranked"),
    row("CBS ADP", ohtani.pitcherId, 301, cbsOct, "unranked"),
    row("NFBC ADP", "deep", 897, NFBC_SCRAPE, "unranked"),
  ], NOV_4);
  assert.deepEqual(
    board.players.map((p) => [p.playerId, p.adp]),
    [["wood", 10], [ohtani.pitcherId, 301], ["deep", 897]],
    "dropped goes; the two-way pitcher keeps a reading; NFBC's own stay at the end of the pool",
  );
  assert.equal(board.asOf.CBS, cbsOct, "the feed's real rows still report its age");
});

const FRANK_SP = new Map([[ohtani.pitcherId, { name: ohtani.pitcherName, team: "LAD", positions: ["SP"], adp: 148 }]]);

test("a two-way pitcher with no market reading takes the rank, in order, and no feed claims it", () => {
  const board = boardFromFeeds([
    row("NFBC ADP", ohtani.hitterId, 4, NFBC_SCRAPE),
    row("NFBC ADP", "late", 300, NFBC_SCRAPE),
    row("CBS ADP", ohtani.pitcherId, 325, CBS_AUG, "unranked"),
  ], NOV_4, FRANK_SP);
  assert.deepEqual(board.players.map((p) => [p.playerId, p.adp]), [[ohtani.hitterId, 4], [ohtani.pitcherId, 148], ["late", 300]]);
  const arm = board.players[1];
  assert.deepEqual(arm.sources, ["Projected"]);
  assert.equal(arm.adpStdev, null, "no market spread, so the bots use the engine's fallback");
  assert.deepEqual(arm.positions, ["SP"]);
  assert.deepEqual(Object.keys(board.asOf), ["NFBC"], "Projected is not a market, so it reports no age");
});

test("the Projected price applies once a feed rejoins, and keeps the record on the board with no feed row at all", () => {
  const cbsOct = "2026-10-20T12:00:00.000Z";
  const rejoined = boardFromFeeds([row("CBS ADP", ohtani.pitcherId, 301, cbsOct, "unranked")], NOV_4, FRANK_SP);
  assert.deepEqual(rejoined.players.map((p) => [p.adp, p.sources]), [[148, ["Projected"]]]);
  const none = boardFromFeeds([row("NFBC ADP", "wood", 10, NFBC_SCRAPE)], NOV_4, FRANK_SP);
  assert.deepEqual(none.players.map((p) => p.playerId), ["wood", ohtani.pitcherId]);
});

test("a real market reading beats the price", () => {
  const nfbc = boardFromFeeds([row("NFBC ADP", ohtani.pitcherId, 90, NFBC_SCRAPE)], NOV_4, FRANK_SP);
  assert.deepEqual(nfbc.players.map((p) => [p.adp, p.sources]), [[90, ["NFBC"]]]);
  const cbs = boardFromFeeds([row("CBS ADP", ohtani.pitcherId, 120, "2026-10-20T12:00:00.000Z")], NOV_4, FRANK_SP);
  assert.deepEqual(cbs.players.map((p) => [p.adp, p.sources]), [[120, ["CBS"]]]);
});

test("twoWayFrankPrices: the two-way pitchers off the projected board, nothing outside the preseason", () => {
  const players = [
    { id: "wood", name: "James Wood", team: "WSH", pos: ["OF"], rk: 9 },
    { id: ohtani.hitterId, name: ohtani.hitterName, team: "LAD", pos: ["DH"], rk: 11 },
    { id: ohtani.pitcherId, name: ohtani.pitcherName, team: "LAD", pos: ["SP"], rk: 148 },
  ];
  assert.deepEqual(Array.from(twoWayFrankPrices({ players })), [[ohtani.pitcherId, { name: ohtani.pitcherName, team: "LAD", positions: ["SP"], adp: 148 }]]);
  assert.equal(twoWayFrankPrices({ players: players.slice(0, 2) }).size, 0);
  assert.equal(twoWayFrankPrices(null).size, 0);
});
