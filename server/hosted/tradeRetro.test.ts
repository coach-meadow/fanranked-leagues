import { test } from "node:test";
import assert from "node:assert/strict";
import { countQueries, createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedPlayerValues } from "../../shared/models/hostedPlayerValues";
import { hostedTrades } from "../../shared/models/hostedTransactions";
import { addPlayer } from "./rosterEngine";
import { proposeTrade } from "./transactionEngine";
import { acceptAndSettle } from "./testTrades";
import { retroGrades, lineage } from "./tradeRetro";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 5, 10, 16, 0, 0);
const SEASON = 2027;

test("retro grades read each side by the league values on the day and today; lineage lists a player's stints and trades", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Retro League", commissionerUserId: "commish", teamCount: 2, seasonYear: SEASON, inviteCode: "retro-1", state: "in_season", settings: { faab: { budget: 100 } } }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) { const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `rt-${i}`, draftPosition: i + 1 }).returning(); ids.push(f.id); }
  const [fA, fB] = ids;
  await addPlayer(db, league.id, fA, "a-1", { season: SEASON });
  await addPlayer(db, league.id, fB, "b-1", { season: SEASON });
  // Values on the day of the deal and a month later: a-1 collapses, b-1 climbs.
  await db.insert(hostedPlayerValues).values([
    { leagueId: league.id, asOf: "2027-06-10", playerId: "a-1", dollars: "30", rank: 10 },
    { leagueId: league.id, asOf: "2027-06-10", playerId: "b-1", dollars: "20", rank: 30 },
    { leagueId: league.id, asOf: "2027-07-10", playerId: "a-1", dollars: "8", rank: 90 },
    { leagueId: league.id, asOf: "2027-07-10", playerId: "b-1", dollars: "26", rank: 20 },
  ]);
  const t = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA, assets: [{ from: fA, to: fB, kind: "player", playerId: "a-1" }, { from: fB, to: fA, kind: "player", playerId: "b-1" }], nowMs: NOW });
  await acceptAndSettle(db, t.id, fB, NOW);
  const grades = await retroGrades(db, league, { nowMs: Date.UTC(2027, 6, 12, 16, 0, 0) });
  const g = grades[t.id];
  assert.ok(g, "a grade for the executed trade");
  const a = g.sides.find((s) => s.franchiseId === fA)!, b = g.sides.find((s) => s.franchiseId === fB)!;
  assert.equal(a.then, -10); assert.equal(b.then, 10);
  assert.equal(a.now, 18); assert.equal(b.now, -18);
  assert.equal(g.favorsThen, fB);
  assert.equal(g.favorsNow, fA);
  assert.match(g.line, /T2 looked ahead on the day; T1 is ahead now by \$18/);
  const l = await lineage(db, league, "player", "a-1");
  const texts = l.steps.map((s) => s.text);
  // The test database has no roster history table, so the chain is the trade alone here.
  assert.ok(texts.includes("Traded from T1 to T2"), JSON.stringify(texts));
  assert.equal(l.steps.find((s) => s.text === "Traded from T1 to T2")!.tradeId, t.id);
});

test("each deal is read on its own day, from one values query however many deals there are", async () => {
  const { db, client } = await createTestDb();
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Retro Many", commissionerUserId: "commish", teamCount: 2, seasonYear: SEASON, inviteCode: "retro-2", state: "in_season", settings: {} }).returning();
  const [a, b] = await db.insert(hostedFranchises).values([1, 2].map((i) => ({ leagueId: league.id, name: `T${i}`, userId: `u${i}`, claimToken: `rm-${i}`, draftPosition: i }))).returning();
  await db.insert(hostedPlayerValues).values(["2027-06-01", "2027-06-10", "2027-06-20"].map((asOf, i) => ({ leagueId: league.id, asOf, playerId: "p1", dollars: String(10 * (i + 1)), rank: 1 })));
  const deal = (playerId: string, executedAt: string) => ({ leagueId: league.id, proposerFranchiseId: a.id, status: "executed", executedAt: new Date(executedAt), payload: { assets: [{ kind: "player", playerId, from: a.id, to: b.id }] } });
  const made = await db.insert(hostedTrades).values([
    deal("p1", "2027-06-05T16:00:00Z"), // between two snapshots: the one before it
    deal("p1", "2027-06-10T16:00:00Z"), // on a snapshot's day
    deal("p1", "2027-05-20T16:00:00Z"), // before any snapshot: no grade
    deal("nobody", "2027-06-10T16:00:00Z"), // never priced: no grade
  ] as any).returning();
  const n = countQueries(client);
  const nowMs = Date.UTC(2027, 6, 12, 16, 0, 0);
  const grades = await retroGrades(db, league, { nowMs });
  const many = n.q;
  assert.deepEqual(made.map((t: any) => { const s = grades[t.id]?.sides.find((x) => x.franchiseId === b.id); return s ? [s.then, s.now] : null; }), [[10, 30], [20, 30], null, null]);
  n.q = 0;
  await retroGrades(db, league, { nowMs, tradeIds: [made[0].id] });
  assert.ok(many <= n.q + 1, `four deals ran ${many} queries, one ran ${n.q}`);
});
