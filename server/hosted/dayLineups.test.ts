import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedLineups } from "../../shared/models/hostedRosters";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedScoringEvents } from "../../shared/models/hostedScoring";
import { startersOn, snapshotDay, sweepDaySnapshots, daysBetween, scoresByDay, dayKey, bestBallOn, bestBallStartersOn } from "./dayLineups";
import { previewWeek, resetDayTotalsCache } from "./seasonEngine";
import { etDate } from "./scoring/statSync";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 10060;
const shift = (iso: string, days: number) => { const t = new Date(`${iso}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + days); return t.toISOString().slice(0, 10); };

test("dynasty h2h scores each day from that day's seated starters; snapshots freeze closed days", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id VARCHAR, is_prospect BOOLEAN DEFAULT false)`);
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('c1','Cat One','NYY','{C}'), ('of1','Out One','BOS','{OF}'), ('of2','Out Two','SEA','{OF}'), ('of3','Out Three','LAD','{OF}'), ('p9','Nine','TB','{OF}')`);
  const today = etDate(Date.now());
  const d1 = shift(today, -1);
  const [league] = await d.insert(hostedLeagues).values({
    name: "Day Scoring", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: Number(today.slice(0, 4)), inviteCode: `ds-${uniq++}`, state: "in_season",
    settings: { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: { C: 1, OF: 2, BN: 1, IR: 1, MiLB: 1 } } },
  }).returning();
  assert.equal(scoresByDay(league), true);
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `ds-a-${uniq}`, draftPosition: 1 },
    { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `ds-b-${uniq}`, draftPosition: 2 },
  ]).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: "c1", slot: "C", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "of1", slot: "OF", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "of2", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "of3", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: B.id, playerId: "p9", slot: "OF", acquiredVia: "draft" },
  ]);
  await d.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: d1, endsOn: today, status: "scheduled" });
  const ev = (pid: string, date: string) => ({ sourceEventKey: `${pid}-${date}-hr`, gameDate: date, playerId: pid, stat: "HR", value: "1" });
  await d.insert(hostedScoringEvents).values([ev("c1", d1), ev("of1", d1), ev("of2", d1), ev("of3", d1), ev("c1", today), ev("of3", today), ev("p9", d1)]);

  // Live seat: C c1, OF of1 + one bench outfielder, the other on the bench.
  const live = await startersOn(d, league, A.id, today, today);
  assert.equal(live.length, 3); assert.ok(live.includes("c1") && live.includes("of1"));
  const benched = ["of2", "of3"].find((p) => !live.includes(p))!;
  // Yesterday has no snapshot: the roster held then, seated as it sits now.
  assert.deepEqual([...(await startersOn(d, league, A.id, d1, today))].sort(), [...live].sort());

  // Week totals: 3 starters yesterday + the starters who homered today, never the benched bat.
  const [row] = await previewWeek(d, league.id, 1);
  const hr = row.result.perCategory!.find((c) => c.cat === "HR")!;
  const expectToday = live.includes("of3") ? 2 : 1;
  assert.equal(hr.a, 3 + expectToday, `benched ${benched} must not count`);
  assert.equal(hr.b, 1);

  // Snapshot yesterday, then swap the outfielders: the closed day keeps its lineup.
  assert.equal(await snapshotDay(d, league, d1), 2);
  await d.update(hostedRosters).set({ slot: "OF" }).where(eq(hostedRosters.playerId, benched));
  const other = benched === "of2" ? "of3" : "of2";
  await d.update(hostedRosters).set({ slot: "bench" }).where(eq(hostedRosters.playerId, other));
  const frozen = await startersOn(d, league, A.id, d1, today);
  assert.ok(frozen.includes(other) && !frozen.includes(benched), "yesterday still counts the lineup that played");
  const nowLive = await startersOn(d, league, A.id, today, today);
  assert.ok(nowLive.includes(benched) && !nowLive.includes(other), "today follows the live seat");

  // The worker writes today's seat for every team.
  const sweep = await sweepDaySnapshots(d);
  assert.equal(sweep.leagues, 1); assert.equal(sweep.teams, 2);
  const snaps = await d.select().from(hostedLineups).where(eq(hostedLineups.periodKey, dayKey(today)));
  assert.equal(snaps.length, 2);
  assert.deepEqual(daysBetween("2026-09-03", "2026-09-06"), ["2026-09-03", "2026-09-04", "2026-09-05", "2026-09-06"]);
  await client.close?.();
});

test("best ball (P0, Sep 26 2026): each day counts the best legal lineup from the whole active roster, never the seat; a closed day picks from its snapshot; roto ignores the flag", async () => {
  resetSchemaProbe();
  resetDayTotalsCache();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id VARCHAR, is_prospect BOOLEAN DEFAULT false)`);
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('bb-c1','Cat','NYY','{C}'), ('bb-of1','Out One','BOS','{OF}'), ('bb-of2','Out Two','SEA','{OF}'), ('bb-of3','Out Three','LAD','{OF}'), ('bb-il','Hurt','TB','{OF}'), ('bb-p9','Nine','TB','{OF}')`);
  const today = etDate(Date.now());
  const d1 = shift(today, -1);
  const [league] = await d.insert(hostedLeagues).values({
    name: "Best Ball", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: Number(today.slice(0, 4)), inviteCode: `bb-${uniq++}`, state: "in_season",
    settings: { scoring: { format: "h2h_points", weights: { HR: 3, H: 1 } }, rules: { bestBall: true }, roster: { slots: { C: 1, OF: 2, BN: 1, IR: 1 } } },
  }).returning();
  assert.equal(bestBallOn(league), true);
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `bb-a-${uniq}`, draftPosition: 1 },
    { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `bb-b-${uniq}`, draftPosition: 2 },
  ]).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: "bb-c1", slot: "C", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "bb-of1", slot: "OF", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "bb-of2", slot: "OF", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "bb-of3", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "bb-il", slot: "il", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: B.id, playerId: "bb-p9", slot: "OF", acquiredVia: "draft" },
  ]);
  await d.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: d1, endsOn: today, status: "scheduled" });
  const ev = (pid: string, date: string, stat: string) => ({ sourceEventKey: `${pid}-${date}-${stat}`, gameDate: date, playerId: pid, stat, value: "1" });
  // Yesterday: the benched outfielder homered, a starter went hitless, the IL player homered too.
  await d.insert(hostedScoringEvents).values([ev("bb-c1", d1, "H"), ev("bb-of2", d1, "H"), ev("bb-of3", d1, "HR"), ev("bb-il", d1, "HR"), ev("bb-of3", today, "HR")]);

  const picked = await bestBallStartersOn(d, league, A.id, d1, today);
  assert.deepEqual([...picked].sort(), ["bb-c1", "bb-of2", "bb-of3"], "the homer off the bench starts; the hitless starter and the IL player sit");
  // The set seat still says of1 starts; scoring ignores it.
  assert.ok((await startersOn(d, league, A.id, d1, today)).includes("bb-of1"));
  const [row] = await previewWeek(d, league.id, 1);
  assert.equal(row.result.kind, "h2h_points");
  assert.equal(row.result.a, 1 + 1 + 3 + 3, "yesterday's best lineup plus today's");
  assert.equal(row.result.b, 0);

  // Snapshot yesterday, then drop the bench bat: the closed day still counts him, today does not.
  assert.equal(await snapshotDay(d, league, d1), 2);
  await d.delete(hostedRosters).where(eq(hostedRosters.playerId, "bb-of3"));
  resetDayTotalsCache();
  assert.ok((await bestBallStartersOn(d, league, A.id, d1, today)).includes("bb-of3"), "the snapshot's roster is the pool");
  assert.ok(!(await bestBallStartersOn(d, league, A.id, today, today)).includes("bb-of3"));
  const [after] = await previewWeek(d, league.id, 1);
  assert.equal(after.result.a, 5);

  // Roto never seats by best ball, and a league with the flag off scores the seat.
  assert.equal(bestBallOn({ ...league, settings: { ...league.settings, scoring: { format: "roto_5x5" } } }), false);
  assert.equal(bestBallOn({ ...league, settings: { ...league.settings, rules: { bestBall: false } } }), false);
  await client.close?.();
});

test("specialized and custom slots (Sep 26 2026): NA and TAXI hold players without scoring them; a custom slot seats and scores", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  // na1 has no MLB club (FA), so he fits NA; tx1 fits TAXI under a rule open to any age.
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('sc-c','Cat','NYY','{C}'), ('sc-lf','Left','BOS','{OF,LF}'), ('sc-cf','Center','SEA','{OF,CF}'), ('sc-na','Unsigned','FA','{SS}'), ('sc-tx','Rook','LAD','{2B}') ON CONFLICT (id) DO NOTHING`);
  const today = etDate(Date.now());
  const [league] = await d.insert(hostedLeagues).values({
    name: "Special Slots", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: Number(today.slice(0, 4)), inviteCode: `ss-${uniq++}`, state: "in_season",
    settings: {
      scoring: { format: "h2h_categories", categories: ["HR"] },
      roster: { slots: { C: 1, OF: 1, BN: 1, NA: 1, TAXI: 1 }, customSlots: [{ key: "X1", label: "Corner OF", eligible: ["LF", "RF"], count: 1 }] },
      rules: { roster: { taxi: { rookiesOnly: false, ageMax: 0 } } },
    },
  }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `ss-a-${uniq}`, draftPosition: 1 },
    { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `ss-b-${uniq}`, draftPosition: 2 },
  ]).returning();
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: "sc-c", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "sc-lf", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "sc-cf", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "sc-na", slot: "NA", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: A.id, playerId: "sc-tx", slot: "TAXI", acquiredVia: "draft" },
  ]);
  const live = (await startersOn(d, league, A.id, today, today)).sort();
  assert.deepEqual(live, ["sc-c", "sc-cf", "sc-lf"], "C, OF and the custom corner spot start; NA and TAXI do not");
  await snapshotDay(d, league, today);
  const [snap] = await d.select().from(hostedLineups).where(eq(hostedLineups.periodKey, dayKey(today)));
  const seats = snap.assignments as Record<string, string[]>;
  assert.deepEqual(seats.X1, ["sc-lf"]); assert.deepEqual(seats.OF, ["sc-cf"]);
  assert.deepEqual(seats.NA, ["sc-na"]); assert.deepEqual(seats.TAXI, ["sc-tx"]);
  // Week scoring counts the starters only: five homers hit, three count.
  await d.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: today, endsOn: today, status: "scheduled" });
  const ev = (pid: string) => ({ sourceEventKey: `${pid}-${today}-hr`, gameDate: today, playerId: pid, stat: "HR", value: "1" });
  await d.insert(hostedScoringEvents).values(["sc-c", "sc-lf", "sc-cf", "sc-na", "sc-tx"].map(ev));
  resetDayTotalsCache();
  const [row] = await previewWeek(d, league.id, 1);
  assert.equal(row.result.perCategory!.find((c) => c.cat === "HR")!.a, 3);
  await client.close?.();
});
