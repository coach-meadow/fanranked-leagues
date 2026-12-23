import { test } from "node:test";
import assert from "node:assert/strict";
import { replaySeasons, mergeNativeStints, packStints, unpackStints, stintsByRef, draftTime, type SeasonInput } from "./tradeHistoryStints";

// Two seasons of a small league. Team A links to franchise fA both years; team B never links and changes its key
// and name, so it must be chained by the players it keeps.
const P = (id: string) => ({ name: `Player ${id}`, playerId: null, yahooPlayerId: id, position: "OF", team: "X" });
const pick = (id: string, teamKey: string, franchiseId: string | null, round = 1) => ({ pick: 1, round, teamKey, teamName: teamKey, franchiseId, yahooPlayerId: id, playerId: null, name: `Player ${id}`, position: "OF", team: "X", cost: null });
const mv = (key: string, at: string, type: any, players: { id: string; from: [string, string | null]; to: [string, string | null] }[]) => ({
  key, at, type, status: "successful", teamKey: null, teamName: null, franchiseId: null, bid: null, trade: null,
  players: players.map((p) => ({ ...P(p.id), move: type === "trade" ? "trade" : "add", from: { type: p.from[0], teamKey: p.from[1], name: p.from[1] }, to: { type: p.to[0], teamKey: p.to[1], name: p.to[1] } })),
});
const roster = (teamKey: string, franchiseId: string | null, ids: string[]) => ({ teamKey, name: teamKey, franchiseId, players: ids.map((id) => ({ ...P(id), slot: "OF", status: null, keeper: null })) });

const s1: SeasonInput = {
  season: 2017, openingDay: "2017-04-02",
  teams: [{ teamKey: "a1", name: "Aces", franchiseId: "fA" }, { teamKey: "b1", name: "Bears", franchiseId: null }],
  draft: { type: "live", auction: false, rounds: 3, draftAt: "2017-03-20T00:00:00.000Z", picks: [pick("1", "a1", "fA"), pick("2", "a1", "fA"), pick("3", "b1", null), pick("4", "b1", null), pick("8", "b1", null), pick("9", "b1", null)] } as any,
  transactions: { count: 3, byType: {}, items: [
    mv("add5", "2017-05-01T00:00:00.000Z", "add", [{ id: "5", from: ["freeagents", null], to: ["team", "a1"] }]),
    mv("tr1", "2017-08-01T00:00:00.000Z", "trade", [{ id: "1", from: ["team", "a1"], to: ["team", "b1"] }, { id: "3", from: ["team", "b1"], to: ["team", "a1"] }]),
    mv("drop2", "2017-09-01T00:00:00.000Z", "drop", [{ id: "2", from: ["team", "a1"], to: ["waivers", null] }]),
  ] } as any,
  rosters: { at: { week: 25, date: null }, teams: [roster("a1", "fA", ["3", "5"]), roster("b1", null, ["1", "4", "8", "9"])] } as any,
};
const s2: SeasonInput = {
  season: 2018, openingDay: "2018-03-29",
  teams: [{ teamKey: "a2", name: "Aces", franchiseId: "fA" }, { teamKey: "b2", name: "Bruins", franchiseId: null }],
  // Keepers are drafted again (Yahoo keeper leagues); 5 is carried without a pick; 9 was not kept.
  draft: { type: "live", auction: false, rounds: 3, draftAt: "2018-03-10T00:00:00.000Z", picks: [pick("3", "a2", "fA"), pick("6", "a2", "fA"), pick("1", "b2", null), pick("4", "b2", null), pick("8", "b2", null), pick("7", "b2", null)] } as any,
  transactions: { count: 1, byType: {}, items: [mv("tr2", "2018-07-01T00:00:00.000Z", "trade", [{ id: "1", from: ["team", "b2"], to: ["team", "a2"] }])] } as any,
  rosters: { at: { week: 25, date: null }, teams: [roster("a2", "fA", ["3", "5", "6", "1"]), roster("b2", null, ["4", "8", "7"])] } as any,
};

test("the replay follows a player through the draft, a trade, a keeper season and a second trade", () => {
  const r = replaySeasons([s2, s1]);
  const by = stintsByRef(r.stints);
  const one = by.get("y:1")!.map((s) => [s.owner, s.from.slice(0, 10), s.to?.slice(0, 10) ?? null, s.via, s.out]);
  assert.deepEqual(one, [
    ["fA", "2017-03-20", "2017-08-01", "draft", "trade"],
    ["yh:b1", "2017-08-01", "2018-07-01", "trade", "trade"],
    ["fA", "2018-07-01", null, "trade", null],
  ]);
  // The unlinked team is one owner across its key and name change.
  assert.equal(r.teamOwner.b2, "yh:b1");
  assert.deepEqual(r.owners["yh:b1"].names.map((n) => n.name), ["Bears", "Bruins"]);
  // Carried without a pick, and not kept.
  assert.deepEqual(by.get("y:5")!.map((s) => [s.owner, s.via, s.to]), [["fA", "add", null]]);
  assert.equal(by.get("y:9")![0].out, "offseason");
  assert.ok(r.gaps.some((g) => g.kind === "not_kept" && g.ref === "y:9"));
  assert.equal(r.gaps.filter((g) => g.kind !== "not_kept").length, 0, JSON.stringify(r.gaps));
  assert.equal(by.get("y:2")![0].out, "drop");
  assert.equal(by.get("y:1")![0].outKey, "tr1");
  assert.equal(by.get("y:1")![1].inKey, "tr1");
});

test("a move from a team that did not hold the player is flagged, and the hold still moves", () => {
  const bad: SeasonInput = { ...s1, transactions: { count: 1, byType: {}, items: [mv("x", "2017-06-01T00:00:00.000Z", "trade", [{ id: "4", from: ["team", "a1"], to: ["team", "b1"] }])] } as any, rosters: null };
  const r = replaySeasons([bad]);
  assert.ok(r.gaps.some((g) => g.kind === "moved_from_non_holder" && g.ref === "y:4"));
});

test("an undated draft sits before the first move that sends a drafted player away", () => {
  const m = [mv("t", "2017-02-01T00:00:00.000Z", "trade", [{ id: "1", from: ["team", "a1"], to: ["team", "b1"] }])] as any;
  assert.equal(draftTime({ ...s1, draft: { ...s1.draft!, draftAt: null } }, m), "2017-01-31T23:59:00.000Z");
  assert.equal(draftTime({ ...s1, draft: { ...s1.draft!, draftAt: null } }, []), "2017-04-02T00:00:00.000Z");
});

test("Fantasy Baseball Leagues's own stints continue an open imported hold on the same franchise and close it on another", () => {
  const r = replaySeasons([s1, s2]);
  r.playerIds["y:3"] = "pid3"; r.playerIds["y:1"] = "pid1";
  const merged = mergeNativeStints(r, [
    { franchiseId: "fA", playerId: "pid3", acquiredOn: "2026-09-22", releasedOn: null, via: "commissioner" },
    { franchiseId: "fB", playerId: "pid1", acquiredOn: "2026-09-22", releasedOn: null, via: "commissioner" },
    { franchiseId: "fB", playerId: "native-only", acquiredOn: "2026-09-23", releasedOn: "2026-09-25", via: "free_agent" },
  ]);
  const by = stintsByRef(merged);
  assert.equal(by.get("y:3")!.length, r.stints.filter((s) => s.ref === "y:3").length, "continued, no new stint");
  const one = by.get("y:1")!;
  assert.equal(one[one.length - 2].to, "2026-09-22T12:00:00.000Z");
  assert.equal(one[one.length - 1].owner, "fB");
  assert.deepEqual(by.get("p:native-only")!.map((s) => [s.from.slice(0, 10), s.to?.slice(0, 10)]), [["2026-09-23", "2026-09-25"]]);
});

test("packing keeps the chosen players' stints and round-trips them", () => {
  const r = replaySeasons([s1, s2]);
  const p = packStints(r, "fp1", new Set(["y:1", "y:3"]), "2026-09-27T00:00:00.000Z");
  assert.equal(p.refs.length, 2);
  const u = unpackStints(JSON.parse(JSON.stringify(p)));
  const want = r.stints.filter((s) => s.ref === "y:1" || s.ref === "y:3");
  assert.deepEqual(u.stints.map((s) => [s.ref, s.owner, s.from, s.to, s.via, s.out, s.inKey ?? null, s.outKey ?? null]), want.map((s) => [s.ref, s.owner, s.from, s.to, s.via, s.out, s.inKey ?? null, s.outKey ?? null]));
  assert.equal(u.notKept[2018], 1);
});

test("a same-day drop and re-add, or a native trade written over two days, is one hold", async () => {
  const { coalesceStints } = await import("./tradeHistoryStints");
  const got = coalesceStints([
    { ref: "p:1", owner: "A", from: "2026-03-20T12:00:00.000Z", to: "2026-05-12T12:00:00.000Z", via: "native", out: "drop" },
    { ref: "p:1", owner: "B", from: "2026-05-12T12:00:00.000Z", to: "2026-05-12T12:00:00.000Z", via: "trade", out: "drop" },
    { ref: "p:1", owner: "B", from: "2026-05-13T12:00:00.000Z", to: null, via: "trade", out: null },
  ]);
  assert.deepEqual(got.map((s) => [s.owner, s.from.slice(0, 10), s.to?.slice(0, 10) ?? null]), [["A", "2026-03-20", "2026-05-12"], ["B", "2026-05-12", null]]);
});
