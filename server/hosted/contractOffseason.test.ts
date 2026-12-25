/**
 * Contract leagues, step 2, on the database: the rollover holds the deals that run out for the Decision
 * Window and writes its close; the offseason read prices Tag from the league's salaries and lists who still owes; each
 * decision writes the contract, the
 * league log and the history; the window's close lets go what is left; the notices go once; rookie deals sign at $1,
 * cost nothing in the Minors and their clock waits there. A keeper league is unchanged.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedLeagueAudit, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { hostedDraftSelectionsV2 } from "../../shared/models/hostedDraftsV2";
import { DraftEngineError } from "./core/errors";
import { rolloverSeason, rolloverUndoState } from "./rollover";
import { offseasonRead, decideContract, runContractOffseason } from "./contractOffseason";
import { contractFactsFor, capSheets } from "./contracts";
import { contractHistoryRows } from "./contractHistory";
import { populateRostersFromDraft } from "./rosterEngine";
import { activityFeed } from "./fun/commish";
import { EXTENSIONS_REMOVED, TENDERS_REMOVED } from "@shared/hosted/contractOffseason";

/** The rollover reads each player's dollars earned and stops when it cannot; here nobody has any on file. */
const NONE_EARNED = { earned: async () => new Map<string, number>() };

const DAY = 86_400_000;
const ROLL = Date.UTC(2027, 10, 5, 16, 0, 0);
let uniq = 7300;
const CONTRACTS = (extra: Record<string, unknown> = {}) => ({ calendar: { rollover: "2027-11-01" }, keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260, dropPct: 50, minorsPct: 50 }, contracts: { enabled: true, maxYears: 3, cutPenaltyPct: 50, ...extra } } });
const KEEPER = { calendar: { rollover: "2027-11-01" }, keepers: { count: 3, costType: "salary", raisePct: 10, salaryCap: { enabled: true, amount: 260, dropPct: 50 } } };
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };
/** A refusal's own words, as the website and the app print them. */
const words = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.message : String(e); } };

async function seed(db: any, settings: any, teams = 12, seasonYear = 2027) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Offseason League", leagueType: "dynasty", commissionerUserId: "c", teamCount: teams, seasonYear, inviteCode: `os-${uniq++}`, state: "in_season", settings }).returning();
  const ids: string[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `os-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  await db.execute(sql`INSERT INTO players (id, name, positions) VALUES ('judge', 'Aaron Judge', ARRAY['RF']), ('witt', 'Bobby Witt Jr.', ARRAY['SS']), ('soto', 'Juan Soto', ARRAY['LF']), ('skenes', 'Paul Skenes', ARRAY['SP']), ('kid', 'Kid Prospect', ARRAY['SS']), ('kid2', 'Other Prospect', ARRAY['C']) ON CONFLICT DO NOTHING`);
  return { league, ids };
}

async function sign(db: any, leagueId: string, franchiseId: string, playerId: string, salary: number, years: number, startSeason = 2027, slot = "bench", contractType = "standard") {
  await db.insert(hostedRosters).values({ leagueId, franchiseId, playerId, slot });
  await db.insert(hostedContractsV2).values({ leagueId, franchiseId, playerId, salary: String(salary), years, startSeason, contractType });
}

const leagueRow = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const deal = async (db: any, leagueId: string, playerId: string) => (await contractFactsFor(db, leagueId)).find((c) => c.playerId === playerId);

test("the Decision Window: the rollover holds what ran out; Tag priced and Let Go, logged and in the history; a request to extend or tender is refused; the close lets go the rest", async () => {
  const { db } = await createTestDb({ contractHistory: true });
  const d: any = db;
  // Restricted free agency saved on, as a league made before rules v2 holds it: it reads off, so no Tender is offered.
  const { league, ids } = await seed(d, CONTRACTS({ rfa: { enabled: true, compRound: 2, perTeam: 1 } }));
  const [A, B] = ids;
  await sign(d, league.id, A, "judge", 40, 1);
  await sign(d, league.id, A, "witt", 30, 1);
  await sign(d, league.id, A, "soto", 20, 1);
  for (const p of ["x1", "x2", "x3"]) await sign(d, league.id, A, p, 10, 3);
  await sign(d, league.id, B, "skenes", 25, 1);

  await rolloverSeason(d, league.id, "c", NONE_EARNED, ROLL);
  const lg = await leagueRow(d, league.id);
  assert.equal(lg.seasonYear, 2028);
  assert.equal(lg.settings.calendar.decisionClose, "2027-11-19");
  assert.equal((await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).length, 7, "nobody left at the rollover");

  await d.execute(sql`UPDATE players SET age = 34 WHERE id = 'judge'`);
  const read = await offseasonRead(d, lg, A, { nowMs: ROLL + DAY });
  assert.equal(read.on, true);
  assert.equal(read.window!.open, true);
  assert.equal(read.calendar!.current, "decision");
  assert.equal(read.canDecide, true);
  assert.deepEqual(read.players.map((p) => p.playerId), ["judge", "witt", "soto"]);
  const judge = read.players[0];
  assert.deepEqual(Object.keys(judge.choices).sort(), ["letGo", "tag"], "the window offers Tag or Let Go: no Extend, no Tender");
  assert.equal(judge.choices.tag.salary, 48, "120% of $40 beats the top-5 average at RF");
  assert.equal(judge.choices.tag.line, "A 1-year deal for 2028 at $48.");
  assert.deepEqual(read.owed.map((o) => [o.teamName, o.count]), [["T1", 3], ["T2", 1]]);
  assert.equal(read.owedLine, "2 teams still owe 4 decisions.");
  assert.deepEqual([read.owedTeams, read.owedDecisions], [2, 4], "the same two figures for a head");
  assert.deepEqual(read.players.map((p) => p.age), [34, null, null], "each row's age from the players table, null when unknown");
  assert.match(read.line, /3 deals that ran out still need a decision\. The Decision Window is open through Nov 19 \(13 days left\)\. Anyone not tagged then is let go into the Free-Agent Auction\./);
  assert.equal(read.help, "Each deal that ran out waits for your decision. Tag him for one year, or let him go into the Free-Agent Auction. Anyone not tagged when the window closes is let go.");

  // Extend and Tender left the rules: refused in plain words, for the manager and for the commissioner, and nothing is written.
  assert.equal(await code(decideContract(d, lg, A, "judge", { action: "extend", years: 2 }, "u1", ROLL + DAY)), "no_extensions");
  assert.equal(await words(decideContract(d, lg, A, "judge", { action: "extend", years: 2 }, "u1", ROLL + DAY)), EXTENSIONS_REMOVED);
  assert.equal(await code(decideContract(d, lg, A, "judge", { action: "extend", years: 1 }, "c", ROLL + DAY, { byCommissioner: true })), "no_extensions");
  assert.equal(await code(decideContract(d, lg, A, "judge", { action: "tender" }, "u1", ROLL + DAY)), "no_rfa");
  assert.equal(await words(decideContract(d, lg, A, "judge", { action: "tender" }, "u1", ROLL + DAY)), TENDERS_REMOVED);
  assert.equal(await code(decideContract(d, lg, A, "judge", { action: "sign" as any }, "u1", ROLL + DAY)), "bad_request");
  const j = await deal(d, league.id, "judge");
  assert.deepEqual([j!.salary, j!.years, j!.startSeason, j!.contractType], [40, 1, 2027, "standard"], "his deal is as it was");
  assert.equal(await code(decideContract(d, lg, A, "x1", { action: "tag" }, "u1", ROLL + DAY)), "not_held", "a deal that has years left");
  assert.equal(await code(decideContract(d, lg, B, "witt", { action: "tag" }, "u2", ROLL + DAY)), "not_found", "only his own team");

  // Tag: the price, one a team a season.
  const tag = await decideContract(d, lg, A, "witt", { action: "tag" }, "u1", ROLL + DAY);
  assert.deepEqual([tag.salary, tag.years, tag.term], [36, 1, "1 Year, 2028"]);
  assert.equal((await deal(d, league.id, "witt"))!.contractType, "franchise");
  assert.equal(await code(decideContract(d, lg, A, "witt", { action: "let_go" }, "u1", ROLL + DAY)), "not_held", "decided once");
  assert.equal(await code(decideContract(d, lg, A, "soto", { action: "tag" }, "u1", ROLL + DAY)), "no_tag");

  // Let Go: off the roster, into the pool.
  const go = await decideContract(d, lg, A, "soto", { action: "let_go" }, "u1", ROLL + DAY);
  assert.equal(go.action, "let_go");
  assert.equal((await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "soto")))).length, 0);
  assert.equal(await deal(d, league.id, "soto"), undefined);

  // The league log, the feed and the history.
  const actions = (await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id))).map((r: any) => r.action);
  for (const a of ["contract_tagged", "contract_let_go"]) assert.ok(actions.includes(a), a);
  for (const a of ["contract_extended", "contract_tendered"]) assert.ok(!actions.includes(a), `no ${a} row`);
  const feed = JSON.stringify(await activityFeed(d, league.id));
  assert.match(feed, /T1 tagged Bobby Witt Jr\. for 2028 at \$36/);
  assert.deepEqual((await contractHistoryRows(d, league.id, "judge")).map((r) => r.event), ["held"]);
  assert.deepEqual((await contractHistoryRows(d, league.id, "witt")).map((r) => r.event), ["held", "tagged"]);
  assert.deepEqual((await contractHistoryRows(d, league.id, "soto")).map((r) => r.event), ["held", "let_go"]);
  // A decision is a contract change: the rollover can no longer be undone here.
  assert.equal((await rolloverUndoState(d, await leagueRow(d, league.id), ROLL + DAY + 1000)).allowed, false);

  // After the close a manager cannot decide; the job lets go everyone not tagged.
  const late = ROLL + 15 * DAY;
  assert.equal(await code(decideContract(d, lg, B, "skenes", { action: "tag" }, "u2", late)), "window_closed");
  assert.deepEqual(await runContractOffseason(d, late), { leagues: 1, letGo: 2, notices: 0 });
  for (const gone of ["judge", "skenes"]) assert.equal((await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, gone)))).length, 0);
  assert.equal((await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "witt")))).length, 1, "the tagged player stays");
  const auto = (await contractHistoryRows(d, league.id, "skenes")).pop()!;
  assert.deepEqual([auto.event, auto.detail.auto], ["let_go", true]);
  assert.equal((await runContractOffseason(d, late)).letGo, 0, "once");
  assert.equal((await offseasonRead(d, await leagueRow(d, league.id), B, { nowMs: late })).owed.length, 0);
});

test("the tag: not two years running, and again after a year off; the commissioner decides for a team after the close; tags off leaves Tag out", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A, B] } = await seed(d, CONTRACTS(), 2);
  // Judge was tagged for 2027 (the season that just ended); Skenes was tagged for 2026 and sat out 2027.
  await sign(d, league.id, A, "judge", 40, 1, 2027, "bench", "franchise");
  await sign(d, league.id, A, "witt", 30, 1);
  await sign(d, league.id, B, "skenes", 25, 1);
  await d.insert(hostedLeagueAudit).values([
    { leagueId: league.id, actorUserId: "u1", action: "contract_tagged", payload: { playerId: "judge", franchiseId: A, forSeason: 2027 } },
    { leagueId: league.id, actorUserId: "u2", action: "contract_tagged", payload: { playerId: "skenes", franchiseId: B, forSeason: 2026 } },
  ]);
  await rolloverSeason(d, league.id, "c", NONE_EARNED, ROLL);
  const lg = await leagueRow(d, league.id);
  const read = await offseasonRead(d, lg, A, { nowMs: ROLL + DAY });
  const judge = read.players.find((p) => p.playerId === "judge")!;
  assert.equal(judge.choices.tag.allowed, false);
  assert.equal(judge.choices.tag.why, "He was tagged in 2027. The same player cannot be tagged two years running.");
  // The website's table asks for each player's worth: last season's dollars and Frank's for the season ahead.
  assert.equal(judge.worth, undefined, "not sent unless asked");
  const worth = await offseasonRead(d, lg, A, { nowMs: ROLL + DAY, worth: true, earned: async (_l, s) => new Map([["judge", s === lg.seasonYear - 1 ? 31.5 : 0]]), frank: async (_d, _l, s) => new Map([["judge", s === lg.seasonYear ? 22.4 : 0]]) });
  assert.deepEqual(worth.players.find((p) => p.playerId === "judge")!.worth, { earned: 31.5, value: 22.4 });
  assert.deepEqual(worth.players.find((p) => p.playerId === "witt")!.worth, { earned: null, value: null });
  assert.equal(await code(decideContract(d, lg, A, "judge", { action: "tag" }, "u1", ROLL + DAY)), "no_tag");
  assert.equal(await words(decideContract(d, lg, A, "judge", { action: "tag" }, "u1", ROLL + DAY)), "He was tagged in 2027. The same player cannot be tagged two years running.");
  const skenes = (await offseasonRead(d, lg, B, { nowMs: ROLL + DAY })).players[0];
  assert.equal(skenes.choices.tag.allowed, true, "tagged in 2026, not in 2027: he can be tagged again");
  assert.equal((await decideContract(d, lg, B, "skenes", { action: "tag" }, "u2", ROLL + DAY)).action, "tag");
  const late = ROLL + 20 * DAY;
  assert.equal((await offseasonRead(d, lg, A, { nowMs: late })).canDecide, false);
  assert.equal((await offseasonRead(d, lg, A, { nowMs: late, commissioner: true })).canDecide, true);
  const r = await decideContract(d, lg, A, "witt", { action: "tag" }, "c", late, { byCommissioner: true });
  assert.equal(r.salary, 36, "120% of $30");
  const log = (await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "contract_tagged")))).find((x: any) => x.payload.playerId === "witt");
  assert.equal(log.payload.byCommissioner, true);

  const off = await seed(d, CONTRACTS({ tags: false }), 2);
  await sign(d, off.league.id, off.ids[0], "soto", 20, 1);
  await rolloverSeason(d, off.league.id, "c", NONE_EARNED, ROLL);
  const soto = (await offseasonRead(d, await leagueRow(d, off.league.id), off.ids[0], { nowMs: ROLL + DAY })).players[0];
  assert.deepEqual([soto.choices.tag.allowed, soto.choices.tag.why], [false, "This league does not use the Franchise Tag."]);
});

test("the notices: the window's opening once a team, then its closing; nothing for a team with no held deal", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A, B] } = await seed(d, CONTRACTS(), 3);
  await sign(d, league.id, A, "judge", 40, 1);
  await sign(d, league.id, B, "witt", 30, 2);
  await rolloverSeason(d, league.id, "c", NONE_EARNED, ROLL);
  const notices = async (stage: string) => (await d.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "contract_offseason")))).filter((n: any) => n.payload.stage === stage);
  assert.equal((await runContractOffseason(d, ROLL + DAY)).notices, 1);
  assert.equal((await runContractOffseason(d, ROLL + DAY + 3_600_000)).notices, 0, "once");
  const [opened] = await notices("opened");
  assert.deepEqual([opened.userId, opened.payload.count, opened.payload.closesOn], ["u1", 1, "2027-11-19"]);
  assert.equal((await runContractOffseason(d, ROLL + 12 * DAY)).notices, 1);
  assert.equal((await notices("closing")).length, 1);
});

test("rookie deals: $1 for every pick for 3 seasons, nothing on the cap in the Minors, the clock waits there; a saved off signs them just the same", async () => {
  const { db } = await createTestDb({ contractHistory: true });
  const d: any = db;
  for (const rookieDeals of [true, false]) {
    const { league, ids: [A, B] } = await seed(d, CONTRACTS({ rookieDeals }), 2);
    const [draft] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "rookie", rounds: 3, pickClockSeconds: 3600, status: "complete", draftOrder: [A, B], completedAt: new Date(ROLL - 200 * DAY) }).returning();
    await d.insert(hostedDraftSelectionsV2).values([
      { draftId: draft.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: A, playerId: "kid" },
      { draftId: draft.id, pickNo: 5, round: 3, slotInRound: 1, franchiseId: B, playerId: "kid2" },
    ]);
    await populateRostersFromDraft(d, draft.id);
    const kid = await deal(d, league.id, "kid");
    const kid2 = await deal(d, league.id, "kid2");
    if (!rookieDeals) {
      // Not a choice: a league that saved Rookie Deals off signs rookie deals just the same.
      assert.deepEqual([kid!.salary, kid!.years, kid!.contractType], [1, 3, "rookie"]);
      continue;
    }
    assert.deepEqual([kid!.salary, kid!.years, kid!.contractType, kid2!.salary, kid2!.contractType], [1, 3, "rookie", 1, "rookie"], "the first pick and a third-round pick both sign for $1");
    assert.deepEqual((await contractHistoryRows(d, league.id, "kid")).map((r) => [r.event, r.detail.via]), [["signed", "rookie"]]);
    await d.update(hostedRosters).set({ slot: "minors" }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "kid")));
    const sheets = (await capSheets(d, league.id, 2027)).sheets;
    assert.equal(sheets.find((s) => s.franchiseId === A)!.salaries, 0, "$0 in the Minors");
    assert.equal(sheets.find((s) => s.franchiseId === B)!.salaries, 1);
    await rolloverSeason(d, league.id, "c", NONE_EARNED, ROLL);
    assert.equal((await deal(d, league.id, "kid"))!.startSeason, 2028, "a Minors season does not count");
    assert.equal((await deal(d, league.id, "kid2"))!.startSeason, 2027);
    const rows = await contractHistoryRows(d, league.id, "kid");
    assert.equal(rows[rows.length - 1].detail.rookieClock, true);
  }
});

test("a keeper league and a non-contract league are unchanged: no Decision Window, no decisions, the rollover as before", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids: [A] } = await seed(d, KEEPER, 2);
  await sign(d, league.id, A, "judge", 40, 1);
  const read = await offseasonRead(d, league, A, { nowMs: ROLL });
  assert.deepEqual([read.on, read.players.length, read.calendar], [false, 0, null]);
  assert.equal(await code(decideContract(d, league, A, "judge", { action: "let_go" }, "u1", ROLL)), "no_contracts");
  await rolloverSeason(d, league.id, "c", NONE_EARNED, ROLL);
  const lg = await leagueRow(d, league.id);
  assert.equal(lg.settings.calendar.decisionClose, undefined, "no Decision Window written");
  assert.equal((await runContractOffseason(d, ROLL + DAY)).leagues, 0);
  assert.equal((await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).length, 1, "a keeper league releases at its keeper cut, not here");
});

// The rookie clock goes by the season, not rollover day ────────────────

test("the rookie clock reads where a rookie deal spent most of the season: up all year but parked in a Minors spot at the rollover, his clock runs; down all year but up on rollover day, it waits", async () => {
  const { db } = await createTestDb({ contractHistory: true });
  const d: any = db;
  const { hostedLineups } = await import("../../shared/models/hostedRosters");
  const { rookieClockSlot } = await import("@shared/hosted/contractOffseason");
  assert.equal(rookieClockSlot("minors", undefined), "minors", "no daily lineups: today's spot decides, as before");
  assert.equal(rookieClockSlot("minors", { minors: 10, total: 150 }), "bench");
  assert.equal(rookieClockSlot("bench", { minors: 140, total: 150 }), "minors");
  const { league, ids: [A] } = await seed(d, CONTRACTS(), 2);
  await sign(d, league.id, A, "upkid", 1, 3, 2027, "minors", "rookie");
  await sign(d, league.id, A, "downkid", 1, 3, 2027, "bench", "rookie");
  // 150 days of the season: upkid in the outfield on 140 of them, downkid in MiLB on 140.
  const days = Array.from({ length: 150 }, (_, i) => new Date(Date.UTC(2027, 3, 1) + i * DAY).toISOString().slice(0, 10));
  await d.insert(hostedLineups).values(days.map((day, i) => ({ leagueId: league.id, franchiseId: A, periodKey: `D${day}`, assignments: i < 140 ? { OF: ["upkid"], MiLB: ["downkid"] } : { MiLB: ["upkid"], BN: ["downkid"] } })));
  await rolloverSeason(d, league.id, "c", NONE_EARNED, ROLL);
  assert.equal((await deal(d, league.id, "upkid"))!.startSeason, 2027, "he was up all year: the season counts");
  assert.equal((await deal(d, league.id, "downkid"))!.startSeason, 2028, "he was down all year: his years wait");
});
