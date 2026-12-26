/**
 * The salary store and cap sheets on the keeper engine's Team Salary Cap: one salary per rostered player
 * for the season, dead money this season only for a dropped keeper, the hard cap flagged at draft completion,
 * the commissioner's salary edit, a reversed drop, and Generate Salaries.
 */
import { test } from "node:test";
import { listTransactions, reverseRosterMove } from "./transactions";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedCapLedger, hostedContracts, hostedRosters } from "../../shared/models/hostedRosters";
import { activityFeed, auditTrail } from "./fun/commish";
import { addPlayer, dropPlayer, capSummary, populateRostersFromDraft } from "./rosterEngine";
import { capSheets, setSalary, loadContracts } from "./contracts";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";
import { eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
const SEASON = 2027;
let uniq = 1200;

const CAP = { enabled: true, amount: 200, overCap: "blocked", dropPct: 50, minorsPct: 0 };
const SAL = (cap: any = CAP, extra: any = {}) => ({ keepers: { count: 3, costType: "salary", raisePct: 10, salaryCap: cap, ...extra }, roster: { slots: { BN: 5 } } });
const KEPT = (id: string) => ({ [id]: { via: "keeper", round: null, season: 2026, kept: 1, keptTotal: 1, lockedRound: null, at: "2026-03-01T00:00:00Z", source: "lock" } });

async function seed(db: any, settings: any, teams = 2) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({
    name: "Cap League", commissionerUserId: "c", teamCount: teams, seasonYear: SEASON, inviteCode: `cap-${uniq++}`, state: "in_season", settings,
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `C${i + 1}`, userId: `u${i + 1}`, claimToken: `cap-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  return { league, franchises };
}

test("dropping a kept player books half his salary this season only; the cap sheet reads it, next season does not", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { ...SAL(), keeperLedger: KEPT("vet") });
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: franchises[0].id, playerId: "vet", slot: "bench", acquiredVia: "keeper", acquiredAt: new Date("2026-03-01") });
  const { hostedContracts } = await import("../../shared/models/hostedRosters");
  await db.insert(hostedContracts).values({ leagueId: league.id, franchiseId: franchises[0].id, playerId: "vet", salary: "20", years: 1, startSeason: SEASON });
  const drop = await dropPlayer(db, league.id, franchises[0].id, "vet", SEASON);
  assert.equal(drop.deadCap, 10);
  assert.deepEqual(drop.deadMoney, { "2027": 10 });
  const rows = await db.select().from(hostedCapLedger).where(eq(hostedCapLedger.leagueId, league.id));
  assert.deepEqual(rows.map((r: any) => [r.season, Number(r.amount)]), [[2027, 10]]);
  assert.equal((await capSummary(db, league.id, franchises[0].id, SEASON)).room, 190);
  assert.equal((await capSheets(db, league.id, SEASON + 1, franchises[0].id)).sheets[0].deadCap, 0);
});

test("drafted players sign at the Salary by Draft Round table; the commissioner sets a salary, and only a salary", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, SAL(CAP, { salarySource: { roundTable: { 1: 12, 2: 3 } } }));
  const [draft] = await db.insert(hostedDrafts).values({
    leagueId: league.id, rounds: 2, pickClockSeconds: 3600, status: "complete", draftOrder: franchises.map((f: any) => f.id), completedAt: new Date(NOW),
  }).returning();
  await db.insert(hostedDraftSelections).values([
    { draftId: draft.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: franchises[0].id, playerId: "r1" },
    { draftId: draft.id, pickNo: 2, round: 1, slotInRound: 2, franchiseId: franchises[1].id, playerId: "r2" },
    { draftId: draft.id, pickNo: 3, round: 2, slotInRound: 1, franchiseId: franchises[1].id, playerId: "r3" },
  ]);
  await populateRostersFromDraft(db, draft.id);
  const byId = new Map((await loadContracts(db, league.id)).map((c) => [c.playerId, c]));
  assert.deepEqual([byId.get("r1")!.salary, byId.get("r2")!.salary, byId.get("r3")!.salary, byId.get("r1")!.years], [12, 12, 3, 1]);
  const saved = await setSalary(db, league.id, "r1", 15, "c");
  assert.deepEqual([Number(saved.salary), saved.years, saved.startSeason], [15, 1, SEASON]);
  const sheet = await capSheets(db, league.id, SEASON, franchises[0].id);
  assert.equal(sheet.sheets[0].contracts.find((c) => c.playerId === "r1")!.hit, 15);
  assert.equal(sheet.sheets[0].committed["2028"], 15, "a salary stays on the books until the player leaves");
  await assert.rejects(setSalary(db, league.id, "r1", -1, "c"), (e: any) => e instanceof DraftEngineError && e.code === "bad_request");
  await assert.rejects(setSalary(db, league.id, "nobody", 5, "c"), (e: any) => e instanceof DraftEngineError && e.code === "not_rostered");
  const audit = await db.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.action, "salary_set"));
  assert.equal(audit.filter((a: any) => a.leagueId === league.id).length, 1);
});

test("reversing a drop restores the salary and clears its dead money (hardening plan 3.3)", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { ...SAL(), keeperLedger: KEPT("vet") });
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: franchises[0].id, playerId: "vet", slot: "bench", acquiredVia: "keeper", acquiredAt: new Date("2026-03-01") });
  const { hostedContracts } = await import("../../shared/models/hostedRosters");
  await db.insert(hostedContracts).values({ leagueId: league.id, franchiseId: franchises[0].id, playerId: "vet", salary: "20", years: 1, startSeason: SEASON });
  await dropPlayer(db, league.id, franchises[0].id, "vet", SEASON, "u1");
  assert.equal((await loadContracts(db, league.id, franchises[0].id)).filter((c) => c.playerId === "vet").length, 0);
  assert.ok((await db.select().from(hostedCapLedger).where(eq(hostedCapLedger.leagueId, league.id))).length > 0, "dead money was booked");
  const drop = (await listTransactions(db, league.id)).find((t: any) => t.kind === "drop");
  const out = await reverseRosterMove(db, drop.id, "c", NOW);
  assert.ok(out.notes.includes("contract restored"), out.notes.join("; "));
  const back = (await loadContracts(db, league.id, franchises[0].id)).find((c) => c.playerId === "vet");
  assert.equal(Number(back!.salary), 20);
  assert.equal((await db.select().from(hostedCapLedger).where(eq(hostedCapLedger.leagueId, league.id))).length, 0, "the dead money is gone");
});

test("hard cap at draft completion: the pick that breaks the cap is flagged on the cap sheet and in legality, the draft is not undone", async () => {
  const { db } = await createTestDb();
  const settings = SAL({ ...CAP, amount: 20 }, { salarySource: { roundTable: { 1: 12, 2: 10 } } });
  const { league, franchises } = await seed(db, settings);
  const [draft] = await db.insert(hostedDrafts).values({
    leagueId: league.id, rounds: 2, pickClockSeconds: 3600, status: "complete", draftOrder: franchises.map((f: any) => f.id), completedAt: new Date(NOW),
  }).returning();
  await db.insert(hostedDraftSelections).values([
    { draftId: draft.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: franchises[0].id, playerId: "d1" },
    { draftId: draft.id, pickNo: 2, round: 1, slotInRound: 2, franchiseId: franchises[1].id, playerId: "d2" },
    { draftId: draft.id, pickNo: 3, round: 2, slotInRound: 1, franchiseId: franchises[0].id, playerId: "d3" },
  ]);
  const out: any = await populateRostersFromDraft(db, draft.id);
  assert.equal(out.added, 3);
  assert.deepEqual(out.overCap, { [franchises[0].id]: { over: 2, playerIds: ["d3"] } });
  const sheets = await capSheets(db, league.id, SEASON);
  assert.deepEqual(Object.keys(sheets.draftFlags), [franchises[0].id]);
  const { sweepLeague } = await import("./legality");
  const [fresh] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const issues = await sweepLeague(db as any, fresh, NOW);
  const over = issues.find((i: any) => i.code === "cap_over");
  assert.ok(over && /after the draft \(1 pick past the cap\)/.test(over.text), JSON.stringify(issues));
  // A team cap change lifts the ceiling; the flag clears once the team is back under.
  await db.update(hostedLeagues).set({ settings: SAL({ ...CAP, amount: 20, perTeam: { [franchises[0].id]: 5 } }, { salarySource: { roundTable: { 1: 12, 2: 10 } } }) }).where(eq(hostedLeagues.id, league.id));
  const after = await capSheets(db, league.id, SEASON);
  assert.equal(after.sheets.find((s) => s.franchiseId === franchises[0].id)!.capTotal, 25);
  assert.deepEqual(after.draftFlags, {});
});

test("Generate Salaries: preview writes nothing; apply prices players without a salary, keeps others unless asked, and audits", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, SAL());
  const { salaryGeneration } = await import("./salaryGen");
  await addPlayer(db, league.id, franchises[0].id, "held", { salary: 30, season: SEASON - 1 });
  await db.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: franchises[0].id, playerId: "new1", slot: "bench" }, { leagueId: league.id, franchiseId: franchises[1].id, playerId: "new2", slot: "bench" }]);
  const lookup = { dollars: { held: 18.4, new1: 25.3, new2: 0.4 } };
  const preview = await salaryGeneration(db, league.id, { source: "values", minSalary: 1 }, false, "c", lookup);
  assert.deepEqual(preview.rows.map((r) => [r.playerId, r.salary]), [["new1", 25], ["new2", 1]]);
  assert.equal((await loadContracts(db, league.id)).length, 1);
  const done = await salaryGeneration(db, league.id, { source: "values", minSalary: 1 }, true, "c", lookup);
  assert.equal(done.applied, 2);
  const byId = new Map((await loadContracts(db, league.id)).map((c) => [c.playerId, c]));
  assert.equal(byId.get("new1")!.salary, 25);
  assert.equal(byId.get("held")!.salary, 30);
  // Everyone, with the toggle: the held player takes the new salary this season.
  await salaryGeneration(db, league.id, { source: "values", includeContracted: true, scale: 2 }, true, "c", lookup);
  const held = (await loadContracts(db, league.id)).find((c) => c.playerId === "held")!;
  assert.deepEqual([held.salary, held.startSeason], [37, SEASON]);
  const audits = await db.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.action, "salaries_generated"));
  assert.equal(audits.filter((a: any) => a.leagueId === league.id).length, 2);
});

test("Generate Salaries: apply is all or nothing, so a failure partway writes no salary (AU-09)", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, SAL());
  const { salaryGeneration } = await import("./salaryGen");
  await db.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: franchises[0].id, playerId: "ok1", slot: "bench" }, { leagueId: league.id, franchiseId: franchises[1].id, playerId: "huge", slot: "bench" }]);
  // A salary past setSalary's bound fails that player's write after ok1's went through.
  const lookup = { dollars: { ok1: 25, huge: 500_000 } };
  await assert.rejects(salaryGeneration(db, league.id, { source: "values", minSalary: 1 }, true, "c", lookup), /salary must be/);
  assert.deepEqual((await loadContracts(db, league.id)).map((c) => c.playerId), [], "nothing priced");
});

test("salary converter: preview changes nothing, apply is audited and posted, a stale token is refused", async () => {
  const { db } = await createTestDb();
  const [league] = await db.insert(hostedLeagues).values({ name: "Convert", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `cv-${uniq++}`, state: "in_season", kind: "dynasty", settings: { cap: { enabled: true, total: 300 } } }).returning();
  const [a, b] = await db.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Aces", userId: "c", claimToken: `cv-a-${uniq}`, draftPosition: 1 },
    { leagueId: league.id, name: "Bees", userId: "m", claimToken: `cv-b-${uniq}`, draftPosition: 2 },
  ]).returning();
  const ids = [["p1", a.id, "20"], ["p2", a.id, "3"], ["p3", b.id, "40"]] as const;
  for (const [playerId, franchiseId, salary] of ids) {
    await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId, playerId, slot: "bench", acquiredVia: "draft" });
    await db.insert(hostedContracts).values({ leagueId: league.id, franchiseId, playerId, salary, years: 1, startSeason: 2026, escalatorPct: "0" });
  }
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: a.id, playerId: "no-salary", slot: "bench", acquiredVia: "draft" });
  const { salaryConversion } = await import("./salaryGen");
  const salaries = async () => Object.fromEntries((await db.select().from(hostedContracts).where(eq(hostedContracts.leagueId, league.id))).map((c: any) => [c.playerId, Number(c.salary)]));

  const opts = { mode: "dollars", amount: -5, minSalary: 1, roundTo: 1 };
  const preview = await salaryConversion(db as any, league.id, opts, false, "c");
  assert.deepEqual(preview.rows.map((r) => [r.playerId, r.salary, r.atMinimum]), [["p3", 35, false], ["p1", 15, false], ["p2", 1, true]]);
  assert.equal(preview.applied, 0);
  assert.deepEqual(await salaries(), { p1: 20, p2: 3, p3: 40 });

  await assert.rejects(salaryConversion(db as any, league.id, opts, true, "c", "not-the-token"), /Preview again/);
  assert.deepEqual(await salaries(), { p1: 20, p2: 3, p3: 40 });

  const done = await salaryConversion(db as any, league.id, opts, true, "c", preview.token);
  assert.equal(done.applied, 3);
  assert.deepEqual(await salaries(), { p1: 15, p2: 1, p3: 35 });
  // The same press again does not cut the cut salaries.
  await assert.rejects(salaryConversion(db as any, league.id, opts, true, "c", preview.token), /Preview again/);
  assert.deepEqual(await salaries(), { p1: 15, p2: 1, p3: 35 });

  const audits = await db.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  const run = audits.find((r: any) => r.action === "salaries_converted");
  assert.equal((run?.payload as any).changed, 3);
  assert.equal(audits.filter((r: any) => r.action === "salary_set").length, 3);
  const feed = await activityFeed(db as any, league.id);
  assert.ok(feed.some((i) => /The commissioner cut every salary by \$5: 3 players changed, no salary under \$1/.test(i.text)), "managers see it in the feed");
  assert.equal(feed.filter((i) => /cut every salary/.test(i.text)).length, 1, "one line, not a chat line and its audit twin");
  assert.ok((await auditTrail(db as any, league.id)).some((r: any) => /Commissioner cut every salary by \$5 \(3 players\)/.test(r.text)));

  const oneTeam = { mode: "percent", amount: 10, franchiseId: b.id };
  const p2 = await salaryConversion(db as any, league.id, oneTeam, false, "c");
  assert.deepEqual(p2.rows.map((r) => r.playerId), ["p3"]);
  await salaryConversion(db as any, league.id, oneTeam, true, "c", p2.token);
  assert.deepEqual(await salaries(), { p1: 15, p2: 1, p3: 39 });
  assert.ok((await activityFeed(db as any, league.id)).some((i) => /raised salaries for Bees by 10%/.test(i.text)));

  await assert.rejects(salaryConversion(db as any, league.id, { ...oneTeam, franchiseId: "00000000-0000-0000-0000-000000000000" }, false, "c"), /not in this league/);
  await assert.rejects(salaryConversion(db as any, league.id, { mode: "dollars", amount: 0 }, false, "c"), /not zero/);
});
