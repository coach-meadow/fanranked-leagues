import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { submitWaiverClaim, processWaivers } from "./transactionEngine";
import { listTransactions } from "./transactions";
import { patchLeagueSettings } from "./leagueSettings";
import { resetSchemaProbe } from "./schemaProbe";
import { eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);

test("a manager's pending claims are decided in the order they set (hardening plan 4.5)", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  // A FAAB budget that covers one bid: whichever claim the manager ranked first spends it.
  const [league] = await db.insert(hostedLeagues).values({ name: "Order League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "order-1", state: "in_season", settings: { faab: { budget: 10 } } }).returning();
  const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Orderly", userId: "u1", claimToken: "ord-ct-1", draftPosition: 1 }).returning();
  const [g] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Other", userId: "u2", claimToken: "ord-ct-2", draftPosition: 2 }).returning();
  const first: { id: string; claim?: { id: string } } = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: f.id, playerId: "p-first", bid: 10, processAfterMs: NOW });
  const second: { id: string; claim?: { id: string } } = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: f.id, playerId: "p-second", bid: 10, processAfterMs: NOW });
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, claimOrder: { [f.id]: [second.claim?.id ?? second.id, first.claim?.id ?? first.id] } }));
  await processWaivers(db, league.id, [f.id, g.id], NOW + 1);
  const rows = await db.select().from(hostedRosters).where(eq(hostedRosters.franchiseId, f.id));
  assert.deepEqual(rows.map((r: any) => r.playerId), ["p-second"], "the claim the manager ranked first landed");
  const tx = await listTransactions(db, league.id);
  assert.ok(tx.some((t: any) => t.kind === "waiver" && t.status === "executed"));
});

test("a dynasty team one spot under its roster limit wins one claim without a drop, not two (season simulation, Sep 26 2026)", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  // OF + DH + BN = a three-player active limit; the team holds two.
  const [league] = await db.insert(hostedLeagues).values({ name: "Ceiling League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "ceiling-1", state: "in_season", settings: { faab: { budget: 100 }, waivers: { mode: "faab" }, roster: { slots: { OF: 1, DH: 1, BN: 1, IL: 1 } } } }).returning();
  const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Full-ish", userId: "u1", claimToken: "ceil-ct-1", draftPosition: 1 }).returning();
  const [g] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Other", userId: "u2", claimToken: "ceil-ct-2", draftPosition: 2 }).returning();
  // A parked IL player does not use an active spot.
  await db.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: f.id, playerId: "have-1", slot: "bench" },
    { leagueId: league.id, franchiseId: f.id, playerId: "have-2", slot: "bench" },
    { leagueId: league.id, franchiseId: f.id, playerId: "hurt", slot: "il" },
  ]);
  const a = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: f.id, playerId: "fa-a", bid: 5, processAfterMs: NOW });
  const b = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: f.id, playerId: "fa-b", bid: 4, processAfterMs: NOW });
  const r = await processWaivers(db, league.id, [f.id, g.id], NOW + 1);
  assert.deepEqual(r.awarded.map((x) => x.playerId), ["fa-a"], "the higher bid lands first");
  const rows = await db.select().from(hostedRosters).where(eq(hostedRosters.franchiseId, f.id));
  assert.equal(rows.filter((x: any) => x.slot !== "il").length, 3, "the active roster stops at the limit");
  const { hostedWaiverClaims } = await import("../../shared/models/hostedTransactions");
  const [lost] = await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.id, b.id));
  assert.deepEqual([lost.status, lost.note], ["invalid", "roster full"]);
  void a;
});
