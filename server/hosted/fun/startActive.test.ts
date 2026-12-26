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
  // Bench everyone by hand so the only OF seat is open for a fill (RS-06: a Dodger automatic seating already showed in it
  // would be no change). The Dodgers play again Friday.
  for (const id of [ids.idle, ids.other, ids.playing]) await db.update(hostedRosters).set({ slot: "BN" }).where(eq(hostedRosters.playerId, id));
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
    await startActivePlayers(db, league, f.id, DAY, MORNING);
    // RS-06: automatic seating already showed one of them in the seat, so the answer names no change; the seat it keeps is read from the rows.
    const slots = await slotsOf(db, league.id, f.id);
    return (["a", "z"] as const).filter((k) => slots[ids[k]] === "OF").map((k) => [k, "OF"]);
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
  const after = await slotsOf(db, league.id, f.id);
  // RS-06: automatic seating already showed him in the open spot, so it is kept, not reported as new.
  assert.deepEqual([r.seated, after[ids.playing]], [[], "OF"], "the bench bat with a game holds the open spot");
  assert.deepEqual([after[hurt[0]], after[hurt[1]]], ["il", "il"], "both stay parked");
});

test("RS-01: start active never seats a bench player on the injured list, and auto-start benches an injured starter for a healthy one", async () => {
  const { db, client } = await createTestDb();
  const { league, f, ids } = await seed(db, client);
  // A hurt Dodger sits on the bench, unparked; his club plays tonight, but he cannot.
  // Its id sorts first, so seat order alone would pick him.
  const hurt = `a-${ids.playing}`;
  await client.exec(`INSERT INTO players (id, name, team, positions, injury_status) VALUES ('${hurt}','Hurt Bat','LAD','{OF}','10-Day IL')`);
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: f.id, playerId: hurt, slot: "BN", acquiredVia: "draft" });
  // The OF spot opens: only the hurt Dodger and the healthy one have a game.
  await db.delete(hostedRosters).where(eq(hostedRosters.playerId, ids.idle));
  // Benched by hand (every lineup move pins the bench so), so nobody fills the spot by automatic seating.
  for (const id of [ids.other, ids.playing]) await db.update(hostedRosters).set({ slot: "BN" }).where(eq(hostedRosters.playerId, id));
  const r = await startActivePlayers(db, league, f.id, DAY, MORNING);
  assert.deepEqual(r.seated.map((s) => s.playerId), [ids.playing], "the healthy bench bat takes the spot, never the injured one");

  // Auto-start: the injured Dodger starts at OF; the healthy Dodger on the bench takes his seat.
  const second = await seed(db, client);
  const hurt2 = `${second.ids.playing}-hurt`;
  await client.exec(`INSERT INTO players (id, name, team, positions, injury_status) VALUES ('${hurt2}','Hurt Starter','LAD','{OF}','60-Day IL')`);
  await db.delete(hostedRosters).where(eq(hostedRosters.playerId, second.ids.idle));
  await db.insert(hostedRosters).values({ leagueId: second.league.id, franchiseId: second.f.id, playerId: hurt2, slot: "OF", acquiredVia: "draft" });
  const auto = await startActivePlayers(db, second.league, second.f.id, DAY, MORNING, { swapIdle: true });
  assert.deepEqual(auto.seated.map((s) => [s.playerId, s.slot]), [[second.ids.playing, "OF"]]);
  assert.deepEqual(auto.benched?.map((b) => b.playerId), [hurt2]);
});

test("RS-02: start active never benches a player the lineup shows starting with a game, to seat an idle one", async () => {
  const { db, client } = await createTestDb();
  resetSchemaProbe();
  const tag = uniq++;
  const [league] = await db.insert(hostedLeagues).values({
    name: "Shown League", commissionerUserId: "c", teamCount: 1, kind: "dynasty", seasonYear: 2027, inviteCode: `shown-${tag}`, state: "in_season",
    settings: { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: { OF: 2, BN: 2 } }, rules: { lineups: { cadence: "daily", lock: "first_pitch" } } },
  }).returning();
  const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Shown", userId: "u1", claimToken: `shown-ct-${tag}`, draftPosition: 1 }).returning();
  // Straight off the draft every row sits on the bench by automatic seating; the two Dodgers sort first, so they show starting.
  const ids = { a: `sh-${tag}-a`, b: `sh-${tag}-b`, idle: `sh-${tag}-z` };
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('${ids.a}','Dodger A','LAD','{OF}'), ('${ids.b}','Dodger B','LAD','{OF}'), ('${ids.idle}','Idle Brewer','MIL','{OF}')`);
  for (const id of [ids.a, ids.b, ids.idle]) await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: f.id, playerId: id, slot: "bench", acquiredVia: "draft" });
  await db.insert(hostedDaySchedule).values({ gamePk: 920000 + tag, gameDate: DAY, homeTeamId: 119, awayTeamId: 121, startUtc: new Date(`${DAY}T23:10:00Z`) }).onConflictDoNothing();
  await startActivePlayers(db, league, f.id, DAY, MORNING);
  const after = await slotsOf(db, league.id, f.id);
  assert.deepEqual([after[ids.a], after[ids.b]].map((s) => ["bench", "BN"].includes(String(s)) ? "bench" : "OF"), ["OF", "OF"], "both Dodgers still start");
  assert.ok(["bench", "BN"].includes(String(after[ids.idle])), `the idle Brewer stays on the bench, stored as ${after[ids.idle]}`);
});

test("RS-06: start active reports only real changes: a bench player automatic seating already shows starting is not newly started", async () => {
  const { db, client } = await createTestDb();
  const { league, f, ids } = await seed(db, client);
  // The OF starter leaves; automatic seating already shows the Dodger (stored on the bench) in the open spot.
  await db.delete(hostedRosters).where(eq(hostedRosters.playerId, ids.idle));
  const r = await startActivePlayers(db, league, f.id, DAY, MORNING);
  assert.deepEqual(r.seated, [], "nothing changed on the lineup the manager sees");
  assert.equal((await slotsOf(db, league.id, f.id))[ids.playing], "OF", "his seat is kept as shown");
  // Benched by hand, he is a real change: the fill seats him and says so.
  await db.update(hostedRosters).set({ slot: "BN" }).where(eq(hostedRosters.playerId, ids.playing));
  const again = await startActivePlayers(db, league, f.id, DAY, MORNING);
  assert.deepEqual(again.seated.map((s) => [s.playerId, s.slot]), [[ids.playing, "OF"]]);
});
