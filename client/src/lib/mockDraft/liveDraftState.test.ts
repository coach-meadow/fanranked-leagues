/** A hosted draft as the room's DraftState: keepers, traded picks, passes and ranks that hold still. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { liveBoardState, liveRoomScoring, turnPicks, type LiveBoardInput } from "./liveDraftState";
import { currentOverall, currentTeam, ownerOf } from "@shared/mockDraft/engine";
import { leagueBoardView } from "@/components/draft/room/leagueBoardView";
import { bandMode, nextPickNote, tickerCells } from "@/components/draft/room/bandState";
import { pickFeedLines } from "@/components/draft/room/pickFeedView";
import { RevealController } from "./reveal";

const order = ["fa", "fb"];
const config = { mode: "startup", sport: "baseball", teams: 2, rounds: 3, order: "snake", userTeams: [0], slots: { BN: 3 }, seed: 1, teamNames: ["A", "B"] } as LiveBoardInput["config"];
const pool = ["p1", "p2", "p3", "p4", "p5", "p6", "p7"].map((id, i) => ({ id, rank: i + 1, name: id.toUpperCase(), positions: ["OF"] }));
const sel = (pickNo: number, franchiseId: string, playerId: string, madeBy = "user") =>
  ({ pickNo, round: Math.ceil(pickNo / 2), slotInRound: ((pickNo - 1) % 2) + 1, franchiseId, playerId, madeBy });
const base = (over: Partial<LiveBoardInput>): LiveBoardInput => ({
  config, order, selections: [], currentPickNo: 1, complete: false, pool, known: () => undefined, fallbackPosition: "UTIL", ...over,
});

test("keeper league: a keeper seeded in round 3 waits in keepers, so pick 1 is still on the clock", () => {
  // Round 3 snake: pick 5 is A's, pick 6 is B's. B keeps k9 at pick 6.
  const s = liveBoardState(base({ selections: [sel(6, "fb", "k9", "keeper")] }));
  assert.equal(currentOverall(s), 1, "the engine's pick on the clock matches the server's");
  assert.equal(currentTeam(s), 0);
  assert.deepEqual(s.keepers, { 6: "k9" });
  assert.equal(s.picks.length, 0);
  assert.ok(!s.available.includes("k9"), "the kept player is off the board");
  assert.equal(s.pool.find((p) => p.id === "k9")?.name, "Drafted player");
});

test("keeper league: once the draft passes the keeper's slot, he is a made pick that still wears the keeper mark", () => {
  const s = liveBoardState(base({
    selections: [sel(1, "fa", "p1"), sel(2, "fb", "p2"), sel(3, "fb", "p3"), sel(4, "fa", "p4"), sel(6, "fb", "k9", "keeper"), sel(5, "fa", "p5")],
    currentPickNo: null, complete: true,
  }));
  assert.deepEqual(s.picks.map((p) => p.playerId), ["p1", "p2", "p3", "p4", "p5", "k9"]);
  assert.equal(s.keepers?.[6], "k9");
  assert.equal(s.complete, true);
});

test("traded picks: the owner from the detail drives the ticker, the board and who is up", () => {
  // A traded pick 2 (B's slot) to A: A picks 1 and 2 back to back.
  const s = liveBoardState(base({ selections: [sel(1, "fa", "p1")], currentPickNo: 2, pickOwners: { 2: { franchiseId: "fa" }, 3: { franchiseId: "fb" } } }));
  assert.deepEqual(s.pickOwners, { 2: 0 }, "only picks that moved are listed");
  assert.equal(ownerOf(s, 2), 0);
  assert.equal(currentTeam(s), 0, "A is on the clock for pick 2");
  assert.equal(ownerOf(s, 3), 1);
});

test("a passed pick before the current one is a placeholder, so the count lines up", () => {
  const s = liveBoardState(base({ selections: [sel(1, "fa", "p1")], currentPickNo: 3 }));
  assert.equal(currentOverall(s), 3);
  assert.equal(s.picks[1].playerId, "pass:2");
  assert.equal(s.pool.find((p) => p.id === "pass:2")?.name, "Pick Passed");
  assert.ok(!s.available.includes("pass:2"));
});

test("a skipped pick reads Pick Skipped behind the clock, and a made-up pick takes its place", () => {
  const skipped = liveBoardState(base({ selections: [sel(2, "fb", "p2")], currentPickNo: 3, owedPicks: [1] }));
  assert.equal(skipped.picks.length, 2);
  assert.equal(skipped.pool.find((p) => p.id === skipped.picks[0].playerId)?.name, "Pick Skipped");
  assert.equal(skipped.clockOverall, undefined, "a clock moving forward follows the picks");
  assert.equal(currentOverall(skipped), 3);
  const made = liveBoardState(base({ selections: [sel(1, "fa", "p7"), sel(2, "fb", "p2")], currentPickNo: 3, owedPicks: [] }));
  assert.deepEqual(made.picks.map((p) => p.playerId), ["p7", "p2"]);
  assert.equal(currentOverall(made), 3);
});

test("the last clock: the pick up sits behind picks already made, and the board keeps them all", () => {
  const selections = [sel(2, "fb", "p2"), sel(3, "fb", "p3"), sel(4, "fa", "p4"), sel(5, "fa", "p5"), sel(6, "fb", "p6")];
  const s = liveBoardState(base({ selections, currentPickNo: 1, owedPicks: [1] }));
  assert.equal(s.picks.length, 6, "no made pick drops off the board");
  assert.equal(s.clockOverall, 1);
  assert.equal(currentOverall(s), 1, "pick 1 is up");
  assert.equal(currentTeam(s), 0, "for the team that owes it");
  assert.equal(s.complete, false);
  assert.ok(!s.available.includes("p6"));
  // The board and the ticker show it open and on the clock, not as a pick made.
  const cell = leagueBoardView(s).rounds[0].cells.find((c) => c.overall === 1)!;
  assert.equal(cell.kind, "clock");
  assert.equal(cell.player, null);
  const [tick] = tickerCells(s, 1, 2);
  assert.equal(tick.kind, "now");
  assert.equal(tick.player, null);
});

test("turn picks: a made pick after a last clock is nobody's turn", () => {
  const x = { total: 6, mine: (o: number) => o % 2 === 0, made: (o: number) => o !== 6 };
  assert.deepEqual(turnPicks(x), [6]);
});

test("turn picks: a keeper seated in a team's last pick is not a turn, so the band says the picks are done (DR5)", () => {
  // Two teams, three rounds, snake: A holds 1, 4, 5 and B holds 2, 3, 6. B's keeper sits in pick 6 from the start, and
  // A, who kept nobody, is on the clock at pick 5.
  const selections = [sel(6, "fb", "k9", "keeper"), sel(1, "fa", "p1"), sel(2, "fb", "p2"), sel(3, "fb", "p3"), sel(4, "fa", "p4")];
  const s = liveBoardState(base({ selections, currentPickNo: 5 }));
  const made = new Set(selections.map((x) => x.pickNo));
  const before = turnPicks({ total: 6, mine: (o) => [2, 3, 6].includes(o), made: (o) => o === 6 });
  assert.deepEqual(before, [2, 3], "before the start the keeper's slot is already not a pick to come");
  const mine = turnPicks({ total: 6, mine: (o) => [2, 3, 6].includes(o), made: (o) => made.has(o) });
  assert.deepEqual(mine, []);
  // B is not on deck for the slot its keeper holds (no "You're Up Next", no on deck alert), and its picks read done.
  assert.equal(bandMode({ status: "active", onClockNow: false, complete: false, overall: 5, myPicks: mine }), "waiting");
  assert.deepEqual(nextPickNote(s, mine, 5, "waiting"), { kind: "done" });
  // The old count kept the keeper's slot, which put B on deck for a pick the clock steps over.
  assert.equal(bandMode({ status: "active", onClockNow: false, complete: false, overall: 5, myPicks: [2, 3, 6] }), "onDeck");
});

test("ranks hold still: the pool's board rank is adp and consensus rank; drafted players keep theirs", () => {
  const s = liveBoardState(base({
    selections: [sel(1, "fa", "p1")], currentPickNo: 2, pool: pool.slice(1),
    known: (id) => (id === "p1" ? { name: "P1", positions: ["OF"] } : undefined), pickedRanks: { p1: 1 },
  }));
  assert.equal(s.pool.find((p) => p.id === "p2")?.adp, 2, "p2 stays 2 after p1 is drafted");
  assert.equal(s.pool.find((p) => p.id === "p1")?.consensusRank, 1);
  assert.equal(s.pool.find((p) => p.id === "p1")?.name, "P1");
});

test("drafted players keep their age (a pick the room has not revealed yet still lists as available)", () => {
  const s = liveBoardState(base({
    selections: [sel(1, "fa", "p1")], currentPickNo: 2, pool: pool.slice(1),
    known: (id) => (id === "p1" ? { name: "P1", positions: ["OF"] } : undefined), pickedAges: { p1: 26.4 },
  }));
  assert.equal(s.pool.find((p) => p.id === "p1")?.age, 26.4);
  const none = liveBoardState(base({ selections: [sel(1, "fa", "p1")], currentPickNo: 2, pool: pool.slice(1), known: () => undefined }));
  assert.equal(none.pool.find((p) => p.id === "p1")?.age, undefined, "no age sent, none made up");
});

test("drafted players keep the market's ADP (pickedAdp), so Show Drafted's ADP column has it; none sent, none made up", () => {
  const s = liveBoardState(base({
    selections: [sel(1, "fa", "p1")], currentPickNo: 2, pool: pool.slice(1),
    known: (id) => (id === "p1" ? { name: "P1", positions: ["OF"] } : undefined), pickedRanks: { p1: 1 }, pickedAdp: { p1: 4.2 },
  }));
  const p1 = s.pool.find((p) => p.id === "p1")!;
  assert.equal(p1.marketAdp, 4.2);
  assert.equal(p1.adp, 1, "the board rank stays the rank");
  const none = liveBoardState(base({ selections: [sel(1, "fa", "p1")], currentPickNo: 2, pool: pool.slice(1), known: () => undefined }));
  assert.equal("marketAdp" in none.pool.find((p) => p.id === "p1")!, false);
});

test("a drafted player's club (where a player no MLB club holds plays) rides from the detail onto the room's player", () => {
  const drafted = (k: { name: string; team: string; positions: string[]; club?: string | null }) =>
    liveBoardState(base({ selections: [sel(1, "fa", "p1")], currentPickNo: 2, pool: pool.slice(1), known: (id) => (id === "p1" ? k : undefined) })).pool.find((p) => p.id === "p1")!;
  assert.equal(drafted({ name: "College Bat", team: "FA", positions: ["SS"], club: "Vanderbilt" }).club, "Vanderbilt");
  assert.equal("club" in drafted({ name: "Free Agent", team: "FA", positions: ["OF"] }), false, "no club sent, no field");
});

test("a forfeited keeper slot reads as a forfeited pick", () => {
  const s = liveBoardState(base({ selections: [sel(1, "fa", "forfeit:fa:1", "keeper")], currentPickNo: 2 }));
  assert.equal(s.pool.find((p) => p.id === "forfeit:fa:1")?.name, "Forfeited Pick");
  assert.equal(currentOverall(s), 2);
});

test("liveRoomSlots: starting slots kept, LF/CF/RF as their own seats, IF and custom slots to UTIL, reserves out, bench pads to rounds", async () => {
  const { liveRoomSlots, liveRoomMode } = await import("./liveDraftState");
  assert.deepEqual(liveRoomSlots({ C: 2, "1B": 1, LF: 1, CF: 1, RF: 1, IF: 1, SP: 5, RP: 2, BN: 4, IR: 3, MiLB: 10, NA: 1, TAXI: 2 }, [{ count: 1 }], 23),
    { C: 2, "1B": 1, LF: 1, CF: 1, RF: 1, UTIL: 2, SP: 5, RP: 2, BN: 8 });
  // Cousin Eddie's RV Park: LF/CF/RF + 2 OF stays that shape, never 5 OF.
  assert.deepEqual(liveRoomSlots({ LF: 1, CF: 1, RF: 1, OF: 2 }, [], 6), { LF: 1, CF: 1, RF: 1, OF: 2, BN: 1 });
  // My Team seats in the room's order, whatever order the league's slots were saved in (Postgres jsonb sorts keys by length).
  assert.deepEqual(Object.keys(liveRoomSlots({ C: 1, P: 6, "1B": 1, CF: 1, LF: 1, OF: 2, RF: 1, SP: 4, UTIL: 2 }, [], 40)!), ["C", "1B", "LF", "CF", "RF", "OF", "UTIL", "SP", "P", "BN"]);
  assert.equal(liveRoomSlots(null, [], 23), null);
  assert.equal(liveRoomSlots({ BN: 10, MiLB: 5 }, [], 23), null, "no starting slots");
  assert.deepEqual(liveRoomSlots({ C: 1, SP: 1 }, null, 1), { C: 1, SP: 1, BN: 0 }, "fewer rounds than starters: no bench");
  assert.equal(liveRoomMode("rookie", "dynasty"), "rookie");
  assert.equal(liveRoomMode("startup", "dynasty"), "startup");
  assert.equal(liveRoomMode("startup", "keeper"), "redraft");
  assert.equal(liveRoomMode("startup", "redraft"), "redraft");
});

test("Best Value (Nov 2026): a pool row's market ADP rides apart as marketAdp; adp stays the board rank, so tiers hold", () => {
  const withAdp = pool.map((p) => (p.id === "p2" ? { ...p, adp: 9.5 } : p));
  const s = liveBoardState(base({ pool: withAdp }));
  const p2 = s.pool.find((p) => p.id === "p2")!;
  assert.equal(p2.adp, 2);
  assert.equal(p2.consensusRank, 2);
  assert.equal(p2.marketAdp, 9.5);
  assert.ok(!("marketAdp" in s.pool.find((p) => p.id === "p1")!), "no field without one");
});

test("a season league's scoring as the room's, or null when Frank cannot score it the league's way (Nov 1 2026)", () => {
  const FIVE = ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K_P", "ERA", "WHIP"];
  // Standard 5x5 roto is the mock's original room: no scoring stored.
  assert.deepEqual(liveRoomScoring({ format: "roto_5x5", categories: FIVE }), { scoring: null });
  assert.deepEqual(liveRoomScoring({ format: "roto_5x5" }), { scoring: null }, "no categories saved scores the engines' 5x5");
  // The hosted default: head-to-head categories over the 5x5 list.
  assert.deepEqual(liveRoomScoring({ format: "h2h_categories", categories: FIVE, h2hMode: "each_category" }), { scoring: { format: "h2h_cats", cats: FIVE } });
  assert.deepEqual(liveRoomScoring({ format: "roto_5x5", categories: ["R", "HR", "OBP", "QS"] }), { scoring: { format: "roto", cats: ["R", "HR", "OBP", "QS"] } });
  assert.deepEqual(liveRoomScoring({ format: "roto_5x5", categories: FIVE, lowerIsBetter: ["ERA", "WHIP"] }), { scoring: null }, "the default directions, saved");
  // Points: the league's weights, or the engines' defaults when none are saved.
  assert.deepEqual(liveRoomScoring({ format: "points", weights: { HR: 4, R: 1, SB: 2, K_P: 1, W: 0 } }), { scoring: { format: "points", weights: { HR: 4, R: 1, SB: 2, K_P: 1 } } });
  assert.equal(liveRoomScoring({ format: "h2h_points" })?.scoring?.format, "h2h_points");
  // Nothing half scored: an unprojected stat, a custom category, a flipped direction, an unknown or missing format.
  assert.equal(liveRoomScoring({ format: "roto_5x5", categories: [...FIVE, "NSB"] }), null);
  assert.equal(liveRoomScoring({ format: "points", weights: { HR: 4, CS: -1 } }), null);
  assert.equal(liveRoomScoring({ format: "roto_5x5", categories: ["R", "MYCAT"], customCats: [{ key: "MYCAT", label: "My Cat", formula: "HR + SB" }] }), null);
  assert.equal(liveRoomScoring({ format: "roto_5x5", categories: FIVE, lowerIsBetter: ["ERA", "WHIP", "SV"] }), null);
  assert.equal(liveRoomScoring({ format: "auction" }), null);
  assert.equal(liveRoomScoring({ categories: FIVE }), null, "the engines disagree on a missing format");
  assert.equal(liveRoomScoring(null), null);
});

test("End of the Draft (board Draft-End): the last real pick lands with the keeper round at once, one flip, one Kept line", () => {
  // Round 3 is both teams' keepers, seated before the draft. Pick 4 is the last pick anyone makes.
  const keeperSel = [sel(5, "fa", "k8", "keeper"), sel(6, "fb", "k9", "keeper")];
  const before = liveBoardState(base({ selections: [sel(1, "fa", "p1"), sel(2, "fb", "p2"), sel(3, "fb", "p3"), ...keeperSel], currentPickNo: 4 }));
  const after = liveBoardState(base({ selections: [sel(1, "fa", "p1"), sel(2, "fb", "p2"), sel(3, "fb", "p3"), sel(4, "fa", "p4"), ...keeperSel], currentPickNo: null, complete: true }));
  // The room's reveal delta (LiveMockDraft): the new tail is pick 4 and both keeper slots.
  const made = after.picks.slice(before.picks.length);
  assert.deepEqual(made.map((p) => p.overall), [4, 5, 6]);
  const room = new RevealController(350, { set: () => assert.fail("nothing waits"), clear: () => {} }, true);
  room.load(after, made);
  const snap = room.getSnapshot();
  assert.equal(snap.revealing, false, "the room is still the moment the last pick lands");
  assert.equal(snap.displayState, after);
  assert.equal(snap.lastRevealed?.overall, 4, "the only flip is the real pick's");
  assert.equal(snap.seq, 1);
  // The board marks both keepers Kept in their round, and the feed gives them one line.
  const view = leagueBoardView(after);
  const kept = view.rounds.flatMap((r) => r.cells).filter((c) => c.player?.keeper).map((c) => c.player!.id);
  assert.deepEqual(kept.sort(), ["k8", "k9"]);
  const lines = pickFeedLines(after, 40);
  assert.deepEqual(lines[0], { kind: "kept", key: "kept-5", label: "Round 3", note: "2 keepers, 1 a team. Placed before the draft." });
  assert.equal(lines[1].kind === "pick" && lines[1].pick.overall, 4);
});
