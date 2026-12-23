/**
 * SC8: "past weeks should stay with their old rules, unless there is a button to override and score
 * with the new rules". A finished week keeps the scoring rules it was finalized under; every later re-score (a stat
 * correction, the median or Head-to-Head Record switch, an exclusion edit) reads them, and Re-Score With Current Rules
 * replaces them with today's. A week finalized before rules were kept reads today's until it is next touched.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { generateSchedule, scoreWeek, rescoreWeek, h2hStandings, resetDayTotalsCache } from "./seasonEngine";
import { rescoreWeeksForDates, rescoreSeasonWithCurrentRules } from "./weekFinalize";
import { appendStatEvents } from "./scoring/ledger";
import { addPlayer } from "./rosterEngine";
import { updateLeagueSettings } from "./leagueSettings";
import { resetSchemaProbe } from "./schemaProbe";
import { captureWeekRules, weekRulesFor, withWeekRules, applyWeekRules, keptRulesChanged } from "../../shared/hosted/weekRules";

const SEASON = 2027;
let uniq = 9100;
const WEEKS = [{ week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" }, { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" }];

/** Two teams, one player each. Week 1: A hits 2 HR and steals 0, B hits 1 HR and steals 3. */
async function league2(db: any, scoring: any) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Kept Rules", commissionerUserId: "commish", teamCount: 2, seasonYear: SEASON, inviteCode: `wr-${uniq++}`, state: "in_season", settings: { scoring },
  }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `wr-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  const [pa, pb] = [`wr-a-${uniq}`, `wr-b-${uniq}`];
  await addPlayer(db, league.id, ids[0], pa, { season: SEASON });
  await addPlayer(db, league.id, ids[1], pb, { season: SEASON });
  await generateSchedule(db, league.id, WEEKS);
  await appendStatEvents(db, [
    { sourceEventKey: `${pa}:HR:1`, gameDate: "2027-04-06", playerId: pa, stat: "HR", value: 2 },
    { sourceEventKey: `${pb}:HR:1`, gameDate: "2027-04-06", playerId: pb, stat: "HR", value: 1 },
    { sourceEventKey: `${pb}:SB:1`, gameDate: "2027-04-06", playerId: pb, stat: "SB", value: 3 },
  ]);
  return { league, a: ids[0], b: ids[1], pa, pb };
}

const week1 = async (db: any, leagueId: string) => (await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, leagueId), eq(hostedMatchups.week, 1))))[0];
const settingsOf = async (db: any, leagueId: string) => ((await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, leagueId)))[0].settings as any);
const fresh = () => { resetSchemaProbe(); resetDayTotalsCache(); };

test("freezing: a category added after week 1 is final stays out of week 1's re-score for a stat correction", async () => {
  fresh();
  const { db } = await createTestDb();
  const { league, pb } = await league2(db, { format: "h2h_categories", categories: ["HR"] });
  await scoreWeek(db, league.id, 1);
  let r = (await week1(db, league.id)).result;
  assert.deepEqual([r.wins, r.losses, r.ties], [1, 0, 0], "A wins HR 2-1");
  assert.deepEqual(weekRulesFor(await settingsOf(db, league.id), SEASON, 1)?.scoring.categories, ["HR"], "finalizing keeps the week's rules");

  await updateLeagueSettings(db, league.id, { scoring: { categories: ["HR", "SB"] } } as any, "commish");
  // A stat correction: B's player gets two more home runs in week 1.
  await appendStatEvents(db, [{ sourceEventKey: `${pb}:HR:fix`, gameDate: "2027-04-07", playerId: pb, stat: "HR", value: 2 }]);
  const out = await rescoreWeeksForDates(db, ["2027-04-07"], { leagueId: league.id });
  assert.equal(out.length, 1, "the correction moves week 1");
  r = (await week1(db, league.id)).result;
  assert.deepEqual([r.wins, r.losses, r.ties], [0, 1, 0], "B now wins HR 3-2, and SB is not counted");
  assert.equal(r.perCategory.length, 1);
  // Week 2 is scored under today's rules, SB included.
  await scoreWeek(db, league.id, 2);
  const w2 = (await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.week, 2))))[0].result as any;
  assert.equal(w2.perCategory.length, 2);
});

test("the median toggle re-scores nothing and pulls no new category into a finished week", async () => {
  fresh();
  const { db } = await createTestDb();
  const { league } = await league2(db, { format: "h2h_categories", categories: ["HR"] });
  await scoreWeek(db, league.id, 1);
  const before = (await week1(db, league.id)).result;
  await updateLeagueSettings(db, league.id, { scoring: { categories: ["HR", "SB"] } } as any, "commish");
  const out: any = await updateLeagueSettings(db, league.id, { scoring: { medianGame: true, medianMode: "each" } } as any, "commish");
  assert.equal(out.rescored, undefined, "turning the median on re-scores no finished week");
  assert.deepEqual((await week1(db, league.id)).result, before);
  // Even a re-score by hand keeps the week's own rules: no SB, no median.
  assert.equal((await rescoreWeek(db, league.id, 1)).changed, 0);
  const r = (await week1(db, league.id)).result;
  assert.equal(r.median, undefined);
  assert.equal(r.perCategory.length, 1);
});

test("Head-to-Head Record switched mid-season: finished weeks keep the record they were counted under", async () => {
  fresh();
  const { db } = await createTestDb();
  const { league, a } = await league2(db, { format: "h2h_categories", categories: ["HR", "SB"], h2hMode: "each_category" });
  await scoreWeek(db, league.id, 1);
  const rowA = async () => (await h2hStandings(db, league.id)).find((x) => x.franchiseId === a)!;
  assert.deepEqual([(await rowA()).w, (await rowA()).l], [1, 1], "each category: A takes HR and loses SB");
  await updateLeagueSettings(db, league.id, { scoring: { h2hMode: "most_categories" } } as any, "commish");
  assert.deepEqual([(await rowA()).w, (await rowA()).l, (await rowA()).t], [1, 1, 0], "week 1 still counts each category");
  // The commissioner brings the new record to past weeks: one game for the week, a 1-1 split is a tie.
  await rescoreSeasonWithCurrentRules(db, league.id, "commish");
  assert.deepEqual([(await rowA()).w, (await rowA()).l, (await rowA()).t], [0, 0, 1]);
});

test("Re-Score With Current Rules: every finished regular-season week takes today's rules, with a log row and a chat line", async () => {
  fresh();
  const { db } = await createTestDb();
  const { league } = await league2(db, { format: "h2h_categories", categories: ["HR"] });
  await scoreWeek(db, league.id, 1);
  await updateLeagueSettings(db, league.id, { scoring: { categories: ["HR", "SB"], medianGame: true, medianMode: "each" } } as any, "commish");
  assert.equal((await week1(db, league.id)).result.perCategory.length, 1);

  const out = await rescoreSeasonWithCurrentRules(db, league.id, "commish");
  assert.deepEqual(out.weeks, [1], "week 2 is not final, so only week 1");
  assert.equal(out.changed, 1);
  const r = (await week1(db, league.id)).result;
  assert.deepEqual([r.wins, r.losses, r.ties], [1, 1, 0], "A takes HR, B takes SB");
  assert.ok(r.median, "the median game reaches week 1 now");
  const kept = weekRulesFor(await settingsOf(db, league.id), SEASON, 1)!;
  assert.deepEqual(kept.scoring.categories, ["HR", "SB"], "the week keeps today's rules from now on");
  assert.equal(kept.ruleHistory, null, "with no dated history: today's value on every day");

  const audit = await db.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "season_rescored")));
  assert.equal(audit.length, 1);
  assert.deepEqual((audit[0].payload as any).weeks, [1]);
  const chat = (await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id))).map((c: any) => c.body);
  assert.ok(chat.includes("The commissioner re-scored the finished week with the current scoring rules: 1 result changed."), chat.join(" | "));

  // A later change leaves week 1 alone again.
  await updateLeagueSettings(db, league.id, { scoring: { categories: ["HR"] } } as any, "commish");
  assert.equal((await rescoreWeek(db, league.id, 1)).changed, 0);
});

test("Re-Score With Current Rules is refused with nothing final, or outside the season", async () => {
  fresh();
  const { db } = await createTestDb();
  const { league } = await league2(db, { format: "h2h_categories", categories: ["HR"] });
  await assert.rejects(rescoreSeasonWithCurrentRules(db, league.id, "commish"), /nothing to re-score/);
  await scoreWeek(db, league.id, 1);
  await db.update(hostedLeagues).set({ state: "offseason" }).where(eq(hostedLeagues.id, league.id));
  await assert.rejects(rescoreSeasonWithCurrentRules(db, league.id, "commish"), /season is under way/);
});

test("legacy weeks: one finalized before rules were kept reads today's rules once, then keeps them", async () => {
  fresh();
  const { db } = await createTestDb();
  const { league } = await league2(db, { format: "h2h_categories", categories: ["HR"] });
  await scoreWeek(db, league.id, 1);
  // Before this shipped: no kept rules, and a category changed straight in the row (no settings save to note anything).
  const strip = async (scoring: any) => {
    const s = await settingsOf(db, league.id);
    const { weekRules: _w, ...rest } = s;
    await db.update(hostedLeagues).set({ settings: { ...rest, scoring: { ...rest.scoring, ...scoring } } }).where(eq(hostedLeagues.id, league.id));
  };
  await strip({ categories: ["HR", "SB"] });
  assert.equal(weekRulesFor(await settingsOf(db, league.id), SEASON, 1), null);
  assert.equal((await rescoreWeek(db, league.id, 1)).changed, 1, "today's rules, as before");
  assert.equal((await week1(db, league.id)).result.perCategory.length, 2);
  assert.deepEqual(weekRulesFor(await settingsOf(db, league.id), SEASON, 1)?.scoring.categories, ["HR", "SB"], "the re-score kept them");
  // From now on the week is fixed.
  const s = await settingsOf(db, league.id);
  await db.update(hostedLeagues).set({ settings: { ...s, scoring: { ...s.scoring, categories: ["SB"] } } }).where(eq(hostedLeagues.id, league.id));
  assert.equal((await rescoreWeek(db, league.id, 1)).changed, 0);
});

test("legacy weeks: the first change to the rules notes the rules they had before it", async () => {
  fresh();
  const { db } = await createTestDb();
  const { league } = await league2(db, { format: "h2h_categories", categories: ["HR"] });
  await scoreWeek(db, league.id, 1);
  const s = await settingsOf(db, league.id);
  const { weekRules: _w, ...rest } = s;
  await db.update(hostedLeagues).set({ settings: rest }).where(eq(hostedLeagues.id, league.id));
  await updateLeagueSettings(db, league.id, { scoring: { categories: ["HR", "SB"] } } as any, "commish");
  assert.deepEqual(weekRulesFor(await settingsOf(db, league.id), SEASON, 1)?.scoring.categories, ["HR"]);
  assert.equal((await rescoreWeek(db, league.id, 1)).changed, 0, "week 1 keeps HR alone");
  // A save that touches no kept rule notes nothing.
  const before = await settingsOf(db, league.id);
  await updateLeagueSettings(db, league.id, { faab: { budget: 150 } } as any, "commish");
  assert.deepEqual((await settingsOf(db, league.id)).weekRules, before.weekRules);
});

test("excluded games still re-score the weeks they touch, under each week's kept rules", async () => {
  fresh();
  const { db } = await createTestDb();
  const { league, pa } = await league2(db, { format: "h2h_categories", categories: ["HR"] });
  await appendStatEvents(db, [{ sourceEventKey: `${pa}:HR:g9`, gameDate: "2027-04-08", gamePk: 909, playerId: pa, stat: "HR", value: 5 }]);
  await scoreWeek(db, league.id, 1);
  await updateLeagueSettings(db, league.id, { scoring: { categories: ["HR", "SB"] } } as any, "commish");
  const out: any = await updateLeagueSettings(db, league.id, { scoring: { excludeGames: { dates: ["2027-04-08"], gamePks: [] } } } as any, "commish");
  assert.equal(out.rescored?.length, 1);
  const r = (await week1(db, league.id)).result;
  assert.equal(r.perCategory.length, 1, "the exclusion applies, the new category does not");
});

test("weekRules helpers: sets kept once, another season replaced, live parts stay live", () => {
  const s1: any = { scoring: { format: "h2h_categories", categories: ["HR"], excludeGames: { dates: ["2027-05-01"], gamePks: [] } }, rules: { ipMinimum: 20, roster: { twoWay: "one" } }, roster: { slots: { C: 1 }, columns: [{ key: "x" }] }, playoffs: { teams: 4, tiebreakers: ["seed"] } };
  const kept = captureWeekRules(s1);
  assert.equal((kept.scoring as any).excludeGames, undefined);
  assert.equal(((kept.rules as any).roster).twoWay, undefined);
  let s = withWeekRules(s1, 2027, [{ week: 1, rules: kept }, { week: 2, rules: kept }]);
  assert.equal(s.weekRules.sets.length, 1, "two weeks, one set");
  s = withWeekRules(s, 2027, [{ week: 2, rules: captureWeekRules({ ...s1, scoring: { categories: ["SB"] } }) }]);
  assert.equal(s.weekRules.sets.length, 2);
  s = withWeekRules(s, 2027, [{ week: 2, rules: kept }]);
  assert.equal(s.weekRules.sets.length, 1, "an unused set is dropped");
  assert.equal(weekRulesFor(s, 2028, 1), null, "another season's book reads nothing");
  assert.deepEqual(Object.keys(withWeekRules(s, 2028, [{ week: 1, rules: kept }]).weekRules.weeks), ["1"], "and is replaced on write");

  const live = { ...s, scoring: { categories: ["SB"], excludeGames: { dates: ["2027-06-01"], gamePks: [] } }, rules: { ipMinimum: 40, roster: { twoWay: "two" } }, roster: { slots: { C: 2 }, columns: [{ key: "y" }] }, playoffs: { teams: 6, seeds: { a: 1 } } };
  const read = applyWeekRules(live, kept) as typeof live & { ruleHistory?: unknown };
  assert.deepEqual(read.scoring.categories, ["HR"]);
  assert.deepEqual(read.scoring.excludeGames, live.scoring.excludeGames, "excluded games stay live");
  assert.equal(read.rules.ipMinimum, 20);
  assert.equal(read.rules.roster.twoWay, "two", "Two-Way Players stays live");
  assert.deepEqual(read.roster, { slots: { C: 1 }, columns: [{ key: "y" }] });
  assert.deepEqual(read.playoffs, { teams: 6, seeds: { a: 1 }, tiebreakers: ["seed"] });

  assert.equal(keptRulesChanged(s1, { ...s1, trades: { review: "none" } }), false);
  assert.equal(keptRulesChanged(s1, { ...s1, scoring: { ...s1.scoring, excludeGames: { dates: [], gamePks: [] } } }), false, "an exclusion edit is not a rule change");
  assert.equal(keptRulesChanged(s1, { ...s1, scoring: { ...s1.scoring, medianGame: true } }), true);
});
