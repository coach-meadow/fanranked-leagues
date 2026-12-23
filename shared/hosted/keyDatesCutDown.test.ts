/**
 * Cut-Down Day in a league whose rosters do not expand: managers saw
 * "Cut-Down Day, Mar 25: Rosters must be at the in-season limit by this date." one day into the season, in a league
 * where the limit is the same on both sides of the date.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyDates, resolveCalendar } from "./calendar";
import { editorKeyDateUses, keyDateUses } from "./leagueType";

const league = (offseason?: Record<string, unknown>) => ({ kind: "dynasty", leagueType: "keeper", state: "setup", hasPlayedASeason: false, settings: { calendar: { draftDate: "2027-03-13" }, keepers: { count: 3 }, scoring: { format: "h2h_points" }, playoffs: { teams: 6 }, rules: { roster: { ...(offseason ? { offseason } : {}) } } } });
const listed = (l: ReturnType<typeof league>) => keyDates(resolveCalendar(l.settings.calendar, 2027), "2026-12-05", keyDateUses(l)).map((k) => k.key);

test("the managers' Key Dates list Cut-Down Day only where the offseason roster is bigger and the cut is enforced", () => {
  assert.equal(listed(league()).includes("cutDown"), false);
  assert.equal(listed(league({ expandedMax: 0 })).includes("cutDown"), false);
  assert.equal(listed(league({ expandedMax: 40 })).includes("cutDown"), true);
  assert.equal(listed(league({ expandedMax: 40, enforceCutDown: false })).includes("cutDown"), false);
  // The other dates are untouched.
  assert.deepEqual(listed(league()), ["keeperDeadline", "draftDate", "openingDay", "tradeDeadline", "playoffsStart", "seasonEnd", "rollover"]);
});

test("the commissioner's League Calendar still lists it: the phase reads the date", () => {
  assert.equal(editorKeyDateUses(league()).cutDown, undefined);
  assert.equal(keyDateUses(league()).cutDown, false);
});
