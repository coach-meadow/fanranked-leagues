/**
 * Off-Season Mode and Season Mode on the server: in the off-season the reserve spot rule and
 * the legality sweep stand down, free agent adds and claims are closed unless the commissioner opens them, and
 * trades stay open. The commissioner switch and the schedule facts that hold Season Mode through the playoffs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { assertReserveSpotsClear, reserveNotice, sweepLeague } from "./legality";
import { addPlayer } from "./rosterEngine";
import { proposeTrade, submitWaiverClaim } from "./transactionEngine";
import { acceptAndSettle } from "./testTrades";
import { seasonModeFor, setSeasonMode } from "./seasonMode";
import { resetSchemaProbe } from "./schemaProbe";
import { runWithClock } from "../lib/clock";

// Jul 15 2027 noon ET is in season; Oct 15 2027 is past the default Season Ends.
const IN_SEASON = Date.UTC(2027, 6, 15, 16, 0, 0);
const OFF_SEASON = Date.UTC(2027, 9, 15, 16, 0, 0);
let uniq = 7100;

/** Team 1 has "Healthy Guy" parked on the IL (no grace), the reserve spot rule's default Block Moves case. */
async function seed(season: any = null) {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  const tag = uniq++;
  const [league] = await d.insert(hostedLeagues).values({
    name: "Season Mode", commissionerUserId: "commish", teamCount: 2, kind: "dynasty", seasonYear: 2027, inviteCode: `sm-${tag}`, state: "in_season",
    settings: { faab: { budget: 100 }, roster: { slots: { OF: 2, BN: 2, IL: 1 } }, rules: { roster: { il: { graceDays: 0 } } }, playoffs: { teams: 4 }, ...(season ? { season } : {}) },
  }).returning();
  const fs: any[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: `S${i + 1}`, userId: `su${i + 1}`, claimToken: `sm-ct-${tag}-${i}`, draftPosition: i + 1 }).returning();
    fs.push(f);
  }
  const p = (id: string) => `${id}-${tag}`;
  await client.exec("INSERT INTO players (id, name, team, positions, is_prospect, level, age, injury_status) VALUES "
    + `('${p("hl")}','Healthy Guy','NYY','{OF}',false,NULL,28,NULL), ('${p("o1")}','One','SEA','{OF}',false,NULL,28,NULL), ('${p("o2")}','Two','SEA','{OF}',false,NULL,28,NULL), `
    + `('${p("fa")}','Free Agent','TEX','{OF}',false,NULL,28,NULL), ('${p("t1")}','Theirs','TEX','{OF}',false,NULL,28,NULL)`);
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: fs[0].id, playerId: p("o1"), slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: fs[0].id, playerId: p("o2"), slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: fs[0].id, playerId: p("hl"), slot: "il", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: fs[1].id, playerId: p("t1"), slot: "bench", acquiredVia: "draft" },
  ]);
  return { db: d, league, fs, p };
}

const reload = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];

test("in season the reserve spot rule still blocks (control)", async () => {
  const { db, league, fs } = await seed();
  assert.equal((await seasonModeFor(db, league, IN_SEASON))!.mode, "season");
  await assert.rejects(assertReserveSpotsClear(db, league, fs[0].id, IN_SEASON), (e: any) => e.code === "reserve_spot");
});

test("off-season: no reserve warnings, no sweep issues, no blocks", async () => {
  const { db, league, fs } = await seed();
  const info = (await seasonModeFor(db, league, OFF_SEASON))!;
  assert.equal(info.mode, "offseason");
  assert.deepEqual(await reserveNotice(db, league, fs[0].id, OFF_SEASON), []);
  assert.deepEqual(await sweepLeague(db, league, OFF_SEASON), []);
  await assertReserveSpotsClear(db, league, fs[0].id, OFF_SEASON);
});

test("off-season: free agent adds and claims are closed by default; the commissioner still adds", async () => {
  const { db, league, fs, p } = await seed();
  const closed = (e: any) => e.code === "offseason_adds_closed" && /closed in the offseason/.test(e.message);
  await assert.rejects(runWithClock(OFF_SEASON, () => addPlayer(db, league.id, fs[1].id, p("fa"), { season: 2027, via: "free_agent" })), closed);
  await assert.rejects(submitWaiverClaim(db, { leagueId: league.id, franchiseId: fs[1].id, playerId: p("fa"), bid: 1, processAfterMs: OFF_SEASON + 3_600_000 }), closed);
  await addPlayer(db, league.id, fs[1].id, p("fa"), { season: 2027, via: "free_agent", byCommissioner: true, actorUserId: "commish" });
});

test("off-season: the commissioner can open adds", async () => {
  const { db, league, fs, p } = await seed({ offseasonAdds: true });
  const info = (await seasonModeFor(db, league, OFF_SEASON))!;
  assert.equal(info.addsOpen, true);
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fs[1].id, playerId: p("fa"), bid: 1, processAfterMs: OFF_SEASON + 3_600_000 });
});

test("off-season: trades are open, and the blocked team can trade", async () => {
  const { db, league, fs, p } = await seed();
  const assets = [{ from: fs[1].id, to: fs[0].id, kind: "player", playerId: p("t1") }, { from: fs[0].id, to: fs[1].id, kind: "player", playerId: p("o1") }];
  const offer = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fs[1].id, nowMs: OFF_SEASON, assets } as any);
  await acceptAndSettle(db, offer.id, fs[0].id, OFF_SEASON);
});

test("off-season: a deal that leaves a team over the roster limit lands; in season it does not", async () => {
  for (const [nowMs, lands] of [[OFF_SEASON, true], [IN_SEASON, false]] as const) {
    const { db, league, fs, p } = await seed();
    // Team 2 fills its four active spots (OF 2, BN 2), so one more player puts it over.
    const fill = ["x1", "x2", "x3"].map((x) => p(x));
    await db.execute(sql.raw(`INSERT INTO players (id, name, team, positions, is_prospect, level, age, injury_status) VALUES ${fill.map((id) => `('${id}','Filler','TEX','{OF}',false,NULL,28,NULL)`).join(", ")}`));
    await db.insert(hostedRosters).values(fill.map((id) => ({ leagueId: league.id, franchiseId: fs[1].id, playerId: id, slot: "bench", acquiredVia: "draft" })));
    // Team 1 drops its healthy IL player first, so the reserve spot rule is not what refuses the deal in season.
    await db.delete(hostedRosters).where(eq(hostedRosters.playerId, p("hl")));
    const assets = [{ from: fs[0].id, to: fs[1].id, kind: "player", playerId: p("o1") }];
    const run = async () => { const offer = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fs[0].id, nowMs, assets, byCommissioner: true } as any); await acceptAndSettle(db, offer.id, fs[1].id, nowMs); };
    if (lands) await run();
    else await assert.rejects(run(), (e: any) => e.code === "full" && /over the limit of \d+/.test(e.message));
  }
});

test("off-season: a commissioner who closes trades closes them", async () => {
  const { db, league, fs, p } = await seed({ offseasonTrades: false });
  const assets = [{ from: fs[1].id, to: fs[0].id, kind: "player", playerId: p("t1") }, { from: fs[0].id, to: fs[1].id, kind: "player", playerId: p("o1") }];
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fs[1].id, nowMs: OFF_SEASON, assets } as any), (e: any) => e.code === "trade_closed" && /offseason/.test(e.message));
});

test("an unscored playoff week holds Season Mode past Season Ends", async () => {
  const { db, league, fs } = await seed();
  await db.insert(hostedMatchups).values({ leagueId: league.id, week: 27, franchiseA: fs[0].id, franchiseB: fs[1].id, startsOn: "2027-10-11", endsOn: "2027-10-17", status: "scheduled", playoffRound: 3, seasonYear: 2027 });
  const info = (await seasonModeFor(db, league, OFF_SEASON))!;
  assert.equal(info.mode, "season");
  assert.equal(info.finalDay, "2027-10-17");
  await assert.rejects(assertReserveSpotsClear(db, league, fs[0].id, OFF_SEASON), (e: any) => e.code === "reserve_spot");
});

test("commissioner switch: Off-Season Mode refused mid-season, allowed after the regular season, and back to the calendar", async () => {
  const { db, league } = await seed();
  await assert.rejects(setSeasonMode(db, league, "offseason", "commish", IN_SEASON), (e: any) => e.code === "bad_state");
  // Playoffs Start defaults to Sep 1: Sep 10 is past the regular season but before Season Ends.
  const sep10 = Date.UTC(2027, 8, 10, 16, 0, 0);
  assert.equal((await seasonModeFor(db, league, sep10))!.mode, "season");
  const off = await setSeasonMode(db, league, "offseason", "commish", sep10);
  assert.equal(off.mode, "offseason");
  assert.equal(off.manual, true);
  assert.equal((await reload(db, league.id)).settings.season.manual.mode, "offseason");
  const auto = await setSeasonMode(db, league, "auto", "commish", sep10);
  assert.equal(auto.mode, "season");
  assert.equal((await reload(db, league.id)).settings.season.manual, undefined);
});
