/**
 * NA and TAXI legality: a player parked in a not-active or taxi spot whose
 * eligibility has lapsed is flagged by the nightly sweep, the same way a graduated minor
 * leaguer is.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { sweepLeague } from "./legality";
import { resetSchemaProbe } from "./schemaProbe";

test("sweep: NA and TAXI players whose eligibility lapsed are flagged; eligible ones are not", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({
    name: "Reserve Legality", commissionerUserId: "c", teamCount: 2, kind: "dynasty", seasonYear: 2027, inviteCode: "rl-1", state: "in_season",
    settings: { roster: { slots: { OF: 2, BN: 2, NA: 2, TAXI: 2 } }, rules: { roster: { taxi: { rookiesOnly: false, ageMax: 25 }, minors: { graceDays: 0 } } } },
  }).returning();
  const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "T1", userId: "u1", claimToken: "rl-ct-1", draftPosition: 1 }).returning();
  await client.exec("INSERT INTO players (id, name, team, positions, is_prospect, level, age, birth_date) VALUES "
    + "('na-back','Back Up','NYY','{OF}',false,NULL,28,NULL), ('na-ok','Free Agent','FA','{OF}',false,NULL,28,NULL), "
    + "('tx-old','Too Old','NYY','{OF}',false,NULL,30,NULL), ('tx-ok','Kid','NYY','{OF}',false,NULL,22,NULL)");
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: f.id, playerId: "na-back", slot: "NA", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: f.id, playerId: "na-ok", slot: "NA", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: f.id, playerId: "tx-old", slot: "TAXI", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: f.id, playerId: "tx-ok", slot: "TAXI", acquiredVia: "draft" },
  ]);
  const issues = await sweepLeague(d, league, Date.UTC(2027, 5, 15, 16));
  const codes = issues.filter((i) => i.franchiseId === f.id).map((i) => i.code).sort();
  assert.ok(codes.includes("na_ineligible:na-back"), "a player on an MLB club is not eligible for NA");
  assert.ok(codes.includes("taxi_ineligible:tx-old"), "a 30-year-old is past the taxi age limit");
  assert.equal(codes.includes("na_ineligible:na-ok"), false);
  assert.equal(codes.includes("taxi_ineligible:tx-ok"), false);
  assert.match(issues.find((i) => i.code === "na_ineligible:na-back")!.text, /not-active spot/);
  // Reserve spot rule: with grace days the sweep waits; the first day seen starts the clock.
  const graced = { ...league, settings: { ...league.settings, rules: { roster: { taxi: { rookiesOnly: false, ageMax: 25 }, minors: { graceDays: 3 } } } } };
  assert.equal((await sweepLeague(d, graced, Date.UTC(2027, 5, 15, 16))).some((i) => i.code.startsWith("na_") || i.code.startsWith("taxi_")), false);
});
