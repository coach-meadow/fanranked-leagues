import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { resetSchemaProbe } from "./schemaProbe";
import { describeResult, renderRecap, shortRecap, sendWeeklyRecaps, statLine, bestPickup, type RecapFacts } from "./fun/weeklyRecap";
import { winChance, swingCategories } from "./recap";

const NOW = Date.UTC(2027, 4, 10, 13, 0, 0); // Monday May 10 2027, 09:00 ET

function pc(cats: [string, number, number][]) {
  return cats.map(([cat, a, b]) => ({ cat, a, b, winner: a === b ? "tie" : ["ERA", "WHIP"].includes(cat) ? (a < b ? "a" : "b") : a > b ? "a" : "b" }));
}

test("the recap reads every score from the winner's side and never uses an em dash (hardening plan 5.2)", () => {
  const cats = describeResult({ franchiseA: "a", franchiseB: "b" }, { kind: "h2h_categories", perCategory: pc([["HR", 3, 5], ["R", 10, 12], ["SB", 2, 2], ["ERA", 3.1, 3.4]]) }, "Aces", "Bats");
  assert.equal(cats.winner, "b");
  assert.equal(cats.score, "2-1-1");
  const pts = describeResult({ franchiseA: "a", franchiseB: "b" }, { kind: "h2h_points", a: 188.25, b: 210.5 }, "Aces", "Bats");
  assert.equal(pts.score, "210.5 to 188.3");
  const bye = describeResult({ franchiseA: "a", franchiseB: null }, null, "Aces", null);
  assert.equal(bye.winner, "bye");
  const facts: RecapFacts = {
    leagueName: "Test League", week: 4, final: true, results: [cats, pts, bye], closest: cats, biggest: pts,
    pickup: { name: "Some Guy", owner: "Bats", line: "3 HR, 8 RBI" }, power: [{ name: "Bats", place: 1 }, { name: "Aces", place: 2 }], standings: [{ name: "Bats", record: "3-1-0" }, { name: "Aces", record: "1-3-0" }],
  };
  const text = renderRecap(facts);
  assert.match(text, /^Week 4 is in the books in Test League\./);
  assert.match(text, /Bats beat Aces 2-1-1\./);
  assert.match(text, /Bats beat Aces 210\.5 to 188\.3\./);
  assert.match(text, /Aces had the bye\./);
  assert.match(text, /Pickup of the week: Some Guy for Bats, with 3 HR, 8 RBI\./);
  assert.match(text, /Power rankings: 1\. Bats, 2\. Aces\./);
  assert.ok(!text.includes("\u2014"), "no em dashes");
  assert.ok(shortRecap(facts).length <= 500, "chat version fits the message limit");
});

test("win chance follows the lead and shrinks while days remain", () => {
  assert.equal(winChance(0, 3, 7), 50);
  assert.ok(winChance(3, 3, 7) > winChance(1, 3, 7), "a bigger lead is a bigger chance");
  assert.ok(winChance(2, 1, 7) > winChance(2, 6, 7), "the same lead is worth more late in the week");
  assert.equal(winChance(2, 0, 7), 100);
  assert.equal(winChance(-1, 0, 7), 0);
  const swing = swingCategories(pc([["HR", 10, 11], ["R", 30, 20], ["SB", 4, 4], ["ERA", 3.0, 3.2]]));
  assert.deepEqual(swing.map((s) => s.cat), ["HR", "SB", "ERA"]);
});

test("the daily sweep posts a final week once: chat, inbox rows, and a marker on the league", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Recap League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "recap-1", state: "in_season", kind: "dynasty", settings: { scoring: { format: "h2h_categories" } } } as any).returning();
  const [a] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Aces", userId: "u1", claimToken: "recap-ct-1", draftPosition: 1 }).returning();
  const [b] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Bats", userId: "u2", claimToken: "recap-ct-2", draftPosition: 2 }).returning();
  await db.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: a.id, franchiseB: b.id, startsOn: "2027-05-03", endsOn: "2027-05-09", status: "final", seasonYear: 2027,
    result: { kind: "h2h_categories", wins: 1, losses: 3, ties: 0, perCategory: pc([["HR", 3, 5], ["R", 10, 12], ["SB", 2, 4], ["ERA", 3.1, 3.4]]) } } as any);
  const first = await sendWeeklyRecaps(db as any, NOW);
  assert.equal(first.posted, 1);
  assert.equal(first.sent, 2, "both managers get an inbox row");
  const chat = await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.equal(chat.length, 1);
  assert.match(chat[0].body, /Week 1 recap\. Bats beat Aces 3-1-0\./);
  const rows = await db.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "weekly_recap")));
  assert.equal(rows.length, 2);
  assert.equal((rows[0].payload as any).week, "1");
  assert.match(String((rows[0].payload as any).text), /Week 1 is in the books in Recap League\./);
  const again = await sendWeeklyRecaps(db as any, NOW + 86_400_000);
  assert.equal(again.posted, 0, "a recapped week is never posted twice");
  const [after] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual((after.settings as any).recaps?.["1"], { season: 2027, on: "2027-05-10" }, "the mark names its season (KE4)");
});

test("C4: the recap tells the stored winner, so a stored tie never reads as a win", () => {
  // 10.3 - 0.1 reads 10.200000000000001 against 10.2: a float compare calls it a win; the engine stored a tie.
  const r = describeResult({ franchiseA: "a", franchiseB: "b" }, { kind: "h2h_points", a: 10.3 - 0.1, b: 10.2, winner: "tie" }, "Aces", "Bats");
  assert.equal(r.winner, "tie");
  const w = describeResult({ franchiseA: "a", franchiseB: "b" }, { kind: "h2h_points", a: 50, b: 40, winner: "a" }, "Aces", "Bats");
  assert.equal(w.winner, "a");
});

test("C5/P10: a pitcher pickup's line reads K_P and OUTS, in innings thirds", () => {
  assert.equal(statLine({ W: 1, K_P: 9, OUTS: 20 }), "1 W, 9 K, 6.2 IP");
  assert.equal(statLine({ HR: 2, RBI: 5, R: 3, SB: 1 }), "2 HR, 5 RBI, 3 R");
});

test("P10: the pickup of the week scores with the league's custom categories", () => {
  const settings = { scoring: { weights: { HR: 1, XHR: 10 }, customCats: [{ key: "XHR", label: "XHR", formula: "3B" }] } };
  const totals = new Map<string, any>([["p1", { HR: 2 }], ["p2", { "3B": 1 }]]);
  const best = bestPickup([{ franchiseId: "a", playerId: "p1" }, { franchiseId: "b", playerId: "p2" }], totals, settings);
  assert.equal(best?.playerId, "p2");
  assert.equal(best?.pts, 10);
});

test("a several-opponents week is one line a team, best and worst, and the short recap keeps the closest matchup", async () => {
  const { teamWeekResults } = await import("./fun/weeklyRecap");
  const ids = Array.from({ length: 10 }, (_, i) => `t${i}`);
  const names = new Map(ids.map((id, i) => [id, `T${i}`]));
  const rows: { matchup: any; result: any }[] = [];
  // Round robin of ten teams: the lower-numbered team scores more, so T0 goes 9-0 and T9 goes 0-9.
  for (let i = 0; i < 10; i++) for (let j = i + 1; j < 10; j++) rows.push({ matchup: { franchiseA: ids[i], franchiseB: ids[j] }, result: { kind: "h2h_points", a: 100 - i, b: 100 - j, winner: "a" } });
  const games = rows.map((r) => describeResult(r.matchup, r.result, names.get(r.matchup.franchiseA)!, names.get(r.matchup.franchiseB)!));
  const lines = teamWeekResults(rows, games, names);
  assert.equal(lines.length, 6);
  assert.deepEqual(lines.slice(0, 1).map((l) => l.line), ["T0 went 9-0."]);
  assert.equal(lines[5].line, "T9 went 0-9.");
  // One game a team is untouched.
  const one = rows.slice(0, 1);
  assert.deepEqual(teamWeekResults(one, games.slice(0, 1), names), games.slice(0, 1));
  const facts: RecapFacts = { leagueName: "L", week: 2, final: true, results: lines, closest: games[44], biggest: null, pickup: null, power: [], standings: [], median: null };
  const text = shortRecap(facts);
  assert.ok(text.length <= 480);
  assert.match(text, /Closest matchup/);
});

let recapSeq = 0;
async function recapLeague(db: any, settings: any, opts: { seasonYear?: number; windows?: { week: number; startsOn: string; endsOn: string }[] } = {}) {
  const [league] = await db.insert(hostedLeagues).values({ name: "Recap League", commissionerUserId: "c", teamCount: 2, seasonYear: opts.seasonYear ?? 2027, inviteCode: `rcp-${++recapSeq}`, state: "in_season", kind: "dynasty", settings: { scoring: { format: "h2h_categories" }, ...settings } } as any).returning();
  const [a] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Aces", userId: "u1", claimToken: `rcp-ct-${recapSeq}-1`, draftPosition: 1 }).returning();
  const [b] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Bats", userId: "u2", claimToken: `rcp-ct-${recapSeq}-2`, draftPosition: 2 }).returning();
  for (const w of opts.windows ?? []) {
    await db.insert(hostedMatchups).values({ leagueId: league.id, week: w.week, franchiseA: a.id, franchiseB: b.id, startsOn: w.startsOn, endsOn: w.endsOn, status: "final", seasonYear: opts.seasonYear ?? 2027,
      result: { kind: "h2h_categories", wins: 1, losses: 3, ties: 0, perCategory: pc([["HR", 3, 5], ["R", 10, 12], ["SB", 2, 4], ["ERA", 3.1, 3.4]]) } } as any);
  }
  return league;
}

test("KE4: last season's recap marks and inbox rows do not skip this season's weeks", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  // A league rolled over to 2027 still holds 2026's marks for weeks 1 to 5 (the old marks are the day they were posted).
  const league = await recapLeague(db, { recaps: { 1: "2026-04-06", 2: "2026-04-13", 5: { season: 2026, on: "2026-05-04" } } }, { windows: [{ week: 1, startsOn: "2027-05-03", endsOn: "2027-05-09" }] });
  await db.insert(hostedNotifications).values({ userId: "u1", leagueId: league.id, type: "weekly_recap", payload: { week: "1" }, scheduledAt: new Date("2026-04-07T13:00:00Z") });
  const r = await sendWeeklyRecaps(db as any, NOW);
  assert.equal(r.posted, 1, "week 1 of 2027 gets its recap");
  assert.equal(r.sent, 2, "both managers hear it, last season's week 1 notice aside");
  const [after] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual((after.settings as any).recaps, { 1: { season: 2027, on: "2027-05-10" } }, "the old season's marks are dropped");
  assert.equal((await sendWeeklyRecaps(db as any, NOW + 86_400_000)).posted, 0, "and this season's mark holds");
});

test("SP8: a week finalized late still gets its recap; SP7: a daily league gets one a week, not one a day", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  // Ended Tue May 4, six days before the sweep: past the old three-day window.
  const late = await recapLeague(db, {}, { windows: [{ week: 4, startsOn: "2027-04-28", endsOn: "2027-05-04" }] });
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(Date.UTC(2027, 4, 3 + i)).toISOString().slice(0, 10); return { week: 30 + i, startsOn: d, endsOn: d }; });
  const daily = await recapLeague(db, { schedule: { period: { kind: "daily" } } }, { windows: days });
  const r = await sendWeeklyRecaps(db as any, NOW);
  assert.equal(r.posted, 2);
  const chat = async (id: string) => (await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, id))).map((c: any) => c.body);
  assert.ok((await chat(late.id)).some((b: string) => /^Week 4 recap\./.test(b)));
  assert.deepEqual((await chat(daily.id)).map((b: string) => b.split(" recap.")[0]), ["Week 36"], "only the period that ends the week (Sunday May 9)");
});
