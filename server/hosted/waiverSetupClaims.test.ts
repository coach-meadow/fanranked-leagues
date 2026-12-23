/**
 * Claims in a league still in setup. A league brought over from a host sits in
 * setup with its rosters until its draft. Once the commissioner turned Offseason Free Agent Adds on, a claim was taken
 * and shown with a run time, and the scheduled run then skipped the league. A setup league whose teams hold players has
 * its claims run; an empty new league in setup, and a league that is drafting, are still left alone.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { submitWaiverClaim } from "./transactionEngine";
import { runDueWaivers } from "./waiverEngine";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 20600;
const DAY = 86_400_000;

/** A three-team league in the given state; with `players`, team A holds one. */
async function seed(d: any, state: string, players: boolean) {
  const settings = { game: { kind: "playoff_draft", format: "points", rounds: 3, rosterSlots: { OF: 2, BN: 1 } }, waivers: { mode: "continual", postDropDays: 2 } };
  const [league] = await d.insert(hostedLeagues).values({ name: `Setup ${uniq}`, kind: "playoff_draft", mode: "postseason", commissionerUserId: "c", teamCount: 3, seasonYear: 2026, inviteCode: `sc-${uniq++}`, state, settings }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "A", userId: "c", claimToken: `sc-a-${uniq}`, draftPosition: 1 },
    { leagueId: league.id, name: "B", userId: "u2", claimToken: `sc-b-${uniq}`, draftPosition: 2 },
    { leagueId: league.id, name: "C", userId: "u3", claimToken: `sc-c-${uniq}`, draftPosition: 3 },
  ]).returning();
  if (players) await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A.id, playerId: "k1", slot: "auto", acquiredVia: "commissioner" }]);
  return { league, A, B };
}

test("a pending claim past its run is decided in a setup league whose teams hold players", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('h1','Held One','NYY','{OF}'), ('h2','Held Two','BOS','{OF}'), ('k1','Keep One','LAD','{OF}')`);
  const t0 = Date.now();
  const rostered = async (leagueId: string, playerId: string) => (await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.playerId, playerId))))[0] ?? null;

  const imported = await seed(d, "setup", true);
  await submitWaiverClaim(d, { leagueId: imported.league.id, franchiseId: imported.B.id, playerId: "h1", bid: 0, processAfterMs: t0 - 60_000 });
  // A new league in setup has no rosters: nothing of its is run.
  const fresh = await seed(d, "setup", false);
  await submitWaiverClaim(d, { leagueId: fresh.league.id, franchiseId: fresh.B.id, playerId: "h2", bid: 0, processAfterMs: t0 - 60_000 });

  const run = await runDueWaivers(d, t0 + DAY);
  assert.equal(run.awarded, 1, JSON.stringify(run));
  assert.equal((await rostered(imported.league.id, "h1"))?.franchiseId, imported.B.id, "the imported league's claim was awarded");
  assert.equal(await rostered(fresh.league.id, "h2"), null, "the empty league is untouched");
  const [still] = await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, fresh.league.id));
  assert.equal(still.status, "pending");
  const [lg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, imported.league.id));
  assert.equal(lg.state, "setup", "the run never moves the league out of setup");
  await client.close?.();
});
