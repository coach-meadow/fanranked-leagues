/**
 * Best Ball leagues, the server side: the type is fixed on at creation with points scoring and the
 * best ball rule, and the league is draft and hold. Adds, claims, drops and trades refuse with the best ball message
 * in season and out of it; the commissioner can still fix a team.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { addPlayer } from "./rosterEngine";
import { proposeTrade, submitWaiverClaim } from "./transactionEngine";
import { seasonModeFor } from "./seasonMode";
import { dynastyRosterMove } from "./fun/rosterMove";
import { withLeagueTypeFormat } from "./leagueSetup";
import { resetSchemaProbe } from "./schemaProbe";
import { runWithClock } from "../lib/clock";
import { DEFAULT_POINTS_WEIGHTS } from "../../shared/hosted/scoringFormats";

const IN_SEASON = Date.UTC(2027, 6, 15, 16, 0, 0);
const OFF_SEASON = Date.UTC(2027, 9, 15, 16, 0, 0);
let uniq = 9300;

async function seed() {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  const tag = uniq++;
  const [league] = await d.insert(hostedLeagues).values({
    name: "Best Ball", commissionerUserId: "commish", teamCount: 2, kind: "dynasty", leagueType: "redraft", seasonYear: 2027, inviteCode: `bb-${tag}`, state: "in_season",
    settings: withLeagueTypeFormat("best_ball", { scoring: { format: "points", weights: { ...DEFAULT_POINTS_WEIGHTS } }, roster: { slots: { OF: 2, BN: 2 } }, rules: {}, season: { offseasonAdds: true } }, { teamCount: 2, seasonYear: 2027 }),
  }).returning();
  const fs: any[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: `B${i + 1}`, userId: `bu${i + 1}`, claimToken: `bb-ct-${tag}-${i}`, draftPosition: i + 1 }).returning();
    fs.push(f);
  }
  const p = (id: string) => `${id}-${tag}`;
  await client.exec("INSERT INTO players (id, name, team, positions, is_prospect, level, age, injury_status) VALUES "
    + `('${p("o1")}','One','SEA','{OF}',false,NULL,28,NULL), ('${p("fa")}','Free Agent','TEX','{OF}',false,NULL,28,NULL), ('${p("t1")}','Theirs','TEX','{OF}',false,NULL,28,NULL)`);
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: fs[0].id, playerId: p("o1"), slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: fs[1].id, playerId: p("t1"), slot: "bench", acquiredVia: "draft" },
  ]);
  return { db: d, league, fs, p };
}

const bestBall = (e: any) => /best ball league: draft and hold/.test(e.message);

test("best ball: created with the type, points scoring and the best ball rule; another format is refused", () => {
  const s = withLeagueTypeFormat("best_ball", { scoring: { format: "h2h_points" }, rules: { lineups: { cadence: "daily" } } }, { teamCount: 10, seasonYear: 2027 });
  assert.equal(s.bestBallLeague.enabled, true);
  assert.equal(s.rules.bestBall, true);
  assert.equal(s.rules.lineups.cadence, "daily", "the rest of the rules stay");
  assert.throws(() => withLeagueTypeFormat("best_ball", { scoring: { format: "roto_5x5" } }, { teamCount: 10, seasonYear: 2027 }), (e: any) => e.code === "invalid_settings" && /scores by points/.test(e.message));
  assert.equal(withLeagueTypeFormat("redraft", { scoring: { format: "roto_5x5" } }, { teamCount: 10, seasonYear: 2027 }).bestBallLeague, undefined);
});

test("best ball: created with no waiver, FAAB or trade section, whatever was sent (W018)", () => {
  const points = { format: "points", weights: { ...DEFAULT_POINTS_WEIGHTS } };
  const s = withLeagueTypeFormat("best_ball", { scoring: points, rules: {}, trades: { review: "window" }, waivers: { mode: "faab" }, faab: { budget: 100 } }, { teamCount: 10, seasonYear: 2027 });
  for (const k of ["waivers", "faab", "trades"]) assert.equal(s[k], undefined, k);
  const r = withLeagueTypeFormat("redraft", { scoring: points, trades: { review: "window" }, waivers: { mode: "faab" }, faab: { budget: 100 } }, { teamCount: 10, seasonYear: 2027 });
  assert.deepEqual([r.waivers?.mode, r.faab?.budget, r.trades?.review], ["faab", 100, "window"], "other types keep them");
});

test("best ball: a roster with IL or minor league spots is refused at create (W082)", () => {
  const points = { format: "points", weights: { ...DEFAULT_POINTS_WEIGHTS } };
  assert.throws(() => withLeagueTypeFormat("best_ball", { scoring: points, roster: { slots: { OF: 2, BN: 2, IL: 1 } }, rules: {} }, { teamCount: 2, seasonYear: 2027 }), { code: "invalid_settings", message: /no IL/ });
  assert.throws(() => withLeagueTypeFormat("best_ball", { scoring: points, roster: { slots: { OF: 2, BN: 2, MiLB: 3 } }, rules: {} }, { teamCount: 2, seasonYear: 2027 }), { code: "invalid_settings", message: /minors spots/ });
  assert.doesNotThrow(() => withLeagueTypeFormat("best_ball", { scoring: points, roster: { slots: { OF: 2, BN: 2 } }, rules: {} }, { teamCount: 2, seasonYear: 2027 }));
  assert.doesNotThrow(() => withLeagueTypeFormat("best_ball", { scoring: points, rules: {} }, { teamCount: 2, seasonYear: 2027 }), "a create with no roster has no reserve spots");
  assert.doesNotThrow(() => withLeagueTypeFormat("redraft", { scoring: points, roster: { slots: { OF: 2, BN: 2, IL: 1 } } }, { teamCount: 2, seasonYear: 2027 }), "other types keep their IL spots");
});

test("best ball: draft and hold in season and in the off-season, even with off-season adds opened", async () => {
  const { db, league } = await seed();
  for (const nowMs of [IN_SEASON, OFF_SEASON]) {
    const info = (await seasonModeFor(db, league, nowMs))!;
    assert.equal(info.draftAndHold, true);
    assert.equal(info.addsOpen, false);
    assert.equal(info.dropsOpen, false);
    assert.equal(info.tradesOpen, false);
  }
});

test("best ball: a manager's add, claim, drop and trade are refused with the best ball message", async () => {
  const { db, league, fs, p } = await seed();
  await assert.rejects(runWithClock(IN_SEASON, () => addPlayer(db, league.id, fs[1].id, p("fa"), { season: 2027, via: "free_agent" })), bestBall);
  await assert.rejects(runWithClock(IN_SEASON, () => submitWaiverClaim(db, { leagueId: league.id, franchiseId: fs[1].id, playerId: p("fa"), bid: 1, processAfterMs: IN_SEASON + 3_600_000 })), bestBall);
  await assert.rejects(runWithClock(IN_SEASON, () => dynastyRosterMove(db, league, { id: fs[0].id, name: "B1" }, "bu1", { add: null, drop: p("o1") }, { byCommissioner: false })), bestBall);
  const assets = [{ from: fs[1].id, to: fs[0].id, kind: "player", playerId: p("t1") }, { from: fs[0].id, to: fs[1].id, kind: "player", playerId: p("o1") }];
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fs[1].id, nowMs: IN_SEASON, assets } as any), (e: any) => e.code === "trade_closed" && bestBall(e));
});

test("best ball: the commissioner can still fix a team", async () => {
  const { db, league, fs, p } = await seed();
  await runWithClock(IN_SEASON, () => addPlayer(db, league.id, fs[1].id, p("fa"), { season: 2027, via: "free_agent", byCommissioner: true, actorUserId: "commish" }));
  const out = await runWithClock(IN_SEASON, () => dynastyRosterMove(db, league, { id: fs[0].id, name: "B1" }, "commish", { add: null, drop: p("o1") }, { byCommissioner: true }));
  assert.equal((out as any).dropped, p("o1"));
});
