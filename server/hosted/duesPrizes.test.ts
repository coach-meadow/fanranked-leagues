/** Per-team dues, waive / refund / undo, part payments, prizes and dues reminders. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit, hostedNotifications } from "../../shared/models/hostedLeagues";
import { openDuesSeason, markDuesPaid, duesSummary, setDuesAmounts, setDuesStatus, recordDuesPayment } from "./duesImport";
import { prizeBoard, savePrizes, setPrizePaid, setPrizeWinner, remindUnpaidDues } from "./prizeBoard";
import { DraftEngineError } from "./core/errors";
import { rolloverSeason } from "./rollover";
import { updateLeagueSettings } from "./leagueSettings";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedSeasonArchive } from "../../shared/models/hostedSeasonArchive";

const SEASON = 2027;
let uniq = 7300;

async function seed(db: any, settings: any = {}, teams = 3) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Prize League", commissionerUserId: "commish", teamCount: teams,
    seasonYear: SEASON, inviteCode: `prz-${uniq++}`, state: "in_season", settings,
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({
      leagueId: league.id, name: `P${i + 1}`, userId: i === 2 ? null : `u${i + 1}`,
      claimToken: `prz-ct-${uniq}-${i}`, draftPosition: i + 1,
    }).returning();
    franchises.push(f);
  }
  return { league, franchises };
}
const reload = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const audits = async (db: any, id: string, action: string) => db.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, id), eq(hostedLeagueAudit.action, action)));

test("per-team dues: overrides open at their own amount; edits move open rows; blank falls back to the flat amount", async () => {
  const { db } = await createTestDb();
  const { league, franchises: [a, b, c] } = await seed(db);
  await db.update(hostedLeagues).set({ settings: { dues: { perTeam: { [a.id]: 75, [b.id]: 0 } } } }).where(eq(hostedLeagues.id, league.id));
  await openDuesSeason(db, league.id, SEASON, 50);
  let sum = await duesSummary(db, league.id, SEASON);
  const row = (fid: string) => sum.rows.find((r: any) => r.franchiseId === fid);
  assert.equal(Number(row(a.id).amount), 75);
  assert.equal(row(b.id).status, "waived");
  assert.equal(Number(row(c.id).amount), 50);
  assert.equal(sum.expected, 125);
  assert.equal((await reload(db, league.id)).settings.dues.amount, 50);

  await setDuesAmounts(db, league.id, SEASON, { [b.id]: 30, [c.id]: 60 }, "commish");
  sum = await duesSummary(db, league.id, SEASON);
  assert.deepEqual([Number(row(b.id).amount), row(b.id).status], [30, "pending"]);
  assert.equal(Number(row(c.id).amount), 60);
  await setDuesAmounts(db, league.id, SEASON, { [c.id]: "" }, "commish");
  sum = await duesSummary(db, league.id, SEASON);
  assert.equal(Number(row(c.id).amount), 50);
  assert.equal((await reload(db, league.id)).settings.dues.perTeam[c.id], undefined);
  // A paid row keeps what was paid.
  await markDuesPaid(db, league.id, a.id, SEASON, "manual", "commish");
  await setDuesAmounts(db, league.id, SEASON, { [a.id]: 90 }, "commish");
  sum = await duesSummary(db, league.id, SEASON);
  assert.equal(Number(row(a.id).amount), 75);
  await assert.rejects(setDuesAmounts(db, league.id, SEASON, { [a.id]: -1 }, "commish"), (e: DraftEngineError) => e.code === "bad_amount");
  await assert.rejects(setDuesAmounts(db, league.id, SEASON, { "00000000-0000-0000-0000-000000000000": 5 }, "commish"), (e: DraftEngineError) => e.code === "not_found");
  assert.equal((await audits(db, league.id, "dues_amounts")).length, 3);
});

test("waive, refund and undo: allowed moves only, each with an audit row", async () => {
  const { db } = await createTestDb();
  const { league, franchises: [a, b] } = await seed(db);
  await openDuesSeason(db, league.id, SEASON, 40);
  await assert.rejects(setDuesStatus(db, league.id, a.id, SEASON, "refunded", "commish"), (e: DraftEngineError) => e.code === "bad_state");
  assert.deepEqual(await setDuesStatus(db, league.id, a.id, SEASON, "waived", "commish"), { changed: true, status: "waived" });
  await markDuesPaid(db, league.id, b.id, SEASON, "manual", "commish");
  await assert.rejects(setDuesStatus(db, league.id, b.id, SEASON, "waived", "commish"), (e: DraftEngineError) => e.code === "bad_state");
  await setDuesStatus(db, league.id, b.id, SEASON, "refunded", "commish");
  let sum = await duesSummary(db, league.id, SEASON);
  assert.deepEqual([sum.waived, sum.refunded, sum.paid, sum.collected, sum.expected], [1, 1, 0, 0, 40]);
  // Undo takes each back to unpaid, clearing the payment method.
  await setDuesStatus(db, league.id, a.id, SEASON, "pending", "commish");
  await setDuesStatus(db, league.id, b.id, SEASON, "pending", "commish");
  sum = await duesSummary(db, league.id, SEASON);
  const rb = sum.rows.find((r: any) => r.franchiseId === b.id);
  assert.deepEqual([rb.status, rb.method, rb.paidAt], ["pending", null, null]);
  assert.equal(sum.pending, 3);
  assert.equal((await audits(db, league.id, "dues_waived")).length, 1);
  assert.equal((await audits(db, league.id, "dues_refunded")).length, 1);
  const undone = await audits(db, league.id, "dues_undone");
  assert.equal(undone.length, 2);
  assert.equal(undone.find((u: any) => u.payload.franchiseId === b.id).payload.from, "refunded");
});

test("part payments add up, count toward collected, and complete the row at the full amount", async () => {
  const { db } = await createTestDb();
  const { league, franchises: [a] } = await seed(db);
  await openDuesSeason(db, league.id, SEASON, 100);
  const r1 = await recordDuesPayment(db, league.id, a.id, SEASON, 40, "commish");
  assert.deepEqual([r1.total, r1.complete], [40, false]);
  let sum = await duesSummary(db, league.id, SEASON);
  assert.equal(sum.collected, 40);
  assert.equal(sum.rows.find((r: any) => r.franchiseId === a.id).paidAmount, 40);
  const r2 = await recordDuesPayment(db, league.id, a.id, SEASON, 60, "commish");
  assert.equal(r2.complete, true);
  sum = await duesSummary(db, league.id, SEASON);
  assert.deepEqual([sum.paid, sum.collected], [1, 100]);
  await assert.rejects(recordDuesPayment(db, league.id, a.id, SEASON, 5, "commish"), (e: DraftEngineError) => e.code === "bad_state");
  // Undo clears the part-payment record with the mark.
  const rowId = sum.rows.find((r: any) => r.franchiseId === a.id).id;
  await setDuesStatus(db, league.id, a.id, SEASON, "pending", "commish");
  assert.equal((await reload(db, league.id)).settings.dues.partial?.[rowId], undefined);
  assert.equal((await duesSummary(db, league.id, SEASON)).collected, 0);
});

test("prizes: save keeps paid marks, side winners and paid toggles are audited, the board prices from the pot", async () => {
  const { db } = await createTestDb();
  const { league, franchises: [a, b, c] } = await seed(db);
  await openDuesSeason(db, league.id, SEASON, 100);
  for (const f of [a, b, c]) await markDuesPaid(db, league.id, f.id, SEASON, "manual", "commish");
  await assert.rejects(savePrizes(db, league.id, [{ id: "x", name: "Bad", kind: "side", pct: 120 }], "commish"), (e: DraftEngineError) => e.code === "bad_settings");
  await savePrizes(db, league.id, [
    { id: "wk", name: "Best Week", kind: "weekly_high", amount: 20 },
    { id: "side", name: "Worst Trade", kind: "side", pct: 10 },
    { id: "second", name: "Runner-Up", kind: "standings", place: 2, pct: 20 },
  ], "commish");
  await setPrizePaid(db, league.id, "wk", true, "commish", Date.UTC(2027, 9, 1));
  await setPrizeWinner(db, league.id, "side", b.id, "commish");
  await assert.rejects(setPrizeWinner(db, league.id, "wk", b.id, "commish"), (e: DraftEngineError) => e.code === "bad_state");
  // Saving the list again (as the editor does) keeps the paid mark it never sends.
  await savePrizes(db, league.id, [
    { id: "wk", name: "Best Week", kind: "weekly_high", amount: 25 },
    { id: "side", name: "Worst Trade", kind: "side", pct: 10, winnerFranchiseId: b.id },
    { id: "second", name: "Runner-Up", kind: "standings", place: 2, pct: 20 },
  ], "commish");
  const s = (await reload(db, league.id)).settings;
  assert.deepEqual(s.prizes.list[0].paid, { at: "2027-10-01T00:00:00.000Z", by: "commish" });
  const board = await prizeBoard(db, await reload(db, league.id));
  assert.equal(board.pot, 300);
  const by = Object.fromEntries(board.prizes.map((p: any) => [p.id, p]));
  assert.equal(by.wk.amountDue, 25);
  assert.deepEqual([by.side.amountDue, by.side.winnerName, by.side.status], [30, "P2", "won"]);
  assert.equal(by.second.amountDue, 60);
  assert.deepEqual([by.second.winnerFranchiseId, by.second.status], [null, "open"], "no game is final, so the draft order leads nothing (Oct 14 2026)");
  assert.equal(board.promised, 115);
  // The default 60/30/10 standings split already takes the whole pot, so prizes run over.
  assert.equal(board.over, true);
  await setPrizePaid(db, league.id, "wk", false, "commish");
  assert.equal((await reload(db, league.id)).settings.prizes.list[0].paid, null);
  assert.equal((await audits(db, league.id, "prize_paid")).length, 1);
  assert.equal((await audits(db, league.id, "prize_unpaid")).length, 1);
  assert.equal((await audits(db, league.id, "prize_winner")).length, 1);
});

test("remind unpaid teams: one notice per claimed team still owing, once per click", async () => {
  const { db } = await createTestDb();
  const { league, franchises: [a, b] } = await seed(db);
  await openDuesSeason(db, league.id, SEASON, 50);
  await recordDuesPayment(db, league.id, b.id, SEASON, 20, "commish");
  await markDuesPaid(db, league.id, a.id, SEASON, "manual", "commish");
  const now = Date.UTC(2027, 3, 1);
  const r = await remindUnpaidDues(db, await reload(db, league.id), SEASON, "commish", now);
  assert.deepEqual(r, { sent: 1, skipped: 0, unclaimed: 1 });
  const out = await db.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "dues_reminder")));
  assert.equal(out.length, 1);
  assert.equal(out[0].userId, "u2");
  assert.equal((out[0].payload as any).owed, 30);
  // A double click right after sends nothing new; a later click sends again.
  assert.deepEqual(await remindUnpaidDues(db, await reload(db, league.id), SEASON, "commish", now + 5_000), { sent: 0, skipped: 1, unclaimed: 1 });
  assert.equal((await remindUnpaidDues(db, await reload(db, league.id), SEASON, "commish", now + 3 * 60_000)).sent, 1);
  assert.equal((await audits(db, league.id, "dues_reminded")).length, 3);
});

test("rollover: prizes and winners land in the season archive; paid marks clear; per-team dues open next season", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const { league, franchises: [a, b, c] } = await seed(db, { playoffs: { teams: 2 } });
  await db.update(hostedLeagues).set({ settings: { playoffs: { teams: 2, champion: c.id }, dues: { perTeam: { [a.id]: 80 } } } }).where(eq(hostedLeagues.id, league.id));
  await openDuesSeason(db, league.id, SEASON, 0);
  await markDuesPaid(db, league.id, a.id, SEASON, "manual", "commish");
  await savePrizes(db, league.id, [{ id: "champ", name: "Champion", kind: "champion", pct: 50 }, { id: "side", name: "Best Name", kind: "side", amount: 10, winnerFranchiseId: b.id }], "commish");
  await setPrizePaid(db, league.id, "champ", true, "commish");
  await rolloverSeason(db, league.id, "commish", {}, Date.UTC(2027, 10, 5));
  const [arch] = await db.select().from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, league.id));
  const prizes = (arch.awards as any).prizes;
  assert.equal(prizes.length, 2);
  const champ = prizes.find((p: any) => p.id === "champ");
  assert.deepEqual([champ.winnerFranchiseId, champ.winnerName, champ.status, champ.amount, !!champ.paid], [c.id, "P3", "won", 40, true]);
  assert.equal(prizes.find((p: any) => p.id === "side").winnerName, "P2");
  const next = (await reload(db, league.id)).settings;
  assert.equal(next.prizes.list.length, 2);
  assert.equal(next.prizes.list[0].paid, undefined);
  assert.equal(next.prizes.list[1].winnerFranchiseId, null);
  // Per-team dues alone (no flat amount) still open next season.
  const rows: any[] = (await duesSummary(db, league.id, SEASON + 1)).rows;
  assert.equal(rows.length, 3);
  assert.equal(Number(rows.find((r: any) => r.franchiseId === a.id).amount), 80);
  assert.equal(rows.find((r: any) => r.franchiseId === b.id).status, "waived");
});

test("prize board: a prize leads while the season runs, is won once it is over, and nobody holds one after rollover (Oct 14 2026)", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const { hostedMatchups } = await import("../../shared/models/hostedMatchups");
  const { league, franchises: [a, b] } = await seed(db, { scoring: { format: "h2h_points", weights: { HR: 4 } } });
  await savePrizes(db, league.id, [{ id: "first", name: "First Place", kind: "standings", place: 1, amount: 50 }, { id: "champ", name: "Champion", kind: "champion", amount: 100 }], "commish");
  await db.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: b.id, franchiseB: a.id, startsOn: "2027-04-05", endsOn: "2027-04-11", status: "final", result: { kind: "h2h_points", a: 12, b: 4, winner: "a" } });
  const board = async () => Object.fromEntries((await prizeBoard(db, await reload(db, league.id))).prizes.map((p: any) => [p.id, [p.winnerFranchiseId, p.status]]));
  assert.deepEqual(await board(), { first: [b.id, "leads"], champ: [b.id, "leads"] }, "in season, the leader only leads");
  await db.update(hostedLeagues).set({ state: "offseason" }).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual(await board(), { first: [b.id, "won"], champ: [b.id, "won"] }, "the season is over");
  const [arch0] = await db.select().from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, league.id));
  assert.equal(arch0, undefined);
  await rolloverSeason(db, league.id, "commish", {}, Date.UTC(2027, 10, 5));
  const lg = await reload(db, league.id);
  assert.deepEqual([lg.state, lg.seasonYear], ["predraft", 2028]);
  assert.deepEqual(await board(), { first: [null, "open"], champ: [null, "open"] }, "2028 has no game yet: last season's leader holds no 2028 prize");
  const [arch] = await db.select().from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, league.id));
  assert.deepEqual((arch.awards as any).prizes.map((p: any) => [p.id, p.winnerFranchiseId, p.status]), [["first", b.id, "won"], ["champ", b.id, "won"]], "the archive keeps the 2027 winners");
});

test("a settings save carrying an old copy of the dues section keeps per-team amounts and part payments", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Stale dues", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `dues-stale-${Date.now()}`, state: "in_season", settings: { dues: { amount: 100, perTeam: { a: 50 }, partial: { r1: [{ amount: 20 }] } } } }).returning();
  await updateLeagueSettings(d, league.id, { dues: { amount: 120, perTeam: {}, partial: {} } } as any, "c");
  const [after] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(after.settings.dues.amount, 120);
  assert.deepEqual(after.settings.dues.perTeam, { a: 50 });
  assert.deepEqual(after.settings.dues.partial, { r1: [{ amount: 20 }] });
});
