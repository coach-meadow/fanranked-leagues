/** The Team Sheet's groups: My Team's settings in the words the page uses. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { quietHoursWords, teamColorName, teamSheetGroups } from "./teamSheet";
import { TEAM_COLOR_SWATCHES } from "@shared/hosted/teamColor";

const NOTIFY = { all: "20 of 36 On", alerts: "12 of 17 On", email: "8 of 12 On", push: "Off on This Device" };

test("the sheet has Identity, Notifications and Membership, as the page's groups", () => {
  const g = teamSheetGroups({ team: { name: "In a Basement with Barry Bonds", abbrev: "IBBB", color: null }, notify: NOTIFY, quiet: { from: "", to: "" }, managers: { count: 1, seats: 3, role: "Owner" } });
  assert.deepEqual(g.map((x) => x.title), ["Identity", "Notifications", "Membership"]);
  assert.deepEqual(g[0].rows, [["Team Name", "In a Basement with Barry Bonds"], ["Abbreviation", "IBBB"], ["Team Color", "None"]]);
  assert.deepEqual(g[1].rows.map((r) => r[1]), ["20 of 36 On", "12 of 17 On", "8 of 12 On", "Off on This Device", "Not set"]);
  assert.deepEqual(g[2].rows, [["Managers", "1 of 3 Seats"], ["Your Role", "Owner"]]);
});

test("a member with no team has no Identity group, and Membership waits for the Managers card", () => {
  const g = teamSheetGroups({ team: null, notify: NOTIFY, quiet: { from: "", to: "" }, managers: null });
  assert.deepEqual(g.map((x) => x.title), ["Notifications"]);
});

test("a team color reads as its swatch's name, Custom otherwise; quiet hours read as a clock", () => {
  const s = TEAM_COLOR_SWATCHES[1];
  assert.equal(teamColorName(s.hex), s.name);
  assert.equal(teamColorName("#123457"), "Custom");
  assert.equal(teamColorName(null), "None");
  assert.equal(quietHoursWords("22:00", "07:30"), "10:00 PM to 7:30 AM");
  assert.equal(quietHoursWords("00:15", "12:00"), "12:15 AM to 12:00 PM");
  assert.equal(quietHoursWords("22:00", ""), "Not set");
});
