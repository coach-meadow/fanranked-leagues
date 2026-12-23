import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyBoard, availableBoards, blendBoards, boardChoices, buildBoard, d2, poolRanks, rangeSigma,
  resolveBoard, sigmaCap, sigmaFloor, stdev, type BoardPlayer,
} from "./boards";
import { baseWeights, deriveProfiles } from "./bots";
import { advance, createDraft } from "./engine";
import { DEFAULT_BASEBALL_SLOTS, totalRosterSpots, type PoolPlayer } from "./types";

/** n players; consensus = i, staff = reversed in the top 10, adp sparse. */
function players(n: number, extra: (i: number) => Partial<BoardPlayer["ranks"]> = () => ({})): BoardPlayer[] {
  return Array.from({ length: n }, (_, k) => {
    const i = k + 1;
    return { id: `p${String(i).padStart(3, "0")}`, ranks: { consensus: i * 3, staff: i, ...extra(i) } };
  });
}

test("poolRanks re-ranks a board inside the pool, ties by id", () => {
  const ranks = poolRanks([
    { id: "b", ranks: { staff: 40 } },
    { id: "a", ranks: { staff: 40 } },
    { id: "c", ranks: { staff: 7 } },
    { id: "d", ranks: {} },
  ], "staff");
  assert.deepEqual([...ranks.entries()], [["c", 1], ["a", 2], ["b", 3]]);
});

test("availableBoards needs a minimum depth; choices keep Blended first", () => {
  const ps = players(40, (i) => (i <= 10 ? { mine: i } : {}));
  assert.deepEqual(availableBoards(ps), ["staff", "consensus"]);
  assert.deepEqual(availableBoards(ps, { minBoardSize: 10 }), ["staff", "consensus", "mine"]);
  assert.deepEqual(boardChoices(["staff", "consensus"]), ["blended", "staff", "consensus"]);
  assert.equal(resolveBoard("adp", ["staff", "consensus"]), "blended");
  assert.equal(resolveBoard("staff", ["staff", "consensus"]), "staff");
});

test("My Rankings joins the Blended average only when deep enough", () => {
  const ps = players(60, (i) => (i <= 40 ? { mine: 41 - i } : {}));
  const avail = availableBoards(ps);
  assert.ok(avail.includes("mine"));
  assert.deepEqual(blendBoards(ps, avail), ["staff", "consensus"]);
  assert.deepEqual(blendBoards(ps, avail, { mineInBlendMin: 40 }), ["staff", "consensus", "mine"]);
});

test("a single board orders the pool by that board; unranked players trail in blended order", () => {
  const ps: BoardPlayer[] = [
    ...players(35),
    { id: "zz-cons-only", ranks: { consensus: 1 } },
  ];
  const { board, rows } = buildBoard(ps, "staff");
  assert.equal(board, "staff");
  assert.equal(rows[0].id, "p001");
  assert.equal(rows[rows.length - 1].id, "zz-cons-only");
  assert.deepEqual(rows.map((r) => r.rank), rows.map((_, i) => i + 1));
});

test("blended averages pool ranks and penalizes a missing board at depth + 1", () => {
  const ps: BoardPlayer[] = Array.from({ length: 40 }, (_, k) => ({
    id: `p${k + 1}`,
    ranks: { consensus: k + 1, staff: k < 39 ? 40 - k : null },
  }));
  const { rows } = buildBoard(ps, "blended");
  const p40 = rows.find((r) => r.id === "p40")!;
  // p40: consensus 40, staff missing -> 39 + 1 = 40: average 40, the last.
  assert.equal(p40.rank, 40);
  assert.equal(p40.boards.staff, undefined);
});

test("sigma comes from disagreement, floored and capped", () => {
  assert.equal(stdev([5]), 0);
  assert.ok(Math.abs(stdev([10, 20]) - 7.0711) < 1e-3);
  assert.equal(d2(2), 1.128);
  assert.equal(d2(30), d2(25));
  assert.ok(d2(22) > d2(20) && d2(22) < d2(25));
  assert.equal(rangeSigma({ min: 10, max: 10, count: 8 }), 0);
  assert.ok(Math.abs(rangeSigma({ min: 100, max: 300, count: 10 }) - 200 / 3.078) < 1e-9);

  // Boards agree -> floor. Boards split wide -> cap.
  const agree: BoardPlayer[] = players(40, (i) => ({ adp: i }));
  const { rows } = buildBoard(agree, "blended", { minBoardSize: 30 });
  const top = rows.find((r) => r.id === "p020")!;
  assert.equal(top.sigma, Math.round(sigmaFloor(top.rank) * 100) / 100);

  const split: BoardPlayer[] = players(40).map((p) => (p.id === "p020" ? { ...p, ranks: { consensus: 3, staff: 40 } } : p));
  const row = buildBoard(split, "blended").rows.find((r) => r.id === "p020")!;
  assert.ok(row.sigma <= sigmaCap(row.rank) + 1e-9);
  assert.ok(row.sigma > sigmaFloor(row.rank));
});

test("expert-list spread moves onto the pool scale", () => {
  const ps = players(40).map((p) => (p.id === "p010"
    ? { ...p, ranks: { ...p.ranks, consensus: 30 }, sourceRange: { min: 10, max: 70, count: 6 } }
    : p));
  const row = buildBoard(ps, "consensus").rows.find((r) => r.id === "p010")!;
  // Raw consensus 30 is pool rank 10 (scale 1/3): 60 / 2.534 / 3 = 7.89.
  assert.equal(row.sigma, Math.round(Math.min(sigmaCap(row.rank), 60 / 2.534 / 3) * 100) / 100);
});

test("buildBoard is pure and input-order independent", () => {
  const ps = players(50, (i) => ({ adp: (i * 7) % 50 + 1 }));
  const a = buildBoard(ps, "blended");
  const b = buildBoard([...ps].reverse(), "blended");
  assert.deepEqual(a, b);
  assert.deepEqual(ps, players(50, (i) => ({ adp: (i * 7) % 50 + 1 })), "input untouched");
});

function poolFor(ps: BoardPlayer[]): PoolPlayer[] {
  const positions = ["C", "1B", "2B", "3B", "SS", "OF", "OF", "OF", "SP", "SP", "SP", "RP"];
  return ps.map((p, i) => ({
    id: p.id, name: p.id, position: positions[i % positions.length], team: null, bye: null,
    adp: null, adpStdev: null, consensusRank: null, marketRank: 99,
  }));
}

test("applyBoard: adp = board rank, consensusRank = pool consensus rank, market cleared", () => {
  const ps = players(40);
  const { rows } = buildBoard(ps, "staff");
  const pool = applyBoard(poolFor(ps), rows);
  const p5 = pool.find((p) => p.id === "p005")!;
  assert.equal(p5.adp, 5);
  assert.equal(p5.consensusRank, 5);
  assert.equal(p5.marketRank, null);
  assert.ok((p5.adpStdev ?? 0) > 0);
  // Pool players without a row drop out.
  assert.equal(applyBoard([...poolFor(ps), { ...poolFor(ps)[0], id: "ghost" }], rows).length, 40);
});

test("baseball dynasty bots weight the board; every other room is unchanged", () => {
  assert.deepEqual(baseWeights("startup", "baseball"), { wAdp: 1, wConsensus: 0, wMarket: 0 });
  assert.deepEqual(baseWeights("rookie", "baseball"), { wAdp: 1, wConsensus: 0, wMarket: 0 });
  assert.deepEqual(baseWeights("redraft", "baseball"), { wAdp: 0.6, wConsensus: 0.4, wMarket: 0 });
  assert.deepEqual(baseWeights("startup", "football"), { wAdp: 0, wConsensus: 0.5, wMarket: 0.5 });
  assert.deepEqual(baseWeights("startup"), { wAdp: 0, wConsensus: 0.5, wMarket: 0.5 });
  const { profiles } = deriveProfiles({ seed: 7, teams: 12, mode: "startup", sport: "baseball" });
  for (const p of profiles) {
    assert.ok(p.wAdp >= 0.85 && p.wAdp <= 1.15);
    assert.ok(p.wConsensus >= 0.05 && p.wConsensus <= 0.15);
    assert.equal(p.wMarket, 0);
  }
});

test("a baseball startup drafts deterministically off the chosen board", () => {
  const ps = players(400, (i) => ({ adp: i + ((i * 13) % 9) - 4 }));
  const run = (board: "staff" | "blended") => {
    const pool = applyBoard(poolFor(ps), buildBoard(ps, board).rows);
    const slots = { ...DEFAULT_BASEBALL_SLOTS, BN: 5 };
    const config = {
      mode: "startup" as const, sport: "baseball" as const, teams: 10, rounds: totalRosterSpots(slots),
      order: "snake" as const, userTeams: [] as number[], slots, seed: 4242,
    };
    return advance(createDraft(config, pool)).state;
  };
  const a = run("staff");
  const b = run("staff");
  assert.deepEqual(a.picks, b.picks);
  assert.equal(a.complete, true);
  // The first round comes from the board's top 20.
  const byId = new Map(a.pool.map((p) => [p.id, p]));
  for (const pk of a.picks.slice(0, 10)) assert.ok((byId.get(pk.playerId)!.adp ?? 999) <= 20, pk.playerId);
  assert.notDeepEqual(run("blended").picks.map((p) => p.playerId), a.picks.map((p) => p.playerId));
});
