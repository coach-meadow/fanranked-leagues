import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cardIsMine, isMoveFilter, matchesFilter, moveCounts, moveKind, movesPage, movesQueryString, moveTeams, parseMovesQuery, posText, teamIdsOf, toMoveCard,
  MOVE_FILTERS, MOVES_PER_PAGE, type MoveCardData,
} from "./historyMoves";
import type { HistoryMove, HistoryMovePlayer } from "./historyShapes";

const player = (name: string, move: HistoryMovePlayer["move"], over: Partial<HistoryMovePlayer> = {}): HistoryMovePlayer => ({
  name, playerId: null, yahooPlayerId: null, position: null, team: null, move,
  from: { type: null, teamKey: null, name: null }, to: { type: null, teamKey: null, name: null }, ...over,
});
const move = (over: Partial<HistoryMove>): HistoryMove => ({ key: "k1", type: "add", status: "successful", at: "2025-05-01T12:00:00Z", teamKey: "t.1", teamName: "Aces", franchiseId: "F1", bid: null, players: [], trade: null, ...over });

test("moveKind: the ledger's verbs", () => {
  assert.equal(moveKind(move({ type: "trade" })), "trade");
  assert.equal(moveKind(move({ type: "commish", players: [player("A", "add")] })), "commish");
  assert.equal(moveKind(move({ type: "add", players: [player("A", "add", { from: { type: "WAIVERS", teamKey: null, name: null } })] })), "claim", "from waivers, any case");
  assert.equal(moveKind(move({ type: "add", bid: 0, players: [player("A", "add", { from: { type: "freeagents", teamKey: null, name: null } })] })), "claim", "a bid, even 0, is a claim");
  assert.equal(moveKind(move({ type: "add", players: [player("A", "add")] })), "add");
  assert.equal(moveKind(move({ type: "add_drop", players: [player("A", "add"), player("B", "drop")] })), "add_drop");
  assert.equal(moveKind(move({ type: "drop", players: [] })), "drop", "drop from the type");
  assert.equal(moveKind(move({ type: "other", players: [player("B", "drop")] })), "drop", "drop from a dropped player");
  assert.equal(moveKind(move({ type: "other", players: [] })), "other");
});

test("toMoveCard: an add from free agents", () => {
  const m = move({ key: "a1", players: [player("Juan Soto", "add", { yahooPlayerId: "y9", playerId: "p9", position: "LF,RF", team: "NYM", from: { type: "freeagents", teamKey: null, name: null } })] });
  const want: MoveCardData = {
    key: "a1", at: "2025-05-01T12:00:00Z", kind: "add", status: null, teamId: "F1", teamName: "Aces",
    added: [{ key: "y9-add", kind: "player", playerId: "p9", name: "Juan Soto", pos: "LF, RF", mlb: "NYM", note: "From Free Agents" }],
    dropped: [], franchiseIds: ["F1"], tradeId: null,
  };
  assert.deepEqual(toMoveCard(m, 2025), want);
});

test("toMoveCard: a claim with and without a bid, and the drop notes", () => {
  const waivers = { type: "waivers", teamKey: null, name: null };
  const withBid = toMoveCard(move({ bid: 12, players: [player("A", "add", { from: waivers })] }), 2025);
  assert.equal(withBid.kind, "claim");
  assert.equal(withBid.added[0].note, "Won off Waivers for $12");
  const noBid = toMoveCard(move({ players: [player("A", "add", { from: waivers })] }), 2025);
  assert.equal(noBid.added[0].note, "Won off Waivers");
  const drops = toMoveCard(move({ type: "drop", players: [
    player("W", "drop", { to: { type: "waivers", teamKey: null, name: null } }),
    player("F", "drop", { to: { type: "FreeAgents", teamKey: null, name: null } }),
    player("U", "drop", { to: { type: "somewhere", teamKey: null, name: null } }),
  ] }), 2025);
  assert.deepEqual(drops.dropped.map((a) => [a.key, a.note]), [["W-drop", "To Waivers"], ["F-drop", "To Free Agents"], ["U-drop", null]]);
  assert.deepEqual(drops.added, []);
});

test("toMoveCard: status, fallbacks and an unlinked team", () => {
  assert.equal(toMoveCard(move({ status: "Successful" }), 2025).status, null, "a status containing success shows nothing");
  assert.deepEqual(toMoveCard(move({ status: "vetoed" }), 2025).status, { text: "Vetoed", dead: true });
  assert.equal(toMoveCard(move({ status: "" }), 2025).status, null);
  const unlinked = toMoveCard(move({ franchiseId: null, teamKey: "458.t.4", teamName: null }), 2025);
  assert.deepEqual([unlinked.teamId, unlinked.teamName, unlinked.franchiseIds], ["458.t.4", "A team", []]);
  const p = toMoveCard(move({ players: [player("Nobody", "add")] }), 2025).added[0];
  assert.deepEqual([p.key, p.pos, p.mlb, p.playerId], ["Nobody-add", null, null, null], "the key falls back to the name; an empty club reads null");
  assert.equal(toMoveCard(move({ players: [player("Id Only", "add", { playerId: "p1" })] }), 2025).added[0].key, "p1-add");
});

test("toMoveCard: traded cap space and claim budget sit with the team that got them", () => {
  const c = toMoveCard(move({
    key: "fx:9", type: "trade", status: "successful", teamKey: null, teamName: null, franchiseId: null,
    players: [player("Mookie", "trade", { playerId: "p1", to: { type: "team", teamKey: "t.2", name: "Bats" } })],
    trade: { traderTeamKey: "t.1", traderName: "Aces", traderFranchiseId: "F1", tradeeTeamKey: "t.2", tradeeName: "Bats", tradeeFranchiseId: "F2", picks: [], money: [
      { kind: "cap_space", amount: 12.5, year: 2027, fromTeamKey: "t.2", toTeamKey: "t.1" },
      { kind: "faab", amount: 5, year: null, fromTeamKey: "t.2", toTeamKey: "t.1" },
      { kind: "cap_space", amount: null, year: null, fromTeamKey: "t.1", toTeamKey: "t.2" },
    ] },
  }), 2026);
  assert.deepEqual(c.sides![0].assets.map((a) => [a.kind, a.name]), [["money", "$12.50 cap space for 2027"], ["money", "$5 FAAB"]]);
  assert.deepEqual(c.sides![1].assets.map((a) => [a.kind, a.name]), [["player", "Mookie"], ["money", "Cap space"]]);
});

test("toMoveCard: a trade with two picks", () => {
  const m = move({
    key: "tr.7", type: "trade", status: "successful", teamKey: null, teamName: null, franchiseId: null,
    players: [player("Mookie", "trade", { yahooPlayerId: "y1", position: ["SS", "2B"] as any, to: { type: "team", teamKey: "t.2", name: "Bats" } }), player("Ohtani", "trade", { playerId: "p2", to: { type: "team", teamKey: "t.1", name: "Aces" } })],
    trade: { traderTeamKey: "t.1", traderName: "Aces", traderFranchiseId: "F1", tradeeTeamKey: "t.2", tradeeName: null, tradeeFranchiseId: null, picks: [
      { round: 3, originalTeamName: null, fromTeamKey: "t.1", toTeamKey: "t.2" },
      { round: 5, originalTeamName: null, fromTeamKey: "t.1", toTeamKey: "t.2" },
    ] },
  });
  const want: MoveCardData = {
    key: "tr.7", at: "2025-05-01T12:00:00Z", kind: "trade", status: null, added: [], dropped: [],
    sides: [
      { teamId: "F1", teamName: "Aces", assets: [{ key: "p2-trade", kind: "player", playerId: "p2", name: "Ohtani", pos: null, mlb: null, note: null }] },
      { teamId: "t.2", teamName: "A team", assets: [
        { key: "y1-trade", kind: "player", playerId: null, name: "Mookie", pos: "SS, 2B", mlb: null, note: null },
        { key: "pick3-0", kind: "pick", round: 3, name: "Round 3 Pick" },
        { key: "pick5-1", kind: "pick", round: 5, name: "Round 5 Pick" },
      ] },
    ],
    franchiseIds: ["F1"], tradeId: "y2025-tr.7",
  };
  assert.deepEqual(toMoveCard(m, 2025), want);
  const nameOnly = toMoveCard({ ...m, trade: { ...m.trade!, traderTeamKey: null, traderFranchiseId: null, tradeeTeamKey: null, tradeeName: null } }, 2025);
  assert.deepEqual(nameOnly.sides!.map((s) => s.teamId), ["Aces", "team"], "the side id falls back to the key, the name, then \"team\"");
  const vetoed = toMoveCard({ ...m, status: "vetoed" }, 2025);
  assert.equal(vetoed.tradeId, null, "only a trade that went through opens its report");
  const both = toMoveCard({ ...m, trade: { ...m.trade!, tradeeFranchiseId: "F2" } }, 2025);
  assert.deepEqual(both.franchiseIds, ["F1", "F2"]);
});

test("toMoveCard: a trade with no trade block reads as the add and drop shape, and keeps its report", () => {
  const c = toMoveCard(move({ key: "t9", type: "trade", trade: null, players: [player("A", "add")] }), 2024);
  assert.equal(c.kind, "trade");
  assert.equal(c.sides, undefined);
  assert.deepEqual([c.teamId, c.teamName, c.added.length, c.franchiseIds, c.tradeId], ["F1", "Aces", 1, ["F1"], "y2024-t9"]);
});

test("cardIsMine", () => {
  assert.equal(cardIsMine({ franchiseIds: ["F1", "F2"] }, "F2"), true);
  assert.equal(cardIsMine({ franchiseIds: ["F1"] }, "F2"), false);
  assert.equal(cardIsMine({ franchiseIds: [] }, null), false);
  assert.equal(cardIsMine({ franchiseIds: ["F1"] }, null), false);
});

const add = { kind: "add" as const, added: [1], dropped: [], teamId: "A", teamName: "Aces" };
const drop = { kind: "drop" as const, added: [], dropped: [1], teamId: "B", teamName: "Bats" };
const addDrop = { kind: "add_drop" as const, added: [1], dropped: [1], teamId: "A", teamName: "Aces Renamed" };
const claim = { kind: "claim" as const, added: [1], dropped: [], teamId: "C", teamName: "Cubs" };
const trade = { kind: "trade" as const, added: [], dropped: [], sides: [{ teamId: "A", teamName: "Aces" }, { teamId: "B", teamName: "Bats" }] };
const commish = { kind: "commish" as const, added: [1], dropped: [1], teamId: null, teamName: null };

test("matchesFilter: every filter; a trade is never an add or a drop", () => {
  const all = [add, drop, addDrop, claim, trade, commish];
  const by = (f: (typeof MOVE_FILTERS)[number]) => all.filter((m) => matchesFilter(m, f)).map((m) => m.kind);
  assert.deepEqual(by("all"), ["add", "drop", "add_drop", "claim", "trade", "commish"]);
  assert.deepEqual(by("add"), ["add", "add_drop", "claim", "commish"]);
  assert.deepEqual(by("drop"), ["drop", "add_drop", "commish"]);
  assert.deepEqual(by("trade"), ["trade"]);
  assert.deepEqual(by("waiver"), ["claim"]);
  assert.equal(matchesFilter({ kind: "trade", added: [1], dropped: [1] }, "add"), false);
});

test("teamIdsOf", () => {
  assert.deepEqual(teamIdsOf(trade), ["A", "B"]);
  assert.deepEqual(teamIdsOf(add), ["A"]);
  assert.deepEqual(teamIdsOf(commish), []);
  assert.deepEqual(teamIdsOf({ sides: [], teamId: "Z" }), ["Z"], "an empty sides list reads the team");
});

test("moveTeams: the later name for an id wins, sorted by name", () => {
  assert.deepEqual(moveTeams([add, drop, trade, addDrop, claim, commish]), [{ id: "A", name: "Aces Renamed" }, { id: "B", name: "Bats" }, { id: "C", name: "Cubs" }]);
  assert.deepEqual(moveTeams([{ kind: "add", added: [1], dropped: [], teamId: "X", teamName: null }]), [{ id: "X", name: "A team" }]);
});

test("moveCounts, with and without a team", () => {
  const all = [add, drop, addDrop, claim, trade, commish];
  assert.deepEqual(moveCounts(all, null), { all: 6, add: 4, drop: 3, trade: 1, waiver: 1 });
  assert.deepEqual(moveCounts(all, "A"), { all: 3, add: 2, drop: 1, trade: 1, waiver: 0 });
  assert.deepEqual(moveCounts(all, "nobody"), { all: 0, add: 0, drop: 0, trade: 0, waiver: 0 });
});

test("movesPage: filter, team, clamped page, stored", () => {
  const cards = Array.from({ length: 60 }, (_, i) => ({ ...(i % 3 === 0 ? drop : add), key: String(i) }));
  const p1 = movesPage(cards, { filter: "all", team: null, page: 1 });
  assert.equal(MOVES_PER_PAGE, 25);
  assert.deepEqual([p1.items.length, p1.page, p1.stored], [25, { page: 1, pages: 3, start: 0, end: 25, total: 60 }, 60]);
  const last = movesPage(cards, { filter: "all", team: null, page: 99 });
  assert.deepEqual([last.page.page, last.items.map((c) => c.key)[0], last.items.length], [3, "50", 10], "page 99 clamps to the last page");
  const bats = movesPage(cards, { filter: "all", team: "B", page: 1 });
  assert.deepEqual([bats.page.total, bats.items.every((c) => c.teamId === "B"), bats.counts.all, bats.counts.drop, bats.stored], [20, true, 20, 20, 60]);
  assert.deepEqual(bats.teams, [{ id: "A", name: "Aces" }, { id: "B", name: "Bats" }], "the team list is built from every card");
  const none = movesPage([], { filter: "trade", team: null, page: 1 });
  assert.deepEqual([none.items, none.page, none.stored], [[], { page: 1, pages: 1, start: 0, end: 0, total: 0 }, 0]);
  assert.equal(movesPage(cards, { filter: "add", team: null, page: 2 }, 10).items.length, 10, "the size can be given");
});

test("movesQueryString and parseMovesQuery", () => {
  assert.equal(movesQueryString({ filter: "all", team: null, page: 1 }), "filter=all&page=1");
  assert.equal(movesQueryString({ filter: "trade", team: "a b&c", page: 2 }), "filter=trade&page=2&team=a%20b%26c", "the team is encoded");
  assert.deepEqual(parseMovesQuery({}), { filter: "all", team: null, page: 1 }, "defaults");
  assert.deepEqual(parseMovesQuery({ filter: "waiver", page: "3", team: "F1" }), { filter: "waiver", team: "F1", page: 3 });
  assert.deepEqual(parseMovesQuery({ team: "" }), { filter: "all", team: null, page: 1 }, "an empty team is every team");
  assert.equal(parseMovesQuery({ filter: "bogus" }), null);
  assert.equal(parseMovesQuery({ filter: ["all", "add"] }), null);
  for (const page of ["0", "1.5", "abc", "", "10001", "-1", ["1", "2"], 1.5]) assert.equal(parseMovesQuery({ page }), null, `page ${JSON.stringify(page)}`);
  assert.deepEqual(parseMovesQuery({ page: "10000" }), { filter: "all", team: null, page: 10000 });
  assert.deepEqual(parseMovesQuery({ page: 4 }), { filter: "all", team: null, page: 4 });
  assert.equal(parseMovesQuery({ team: "x".repeat(121) }), null, "a 121-character team");
  assert.ok(parseMovesQuery({ team: "x".repeat(120) }));
  assert.equal(parseMovesQuery({ team: "a\nb" }), null, "a control character");
  assert.equal(parseMovesQuery({ team: ["a", "b"] }), null);
  const q = parseMovesQuery({ filter: "drop", page: "2", team: "Team & Co" })!;
  assert.equal(movesQueryString(q), "filter=drop&page=2&team=Team%20%26%20Co");
  assert.equal(isMoveFilter("add"), true);
  assert.equal(isMoveFilter("adds"), false);
});

test("posText", () => {
  assert.equal(posText(["SS", "2B"]), "SS, 2B");
  assert.equal(posText("1B,2B, 3B"), "1B, 2B, 3B");
  assert.equal(posText(""), null);
  assert.equal(posText(null), null);
  assert.equal(posText(undefined), null);
  assert.equal(posText([" ", ""]), null);
});
