/**
 * Extra FAAB by Finish at the rollover, end to end on the pglite test database: a four-team head-to-head
 * league whose regular season ranks R1 to R4, each way of awarding the bonus, the final finish against the regular
 * season, the fallback with no finish, one run per rollover (Undo Rollover and a second write included), and the
 * leagues that get nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedFaabLedgerV2 } from "../../shared/models/hostedFaabLedgerV2";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { rolloverSeason, undoRollover } from "./rollover";
import { faabByTeam, faabRemaining } from "./transactionEngine";
import { grantFinishBonusesTx } from "./faabByFinish";

const ROLL = Date.UTC(2027, 10, 5, 12, 0, 0);
let uniq = 5300;

/** Four teams; R1 beats everyone, R2 beats R3 and R4, R3 beats R4: the regular season ranks R1, R2, R3, R4. */
async function seed(d: any, settings: Record<string, unknown>, opts: { played?: boolean; leagueType?: string } = {}) {
  resetSchemaProbe();
  const tag = uniq++;
  const [league] = await d.insert(hostedLeagues).values({
    name: "Finish League", kind: "dynasty", mode: "season", leagueType: opts.leagueType ?? "dynasty", commissionerUserId: "c", teamCount: 4, seasonYear: 2027, inviteCode: `fb-${tag}`, state: "in_season",
    settings: { scoring: { format: "h2h_points", weights: { HR: 4 } }, calendar: { rollover: "2027-11-01" }, ...settings },
  }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: `R${i + 1}`, userId: `fb-u${tag}-${i}`, claimToken: `fb-ct-${tag}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  if (opts.played !== false) {
    let week = 1;
    for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) {
      await d.insert(hostedMatchups).values({ leagueId: league.id, week, franchiseA: ids[a], franchiseB: ids[b], startsOn: "2027-04-05", endsOn: "2027-04-11", status: "final", result: { kind: "h2h_points", a: 20, b: 10, winner: "a" } });
      week++;
    }
  }
  return { league, ids };
}

const bonusRows = async (d: any, leagueId: string) => (await d.select().from(hostedFaabLedgerV2).where(eq(hostedFaabLedgerV2.leagueId, leagueId))).filter((r: any) => r.ref?.kind === "finish_bonus");
const bonusBy = async (d: any, leagueId: string, ids: string[]) => {
  const rows = await bonusRows(d, leagueId);
  return ids.map((id) => rows.filter((r: any) => r.franchiseId === id).reduce((n: number, r: any) => n + Number(r.amount), 0));
};
const STEP = { method: "step", fromPlace: 2, start: 5, step: 5 };

test("A Step per Place by the final finish: the playoffs place the top, the next season's FAAB is the budget plus the bonus everywhere it is read", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  // R4 won the title, R3 was runner-up; R1 and R2 missed and follow by the regular season.
  const { league, ids } = await seed(d, { faab: { budget: 100, byFinish: STEP } });
  const [R1, R2, R3, R4] = ids;
  await d.update(hostedLeagues).set({ settings: { ...(league.settings as any), playoffs: { teams: 2, champion: R4, runnerUp: R3, finish: { [R4]: 1, [R3]: 2 } } } }).where(eq(hostedLeagues.id, league.id));
  await rolloverSeason(d, league.id, "c", {}, ROLL);
  // Finish: R4 1st, R3 2nd, R1 3rd, R2 4th; from 2nd: +$5, +$10, +$15.
  assert.deepEqual(await bonusBy(d, league.id, [R1, R2, R3, R4]), [10, 15, 5, 0]);
  const rows = await bonusRows(d, league.id);
  assert.ok(rows.every((r: any) => r.entryType === "adjustment" && r.season === 2028 && r.ref.rollover === 2027));
  assert.deepEqual(rows.map((r: any) => r.ref.reason).sort(), ["Extra FAAB for finishing 2nd", "Extra FAAB for finishing 3rd", "Extra FAAB for finishing 4th"]);
  // The balances: the waivers screen, the trade desk and the app all read faabByTeam / faabRemaining.
  assert.equal(await faabRemaining(d, league.id, R2), 115, "R2's 2028 FAAB, now the current season");
  const byTeam = await faabByTeam(d, league.id);
  assert.deepEqual(ids.map((id) => byTeam.teams.find((t) => t.franchiseId === id)!.thisSeason), [110, 115, 105, 100]);
  assert.deepEqual(ids.map((id) => byTeam.teams.find((t) => t.franchiseId === id)!.nextSeason), [100, 100, 100, 100], "2029 is the plain budget");
  // Each team hears its bonus; league chat gets one line; the league log one line a team.
  const notes = (await d.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "faab_adjusted"))));
  assert.equal(notes.length, 3);
  const r2 = notes.find((n: any) => n.payload.amount === 15)!;
  assert.deepEqual([r2.payload.season, r2.payload.reason, r2.payload.remaining], [2028, "Extra FAAB for finishing 4th", 115]);
  const chat = (await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id))).map((m: any) => m.body);
  assert.deepEqual(chat.filter((b: string) => b.startsWith("Extra FAAB")), ["Extra FAAB for 2028 by the final finish: R3 (2nd) +$5, R1 (3rd) +$10, R2 (4th) +$15."]);
  assert.equal(chat.filter((b: string) => /The commissioner gave/.test(b)).length, 0, "no chat line a team");
  const log = await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "faab_adjusted")));
  assert.equal(log.length, 3);
});

test("Regular-season standings: the playoffs do not count", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { faab: { budget: 100, byFinish: { ...STEP, finish: "regular" } } });
  const [R1, R2, R3, R4] = ids;
  await d.update(hostedLeagues).set({ settings: { ...(league.settings as any), playoffs: { teams: 2, champion: R4, runnerUp: R3, finish: { [R4]: 1, [R3]: 2 } } } }).where(eq(hostedLeagues.id, league.id));
  await rolloverSeason(d, league.id, "c", {}, ROLL);
  assert.deepEqual(await bonusBy(d, league.id, [R1, R2, R3, R4]), [0, 5, 10, 15]);
  const chat = (await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id))).map((m: any) => m.body);
  assert.ok(chat.includes("Extra FAAB for 2028 by the regular-season standings: R2 (2nd) +$5, R3 (3rd) +$10, R4 (4th) +$15."));
});

test("Final finish with no finish on record falls back to the regular-season standings", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { faab: { budget: 100, byFinish: { method: "same", fromPlace: 3, amount: 20 } } });
  await rolloverSeason(d, league.id, "c", {}, ROLL);
  assert.deepEqual(await bonusBy(d, league.id, ids), [0, 0, 20, 20]);
});

test("Percent of Budget per Place and Set Each Place", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const pct = await seed(d, { faab: { budget: 200, byFinish: { method: "percent", fromPlace: 3, startPct: 10, stepPct: 5 } } });
  await rolloverSeason(d, pct.league.id, "c", {}, ROLL);
  assert.deepEqual(await bonusBy(d, pct.league.id, pct.ids), [0, 0, 20, 30], "10% and 15% of $200");
  const each = await seed(d, { faab: { budget: 100, byFinish: { method: "each", places: [0, 3, 0, 12] } } });
  await rolloverSeason(d, each.league.id, "c", {}, ROLL);
  assert.deepEqual(await bonusBy(d, each.league.id, each.ids), [0, 3, 0, 12]);
});

test("once per rollover: a second write gives nothing, and Undo Rollover then the rollover again gives it once", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { faab: { budget: 100, byFinish: STEP } });
  await rolloverSeason(d, league.id, "c", {}, ROLL);
  assert.deepEqual(await bonusBy(d, league.id, ids), [0, 5, 10, 15]);
  // The same season's bonuses written again (another server, a retry): none.
  const [lg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const snap = { standings: ids.map((franchiseId) => ({ franchiseId })), awards: {}, state: "final" };
  const again = await d.transaction((tx: any) => grantFinishBonusesTx(tx, { ...lg, settings: league.settings }, 2027, snap, "c", ROLL, () => {}));
  assert.equal(again, null);
  assert.deepEqual(await bonusBy(d, league.id, ids), [0, 5, 10, 15]);
  // Undo takes the bonuses out with the rollover; rolling over again gives them once.
  await undoRollover(d, lg, "c", ROLL + 3_600_000);
  assert.deepEqual(await bonusBy(d, league.id, ids), [0, 0, 0, 0]);
  assert.equal((await d.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "faab_adjusted")))).length, 0);
  await rolloverSeason(d, league.id, "c", {}, ROLL + 7_200_000);
  assert.deepEqual(await bonusBy(d, league.id, ids), [0, 5, 10, 15]);
});

test("nothing given: the setting off, an older league with none, bids from cap room, no FAAB, a season nobody played", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const cases: [string, Record<string, unknown>, { played?: boolean }?][] = [
    ["off", { faab: { budget: 100, byFinish: { ...STEP, method: "off" } } }],
    ["an older league", { faab: { budget: 100 } }],
    ["bids from cap room", { faab: { budget: 100, from: "cap_room", byFinish: STEP }, keepers: { count: 5, costType: "salary", salaryCap: { enabled: true, amount: 260 } } }],
    ["rolling priority", { faab: { budget: 100, byFinish: STEP }, waivers: { mode: "rolling" } }],
    ["nobody played", { faab: { budget: 100, byFinish: STEP } }, { played: false }],
  ];
  for (const [label, settings, opts] of cases) {
    const { league } = await seed(d, settings, opts);
    const r = await rolloverSeason(d, league.id, "c", {}, ROLL);
    assert.equal(r.state, "predraft", label);
    assert.equal((await bonusRows(d, league.id)).length, 0, label);
    const chat = (await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id))).map((m: any) => m.body);
    assert.equal(chat.some((b: string) => b.startsWith("Extra FAAB")), false, label);
  }
});
