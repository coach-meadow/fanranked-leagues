import { test } from "node:test";
import assert from "node:assert/strict";
import { namesakeStanding, isMinorsLevel, isAmateurLevel, isOverseasLevel, isOutsideLevel, isListMade, isOutsideSource, ROSTER_SOURCE, clubLabel, OUTSIDE_LEVEL_LABELS, AMATEUR_LEVELS, OVERSEAS_LEVELS } from "./playerLevels";

test("levels: affiliated, amateur and overseas never overlap, and COL stays the Rockies", () => {
  for (const lv of ["AAA", "AA", "A+", "A", "ROK"]) assert.ok(isMinorsLevel(lv) && !isOutsideLevel(lv), lv);
  for (const lv of ["NCAA", "HS"]) assert.ok(isAmateurLevel(lv) && isOutsideLevel(lv) && !isMinorsLevel(lv), lv);
  for (const lv of ["NPB", "KBO", "CPBL"]) assert.ok(isOverseasLevel(lv) && isOutsideLevel(lv) && !isAmateurLevel(lv), lv);
  for (const lv of ["MLB", "COL", "", null, undefined]) assert.ok(!isMinorsLevel(lv) && !isOutsideLevel(lv), String(lv));
});

test("roster sources: the three list syncs, and which two the affiliate sync takes over", () => {
  assert.deepEqual([isListMade("milb_roster"), isListMade("amateur_list"), isListMade("overseas_list"), isListMade("former_list"), isListMade(null), isListMade("manual")], [true, true, true, true, false, false]);
  assert.equal(isOutsideSource(ROSTER_SOURCE.former), true);
  assert.deepEqual([isOutsideSource(ROSTER_SOURCE.milb), isOutsideSource(ROSTER_SOURCE.amateur), isOutsideSource(ROSTER_SOURCE.overseas), isOutsideSource(null)], [false, true, true, false]);
});

test("namesakeStanding: a hand-made row, then a synced minor leaguer, then anyone outside affiliated baseball", () => {
  assert.equal(namesakeStanding({ rosterSource: null, level: "MLB" }), 2);
  assert.equal(namesakeStanding({ rosterSource: null, level: null }), 2);
  assert.equal(namesakeStanding({ rosterSource: "milb_roster", level: "ROK" }), 1);
  assert.equal(namesakeStanding({ rosterSource: "amateur_list", level: "NCAA" }), 0);
  assert.equal(namesakeStanding({ rosterSource: "overseas_list", level: "KBO" }), 0);
  // A hand-made row the overseas sync adopted is still an overseas player.
  assert.equal(namesakeStanding({ rosterSource: null, level: "NPB" }), 0);
  // A pro with no club gives way to a same-name player a club holds.
  assert.equal(namesakeStanding({ rosterSource: "former_list", level: null }), 0);
  // An amateur the affiliate sync took over is a minor leaguer.
  assert.equal(namesakeStanding({ rosterSource: "milb_roster", level: "A" }), 1);
});

test("clubLabel: the school or overseas club when it is on file, as stored", () => {
  assert.equal(clubLabel({ level: "NCAA", affiliation: "Vanderbilt" }), "Vanderbilt");
  assert.equal(clubLabel({ level: "HS", affiliation: "IMG Academy (FL)" }), "IMG Academy (FL)");
  assert.equal(clubLabel({ level: "NPB", affiliation: "  Hanshin Tigers " }), "Hanshin Tigers");
  assert.equal(clubLabel({ level: "KBO", affiliation: "kt wiz" }), "kt wiz");
});

test("clubLabel: the plain word for his level when no school or club is on file", () => {
  assert.deepEqual(OUTSIDE_LEVEL_LABELS, { NCAA: "College", HS: "High School", NPB: "Japan", KBO: "Korea", CPBL: "Taiwan" });
  // Every outside level has a label, so the pill is never blank.
  for (const lv of [...AMATEUR_LEVELS, ...OVERSEAS_LEVELS]) {
    assert.equal(clubLabel({ level: lv }), OUTSIDE_LEVEL_LABELS[lv], lv);
    assert.equal(clubLabel({ level: lv, affiliation: null }), OUTSIDE_LEVEL_LABELS[lv], lv);
    assert.equal(clubLabel({ level: lv, affiliation: "   " }), OUTSIDE_LEVEL_LABELS[lv], lv);
  }
});

test("clubLabel: null for everyone a club holds or who has no outside level, whatever the affiliation column says", () => {
  for (const lv of ["MLB", "AAA", "AA", "A+", "A", "ROK", "COL", "", null, undefined]) assert.equal(clubLabel({ level: lv }), null, String(lv));
  // An unsigned veteran: team "FA", no level. He keeps "FA".
  assert.equal(clubLabel({ level: null, affiliation: null }), null);
  // A college player a club signed: the affiliate sync gave him a level, and his old school no longer shows.
  assert.equal(clubLabel({ level: "A", affiliation: "Vanderbilt" }), null);
  assert.equal(clubLabel({}), null);
});

test("clubLabel: it stands in for \"FA\" only; a row with a club's code keeps the code", () => {
  assert.equal(clubLabel({ team: "FA", level: "NPB", affiliation: "Hanshin Tigers" }), "Hanshin Tigers");
  assert.equal(clubLabel({ team: "FA", level: "NCAA" }), "College");
  // No team on the row prints "FA" too.
  assert.equal(clubLabel({ team: "", level: "KBO", affiliation: "kt wiz" }), "kt wiz");
  assert.equal(clubLabel({ team: null, level: "HS" }), "High School");
  // A signing that reached `team` before the affiliate sync moved his level: the club's code and colors stay.
  assert.equal(clubLabel({ team: "LAD", level: "NPB", affiliation: "Hanshin Tigers" }), null);
  assert.equal(clubLabel({ team: "NYY", level: "NCAA", affiliation: "Vanderbilt" }), null);
});
