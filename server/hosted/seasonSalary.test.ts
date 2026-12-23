/**
 * Salary Stays All Season (keepers.salarySource.keepSeasonSalary, Dec 5 2026, Fantrax's rule): a player dropped and
 * picked up again in the same season keeps the salary he had, in a cap league (his contract) and in a keeper league with
 * no cap (his last price on the keeper ledger); a player nobody held this season takes the pickup salary; a new season
 * starts fresh; and with the switch off every pickup signs exactly as before.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedContracts, hostedRosters } from "../../shared/models/hostedRosters";
import { addPlayer, dropPlayer } from "./rosterEngine";
import { submitWaiverClaim, processWaivers } from "./transactionEngine";
import { keeperFactsFor, keeperPricesFor, readLedger } from "./keeperLedger";
import { resetSchemaProbe } from "./schemaProbe";

const SEASON = 2027;
let uniq = 41200;

/** A salary keeper league: a $200 cap (or none), Pickup Salary a set $5, the switch as given. */
function settings(o: { cap?: boolean; stays?: boolean; pickup?: "flat" | "faab"; ledger?: Record<string, any> } = {}) {
  return {
    faab: { budget: 100 },
    keepers: {
      count: 3, costType: "salary", raisePct: 10,
      ...(o.cap === false ? {} : { salaryCap: { enabled: true, amount: 200, dropPct: 0 } }),
      salarySource: { pickup: o.pickup ?? "flat", pickupSalary: 5, ...(o.stays ? { keepSeasonSalary: true } : {}) },
    },
    ...(o.ledger ? { keeperLedger: o.ledger } : {}),
  };
}

async function seed(db: any, s: any, teams = 3) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Season Salary", leagueType: "keeper", commissionerUserId: "c", teamCount: teams, seasonYear: SEASON, inviteCode: `ss-${uniq++}`, state: "in_season", settings: s }).returning();
  const ids: string[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `ss-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  return { league, ids };
}

const salaryOf = async (db: any, leagueId: string, playerId: string) => {
  const [c] = await db.select().from(hostedContracts).where(and(eq(hostedContracts.leagueId, leagueId), eq(hostedContracts.playerId, playerId)));
  return c ? Number(c.salary) : null;
};
const fresh = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const rowsOf = (db: any, id: string) => db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, id));
/** A player's keeper price base (his salary this season) in a league without a cap. */
const lastPrice = async (db: any, leagueId: string, playerId: string) => {
  const lg = await fresh(db, leagueId);
  return (await keeperPricesFor(db, lg, await rowsOf(db, leagueId))).get(playerId)!.base;
};
/** An entry the league's auction this season wrote: his winning bid. */
const AUCTION = (price: number, season = SEASON) => ({ via: "draft", round: 1, season, kept: 0, keptTotal: 0, lockedRound: null, at: `${season}-03-20T00:00:00Z`, source: "draft", price });

for (const store of ["jsonb", "table"] as const) {
  test(`cap league (${store}): a player dropped and picked up again this season keeps his salary, through every pickup after`, async () => {
    const { db } = await createTestDb({ keeperLedger: store === "table" });
    const d: any = db;
    const { league, ids: [A, B, C] } = await seed(d, settings({ stays: true }));
    await addPlayer(d, league.id, A, "star", { salary: 30, season: SEASON, via: "draft" });
    await dropPlayer(d, league.id, A, "star", SEASON);
    await addPlayer(d, league.id, B, "star", { season: SEASON });
    assert.equal(await salaryOf(d, league.id, "star"), 30, "his auction price, not the $5 pickup salary");
    await dropPlayer(d, league.id, B, "star", SEASON);
    await addPlayer(d, league.id, C, "star", { season: SEASON });
    assert.equal(await salaryOf(d, league.id, "star"), 30, "the third team takes the same salary");
    // Nobody held him this season: the pickup salary, and that salary stays with him once he has it.
    await addPlayer(d, league.id, A, "fresh", { season: SEASON });
    assert.equal(await salaryOf(d, league.id, "fresh"), 5);
    await dropPlayer(d, league.id, A, "fresh", SEASON);
    await addPlayer(d, league.id, B, "fresh", { season: SEASON });
    assert.equal(await salaryOf(d, league.id, "fresh"), 5);
    // The seasons kept in a row start again, as with the switch off.
    const facts = await keeperFactsFor(d, await fresh(d, league.id), (await rowsOf(d, league.id)).filter((r: any) => r.playerId === "star"));
    assert.equal(facts.get("star")!.kept, 0);
  });
}

test("cap league: a commissioner's salary edit is the salary that stays; a waiver award carries it too", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A, B] } = await seed(d, settings({ stays: true, pickup: "faab" }));
  await addPlayer(d, league.id, A, "ace", { salary: 22, season: SEASON, via: "draft" });
  await d.update(hostedContracts).set({ salary: "26" }).where(and(eq(hostedContracts.leagueId, league.id), eq(hostedContracts.playerId, "ace")));
  await dropPlayer(d, league.id, A, "ace", SEASON);
  const now = Date.now();
  await submitWaiverClaim(d, { leagueId: league.id, franchiseId: B, playerId: "ace", bid: 3, processAfterMs: now });
  const r = await processWaivers(d, league.id, [B], now + 1);
  assert.equal(r.awarded.length, 1);
  assert.equal(await salaryOf(d, league.id, "ace"), 26, "not the $3 bid");
});

test("cap league: a salary from last season does not carry to a player who ended it unowned", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [, B] } = await seed(d, settings({ stays: true, ledger: { old: AUCTION(40, SEASON - 1) } }));
  await addPlayer(d, league.id, B, "old", { season: SEASON });
  assert.equal(await salaryOf(d, league.id, "old"), 5);
});

test("cap league, switch off: a re-add signs at the pickup salary and no entry is written for a new pickup, as before", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A, B] } = await seed(d, settings());
  await addPlayer(d, league.id, A, "star", { salary: 30, season: SEASON, via: "draft" });
  await dropPlayer(d, league.id, A, "star", SEASON);
  await addPlayer(d, league.id, B, "star", { season: SEASON });
  assert.equal(await salaryOf(d, league.id, "star"), 5);
  await addPlayer(d, league.id, B, "fresh", { season: SEASON });
  assert.equal(await salaryOf(d, league.id, "fresh"), 5);
  assert.deepEqual(Object.keys(readLedger((await fresh(d, league.id)).settings)), [], "the drop and the pickups wrote nothing");
});

for (const store of ["jsonb", "table"] as const) {
  test(`no cap (${store}): a re-added player keeps his auction price as his salary and keeper price basis`, async () => {
    const { db } = await createTestDb({ keeperLedger: store === "table" });
    const d: any = db;
    const { league, ids: [A, B, C] } = await seed(d, settings({ cap: false, stays: true, pickup: "faab", ledger: { star: AUCTION(25) } }));
    await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: A, playerId: "star", slot: "bench", acquiredVia: "draft", acquiredAt: new Date(`${SEASON}-03-20T00:00:00Z`) });
    await dropPlayer(d, league.id, A, "star", SEASON);
    await addPlayer(d, league.id, B, "star", { season: SEASON, bid: 2 });
    assert.equal(await lastPrice(d, league.id, "star"), 25, "his auction price, not the $2 bid");
    // A pickup nobody held this season: his bid, which then stays with him.
    await addPlayer(d, league.id, B, "x", { season: SEASON, bid: 12 });
    assert.equal(await lastPrice(d, league.id, "x"), 12);
    await dropPlayer(d, league.id, B, "x", SEASON);
    await addPlayer(d, league.id, C, "x", { season: SEASON, bid: 2 });
    assert.equal(await lastPrice(d, league.id, "x"), 12);
  });
}

test("no cap: A Set Salary prices a pickup only while the switch is on; off, every pickup prices as before", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const on = await seed(d, settings({ cap: false, stays: true }));
  await addPlayer(d, on.league.id, on.ids[0], "p", { season: SEASON });
  assert.equal(await lastPrice(d, on.league.id, "p"), 5, "players nobody bought start at the $5 pickup salary");
  const off = await seed(d, settings({ cap: false, ledger: { star: AUCTION(25) } }));
  await d.insert(hostedRosters).values({ leagueId: off.league.id, franchiseId: off.ids[0], playerId: "star", slot: "bench", acquiredVia: "draft", acquiredAt: new Date(`${SEASON}-03-20T00:00:00Z`) });
  await dropPlayer(d, off.league.id, off.ids[0], "star", SEASON);
  await addPlayer(d, off.league.id, off.ids[1], "star", { season: SEASON });
  await addPlayer(d, off.league.id, off.ids[1], "p", { season: SEASON });
  assert.equal(await lastPrice(d, off.league.id, "star"), 1, "the minimum, as before");
  assert.equal(await lastPrice(d, off.league.id, "p"), 1, "the saved set salary is not read without the switch");
});
