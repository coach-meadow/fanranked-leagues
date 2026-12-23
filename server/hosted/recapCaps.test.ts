/**With a starts cap on, the matchup's box score adds up to the score. A start
 * past the cap scores nothing, so it comes off the player's row and the Pitchers subtotal, and the row says it did not
 * count; the side's line says how many starts counted.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { generateSchedule, scoreWeek, resetDayTotalsCache, matchupCapLeftOut } from "./seasonEngine";
import { matchupRecap } from "./recap";
import { appendStatEvents } from "./scoring/ledger";
import { addPlayer } from "./rosterEngine";
import { resetSchemaProbe } from "./schemaProbe";
import { capLeftOutNote, capPitching } from "../../shared/hosted/rules";
import { lessLeftOut, lessLines } from "../../shared/hosted/pointsMatchup";

const SEASON = 2027;

async function seedCapLeague(db: any, rules: any) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Cap League", commissionerUserId: "commish", teamCount: 2, seasonYear: SEASON, inviteCode: "rc-sav1", state: "in_season",
    settings: { scoring: { format: "h2h_points", weights: { ER: -2, GS: 1, OUTS: 1 } }, rules },
  }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `C${i + 1}`, userId: `u${i + 1}`, claimToken: `rc-ct-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  await addPlayer(db, league.id, ids[0], "rc-a", { season: SEASON });
  await addPlayer(db, league.id, ids[1], "rc-b", { season: SEASON });
  return { league, ids };
}

const start = (p: string, gamePk: number, day: string, er: number, outs: number) => [
  { sourceEventKey: `${gamePk}:${p}:GS`, gameDate: day, gamePk, playerId: p, stat: "GS", value: 1 },
  { sourceEventKey: `${gamePk}:${p}:ER`, gameDate: day, gamePk, playerId: p, stat: "ER", value: er },
  { sourceEventKey: `${gamePk}:${p}:OUTS`, gameDate: day, gamePk, playerId: p, stat: "OUTS", value: outs },
];

test("a start past the starts cap comes off the box score row and subtotal, and the row says it did not count", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db, client } = await createTestDb();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('rc-a','Cap Arm','NYY','{SP}'), ('rc-b','Cap Other','BOS','{SP}')`);
  const { league } = await seedCapLeague(db, { startsMax: 1 });
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" }]);
  // Two starts: the first counts (1 GS + 18 outs - 2 ER x 2 = 15), the second (1 + 15 - 0 = 16) is past the cap.
  await appendStatEvents(db, [...start("rc-a", 501, "2027-04-06", 2, 18), ...start("rc-a", 502, "2027-04-09", 0, 15)]);
  await scoreWeek(db, league.id, 1);
  const [m]: any[] = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
  assert.equal(m.result.a, 15, "the score counts the first start only");

  const left = await matchupCapLeftOut(db, league, m, [m.franchiseA]);
  assert.deepEqual(left?.leftOut.get(m.franchiseA)?.map((l) => [l.key, l.date, l.pitch]), [["rc-a", "2027-04-09", true]]);

  const rc: any = await matchupRecap(db, league, m.id, Date.parse("2027-04-20T16:00:00Z"));
  const row = rc.a.box.pitchers.find((p: any) => p.playerId === "rc-a");
  assert.equal(row.line.GS, 1, "one start on the row");
  assert.equal(row.line.OUTS, 18);
  assert.equal(row.pts, 15, "the row's points are the counted start's");
  assert.equal(rc.a.box.pitPts, 15, "the Pitchers subtotal adds up to the score");
  assert.equal(row.capNote, "Did not count: 1 start past the 1 start cap.");
  assert.equal(rc.a.box.capLine, "Counted: 1 of 1 start");
});

test("with no cap, the box score and its rows are as before", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db, client } = await createTestDb();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('rc-a','Cap Arm','NYY','{SP}'), ('rc-b','Cap Other','BOS','{SP}')`);
  const { league } = await seedCapLeague(db, {});
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" }]);
  await appendStatEvents(db, [...start("rc-a", 601, "2027-04-06", 2, 18), ...start("rc-a", 602, "2027-04-09", 0, 15)]);
  await scoreWeek(db, league.id, 1);
  const [m]: any[] = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
  assert.equal(await matchupCapLeftOut(db, league, m, [m.franchiseA]), null);
  const rc: any = await matchupRecap(db, league, m.id, Date.parse("2027-04-20T16:00:00Z"));
  const row = rc.a.box.pitchers.find((p: any) => p.playerId === "rc-a");
  assert.equal(row.line.GS, 2);
  assert.equal(row.capNote, null);
  assert.equal(rc.a.box.capLine, null);
  assert.equal(rc.a.box.pitPts, m.result.a);
});

test("the caps name what they left out; the box rows lose exactly those lines", () => {
  const lines: { date: string; key: string; line: Record<string, number> }[] = [
    { date: "2027-04-06", key: "x", line: { GS: 1, OUTS: 18 } },
    { date: "2027-04-07", key: "y", line: { GS: 1, OUTS: 12 } },
    { date: "2027-04-08", key: "x", line: { OUTS: 3 } },
  ];
  const out = capPitching(lines, { startsMax: 1, ipMax: 0 });
  assert.deepEqual(out.left.map((l) => l.key), ["y"], "the second start is left out; relief still counts");
  assert.deepEqual(capPitching(lines, { startsMax: 0, ipMax: 6 }).left.map((l) => l.date), ["2027-04-07", "2027-04-08"], "past the innings cap, that outing and every one after");

  const side = new Map<string, Record<string, number>>([["x", { GS: 2, OUTS: 21 }], ["y", { GS: 1 }]]);
  const r = lessLeftOut(side, [{ key: "x", line: { GS: 1, OUTS: 3 }, pitch: true }, { key: "x", line: { OUTS: 18 }, pitch: true }, { key: "z", line: { GS: 1 }, pitch: true }]);
  assert.deepEqual(r.side.get("x"), { GS: 1 }, "a stat that nets to 0 is dropped");
  assert.deepEqual(r.side.get("y"), { GS: 1 });
  assert.deepEqual(r.tally.get("x"), { starts: 1, outings: 1, games: 0 });
  assert.equal(r.tally.has("z"), false, "a player the side does not list is skipped");
  assert.deepEqual(lessLines({ H: 3, AB: 8 }, [{ H: 1, AB: 4 }]), { H: 2, AB: 4 });

  assert.equal(capLeftOutNote({ starts: 2, outings: 0, games: 0 }, { startsMax: 10 }), "Did not count: 2 starts past the 10 start cap.");
  assert.equal(capLeftOutNote({ starts: 0, outings: 1, games: 3 }, { startsMax: 0 }), "Did not count: 1 outing past the innings or appearances cap, 3 games past the games cap.");
  assert.equal(capLeftOutNote({ starts: 0, outings: 0, games: 0 }, { startsMax: 10 }), null);
});
