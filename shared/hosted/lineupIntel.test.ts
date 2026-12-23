import { test } from "node:test";
import assert from "node:assert/strict";
import { lineupIssues, type LineupPlayer } from "./lineupIntel";

const P = (playerId: string, positions: string[], o: Partial<LineupPlayer> = {}): LineupPlayer => ({ playerId, name: playerId, positions, slot: "bench", onIl: false, hasGame: true, promoted: false, ...o });

test("lineup issues: IL starter with a healthy sub, idle starter with a bench bat, open slot, promoted prospect", () => {
  const slots = { C: 1, "1B": 1, OF: 2, SP: 1, BN: 2 };
  const players = [
    P("c1", ["C"], { onIl: true }),
    P("c2", ["C"]),
    P("1b1", ["1B"], { hasGame: false }),
    P("1b2", ["1B"]),
    P("of1", ["OF"]),
    P("of2", ["OF"], { hasGame: false }),
    P("kid", ["SS"], { slot: "minors", promoted: true }),
    P("hurt", ["SP"], { slot: "il", onIl: true }),
  ];
  const issues = lineupIssues(players, slots);
  const kinds = issues.map((i) => i.kind);
  assert.equal(kinds[0], "il_active");
  const il = issues[0];
  assert.equal(il.playerId, "c1"); assert.equal(il.swap?.in, "c2");
  assert.ok(issues.some((i) => i.kind === "promoted" && i.playerId === "kid"));
  assert.ok(issues.some((i) => i.kind === "idle_starter" && i.playerId === "1b1" && i.swap?.in === "1b2"));
  assert.ok(issues.some((i) => i.kind === "empty_slot" && i.slot === "SP"), "no healthy starter for SP");
  assert.ok(!issues.some((i) => i.kind === "idle_starter" && i.playerId === "of2"), "no bench outfielder with a game to swap in");
  // A clean lineup raises nothing.
  assert.deepEqual(lineupIssues([P("c1", ["C"]), P("1b1", ["1B"]), P("of1", ["OF"]), P("of2", ["OF"]), P("sp1", ["SP"])], slots), []);
});

test("minimum starters per slot (Sep 26 2026): a short slot is a min_active issue and the open-slot line names the floor", () => {
  const slots = { C: 1, OF: 2, SP: 3, BN: 2 };
  const players = [P("c1", ["C"]), P("of1", ["OF"]), P("of2", ["OF"]), P("sp1", ["SP"])];
  // No floor: two open SP spots are advice only.
  const plain = lineupIssues(players, slots);
  assert.equal(plain.some((i) => i.kind === "min_active"), false);
  assert.equal(plain.find((i) => i.kind === "empty_slot")?.line, "2 open SP spots.");
  // A floor of 2 SP with one seated: a rule break, and the open-slot advice says what the league requires.
  const issues = lineupIssues(players, slots, { SP: 2, C: 1 });
  const short = issues.filter((i) => i.kind === "min_active");
  assert.deepEqual(short.map((i) => [i.slot, i.line]), [["SP", "SP needs 2 starters; you have 1."]]);
  assert.equal(issues.find((i) => i.kind === "empty_slot")?.line, "2 open SP spots. The league requires 2 SP starters.");
  // The break sits right after IL problems, ahead of the advice.
  assert.equal(issues[0].kind, "min_active");
  // Seated to the floor: nothing to report beyond the open spot.
  const ok = lineupIssues([...players, P("sp2", ["SP"])], slots, { SP: 2 });
  assert.equal(ok.some((i) => i.kind === "min_active"), false);
});
