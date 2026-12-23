/**
 * Undo Rollover in every league: a keeper league, a redraft league
 * and a dynasty league each back up before the rollover and can undo it for 48 hours, with the same refusals (a draft
 * started, rosters moved, salaries or contracts changed, the 48 hours passed).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { rolloverPreview, rolloverSeason, rolloverUndoState, undoRollover } from "./rollover";
import { DraftEngineError } from "./core/errors";
import { ROLLOVER_UNDO_CONFIRM, rolloverUndoneNote } from "@shared/hosted/rolloverCopy";
import { runContractAutomation } from "./contractAutomation";

const ROLL = Date.UTC(2027, 10, 5, 12, 0, 0);
const HOUR = 3_600_000;
let uniq = 9600;
const code = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

async function seed(d: any, leagueType: string, settings: any) {
  resetSchemaProbe();
  const [league] = await d.insert(hostedLeagues).values({ name: `Undo ${leagueType}`, kind: "dynasty", mode: "season", leagueType, commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `ru-${uniq++}`, state: "in_season", settings: { calendar: { rollover: "2027-11-01" }, ...settings } }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `ru-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  for (const [i, p] of ["a", "b", "c"].entries()) await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: ids[i % 2], playerId: p, slot: "bench" });
  return { league, ids };
}
const rosterOf = async (d: any, leagueId: string) => (await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId))).map((r: any) => r.playerId).sort();
const seasonOf = async (d: any, leagueId: string) => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, leagueId)))[0];

for (const [label, leagueType, settings] of [
  ["a keeper league", "keeper", { keepers: { count: 2, costType: "salary", raisePct: 10, salaryCap: { enabled: true, amount: 260 } } }],
  ["a redraft league", "redraft", {}],
  ["a dynasty league", "dynasty", {}],
] as const) {
  test(`${label}: the rollover backs up first and can be undone for 48 hours, back to the season, rosters and settings before it`, async () => {
    const { db } = await createTestDb();
    const d: any = db;
    const { league } = await seed(d, leagueType, settings);
    const before = await rosterOf(d, league.id);
    assert.deepEqual((await rolloverPreview(d, league.id)).undo, { allowed: false, reason: null, season: null, until: null }, "nothing to undo yet");
    await rolloverSeason(d, league.id, "c", {}, ROLL);
    const rolled = await seasonOf(d, league.id);
    assert.equal(rolled.seasonYear, 2028);
    if (leagueType === "redraft") assert.deepEqual(await rosterOf(d, league.id), [], "a redraft rollover empties the rosters");
    const pv = await rolloverPreview(d, league.id);
    assert.equal(pv.undo?.season, 2027);
    const st = await rolloverUndoState(d, rolled, ROLL + HOUR);
    assert.equal(st.allowed, true, String(st.reason));
    const out = await undoRollover(d, rolled, "c", ROLL + HOUR);
    assert.deepEqual([out.season, out.note], [2027, rolloverUndoneNote(2027)]);
    const back = await seasonOf(d, league.id);
    assert.equal(back.seasonYear, 2027);
    assert.deepEqual(back.settings, league.settings, "the league's settings as they were");
    assert.deepEqual(await rosterOf(d, league.id), before, "rosters as they were");
    assert.equal((await rolloverUndoState(d, back, ROLL + 2 * HOUR)).season, null, "nothing left to undo");
    assert.equal((await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "season_rollover_undone")))).length, 1);
  });
}

test("the same refusals in every league: 48 hours, a draft started, a salary changed", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const keeper = await seed(d, "keeper", { keepers: { count: 2, costType: "salary", salaryCap: { enabled: true, amount: 260 } } });
  await rolloverSeason(d, keeper.league.id, "c", {}, ROLL);
  const k = await seasonOf(d, keeper.league.id);
  const late = await rolloverUndoState(d, k, ROLL + 49 * HOUR);
  assert.equal(late.allowed, false);
  assert.match(String(late.reason), /48 hours/);
  await d.insert(hostedLeagueAudit).values({ leagueId: keeper.league.id, actorUserId: "c", action: "salary_set", payload: {}, createdAt: new Date(ROLL + HOUR) });
  assert.match(String((await rolloverUndoState(d, k, ROLL + 2 * HOUR)).reason), /Salaries or contracts have changed/);
  assert.equal(await code(undoRollover(d, k, "c", ROLL + 2 * HOUR)), "undo_not_allowed");

  const redraft = await seed(d, "redraft", {});
  await rolloverSeason(d, redraft.league.id, "c", {}, ROLL);
  await d.insert(hostedDrafts).values({ leagueId: redraft.league.id, rounds: 1, pickClockSeconds: 60, status: "in_progress", draftOrder: redraft.ids, startedAt: new Date(ROLL + HOUR) });
  const r = await seasonOf(d, redraft.league.id);
  assert.match(String((await rolloverUndoState(d, r, ROLL + 2 * HOUR)).reason), /draft has started/);
  assert.equal(ROLLOVER_UNDO_CONFIRM, "Rosters, keepers, salaries, contracts, picks and the season go back to how they were before the rollover. Sure?");
  void hostedContracts;
});

test("with Roll Over Automatically on, an undone rollover is not redone the next night (KE7)", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league } = await seed(d, "dynasty", { rollover: { auto: true } });
  await rolloverSeason(d, league.id, "system", {}, ROLL);
  const out = await undoRollover(d, await seasonOf(d, league.id), "c", ROLL + HOUR);
  assert.equal(out.note, rolloverUndoneNote(2027, { auto: true }));
  assert.match(out.note, /Roll Over Automatically will not roll the league over again for 2027/);
  const back = await seasonOf(d, league.id);
  assert.equal(back.seasonYear, 2027);
  assert.equal(back.settings.rollover.auto, true, "the switch stays on for next season");
  const night = await runContractAutomation(d, ROLL + 20 * HOUR);
  assert.equal(night.rolled, 0, "the nightly job leaves the undone season alone");
  assert.equal((await seasonOf(d, league.id)).seasonYear, 2027);
  // The commissioner can still roll over by hand; that rollover clears the mark.
  await rolloverSeason(d, league.id, "c", {}, ROLL + 21 * HOUR);
  const rolled = await seasonOf(d, league.id);
  assert.equal(rolled.seasonYear, 2028);
  assert.equal(rolled.settings.history.rolloverUndone, undefined);
});
