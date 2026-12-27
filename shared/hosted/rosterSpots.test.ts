import { test } from "node:test";
import assert from "node:assert/strict";
import { benchFor, findLabel, rosterSpots } from "./rosterSpots";
import type { CustomSlot, RosterSlots } from "./rosterSlots";

const slots: RosterSlots = { C: 1, OF: 4, UTIL: 1, SP: 3, P: 1, BN: 4, IR: 2, MiLB: 3 };
const seats = (o: Record<string, number>) => Object.entries(o).flatMap(([slot, n]) => Array.from({ length: n }, () => ({ slot })));
const full = { C: 1, OF: 4, UTIL: 1, SP: 3, P: 1 };
const read = (o: Record<string, number>, more: object = {}) => rosterSpots({ slots, players: seats(o), settings: {}, limit: 14, ...more })!;
const line = (r: ReturnType<typeof read>) => (r.needs ?? "") + r.rest;

test("every spot is counted in order: hitters, pitchers, the bench, then the reserve spots the league has", () => {
  const r = read({ ...full, OF: 3, SP: 1, BN: 3, IR: 1, MiLB: 3 });
  assert.deepEqual(r.rows.map((x) => `${x.label} ${x.count}`), ["C 1 of 1", "OF 1 open", "UTIL 1 of 1", "SP 2 open", "P 1 of 1", "Bench 3 of 4", "IL 1 of 2", "MiLB 3 of 3"]);
  assert.deepEqual(r.rows.filter((x) => x.starts).map((x) => x.label), ["SP", "Bench"], "a rule opens the pitchers and the bench");
  assert.equal(r.active, "Active 10 of 14", "IL and MiLB players are not on the active roster");
  assert.equal(line(r), "OF, 2 SP open, 1 on the bench");
});

test("the closed line with every starter in: the bench's open spots, or the active count when nothing is open", () => {
  assert.equal(line(read({ ...full, BN: 1 })), "3 open on the bench");
  assert.equal(line(read({ ...full, BN: 4 })), "Active 14 of 14");
});

test("the bench is what the limit leaves: an expanded off-season roster has a longer one, and it can run over", () => {
  const bench = (r: ReturnType<typeof read>) => r.rows.find((x) => x.key === "BN")!;
  assert.equal(bench(read({ ...full, BN: 6 }, { limit: 20 })).count, "6 of 10");
  assert.equal(bench(read({ ...full, BN: 6 })).count, "6 of 4");
  assert.equal(bench(read({ ...full, BN: 6 })).open, 0);
  // A league that counts its MiLB spots as active: they are in the limit, and not on the bench.
  const r = read({ ...full, BN: 2, MiLB: 1 }, { limit: 17, settings: { roster: { reserveRoster: ["IR"] } } });
  assert.equal(bench(r).count, "2 of 4");
  assert.equal(r.active, "Active 13 of 17");
});

test("a league's own spot shows its name and sits with its side", () => {
  const custom: CustomSlot[] = [{ key: "X1", label: "Corner OF", eligible: ["LF", "RF"], count: 1 }, { key: "X2", label: "Opener", eligible: ["SP"], count: 1 }];
  const r = rosterSpots({ slots, custom, players: seats(full), settings: {}, limit: 16 })!;
  assert.deepEqual(r.rows.slice(0, 6).map((x) => x.label), ["C", "OF", "UTIL", "Corner OF", "SP", "P"]);
  assert.equal(r.needs, "Corner OF, Opener open");
  assert.equal(findLabel(r.rows[3]), "Find a Player");
});

test("nothing to count without a roster shape or players", () => {
  assert.equal(rosterSpots({ slots: null, players: seats(full), settings: {}, limit: 14 }), null);
  assert.equal(rosterSpots({ slots, players: [], settings: {}, limit: 14 }), null);
});

test("who can start: on the bench, unlocked and eligible", () => {
  const p = (name: string, slot: string | null, positions: string[], locked = false) => ({ name, slot, positions, locked });
  const all = [p("a", "BN", ["OF"]), p("b", "BN", ["OF"], true), p("c", "OF", ["OF"]), p("d", "BN", ["SP"]), p("e", null, ["1B", "OF"]), p("f", "MiLB", ["OF"])];
  assert.deepEqual(benchFor(all, "OF").map((x) => x.name), ["a", "e"]);
});

test("a or an, by how the position is said", () => {
  const f = (label: string) => findLabel({ key: label, label });
  assert.deepEqual(["OF", "SP", "RP", "SS", "MI", "LF"].map((l) => f(l).split(" ")[1]), ["an", "an", "an", "an", "an", "an"]);
  assert.deepEqual(["C", "1B", "CI", "UTIL", "P", "DH", "CF"].map((l) => f(l).split(" ")[1]), ["a", "a", "a", "a", "a", "a", "a"]);
});
