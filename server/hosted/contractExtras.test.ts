/**
 * Contract leagues, step 2b, on the database: arbitration (allocations, the minimums filled at the
 * close, raises landed once and logged), restricted free agency (gone since the rules of Nov 17 2026: refused, and the
 * notice), cap loans (this season only, never between seasons) and retained salary (kept on the giver's books for the
 * rest of the deal, refused past it or over the limit, taken off by a reversal). Each does nothing when off, and nothing
 * in a keeper league.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit, hostedDraftPicks, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { DraftEngineError } from "./core/errors";
import { rolloverSeason } from "./rollover";
import { offseasonRead, decideContract } from "./contractOffseason";
import { arbitrationRead, setArbitration, closeArbitration, runArbitration } from "./arbitration";
import { rfaRead, answerRfa, runRfa } from "./contractRfa";
import { contractFactsFor, capSheets } from "./contracts";
import { contractHistoryRows } from "./contractHistory";
import { proposeTrade, acceptTrade, reverseTrade } from "./transactionEngine";
import { settleTrade } from "./testTrades";
import { runWithClock } from "../lib/clock";

/** The rollover reads each player's dollars earned and stops when it cannot; here nobody has any on file. */
const NONE_EARNED = { earned: async () => new Map<string, number>() };

const DAY = 86_400_000;
const HOUR = 3_600_000;
const ROLL = Date.UTC(2027, 10, 5, 16, 0, 0);
let uniq = 9100;
const CONTRACTS = (extra: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => ({ calendar: { rollover: "2027-11-01" }, trades: { review: "none" }, keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260, dropPct: 50 }, contracts: { enabled: true, maxYears: 3, cutPenaltyPct: 50, ...extra } }, ...more });
const KEEPER = { calendar: { rollover: "2027-11-01" }, trades: { review: "none" }, keepers: { count: 3, costType: "salary", raisePct: 10, salaryCap: { enabled: true, amount: 260, dropPct: 50 }, contracts: { arbitration: { mode: "allocation" }, rfa: { enabled: true }, capLoans: true, retained: { enabled: true } } } };
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError || (e as any)?.code ? (e as any).code : String(e); } };

async function seed(db: any, settings: any, teams = 4, seasonYear = 2027) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Extras League", leagueType: "dynasty", commissionerUserId: "c", teamCount: teams, seasonYear, inviteCode: `cx-${uniq++}`, state: "in_season", settings }).returning();
  const ids: string[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `cx-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  await db.execute(sql`INSERT INTO players (id, name, positions) VALUES ('judge', 'Aaron Judge', ARRAY['RF']), ('witt', 'Bobby Witt Jr.', ARRAY['SS']), ('soto', 'Juan Soto', ARRAY['LF']), ('skenes', 'Paul Skenes', ARRAY['SP']), ('ohtani', 'Shohei Ohtani', ARRAY['DH']), ('raleigh', 'Cal Raleigh', ARRAY['C']) ON CONFLICT DO NOTHING`);
  return { league, ids };
}

async function sign(db: any, leagueId: string, franchiseId: string, playerId: string, salary: number, years: number, startSeason = 2027, contractType = "standard", createdAt?: number) {
  await db.insert(hostedRosters).values({ leagueId, franchiseId, playerId, slot: "bench" });
  await db.insert(hostedContractsV2).values({ leagueId, franchiseId, playerId, salary: String(salary), years, startSeason, contractType, ...(createdAt ? { createdAt: new Date(createdAt) } : {}) });
}

const leagueRow = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const deal = async (db: any, leagueId: string, playerId: string) => (await contractFactsFor(db, leagueId)).find((c) => c.playerId === playerId);
const actions = async (db: any, leagueId: string) => (await db.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, leagueId))).map((r: any) => r.action);

test("arbitration: allocations within the budget and per-team limits, hidden totals, minimums filled at the close, raises landed once", async () => {
  const { db } = await createTestDb({ contractHistory: true });
  const d: any = db;
  // A Live Free-Agent Auction, so arbitration keeps Jan 15 to Feb 1; a Blind Daily league's closes before Dec 1.
  const { league, ids } = await seed(d, CONTRACTS({ faAuction: "live", arbitration: { mode: "allocation", budgetPerTeam: 25, minPerTeam: 1, maxPerTeam: 3 } }));
  const [A, B, C, D] = ids;
  await sign(d, league.id, A, "judge", 40, 3);
  await sign(d, league.id, B, "witt", 30, 3);
  await sign(d, league.id, B, "soto", 20, 3);
  await sign(d, league.id, C, "skenes", 25, 3);
  await sign(d, league.id, D, "ohtani", 50, 3);
  await rolloverSeason(d, league.id, "c", NONE_EARNED, ROLL);
  const lg = await leagueRow(d, league.id);
  // The window: Jan 15 to Feb 1 of the season it leads into, after the Decision Window and before the Roster Deadline.
  const OPEN = Date.UTC(2028, 0, 20, 17), BEFORE = Date.UTC(2028, 0, 10, 17), AFTER = Date.UTC(2028, 1, 3, 17);

  const read = await arbitrationRead(d, lg, A, { nowMs: OPEN });
  assert.equal(read.on, true);
  assert.equal(read.window!.open, true);
  assert.equal(read.canAllocate, true);
  assert.equal(read.show, true, "the Team tab shows it while the window is open");
  assert.equal((await arbitrationRead(d, lg, A, { nowMs: BEFORE })).show, false, "nothing on the Team tab before it opens");
  const early = await arbitrationRead(d, lg, C, { nowMs: BEFORE, commissioner: true });
  assert.deepEqual([early.canAllocate, early.show], [false, false], "the commissioner's hand starts when the window opens, not at the rollover");
  assert.equal(await code(setArbitration(d, lg, C, "witt", 1, "u3", BEFORE, { byCommissioner: true })), "window_closed");
  assert.deepEqual(read.teams.map((t) => t.teamName), ["T2", "T3", "T4"], "every other team, never your own");
  assert.equal(read.budgetLine, "$25 of $25 left. At least $1 and at most $3 on each other team.");
  assert.match(read.owedLine ?? "", /You still owe \$3 across 3 teams/);
  assert.equal(read.teams[0].players[0].total, null, "totals stay hidden from a manager");

  assert.equal(await code(setArbitration(d, lg, A, "judge", 2, "u1", OPEN)), "bad_request", "never on your own player");
  assert.equal(await code(setArbitration(d, lg, A, "witt", 2, "u1", BEFORE)), "window_closed");
  await setArbitration(d, lg, A, "witt", 2, "u1", OPEN);
  assert.equal(await code(setArbitration(d, lg, A, "soto", 2, "u1", OPEN)), "bad_request", "at most $3 on one team's players");
  await setArbitration(d, lg, A, "soto", 1, "u1", OPEN);
  await setArbitration(d, lg, A, "skenes", 2, "u1", OPEN);
  await setArbitration(d, lg, B, "judge", 3, "u2", OPEN);
  const mine = await arbitrationRead(d, lg, A, { nowMs: OPEN });
  assert.equal(mine.budget.left, 20);
  const salaryOn = (r: typeof mine, id: string) => r.teams.flatMap((t) => t.players).find((p) => p.playerId === id)!;
  assert.equal(salaryOn(mine, "witt").withMine, salaryOn(mine, "witt").salary + 2, "his salary with my dollars");
  assert.equal(salaryOn(mine, "ohtani").withMine, null, "none of mine on him");
  const keepers = lg.settings.keepers;
  const cappedLg = { ...lg, settings: { ...lg.settings, keepers: { ...keepers, contracts: { ...keepers.contracts, arbitration: { ...keepers.contracts.arbitration, raiseCapAmount: 1 } } } } };
  const capped = await arbitrationRead(d, cappedLg, A, { nowMs: OPEN });
  assert.equal(salaryOn(capped, "witt").withMine, salaryOn(capped, "witt").salary + 1, "never past the league's raise limit");
  assert.match(mine.owedLine ?? "", /\$1 across 1 team/, "T4 still owed");
  const commish = await arbitrationRead(d, lg, null, { nowMs: OPEN, commissioner: true });
  assert.equal(commish.teams.length, 0, "the commissioner without a team lists nothing in allocation mode");
  assert.equal((await arbitrationRead(d, lg, C, { nowMs: OPEN, commissioner: true })).teams.find((t) => t.teamName === "T2")!.players.find((p) => p.playerId === "witt")!.total, 2, "the commissioner sees totals");
  // A commissioner who also runs a team bids blind like everyone else until the close.
  const ownerCommish = (await arbitrationRead(d, lg, C, { nowMs: OPEN, commissioner: true, holdsTeam: true })).teams.find((t) => t.teamName === "T2")!.players.find((p) => p.playerId === "witt")!;
  assert.deepEqual([ownerCommish.total, ownerCommish.raise], [null, null], "no totals or raise for a commissioner with a team");

  // The close: A owes T4 $1, B owes T3 and T4, C and D owe everyone; each lands on that team's highest-paid player.
  assert.equal(await closeArbitration(d, league.id, OPEN), 0, "not before the close");
  // Opening Day ends the commissioner's hand: in season there is no card and no fixing a team's dollars.
  const AUG = Date.UTC(2028, 7, 14, 17);
  const inSeason = await arbitrationRead(d, lg, C, { nowMs: AUG, commissioner: true });
  assert.deepEqual([inSeason.window!.seasonStarted, inSeason.canAllocate, inSeason.show], [true, false, false]);
  assert.equal(await code(setArbitration(d, lg, C, "witt", 1, "u3", AUG, { byCommissioner: true })), "window_closed");
  const preseason = await arbitrationRead(d, lg, C, { nowMs: AFTER, commissioner: true });
  assert.deepEqual([preseason.canAllocate, preseason.show], [true, true], "between the close and Opening Day the commissioner can still fix it");
  const raised = await closeArbitration(d, league.id, AFTER);
  assert.ok(raised >= 4);
  // judge: B's 3 + C's 1 + D's 1 = 5; witt: A's 2 + C's 1 + D's 1 = 4 (the top-paid at T2); soto: A's 1.
  assert.deepEqual([(await deal(d, league.id, "judge"))!.salary, (await deal(d, league.id, "witt"))!.salary, (await deal(d, league.id, "soto"))!.salary], [45, 34, 21]);
  assert.equal(await closeArbitration(d, league.id, AFTER + HOUR), 0, "once a season");
  assert.equal((await actions(d, league.id)).filter((a: string) => a === "arbitration_applied").length, 1);
  const hist = await contractHistoryRows(d, league.id, "judge");
  assert.equal(hist.at(-1)!.event, "arbitrated");
  const after = await arbitrationRead(d, await leagueRow(d, league.id), A, { nowMs: AFTER });
  assert.equal(after.applied, true);
  assert.equal(after.results.find((r) => r.playerId === "judge")!.raise, 5);
  assert.equal(after.show, true, "the raises show until Opening Day");
  assert.equal((await arbitrationRead(d, await leagueRow(d, league.id), A, { nowMs: AUG })).show, false, "and leave the Team tab in season");
  assert.equal(await code(setArbitration(d, lg, A, "witt", 1, "u1", AFTER)), "window_closed");
  assert.deepEqual(await runArbitration(d, AFTER + 2 * HOUR), { leagues: 1, raised: 0 });
});

test("arbitration is nothing when off, and nothing in a keeper league", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const off = await seed(d, CONTRACTS());
  await sign(d, off.league.id, off.ids[1], "witt", 30, 3);
  const OPEN = Date.UTC(2027, 0, 20, 17);
  assert.equal((await arbitrationRead(d, off.league, off.ids[0], { nowMs: OPEN })).on, false);
  assert.equal(await code(setArbitration(d, off.league, off.ids[0], "witt", 1, "u1", OPEN)), "no_arbitration");
  assert.equal(await closeArbitration(d, off.league.id, Date.UTC(2027, 2, 1)), 0);
  const keeper = await seed(d, KEEPER);
  await sign(d, keeper.league.id, keeper.ids[1], "witt", 30, 1);
  assert.equal((await arbitrationRead(d, keeper.league, keeper.ids[0], { nowMs: OPEN })).on, false, "a keeper league with the knob stored still runs none");
  assert.equal(await code(setArbitration(d, keeper.league, keeper.ids[0], "witt", 1, "u1", OPEN)), "no_arbitration");
  assert.equal((await rfaRead(d, keeper.league, keeper.ids[0])).on, false);
});

test("restricted free agency left the rules (Nov 17 2026): a league that saved it on has no Tender, a tender and an answer are refused, and the job touches nothing", async () => {
  const { db } = await createTestDb({ contractHistory: true });
  const d: any = db;
  const { league, ids } = await seed(d, CONTRACTS({ rfa: { enabled: true, compRound: 2, perTeam: 1 } }));
  const [A, B] = ids;
  await sign(d, league.id, A, "judge", 40, 1);
  await sign(d, league.id, A, "witt", 30, 1);
  for (const [season, round] of [[2028, 1], [2028, 2]]) await d.insert(hostedDraftPicks).values({ leagueId: league.id, season, round, originalFranchiseId: B, currentFranchiseId: B });
  await rolloverSeason(d, league.id, "c", NONE_EARNED, ROLL);
  const lg = await leagueRow(d, league.id);
  const T = ROLL + DAY;

  const read = await offseasonRead(d, lg, A, { nowMs: T });
  assert.deepEqual(Object.keys(read.players[0].choices).sort(), ["letGo", "tag"], "no Tender choice");
  assert.equal(await code(decideContract(d, lg, A, "judge", { action: "tender" }, "u1", T)), "no_rfa");
  assert.equal((await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "judge")))).length, 1, "he stays held");
  assert.equal((await rfaRead(d, lg, A, { nowMs: T })).on, false);

  // A tender logged before the rules changed, and a signing by another team after it: nothing opens, nothing moves.
  await decideContract(d, lg, A, "judge", { action: "let_go" }, "u1", T);
  await d.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "u1", action: "contract_tendered", createdAt: new Date(T), payload: { playerId: "judge", franchiseId: A, forSeason: 2028, compRound: 2 } });
  const SIGN = Date.UTC(2028, 2, 20, 18);
  await sign(d, league.id, B, "judge", 14, 1, 2028, "unset", SIGN);
  assert.equal((await rfaRead(d, lg, A, { nowMs: SIGN + 2 * HOUR })).on, false);
  assert.equal(await code(answerRfa(d, lg, A, "judge", "match", "u1", SIGN + 3 * HOUR)), "no_rfa");
  assert.deepEqual(await runRfa(d, SIGN + 30 * HOUR), { leagues: 0, picks: 0, notices: 0 });
  assert.equal((await deal(d, league.id, "judge"))!.franchiseId, B, "the signing team keeps him");
  const picks = await d.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.leagueId, league.id));
  assert.ok(picks.filter((p: any) => p.originalFranchiseId === B).every((p: any) => p.currentFranchiseId === B), "no pick is taken");
  assert.equal((await d.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, league.id), sql`${hostedNotifications.payload}->>'stage' = 'rfa_offer'`))).length, 0);
  const acts = await actions(d, league.id);
  for (const gone of ["contract_rfa_matched", "contract_rfa_compensated"]) assert.ok(!acts.includes(gone), gone);
});

test("cap loans: this season only, only in season; retained salary: on the giver's books for the rest of the deal, limits, reversal", async () => {
  const { db } = await createTestDb({ contractHistory: true });
  const d: any = db;
  const { league, ids } = await seed(d, CONTRACTS({ capLoans: true, retained: { enabled: true, maxPct: 50, seasons: 0 } }));
  const [A, B] = ids;
  await sign(d, league.id, A, "judge", 40, 3);
  await sign(d, league.id, A, "witt", 30, 1);
  await sign(d, league.id, B, "soto", 10, 1);
  const JULY = Date.UTC(2027, 6, 1, 16), NOV = Date.UTC(2027, 10, 3, 16);
  const loan = (season: number) => [{ kind: "cap_space" as const, amount: 20, season, from: A, to: B }, { kind: "player" as const, playerId: "soto", from: B, to: A }];
  assert.match(String(await runWithClock(JULY, () => proposeTrade(d, { leagueId: league.id, proposerFranchiseId: A, assets: loan(2028), nowMs: JULY }).catch((e) => e.message))), /A cap loan is for this season only/);
  assert.match(String(await runWithClock(NOV, () => proposeTrade(d, { leagueId: league.id, proposerFranchiseId: A, assets: loan(2027), nowMs: NOV }).catch((e) => e.message))), /not between seasons/);
  const ok = await runWithClock(JULY, () => proposeTrade(d, { leagueId: league.id, proposerFranchiseId: A, assets: loan(2027), nowMs: JULY }));
  assert.ok(ok.id);

  // Retained: over the limit, past his deal, then 50% for the rest of Judge's deal.
  const keep = (pct: number, seasons?: number) => [{ kind: "player" as const, playerId: "judge", from: A, to: B, retainPct: pct, ...(seasons ? { retainSeasons: seasons } : {}) }, { kind: "player" as const, playerId: "soto", from: B, to: A }];
  assert.match(String(await proposeTrade(d, { leagueId: league.id, proposerFranchiseId: A, assets: keep(60), nowMs: JULY }).catch((e) => e.message)), /at most 50%/);
  assert.match(String(await proposeTrade(d, { leagueId: league.id, proposerFranchiseId: A, assets: keep(50, 4), nowMs: JULY }).catch((e) => e.message)), /His deal has 3 seasons left/);
  const t = await proposeTrade(d, { leagueId: league.id, proposerFranchiseId: A, assets: keep(50), nowMs: JULY });
  await acceptTrade(d, t.id, B, JULY);
  assert.equal(await settleTrade(d, t.id, JULY), "executed");
  const [row] = await d.select().from(hostedContractsV2).where(and(eq(hostedContractsV2.leagueId, league.id), eq(hostedContractsV2.playerId, "judge")));
  assert.equal(row.franchiseId, B);
  assert.deepEqual((row.retained as any[]).map((r) => [r.franchiseId, r.pct, r.throughSeason, r.tradeId]), [[A, 50, 2029, t.id]]);
  const sheetA = (await capSheets(d, league.id, 2027, A)).sheets[0], sheetB = (await capSheets(d, league.id, 2027, B)).sheets[0];
  assert.deepEqual([sheetA.retainedOut, sheetB.contracts.find((c) => c.playerId === "judge")!.hit], [20, 20]);
  assert.equal(sheetA.committed["2029"], 20, "A still pays its share in 2029");
  assert.match((await contractHistoryRows(d, league.id, "judge")).at(-1)!.detail.retainPct === 50 ? "kept" : "", /kept/);
  await reverseTrade(d, t.id, "c", JULY + 2 * DAY, "test");
  const [undone] = await d.select().from(hostedContractsV2).where(and(eq(hostedContractsV2.leagueId, league.id), eq(hostedContractsV2.playerId, "judge")));
  assert.deepEqual([undone.franchiseId, (undone.retained as any[]).length], [A, 0], "the reversal takes the share off");
});

test("cap loans and retained salary are nothing when off: cap space trades as before, a retained share is refused", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, CONTRACTS());
  const [A, B] = ids;
  await sign(d, league.id, A, "judge", 40, 3);
  await sign(d, league.id, B, "soto", 10, 1);
  const NOV = Date.UTC(2027, 10, 3, 16);
  const t = await runWithClock(NOV, () => proposeTrade(d, { leagueId: league.id, proposerFranchiseId: A, assets: [{ kind: "cap_space", amount: 20, season: 2028, from: A, to: B }, { kind: "player", playerId: "soto", from: B, to: A }], nowMs: NOV }));
  assert.ok(t.id, "a later season's cap space between seasons, as before");
  assert.match(String(await proposeTrade(d, { leagueId: league.id, proposerFranchiseId: A, assets: [{ kind: "player", playerId: "judge", from: A, to: B, retainPct: 50 }, { kind: "player", playerId: "soto", from: B, to: A }], nowMs: NOV }).catch((e) => e.message)), /salary moves with the player/);
});

// A retained share survives a cut, and merges on a trade back ───────────

test("retained salary: a cut leaves the former team's share on its books and charges the cutter on its own share; a trade back to the retaining team carries the whole deal", async () => {
  const { db } = await createTestDb({ contractHistory: true });
  const d: any = db;
  const { league, ids } = await seed(d, CONTRACTS({ retained: { enabled: true, maxPct: 50, seasons: 0 } }));
  const [A, B] = ids;
  const { dropPlayer } = await import("./rosterEngine");
  const { hostedCapLedger } = await import("../../shared/models/hostedRosters");
  await sign(d, league.id, A, "judge", 40, 3);
  await sign(d, league.id, B, "soto", 10, 1);
  await sign(d, league.id, A, "witt", 30, 2);
  await sign(d, league.id, B, "skenes", 8, 1);
  const JULY = Date.UTC(2027, 6, 1, 16);
  const trade = async (assets: any[]) => { const t = await proposeTrade(d, { leagueId: league.id, proposerFranchiseId: assets[0].from, assets, nowMs: JULY }); await acceptTrade(d, t.id, assets[0].to, JULY); assert.equal(await settleTrade(d, t.id, JULY), "executed"); };

  // (b) A sends Witt to B keeping 50%, then B trades him back: A carries the whole $30 again, nobody else a share.
  await trade([{ kind: "player", playerId: "witt", from: A, to: B, retainPct: 50 }, { kind: "player", playerId: "skenes", from: B, to: A }]);
  await trade([{ kind: "player", playerId: "witt", from: B, to: A }, { kind: "player", playerId: "skenes", from: A, to: B }]);
  const [back] = await d.select().from(hostedContractsV2).where(and(eq(hostedContractsV2.leagueId, league.id), eq(hostedContractsV2.playerId, "witt")));
  assert.deepEqual([back.franchiseId, (back.retained as any[]).length], [A, 0]);
  assert.equal((await capSheets(d, league.id, 2027, A)).sheets[0].contracts.find((c) => c.playerId === "witt")!.hit, 30, "no half of his salary is lost");

  // (a) A sends Judge ($40 through 2029) to B keeping 50%; B cuts him at the 50% penalty.
  await trade([{ kind: "player", playerId: "judge", from: A, to: B, retainPct: 50 }, { kind: "player", playerId: "soto", from: B, to: A }]);
  await dropPlayer(d, league.id, B, "judge", 2027);
  const dead = (await d.select().from(hostedCapLedger).where(eq(hostedCapLedger.leagueId, league.id))).filter((r: any) => r.entryType === "dead_cap").map((r: any) => [r.franchiseId === A ? "A" : "B", r.season, Number(r.amount)]).sort();
  assert.deepEqual(dead, [["A", 2027, 20], ["A", 2028, 20], ["A", 2029, 20], ["B", 2027, 10], ["B", 2028, 10], ["B", 2029, 10]], "A keeps its $20 share each season; B pays 50% of its own $20");
});

// A locked team makes no contract move and casts no trade vote ─────────

test("a locked or cut team cannot put arbitration dollars down, Tag or Let Go; the commissioner still can act for it, and the legality lock stops none of it", async () => {
  const { ownMoveLockRefusal } = await import("@shared/hosted/leagueGuards");
  assert.equal(ownMoveLockRefusal({}, "A"), null);
  assert.match(ownMoveLockRefusal({ teamLocks: { A: { at: "2028-01-01T00:00:00Z", by: "c", note: "dues" } } }, "A")!, /locked by the commissioner \(dues\)/);
  assert.equal(ownMoveLockRefusal({ teamLocks: { A: { at: "2028-01-01T00:00:00Z", by: "legality" } } }, "A"), null, "the legality sweep's lock is about the roster");
  const { db } = await createTestDb({ contractHistory: true });
  const d: any = db;
  const { league, ids } = await seed(d, CONTRACTS({ faAuction: "live", arbitration: { mode: "allocation", budgetPerTeam: 25, minPerTeam: 1, maxPerTeam: 3 } }));
  const [A, B] = ids;
  await sign(d, league.id, A, "judge", 40, 1);
  await sign(d, league.id, B, "witt", 30, 3);
  await rolloverSeason(d, league.id, "c", NONE_EARNED, ROLL);
  const OPEN = Date.UTC(2028, 0, 20, 17);
  const lockA = async () => { const lg = await leagueRow(d, league.id); await d.update(hostedLeagues).set({ settings: { ...lg.settings, teamLocks: { [A]: { at: new Date(ROLL).toISOString(), by: "c", note: null } } } }).where(eq(hostedLeagues.id, league.id)); return leagueRow(d, league.id); };
  const lg = await lockA();
  assert.equal(await code(setArbitration(d, lg, A, "witt", 1, "u1", OPEN)), "team_locked");
  await setArbitration(d, lg, A, "witt", 1, "c", OPEN, { byCommissioner: true });
  // Judge's deal ran out: it waits in the Decision Window, and the locked team cannot decide it.
  assert.equal(await code(decideContract(d, lg, A, "judge", { action: "let_go" }, "u1", ROLL + 3600_000)), "team_locked");
  assert.equal(await code(decideContract(d, lg, A, "judge", { action: "tag" }, "u1", ROLL + 3600_000)), "team_locked");
});
