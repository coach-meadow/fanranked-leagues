/**
 * An auction held in the room: who may raise and to what, the commissioner's panel words and a manager's
 * phone, with the league's own budget, spots and minimum bid.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { auctionPhoneView, lastSale, roomBidButtons, roomBidHelp, roomCanBid, roomCanSell, roomEntryHead, roomNextBid, ROOM_JUMP, ROOM_JUMP_LABEL, type RoomBooks, type RoomLot } from "./auctionRoom";

const names = new Map([["a", "Barry Bonds"], ["b", "Ferocious Guppies"], ["c", "BENGAME 2.0"]]);
const books: Record<string, RoomBooks> = {
  a: { spent: 96, filled: 2, left: 164, maxBid: 152 },
  b: { spent: 10, filled: 1, left: 250, maxBid: 237 },
  c: { spent: 255, filled: 14, left: 5, maxBid: 5 },
};
const up: RoomLot = { state: "bidding", lotNo: 9, nominator: "a", playerId: "p1", nominatedBy: "a", price: 4, leader: "b" };
const waiting: RoomLot = { state: "nominating", lotNo: 9, nominator: "a", playerId: null, nominatedBy: null, price: 0, leader: null };

test("a raise: one step over the price, never the high bidder, never past Max Bid; nothing to bid on while a team nominates", () => {
  assert.equal(roomNextBid(up, 1), 5);
  assert.equal(roomNextBid(up, ROOM_JUMP), 9);
  assert.equal(roomCanBid(up, "a", books.a, 1), true);
  assert.equal(roomCanBid(up, "b", books.b, 1), false, "the high bidder");
  assert.equal(roomCanBid(up, "c", books.c, 1), true, "$5 is exactly Max Bid");
  assert.equal(roomCanBid(up, "c", books.c, ROOM_JUMP), false, "a jump to $9 is past Max Bid $5");
  assert.equal(roomCanBid(waiting, "a", books.a, 1), false);
  assert.equal(roomCanBid(up, "x", undefined, 1), false, "a team with no books");
});

test("Bids in the Room: a button per team, live only where that team may raise; the jump and the help line", () => {
  const teams = [{ id: "a", name: "BONDS" }, { id: "b", name: "GUPPIES" }, { id: "c", name: "BENGAME" }];
  assert.deepEqual(roomBidButtons(teams, up, books, 1).map((b) => [b.label, b.can]), [["BONDS $5", true], ["GUPPIES $5", false], ["BENGAME $5", true]]);
  assert.deepEqual(roomBidButtons(teams, up, books, ROOM_JUMP).map((b) => [b.label, b.amount, b.can]), [["BONDS $9", 9, true], ["GUPPIES $9", 9, false], ["BENGAME $9", 9, false]]);
  assert.deepEqual(roomBidButtons(teams, waiting, books, 1).map((b) => b.label), ["BONDS $-", "GUPPIES $-", "BENGAME $-"]);
  assert.equal(ROOM_JUMP_LABEL, "Jump +$5");
  assert.equal(roomBidHelp(1), "Tap the team that raised. Each tap is +$1 (or +$5 with Jump on).");
});

test("the commissioner's head line: bidding, the team that nominates next, the first nomination, paused and complete", () => {
  assert.deepEqual(roomEntryHead({ status: "active", lot: up, player: "Bobby Witt Jr.", names, firstTeam: "a" }), { text: "Bidding on Bobby Witt Jr.: $4 to Ferocious Guppies", live: true });
  assert.deepEqual(roomEntryHead({ status: "active", lot: waiting, player: null, names, firstTeam: "a" }), { text: "Barry Bonds nominates next. Pick the player they name.", live: true });
  assert.deepEqual(roomEntryHead({ status: "scheduled", lot: null, player: null, names, firstTeam: "a" }), { text: "Barry Bonds nominates first. Pick the player they name to start the auction.", live: true });
  assert.deepEqual(roomEntryHead({ status: "paused", lot: waiting, player: null, names, firstTeam: "a" }), { text: "Paused. Barry Bonds nominates next. Pick the player they name.", live: false });
  assert.deepEqual(roomEntryHead({ status: "complete", lot: null, player: null, names, firstTeam: "a" }), { text: "The auction is complete.", live: false });
});

test("Sold is live only with a player up and a high bid in a running auction", () => {
  assert.equal(roomCanSell("active", up), true);
  assert.equal(roomCanSell("paused", up), false);
  assert.equal(roomCanSell("active", waiting), false);
  assert.equal(roomCanSell("active", null), false);
});

test("Undo Sale undoes the newest sale, never a keeper", () => {
  assert.equal(lastSale([{ pickNo: 1, round: 0 }, { pickNo: 3, round: 1 }, { pickNo: 2, round: 1 }]), 3);
  assert.equal(lastSale([{ pickNo: 1, round: 0 }]), null);
});

test("a manager's phone: the lot, his money, the Bid button's words, his turn to nominate, Commissioner Only", () => {
  const base = { names, manager: "Shane", status: "active", books, spots: 15, increment: 1, commishOnly: false };
  const a = auctionPhoneView({ ...base, mine: "a", lot: up, player: "Bobby Witt Jr." });
  assert.deepEqual([a.head, a.team, a.mode, a.lot, a.lotLine, a.money], ["Auction Room", "Barry Bonds · Shane", "auction", "Bobby Witt Jr.", "$4 to Ferocious Guppies", "$164 left · Max Bid $152 · 13 spots open"]);
  assert.deepEqual([a.bidLabel, a.canBid, a.bidAmount, a.nominate], ["Bid $5", true, 5, false]);
  const b = auctionPhoneView({ ...base, mine: "b", lot: up, player: "Bobby Witt Jr." });
  assert.deepEqual([b.bidLabel, b.canBid], ["You’re the High Bidder", false]);
  const c = auctionPhoneView({ ...base, mine: "c", lot: { ...up, price: 5 }, player: "Bobby Witt Jr." });
  assert.deepEqual([c.bidLabel, c.canBid], ["Over Your Max Bid", false]);
  const turn = auctionPhoneView({ ...base, mine: "a", lot: waiting, player: null });
  assert.deepEqual([turn.lot, turn.lotLine, turn.bidLabel, turn.canBid, turn.nominate], ["Nobody Yet", "Your turn to nominate", "Bidding Opens When a Player Is Up", false, true]);
  const other = auctionPhoneView({ ...base, mine: "b", lot: waiting, player: null });
  assert.deepEqual([other.lotLine, other.nominate], ["Barry Bonds nominates next", false]);
  const only = auctionPhoneView({ ...base, commishOnly: true, mine: "a", lot: up, player: "Bobby Witt Jr." });
  assert.deepEqual([only.bidLabel, only.canBid], ["Call Out Your Bid in the Room", false]);
  assert.equal(auctionPhoneView({ ...base, commishOnly: true, mine: "a", lot: waiting, player: null }).nominate, false);
  assert.match(only.note, /commissioner only/);
});

test("the phone before the first nomination and after the last sale", () => {
  const base = { names, mine: "a", status: "scheduled", books, spots: 15, increment: 1, commishOnly: false, player: null };
  assert.deepEqual(((v) => [v.mode, v.msgTitle])(auctionPhoneView({ ...base, lot: null })), ["msg", "The Auction Starts Soon"]);
  assert.deepEqual(((v) => [v.mode, v.msgTitle])(auctionPhoneView({ ...base, status: "complete", lot: null })), ["msg", "Auction Complete"]);
  assert.equal(auctionPhoneView({ ...base, status: "paused", lot: up }).bidLabel, "Draft Paused");
});
