import { test } from "node:test";
import assert from "node:assert/strict";
import { planAmateurSync, readAmateurLists, schoolOf, amateurSeasons, type AmateurPlayer, type AmateurRow } from "./amateurPlayers";
import { retiredOnRoster, nameOnlyMatches } from "../players/affiliateRosters";

const kid = (mlbamId: number, name: string, over: Partial<AmateurPlayer> = {}): AmateurPlayer => ({ mlbamId, name, birthDate: "2005-04-01", age: 21, position: "SS", level: "NCAA", ...over });
const row = (id: string, name: string, over: Partial<AmateurRow> = {}): AmateurRow => ({ id, name, mlbamId: null, level: null, rosterSource: null, birthDate: null, ...over });

test("planAmateurSync: a listed amateur with no row is created", () => {
  const plan = planAmateurSync([kid(1, "New Kid")], [row("a", "Someone Else", { mlbamId: "9" })]);
  assert.deepEqual(plan.create.map((p) => p.mlbamId), [1]);
  assert.equal(plan.held + plan.refresh.length + plan.backfill.length + plan.ambiguous.length, 0);
});

test("planAmateurSync: a player a club already holds is left alone, whatever the amateur list says", () => {
  const rows = [
    row("drafted", "Drafted Arm", { mlbamId: "2", level: "A", rosterSource: "milb_roster" }),
    row("ranked", "Ranked Bat", { mlbamId: "3" }),
    // A row this sync made that the affiliate sync has since moved to rookie ball.
    row("signed", "Signed Kid", { mlbamId: "4", level: "ROK", rosterSource: "amateur_list" }),
  ];
  const plan = planAmateurSync([kid(2, "Drafted Arm"), kid(3, "Ranked Bat"), kid(4, "Signed Kid")], rows);
  assert.equal(plan.held, 3);
  assert.equal(plan.create.length + plan.refresh.length + plan.backfill.length, 0);
});

test("planAmateurSync: a row this sync made and that is still an amateur is refreshed", () => {
  const plan = planAmateurSync([kid(5, "Prep Star", { level: "NCAA" })], [row("p", "Prep Star", { mlbamId: "5", level: "HS", rosterSource: "amateur_list" })]);
  assert.deepEqual(plan.refresh.map((r) => [r.id, r.player.level]), [["p", "NCAA"]]);
});

test("planAmateurSync: a same-name pro never blocks the amateur, and is never matched to him", () => {
  const plan = planAmateurSync([kid(6, "Will Smith")], [row("dodger", "Will Smith", { mlbamId: "669257", level: "MLB" })]);
  assert.deepEqual(plan.create.map((p) => p.mlbamId), [6]);
  assert.equal(plan.backfill.length, 0);
});

test("planAmateurSync: a name-only row takes the id only with his birth date; a different birth date is another person", () => {
  const one = planAmateurSync([kid(7, "José Peña Jr.")], [row("byname", "Jose Pena", { birthDate: "2005-04-01" })]);
  assert.deepEqual(one.backfill.map((b) => [b.id, b.player.mlbamId]), [["byname", 7]]);
  const other = planAmateurSync([kid(7, "Jose Pena")], [row("older", "Jose Pena", { birthDate: "1999-01-01" })]);
  assert.equal(other.backfill.length + other.ambiguous.length, 0);
  assert.equal(other.create.length, 1);
});

test("planAmateurSync: a same-name row with no birth date may be anyone, so nothing is written for him", () => {
  const undated = planAmateurSync([kid(7, "Jose Pena")], [row("x", "Jose Pena")]);
  assert.deepEqual(undated.ambiguous, ["Jose Pena"]);
  assert.equal(undated.create.length + undated.backfill.length, 0);
  // His birth date on one row and a second undated row: still not safe.
  const two = planAmateurSync([kid(7, "Jose Pena")], [row("x", "Jose Pena", { birthDate: "2005-04-01" }), row("y", "José Peña")]);
  assert.deepEqual(two.ambiguous, ["Jose Pena"]);
  assert.equal(two.create.length + two.backfill.length, 0);
});

test("planAmateurSync: one name-only row goes to one listed player, never two", () => {
  const plan = planAmateurSync([kid(7, "Jose Pena"), kid(8, "Jose Pena")], [row("x", "Jose Pena", { birthDate: "2005-04-01" })]);
  assert.deepEqual(plan.backfill.map((b) => [b.id, b.player.mlbamId]), [["x", 7]]);
  assert.deepEqual(plan.create.map((p) => p.mlbamId), [8]);
});

test("planAmateurSync: a hand-made row that is still an amateur is held, and listed for its school", () => {
  const plan = planAmateurSync([kid(9, "Ranked Prep"), kid(10, "Drafted Arm")], [row("hand", "Ranked Prep", { mlbamId: "9", level: "HS" }), row("pro", "Drafted Arm", { mlbamId: "10", level: "A", rosterSource: "milb_roster" })]);
  assert.equal(plan.held, 2);
  assert.deepEqual(plan.heldAmateurs.map((p) => p.mlbamId), [9]);
});

test("nameOnlyMatches: the affiliate sync gives an overseas or amateur row a signee's id only with his birth date", () => {
  const overseas = { id: "o", mlbamId: null, birthDate: "2000-08-14", level: "NPB", rosterSource: "overseas_list" };
  const handMade = { id: "h", mlbamId: null, birthDate: null, level: null, rosterSource: null };
  assert.deepEqual(nameOnlyMatches({ birthDate: null }, [overseas]).length, 0, "no birth date on the roster feed: not him");
  assert.deepEqual(nameOnlyMatches({ birthDate: "2003-01-01" }, [overseas]).length, 0, "another birth date: not him");
  assert.deepEqual(nameOnlyMatches({ birthDate: "2000-08-14" }, [overseas]).map((c) => c.id), ["o"]);
  // A hand-made row keeps the rule it always had.
  assert.deepEqual(nameOnlyMatches({ birthDate: null }, [handMade]).map((c) => c.id), ["h"]);
  assert.deepEqual(nameOnlyMatches({ birthDate: "2000-08-14" }, [{ ...handMade, mlbamId: "5" }]).length, 0);
});

test("readAmateurLists: college beats high school, the later season's facts win, a missing season is an empty list", async () => {
  const lists: Record<string, any[]> = {
    "22:2026": [{ id: 1, fullName: "Both Lists", birthDate: "2007-01-01", currentAge: 19, primaryPosition: { abbreviation: "P" } }],
    "586:2026": [{ id: 1, fullName: "Both Lists", primaryPosition: { abbreviation: "SS" } }, { id: 2, fullName: "Prep Only", primaryPosition: { abbreviation: "C" } }],
    "586:2027": [{ id: 2, fullName: "Prep Only", currentAge: 18, primaryPosition: { abbreviation: "OF" } }, { id: 0, fullName: "No Id" }, { id: 3, fullName: " " }],
  };
  const fetchJson = async (url: string) => {
    const m = /sports\/(\d+)\/players\?season=(\d+)/.exec(url)!;
    const people = lists[`${m[1]}:${m[2]}`];
    if (!people) throw new Error("404");
    return { people };
  };
  const out = await readAmateurLists([2027, 2026], fetchJson);
  assert.deepEqual([...out.keys()].sort(), [1, 2]);
  assert.deepEqual([out.get(1)!.level, out.get(1)!.position], ["NCAA", "P"]);
  assert.deepEqual([out.get(2)!.level, out.get(2)!.position, out.get(2)!.age], ["HS", "OF", 18]);
});

test("schoolOf: the college first, then the high school, else nothing", () => {
  assert.equal(schoolOf({ colleges: [{ name: "Tulane" }], highschools: [{ name: "Jesuit" }] }), "Tulane");
  assert.equal(schoolOf({ colleges: [{ name: "Chipola" }, { name: "Florida State" }] }), "Florida State");
  assert.equal(schoolOf({ highschools: [{ name: "Salisbury School", city: "Salisbury", state: "CT" }] }), "Salisbury School");
  assert.equal(schoolOf({}), null);
  assert.equal(schoolOf(undefined), null);
});

test("amateurSeasons: this season and the next", () => {
  assert.deepEqual(amateurSeasons(new Date("2026-11-20T12:00:00Z")), [2026, 2027]);
});

test("retiredOnRoster: names a retired player a roster lists, and no one else", () => {
  const rostered = new Map<number, unknown>([[656775, {}], [1, {}]]);
  const rows = [
    { name: "Cedric Mullins", mlbamId: "656775", retired: true },
    { name: "Active Regular", mlbamId: "1", retired: false },
    { name: "Truly Retired", mlbamId: "2", retired: true },
    { name: "No Id", mlbamId: null, retired: true },
  ];
  assert.deepEqual(retiredOnRoster(rows, rostered), ["Cedric Mullins"]);
});
