import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveMarketplace, validateMarketplace, orphanMap, leagueFacts, leagueSummary, rosterPitch, openTeamRow } from "./marketplace";

test("marketplace settings, orphan map, summary and pitch", () => {
  assert.deepEqual(resolveMarketplace({}), { listed: false, blurb: "", contact: "" });
  assert.equal(resolveMarketplace({ marketplace: { listed: true, blurb: "Come play", contact: "jd@x" } }).listed, true);
  assert.equal(validateMarketplace({ listed: true, blurb: "hi" }), null);
  assert.match(validateMarketplace({ listed: "yes" }) ?? "", /boolean/);
  // The blurb is the one-line pitch now: 140 characters.
  assert.equal(validateMarketplace({ blurb: "x".repeat(140) }), null);
  assert.match(validateMarketplace({ blurb: "x".repeat(141) }) ?? "", /140/);
  assert.deepEqual(orphanMap({ orphans: { f1: { openedAt: "2027-01-01", note: "needs a manager" }, bad: null } }), { f1: { openedAt: "2027-01-01", note: "needs a manager" } });
  const lines = leagueSummary({ scoring: { format: "roto_5x5", categories: ["HR", "SB", "AVG", "R", "RBI"] }, roster: { slots: { C: 1, OF: 3, MiLB: 5 } }, cap: { enabled: true, capAmount: 300, enforcement: { mode: "hard" } }, keepers: { count: 8 }, dues: { amount: 50 } }, "dynasty", 12);
  assert.equal(lines[0], "Rotisserie with 5 categories."); assert.equal(lines[1], "12 teams.");
  assert.ok(lines.includes("9 roster spots including 5 minors spots.")); assert.ok(lines.includes("$300 team salary cap, over the cap blocked.")); assert.ok(lines.includes("8 keepers.")); assert.ok(lines.includes("Dues $50."));
  assert.ok(lines.some((l) => /^Waivers: /.test(l))); assert.ok(lines.some((l) => /^Trades: /.test(l)));
  const pitch = rosterPitch([{ name: "Z", rank: null }, { name: "Witt", rank: 3, positions: ["SS"] }, { name: "Soto", rank: 7, positions: ["OF"] }], 2);
  assert.deepEqual(pitch, ["Witt (SS), ranked 3", "Soto (OF), ranked 7"]);
});

test("marketplace summary: dues print through the shared money formatter (audit W078)", () => {
  assert.ok(leagueSummary({ dues: { amount: 25.5 } }, "dynasty", 12).includes("Dues $25.50."));
  assert.ok(leagueSummary({ dues: { amount: 1000 } }, "dynasty", 12).includes("Dues $1,000."));
});

test("marketplace summary: a best ball league says draft and hold, never waivers or trades (E1)", () => {
  const lines = leagueSummary({ scoring: { format: "points" }, roster: { slots: { C: 1, OF: 5, P: 9, BN: 18 } }, bestBallLeague: { enabled: true, period: "week" } }, "dynasty", 12);
  assert.deepEqual(lines, ["Points.", "12 teams.", "33 roster spots.", "Draft and hold. No adds, drops or trades."]);
});

test("the Open Teams panel: a team with no manager yet opens only where a public page can list it (Dec 4 2026)", () => {
  const priv = { listed: false, commissionerUserId: "c", showable: false };
  const pub = { ...priv, showable: true };
  assert.deepEqual(openTeamRow({ userId: null }, priv), { says: "no manager yet. Send its claim link from Invite", action: null });
  assert.deepEqual(openTeamRow({ userId: null }, pub), { says: "no manager yet. Open it to list it on the public page", action: "open" });
  assert.deepEqual(openTeamRow({ userId: "u1" }, priv), { says: "has a manager", action: "open" });
  assert.deepEqual(openTeamRow({ userId: "c" }, pub), { says: "the commissioner's team", action: null });
  assert.deepEqual(openTeamRow({ userId: null }, { ...priv, listed: true, openedOn: "Dec 5" }), { says: "open since Dec 5", action: "close" });
});

test("league facts: one field per fact for the open leagues table, and roto reads Roto under either key", () => {
  assert.deepEqual(
    leagueFacts({ scoring: { format: "roto_5x5", categories: ["HR", "SB"] }, roster: { slots: { C: 1, OF: 3, MiLB: 5 } }, keepers: { count: 8 }, waivers: { mode: "faab" }, dues: { amount: 50 } }, "dynasty"),
    { scoringFormat: "roto_5x5", scoring: "Roto", categories: 2, rosterSpots: 9, minorsSpots: 5, keepers: 8, salaryCap: null, waivers: "FAAB", tradeReview: leagueFacts({}, "dynasty").tradeReview, dues: 50, duesText: "$50" },
  );
  assert.equal(leagueFacts({ scoring: { format: "roto" } }, "dynasty").scoring, "Roto");
  assert.equal(leagueFacts({ scoring: { format: "h2h_points" } }, "dynasty").scoring, "H2H Points");
  assert.equal(leagueFacts({ cap: { enabled: true, capAmount: 300 } }, "dynasty").salaryCap, "$300");
  const pool = leagueFacts({}, "october_box");
  assert.deepEqual([pool.scoring, pool.waivers, pool.tradeReview, pool.dues, pool.rosterSpots], [null, null, null, null, null]);
  const bb = leagueFacts({ bestBallLeague: { enabled: true, period: "week" } }, "dynasty");
  assert.deepEqual([bb.waivers, bb.tradeReview], [null, null], "a best ball league has neither (E1)");
});
