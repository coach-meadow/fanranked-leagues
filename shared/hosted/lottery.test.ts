import { test } from "node:test";
import assert from "node:assert/strict";
import { lotteryOdds, drawLottery, lotteryOrder, reverseStandingsOrder, orderProblem, validateLottery, lotteryChatLines, LOTTERY_COPY } from "./lottery";
import { mulberry32 } from "../mockDraft/rng";

test("lottery odds, seeded draws, the finished order, and order validation", () => {
  const nba = lotteryOdds(4, "nba");
  assert.equal(Math.round(nba.reduce((a, b) => a + b, 0)), 100);
  assert.equal(nba[0], nba[1]);
  assert.deepEqual(lotteryOdds(3, "even"), [33.33, 33.33, 33.33]);
  assert.deepEqual(lotteryOdds(3, "linear"), [50, 33.33, 16.67]);
  assert.ok(lotteryOdds(20, "nhl").length === 20);
  // Same seed, same draw.
  const a = drawLottery(["w", "x", "y", "z"], [40, 30, 20, 10], 2, mulberry32(7).next);
  const b = drawLottery(["w", "x", "y", "z"], [40, 30, 20, 10], 2, mulberry32(7).next);
  assert.deepEqual(a, b);
  assert.equal(a.winners.length, 2);
  assert.equal(new Set(a.winners).size, 2);
  // A ticket under the first weight lands on the worst team.
  const fixed = drawLottery(["w", "x"], [60, 40], 1, () => 0.1);
  assert.deepEqual(fixed.winners, ["w"]);
  const top = drawLottery(["w", "x"], [60, 40], 1, () => 0.99);
  assert.deepEqual(top.winners, ["x"]);
  // Ranked best first: A B C D E F. Lottery = worst 4 (F E D C), 2 drawn; then B, A.
  const r = lotteryOrder(["A", "B", "C", "D", "E", "F"], { teams: 4, style: "even", drawn: 2 }, 3);
  assert.deepEqual(r.pool, ["F", "E", "D", "C"]);
  assert.equal(r.order.length, 6);
  assert.deepEqual(r.order.slice(4), ["B", "A"]);
  assert.deepEqual(new Set(r.order.slice(0, 4)), new Set(["C", "D", "E", "F"]));
  assert.deepEqual(r.order.slice(0, 2), r.winners);
  assert.equal(r.landed[r.winners[0]], 1);
  assert.deepEqual(reverseStandingsOrder(["A", "B", "C"]), ["C", "B", "A"]);
  assert.equal(orderProblem(["b", "a"], ["a", "b"]), null);
  assert.match(orderProblem(["a", "a"], ["a", "b"]) ?? "", /every team once/);
  assert.match(orderProblem(["a"], ["a", "b"]) ?? "", /every team once/);
  assert.equal(validateLottery({ teams: 4, style: "nba", drawn: 3 }, 10), null);
  assert.match(validateLottery({ teams: 12 }, 10) ?? "", /2 to 10/);
});

// DR12: each draw posts its order to league chat; a re-draw says it is one and which number.
test("lottery chat lines: the first draw, a numbered re-draw, and a long order carried over lines, never cut", () => {
  assert.deepEqual(lotteryChatLines(1, ["Aces", "Bats", "Cubs"]), ["The commissioner drew the draft lottery. Draft order: 1. Aces, 2. Bats, 3. Cubs."]);
  assert.deepEqual(lotteryChatLines(3, ["Aces", "Bats"]), ["The commissioner drew the draft lottery again. This is draw 3 of the draft lottery, and it replaces draw 2. Draft order: 1. Aces, 2. Bats."]);
  const teams = Array.from({ length: 16 }, (_, i) => `The Very Long Team Name Number ${i + 1}`);
  for (const draw of [1, 2]) {
    const lines = lotteryChatLines(draw, teams);
    assert.ok(lines.length > 1, "a 16-team order of long names runs over more than one line");
    for (const l of lines) assert.ok(l.length <= 500, l);
    assert.match(lines[1], draw === 1 ? /^The draft lottery order, continued: \d+\. / : /^Draw 2 of the draft lottery, continued: \d+\. /);
    const joined = lines.join(" ");
    teams.forEach((t, i) => assert.ok(joined.includes(`${i + 1}. ${t}${i === 15 ? "." : ","}`), t));
    for (const l of lines) assert.match(l, /\bdraft\b/, "every line files under the draft feed");
  }
  for (const l of [...lotteryChatLines(2, teams), LOTTERY_COPY.note]) assert.ok(!l.includes("\u2014"), "no em-dashes");
  assert.match(LOTTERY_COPY.note, /Every draw, a re-draw too, posts its order to league chat/);
});
