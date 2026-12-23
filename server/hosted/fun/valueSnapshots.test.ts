import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedPlayerValues } from "../../../shared/models/hostedPlayerValues";
import { resetSchemaProbe } from "../schemaProbe";
import { valuesSinceAcquisition, snapshotsOn } from "./valueSnapshots";
import { hostedRosterHistory } from "../../../shared/models/hostedRosters";
import { sql } from "drizzle-orm";

test("value since acquisition reads the first snapshot on or after the stint began (hardening plan 5.1)", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  assert.equal(await snapshotsOn(db), true);
  const [league] = await db.insert(hostedLeagues).values({ name: "Value League", commissionerUserId: "c", teamCount: 2, kind: "dynasty", seasonYear: 2027, inviteCode: "val-1", state: "in_season", settings: {} }).returning();
  const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Values", userId: "u1", claimToken: "val-ct-1", draftPosition: 1 }).returning();
  // The test database has no roster-history migration; the table is created here so the stint can be read.
  await db.execute(sql`CREATE TABLE IF NOT EXISTS hosted_roster_history (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), league_id uuid NOT NULL, franchise_id uuid NOT NULL, player_id varchar NOT NULL, acquired_on date NOT NULL, released_on date, via varchar(16) NOT NULL DEFAULT 'draft', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`);
  resetSchemaProbe();
  await db.insert(hostedRosterHistory).values({ leagueId: league.id, franchiseId: f.id, playerId: "v-p1", acquiredOn: "2027-06-10", via: "free_agent" });
  await db.insert(hostedPlayerValues).values([
    { leagueId: league.id, asOf: "2027-06-01", playerId: "v-p1", dollars: "5.00", rank: 300 },
    { leagueId: league.id, asOf: "2027-06-12", playerId: "v-p1", dollars: "8.50", rank: 200 },
    { leagueId: league.id, asOf: "2027-06-20", playerId: "v-p1", dollars: "12.00", rank: 120 },
    { leagueId: league.id, asOf: "2027-06-20", playerId: "v-p2", dollars: "3.00", rank: 400 },
  ]);
  const since = await valuesSinceAcquisition(db, league.id, f.id, ["v-p1", "v-p2", "v-p3"]);
  assert.deepEqual(since.get("v-p1"), { dollars: 8.5, rank: 200, asOf: "2027-06-12" });
  assert.deepEqual(since.get("v-p2"), { dollars: 3, rank: 400, asOf: "2027-06-20" });
  assert.equal(since.get("v-p3"), undefined);
});
