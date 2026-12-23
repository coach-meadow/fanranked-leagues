import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_CATEGORIES, LEAGUE_TYPES, SLOT_ORDER } from "./setup";
import { DESCRIBE_SCHEMA, describeSystem, parseDescribedSetup, validateDescription } from "./setupDescribe";

test("the schema offers only the wizard's real options", () => {
  const p = DESCRIBE_SCHEMA.properties as any;
  assert.deepEqual(p.leagueType.anyOf[0].enum, LEAGUE_TYPES.map((t) => t.key));
  assert.deepEqual(p.categories.items.enum, ALL_CATEGORIES);
  assert.deepEqual(p.slots.items.properties.slot.enum, SLOT_ORDER);
  assert.deepEqual([...DESCRIBE_SCHEMA.required].sort(), Object.keys(p).sort(), "every field present, null when not described");
});

test("the instructions name every option and say never to guess", () => {
  const sys = describeSystem();
  for (const t of LEAGUE_TYPES) assert.ok(sys.includes(t.key), t.key);
  for (const c of ALL_CATEGORIES) assert.ok(sys.includes(`${c} (`), c);
  assert.match(sys, /never guess/);
  assert.match(sys, /buy-in/);
  assert.equal(describeSystem(), sys);
});

test("parseDescribedSetup keeps real options and sane numbers, and drops the rest", () => {
  const d = parseDescribedSetup(JSON.stringify({
    name: "  The Sandlot ", leagueType: "keeper", teamCount: 400, scoringFormat: "h2h_points", categories: ["HR", "XYZ", "HR"], h2hMode: "sometimes",
    rosterPreset: null, slots: [{ slot: "C", count: 2 }, { slot: "QB", count: 1 }, { slot: "BN", count: 99 }], waiverMode: "faab", faabBudget: 100,
    tradeReview: "vote", draftPlan: "auction", keepersPerTeam: 5, playoffTeams: 6, weeksPerRound: 9, duesPerTeam: 50, notDone: [" a fee per add ", ""],
  }));
  assert.equal(d?.name, "The Sandlot");
  assert.equal(d?.teamCount, null, "400 teams is out of range: dropped, not clamped");
  assert.deepEqual(d?.categories, ["HR"]);
  assert.equal(d?.h2hMode, null);
  assert.deepEqual(d?.slots, [{ slot: "C", count: 2 }]);
  assert.equal(d?.weeksPerRound, null);
  assert.deepEqual(d?.notDone, ["a fee per add"]);
  assert.equal(parseDescribedSetup("nope"), null);
});

test("validateDescription: a few words, under the cap", () => {
  assert.equal(validateDescription("12 team dynasty league"), null);
  assert.ok(validateDescription("hi"));
  assert.ok(validateDescription("x".repeat(4001)));
});
