import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { bracketSlots } from "../../shared/hosted/bracket";
import { startPlayoffs, advancePlayoffs, playoffBracket, pairSurvivors } from "./playoffEngine";
import { generateSchedule, scoreWeek } from "./seasonEngine";
import { addPlayer } from "./rosterEngine";
import { appendStatEvents, type StatEvent } from "./scoring/ledger";
import { DraftEngineError } from "./core/errors";
import { runWithClock } from "../lib/clock";
import { and, eq, isNotNull } from "drizzle-orm";

const SEASON = 2027;
let uniq = 1900;

test("bracketSlots produces classic seeding orders", () => {
  assert.deepEqual(bracketSlots(4), [1, 4, 2, 3]);
  assert.deepEqual(bracketSlots(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  assert.deepEqual(bracketSlots(6), [1, 8, 4, 5, 2, 7, 3, 6]); // 6-team field: 7/8 slots are byes
});

/** 6-team league; team strength = index (t1 strongest). One regular week. */
async function seedLeague(db: any, playoffs: any) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Bracket League", commissionerUserId: "commish", teamCount: 6,
    seasonYear: SEASON, inviteCode: `po-${uniq++}`, state: "in_season",
    settings: { scoring: { format: "h2h_categories", categories: ["HR"] }, playoffs },
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < 6; i++) {
    const [f] = await db.insert(hostedFranchises).values({
      leagueId: league.id, name: `P${i + 1}`, userId: `u${i + 1}`,
      claimToken: `po-ct-${uniq}-${i}`, draftPosition: i + 1,
    }).returning();
    franchises.push(f);
    await addPlayer(db, league.id, f.id, `po-${uniq}-bat-${i}`, { season: SEASON });
  }
  return { league, franchises };
}

/** HR events so that franchise index i totals `strength[i]` over a window. */
async function power(db: any, tag: string, franchIdx: number[], values: number[], date: string) {
  const events: StatEvent[] = franchIdx.map((i, k) => ({
    sourceEventKey: `${tag}:${i}:${date}`, gameDate: date,
    playerId: `po-${uniq}-bat-${i}`, stat: "HR", value: values[k],
  }));
  await appendStatEvents(db, events);
}

test("full 6-team playoff run: byes, fixed bracket, tie goes to higher seed, champion", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seedLeague(db, { teams: 6, weeksPerRound: 1, reseed: false });

  // One-week regular season (3 matchups) — strengths 60,50,40,30,20,10.
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-08-02", endsOn: "2027-08-08" }]);
  await power(db, "reg", [0, 1, 2, 3, 4, 5], [60, 50, 40, 30, 20, 10], "2027-08-03");

  // Not ready until the regular season is scored.
  await assert.rejects(startPlayoffs(db, league.id, "commish"), (e: DraftEngineError) => e.code === "not_ready");
  await scoreWeek(db, league.id, 1);

  // Standings order isn't simply strength (each team played once), so read
  // the seeds the engine snapshots and drive results off those.
  const started = await startPlayoffs(db, league.id, "commish");
  assert.equal(started.round, 1);
  assert.equal(started.matchups, 2); // seeds 1-2 bye at 6 teams
  const seeds: Record<string, number> = started.seeds;
  assert.equal(Object.keys(seeds).length, 6);
  const bySeed = new Map(Object.entries(seeds).map(([fid, s]) => [s, fid]));
  const idxOf = (fid: string) => franchises.findIndex((f: any) => f.id === fid);

  // Round 1 = 4v5 and 3v6 in week 2 window right after the season.
  const r1 = await db.select().from(hostedMatchups).where(and(
    eq(hostedMatchups.leagueId, league.id), isNotNull(hostedMatchups.playoffRound),
  ));
  assert.ok(r1.every((m: any) => m.week === 2 && m.playoffRound === 1));
  assert.equal(r1[0].startsOn, "2027-08-09");
  assert.equal(r1[0].endsOn, "2027-08-15");

  await assert.rejects(startPlayoffs(db, league.id, "commish"), (e: DraftEngineError) => e.code === "playoffs_exist");
  await assert.rejects(advancePlayoffs(db, league.id, "commish"), (e: DraftEngineError) => e.code === "not_ready");

  // Round 1 results: seed 5 upsets seed 4; seed 3 vs 6 TIES -> 3 advances.
  await power(db, "po1", [idxOf(bySeed.get(5)!)], [9], "2027-08-10");
  await power(db, "po1", [idxOf(bySeed.get(4)!)], [2], "2027-08-10");
  await power(db, "po1", [idxOf(bySeed.get(3)!), idxOf(bySeed.get(6)!)], [4, 4], "2027-08-10");
  await scoreWeek(db, league.id, 2);

  const adv = await advancePlayoffs(db, league.id, "commish");
  assert.equal(adv.round, 2);
  assert.equal(adv.matchups, 2); // 1 v (4/5 winner), 2 v (3/6 winner)
  const r2 = await db.select().from(hostedMatchups).where(and(
    eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.playoffRound, 2),
  ));
  const pairKey = (m: any) => [seeds[m.franchiseA], seeds[m.franchiseB]].sort((a, b) => a - b).join("v");
  assert.deepEqual(r2.map(pairKey).sort(), ["1v5", "2v3"]);

  // Semis: seed 1 and seed 3 win. Final: seed 3 upsets seed 1.
  await power(db, "po2", [idxOf(bySeed.get(1)!), idxOf(bySeed.get(3)!)], [8, 8], "2027-08-17");
  await scoreWeek(db, league.id, 3);
  const adv2 = await advancePlayoffs(db, league.id, "commish");
  assert.equal(adv2.round, 3);
  assert.equal(adv2.matchups, 1);

  await power(db, "po3", [idxOf(bySeed.get(3)!)], [6], "2027-08-24");
  await scoreWeek(db, league.id, 4);
  const crowned = await advancePlayoffs(db, league.id, "commish");
  assert.equal(crowned.champion, bySeed.get(3));

  const bracket = await playoffBracket(db, league.id);
  assert.equal(bracket.champion, bySeed.get(3));
  assert.equal(bracket.rounds.length, 3);
  assert.deepEqual(bracket.rounds.map((r: any) => r.matchups.length), [2, 2, 1]);
});

test("reseed=true pairs best-vs-worst each round; 2-week rounds span 14 days", async () => {
  const { db } = await createTestDb();
  const { league } = await seedLeague(db, { teams: 4, weeksPerRound: 2, reseed: true });
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-08-02", endsOn: "2027-08-08" }]);
  await power(db, "reg", [0, 1, 2, 3, 4, 5], [60, 50, 40, 30, 20, 10], "2027-08-03");
  await scoreWeek(db, league.id, 1);

  const started = await startPlayoffs(db, league.id, "commish");
  assert.equal(started.matchups, 2); // 1v4, 2v3
  const r1 = await db.select().from(hostedMatchups).where(and(
    eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.playoffRound, 1),
  ));
  assert.equal(r1[0].startsOn, "2027-08-09");
  assert.equal(r1[0].endsOn, "2027-08-22"); // 14-day round
});

test("consolation bracket: round-1 losers play on; both champions recorded", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seedLeague(db, { teams: 4, weeksPerRound: 1, reseed: false, consolation: true });
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-08-02", endsOn: "2027-08-08" }]);
  await power(db, "reg", [0, 1, 2, 3, 4, 5], [60, 50, 40, 30, 20, 10], "2027-08-03");
  await scoreWeek(db, league.id, 1);

  const started = await startPlayoffs(db, league.id, "commish");
  assert.equal(started.matchups, 2); // 1v4, 2v3
  const seeds: Record<string, number> = started.seeds;
  const bySeed = new Map(Object.entries(seeds).map(([fid, s]) => [s, fid]));
  const idxOf = (fid: string) => franchises.findIndex((f: any) => f.id === fid);

  // Round 1: seeds 1 and 2 win.
  await power(db, "cq1", [idxOf(bySeed.get(1)!), idxOf(bySeed.get(2)!)], [7, 7], "2027-08-10");
  await scoreWeek(db, league.id, 2);

  // Advance: championship final (1v2) AND consolation game (3v4) created.
  const adv = await advancePlayoffs(db, league.id, "commish");
  assert.equal(adv.round, 2);
  assert.equal(adv.consolationMatchups, 1);
  const consRows = await db.select().from(hostedMatchups).where(and(
    eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.bracket, "consolation"),
  ));
  assert.equal(consRows.length, 1);
  const consPair = [seeds[consRows[0].franchiseA!], seeds[consRows[0].franchiseB!]].sort();
  assert.deepEqual(consPair, [3, 4]);

  // Week 3: seed 1 wins the final; seed 4 upsets in the consolation game.
  await power(db, "cq2", [idxOf(bySeed.get(1)!), idxOf(bySeed.get(4)!)], [9, 9], "2027-08-17");
  await scoreWeek(db, league.id, 3);
  const crowned = await advancePlayoffs(db, league.id, "commish");
  assert.equal(crowned.champion, bySeed.get(1));
  assert.equal(crowned.consolationChampion, bySeed.get(4));

  const bracket = await playoffBracket(db, league.id);
  assert.equal(bracket.champion, bySeed.get(1));
  assert.equal(bracket.consolationChampion, bySeed.get(4));
});

test("32-team bracket in a points league: 16 round-1 matchups paired 1v32 style, then 8 in round 2", async () => {
  const { db } = await createTestDb();
  const [league] = await db.insert(hostedLeagues).values({
    name: "Big Bracket", commissionerUserId: "commish", teamCount: 32,
    seasonYear: SEASON, inviteCode: `po-${uniq++}`, state: "in_season",
    settings: { scoring: { format: "h2h_points", weights: { HR: 1 } }, playoffs: { teams: 32, weeksPerRound: 1, reseed: false } },
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < 32; i++) {
    const [f] = await db.insert(hostedFranchises).values({
      leagueId: league.id, name: `B${i + 1}`, userId: `u${i + 1}`,
      claimToken: `po-ct-${uniq}-${i}`, draftPosition: i + 1,
    }).returning();
    franchises.push(f);
    await addPlayer(db, league.id, f.id, `po-${uniq}-bat-${i}`, { season: SEASON });
  }
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-08-02", endsOn: "2027-08-08" }]);
  await power(db, "big", franchises.map((_, i) => i), franchises.map((_, i) => 64 - i), "2027-08-03");
  await scoreWeek(db, league.id, 1);

  const started = await startPlayoffs(db, league.id, "commish");
  assert.equal(started.round, 1);
  assert.equal(started.matchups, 16);
  const seeds: Record<string, number> = started.seeds;
  assert.equal(Object.keys(seeds).length, 32);
  assert.deepEqual(Object.values(seeds).sort((a, b) => a - b), Array.from({ length: 32 }, (_, i) => i + 1));
  const r1 = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.playoffRound, 1)));
  assert.equal(r1.length, 16);
  assert.ok(r1.every((m: any) => seeds[m.franchiseA] + seeds[m.franchiseB] === 33));

  // The higher seed wins every round-1 game on points; round 2 pairs the sixteen survivors.
  const bySeed = new Map(Object.entries(seeds).map(([fid, s]) => [s, fid]));
  const idxOf = (fid: string) => franchises.findIndex((f: any) => f.id === fid);
  await power(db, "big1", Array.from({ length: 16 }, (_, s) => idxOf(bySeed.get(s + 1)!)), Array.from({ length: 16 }, () => 5), "2027-08-10");
  await scoreWeek(db, league.id, 2);
  const scored = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.playoffRound, 1)));
  assert.ok(scored.every((m: any) => m.status === "final" && m.result?.kind === "h2h_points"));
  const adv = await advancePlayoffs(db, league.id, "commish");
  assert.equal(adv.round, 2);
  assert.equal(adv.matchups, 8);
  const r2 = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.playoffRound, 2)));
  assert.ok(r2.every((m: any) => seeds[m.franchiseA] + seeds[m.franchiseB] === 17));
});

test("toilet bowl: the teams that miss play a losers-advance bracket; the last one left is recorded", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seedLeague(db, { teams: 2, weeksPerRound: 1, toiletBowl: true });
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-08-02", endsOn: "2027-08-08" }]);
  await power(db, "reg", [0, 1, 2, 3, 4, 5], [60, 50, 40, 30, 20, 10], "2027-08-03");
  await scoreWeek(db, league.id, 1);

  const started = await startPlayoffs(db, league.id, "commish");
  assert.equal(started.matchups, 1);
  assert.equal(started.toiletMatchups, 2);
  const ts: Record<string, number> = started.toiletSeeds;
  assert.equal(Object.keys(ts).length, 4);
  const byT = new Map(Object.entries(ts).map(([fid, s]) => [s, fid]));
  const idxOf = (fid: string) => franchises.findIndex((f: any) => f.id === fid);
  const toiletR1 = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.bracket, "toilet")));
  assert.deepEqual(toiletR1.map((m: any) => [ts[m.franchiseA], ts[m.franchiseB]].sort().join("v")).sort(), ["1v4", "2v3"]);

  // Toilet seeds 4 and 2 win and escape; 1 and 3 play on. The final is round 1 in a 2-team field.
  await power(db, "t1", [idxOf(byT.get(4)!), idxOf(byT.get(2)!)], [5, 5], "2027-08-10");
  await scoreWeek(db, league.id, 2);
  const adv = await advancePlayoffs(db, league.id, "commish");
  assert.ok(adv.champion);
  assert.equal(adv.toiletMatchups, 1);
  assert.equal(adv.sidePending, true);
  const t2 = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.bracket, "toilet"), eq(hostedMatchups.playoffRound, 2)));
  assert.deepEqual([ts[t2[0].franchiseA!], ts[t2[0].franchiseB!]].sort(), [1, 3]);

  // Toilet seed 1 wins the toilet final; seed 3 is the toilet bowl loser.
  await power(db, "t2", [idxOf(byT.get(1)!)], [3], "2027-08-17");
  await scoreWeek(db, league.id, 3);
  const done = await advancePlayoffs(db, league.id, "commish");
  assert.equal(done.toiletBowlLoser, byT.get(3));
  assert.equal(done.sidePending, false);
  const bracket = await playoffBracket(db, league.id);
  assert.equal(bracket.toiletBowlLoser, byT.get(3));
  assert.equal(bracket.champion, adv.champion);
});

test("third-place game: the semifinal losers play for third", async () => {
  const { db } = await createTestDb();
  const { league } = await seedLeague(db, { teams: 4, weeksPerRound: 1, placement: "third" });
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-08-02", endsOn: "2027-08-08" }]);
  await power(db, "reg", [0, 1, 2, 3, 4, 5], [60, 50, 40, 30, 20, 10], "2027-08-03");
  await scoreWeek(db, league.id, 1);
  const started = await startPlayoffs(db, league.id, "commish");
  const seeds: Record<string, number> = started.seeds;
  const bySeed = new Map(Object.entries(seeds).map(([fid, s]) => [s, fid]));
  // No stats: every game ties and the higher seed goes through.
  await scoreWeek(db, league.id, 2);
  const adv = await advancePlayoffs(db, league.id, "commish");
  assert.equal(adv.matchups, 1);
  assert.equal(adv.placeMatchups, 1);
  const p3 = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.bracket, "place3")));
  assert.deepEqual([seeds[p3[0].franchiseA!], seeds[p3[0].franchiseB!]].sort(), [3, 4]);
  await scoreWeek(db, league.id, 3);
  const done = await advancePlayoffs(db, league.id, "commish");
  assert.equal(done.champion, bySeed.get(1));
  const bracket = await playoffBracket(db, league.id);
  assert.deepEqual(bracket.places, { [bySeed.get(1)!]: 1, [bySeed.get(2)!]: 2, [bySeed.get(3)!]: 3, [bySeed.get(4)!]: 4 });
});

test("games for every place: a 6-team field finishes 1 through 6, byes included", async () => {
  const { db } = await createTestDb();
  const { league } = await seedLeague(db, { teams: 6, weeksPerRound: 1, placement: "all" });
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-08-02", endsOn: "2027-08-08" }]);
  await power(db, "reg", [0, 1, 2, 3, 4, 5], [60, 50, 40, 30, 20, 10], "2027-08-03");
  await scoreWeek(db, league.id, 1);
  const started = await startPlayoffs(db, league.id, "commish");
  const seeds: Record<string, number> = started.seeds;
  await scoreWeek(db, league.id, 2);
  const r2 = await advancePlayoffs(db, league.id, "commish");
  assert.equal(r2.round, 2);
  assert.equal(r2.placeMatchups, 1); // 5th-place game between the round-1 losers
  await scoreWeek(db, league.id, 3);
  const r3 = await advancePlayoffs(db, league.id, "commish");
  assert.equal(r3.round, 3);
  assert.equal(r3.placeMatchups, 1); // third-place game
  const brackets = (await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id))).map((m: any) => m.bracket).filter(Boolean).sort();
  assert.deepEqual(brackets, ["place3", "place5"]);
  await scoreWeek(db, league.id, 4);
  const done = await advancePlayoffs(db, league.id, "commish");
  assert.ok(done.champion);
  const bracket = await playoffBracket(db, league.id);
  assert.deepEqual(Object.entries(bracket.places).map(([fid, n]) => [seeds[fid], n]).sort((a: any, b: any) => a[0] - b[0]), [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6]]);
});

// ── X03: the consolation bracket only where the bracket can play one ─────────

/** A playoff row's two seeds, low first. */
/** The playoff part of a league's stored settings, as the engine leaves it. */
const storedPlayoffs = async (db: Awaited<ReturnType<typeof createTestDb>>["db"], leagueId: string) => {
  const [lg] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  return (lg.settings as { playoffs: { places?: Record<string, number>; consolationChampion?: string } }).playoffs;
};
const seedPair = (seeds: Record<string, number>) => (m: { franchiseA: string; franchiseB: string | null }) => [m.franchiseA, m.franchiseB].map((id) => seeds[id ?? ""]).sort((x, y) => x - y);

test("a 4-team bracket with a consolation bracket and a third-place game plays one game for third", async () => {
  const { db } = await createTestDb();
  const { league } = await seedLeague(db, { teams: 4, weeksPerRound: 1, reseed: false, consolation: true, placement: "third" });
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-08-02", endsOn: "2027-08-08" }]);
  await power(db, "reg", [0, 1, 2, 3, 4, 5], [60, 50, 40, 30, 20, 10], "2027-08-03");
  await scoreWeek(db, league.id, 1);
  const started = await startPlayoffs(db, league.id, "commish");
  const seeds: Record<string, number> = started.seeds;
  const bySeed = new Map(Object.entries(seeds).map(([fid, n]) => [n, fid]));
  // No stats: every game ties and the higher seed goes through.
  await scoreWeek(db, league.id, 2);
  const adv = await advancePlayoffs(db, league.id, "commish");
  assert.equal(adv.round, 2);
  assert.equal(adv.matchups, 1);
  assert.equal(adv.placeMatchups, 1);
  assert.equal(adv.consolationMatchups, undefined);
  const r2 = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.playoffRound, 2)));
  const pairOf = seedPair(seeds);
  assert.deepEqual(r2.filter((m) => !m.bracket).map(pairOf), [[1, 2]]);
  assert.deepEqual(r2.filter((m) => m.bracket === "place3").map(pairOf), [[3, 4]]);
  assert.equal(r2.filter((m) => m.bracket === "consolation").length, 0);
  await scoreWeek(db, league.id, 3);
  const done = await advancePlayoffs(db, league.id, "commish");
  assert.equal(done.champion, bySeed.get(1));
  assert.equal(done.consolationChampion, undefined);
  const stored = await storedPlayoffs(db, league.id);
  assert.equal(stored.places?.[bySeed.get(3)!], 3);
  assert.equal(stored.places?.[bySeed.get(4)!], 4);
  assert.equal(stored.consolationChampion, undefined);
  const bracket = await playoffBracket(db, league.id);
  assert.equal(bracket.consolationChampion, null);
  assert.equal(bracket.config.consolation, false);
  assert.equal(bracket.config.placement, "third");
});

test("a 2-team bracket has no consolation bracket: the runner-up is not crowned", async () => {
  const { db } = await createTestDb();
  const { league } = await seedLeague(db, { teams: 2, weeksPerRound: 1, consolation: true });
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-08-02", endsOn: "2027-08-08" }]);
  await power(db, "reg", [0, 1, 2, 3, 4, 5], [60, 50, 40, 30, 20, 10], "2027-08-03");
  await scoreWeek(db, league.id, 1);
  await startPlayoffs(db, league.id, "commish");
  await scoreWeek(db, league.id, 2);
  const crowned = await advancePlayoffs(db, league.id, "commish");
  assert.ok(crowned.champion);
  assert.equal(crowned.consolationChampion, undefined);
  assert.equal((await storedPlayoffs(db, league.id)).consolationChampion, undefined);
  const bracket = await playoffBracket(db, league.id);
  assert.equal(bracket.config.consolation, false);
  assert.equal(bracket.consolationChampion, null);
});

test("a 6-team consolation bracket: the two round-1 losers play one game for the consolation title", async () => {
  const { db } = await createTestDb();
  const { league } = await seedLeague(db, { teams: 6, weeksPerRound: 1, reseed: false, consolation: true });
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-08-02", endsOn: "2027-08-08" }]);
  await power(db, "reg", [0, 1, 2, 3, 4, 5], [60, 50, 40, 30, 20, 10], "2027-08-03");
  await scoreWeek(db, league.id, 1);
  const started = await startPlayoffs(db, league.id, "commish");
  const seeds: Record<string, number> = started.seeds;
  const pairOf = seedPair(seeds);
  const r1 = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.playoffRound, 1)));
  assert.deepEqual(r1.map(pairOf).sort(), [[3, 6], [4, 5]]);
  await scoreWeek(db, league.id, 2);
  const adv = await advancePlayoffs(db, league.id, "commish");
  assert.equal(adv.matchups, 2);
  assert.equal(adv.consolationMatchups, 1);
  const cons = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.bracket, "consolation")));
  assert.deepEqual(cons.map(pairOf), [[5, 6]]);
  await scoreWeek(db, league.id, 3);
  const r3 = await advancePlayoffs(db, league.id, "commish");
  assert.ok(r3.consolationChampion);
  assert.equal(seeds[r3.consolationChampion], 5, "a tie sends the higher seed through");
});

test("pairSurvivors in reseed mode gives an odd team out a bye, never a game against itself", () => {
  assert.deepEqual(pairSurvivors(["a", "b", "c"], { a: 1, b: 2, c: 3 }, { teams: 3, reseed: true }), [["a", null], ["b", "c"]]);
  assert.deepEqual(pairSurvivors(["d", "a", "c", "b"], { a: 1, b: 2, c: 3, d: 4 }, { teams: 4, reseed: true }), [["a", "d"], ["b", "c"]]);
});

// ── Corrections after a round is drawn (the Fantasy Baseball Leagues Dynasty Invitational's shape: 12 teams, reseeded, 4 byes) ──────

const catResult = (aWins: boolean | null) => ({ kind: "h2h_categories", wins: aWins === null ? 5 : aWins ? 6 : 4, losses: aWins === null ? 5 : aWins ? 4 : 6, ties: 0 });

/** A reseeded league of `teams` with its seeds stored and round 1 drawn from the bracket slots (as startPlayoffs leaves
 *  it). Rows are written directly with categories results, the way the scorer stores them. */
async function storedBracket(db: any, teams: number, extra: Record<string, unknown> = {}, leagueSize = teams) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Invitational", commissionerUserId: "commish", teamCount: leagueSize,
    seasonYear: SEASON, inviteCode: `po-${uniq++}`, state: "in_season",
    settings: { scoring: { format: "h2h_categories", categories: ["HR"] }, playoffs: { teams, weeksPerRound: 1, reseed: true, ...extra } },
  }).returning();
  const bySeed = new Map<number, string>();
  for (let i = 0; i < leagueSize; i++) {
    const [f] = await db.insert(hostedFranchises).values({
      leagueId: league.id, name: `S${i + 1}`, userId: `s${i + 1}`, claimToken: `po-ct-${uniq}-s${i}`, draftPosition: i + 1,
    }).returning();
    bySeed.set(i + 1, f.id);
  }
  const seeds: Record<string, number> = Object.fromEntries(Array.from(bySeed.entries()).map(([s, id]) => [id, s]));
  const stored = Object.fromEntries(Object.entries(seeds).filter(([, s]) => s <= teams));
  await db.update(hostedLeagues).set({ settings: { ...league.settings, playoffs: { ...league.settings.playoffs, seeds: stored, places: {}, placeGroups: {} } } }).where(eq(hostedLeagues.id, league.id));
  const slots = bracketSlots(teams);
  for (let i = 0; i < slots.length; i += 2) {
    if (slots[i] > teams || slots[i + 1] > teams) continue;
    await db.insert(hostedMatchups).values({ leagueId: league.id, week: 22, franchiseA: bySeed.get(slots[i])!, franchiseB: bySeed.get(slots[i + 1])!, startsOn: "2027-08-23", endsOn: "2027-08-29", playoffRound: 1 });
  }
  const rowsOf = async (round: number, bracket: string | null = null): Promise<any[]> =>
    (await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.playoffRound, round)))).filter((m: any) => (m.bracket ?? null) === bracket);
  const pairsOf = async (round: number, bracket: string | null = null) =>
    (await rowsOf(round, bracket)).map((m: any) => (m.franchiseB ? [seeds[m.franchiseA], seeds[m.franchiseB]].sort((x, y) => x - y).join("v") : `${seeds[m.franchiseA]}vbye`)).sort();
  /** Every game of the round final: a listed seed wins 6-4; a game with neither listed is a 5-5 tie. */
  const play = async (round: number, winners: number[]) => {
    for (const m of await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.playoffRound, round)))) {
      const a = winners.includes(seeds[m.franchiseA]), b = m.franchiseB ? winners.includes(seeds[m.franchiseB]) : false;
      await db.update(hostedMatchups).set({ status: "final", ...(m.franchiseB ? { result: catResult(a ? true : b ? false : null) } : {}) }).where(eq(hostedMatchups.id, m.id));
    }
  };
  /** A stat correction re-scoring one finished game the way rescoreWeek writes it: `winner` now wins it. */
  const correct = async (round: number, bracket: string | null, winner: number) => {
    const m = (await rowsOf(round, bracket)).find((x: any) => seeds[x.franchiseA] === winner || seeds[x.franchiseB] === winner);
    await db.update(hostedMatchups).set({ result: catResult(seeds[m.franchiseA] === winner) }).where(eq(hostedMatchups.id, m.id));
  };
  return { league, bySeed, rowsOf, pairsOf, play, correct };
}

test("12-team reseeded bracket: seeds 1-4 bye, seeds 1, 4, 7 and 9 left after round 2 meet 1v9 and 4v7, a 4-round final", async () => {
  const { db } = await createTestDb();
  const { league, bySeed, pairsOf, play, rowsOf } = await storedBracket(db, 12);
  assert.deepEqual(await pairsOf(1), ["5v12", "6v11", "7v10", "8v9"]);
  await play(1, [9, 5, 7, 11]);
  await advancePlayoffs(db, league.id, "commish");
  assert.deepEqual(await pairsOf(2), ["1v11", "2v9", "3v7", "4v5"]);
  await play(2, [1, 9, 7]); // 4v5 ties: seed 4 advances
  await advancePlayoffs(db, league.id, "commish");
  assert.deepEqual(await pairsOf(3), ["1v9", "4v7"]);
  await play(3, [1, 4]);
  await advancePlayoffs(db, league.id, "commish");
  assert.deepEqual(await pairsOf(4), ["1v4"]);
  await play(4, [4]);
  const done = await advancePlayoffs(db, league.id, "commish");
  assert.equal(done.champion, bySeed.get(4));
  assert.equal(done.runnerUp, bySeed.get(1));
  assert.equal((await rowsOf(5)).length, 0);
});

test("a correction that flips a finished round after the next round is drawn changes its score, not who advanced", async () => {
  // Round 2's 3v7 went to seed 3 and round 3 was drawn 1v9 and 3v4; on Sep 9 a stat
  // correction gave that round-2 game to seed 7. Re-reading every round's result then left seeds 1, 4 and 7 after
  // round 3: a round 4 of 1 (bye) and 4v7, and a round 5 past Season Ends.
  const { db } = await createTestDb();
  const { league, bySeed, pairsOf, play, correct, rowsOf } = await storedBracket(db, 12);
  await play(1, [9, 5, 7, 11]);
  await advancePlayoffs(db, league.id, "commish");
  await play(2, [1, 9, 3]); // 4v5 ties: seed 4 advances
  await advancePlayoffs(db, league.id, "commish");
  assert.deepEqual(await pairsOf(3), ["1v9", "3v4"]);
  await correct(2, null, 7);
  await play(3, [1, 4]);
  const r4 = await advancePlayoffs(db, league.id, "commish");
  assert.equal(r4.round, 4);
  assert.deepEqual(await pairsOf(4), ["1v4"]);
  await play(4, [1]);
  const done = await advancePlayoffs(db, league.id, "commish");
  assert.equal(done.champion, bySeed.get(1));
  assert.equal(done.runnerUp, bySeed.get(4));
  assert.equal((await rowsOf(5)).length, 0);
});

test("a correction to a finished consolation round does not bring its loser back either", async () => {
  // 8 teams with a consolation bracket: round 2's consolation games are 5v8 and 6v7; seed 6 wins, the consolation
  // final 5v6 is drawn, then a correction gives the 6v7 game to seed 7.
  const { db } = await createTestDb();
  const { league, bySeed, pairsOf, play, correct } = await storedBracket(db, 8, { consolation: true });
  await play(1, [1, 2, 3, 4]);
  await advancePlayoffs(db, league.id, "commish");
  assert.deepEqual(await pairsOf(2, "consolation"), ["5v8", "6v7"]);
  await play(2, [1, 2, 5, 6]);
  await advancePlayoffs(db, league.id, "commish");
  assert.deepEqual(await pairsOf(3, "consolation"), ["5v6"]);
  await correct(2, "consolation", 7);
  await play(3, [1, 5]);
  const done = await advancePlayoffs(db, league.id, "commish");
  assert.equal(done.champion, bySeed.get(1));
  assert.equal(done.consolationChampion, bySeed.get(5));
  assert.equal(done.consolationMatchups, undefined);
});

test("a correction to a finished toilet-bowl round keeps the bracket as drawn", async () => {
  // 4-team bracket in an 8-team league: seeds 5-8 play the toilet bowl (toilet seed 1 is the worst record, seed 8).
  // Round 1 toilet games are 8v5 and 7v6; the losers (8 and 7) play on; then a correction gives 7v6 to seed 7.
  const { db } = await createTestDb();
  const { league, bySeed, play, rowsOf } = await storedBracket(db, 4, { toiletBowl: true }, 8);
  const toiletSeeds = { [bySeed.get(8)!]: 1, [bySeed.get(7)!]: 2, [bySeed.get(6)!]: 3, [bySeed.get(5)!]: 4 };
  const [lg] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const settings = lg.settings as any;
  await db.update(hostedLeagues).set({ settings: { ...settings, playoffs: { ...settings.playoffs, toiletSeeds, toiletBowlLoser: null } } }).where(eq(hostedLeagues.id, league.id));
  for (const [a, b] of [[8, 5], [7, 6]]) await db.insert(hostedMatchups).values({ leagueId: league.id, week: 22, franchiseA: bySeed.get(a)!, franchiseB: bySeed.get(b)!, startsOn: "2027-08-23", endsOn: "2027-08-29", playoffRound: 1, bracket: "toilet" });
  await play(1, [1, 2, 5, 6]);
  await advancePlayoffs(db, league.id, "commish");
  const t2 = await rowsOf(2, "toilet");
  assert.deepEqual(t2.map((m: any) => [m.franchiseA, m.franchiseB].sort().join()), [[bySeed.get(8)!, bySeed.get(7)!].sort().join()]);
  // The correction: seed 7 now beats seed 6 in round 1 (6 would be the one still stuck if brackets were re-read).
  const r1 = (await rowsOf(1, "toilet")).find((m: any) => m.franchiseA === bySeed.get(7));
  await db.update(hostedMatchups).set({ result: catResult(true) }).where(eq(hostedMatchups.id, r1.id));
  await play(2, [1, 7]); // seed 7 escapes the toilet final: seed 8 is left
  const done = await advancePlayoffs(db, league.id, "commish");
  assert.equal(done.champion, bySeed.get(1));
  assert.equal(done.toiletBowlLoser, bySeed.get(8));
  assert.equal(done.toiletMatchups, undefined);
});

test("SP1: a plan-less league's round 1 starts on Playoffs Start, not the day after its last week, and the note says why", async () => {
  const { db } = await createTestDb();
  const { league } = await seedLeague(db, { teams: 4, weeksPerRound: 1, reseed: false });
  await db.update(hostedLeagues).set({ settings: { ...(league.settings as any), calendar: { playoffsStart: "2027-09-01" } } }).where(eq(hostedLeagues.id, league.id));
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2027-08-23", endsOn: "2027-08-29" }]);
  await power(db, "reg", [0, 1, 2, 3, 4, 5], [60, 50, 40, 30, 20, 10], "2027-08-24");
  await scoreWeek(db, league.id, 1);
  const before = await runWithClock(Date.UTC(2027, 7, 31, 16), () => playoffBracket(db, league.id));
  assert.equal(before.startsOn, "2027-09-01");
  assert.match(String(before.datesNote), /Aug 30 to 31 has no matchup/);
  const started: any = await startPlayoffs(db, league.id, "system", { nowMs: Date.UTC(2027, 8, 1, 10, 30) });
  const r1 = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.playoffRound, 1)));
  assert.ok(r1.length > 0 && r1.every((m: any) => m.startsOn === "2027-09-01" && m.endsOn === "2027-09-07"), "never dated Aug 30, before the night it was made");
  assert.match(String(started.datesNote), /has no matchup/);
});
