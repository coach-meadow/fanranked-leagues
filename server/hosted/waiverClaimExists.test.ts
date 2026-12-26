/**
 * A second claim on a player the team already has a pending claim for: refused in words, as
 * the app refuses it, instead of the database index's failure, which the website's claim route answered as a 500.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { submitWaiverClaim } from "./transactionEngine";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";
import { PENDING_MOVE_EXISTS } from "../../shared/hosted/waivers";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);

test("a team's second claim on the same player says it already has one; another team's claim on him goes in", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Twice", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "twice-1", state: "in_season", settings: { faab: { budget: 100 }, waivers: { mode: "faab" } } }).returning();
  const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "One", userId: "u1", claimToken: "tw-1", draftPosition: 1 }).returning();
  const [g] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Two", userId: "u2", claimToken: "tw-2", draftPosition: 2 }).returning();
  await submitWaiverClaim(d, { leagueId: league.id, franchiseId: f.id, playerId: "target", bid: 10, processAfterMs: NOW });
  await assert.rejects(submitWaiverClaim(d, { leagueId: league.id, franchiseId: f.id, playerId: "target", bid: 12, processAfterMs: NOW }),
    (e: unknown) => e instanceof DraftEngineError && e.code === "claim_exists" && e.message === PENDING_MOVE_EXISTS);
  await submitWaiverClaim(d, { leagueId: league.id, franchiseId: g.id, playerId: "target", bid: 4, processAfterMs: NOW });
});
