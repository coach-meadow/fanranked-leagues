import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { pickemView, submitPickem, startBracket, submitBracketEntry, voteBracket, closeBracketRound, bracketView, clearBracket, prospectCandidates } from "./sideGames";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 10010;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };
const reload = async (d: any, id: string) => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];

test("pick-em: head-to-head weeks open before they start, lock after, and score from final results", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Pickem League", kind: "dynasty", commissionerUserId: "c", teamCount: 4, seasonYear: 2027, inviteCode: `pk-${uniq++}`, state: "in_season", settings: { scoring: { format: "h2h_points" } } }).returning();
  const [A, B, C, D] = await d.insert(hostedFranchises).values(["Alpha", "Beta", "Gamma", "Delta"].map((n, i) => ({ leagueId: league.id, name: n, userId: `u${i + 1}`, claimToken: `pk-${n}-${uniq}`, draftPosition: i + 1 }))).returning();
  const [w1a, w1b] = await d.insert(hostedMatchups).values([
    { leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: "2027-04-05", endsOn: "2027-04-11", status: "final", result: { kind: "h2h_points", a: 9, b: 4, winner: "a" } },
    { leagueId: league.id, week: 1, franchiseA: C.id, franchiseB: D.id, startsOn: "2027-04-05", endsOn: "2027-04-11", status: "final", result: { kind: "h2h_points", a: 3, b: 7, winner: "b" } },
    { leagueId: league.id, week: 2, franchiseA: A.id, franchiseB: C.id, startsOn: "2027-04-12", endsOn: "2027-04-18", status: "scheduled", result: null },
    { leagueId: league.id, week: 2, franchiseA: B.id, franchiseB: D.id, startsOn: "2027-04-12", endsOn: "2027-04-18", status: "scheduled", result: null },
  ]).returning();
  const v0: any = await pickemView(d, league, "u1", "2027-04-01");
  assert.equal(v0.on, true); assert.equal(v0.mode, "h2h"); assert.equal(v0.open.key, "w1"); assert.equal(v0.open.matchups.length, 2);
  await submitPickem(d, league, "u1", "w1", { winners: { [w1a.id]: "a", [w1b.id]: "a" } }, "2027-04-01");
  await submitPickem(d, league, "u2", "w1", { winners: { [w1a.id]: "a", [w1b.id]: "b" } }, "2027-04-01");
  assert.equal(await code(submitPickem(d, league, "u3", "w2", { winners: {} }, "2027-04-01")), "locked");
  assert.equal(await code(submitPickem(d, league, "u3", "w1", { winners: { nope: "a" } }, "2027-04-01")), "bad_picks");
  const v1: any = await pickemView(d, league, "u1", "2027-04-08");
  assert.equal(v1.open.key, "w2"); assert.equal(v1.mine, null); assert.equal(v1.settledWeeks, 1);
  assert.deepEqual(v1.standings.map((s: any) => [s.team, s.points, s.of]), [["Beta", 2, 2], ["Alpha", 1, 2]]);
  assert.equal(v1.last.label, "Week 1");
  assert.equal(await code(submitPickem(d, league, "u1", "w1", { winners: { [w1a.id]: "b" } }, "2027-04-08")), "locked");
});

test("pick-em: other formats name the week's top team, settled from that week's standings", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Roto Pickem", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `pk-${uniq++}`, state: "in_season", settings: { scoring: { format: "roto_5x5", categories: ["HR", "SB"] } } }).returning();
  const [A] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `pk-a-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `pk-b-${uniq}`, draftPosition: 2 }]).returning();
  const v: any = await pickemView(d, league, "u1", "2027-06-09");
  assert.equal(v.mode, "top"); assert.equal(v.open.key, "2027-06-14"); assert.equal(v.open.teams.length, 2);
  await submitPickem(d, league, "u1", "2027-06-14", { top: A.id }, "2027-06-09");
  const v2: any = await pickemView(d, league, "u1", "2027-06-10");
  assert.deepEqual(v2.mine, { top: A.id }); assert.equal(v2.entered, 1);
  const later: any = await pickemView(d, league, "u1", "2027-06-22");
  assert.equal(later.settledWeeks, 1); assert.ok(later.standings.length === 1);
});

test("prospect bracket: seeded from rostered prospects, entries before round one closes, league votes decide rounds, entries score", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id VARCHAR, is_prospect BOOLEAN DEFAULT false)`);
  const vals = Array.from({ length: 10 }, (_, i) => `('p${i + 1}', 'Prospect ${i + 1}', 'SEA', ARRAY['OF'], ${i < 9 ? "true" : "false"})`).join(",");
  await client.exec(`INSERT INTO players (id, name, team, positions, is_prospect) VALUES ${vals}`);
  const [league] = await d.insert(hostedLeagues).values({ name: "Bracket League", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `br-${uniq++}`, state: "in_season", settings: { scoring: { format: "roto_5x5" } } }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "Alpha", userId: "c", claimToken: `br-a-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `br-b-${uniq}`, draftPosition: 2 }]).returning();
  await d.insert(hostedRosters).values(Array.from({ length: 10 }, (_, i) => ({ leagueId: league.id, franchiseId: i % 2 ? B.id : A.id, playerId: `p${i + 1}`, slot: "minors", acquiredVia: "draft" })));
  const ranks = { staff: new Map(Array.from({ length: 10 }, (_, i) => [`p${i + 1}`, (i + 1) * 10] as [string, number])), dynasty: new Map<string, number>() };
  const cands = await prospectCandidates(d, league, ranks);
  assert.equal(cands.length, 10); assert.equal(cands[0].id, "p1"); assert.equal(cands[9].id, "p10");
  assert.equal(await code(startBracket(d, league, "u2", 8, { ranks })), "forbidden");
  assert.equal(await code(startBracket(d, league, "c", 12, { ranks })), "bad_size");
  assert.equal(await code(startBracket(d, league, "c", 16, { ranks })), "bad_state");
  const b = await startBracket(d, league, "c", 8, { ranks, nowMs: Date.UTC(2027, 5, 1) });
  assert.deepEqual(b.seeds.map((s) => s.id), ["p1", "p8", "p4", "p5", "p2", "p7", "p3", "p6"]);
  let lg = await reload(d, league.id);
  assert.equal(await code(startBracket(d, lg, "c", 8, { ranks })), "bad_state");
  const view0: any = await bracketView(d, lg, "c");
  assert.equal(view0.entriesOpen, true); assert.equal(view0.pairs.length, 4); assert.equal(view0.roundName, "Quarterfinals");
  const entry = { picks: { r1: ["p1", "p5", "p2", "p3"], r2: ["p1", "p2"], r3: ["p2"] } };
  await submitBracketEntry(d, lg, "c", entry);
  await submitBracketEntry(d, lg, "u2", { picks: { r1: ["p8", "p4", "p7", "p6"], r2: ["p8", "p7"], r3: ["p8"] } });
  assert.equal(await code(submitBracketEntry(d, lg, "u2", { picks: { r1: ["p1"] } })), "bad_entry");
  await voteBracket(d, lg, "c", 0, "p8"); await voteBracket(d, lg, "u2", 0, "p8"); await voteBracket(d, lg, "u2", 1, "p5");
  assert.equal(await code(voteBracket(d, lg, "u2", 1, "p1")), "bad_vote");
  const view1: any = await bracketView(d, lg, "u2");
  assert.equal(view1.pairs[0].votesB, 2); assert.equal(view1.pairs[0].mine, "p8"); assert.equal(view1.entries, 2);
  // COMM-1: only the league owner runs the bracket, so only the owner's view offers its buttons.
  assert.equal(view0.canRun, true); assert.equal(view1.canRun, false);
  assert.equal(await code(closeBracketRound(d, lg, "u2")), "forbidden");
  const r1 = await closeBracketRound(d, lg, "c", Date.UTC(2027, 5, 8));
  assert.deepEqual(r1.results.r1, ["p8", "p5", "p2", "p3"]); assert.equal(r1.round, 2);
  lg = await reload(d, league.id);
  assert.equal(await code(submitBracketEntry(d, lg, "u2", entry)), "locked");
  const view2: any = await bracketView(d, lg, "c");
  assert.equal(view2.entriesOpen, false); assert.equal(view2.roundName, "Semifinals");
  assert.deepEqual(view2.standings.map((s: any) => [s.team, s.points]), [["Alpha", 3], ["Beta", 1]]);
  await closeBracketRound(d, lg, "c"); lg = await reload(d, league.id);
  const fin = await closeBracketRound(d, lg, "c"); lg = await reload(d, league.id);
  assert.ok(fin.champion); assert.equal(fin.round, 3);
  const chat = await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.ok(chat.some((m: any) => /wins it all/.test(m.body)));
  assert.equal(await code(voteBracket(d, lg, "c", 0, "p8")), "bad_state");
  await clearBracket(d, lg, "c"); lg = await reload(d, league.id);
  assert.equal((await bracketView(d, lg, "c") as any).bracket, null);
});


test("pick-em: opening a week posts one chat line, and only one", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Pickem Notice", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `pn-${uniq++}`, state: "in_season", settings: {} }).returning();
  const [A, B] = await d.insert(hostedFranchises).values(["Alpha", "Beta"].map((n, i) => ({ leagueId: league.id, name: n, userId: `n${i + 1}`, claimToken: `pn-${n}-${uniq}`, draftSlot: i + 1 }))).returning();
  await d.insert(hostedMatchups).values([{ leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: "2027-04-05", endsOn: "2027-04-11", status: "scheduled", result: null }]);
  await pickemView(d, league, "n1", "2027-04-01");
  await pickemView(d, league, "n2", "2027-04-02");
  const chat = await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  const lines = chat.filter((c: any) => String(c.body).startsWith("Pick-em is open for "));
  assert.equal(lines.length, 1);
  assert.match(lines[0].body, /0 of 2 have picked/);
});

test("pick-em: a league with several opponents a week offers each team one game, about teams/2 picks", async () => {
  const { pickemGames } = await import("./sideGames");
  const ids = ["t1", "t2", "t3", "t4", "t5", "t6"];
  const list: any[] = [];
  let n = 0;
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) list.push({ id: `g${n++}`, franchiseA: ids[i], franchiseB: ids[j] });
  const picks = pickemGames(list);
  assert.equal(picks.length, 3);
  const teams = picks.flatMap((m: any) => [m.franchiseA, m.franchiseB]);
  assert.equal(new Set(teams).size, 6);
  assert.deepEqual(pickemGames([...list].reverse()).map((m: any) => m.id), picks.map((m: any) => m.id), "stable whatever the row order");
  // One game each: nothing is filtered.
  const single = [{ id: "x", franchiseA: "t1", franchiseB: "t2" }, { id: "y", franchiseA: "t3", franchiseB: "t4" }];
  assert.equal(pickemGames(single), single);
});
