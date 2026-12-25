/**
 * Contract mode, step 1: the auction's wins wait 24 hours for their years, Set Years from the team's
 * slots, the job that signs the rest for 1 year, the commissioner's contract edit and its league log row, a rollover
 * that releases the contracts that run out and counts the rest down, its preview, and Undo Rollover for 48 hours. A
 * keeper league without contract mode is unchanged (its own suites run as before; the checks here pin the gates).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { hostedDraftSelectionsV2 } from "../../shared/models/hostedDraftsV2";
import { DraftEngineError } from "./core/errors";
import { populateRostersFromDraft } from "./rosterEngine";
import { setYearsRead, setContractYears, finalizeContractYears, contractFactsFor, contractYearsFor, contractRolloverFor } from "./contractMode";
import { setContractTerms, capSheets } from "./contracts";
import { rolloverPreview, rolloverSeason, rolloverUndoState, undoRollover } from "./rollover";
import { keeperCutState } from "./keeperCuts";
import { playerCostsFor } from "./keeperLedger";
import { activityFeed } from "./fun/commish";
import { contractHistoryRows, rolloverDealsFor } from "./contractHistory";
import { CONTRACT_YEARS_UNSET } from "@shared/hosted/contractMode";

/** The rollover reads each player's dollars earned and stops when it cannot; here nobody has any on file. */
const NONE_EARNED = { earned: async () => new Map<string, number>() };

const NOW = Date.UTC(2027, 3, 1, 18, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A season that starts well after NOW, so the league's days decide the Set Years deadline. */
const LATE_START = { calendar: { openingDay: "2027-04-20" } };
let uniq = 8800;
const CONTRACTS = (extra: Record<string, unknown> = {}) => ({ keepers: { count: 0, costType: "salary", raisePct: 10, salaryCap: { enabled: true, amount: 260, dropPct: 50 }, contracts: { enabled: true, maxYears: 3, cutPenaltyPct: 50, ...extra } } });
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

async function seed(db: any, settings: any, teams = 12, state = "in_season", seasonYear = 2027) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Contract League", leagueType: "dynasty", commissionerUserId: "c", teamCount: teams, seasonYear, inviteCode: `cm-${uniq++}`, state, settings }).returning();
  const ids: string[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `cm-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  return { league, ids };
}

/** A rostered player under contract; `unsetAt` makes it an auction win still waiting for its years, signed then. */
async function sign(db: any, leagueId: string, franchiseId: string, playerId: string, salary: number, years: number, startSeason: number, unsetAt?: number) {
  await db.insert(hostedRosters).values({ leagueId, franchiseId, playerId, slot: "bench" });
  await db.insert(hostedContractsV2).values({ leagueId, franchiseId, playerId, salary: String(salary), years, startSeason, contractType: unsetAt != null ? CONTRACT_YEARS_UNSET : "standard", ...(unsetAt != null ? { createdAt: new Date(unsetAt) } : {}) });
}

test("the auction's fill: each won lot waits for its years (a 1-year deal meanwhile); a keeper league's fill is unchanged", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  for (const [settings, unset] of [[CONTRACTS(), true], [{ keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260 } } }, false]] as const) {
    const { league, ids } = await seed(d, settings, 2);
    const [draft] = await d.insert(hostedDrafts).values({ leagueId: league.id, rounds: 1, pickClockSeconds: 3600, status: "complete", draftOrder: ids, completedAt: new Date(NOW) }).returning();
    await d.insert(hostedDraftSelectionsV2).values([
      { draftId: draft.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: ids[0], playerId: `won-a-${uniq}`, bid: "41" },
      { draftId: draft.id, pickNo: 2, round: 1, slotInRound: 2, franchiseId: ids[1], playerId: `won-b-${uniq}`, bid: "7" },
    ]);
    await populateRostersFromDraft(d, draft.id);
    const rows = await contractFactsFor(d, league.id);
    assert.equal(rows.length, 2);
    for (const r of rows) {
      assert.equal(r.years, 1, "a 1-year deal at the won price until the team picks");
      assert.equal(r.contractType, unset ? CONTRACT_YEARS_UNSET : "standard", unset ? "contract mode: years still to pick" : "keeper league: as before");
    }
    assert.deepEqual(rows.map((r) => r.salary).sort((a, b) => a - b), [7, 41]);
  }
});

test("Set Years: the holder picks within the league's 7 days from its slots; a full slot, another team, a closed window and a set deal are refused", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { ...CONTRACTS(), ...LATE_START });
  const [A, B] = ids;
  // 12 teams, 3-year deals: three slots. Team A already holds three.
  for (const p of ["v1", "v2", "v3"]) await sign(d, league.id, A, p, 30, 3, 2027);
  await sign(d, league.id, A, "won", 25, 1, 2027, NOW - HOUR);
  await sign(d, league.id, A, "day2", 11, 1, 2027, NOW - 25 * HOUR);
  await sign(d, league.id, A, "late", 9, 1, 2027, NOW - 7 * DAY - HOUR);

  const read = await setYearsRead(d, league, A, NOW);
  assert.equal(read.on, true);
  assert.deepEqual(read.players.map((p) => p.playerId), ["day2", "won"], "soonest deadline first; the one past its 7 days is gone; a day-old deal is still open (it was not, under the old 24 hours)");
  assert.deepEqual(read.players[1].choices, [1, 2], "no 3-year slot left");
  assert.equal(read.players[1].hoursLeft, 7 * 24 - 1);
  assert.equal(read.players[1].deadline, new Date(NOW - HOUR + 7 * DAY).toISOString());
  assert.equal(read.players[1].note, "$25 to start · 7 days left");
  assert.match(read.line, /in the next 6 days/);
  assert.match(read.help, /by the season's start or within 7 days of the auction, whichever comes first/);
  assert.deepEqual(read.slots.map((s) => [s.years, s.count, s.used, s.left]), [[3, 3, 3, 0], [2, 4, 0, 4], [1, null, 0, null]]);
  assert.match(read.line, /Pick the years for 2 players/);
  assert.equal((await setYearsRead(d, league, B, NOW)).players.length, 0);

  assert.equal(await code(setContractYears(d, league, A, "won", 3, "u1", NOW)), "no_slot");
  assert.equal(await code(setContractYears(d, league, B, "won", 2, "u2", NOW)), "not_found", "only the team holding him");
  assert.equal(await code(setContractYears(d, league, A, "late", 2, "u1", NOW)), "window_closed");
  assert.equal(await code(setContractYears(d, league, A, "won", 4, "u1", NOW)), "no_slot", "past the longest deal");

  const r = await setContractYears(d, league, A, "won", 2, "u1", NOW);
  assert.equal(r.term, "2 Years, 2027 to 2028");
  assert.deepEqual(r.slots.find((s) => s.years === 2), { years: 2, count: 4, used: 1, left: 3 });
  const [row] = await d.select().from(hostedContractsV2).where(and(eq(hostedContractsV2.leagueId, league.id), eq(hostedContractsV2.playerId, "won")));
  assert.equal(row.years, 2);
  assert.equal(row.contractType, "standard");
  assert.equal(Number(row.salary), 25, "the salary stays as won");
  assert.equal(await code(setContractYears(d, league, A, "won", 1, "u1", NOW)), "years_set");
  const audit = await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "contract_years_set")));
  assert.equal(audit.length, 1);
  assert.equal(audit[0].payload.years, 2);
  const feed = await activityFeed(d, league.id);
  assert.ok(feed.some((f: any) => /T1 signed .* for 2 years/.test(String(f.text ?? f.line ?? JSON.stringify(f)))), "the league sees the signing");
});

test("the Set Years deadline: the commissioner's days, and the season's start where it comes sooner", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  // Two days to assign years: a deal won three days ago is closed, one won yesterday has a day left.
  const two = await seed(d, { ...CONTRACTS({ assignYearsDays: 2 }), ...LATE_START }, 2);
  await sign(d, two.league.id, two.ids[0], "old", 9, 1, 2027, NOW - 3 * DAY);
  await sign(d, two.league.id, two.ids[0], "new", 9, 1, 2027, NOW - DAY - HOUR);
  const r2 = await setYearsRead(d, two.league, two.ids[0], NOW);
  assert.deepEqual(r2.players.map((p) => [p.playerId, p.hoursLeft]), [["new", 23]]);
  assert.match(r2.help, /within 2 days of the auction/);
  assert.equal(await code(setContractYears(d, two.league, two.ids[0], "old", 2, "u1", NOW)), "window_closed");
  // The season starts Apr 3 (midnight Eastern, 04:00 UTC): sooner than 7 days after an auction that ended Mar 31.
  const soon = await seed(d, { ...CONTRACTS(), calendar: { openingDay: "2027-04-03" } }, 2);
  const start = Date.UTC(2027, 3, 3, 4, 0, 0);
  await sign(d, soon.league.id, soon.ids[0], "won", 20, 1, 2027, NOW - DAY);
  const rs = await setYearsRead(d, soon.league, soon.ids[0], NOW);
  assert.equal(rs.players[0].deadline, new Date(start).toISOString(), "the season's start ends it");
  assert.equal(rs.players[0].hoursLeft, 34);
  assert.equal((await setContractYears(d, soon.league, soon.ids[0], "won", 2, "u1", start - 1)).years, 2, "open to the last moment before the season");
  await sign(d, soon.league.id, soon.ids[1], "missed", 20, 1, 2027, NOW - DAY);
  assert.equal(await code(setContractYears(d, soon.league, soon.ids[1], "missed", 2, "u2", start)), "window_closed");
  // An auction that ends after the season started still leaves a day.
  const after = await seed(d, { ...CONTRACTS(), calendar: { openingDay: "2027-03-25" } }, 2);
  await sign(d, after.league.id, after.ids[0], "won", 20, 1, 2027, NOW - HOUR);
  assert.equal((await setYearsRead(d, after.league, after.ids[0], NOW)).players[0].hoursLeft, 23);
});

test("the Set Years job signs every deal past its league's deadline for 1 year, once; open ones wait", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { ...CONTRACTS(), ...LATE_START }, 2);
  await sign(d, league.id, ids[0], "old", 10, 1, 2027, NOW - 7 * DAY - HOUR);
  await sign(d, league.id, ids[1], "new", 12, 1, 2027, NOW - HOUR);
  await sign(d, league.id, ids[1], "day2", 12, 1, 2027, NOW - 2 * DAY);
  // Another league gives its teams 2 days: the same two-day-old deal is past its deadline there.
  const two = await seed(d, { ...CONTRACTS({ assignYearsDays: 2 }), ...LATE_START }, 2);
  await sign(d, two.league.id, two.ids[0], "quick", 8, 1, 2027, NOW - 2 * DAY - HOUR);
  // And one whose season has started: the deal won before Opening Day closed with it.
  const begun = await seed(d, { ...CONTRACTS(), calendar: { openingDay: "2027-03-30" } }, 2);
  await sign(d, begun.league.id, begun.ids[0], "spring", 8, 1, 2027, Date.UTC(2027, 2, 27, 18, 0, 0));
  assert.deepEqual(await finalizeContractYears(d, NOW), { leagues: 3, players: 3 });
  assert.deepEqual(await finalizeContractYears(d, NOW), { leagues: 0, players: 0 }, "a second run finds nothing");
  assert.equal((await contractFactsFor(d, league.id)).find((c) => c.playerId === "day2")!.contractType, CONTRACT_YEARS_UNSET, "two days in, five to go");
  assert.equal((await contractFactsFor(d, two.league.id))[0].contractType, "standard");
  assert.equal((await contractFactsFor(d, begun.league.id))[0].contractType, "standard");
  const facts = await contractFactsFor(d, league.id);
  assert.equal(facts.find((c) => c.playerId === "old")!.contractType, "standard");
  assert.equal(facts.find((c) => c.playerId === "new")!.contractType, CONTRACT_YEARS_UNSET);
  const rows = await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "contract_years_defaulted")));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].payload.count, 1);
});

test("the commissioner edits any contract: salary, years, start and type, logged for the league; limits hold; a keeper league is refused", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, CONTRACTS(), 2);
  await sign(d, league.id, ids[0], "p1", 20, 1, 2027, NOW - HOUR);
  const out = await setContractTerms(d, league.id, "p1", { salary: 25, years: 3, contractType: "rookie" }, "c", { reason: "Fixing the auction" }, NOW);
  assert.equal(out.change, "Salary $20 to $25, 1 Year, 2027 to 3 Years, 2027 to 2029, Years Not Set to Rookie");
  assert.equal(out.yearsLeft, 3);
  const [row] = await d.select().from(hostedContractsV2).where(and(eq(hostedContractsV2.leagueId, league.id), eq(hostedContractsV2.playerId, "p1")));
  assert.deepEqual([Number(row.salary), row.years, row.startSeason, row.contractType], [25, 3, 2027, "rookie"]);
  const [log] = await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "contract_edited")));
  assert.equal(log.payload.reason, "Fixing the auction");
  const feed = await activityFeed(d, league.id);
  assert.ok(feed.some((f: any) => /Contract changed by the commissioner/.test(JSON.stringify(f))), "the league sees the edit");

  assert.equal(await code(setContractTerms(d, league.id, "p1", { years: 9 }, "c")), "bad_request");
  assert.equal(await code(setContractTerms(d, league.id, "p1", { years: 1, startSeason: 2025 }, "c")), "bad_request", "a contract that would already be over");
  assert.equal(await code(setContractTerms(d, league.id, "nobody", { salary: 5 }, "c")), "not_found");

  const keeper = await seed(d, { keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260 } } }, 2);
  await d.insert(hostedRosters).values({ leagueId: keeper.league.id, franchiseId: keeper.ids[0], playerId: "k1", slot: "bench" });
  await d.insert(hostedContracts).values({ leagueId: keeper.league.id, franchiseId: keeper.ids[0], playerId: "k1", salary: "10", years: 1, startSeason: 2027 });
  assert.equal(await code(setContractTerms(d, keeper.league.id, "k1", { years: 2 }, "c")), "no_contracts");
  assert.equal(await code(setContractYears(d, keeper.league, keeper.ids[0], "k1", 2, "u1", NOW)), "no_contracts");
  assert.equal((await setYearsRead(d, keeper.league, keeper.ids[0], NOW)).on, false);
});

test("years left ride beside the salary in contract mode; a keeper league's player lines are unchanged", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, CONTRACTS(), 2);
  await sign(d, league.id, ids[0], "p3", 30, 3, 2027);
  await sign(d, league.id, ids[0], "p1", 8, 1, 2027);
  const years = await contractYearsFor(d, league);
  assert.equal(years.get("p3")!.text, "3 Years Left");
  assert.equal(years.get("p1")!.text, "Final Year");
  const rosters = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const costs = await playerCostsFor(d, league, rosters);
  assert.equal(costs.get("p3")!.view!.years, "3 Years Left");
  assert.equal(costs.get("p3")!.view!.line, "Salary $30 · 3 Years Left");
  assert.equal(costs.get("p3")!.view!.keep, "$30", "no keeper raise in contract mode");

  const keeper = await seed(d, { keepers: { count: 0, costType: "salary", raisePct: 10, salaryCap: { enabled: true, amount: 260 } } }, 2);
  await d.insert(hostedRosters).values({ leagueId: keeper.league.id, franchiseId: keeper.ids[0], playerId: "k1", slot: "bench" });
  await d.insert(hostedContracts).values({ leagueId: keeper.league.id, franchiseId: keeper.ids[0], playerId: "k1", salary: "30", years: 1, startSeason: 2027 });
  assert.equal((await contractYearsFor(d, keeper.league)).size, 0);
  const kc = await playerCostsFor(d, keeper.league, await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, keeper.league.id)));
  assert.equal(kc.get("k1")!.view!.years, undefined);
  assert.equal(kc.get("k1")!.view!.line, "Salary $30");
});

test("a contract league runs no keeper cut (a dynasty salary league would run a release cut and raise)", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league } = await seed(d, CONTRACTS(), 2, "predraft", 2028);
  const st = keeperCutState({ ...league, settings: { ...league.settings, keepers: { ...league.settings.keepers, releaseSeason: 2028 } } }, []);
  assert.equal(st.applies, false);
  assert.equal(st.kind, null);
  const plain = keeperCutState({ ...league, settings: { keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260 }, releaseSeason: 2028 } } }, []);
  assert.equal(plain.kind, "releases", "without contract mode, the dynasty release cut is as before");
});

test("rollover: contracts that run out are held for the Decision Window, the rest count down; with no dollars earned on file no salary rises; preview first; Undo Rollover within 48 hours", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { ...CONTRACTS(), calendar: { rollover: "2027-11-01", openingDay: "2027-03-26" } }, 2);
  const [A, B] = ids;
  await sign(d, league.id, A, "one", 10, 1, 2027);
  await sign(d, league.id, A, "three", 40, 3, 2027);
  await sign(d, league.id, B, "two", 20, 2, 2026);
  await sign(d, league.id, B, "next", 15, 2, 2027);

  const plan = await contractRolloverFor(d, league, await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)));
  assert.deepEqual(plan!.expiring.map((c) => c.playerId).sort(), ["one", "two"]);
  assert.equal(plan!.countingDown, 2);
  const pv = await rolloverPreview(d, league.id);
  assert.equal(pv.released, 0, "step 2: nobody leaves at the rollover");
  assert.equal(pv.contracts!.line, "2 contracts run out: their teams decide in the Decision Window whether to tag each one or let him go before 2028. 2 contracts count down a year. No dollars earned are on file for 2027, so no salary rises.");
  assert.deepEqual(pv.contracts!.raises, { count: 0, total: 0, onFile: false });
  assert.equal(pv.keeperLeague, false);

  const ROLL = Date.UTC(2027, 10, 5, 12, 0, 0);
  const r = await rolloverSeason(d, league.id, "c", NONE_EARNED, ROLL);
  assert.equal(r.released, 0);
  const held = (await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).map((x: any) => x.playerId).sort();
  assert.deepEqual(held, ["next", "one", "three", "two"], "the deals that ran out stay on their teams for the Decision Window");
  const [lg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(lg.seasonYear, 2028);
  assert.equal(lg.settings.calendar.decisionClose, "2027-11-19", "the window closes 14 days after the rollover");
  const years = await contractYearsFor(d, lg);
  assert.equal(years.get("three")!.text, "2 Years Left");
  assert.equal(years.get("next")!.text, "Final Year");
  const sheet = (await capSheets(d, league.id, 2028, A)).sheets[0];
  assert.equal(sheet.salaries, 40, "no dollars earned on file for 2027: no raise at the rollover");

  // Undo within 48 hours puts the season, rosters and contracts back.
  const undo = await rolloverUndoState(d, lg, ROLL + HOUR);
  assert.equal(undo.allowed, true, String(undo.reason));
  assert.equal(undo.season, 2027);
  const late = await rolloverUndoState(d, lg, ROLL + 49 * HOUR);
  assert.equal(late.allowed, false);
  assert.match(String(late.reason), /48 hours/);
  const out = await undoRollover(d, lg, "c", ROLL + HOUR);
  assert.equal(out.season, 2027);
  const [back] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(back.seasonYear, 2027);
  assert.equal(back.state, "in_season");
  assert.deepEqual((await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).map((x: any) => x.playerId).sort(), ["next", "one", "three", "two"]);
  assert.equal((await contractFactsFor(d, league.id)).length, 4);
  assert.equal((await rolloverUndoState(d, back, ROLL + 2 * HOUR)).season, null, "nothing left to undo");
  const undone = await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "season_rollover_undone")));
  assert.equal(undone.length, 1);
});

test("the escalator at the rollover: a deal that continues rises by half of what he out-earned his salary by (a rookie deal by all of it), logged and in the history; Undo Rollover puts the old salaries back", async () => {
  const { db } = await createTestDb({ contractHistory: true });
  const d: any = db;
  const { league, ids } = await seed(d, { ...CONTRACTS({ rookieDeals: true }), calendar: { rollover: "2027-11-01", openingDay: "2027-03-26" } }, 2);
  const [A, B] = ids;
  await d.execute(sql`INSERT INTO players (id, name, positions) VALUES ('star', 'Bargain Star', ARRAY['SS']), ('kid', 'Kid Callup', ARRAY['OF']) ON CONFLICT DO NOTHING`);
  await sign(d, league.id, A, "star", 1, 3, 2027);      // paid $1, earned $30: $16
  await sign(d, league.id, A, "even", 30, 2, 2027);     // earned his salary exactly: no raise
  await sign(d, league.id, A, "bust", 40, 2, 2027);     // earned less: no raise, and never a cut
  await sign(d, league.id, A, "close", 10, 2, 2027);    // a $1 difference rounds up to $1
  await sign(d, league.id, A, "nofile", 5, 2, 2027);    // no dollars earned on file: no raise
  await sign(d, league.id, A, "walk", 2, 1, 2027);      // runs out: held, never raised
  await sign(d, league.id, B, "kid", 1, 3, 2027);       // a rookie deal up all season: the whole difference
  await sign(d, league.id, B, "farm", 1, 3, 2027);      // a rookie deal in a Minors spot: his clock waits, no raise
  await sign(d, league.id, B, "tag", 20, 2, 2027);      // a tag's salary is the tag rule's
  await d.update(hostedContractsV2).set({ contractType: "rookie" }).where(and(eq(hostedContractsV2.leagueId, league.id), inArray(hostedContractsV2.playerId, ["kid", "farm"])));
  await d.update(hostedContractsV2).set({ contractType: "franchise" }).where(and(eq(hostedContractsV2.leagueId, league.id), eq(hostedContractsV2.playerId, "tag")));
  await d.update(hostedRosters).set({ slot: "minors" }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "farm")));
  const earned = async (_league: any, season: number) => new Map<string, number>(season === 2027 ? [["star", 30], ["even", 30], ["bust", 12], ["close", 11], ["walk", 50], ["kid", 12.4], ["farm", 25], ["tag", 60]] : []);
  const salaries = async () => Object.fromEntries((await contractFactsFor(d, league.id)).map((c) => [c.playerId, c.salary]));
  const before = await salaries();

  const pv = await rolloverPreview(d, league.id, { earned });
  assert.deepEqual(pv.contracts!.raises, { count: 3, total: 28, onFile: true });
  assert.equal(pv.contracts!.line, "1 contract runs out: his team decides in the Decision Window whether to tag him or let him go before 2028. 8 contracts count down a year. 3 salaries rise, $28 in all.");
  assert.deepEqual(await salaries(), before, "the preview writes nothing");

  const ROLL = Date.UTC(2027, 10, 5, 12, 0, 0);
  await rolloverSeason(d, league.id, "c", { earned }, ROLL);
  const after = await salaries();
  assert.deepEqual([after.star, after.kid, after.close], [16, 13, 11], "$1 + ceil(29 / 2); $1 + ceil(11.4); $10 + ceil(1 / 2)");
  assert.deepEqual([after.even, after.bust, after.nofile, after.walk, after.farm, after.tag], [30, 40, 5, 2, 1, 20], "every other salary is as it was");
  const [lg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  // The books carry the new salary into every later season of the deal.
  const sheets = (await capSheets(d, league.id, 2028)).sheets;
  assert.equal(sheets.find((s) => s.franchiseId === A)!.salaries, 16 + 30 + 40 + 11 + 5);
  // The league log: one line a raise, and the rollover's own row counts them.
  const log = await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "contract_raised")));
  assert.deepEqual(log.map((r: any) => [r.payload.playerId, r.payload.from, r.payload.to, r.payload.raise, r.payload.season]).sort(), [["close", 10, 11, 1, 2027], ["kid", 1, 13, 12, 2027], ["star", 1, 16, 15, 2027]]);
  const feed = JSON.stringify(await activityFeed(d, league.id));
  assert.match(feed, /Salary raised at the rollover for Bargain Star \(T1\): \$1 to \$16, since he earned \$30 in 2027, and half the difference is added, rounded up/);
  assert.match(feed, /Salary raised at the rollover for Kid Callup \(T2\): \$1 to \$13, since he earned \$12\.40 in 2027, and a rookie deal adds the whole difference, rounded up/);
  const [roll] = await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "season_rollover")));
  assert.deepEqual([roll.payload.salariesRaised, roll.payload.raiseTotal], [3, 28]);
  // The contract history: the countdown at the salary he goes on at (with what he was paid), then the raise.
  const star = await contractHistoryRows(d, league.id, "star");
  assert.deepEqual(star.map((r) => [r.event, r.season, r.salary]), [["counted_down", 2028, 16], ["raised", 2028, 16]]);
  assert.deepEqual([star[0].detail.paid, star[1].detail.from, star[1].detail.raise, star[1].detail.earned, star[1].detail.earnedSeason], [1, 1, 15, 30, 2027]);
  assert.deepEqual((await contractHistoryRows(d, league.id, "even")).map((r) => [r.event, r.salary, r.detail.paid]), [["counted_down", 30, undefined]]);
  assert.deepEqual((await contractHistoryRows(d, league.id, "walk")).map((r) => r.event), ["held"]);
  assert.deepEqual((await rolloverDealsFor(d, league.id, 2027)).filter((x) => x.playerId === "star").map((x) => x.salary), [1], "the Front Office's Paid for 2027 is what he was paid, not the raise");

  // Undo Rollover: the old salaries are back, and the raise lines and history rows are gone with the rollover.
  const undo = await rolloverUndoState(d, lg, ROLL + HOUR);
  assert.equal(undo.allowed, true, String(undo.reason));
  await undoRollover(d, lg, "c", ROLL + HOUR);
  assert.deepEqual(await salaries(), before);
  assert.equal((await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "contract_raised")))).length, 0);
  assert.deepEqual(await contractHistoryRows(d, league.id, "star"), []);
  // The rollover can run again, and raises the same salaries once.
  await rolloverSeason(d, league.id, "c", { earned }, ROLL + 2 * HOUR);
  assert.deepEqual([(await salaries()).star, (await salaries()).kid], [16, 13]);
});

test("Undo Rollover: refused once contracts change; a keeper league's rollover can be undone too (every league, Nov 16 2026)", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { ...CONTRACTS(), calendar: { rollover: "2027-11-01" } }, 2);
  await sign(d, league.id, ids[0], "three", 40, 3, 2027);
  const ROLL = Date.UTC(2027, 10, 5, 12, 0, 0);
  await rolloverSeason(d, league.id, "c", NONE_EARNED, ROLL);
  const [lg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  await d.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "c", action: "contract_edited", payload: {}, createdAt: new Date(ROLL + HOUR) });
  const st = await rolloverUndoState(d, lg, ROLL + 2 * HOUR);
  assert.equal(st.allowed, false);
  assert.match(String(st.reason), /changed since the rollover/);
  assert.equal(await code(undoRollover(d, lg, "c", ROLL + 2 * HOUR)), "undo_not_allowed");

  const keeper = await seed(d, { keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260 } }, calendar: { rollover: "2027-11-01" } }, 2);
  await rolloverSeason(d, keeper.league.id, "c", {}, ROLL);
  const [klg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, keeper.league.id));
  assert.deepEqual([(await rolloverUndoState(d, klg, ROLL + HOUR)).allowed, (await rolloverUndoState(d, klg, ROLL + HOUR)).season], [true, 2027]);
  const kpv = await rolloverPreview(d, keeper.league.id);
  assert.equal(kpv.contracts, null, "no contract lines outside contract mode");
});

// Convert and Generate Salaries change the salary only ──────────────────

test("Convert Salaries in a contract league changes each salary only: no deal is extended, a held deal stays held, a paused rookie clock stays paused", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, CONTRACTS(), 2);
  await sign(d, league.id, ids[0], "mid", 20, 3, 2026);
  await sign(d, league.id, ids[0], "held", 10, 1, 2026);
  await sign(d, league.id, ids[1], "kid", 1, 3, 2028);
  const { salaryConversion } = await import("./salaryGen");
  const opts = { mode: "dollars", amount: 2, minSalary: 1, roundTo: 1 };
  const preview = await salaryConversion(d, league.id, opts, false, "c");
  await salaryConversion(d, league.id, opts, true, "c", preview.token);
  const rows = new Map((await contractFactsFor(d, league.id)).map((c) => [c.playerId, c]));
  assert.deepEqual([rows.get("mid")!.salary, rows.get("mid")!.years, rows.get("mid")!.startSeason], [22, 3, 2026], "a 2026 to 2028 deal still ends in 2028");
  assert.deepEqual([rows.get("held")!.salary, rows.get("held")!.startSeason], [12, 2026], "a deal that ran out stays in the Decision Window");
  assert.equal(rows.get("kid")!.startSeason, 2028, "a paused rookie clock stays paused");
  // A keeper cap league (no contracts) keeps its one-season salary row, as before.
  const keeper = await seed(d, { keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260 } } }, 2);
  await sign(d, keeper.league.id, keeper.ids[0], `k-${uniq}`, 5, 1, 2026);
  const { setSalary } = await import("./contracts");
  const saved = await setSalary(d, keeper.league.id, `k-${uniq}`, 7, "c");
  assert.deepEqual([Number(saved.salary), saved.startSeason], [7, 2027]);
});
