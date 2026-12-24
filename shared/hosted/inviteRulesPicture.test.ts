import { test } from "node:test";
import assert from "node:assert/strict";
import { inviteRuleSections } from "./inviteRules";
import { inviteRulesPicture } from "./inviteRulesPicture";

const sections = inviteRuleSections({
  scoring: { format: "h2h_categories", h2hMode: "most_categories", categories: ["R", "HR", "ERA", "W"] },
  roster: { slots: { C: 1, OF: 3, P: 5, BN: 4, IL: 2 } },
}, { leagueType: "keeper", teamCount: 12, seasonYear: 2027, firstSeason: true, calendar: { opens: "2027-03-25", seasonEnd: "2027-09-26", tradeDeadline: "2027-08-15", playoffsStart: "2027-09-06" } });

test("the scoring, roster and season rows are drawn, and every other row is still listed", () => {
  const p = inviteRulesPicture(sections);
  assert.ok(p.categories && p.spots && p.season);
  assert.deepEqual(p.categories!.groups.flatMap((g) => g.cats).filter((c) => c.lower).map((c) => c.label), ["ERA"]);
  const rows = sections.flatMap((s) => s.rows);
  assert.equal(p.rest.length + 3, rows.length + rows.flatMap((r) => r.also ?? []).length);
  assert.ok(p.rest.some((r) => r.label === "Claims Run"));
});

test("starters are one box each and reserve spots one box with their count", () => {
  const s = inviteRulesPicture(sections).spots!;
  assert.equal(s.total, 15);
  assert.equal(s.rows.find((r) => r.tone === "hitter")!.spots.length, 4);
  assert.deepEqual(s.rows.find((r) => r.tone === "reserve")!.spots.map((x) => x.split(" ").pop()), ["4", "2"]);
});

test("a points league draws what each stat is worth, in the Rules tab's order", () => {
  const p = inviteRulesPicture(inviteRuleSections({ scoring: { format: "h2h_points", weights: { SV: 5, HR: 4, R: 1 } } }, { leagueType: "keeper", teamCount: 12, seasonYear: 2027, firstSeason: true, calendar: { opens: "2027-03-25", seasonEnd: "2027-09-26", tradeDeadline: null, playoffsStart: null } }));
  assert.equal(p.categories, null);
  assert.deepEqual(p.points!.groups, [{ label: "Hitting", stats: [{ label: "R", points: "+1" }, { label: "HR", points: "+4" }] }, { label: "Pitching", stats: [{ label: "SV", points: "+5" }] }]);
});
