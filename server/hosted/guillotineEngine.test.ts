// test-isolation: own-process (failed when sharing a process with other hosted tests, Dec 2026: module state such as the schema probe outlives a file)
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { appendStatEvents } from "./scoring/ledger";
import { finalizeDueWeeks } from "./weekFinalize";
import { guillotineBoard, periodScores } from "./guillotineEngine";
import { teamLockOf, teamLockMessage } from "../../shared/hosted/leagueGuards";
import { guillotineCuts, leaguePeriods } from "../../shared/hosted/guillotine";
import { DEFAULT_SEASON_PLAN } from "../../shared/hosted/seasonPlan";
import { runWithClock } from "../lib/clock";
import { updateLeagueSettings } from "./leagueSettings";
import { withLeagueTypeFormat } from "./leagueSetup";
import { and } from "drizzle-orm";
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { playersOnWaivers, waiverInfo, runDueWaivers, waiverSettingsOf } from "./waiverEngine";
import { dynastyRosterMove } from "./fun/rosterMove";
import { submitWaiverClaim } from "./transactionEngine";
import { resetSchemaProbe } from "./schemaProbe";
import { nextRunAt } from "../../shared/hosted/waivers";

let uniq = 900;
const noonEt = (iso: string) => Date.parse(`${iso}T16:00:00Z`);
const finalOn = (date: string): any => ({ gamePk: 25, gameDate: date, status: "Final", homeTeamId: 1, awayTeamId: 2 });

/** Three teams over a two-week season (Mon Mar 29 to Sun Apr 11, 2027): one cut a week. */
async function seed(db: any, extra: any = {}) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Guillotine League", commissionerUserId: "commish", teamCount: 3, leagueType: "redraft",
    seasonYear: 2027, inviteCode: `gil-${uniq++}`, state: "in_season",
    settings: {
      guillotine: { enabled: true, ipPerWeek: 0 },
      scoring: { format: "roto_5x5", categories: ["HR", "SB"] },
      calendar: { openingDay: "2027-03-29", seasonEnd: "2027-04-11" },
      ...extra,
    },
  }).returning();
  const frs = await db.insert(hostedFranchises).values(["Ace", "Middle", "Last"].map((name, i) => ({
    leagueId: league.id, name, userId: `gu${i}`, claimToken: `gil-ct-${uniq}-${i}`, draftPosition: i + 1,
  }))).returning();
  for (const [i, f] of frs.entries()) {
    await db.insert(hostedRosters).values([
      { leagueId: league.id, franchiseId: f.id, playerId: `gil-${uniq}-h${i}`, slot: "OF" },
      { leagueId: league.id, franchiseId: f.id, playerId: `gil-${uniq}-b${i}`, slot: "BN" },
    ]);
  }
  const p = (i: number) => `gil-${uniq}-h${i}`;
  // Week 1: Ace leads both categories, Last trails both. Week 2: Middle trails Ace.
  await appendStatEvents(db, [
    { sourceEventKey: `gil${uniq}:a:HR`, gameDate: "2027-03-30", gamePk: 1, playerId: p(0), stat: "HR", value: 4 },
    { sourceEventKey: `gil${uniq}:a:SB`, gameDate: "2027-03-30", gamePk: 1, playerId: p(0), stat: "SB", value: 3 },
    { sourceEventKey: `gil${uniq}:m:HR`, gameDate: "2027-03-31", gamePk: 2, playerId: p(1), stat: "HR", value: 2 },
    { sourceEventKey: `gil${uniq}:m:SB`, gameDate: "2027-03-31", gamePk: 2, playerId: p(1), stat: "SB", value: 1 },
    { sourceEventKey: `gil${uniq}:l:HR`, gameDate: "2027-03-31", gamePk: 2, playerId: p(2), stat: "HR", value: 1 },
    { sourceEventKey: `gil${uniq}:a2:HR`, gameDate: "2027-04-06", gamePk: 3, playerId: p(0), stat: "HR", value: 3 },
    { sourceEventKey: `gil${uniq}:m2:HR`, gameDate: "2027-04-06", gamePk: 3, playerId: p(1), stat: "HR", value: 1 },
  ]);
  return { league, frs };
}

const reload = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const DAY = 86_400_000;
type TestDb = Awaited<ReturnType<typeof createTestDb>>;
async function cutAuditRow(db: TestDb["db"], leagueId: string) {
  const [row] = await db.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, leagueId), eq(hostedLeagueAudit.action, "guillotine_cut")));
  return { createdAt: new Date(row.createdAt).getTime(), playerIds: (row.payload as { playerIds?: string[] }).playerIds ?? [] };
}
/** The players on a team's roster, sorted. */
const rosterIds = async (db: TestDb["db"], franchiseId: string) => (await db.select().from(hostedRosters).where(eq(hostedRosters.franchiseId, franchiseId))).map((r) => r.playerId).sort();
/** Player rows for every rostered id in the league, plus one free agent nobody holds. */
async function addPlayers({ db, client }: TestDb, leagueId: string, freeAgent: string) {
  const ids = (await db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId))).map((r) => r.playerId);
  for (const id of [...ids, freeAgent]) await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('${id}', 'Player ${id}', 'NYY', '{OF}')`);
}
/** Cut period 1 (Last trails both categories) and return the league as saved, the cut players and when they clear. */
async function cutLast(db: TestDb["db"], leagueId: string, lastId: string) {
  const lastIds = await rosterIds(db, lastId);
  const r = await finalizeDueWeeks(db, { leagueId, nowMs: noonEt("2027-04-05"), gamesFor: async () => [finalOn("2027-04-04")] });
  assert.deepEqual(r.cuts.map((c) => c.franchiseId), [lastId]);
  const clearAt = (await cutAuditRow(db, leagueId)).createdAt + 2 * DAY;
  return { after: await reload(db, leagueId), lastIds, clearAt, hitter: lastIds.find((id) => id.endsWith("-h2"))! };
}

test("guillotine: the lowest roto team is cut once the period's games are final, its roster goes to waivers for the survivors to claim, and a re-run cuts nobody else", async () => {
  const { db } = await createTestDb();
  const { league, frs } = await seed(db);
  const lastIds = await rosterIds(db, frs[2].id);
  // During the period, and on the last day itself, nothing is cut.
  assert.equal((await finalizeDueWeeks(db, { leagueId: league.id, nowMs: noonEt("2027-04-04"), gamesFor: async () => [finalOn("2027-04-04")] })).cuts.length, 0);
  // The morning after, a game still in play holds the cut.
  const held = await finalizeDueWeeks(db, { leagueId: league.id, nowMs: noonEt("2027-04-05"), gamesFor: async () => [{ ...finalOn("2027-04-04"), status: "In Progress" }] });
  assert.equal(held.cuts.length, 0);
  assert.match(held.skipped.map((s) => s.why).join(), /guillotine: games not final/);

  const r = await finalizeDueWeeks(db, { leagueId: league.id, nowMs: noonEt("2027-04-05"), gamesFor: async () => [finalOn("2027-04-04")] });
  assert.deepEqual(r.cuts.map((c) => [c.period, c.franchiseId]), [[1, frs[2].id]]);
  const after = await reload(db, league.id);
  const [cut] = guillotineCuts(after.settings);
  assert.equal(cut.points, 2, "two roto points: last in HR and SB of three");
  assert.equal(cut.released, 2);
  assert.deepEqual(cut.scores.map((s: any) => s.franchiseId), [frs[0].id, frs[1].id, frs[2].id]);
  assert.equal((await db.select().from(hostedRosters).where(eq(hostedRosters.franchiseId, frs[2].id))).length, 0, "the cut team's whole roster is released");
  const chat = await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.ok(chat.some((m: any) => /Period 1 is final\. Last is cut with 2 roto points\. Its 2 players are on waivers now\. 2 teams remain\./.test(m.body)));

  const cutRow = await cutAuditRow(db, league.id);
  assert.deepEqual([...cutRow.playerIds].sort(), lastIds);
  const clearAt = cutRow.createdAt + 2 * DAY;
  const onWaivers = await playersOnWaivers(db, after, Date.now() + 1000);
  for (const id of lastIds) assert.ok(Math.abs(onWaivers.get(id)! - clearAt) < 60_000, `${id} is on waivers for 2 days`);
  const cleared = await playersOnWaivers(db, after, clearAt + 60_000);
  for (const id of lastIds) assert.equal(cleared.has(id), false, `${id} clears after the hold`);
  // Standard FAAB claims: a claim on a cut player is decided at the first run after the hold, the same as a drop.
  const hitter = lastIds.find((id) => id.endsWith("-h2"))!;
  const runsAt = Date.parse((await waiverInfo(db, after, Date.now() + 1000)).claimRunsAt[hitter]!);
  assert.equal(runsAt, nextRunAt(waiverSettingsOf(after), onWaivers.get(hitter)! - 1));
  assert.ok(runsAt >= onWaivers.get(hitter)! && runsAt - onWaivers.get(hitter)! < DAY);

  // The cut team is locked for good; the survivors are not.
  const lock = teamLockOf(after.settings, frs[2].id);
  assert.equal(lock?.by, "guillotine");
  assert.match(teamLockMessage("Last", lock!, true), /Your team was cut from the guillotine \(eliminated in period 1\)/);
  assert.equal(teamLockOf(after.settings, frs[1].id), null);

  // A second run the same day changes nothing.
  const again = await finalizeDueWeeks(db, { leagueId: league.id, nowMs: noonEt("2027-04-05"), gamesFor: async () => [finalOn("2027-04-04")] });
  assert.equal(again.cuts.length, 0);
  assert.equal(guillotineCuts((await reload(db, league.id)).settings).length, 1);
});

test("guillotine: the last cut crowns the champion, and the season closes on survival order", async () => {
  const { db } = await createTestDb();
  const { league, frs } = await seed(db);
  // Both periods are due at once (the job missed a week): the cuts land in order.
  const r = await finalizeDueWeeks(db, { leagueId: league.id, nowMs: noonEt("2027-04-12"), gamesFor: async (_d, from, to) => [finalOn(to), finalOn(from)] });
  assert.deepEqual(r.cuts.map((c) => [c.period, c.franchiseId]), [[1, frs[2].id], [2, frs[1].id]]);
  assert.deepEqual(r.closed, [league.id]);
  const after = await reload(db, league.id);
  assert.equal(after.state, "offseason");
  const history = (after.settings as any).history;
  assert.deepEqual(history[0].standings.map((s: any) => s.franchiseId), [frs[0].id, frs[1].id, frs[2].id]);
  const chat = await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.ok(chat.some((m: any) => /Ace is the last team standing and wins the league\./.test(m.body)));
});

test("guillotine board: periods, the live period with the team on the block, and the cuts", async () => {
  const { db } = await createTestDb();
  const { league, frs } = await seed(db);
  const live = await guillotineBoard(db, await reload(db, league.id), noonEt("2027-04-02"));
  assert.equal(live.enabled, true);
  if (!live.enabled) return;
  assert.deepEqual(live.periods.map((p) => [p.period, p.startsOn, p.endsOn, p.teams]), [[1, "2027-03-29", "2027-04-04", 3], [2, "2027-04-05", "2027-04-11", 2]]);
  assert.equal(live.live?.period, 1);
  assert.equal(live.live?.onTheBlock, frs[2].id);
  assert.deepEqual(live.live?.rows.map((r) => r.name), ["Ace", "Middle", "Last"]);
  assert.equal(live.live?.rows[0].categories?.HR.value, 4);
  await finalizeDueWeeks(db, { leagueId: league.id, nowMs: noonEt("2027-04-05"), gamesFor: async () => [finalOn("2027-04-04")] });
  const next = await guillotineBoard(db, await reload(db, league.id), noonEt("2027-04-07"));
  if (!next.enabled) return;
  assert.equal(next.periods[0].cut?.name, "Last");
  assert.equal(next.live?.period, 2);
  assert.deepEqual(next.alive.map((a) => a.name), ["Ace", "Middle"]);
  assert.equal(next.live?.onTheBlock, frs[1].id);
});

test("guillotine settings: the type is fixed at creation, the format stays roto or points, and the cuts are not a settings section", async () => {
  const { db } = await createTestDb();
  const { league } = await seed(db);
  await assert.rejects(updateLeagueSettings(db, league.id, { guillotine: { enabled: false } } as any, "commish"), /set when it is created/);
  await assert.rejects(updateLeagueSettings(db, league.id, { scoring: { format: "h2h_categories" } } as any, "commish"), /roto or points/);
  await assert.rejects(updateLeagueSettings(db, league.id, { guillotineCuts: [] } as any, "commish"), /unknown settings section/);
  const ok = await updateLeagueSettings(db, league.id, { guillotine: { enabled: true, ipPerWeek: 20 } } as any, "commish");
  assert.equal(ok.settings.guillotine.ipPerWeek, 20);
  assert.equal(ok.settings.guillotine.enabled, true);
  // Another league never becomes one.
  const { league: plain } = await seed(db, { guillotine: undefined });
  await assert.rejects(updateLeagueSettings(db, plain.id, { guillotine: { enabled: true } } as any, "commish"), /set when it is created/);
});

test("guillotine settings: a season plan that leaves too few weeks for the cuts is refused, and one that fits saves (X04)", async () => {
  const { db } = await createTestDb();
  const [league] = await db.insert(hostedLeagues).values({
    name: "Twelve Cuts", commissionerUserId: "commish", teamCount: 12, kind: "dynasty", leagueType: "redraft",
    seasonYear: 2027, inviteCode: `gil-${uniq++}`, state: "setup",
    settings: { guillotine: { enabled: true }, scoring: { format: "roto_5x5" }, schedule: { plan: DEFAULT_SEASON_PLAN } },
  }).returning();
  const row = async () => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  // The settings API takes any section; SettingsPatch types only the common ones.
  const planPatch = (plan: object): object => ({ schedule: { plan } });
  // Nov 1 2026: the 2027 plan is still open, whenever the suite runs.
  await runWithClock(Date.parse("2026-11-01T16:00:00Z"), async () => {
    // Only the plan changes: the season starting Aug 2 has 8 full weeks, too few for 11 cuts.
    await assert.rejects(updateLeagueSettings(db, league.id, planPatch({ ...DEFAULT_SEASON_PLAN, start: "custom", startDate: "2027-08-02" }), "commish"), /at most 9 teams/);
    const kept = await row();
    assert.notEqual((kept.settings as { calendar?: { openingDay?: string } }).calendar?.openingDay, "2027-08-02");
    assert.equal(leaguePeriods(kept).length, 11);
    // A plan that still fits the cuts saves.
    const ok = await updateLeagueSettings(db, league.id, planPatch({ ...DEFAULT_SEASON_PLAN, allStar: "skip" }), "commish");
    assert.equal(ok.settings.calendar.openingDay, "2027-03-25");
    assert.equal(leaguePeriods(await row()).length, 11);
  });
});

test("guillotine create: the league type turns the format on and checks the league it makes", () => {
  const made = withLeagueTypeFormat("guillotine", { scoring: { format: "roto_5x5" } }, { teamCount: 12, seasonYear: 2027 });
  assert.equal(made.guillotine.enabled, true);
  assert.deepEqual(withLeagueTypeFormat("redraft", { scoring: { format: "roto_5x5" } }, { teamCount: 12, seasonYear: 2027 }), { scoring: { format: "roto_5x5" } });
  assert.throws(() => withLeagueTypeFormat("guillotine", { scoring: { format: "h2h_points" } }, { teamCount: 12, seasonYear: 2027 }), /roto or points/);
  assert.throws(() => withLeagueTypeFormat("guillotine", { scoring: { format: "roto_5x5" } }, { teamCount: 40, seasonYear: 2027 }), /at most 27 teams/);
});

test("guillotine: First Come takes claims on the cut roster and the earliest claim wins (X05)", async () => {
  resetSchemaProbe();
  const t = await createTestDb();
  const { db } = t;
  const { league, frs } = await seed(db, { waivers: { mode: "continual", freeAgents: "instant", postDropDays: 0 } });
  const fa = `${league.id}-fa`;
  await addPlayers(t, league.id, fa);
  const { after, lastIds, clearAt, hitter } = await cutLast(db, league.id, frs[2].id);
  // The league keeps no post-drop hold, so the cut players wait the standard 2 days.
  const held = await playersOnWaivers(db, after, Date.now() + 1000);
  for (const id of lastIds) assert.ok(Math.abs(held.get(id)! - clearAt) < 60_000, `${id} is on waivers for 2 days`);
  // Middle claims first, then Ace: both are claims, decided when the hold clears.
  const middle = await dynastyRosterMove(db, after, { id: frs[1].id, name: "Middle" }, "gu1", { add: hitter, drop: null }, { byCommissioner: false });
  assert.ok("claimed" in middle);
  assert.ok(Math.abs(Date.parse(middle.processAt!) - clearAt) < 60_000, "decided when the hold clears");
  await new Promise((r) => setTimeout(r, 20));
  const ace = await dynastyRosterMove(db, after, { id: frs[0].id, name: "Ace" }, "gu0", { add: hitter, drop: null }, { byCommissioner: false });
  assert.ok("claimed" in ace);
  assert.equal((await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, hitter)))).length, 0, "nobody has him yet");
  // A free agent nobody let go still adds at once.
  const added = await dynastyRosterMove(db, after, { id: frs[0].id, name: "Ace" }, "gu0", { add: fa, drop: null }, { byCommissioner: false });
  assert.ok("added" in added);
  assert.equal(added.added, fa);
  // A manager's own drop here is not held (the league keeps 0 post-drop days): only the cut is.
  const bench = (await rosterIds(db, frs[0].id)).find((id) => id.endsWith("-b0"))!;
  await dynastyRosterMove(db, after, { id: frs[0].id, name: "Ace" }, "gu0", { add: null, drop: bench }, { byCommissioner: false });
  assert.equal((await playersOnWaivers(db, after, Date.now() + 1000)).has(bench), false);
  // Nothing runs inside the hold; once it clears the earliest claim wins.
  assert.equal((await runDueWaivers(db, Date.now() + DAY)).awarded, 0);
  assert.equal((await runDueWaivers(db, clearAt + 60_000)).awarded, 1);
  const [row] = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, hitter)));
  assert.equal(row.franchiseId, frs[1].id, "the first claim wins");
  const claims = await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id));
  assert.deepEqual(claims.map((c) => [c.franchiseId, c.status]).sort(), [[frs[0].id, "lost"], [frs[1].id, "won"]].sort());
});

test("guillotine: FAAB with Add at Once holds the cut roster too, so a survivor's add is a claim (X05)", async () => {
  resetSchemaProbe();
  const t = await createTestDb();
  const { db } = t;
  const { league, frs } = await seed(db, { waivers: { mode: "faab", freeAgents: "instant", postDropDays: 2 } });
  await addPlayers(t, league.id, `${league.id}-fa`);
  const { after, lastIds, clearAt, hitter } = await cutLast(db, league.id, frs[2].id);
  const held = await playersOnWaivers(db, after, Date.now() + 1000);
  for (const id of lastIds) assert.ok(Math.abs(held.get(id)! - clearAt) < 60_000, `${id} is on waivers`);
  const move = await dynastyRosterMove(db, after, { id: frs[1].id, name: "Middle" }, "gu1", { add: hitter, drop: null, bid: 3 }, { byCommissioner: false });
  assert.ok("claimed" in move);
});

test("a First Come league that holds nobody still takes no claims (X05 changes only guillotine leagues)", async () => {
  resetSchemaProbe();
  const t = await createTestDb();
  const { league, frs } = await seed(t.db, { guillotine: undefined, waivers: { mode: "continual", freeAgents: "instant", postDropDays: 0 } });
  const fa = `${league.id}-fa`;
  await addPlayers(t, league.id, fa);
  await assert.rejects(submitWaiverClaim(t.db, { leagueId: league.id, franchiseId: frs[0].id, playerId: fa, bid: 0 }), /adds free agents at once; there are no claims/);
});

test("guillotine period scores: a staff under the innings minimum loses the league's own pitcher rate category too (R6)", async () => {
  const { db } = await createTestDb();
  // XR27 = runs allowed per 27 outs, a pitcher rate (lower wins). 15 innings per week: 45 outs in the one-week period.
  const { league, frs } = await seed(db, {
    guillotine: { enabled: true, ipPerWeek: 15 },
    scoring: { format: "roto_5x5", categories: ["XR27", "W"], customCats: [{ key: "XR27", label: "XR27", formula: "27 * R_P / OUTS", pitcher: true, lowerIsBetter: true }] },
  });
  const arm = async (fid: string) => (await db.select().from(hostedRosters).where(eq(hostedRosters.franchiseId, fid))).find((r) => r.slot === "OF")!.playerId;
  const lines: [number, number, number][] = [[60, 8, 1], [60, 10, 0], [3, 0, 2]];
  for (const [i, f] of frs.entries()) {
    const pid = await arm(f.id);
    const [outs, runs, wins] = lines[i];
    await appendStatEvents(db, [
      { sourceEventKey: `r6:${pid}:OUTS`, gameDate: "2027-03-30", gamePk: 11, playerId: pid, stat: "OUTS", value: outs },
      { sourceEventKey: `r6:${pid}:R_P`, gameDate: "2027-03-30", gamePk: 11, playerId: pid, stat: "R_P", value: runs },
      { sourceEventKey: `r6:${pid}:W`, gameDate: "2027-03-30", gamePk: 11, playerId: pid, stat: "W", value: wins },
    ]);
  }
  const scored = await periodScores(db, league, leaguePeriods(league)[0], 1, frs.map((f: any) => f.id));
  // Last threw one inning, under the 15: it loses XR27 (its 0.00 no longer wins) as well as every built-in rate.
  assert.ok(scored.voids.get(frs[2].id)?.includes("XR27"));
  assert.ok(scored.voids.get(frs[2].id)?.includes("ERA"));
  assert.equal(scored.voids.get(frs[0].id), undefined);
  // XR27 Ace 3, Middle 2, Last 1; W Last 3, Ace 2, Middle 1. Before the fix Last took XR27 too (6 points) and Ace was 4.
  assert.deepEqual(scored.scores.map((s) => [s.franchiseId, s.points]), [[frs[0].id, 5], [frs[2].id, 4], [frs[1].id, 3]]);
});
