import { test } from "node:test";
import assert from "node:assert/strict";
import { compareDraftHistory, draftFacts, draftIdOf, draftPickLabel, draftPicksByPosition, draftPicksByRound, draftPicksBySide, draftPositions, draftTeamPicks, importedDraftDetail, importedDraftId, importedDraftSeason, inferDraftOrder, seasonOfDraft, type DraftHistoryPick, type DraftHistoryRow } from "./draftHistory";
import { franchiseForPick } from "./draftMath";
import type { HistoryDraft, HistoryDraftPick } from "./historyShapes";

const row = (o: Partial<DraftHistoryRow> = {}): DraftHistoryRow => ({ id: "s2025", season: 2025, name: "Draft", auction: false, rounds: 4, picks: 12, at: null, ...o });
/** Three teams, four rounds; `trades` gives a pick to another team. */
const made = (kind: "snake" | "linear", trades: Record<number, number> = {}) =>
  Array.from({ length: 12 }, (_, i) => ({ overall: i + 1, round: Math.floor(i / 3) + 1, team: trades[i + 1] ?? Number(franchiseForPick(i + 1, ["2", "0", "1"], null, kind)) }));

test("a draft id from a link: an imported season's, or a draft's own id", () => {
  assert.equal(importedDraftSeason(importedDraftId(2025)), 2025);
  assert.equal(draftIdOf("s2025"), "s2025");
  assert.equal(draftIdOf("0ee0e470-0d3d-4fa1-8259-2ac4282bc6ee"), "0ee0e470-0d3d-4fa1-8259-2ac4282bc6ee");
  for (const bad of ["", "s25", "summary", "2025", null, undefined, 7]) assert.equal(draftIdOf(bad), null, String(bad));
});

test("a draft's season: the season it was held for, not the calendar year", () => {
  const at = (s: string) => new Date(s).getTime();
  const rolled = [{ season: 2026, at: at("2026-11-01") }, { season: 2027, at: at("2027-11-05") }];
  assert.equal(seasonOfDraft(at("2026-03-01"), rolled, 2028), 2026);
  assert.equal(seasonOfDraft(at("2026-12-20"), rolled, 2028), 2027, "a December startup is next year's draft");
  assert.equal(seasonOfDraft(at("2028-02-01"), rolled, 2028), 2028);
  assert.equal(seasonOfDraft(at("2026-12-20"), [], 2027), 2027);
});

test("an imported draft's order: snake or linear, through trades in any round", () => {
  assert.deepEqual(inferDraftOrder(made("snake"), 3), { order: [2, 0, 1], kind: "snake" });
  assert.deepEqual(inferDraftOrder(made("linear"), 3), { order: [2, 0, 1], kind: "linear" });
  assert.deepEqual(inferDraftOrder(made("snake", { 1: 0 }), 3), { order: [2, 0, 1], kind: "snake" }, "a traded 1.01 still sits in its first owner's column");
});

test("no order for picks that make no board: uneven rounds, a repeated pick number, one team", () => {
  assert.equal(inferDraftOrder(made("snake").map((p) => (p.overall === 5 ? { ...p, round: 1 } : p)), 3), null);
  assert.equal(inferDraftOrder(made("snake").map((p) => (p.overall === 5 ? { ...p, overall: 4 } : p)), 3), null);
  assert.equal(inferDraftOrder([{ overall: 1, round: 1, team: 0 }], 1), null);
});

const hp = (pick: number, round: number, team: number, o: Partial<HistoryDraftPick> = {}): HistoryDraftPick => ({ pick, round, teamKey: `t${team}`, teamName: `Team ${team}`, franchiseId: team === 0 ? "f0" : null, yahooPlayerId: null, playerId: null, name: `Player ${pick}`, position: "SS,2B", team: "KC", cost: null, ...o });
const draft = (picks: HistoryDraftPick[], o: Partial<HistoryDraft> = {}): HistoryDraft => ({ type: null, auction: false, rounds: 4, picks, ...o });

test("an imported snake draft opens with a board, its picks labeled by round", () => {
  const d = importedDraftDetail(row(), draft(made("snake").map((p) => hp(p.overall, p.round, p.team))));
  assert.deepEqual(d.order?.map((t) => d.teams[t].name), ["Team 2", "Team 0", "Team 1"]);
  assert.equal(draftPickLabel(d.picks[4]), "2.02");
  assert.deepEqual(d.picks[0].positions, ["SS", "2B"]);
  assert.deepEqual(draftFacts(d), ["Snake", "4 Rounds", "12 Picks"]);
  assert.deepEqual(draftFacts({ ...d, picks: d.picks.filter((p) => p.round > 2) })[1], "Rounds 3 to 4");
});

test("an imported auction has no board and no rounds", () => {
  const r = row({ name: "Auction Draft", auction: true, rounds: 0, picks: 2 });
  const d = importedDraftDetail(r, draft([hp(2, 1, 1, { cost: 41 }), hp(1, 1, 0, { cost: 52, keeper: true })], { auction: true }));
  assert.equal(d.order, null);
  assert.deepEqual(d.picks.map((p) => [draftPickLabel(p), p.cost, p.keeper ?? false]), [["1", 52, true], ["2", 41, false]]);
  assert.deepEqual(draftFacts(d), ["2 Picks"]);
});

test("newest first, and the positions in the site's order", () => {
  const list = [row({ id: "a", season: 2025 }), row({ id: "b", season: 2026, at: "2026-03-01" }), row({ id: "c", season: 2026, at: "2026-07-01" })];
  assert.deepEqual(list.sort(compareDraftHistory).map((d) => d.id), ["c", "b", "a"]);
  assert.deepEqual(draftPositions([{ positions: ["SP"] }, { positions: ["SS", "2B"] }, { positions: ["C"] }]), ["C", "2B", "SS", "SP"]);
});

const pick = (overall: number, team: number, positions: string[], cost: number | null = null) => ({ overall, round: Math.ceil(overall / 2), slot: ((overall - 1) % 2) + 1, team, name: `P${overall}`, positions, club: null, cost }) as unknown as DraftHistoryPick;
const overalls = (l: readonly DraftHistoryPick[]) => l.map((p) => p.overall);

test("a draft's picks by round, by position, and by hitters and pitchers", () => {
  const picks = [pick(1, 0, ["OF"]), pick(2, 1, ["SP"]), pick(3, 1, ["SS", "2B"]), pick(4, 0, [])];
  const d = { draft: row(), picks };
  assert.deepEqual(draftPicksByRound(d).map((g) => [g.label, overalls(g.picks)]), [["Round 1", [1, 2]], ["Round 2", [3, 4]]]);
  assert.deepEqual(draftPicksByRound(d, [picks[3]]).map((g) => g.label), ["Round 2"], "a round no pick is in stays out");
  assert.deepEqual(draftPicksByPosition(picks).map((g) => [g.label, overalls(g.picks)]), [["SS", [3]], ["OF", [1]], ["SP", [2]]]);
  const { hitters, pitchers } = draftPicksBySide(picks);
  assert.deepEqual([overalls(hitters), overalls(pitchers)], [[1, 3, 4], [2]]);
  assert.deepEqual(overalls(draftTeamPicks(d, 1)), [2, 3], "in the order it picked");
});

test("an auction's sales group twenty at a time, and a team's list starts with its dearest", () => {
  const picks = Array.from({ length: 25 }, (_, i) => pick(i + 1, i % 2, ["OF"], i === 4 ? 50 : 1));
  const d = { draft: row({ auction: true, rounds: 0 }), picks };
  assert.deepEqual(draftPicksByRound(d).map((g) => [g.label, g.picks.length]), [["Picks 1 to 20", 20], ["Picks 21 to 25", 5]]);
  assert.deepEqual(overalls(draftTeamPicks(d, 0)).slice(0, 2), [5, 1]);
});
