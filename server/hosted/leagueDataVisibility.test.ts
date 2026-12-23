import { test } from "node:test";
import assert from "node:assert/strict";
import { redactSettings, settingsViewerOf } from "./leagueApi";
import { pendingMovesVisible } from "./transactions";
import { hasSeat } from "./actingFranchise";
import { lockGatedWrite } from "@shared/hosted/leagueGuards";

const settings = () => ({
  game: { format: "points" },
  api: { hash: "h" },
  discord: { webhookUrl: "x" },
  claimGroups: { fA: [{ id: "g1", claimIds: ["c1"], maxAdds: 1 }], fB: [{ id: "g2", claimIds: ["c2"], maxAdds: 1 }] },
  claimOrder: { fA: ["c1"], fB: ["c2"] },
  claimAltDrops: { c1: ["p1"], c2: ["p2"] },
  watchlists: { "team:fA": ["w1"], "team:fB": ["w2"], uA: ["old"], uB: ["old-b"] },
  notifyPrefs: { uA: { leagueEmail: false }, uB: { push: { trades: false } } },
  memberPrefs: { uA: { hidden: true }, uB: { hidden: false } },
  dues: { amount: 50, stripeAccountId: "acct_123" },
});

test("a manager reads only their own per-manager entries, and never the Stripe account", () => {
  const s = redactSettings(settings(), { userId: "uA", franchiseIds: ["fA"], isCommissioner: false });
  assert.equal(s.api, undefined);
  assert.equal(s.discord, undefined);
  assert.equal(s.claimAltDrops, undefined, "alternate drops come through the waivers route");
  assert.deepEqual(Object.keys(s.claimGroups), ["fA"]);
  assert.deepEqual(s.claimOrder, { fA: ["c1"] });
  assert.deepEqual(s.watchlists, { "team:fA": ["w1"], uA: ["old"] });
  assert.deepEqual(s.notifyPrefs, { uA: { leagueEmail: false } });
  assert.deepEqual(s.memberPrefs, { uA: { hidden: true } });
  assert.deepEqual(s.dues, { amount: 50 });
  assert.deepEqual(s.game, { format: "points" }, "league rules ride along untouched");
});

test("a commissioner keeps the Stripe account but still only their own per-manager entries", () => {
  const s = redactSettings(settings(), { userId: "uC", franchiseIds: [], isCommissioner: true });
  assert.equal(s.dues.stripeAccountId, "acct_123");
  assert.deepEqual(s.claimGroups, {});
  assert.deepEqual(s.notifyPrefs, {});
  assert.deepEqual(s.watchlists, {});
});

test("with no viewer every per-manager entry and the Stripe account go", () => {
  const s = redactSettings(settings());
  assert.deepEqual(s.claimOrder, {});
  assert.deepEqual(s.notifyPrefs, {});
  assert.equal(s.dues.stripeAccountId, undefined);
  assert.equal(redactSettings(null), null);
  assert.deepEqual(redactSettings({ game: 1 }), { game: 1 }, "absent keys stay absent");
});

test("settingsViewerOf: the acting team, every team run, and the view-as user", () => {
  const v = settingsViewerOf({ viewUserId: "uA", mine: { id: "fS" }, owned: [{ id: "fA" }, { id: "fB" }], isCommissioner: false });
  assert.deepEqual(v.franchiseIds.slice().sort(), ["fA", "fB", "fS"]);
  assert.equal(v.userId, "uA");
  assert.deepEqual(settingsViewerOf({ isCommissioner: true }), { userId: null, franchiseIds: [], isCommissioner: true });
});

test("pending moves on a team's day show only to a team the viewer runs", () => {
  assert.equal(pendingMovesVisible("fA", ["fA", "fB"]), true);
  assert.equal(pendingMovesVisible("fC", ["fA"]), false);
  assert.equal(pendingMovesVisible("fA", []), false);
});

test("Pending Claims Visible To widens a team's day view past the teams the viewer runs", () => {
  assert.equal(pendingMovesVisible("fC", ["fA"], "hidden"), false);
  assert.equal(pendingMovesVisible("fC", ["fA"], "without_bids"), true);
  assert.equal(pendingMovesVisible("fC", [], "full"), true);
});

test("a seat is a commissioner or someone running a team; a public-league visitor has none", () => {
  assert.equal(hasSeat({ isCommissioner: true, owned: [] }), true);
  assert.equal(hasSeat({ isCommissioner: false, owned: [{ id: "f" }] }), true);
  assert.equal(hasSeat({ isCommissioner: false, owned: [] }), false);
});

test("the team-lock gate matches its writes in any case", () => {
  assert.deepEqual(lockGatedWrite("/api/hosted/leagues/2600016/lineup"), { leagueId: "2600016", path: "/api/hosted/leagues/2600016/lineup" });
  assert.equal(lockGatedWrite("/api/hosted/leagues/2600016/Lineup")?.leagueId, "2600016");
  assert.equal(lockGatedWrite("/API/Hosted/Leagues/2600016/FUN/Roster/Slot/")?.path, "/api/hosted/leagues/2600016/fun/roster/slot/");
  assert.equal(lockGatedWrite("/api/hosted/leagues/2600016/TRADES/group")?.leagueId, "2600016");
  // Optimize Lineup's apply is a lineup write.
  assert.equal(lockGatedWrite("/api/hosted/leagues/2600016/fun/roster/optimize")?.leagueId, "2600016");
  assert.equal(lockGatedWrite("/api/hosted/leagues/2600016/chat"), null);
  assert.equal(lockGatedWrite("/api/hosted/leagues/2600016/lineup/extra"), null);
});

test("the commissioner's note reaches members and commissioners, not readers without a team (Oct 6 2026)", () => {
  const withNote = () => ({ ...settings(), note: { body: "Deadline Aug 15", byName: "Sam" }, commishNote: { text: "old" } });
  const member = redactSettings(withNote(), { userId: "uA", franchiseIds: ["fA"], isCommissioner: false });
  assert.equal(member.note.body, "Deadline Aug 15");
  const commish = redactSettings(withNote(), { userId: "uC", franchiseIds: [], isCommissioner: true });
  assert.equal(commish.note.body, "Deadline Aug 15");
  const outsider = redactSettings(withNote(), { userId: "uX", franchiseIds: [], isCommissioner: false });
  assert.equal(outsider.note, undefined);
  assert.equal(outsider.commishNote, undefined);
  assert.equal(redactSettings(withNote()).note, undefined, "nobody");
});

test("the Fantrax Helper's link token reaches a commissioner only; what the run did reaches everyone (Dec 4 2026)", () => {
  const withHelper = () => ({ game: 1, fantraxHelper: { token: "nrpd2axpdi0u2meq0g6c", userId: "uC", expiresAt: "2026-12-06T03:44:11Z", runStartedAt: "2026-12-04T03:00:00Z", finishedAt: "2026-12-04T03:05:00Z", read: 41, outcome: "started" } });
  const ran = { expiresAt: "2026-12-06T03:44:11Z", runStartedAt: "2026-12-04T03:00:00Z", finishedAt: "2026-12-04T03:05:00Z", read: 41, outcome: "started" };
  assert.deepEqual(redactSettings(withHelper(), { userId: "uA", franchiseIds: ["fA"], isCommissioner: false }).fantraxHelper, ran, "a manager");
  assert.deepEqual(redactSettings(withHelper()).fantraxHelper, ran, "nobody");
  assert.equal(redactSettings(withHelper(), { userId: "uC", franchiseIds: [], isCommissioner: true }).fantraxHelper.token, "nrpd2axpdi0u2meq0g6c", "the commissioner");
  assert.equal("fantraxHelper" in redactSettings({ game: 1 }, { userId: "uA", franchiseIds: ["fA"], isCommissioner: false }), false, "absent stays absent");
});
