import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { hostedDraftPicksV2 } from "../../shared/models/hostedDraftPicksV2";
import { tradeDollars } from "./tradeValues";
import { resetSchemaProbe } from "./schemaProbe";
import { dropsToFit } from "@shared/hosted/trades";
import { tradePickTitle, tradePickDetail } from "@shared/hosted/pickLabel";
import { shownFlags } from "./tradeGovernance";

let uniq = 9900;

test("tradeDollars reads a deal in league dollars with no verdict: sides, picks unpriced and named, FAAB at face", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('td-1','Hitter One','NYY',ARRAY['SS']),('td-2','Arm Two','LAD',ARRAY['SP'])`);
  const [league] = await d.insert(hostedLeagues).values({ name: "Dollars League", commissionerUserId: "c", teamCount: 12, seasonYear: 2027, inviteCode: `td-${uniq++}`, state: "in_season", settings: { waivers: { mode: "faab" } } }).returning();
  const [A] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `td-a-${uniq}`, draftPosition: 1 }).returning();
  const [B] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Beta", userId: "u2", claimToken: `td-b-${uniq}`, draftPosition: 2 }).returning();
  const [pick] = await d.insert(hostedDraftPicks).values({ leagueId: league.id, season: 2028, round: 2, originalFranchiseId: B.id, currentFranchiseId: B.id }).returning();
  const r = await tradeDollars(d, league, [
    { kind: "player", playerId: "td-1", from: A.id, to: B.id },
    { kind: "player", playerId: "td-2", from: B.id, to: A.id },
    { kind: "pick", pickId: pick.id, from: B.id, to: A.id },
    { kind: "faab", amount: 5, from: B.id, to: A.id },
  ], new Date("2027-06-01T12:00:00Z"));
  assert.deepEqual(r.teams.map((t) => t.name), ["Alpha", "Beta"]);
  const alpha = r.teams.find((t) => t.franchiseId === A.id)!;
  assert.deepEqual(alpha.sends.map((a) => a.label), ["Hitter One"]);
  assert.deepEqual(alpha.gets.map((a) => a.label), ["Arm Two", "2028 Round 2", "$5 FAAB"]);
  const pk = alpha.gets.find((a) => a.kind === "pick")!;
  assert.equal(pk.round, 2);
  assert.ok(!("value" in pk) && pk.earned == null, "picks carry no price");
  const arm = alpha.gets[0];
  assert.equal(arm.team, "LAD");
  assert.deepEqual(arm.positions, ["SP"]);
  assert.equal(arm.pitcher, true);
  // No stats in the test database: no dollars, totals read zero, and nothing projects.
  assert.equal(alpha.in.earned, 0);
  assert.equal(alpha.in.projected, null);
  assert.equal(r.seasons.projected, null);
  assert.equal((r as any).fairness, undefined, "no verdict");
});

test("tradeDollars: a pick's open conditions read after its slot and team, first letter capitalized, the deal's new one last", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Conditions League", commissionerUserId: "c", teamCount: 12, seasonYear: 2027, inviteCode: `td-${uniq++}`, state: "in_season", settings: {} }).returning();
  const [A] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `td-a-${uniq}`, draftPosition: 1 }).returning();
  const [B] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Beta", userId: "u2", claimToken: `td-b-${uniq}`, draftPosition: 2 }).returning();
  const [C] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Gamma", userId: "u3", claimToken: `td-c-${uniq}`, draftPosition: 3 }).returning();
  const settled = { kind: "finish", place: 2, toRound: 1, resolved: { at: "2027-01-01T00:00:00Z", outcome: "unmet", by: "system" } };
  const [pick] = await d.insert(hostedDraftPicksV2).values({ leagueId: league.id, season: 2028, round: 2, originalFranchiseId: C.id, currentFranchiseId: B.id, conditions: [{ kind: "protect", top: 3 }, settled] }).returning();
  const r = await tradeDollars(d, league, [
    { kind: "pick", pickId: pick.id, from: B.id, to: A.id, condition: { kind: "finish", place: 6, toRound: 1 } },
    { kind: "faab", amount: 5, from: A.id, to: B.id },
  ], new Date("2027-06-01T12:00:00Z"));
  const pk = r.teams.find((t) => t.franchiseId === A.id)!.gets[0];
  // As before conditionsLine: the slot line, ". ", then each open condition joined by "; " with the first letter raised.
  assert.equal(pk.detail, "Early, from Gamma. Top-3 protected: inside the top 3 it becomes Gamma's 2029 round 2 pick; becomes a round 1 pick if Gamma finishes 6th or worse");
});

test("dropsToFit counts how far over the ceiling a deal lands", () => {
  assert.equal(dropsToFit({ after: 19, max: 18 }), 1);
  assert.equal(dropsToFit({ after: 17, max: 18 }), 0);
});

test("trade picks read as words, never 'a pick pick'", () => {
  assert.equal(tradePickTitle({ season: 2028, round: 2 }), "2028 Round 2");
  assert.equal(tradePickTitle({ season: 2028, round: 2, slotNo: 5 }), "2028 Pick 2.05");
  assert.equal(tradePickDetail({ slot: "mid", fromName: "The PerdHomos" }), "Mid, from The PerdHomos");
  assert.equal(tradePickDetail({}), null);
});

test("rank-based governance signals stay internal; disputes and the rest show", () => {
  const rows = [{ rule: "lopsided" }, { rule: "eliminated_to_contender" }, { rule: "new_manager" }, { rule: "repeat_pair" }, { rule: "quick_drop" }, { rule: null }];
  assert.deepEqual(shownFlags(rows).map((r) => r.rule), ["repeat_pair", "quick_drop", null]);
});
