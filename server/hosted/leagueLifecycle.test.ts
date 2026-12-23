import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { setSeasonYear } from "./leagueLifecycle";
import { deleteLeague } from "./fun/commish";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 10070;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

test("season year edits while unstarted; delete wipes an unstarted league and refuses a started one", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const y = new Date().getFullYear();
  const [league] = await d.insert(hostedLeagues).values({ name: "Wrong Year", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: y + 1, inviteCode: `ll-${uniq++}`, state: "setup", settings: {} }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "A", userId: "c", claimToken: `ll-a-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "B", userId: null, claimToken: `ll-b-${uniq}`, draftPosition: 2 }]).returning();
  await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A.id, playerId: "p1", slot: "bench", acquiredVia: "commissioner" }, { leagueId: league.id, franchiseId: B.id, playerId: "p2", slot: "bench", acquiredVia: "commissioner" }]);
  await d.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: `${y}-09-03`, endsOn: `${y}-09-06`, status: "scheduled" });

  // Season year: commissioner only, sane range, audited.
  assert.equal(await code(setSeasonYear(d, league, y, "u2")), "forbidden");
  assert.equal(await code(setSeasonYear(d, league, y + 5, "c")), "bad_request");
  // Its one game is already dated in the new year, so the week keeps its dates and takes the new year.
  assert.deepEqual(await setSeasonYear(d, league, y, "c"), { seasonYear: y, changed: true, scheduleRebuilt: 1 });
  const [after] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(after.seasonYear, y);
  assert.deepEqual(await setSeasonYear(d, after, y, "c"), { seasonYear: y, changed: false });
  const audit = await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  assert.deepEqual(audit.map((a: any) => a.action), ["season_year_changed"]);

  // Delete: commissioner only, unstarted only, and everything under the league goes.
  assert.equal(await code(deleteLeague(d, after, "u2")), "forbidden");
  const started = { ...after, state: "in_season" };
  assert.equal(await code(deleteLeague(d, started, "c")), "locked");
  assert.equal(await code(setSeasonYear(d, started, y + 1, "c")), "bad_state");
  const gone = await deleteLeague(d, after, "c");
  assert.equal(gone.deleted, true);
  assert.equal((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id))).length, 0);
  assert.equal((await d.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id))).length, 0);
  assert.equal((await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).length, 0);
  assert.equal((await d.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id))).length, 0);
});

test("a dynasty league that rolled over reads predraft again but keeps its year and cannot be deleted", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const y = new Date().getFullYear();
  const [league] = await d.insert(hostedLeagues).values({ name: "Rolled", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: y + 1, inviteCode: `ll-${uniq++}`, state: "predraft", settings: {} }).returning();
  // The rollover's audited steps: in_season -> offseason -> predraft.
  await d.insert(hostedLeagueAudit).values([
    { leagueId: league.id, actorUserId: "c", action: "state_transition", payload: { from: "in_season", to: "offseason" } },
    { leagueId: league.id, actorUserId: "c", action: "state_transition", payload: { from: "offseason", to: "predraft" } },
  ]);
  assert.equal(await code(setSeasonYear(d, league, y, "c")), "bad_state");
  assert.equal(await code(deleteLeague(d, league, "c")), "locked");
  assert.equal((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id))).length, 1);
  // Sitting in the offseason counts too.
  assert.equal(await code(deleteLeague(d, { ...league, state: "offseason" }, "c")), "locked");
});

test("LS1: a season year change refuses while a draft exists and carries the plan's calendar and the schedule to the new year", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { hostedDrafts } = await import("../../shared/models/hostedLeagues");
  const { applySeasonPlan, DEFAULT_SEASON_PLAN } = await import("../../shared/hosted/seasonPlan");
  const { generateSchedule } = await import("./seasonEngine");
  const { planToday } = await import("./seasonPlan");
  const base = { scoring: { format: "h2h_categories" }, schedule: { plan: DEFAULT_SEASON_PLAN } };
  const planned: any = applySeasonPlan(base as any, 2027, { from: planToday(), teamCount: 4 });
  const settings = { ...base, ...planned.sections };
  const [league] = await d.insert(hostedLeagues).values({ name: "Year Move", kind: "dynasty", commissionerUserId: "c", teamCount: 4, seasonYear: 2027, inviteCode: `ll-${uniq++}`, state: "setup", settings }).returning();
  await d.insert(hostedFranchises).values(Array.from({ length: 4 }, (_, i) => ({ leagueId: league.id, name: `T${i + 1}`, userId: i === 0 ? "c" : null, claimToken: `ly-${uniq}-${i}`, draftPosition: i + 1 })));
  await generateSchedule(d, league.id, planned.plan.windows);

  // A draft holds the year: its pick rows and order were made for it.
  const [draft] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", rounds: 5, pickClockSeconds: 3600, draftOrder: [], poolFilter: { kind: "universe" } }).returning();
  assert.equal(await code(setSeasonYear(d, league, 2028, "c")), "locked");
  await d.delete(hostedDrafts).where(eq(hostedDrafts.id, draft.id));

  const out = await setSeasonYear(d, league, 2028, "c");
  assert.equal(out.changed, true);
  const [after] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const want: any = applySeasonPlan(base as any, 2028, { from: planToday(), teamCount: 4 });
  assert.equal(after.seasonYear, 2028);
  assert.deepEqual(PLAN_KEYS.map((k) => (after.settings as any).calendar[k]), PLAN_KEYS.map((k) => want.plan.calendar[k]), "the plan's dates are the new year's");
  const games = await d.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
  assert.ok(games.length > 0);
  assert.ok(games.every((g: any) => g.seasonYear === 2028 && String(g.startsOn).startsWith("2028-")), "the schedule is the new year's, stamped with it");
  assert.equal(out.scheduleRebuilt, want.plan.windows.length);
});

const PLAN_KEYS = ["openingDay", "tradeDeadline", "playoffsStart", "seasonEnd"];

test("LS1: a league without a plan drops its old-year key dates and moves its weeks by whole weeks", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { generateSchedule } = await import("./seasonEngine");
  const settings = { scoring: { format: "h2h_categories" }, calendar: { openingDay: "2027-03-26", tradeDeadline: "2027-07-30", keeperDeadline: "2027-03-01" } };
  const [league] = await d.insert(hostedLeagues).values({ name: "No Plan", kind: "dynasty", commissionerUserId: "c", teamCount: 4, seasonYear: 2027, inviteCode: `ll-${uniq++}`, state: "predraft", settings }).returning();
  await d.insert(hostedFranchises).values(Array.from({ length: 4 }, (_, i) => ({ leagueId: league.id, name: `T${i + 1}`, userId: null, claimToken: `ln-${uniq}-${i}`, draftPosition: i + 1 })));
  await generateSchedule(d, league.id, [{ week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" }, { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" }]);
  const out = await setSeasonYear(d, league, 2028, "c");
  assert.equal(out.scheduleRebuilt, 2);
  const [after] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual((after.settings as any).calendar, { keeperDeadline: "2027-03-01" }, "Opening Day and the deadline fall back to the new year's defaults");
  const games = await d.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
  assert.deepEqual(Array.from(new Set(games.map((g: any) => `${g.week}|${g.startsOn}|${g.endsOn}|${g.seasonYear}`))).sort(), ["1|2028-04-03|2028-04-09|2028", "2|2028-04-10|2028-04-16|2028"]);
});
