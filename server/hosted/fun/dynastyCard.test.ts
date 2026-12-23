import { test } from "node:test";
import assert from "node:assert/strict";
import { dynastyCardData, buildCardHtml } from "./shareCard";

test("dynastyCardData: a head-to-head league shows the record and this week's opponent", () => {
  const d = dynastyCardData({ leagueName: "SCV", dateLabel: "Sat Sep 5", teamName: "Barry", typeLabel: "Dynasty", h2h: true, row: { w: 8, l: 7, t: 3, pointsFor: 812.25 }, rank: 3, total: 10, matchup: { week: 1, opp: "SPRING it in hER" }, rotoPoints: null });
  assert.equal(d.kindLabel, "Dynasty");
  assert.equal(d.headline, "8-7-3"); assert.equal(d.unit, "record");
  assert.equal(d.subline, "week 1 vs SPRING it in hER");
  assert.deepEqual(d.rows, [{ label: "Standings", value: "3rd of 10" }, { label: "Points For", value: "812.3" }]);
  assert.ok(buildCardHtml(d).includes("8-7-3"));
});

test("dynastyCardData: no ties, no matchup, no row", () => {
  const d = dynastyCardData({ leagueName: "SCV", dateLabel: "Sat Sep 5", teamName: "Barry", typeLabel: "Dynasty", h2h: true, row: { w: 2, l: 1, t: 0, pointsFor: 10 }, rank: 1, total: 10, matchup: null, rotoPoints: null });
  assert.equal(d.headline, "2-1"); assert.equal(d.subline, "no matchup this week");
  const e = dynastyCardData({ leagueName: "SCV", dateLabel: "Sat Sep 5", teamName: "Barry", typeLabel: "Dynasty", h2h: true, row: null, rank: 0, total: 10, matchup: null, rotoPoints: null });
  assert.equal(e.headline, "0-0"); assert.deepEqual(e.rows, [{ label: "Standings", value: "10 teams" }]);
});

test("dynastyCardData: a roto league shows points", () => {
  const d = dynastyCardData({ leagueName: "SCV", dateLabel: "Sat Sep 5", teamName: "Barry", typeLabel: "Dynasty", h2h: false, row: null, rank: 2, total: 12, matchup: null, rotoPoints: 123.46 });
  assert.equal(d.headline, "123.5"); assert.equal(d.unit, "roto pts"); assert.equal(d.subline, "2nd of 12");
});

test("dynastyCardData: the card names the league's own type (a keeper or contract league is not Dynasty)", () => {
  const base = { leagueName: "SCV", dateLabel: "Sat Sep 5", teamName: "Barry", row: null, rank: 1, total: 12, matchup: null, rotoPoints: 50 };
  assert.equal(dynastyCardData({ ...base, h2h: false, typeLabel: "Contract" }).kindLabel, "Contract");
  assert.equal(dynastyCardData({ ...base, h2h: true, typeLabel: "Keeper" }).kindLabel, "Keeper");
});
