import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { resetSchemaProbe } from "../schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { hostedDaySchedule } from "../../../shared/models/hostedFun";
import { hostedMatchups } from "../../../shared/models/hostedMatchups";
import { currentRows } from "../dayLineups";
import { startActivePlayers, runAutoStart, autoStartOn, validateAutoStart } from "./startActive";

const DAY = "2027-06-02";
const MORNING = Date.parse(`${DAY}T13:00:00Z`); // 9 AM Eastern
const EARLY = Date.parse(`${DAY}T08:00:00Z`); // 4 AM Eastern
let uniq = 1;

async function seed(db: any, client: any, autoStart?: any) {
  resetSchemaProbe();
  const tag = uniq++;
  const [league] = await db.insert(hostedLeagues).values({
    name: "Auto League", commissionerUserId: "c", teamCount: 1, kind: "dynasty", seasonYear: 2027, inviteCode: `auto-${tag}`, state: "in_season",
    settings: { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: { OF: 1, BN: 2 } }, rules: { lineups: { cadence: "daily", lock: "first_pitch" } }, ...(autoStart ? { autoStart } : {}) },
  }).returning();
  const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Starters", userId: "u1", claimToken: `auto-ct-${tag}`, draftPosition: 1 }).returning();
  const ids = { idle: `as-${tag}-nyy`, playing: `as-${tag}-lad`, other: `as-${tag}-mil` };
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('${ids.idle}','Idle Starter','NYY','{OF}'), ('${ids.playing}','Bench Bat','LAD','{OF}'), ('${ids.other}','Other Bench','MIL','{OF}')`);
  for (const [playerId, slot] of [[ids.idle, "OF"], [ids.playing, "bench"], [ids.other, "bench"]]) {
    await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: f.id, playerId, slot, acquiredVia: "draft" });
  }
  // Only the Dodgers play today, at night; the Yankees and Brewers are off.
  await db.insert(hostedDaySchedule).values({ gamePk: 900000 + tag, gameDate: DAY, homeTeamId: 119, awayTeamId: 121, startUtc: new Date(`${DAY}T23:10:00Z`) }).onConflictDoNothing();
  return { league, f, ids };
}

const slotsOf = async (db: any, leagueId: string, fid: string) => Object.fromEntries((await currentRows(db, leagueId, fid)).map((r) => [r.playerId, r.slot]));

test("auto-start preference: a team's own choice wins over the league default; the section validates", () => {
  assert.equal(autoStartOn({}, "t1"), false);
  assert.equal(autoStartOn({ autoStart: { default: true } }, "t1"), true);
  assert.equal(autoStartOn({ autoStart: { default: true, t1: false } }, "t1"), false);
  assert.equal(autoStartOn({ autoStart: { t1: true } }, "t1"), true);
  assert.equal(validateAutoStart({ default: true, t1: false }), null);
  assert.match(validateAutoStart({ t1: "yes" }) ?? "", /true or false/);
});

test("start active with no open spot changes nothing; with swapIdle the starter without a game sits for the bench player with one", async () => {
  const { db, client } = await createTestDb();
  const { league, f, ids } = await seed(db, client);
  const plain = await startActivePlayers(db, league, f.id, DAY, MORNING);
  assert.equal(plain.seated.length, 0);
  const r = await startActivePlayers(db, league, f.id, DAY, MORNING, { swapIdle: true });
  assert.deepEqual(r.seated.map((s) => [s.playerId, s.slot]), [[ids.playing, "OF"]]);
  assert.deepEqual(r.benched?.map((b) => b.playerId), [ids.idle]);
  const after = await slotsOf(db, league.id, f.id);
  assert.equal(after[ids.playing], "OF");
  assert.ok(["bench", "BN"].includes(String(after[ids.idle])), `the idle starter sits, stored as ${after[ids.idle]}`);
  assert.ok(["bench", "BN"].includes(String(after[ids.other])));
});

test("runAutoStart: opted-in teams only, from 6 AM Eastern, once a day", async () => {
  const { db, client } = await createTestDb();
  const off = await seed(db, client);
  assert.deepEqual(await runAutoStart(db, off.league, MORNING), { teams: 0, ran: false });

  const { league, f, ids } = await seed(db, client, { default: false });
  const [fresh0]: any[] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  await db.update(hostedLeagues).set({ settings: { ...fresh0.settings, autoStart: { [f.id]: true } } }).where(eq(hostedLeagues.id, league.id));
  const [on] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual(await runAutoStart(db, on, EARLY), { teams: 0, ran: false });
  assert.deepEqual(await runAutoStart(db, on, MORNING), { teams: 1, ran: true });
  assert.equal((await slotsOf(db, league.id, f.id))[ids.playing], "OF");
  const [after] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal((after.settings as any).autoStart.ranOn, DAY);
  assert.deepEqual(await runAutoStart(db, after, MORNING + 3_600_000), { teams: 0, ran: false });
});

test("L5: start active on a day that is over refuses and writes nothing", async () => {
  const { db, client } = await createTestDb();
  const { league, f } = await seed(db, client);
  const before = await slotsOf(db, league.id, f.id);
  const next = Date.parse("2027-06-03T13:00:00Z"); // the morning after DAY
  const r = await startActivePlayers(db, league, f.id, DAY, next, { swapIdle: true });
  assert.deepEqual([r.seated.length, r.reason], [0, "past_day"]);
  assert.deepEqual(await slotsOf(db, league.id, f.id), before);
});

test("L4: start active follows the weekly lock: a locked week seats nobody, an open one seats the bench player with a game", async () => {
  const { db, client } = await createTestDb();
  const { league, f, ids } = await seed(db, client);
  const weekly = { ...league, settings: { ...(league.settings as any), rules: { lineups: { cadence: "weekly", lock: "first_pitch" } } } };
  await db.update(hostedLeagues).set({ settings: weekly.settings }).where(eq(hostedLeagues.id, league.id));
  await db.insert(hostedMatchups).values({ leagueId: league.id, week: 1, startsOn: DAY, endsOn: "2027-06-08", franchiseA: f.id, franchiseB: f.id, status: "scheduled", seasonYear: 2027 });
  // Bench the two players without a game by hand so the only OF seat is open for a fill. The Dodgers play again Friday.
  for (const id of [ids.idle, ids.other]) await db.update(hostedRosters).set({ slot: "BN" }).where(eq(hostedRosters.playerId, id));
  await db.insert(hostedDaySchedule).values({ gamePk: 990001, gameDate: "2027-06-04", homeTeamId: 119, awayTeamId: 121, startUtc: new Date("2027-06-04T23:10:00Z") }).onConflictDoNothing();
  // After the week's first pitch (23:10Z on DAY) the week is locked: nothing moves, a day ahead in it included.
  const late = Date.parse(`${DAY}T23:30:00Z`);
  assert.equal((await startActivePlayers(db, weekly, f.id, DAY, late)).seated.length, 0);
  assert.equal((await startActivePlayers(db, weekly, f.id, "2027-06-04", late)).seated.length, 0, "a day ahead in a locked week is locked too");
  // The same day ahead in a daily league is open (the per-player lock only runs today), so it plans the seat.
  assert.equal((await startActivePlayers(db, league, f.id, "2027-06-04", late)).seated.length, 1);
  // Before the first pitch the week is open.
  const r = await startActivePlayers(db, weekly, f.id, DAY, MORNING);
  assert.deepEqual(r.seated.map((s) => [s.playerId, s.slot]), [[ids.playing, "OF"]]);
});

test("F10: two equally fitting bench players, the open seat goes to the same one whatever order the rows are stored in", async () => {
  const seatedFor = async (insertOrder: ("a" | "z")[]) => {
    const { db, client } = await createTestDb();
    resetSchemaProbe();
    const tag = uniq++;
    const [league] = await db.insert(hostedLeagues).values({
      name: "Order League", commissionerUserId: "c", teamCount: 1, kind: "dynasty", seasonYear: 2027, inviteCode: `order-${tag}`, state: "in_season",
      settings: { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: { OF: 1, BN: 2 } }, rules: { lineups: { cadence: "daily", lock: "first_pitch" } } },
    }).returning();
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Order", userId: "u1", claimToken: `order-ct-${tag}`, draftPosition: 1 }).returning();
    const ids = { a: `ord-${tag}-a`, z: `ord-${tag}-z` };
    await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('${ids.a}','First Bat','LAD','{OF}'), ('${ids.z}','Last Bat','LAD','{OF}')`);
    // Rows come back in the order they were stored, which is what made league 1 unrepeatable.
    for (const k of insertOrder) await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: f.id, playerId: ids[k], slot: "bench", acquiredVia: "draft" });
    await db.insert(hostedDaySchedule).values({ gamePk: 910000 + tag, gameDate: DAY, homeTeamId: 119, awayTeamId: 121, startUtc: new Date(`${DAY}T23:10:00Z`) }).onConflictDoNothing();
    assert.deepEqual((await currentRows(db, league.id, f.id)).map((r) => r.playerId), [ids.a, ids.z], "currentRows reads in seat order");
    const r = await startActivePlayers(db, league, f.id, DAY, MORNING);
    return r.seated.map((s) => [s.playerId === ids.a ? "a" : "z", s.slot]);
  };
  assert.deepEqual(await seatedFor(["z", "a"]), [["a", "OF"]]);
  assert.deepEqual(await seatedFor(["a", "z"]), [["a", "OF"]]);
});

test("LU11: the morning auto-start never pulls a player parked past a cut IL spot onto the active roster", async () => {
  const { db, client } = await createTestDb();
  const { league, f, ids } = await seed(db, client);
  // The commissioner cut IL from 2 spots to 1; two injured Dodgers stay parked. The OF spot opens when its starter leaves.
  await db.update(hostedLeagues).set({ settings: { ...league.settings, roster: { slots: { OF: 1, BN: 2, IL: 1 } } } }).where(eq(hostedLeagues.id, league.id));
  const hurt = [`${ids.playing}-h1`, `${ids.playing}-h2`];
  await client.exec(`INSERT INTO players (id, name, team, positions, injury_status) VALUES ('${hurt[0]}','Hurt One','LAD','{OF}','10-Day IL'), ('${hurt[1]}','Hurt Two','LAD','{OF}','10-Day IL')`);
  for (const playerId of hurt) await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: f.id, playerId, slot: "il", acquiredVia: "draft" });
  await db.delete(hostedRosters).where(eq(hostedRosters.playerId, ids.idle));
  const [fresh] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const r = await startActivePlayers(db, fresh, f.id, DAY, MORNING, { swapIdle: true });
  assert.deepEqual(r.seated.map((s) => s.playerId), [ids.playing], "the bench bat with a game takes the open spot");
  const after = await slotsOf(db, league.id, f.id);
  assert.deepEqual([after[hurt[0]], after[hurt[1]]], ["il", "il"], "both stay parked");
});
