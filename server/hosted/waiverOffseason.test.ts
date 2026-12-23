import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { submitWaiverClaim } from "./transactionEngine";
import { runDueWaivers } from "./waiverEngine";
import { INSTANT_NOTE } from "../../shared/hosted/waivers";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 10200;
const DAY = 86_400_000;

/** A three-team Playoff Draft league in the given state with A holding one player and h1 free. */
async function seed(d: any, state: string, waivers: any) {
  const settings = { game: { kind: "playoff_draft", format: "points", rounds: 3, rosterSlots: { OF: 2, BN: 1 } }, waivers };
  const [league] = await d.insert(hostedLeagues).values({ name: `Offseason ${state}`, kind: "playoff_draft", mode: "postseason", commissionerUserId: "c", teamCount: 3, seasonYear: 2026, inviteCode: `wo-${uniq++}`, state, settings }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "A", userId: "c", claimToken: `wo-a-${uniq}`, draftPosition: 1 },
    { leagueId: league.id, name: "B", userId: "u2", claimToken: `wo-b-${uniq}`, draftPosition: 2 },
    { leagueId: league.id, name: "C", userId: "u3", claimToken: `wo-c-${uniq}`, draftPosition: 3 },
  ]).returning();
  await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A.id, playerId: "k1", slot: "auto", acquiredVia: "draft" }]);
  return { league, A, B };
}

test("claims and queued adds run for leagues in the offseason and predraft states, not while drafting", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('h1','Held One','NYY','{OF}'), ('h2','Held Two','BOS','{OF}'), ('h3','Held Three','SEA','{OF}'), ('k1','Keep One','LAD','{OF}')`);
  const t0 = Date.now();
  const rostered = async (leagueId: string, playerId: string) => (await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.playerId, playerId))))[0] ?? null;

  // A competitive claim in a league whose season is over (state offseason) still runs once its hold has cleared.
  const off = await seed(d, "offseason", { mode: "continual", postDropDays: 2 });
  await submitWaiverClaim(d, { leagueId: off.league.id, franchiseId: off.B.id, playerId: "h1", bid: 0, processAfterMs: t0 - 60_000 });
  // A queued next-day add in a league rolled into predraft for next season runs at the day boundary.
  const pre = await seed(d, "predraft", { mode: "continual", postDropDays: 0 });
  await submitWaiverClaim(d, { leagueId: pre.league.id, franchiseId: pre.A.id, playerId: "h2", bid: 0, processAfterMs: t0 - 60_000, note: INSTANT_NOTE });
  // A league still drafting is left alone.
  const drafting = await seed(d, "drafting", { mode: "continual", postDropDays: 2 });
  await submitWaiverClaim(d, { leagueId: drafting.league.id, franchiseId: drafting.B.id, playerId: "h3", bid: 0, processAfterMs: t0 - 60_000 });

  const run = await runDueWaivers(d, t0 + DAY);
  assert.equal(run.awarded, 2, JSON.stringify(run));
  assert.equal((await rostered(off.league.id, "h1"))?.franchiseId, off.B.id, "offseason claim awarded");
  assert.equal((await rostered(pre.league.id, "h2"))?.franchiseId, pre.A.id, "predraft queued add ran");
  assert.equal(await rostered(drafting.league.id, "h3"), null, "drafting league untouched");
  const [still] = await d.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, drafting.league.id));
  assert.equal(still.status, "pending");
  await client.close?.();
});
