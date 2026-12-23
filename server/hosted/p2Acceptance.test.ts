/**
 * P2 acceptance (D12): one flowing season slice for an imported 10-team H2H
 * categories league — import → lifecycle → schedule → lineups → ledger →
 * stat correction → weekly scoring → standings → waiver round → multi-asset
 * trade → dues season → offseason rollover. Every engine in one scenario.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { createLeagueFromSource, openDuesSeason, markDuesPaid, duesSummary } from "./duesImport";
import { generateSchedule, scoreWeek, h2hStandings, transitionLeagueState } from "./seasonEngine";
import { appendStatEvents, correctStatEvent, playerTotals } from "./scoring/ledger";
import {
  submitWaiverClaim, processWaivers, proposeTrade, faabRemaining,
} from "./transactionEngine";
import { acceptAndSettle } from "./testTrades";
import { and, eq, sql } from "drizzle-orm";

const SEASON = 2027;
const CATS = ["HR", "SB", "K"];
const WINDOWS = [
  { week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" },
  { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" },
  { week: 3, startsOn: "2027-04-19", endsOn: "2027-04-25" },
];

test("P2 acceptance: imported 10-team H2H league plays a full season slice", async (t) => {
  const { db } = await createTestDb();

  // ── Import (FR-IMP-1/2).
  const teams = Array.from({ length: 10 }, (_, i) => ({
    name: `Import Team ${i + 1}`,
    userId: i === 0 ? "jd" : undefined,
    playerIds: [`t${i + 1}-p1`, `t${i + 1}-p2`, `t${i + 1}-p3`],
  }));
  const imported = await createLeagueFromSource(db, {
    name: "SCB College Dynasty", leagueType: "dynasty", scoringFormat: "h2h_categories",
    provider: "yahoo", sourceConnectionId: "conn-acc", teams,
  }, "jd", SEASON);
  const league = imported.league;
  const f = imported.franchises; // ordered like the source (draftPosition 1..10)
  assert.equal(imported.importedPlayers, 30);

  // Commissioner finishes setup: categories, roster slots, FAAB budget.
  await db.update(hostedLeagues).set({
    settings: {
      ...(league.settings as any),
      scoring: { format: "h2h_categories", categories: CATS },
      roster: { slots: { OF: 2, BN: 3 } },
      faab: { budget: 100 },
    },
  }).where(eq(hostedLeagues.id, league.id));

  // ── Lifecycle: setup → predraft → in_season ───────────────────────────────
  await transitionLeagueState(db, league.id, "predraft", "jd");
  const live = await transitionLeagueState(db, league.id, "in_season", "jd");
  assert.equal(live.to, "in_season");

  // ── Schedule: 3 weeks, 5 matchups each, no byes at 10 teams ───────────────
  const sched = await generateSchedule(db, league.id, WINDOWS);
  assert.deepEqual(sched, { inserted: 15, weeks: 3 });

  // ── Lineups (day model, SCV acceptance Sep 3 2026): every player is an OF in the
  //    feed; team 1 parks p3 on the bench, everyone else stays auto-seated ──────
  for (const t of teams) for (const pid of t.playerIds) await (db as any).execute(sql`INSERT INTO players (id, name, team, positions) VALUES (${pid}, ${pid}, 'NYY', '{OF}') ON CONFLICT (id) DO NOTHING`);
  await db.update(hostedRosters).set({ slot: "BN" }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "t1-p3")));

  // ── Ledger: team 1's starters produce every week; benched p3 also produces
  //    (must NOT count in week 1); everyone else is silent ────────────────────
  const events = [];
  for (const [w, win] of WINDOWS.entries()) {
    const d = win.startsOn;
    for (const stat of CATS) {
      events.push(
        { sourceEventKey: `g${w}:t1-p1:${stat}`, gameDate: d, playerId: "t1-p1", stat, value: 3 },
        { sourceEventKey: `g${w}:t1-p2:${stat}`, gameDate: d, playerId: "t1-p2", stat, value: 2 },
        { sourceEventKey: `g${w}:t1-p3:${stat}`, gameDate: d, playerId: "t1-p3", stat, value: 10 },
      );
    }
  }
  const appended = await appendStatEvents(db, events);
  assert.equal(appended.inserted, 27);
  const again = await appendStatEvents(db, events.slice(0, 5));
  assert.equal(again.inserted, 0); // idempotent re-ingest

  // ── Week 1 scored: team 1 sweeps its matchup; bench stayed out ────────────
  await scoreWeek(db, league.id, 1);
  const [m1] = await db.select().from(hostedMatchups).where(and(
    eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.week, 1),
    eq(hostedMatchups.franchiseA, f[0].id),
  ));
  assert.ok(m1, "team 1 has a week-1 matchup as franchise A (circle method, slot 1)");
  const r1 = m1.result as any;
  assert.equal(r1.wins, 3); // all 3 cats
  assert.equal(r1.perCategory.find((c: any) => c.cat === "HR").a, 5); // 3+2, NOT the benched 10

  // ── Stat correction lands before week 2 is scored (FR-SCR-4) ──────────────
  const cor = await correctStatEvent(db, "g1:t1-p1:HR", 6); // was 3
  assert.equal(cor.applied, true);
  const totals = await playerTotals(db, ["t1-p1"], WINDOWS[1].startsOn, WINDOWS[1].endsOn);
  assert.equal(totals.get("t1-p1")!.HR, 6);
  await scoreWeek(db, league.id, 2);
  await scoreWeek(db, league.id, 3);

  // ── Standings: team 1 is 9-0 in category games; table is complete ─────────
  const standings = await h2hStandings(db, league.id);
  assert.equal(standings[0].franchiseId, f[0].id);
  assert.equal(standings[0].w, 9);
  assert.equal(standings[0].l, 0);
  for (const row of standings) {
    assert.equal(row.w + row.l + row.t, 9); // 3 cats x 3 weeks, no byes
  }

  // ── Waiver round: competing FAAB bids on the same free agent ──────────────
  const now = Date.now();
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: f[1].id, playerId: "fa-hot", bid: 40, processAfterMs: now });
  await submitWaiverClaim(db, { leagueId: league.id, franchiseId: f[2].id, playerId: "fa-hot", bid: 55, processAfterMs: now });
  const waivers = await processWaivers(db, league.id, f.map((x: any) => x.id).reverse(), now + 1000);
  assert.deepEqual(waivers.awarded, [{ playerId: "fa-hot", franchiseId: f[2].id, bid: 55 }]);
  assert.equal(await faabRemaining(db, league.id, f[2].id), 45);
  assert.equal(await faabRemaining(db, league.id, f[1].id), 100); // losing bid refunds nothing to charge

  // ── Multi-asset trade: player for player + FAAB sweetener (D3) ────────────
  const trade = await proposeTrade(db, {
    leagueId: league.id, proposerFranchiseId: f[0].id,
    assets: [
      { kind: "player", playerId: "t1-p2", from: f[0].id, to: f[1].id },
      { kind: "player", playerId: "t2-p1", from: f[1].id, to: f[0].id },
      { kind: "faab", amount: 10, from: f[1].id, to: f[0].id },
    ],
  });
  const accepted = await acceptAndSettle(db, trade.id, f[1].id, now + 2000);
  assert.equal(accepted.status, "executed");
  const [moved] = await db.select().from(hostedRosters).where(and(
    eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "t1-p2"),
  ));
  assert.equal(moved.franchiseId, f[1].id);
  assert.equal(await faabRemaining(db, league.id, f[0].id), 110);
  assert.equal(await faabRemaining(db, league.id, f[1].id), 90);

  // ── Dues season (D11): open, collect, summarize ───────────────────────────
  const dues = await openDuesSeason(db, league.id, SEASON, 50);
  assert.deepEqual(dues, { opened: 10, total: 10 });
  for (const fr of f.slice(0, 3)) await markDuesPaid(db, league.id, fr.id, SEASON, "manual", "jd");
  const money = await duesSummary(db, league.id, SEASON);
  assert.equal(money.paid, 3);
  assert.equal(money.pending, 7);
  assert.equal(money.collected, 150);

  // ── Offseason rollover: in_season → offseason → predraft bumps the year ───
  await transitionLeagueState(db, league.id, "offseason", "jd");
  const rolled = await transitionLeagueState(db, league.id, "predraft", "jd");
  assert.equal(rolled.seasonYear, SEASON + 1);

  // Every consequential action left a row ────────────────────
  const audit = await db.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  const actions = new Set(audit.map((a: any) => a.action));
  for (const expected of ["league_imported", "state_transition", "waiver_awarded", "trade_executed", "dues_paid"]) {
    assert.ok(actions.has(expected), `audit log has ${expected}`);
  }
});
