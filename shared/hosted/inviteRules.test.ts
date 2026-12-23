import { test } from "node:test";
import assert from "node:assert/strict";
import { inviteRuleSections, type InviteRuleGraphic } from "./inviteRules";

// The World Draft Baseball Association's shape: a 12-team keeper league, head-to-head
// most categories, weekly lineups, rolling waivers, no trade review, 6-team playoffs, 8 no-cost keepers.
const settings = {
  scoring: { format: "h2h_categories", h2hMode: "most_categories", categories: ["R", "HR", "RBI", "SB", "SV", "K_P", "ERA", "WHIP", "OBP", "W", "AVG", "QS"] },
  roster: { slots: { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, MI: 1, CI: 1, OF: 5, UTIL: 1, P: 9, BN: 4, IR: 4, MiLB: 5 } },
  rules: { lineups: { cadence: "weekly" }, ipMinimum: 20 },
  waivers: { mode: "rolling", runDays: [1, 5] },
  playoffs: { teams: 6, weeksPerRound: 1, placement: "third" },
  keepers: { count: 8 },
  calendar: { tradeDeadline: "2027-08-15", playoffsStart: "2027-09-06" },
};
const calendar = { opens: "2027-03-25", seasonEnd: "2027-09-26", tradeDeadline: "2027-08-15", playoffsStart: "2027-09-06" };
const base = { leagueType: "keeper", teamCount: 12, seasonYear: 2027, calendar, firstSeason: true };

const graphic = <K extends InviteRuleGraphic["kind"]>(g: InviteRuleGraphic | null | undefined, kind: K) => {
  assert.equal(g?.kind, kind);
  return g as Extract<InviteRuleGraphic, { kind: K }>;
};

test("invite rules: League Setup's steps as tables, the header's facts left out", () => {
  const sections = inviteRuleSections(settings, base);
  assert.deepEqual(sections.map((g) => g.label), ["Scoring", "Rosters and Lineups", "Season", "Draft and Keepers", "Free Agents and Trades"]);
  const rows = sections.flatMap((g) => g.rows);
  assert.equal(rows.find((r) => r.label === "League Type"), undefined, "the page's header says the type");
  const lineups = rows.find((r) => r.label === "Lineups")!;
  assert.equal(lineups.value, "Weekly");
  assert.equal(lineups.more, "The lineup set before the week's first pitch holds all week.", "the Rules tab's words move into the tip");
  assert.equal(lineups.help, "lineupCadence");
  // A league with no season plan still says when it runs.
  assert.equal(rows.find((r) => r.label === "Season Calendar")?.value, "Thu, Mar 25 to Sun, Sep 26");
});

test("invite rules: a first season says keepers start next year; a league with rosters keeps this year", () => {
  const first = inviteRuleSections(settings, base).flatMap((g) => g.rows).find((r) => r.label === "Keepers per Team")!;
  assert.equal(first.value, "8 per Team, Starting 2028");
  assert.match(first.more, /^No keepers this season: every team drafts a full roster\. After the season each team keeps up to 8\./);
  const board = graphic(first.graphic, "board");
  assert.equal(board.label, "Your 2028 Draft with 8 Keepers");
  assert.equal(board.cells.length, 26);
  assert.deepEqual(board.cells.slice(18), Array(8).fill("keeper"), "no-cost keepers take a snake draft's last picks");
  assert.equal(board.line, "Keepers use your last 8 picks, so you draft 18 new players.");
  const later = inviteRuleSections(settings, { ...base, firstSeason: false }).flatMap((g) => g.rows).find((r) => r.label === "Keepers per Team")!;
  assert.equal(later.value, "8 per Team, Every Season");
  assert.equal(graphic(later.graphic, "board").label, "Your Draft with 8 Keepers");
});

test("invite rules: the tips' pictures come from the league's own settings", () => {
  const rows = inviteRuleSections(settings, base).flatMap((g) => g.rows);
  const by = (label: string) => rows.find((r) => r.label === label)!.graphic;
  const cats = graphic(by("Scoring"), "categories");
  assert.deepEqual(cats.groups.map((g) => [g.label, g.cats.length]), [["Hitting", 6], ["Pitching", 6]]);
  assert.equal(cats.groups[1].cats.find((c) => c.label === "ERA")?.lower, true);
  assert.equal(cats.line, "Win 8, lose 3, tie 1: one win for the week");
  const slots = graphic(by("Roster"), "slots");
  assert.equal(slots.groups[0].slots.length, 22);
  assert.deepEqual(slots.groups[1].slots.map((s) => s.label), ["BN", "BN", "BN", "BN", "IL", "IL", "IL", "IL", "MIN", "MIN", "MIN", "MIN", "MIN"]);
  assert.deepEqual(graphic(by("Lineups"), "week").days.map((d) => d.label), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  const ip = graphic(by("Innings Minimum"), "minimum");
  assert.deepEqual(ip.rows.map((r) => r.text), ["15 IP, short", "24 IP, counts"]);
  assert.equal(graphic(by("Waiver Mode"), "queue").rows.at(-1)?.n, 12);
  assert.deepEqual(graphic(by("Trade Review"), "flow").steps.map((s) => s.label), ["Offer", "Accepted", "Next Day"]);
  const cal = graphic(by("Season Calendar"), "calendar");
  assert.deepEqual(cal.legend.map((l) => l.label), ["Opening Day", "Trade Deadline", "Playoffs Start", "Last Day"]);
  assert.ok(cal.pin != null && cal.pin > 70 && cal.pin < 80);
  const bracket = graphic(by("Playoffs"), "bracket");
  assert.deepEqual(bracket.rounds.map((r) => r.day), ["Mon, Sep 6", "Mon, Sep 13", "Mon, Sep 20"]);
  assert.deepEqual(bracket.rounds[0].lines, ["1 seed: bye", "2 seed: bye", "3 seed v 6 seed", "4 seed v 5 seed"]);
  assert.deepEqual(bracket.rounds[2].lines, ["The final", "Third-place game"]);
});

test("invite rules: no picture where the league has nothing to draw", () => {
  const daily = { ...settings, rules: { lineups: { cadence: "daily" } }, waivers: { mode: "faab" }, scoring: { format: "h2h_points" } };
  const rows = inviteRuleSections(daily, { ...base, firstSeason: false }).flatMap((g) => g.rows);
  assert.equal(rows.find((r) => r.label === "Lineups")?.graphic, null);
  assert.equal(rows.find((r) => r.label === "Waiver Mode")?.graphic, null);
  assert.equal(rows.find((r) => r.label === "Scoring")?.graphic, null);
});
