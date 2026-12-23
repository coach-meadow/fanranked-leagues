import { test } from "node:test";
import assert from "node:assert/strict";
import { SLOT_COLUMNS, SLOT_ORDER, slotName, slotCountName, slotLine } from "./setup";
import { draftableCount } from "./rosterSlots";

test("SLOT_COLUMNS: hitters, pitchers and bench/reserves cover every slot once, in SLOT_ORDER", () => {
  assert.deepEqual(SLOT_COLUMNS.hitters, ["C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "LF", "CF", "RF", "OF", "DH", "UTIL"]);
  assert.deepEqual(SLOT_COLUMNS.pitchers, ["SP", "RP", "P"]);
  assert.deepEqual(SLOT_COLUMNS.reserves, ["BN", "IL", "IL60", "NA", "TAXI", "MiLB", "RES"]);
  assert.deepEqual([...SLOT_COLUMNS.hitters, ...SLOT_COLUMNS.pitchers, ...SLOT_COLUMNS.reserves].sort(), [...SLOT_ORDER].sort());
});

test("slotName: long names, with the reserve spots by their setup names (W087)", () => {
  assert.equal(slotName("C"), "Catcher");
  assert.equal(slotName("SP"), "Starting Pitcher");
  assert.equal(slotName("IL"), "IL Spots");
  assert.equal(slotName("IL60"), "60-Day IL Spots");
  assert.equal(slotName("X1"), "X1");
  assert.equal(slotName("MiLB"), "Minors Spots");
  assert.equal(slotCountName("TAXI"), "Taxi Spots");
  assert.equal(slotCountName("C"), "Catcher spots");
});

test("SLOT_HELP: every bench and reserve slot has an info tip that exists", async () => {
  const { SLOT_HELP } = await import("./setup");
  const { SETTINGS_HELP } = await import("./settingsHelp");
  for (const k of SLOT_COLUMNS.reserves) {
    const key = SLOT_HELP[k];
    assert.ok(key, `${k} has no tip`);
    assert.ok(key in SETTINGS_HELP, `${k} points at missing help ${key}`);
  }
});

test("IL60: a reserve spot the draft does not fill, listed right after IL", () => {
  assert.equal(SLOT_ORDER.indexOf("IL60"), SLOT_ORDER.indexOf("IL") + 1);
  assert.equal(draftableCount({ C: 1, BN: 2, IL: 1, IL60: 2 } as Record<string, number>), 3);
  assert.equal(slotLine({ C: 1, BN: 2, IL: 1, IL60: 2 }), "C, 2 BN, IL, 2 IL60");
});

test("slotColumnTotals: the Rosters step's hitter, pitcher and bench-and-reserve counts", async () => {
  const { slotColumnTotals } = await import("./setup");
  assert.deepEqual(slotColumnTotals({ C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, OF: 3, UTIL: 1, SP: 4, RP: 2, P: 1, BN: 5, IL: 2, IL60: 1, MiLB: 5 }), { hitters: 9, pitchers: 7, reserves: 13 });
  assert.deepEqual(slotColumnTotals(null), { hitters: 0, pitchers: 0, reserves: 0 });
  assert.deepEqual(slotColumnTotals({ C: -2, SP: Number.NaN }), { hitters: 0, pitchers: 0, reserves: 0 });
});

test("seasonWeeks and seasonPeriods start at a mid-season date when given one (Oct 6 2026)", async () => {
  const { seasonWeeks, seasonPeriods, onOrAfterWeekday } = await import("./scoringPeriods");
  const { defaultCalendar } = await import("./calendar");
  const cal = defaultCalendar(2026);
  assert.equal(onOrAfterWeekday("2026-06-10", 1), "2026-06-15");
  assert.equal(onOrAfterWeekday("2026-06-15", 1), "2026-06-15");
  const all = seasonWeeks(cal);
  assert.equal(all[0].startsOn, "2026-03-30");
  const mid = seasonWeeks(cal, "2026-06-10");
  assert.equal(mid[0].startsOn, "2026-06-15");
  assert.equal(mid[0].week, 1);
  assert.equal(mid[mid.length - 1].endsOn, all[all.length - 1].endsOn);
  assert.deepEqual(seasonWeeks(cal, "2026-01-01"), all, "a date before opening day changes nothing");
  const days = seasonPeriods(cal, { kind: "daily" }, "2026-08-20");
  assert.equal(days[0].startsOn, "2026-08-20");
});

test("roundsForRoster: one round per draftable spot, 23 for an empty roster, never past the rounds limit (audit W116)", async () => {
  const { roundsForRoster, defaultDraftPlan, ROSTER_PRESETS } = await import("./setup");
  const { DRAFT_ROUNDS_MAX } = await import("./draftMath");
  assert.equal(roundsForRoster({}), 23);
  assert.equal(roundsForRoster(null), 23);
  assert.equal(roundsForRoster(ROSTER_PRESETS.find((p) => p.key === "standard")!.slots), 23);
  const big = { C: 2, "1B": 1, "2B": 1, "3B": 1, SS: 1, OF: 5, UTIL: 2, SP: 6, RP: 4, P: 2, BN: 20 };
  assert.equal(draftableCount(big), 45);
  assert.equal(roundsForRoster(big), DRAFT_ROUNDS_MAX);
  assert.equal(defaultDraftPlan("dynasty", big).rounds, 40, "a 45-spot roster starts at the 40-round limit");
  assert.equal(roundsForRoster({ C: 1 }, [{ key: "X1", label: "Corner OF", eligible: ["OF"], count: 2 }]), 3, "custom slots count");
});

test("standardDraftKey: a redraft-like league drafts live up to 16 teams and slow from 17; dynasty and keeper always slow (audit W085)", async () => {
  const { standardDraftKey, defaultDraftPlan, LIVE_DRAFT_TEAMS_MAX } = await import("./setup");
  assert.equal(LIVE_DRAFT_TEAMS_MAX, 16);
  assert.equal(standardDraftKey("redraft", 16), "live_snake");
  assert.equal(standardDraftKey("redraft", 17), "slow_snake");
  assert.equal(standardDraftKey("guillotine", 16), "live_snake");
  assert.equal(standardDraftKey("best_ball", 64), "slow_snake");
  assert.equal(standardDraftKey("dynasty", 4), "slow_snake");
  assert.equal(standardDraftKey("keeper", 10), "slow_snake");
  assert.equal(defaultDraftPlan("redraft", null).key, "live_snake", "12 teams when no count is given");
  assert.equal(defaultDraftPlan("redraft", null, 20).key, "slow_snake");
});

test("rosterPresetsFor: Best Ball offers only its own roster, Guillotine no Deep Dynasty, Redraft keeps it (W082, W083)", async () => {
  const { rosterPresetsFor, rosterPresetOf, ROSTER_PRESETS } = await import("./setup");
  const { isReserveSlot } = await import("./rosterSlots");
  const keys = (t: Parameters<typeof rosterPresetsFor>[0]) => rosterPresetsFor(t).map((p) => p.key);
  assert.deepEqual(keys("best_ball"), ["best_ball"]);
  assert.deepEqual(keys("guillotine"), ["standard", "yahoo"]);
  for (const t of ["dynasty", "keeper", "redraft"] as const) assert.deepEqual(keys(t), ["standard", "yahoo", "deep"], t);
  // A roster is named by the type's own shapes when the list is given, by every shape when not.
  const deep = ROSTER_PRESETS.find((p) => p.key === "deep")!.slots;
  assert.equal(rosterPresetOf(deep, rosterPresetsFor("guillotine")), null);
  assert.equal(rosterPresetOf(deep), "deep");
  assert.deepEqual(SLOT_COLUMNS.reserves.filter(isReserveSlot), ["IL", "IL60", "NA", "TAXI", "MiLB", "RES"], "the bench is not a reserve spot");
});

test("standardRosterSlots: each league type's first roster shape, as a fresh copy (template leagues, Nov 1 2026)", async () => {
  const { standardRosterSlots, rosterPresetsFor, standardSetup, LEAGUE_TYPES, BEST_BALL_SLOTS } = await import("./setup");
  for (const { key } of LEAGUE_TYPES) {
    assert.deepEqual(standardRosterSlots(key), rosterPresetsFor(key)[0].slots, key);
    // The wizard's Standard starts on the same roster.
    assert.deepEqual(standardSetup(key, 12).roster.slots, standardRosterSlots(key), `${key}: the wizard's standard`);
  }
  // The Fantasy Baseball Leagues Default with the type's minors spots; Best Ball its own 40.
  const fanRankedDefault = { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, IF: 1, OF: 4, UTIL: 1, SP: 4, RP: 2, P: 1, BN: 5, IL: 2 };
  assert.deepEqual(standardRosterSlots("dynasty"), { ...fanRankedDefault, MiLB: 10 });
  assert.deepEqual(standardRosterSlots("keeper"), { ...fanRankedDefault, MiLB: 5 });
  assert.deepEqual(standardRosterSlots("redraft"), fanRankedDefault);
  assert.deepEqual(standardRosterSlots("guillotine"), fanRankedDefault);
  assert.deepEqual(standardRosterSlots("best_ball"), { ...BEST_BALL_SLOTS });
  // A copy: changing one league's roster never changes the preset the next league starts from.
  const mine = standardRosterSlots("dynasty");
  mine.C = 9;
  assert.equal(standardRosterSlots("dynasty").C, 1);
  assert.equal(rosterPresetsFor("dynasty")[0].slots.C, 1);
});
