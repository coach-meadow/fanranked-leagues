/**
 * Full-season simulation: one hosted dynasty league with most of
 * today's settings on at once, played from the startup draft through the
 * playoffs and into next season, with invariants checked after every step.
 * The point is the seams between features (cap and trades, claims and roster
 * limits, games caps and daily seats, playoffs and the archive), not any one
 * engine; each engine has its own focused tests.
 *
 * Scenario A: 12 teams, H2H categories, salary keepers and a hard team cap with a floor
 * and growth, keeper cost by draft round, FAAB with claim groups, DH / NA /
 * TAXI slots, a minimum SP count, a games cap per slot, a weekly innings
 * minimum, the league median game, an excluded date, a six-team bracket with
 * byes, a toilet bowl and placement games, dues.
 * Scenario B: 8 teams, a biweekly period beside a weekly one, rolling waivers
 * (priority rounds), four-team bracket with a third-place game, rollover.
 *
 * The clock runs through runWithClock so every "today" read (day seats, week
 * locks, trade windows) sees the simulated date.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, asc, inArray, lt } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { runWithClock } from "../lib/clock";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts, hostedCapLedger, hostedLineups } from "../../shared/models/hostedRosters";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedSeasonArchive } from "../../shared/models/hostedSeasonArchive";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { hostedDuesLedger } from "../../shared/models/hostedDues";
import { startDraft, applyPick } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import { franchiseForPick, totalPicks } from "./draftMath";
import { populateRostersFromDraft, addPlayer, dropPlayer } from "./rosterEngine";
import { generateSchedule, scoreWeek, h2hStandings, transitionLeagueState, resetDayTotalsCache } from "./seasonEngine";
import { startPlayoffs, advancePlayoffs } from "./playoffEngine";
import { rolloverSeason } from "./rollover";
import { appendStatEvents } from "./scoring/ledger";
import { submitWaiverClaim, proposeTrade, faabRemaining } from "./transactionEngine";
import { acceptAndSettle } from "./testTrades";
import { runLeagueWaivers } from "./waiverEngine";
import { updateLeagueSettings, patchLeagueSettings } from "./leagueSettings";
import { capSheets, loadContracts } from "./contracts";
import { sweepLeague } from "./legality";
import { snapshotDay } from "./dayLineups";
import { generatePicks } from "./picks";
import { openDuesSeason, markDuesPaid, duesSummary } from "./duesImport";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedCapConfig, deadMoneySchedule, contractSalaryFor } from "@shared/hosted/contracts";
import { isReserveSlot } from "@shared/hosted/rosterSlots";

// ── Clock and dates ──────────────────────────────────────────────────────────

/** Noon Eastern on an ISO day, as epoch ms. */
const noon = (day: string) => Date.parse(`${day}T16:00:00Z`);
const at = <T>(day: string, fn: () => Promise<T>): Promise<T> => runWithClock(noon(day), fn);
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysOf = (from: string, to: string) => { const out: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; };

const code = async (p: Promise<any>) => { try { await p; return null; } catch (e: any) { return e instanceof DraftEngineError ? e.code : String(e?.message ?? e); } };

// ── Stats ────────────────────────────────────────────────────────────────────

const CATS = ["R", "HR", "SB", "W", "SV", "ERA"];
const COUNTING_HIT = ["R", "HR", "SB"];
const COUNTING_PITCH = ["W", "SV"];

type Kind = "C" | "1B" | "SS" | "OF" | "SP" | "RP";
interface P { id: string; kind: Kind; idx: number; team: string | null; prospect?: boolean }

/** A deterministic box score line for one player on one day (every hitter plays every day; starters every fourth day). */
function lineFor(p: P, di: number): Record<string, number> {
  const k = p.idx;
  if (p.kind === "SP") {
    if ((di + k) % 4 !== 0) return {};
    return { GS: 1, OUTS: 15 + ((k + di) % 3) * 3, ER: (k + di) % 5, W: (k + di) % 3 === 0 ? 1 : 0 };
  }
  if (p.kind === "RP") {
    if ((di + k) % 2 !== 0) return {};
    return { OUTS: 3, ER: (k + di) % 7 === 0 ? 1 : 0, SV: (k + di) % 4 === 0 ? 1 : 0 };
  }
  return { AB: 4, R: (k + di) % 3, HR: (k * 7 + di) % 5 === 0 ? 1 : 0, SB: (k + 2 * di) % 6 === 0 ? 1 : 0 };
}

async function seedStats(db: any, pool: P[], from: string, to: string) {
  const events: any[] = [];
  const base = Date.parse(`${from}T12:00:00Z`);
  for (const day of daysOf(from, to)) {
    const di = Math.round((Date.parse(`${day}T12:00:00Z`) - base) / 86_400_000);
    for (const p of pool) {
      for (const [stat, value] of Object.entries(lineFor(p, di))) {
        if (!value && stat !== "ER") continue;
        events.push({ sourceEventKey: `${p.id}:${day}:${stat}`, gameDate: day, playerId: p.id, stat, value });
      }
    }
  }
  for (let i = 0; i < events.length; i += 2000) await appendStatEvents(db, events.slice(i, i + 2000));
  return events.length;
}

/** Ledger events by player and day, read back from what was seeded (the independent side of "ledger = matchup"). */
function statIndex(pool: P[], from: string, to: string): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>();
  const base = Date.parse(`${from}T12:00:00Z`);
  for (const day of daysOf(from, to)) {
    const di = Math.round((Date.parse(`${day}T12:00:00Z`) - base) / 86_400_000);
    for (const p of pool) {
      const line = Object.fromEntries(Object.entries(lineFor(p, di)).filter(([s, v]) => v || s === "ER"));
      if (Object.keys(line).length) out.set(`${p.id}|${day}`, line);
    }
  }
  return out;
}

// ── League seed ──────────────────────────────────────────────────────────────

let uniq = 0;

async function seedLeague(db: any, client: any, opts: { teams: number; settings: any; season: number; draftPlan: Kind[]; freeAgents: Kind[] }) {
  const [league] = await db.insert(hostedLeagues).values({
    name: `Sim League ${++uniq}`, leagueType: "dynasty", commissionerUserId: "commish", teamCount: opts.teams,
    // An old settings.cap league (no new league can turn one on since Oct 8 2026) is stored as it was saved.
    seasonYear: opts.season, inviteCode: `sim-${uniq}`, state: "setup", settings: opts.settings.cap ? { cap: opts.settings.cap } : {},
  }).returning();
  // Every other section goes through the settings validator, so a shape the product would refuse fails here.
  const { cap: _cap, ...rest } = opts.settings;
  await updateLeagueSettings(db, league.id, rest, "commish");
  const franchises: any[] = [];
  for (let i = 0; i < opts.teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({
      leagueId: league.id, name: `Team ${i + 1}`, userId: `mgr-${uniq}-${i + 1}`, claimToken: `sim-ct-${uniq}-${i}`, draftPosition: i + 1,
    }).returning();
    franchises.push(f);
  }
  // The player universe: each team's draft class by round, then the free agents.
  const pool: P[] = [];
  let idx = 0;
  const byTeamRound = new Map<string, P>();
  for (let t = 0; t < opts.teams; t++) {
    opts.draftPlan.forEach((kind, r) => {
      const p: P = { id: `L${uniq}-t${t + 1}r${r + 1}-${kind}`, kind, idx: idx++, team: "NYY" };
      pool.push(p);
      byTeamRound.set(`${t}|${r + 1}`, p);
    });
  }
  const fas: P[] = opts.freeAgents.map((kind, i) => ({ id: `L${uniq}-fa${i + 1}-${kind}`, kind, idx: idx++, team: "BOS" }));
  pool.push(...fas);
  const values = pool.map((p) => `('${p.id}', '${p.id}', ${p.team ? `'${p.team}'` : "NULL"}, '{${p.kind}}', ${p.prospect ? "true" : "false"})`).join(", ");
  await client.exec(`INSERT INTO players (id, name, team, positions, is_prospect) VALUES ${values}`);
  return { league, franchises, pool, byTeamRound, fas };
}

/**
 * Harness gap: hosted_rosters.acquired_at defaults to the database's wall clock, which sits before the
 * simulated season. Keeper facts compare it with the ledger's simulated timestamps, so pickups made in
 * the simulation get the simulated time, as they would in a live league.
 */
async function stampPickups(db: any, leagueId: string, ms: number) {
  await db.update(hostedRosters).set({ acquiredAt: new Date(ms) })
    .where(and(eq(hostedRosters.leagueId, leagueId), inArray(hostedRosters.acquiredVia, ["waiver", "free_agent"]), lt(hostedRosters.acquiredAt, new Date(`${SEASON}-01-01T00:00:00Z`))));
}

async function runStartupDraft(db: any, league: any, franchises: any[], rounds: number, byTeamRound: Map<string, P>, day: string) {
  const [draft] = await db.insert(hostedDrafts).values({
    leagueId: league.id, type: "startup", mode: "slow", rounds, pickClockSeconds: 3600,
    draftOrder: franchises.map((f) => f.id), poolFilter: { kind: "universe" },
  }).returning();
  let now = noon(day);
  await startDraft(db, draft.id, now);
  const order = franchises.map((f) => f.id);
  const teamIdx = new Map(order.map((id, i) => [id, i]));
  for (let pick = 1; pick <= totalPicks(rounds, franchises.length); pick++) {
    const fid = franchiseForPick(pick, order, false);
    const round = Math.ceil(pick / franchises.length);
    now += 60_000;
    await applyPick(db, { draftId: draft.id, pickNo: pick, playerId: byTeamRound.get(`${teamIdx.get(fid)}|${round}`)!.id, franchiseId: fid, madeBy: "user" }, now);
  }
  const [done] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(done.status, "complete");
  return done;
}

const leagueRow = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const rostersOf = async (db: any, leagueId: string) => db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId));

// ── Invariants ───────────────────────────────────────────────────────────────

interface Ctx {
  db: any; leagueId: string; franchiseIds: string[]; slots: Record<string, number>; reserveCaps: Record<string, number>;
  cap: boolean; faabBudget: number; faabSpent: () => number; floorSeen: Map<string, boolean>;
}

/** Roster, cap, contract and FAAB invariants that hold after every step of a season. */
async function assertInvariants(ctx: Ctx, label: string) {
  const { db, leagueId } = ctx;
  const lg = await leagueRow(db, leagueId);
  const rows = await rostersOf(db, leagueId);
  // No player on two teams (and no player twice on one).
  const seen = new Map<string, string>();
  for (const r of rows) {
    assert.ok(!seen.has(r.playerId), `${label}: ${r.playerId} is on ${seen.get(r.playerId)} and ${r.franchiseId}`);
    seen.set(r.playerId, r.franchiseId);
  }
  // Roster limits: active rows within the starters-plus-bench limit, parked rows within their spots.
  const limit = Object.entries(ctx.slots).filter(([k]) => !isReserveSlot(k)).reduce((a, [, n]) => a + n, 0);
  for (const fid of ctx.franchiseIds) {
    const mine = rows.filter((r: any) => r.franchiseId === fid);
    const active = mine.filter((r: any) => !isReserveSlot(r.slot)).length;
    assert.ok(active <= limit, `${label}: team ${fid} carries ${active} active players, limit ${limit}`);
    for (const [slot, cap] of Object.entries(ctx.reserveCaps)) {
      const held = mine.filter((r: any) => String(r.slot).toUpperCase() === slot.toUpperCase()).length;
      assert.ok(held <= cap, `${label}: team ${fid} holds ${held} in ${slot}, room for ${cap}`);
    }
  }
  // The sweep agrees: nothing blocking on any team.
  const issues = await sweepLeague(db, lg, noon(`${lg.seasonYear}-05-01`));
  const blocking = issues.filter((i) => i.severity === "block");
  assert.deepEqual(blocking.map((i) => `${i.franchiseId}:${i.code}`), [], `${label}: the legality sweep found blocking issues: ${blocking.map((i) => i.text).join("; ")}`);
  if (ctx.cap) {
    // Contracts follow players: every rostered player has one contract with his team, and no contract outlives its roster row.
    const contracts = await db.select().from(hostedContracts).where(eq(hostedContracts.leagueId, leagueId));
    const cBy = new Map<string, any>();
    for (const c of contracts) {
      assert.ok(!cBy.has(c.playerId), `${label}: two contracts for ${c.playerId}`);
      cBy.set(c.playerId, c);
      assert.equal(seen.get(c.playerId), c.franchiseId, `${label}: contract for ${c.playerId} sits with ${c.franchiseId} but the player is on ${seen.get(c.playerId) ?? "no team"}`);
    }
    for (const r of rows) assert.ok(cBy.has(r.playerId), `${label}: ${r.playerId} is rostered without a contract`);
    // Hard cap: nobody over. Floor: a team that reached the floor in season never falls back under it.
    const { sheets } = await capSheets(db, leagueId, lg.seasonYear);
    for (const s of sheets) {
      assert.ok(s.room >= 0, `${label}: team ${s.franchiseId} is ${-s.room} over the cap`);
      if (lg.state === "in_season") {
        if (ctx.floorSeen.get(s.franchiseId)) assert.ok(s.used >= s.floor, `${label}: team ${s.franchiseId} fell under the floor (${s.used} < ${s.floor})`);
        if (s.used >= s.floor) ctx.floorSeen.set(s.franchiseId, true);
      }
    }
  }
  if (ctx.faabBudget > 0) {
    // FAAB is zero-sum between teams; only winning bids leave the league.
    let total = 0;
    for (const fid of ctx.franchiseIds) {
      const left = await faabRemaining(db, leagueId, fid);
      assert.ok(left >= 0, `${label}: team ${fid} has ${left} FAAB`);
      total += left;
    }
    assert.equal(total, ctx.faabBudget * ctx.franchiseIds.length - ctx.faabSpent(), `${label}: league FAAB total`);
  }
}

/**
 * One scored period: every category decided, results match what the ledger says the seated starters did
 * (the per-slot games cap applied per seat, the excluded dates left out, the innings minimum voiding ERA).
 */
async function assertPeriod(ctx: Ctx, week: number, stats: Map<string, Record<string, number>>, opts: { gamesCapPerSlot: number; ipMinimum: number; excluded: string[]; median: boolean }) {
  const { db, leagueId } = ctx;
  const ms = (await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, leagueId), eq(hostedMatchups.week, week))));
  assert.ok(ms.length > 0, `week ${week} has matchups`);
  const hitterSlots = new Set(Object.keys(ctx.slots).filter((k) => !["SP", "RP", "P", "BN", "IL", "IR", "NA", "TAXI", "MiLB"].includes(k)));
  const pitcherSlots = new Set(["SP", "RP", "P"]);
  // SC10: a weekly league's per-matchup caps and minimums scale with a matchup's days against a week, so the
  // biweekly period counts twice the games and asks twice the innings (a number set above 0 never scales below 1).
  const scaled = (v: number, from: string, to: string) => {
    const days = daysOf(from, to).length;
    return v > 0 && days !== 7 ? Math.max(1, Math.round((v * days) / 7)) : v;
  };
  const expected = async (fid: string, from: string, to: string) => {
    const snaps = await db.select().from(hostedLineups).where(and(eq(hostedLineups.leagueId, leagueId), eq(hostedLineups.franchiseId, fid)));
    const bySlot = new Map<string, { date: string; line: Record<string, number> }[]>();
    const pitch: Record<string, number>[] = [];
    for (const day of daysOf(from, to)) {
      if (opts.excluded.includes(day)) continue;
      const snap = snaps.find((s: any) => s.periodKey === `D${day}`);
      assert.ok(snap, `team ${fid} has a seat snapshot for ${day}`);
      for (const [slot, ids] of Object.entries(snap.assignments as Record<string, string[]>)) {
        for (const pid of ids ?? []) {
          const line = stats.get(`${pid}|${day}`);
          if (!line) continue;
          if (hitterSlots.has(slot)) { const l = bySlot.get(slot) ?? []; l.push({ date: day, line }); bySlot.set(slot, l); }
          else if (pitcherSlots.has(slot)) pitch.push(line);
        }
      }
    }
    const tot: Record<string, number> = {};
    const add = (line: Record<string, number>) => { for (const [k, v] of Object.entries(line)) tot[k] = (tot[k] ?? 0) + v; };
    for (const [slot, lines] of bySlot) {
      // The cap is per starting seat: two OF seats get twice the games of one DH seat.
      const cap = opts.gamesCapPerSlot > 0 ? scaled(opts.gamesCapPerSlot, from, to) * (ctx.slots[slot] ?? 1) : Infinity;
      let games = 0;
      for (const l of lines.sort((a, b) => a.date.localeCompare(b.date))) {
        if (games + 1 > cap) break;
        games++;
        add(l.line);
      }
    }
    for (const l of pitch) add(l);
    return tot;
  };
  for (const m of ms) {
    assert.equal(m.status, "final", `week ${week} matchup is final`);
    const r: any = m.result;
    if (!m.franchiseB) { assert.equal(r.kind, "bye"); continue; }
    assert.equal(r.kind, "h2h_categories");
    assert.equal(r.wins + r.losses + r.ties, CATS.length, `week ${week}: every category decided once`);
    assert.equal(r.perCategory.length, CATS.length);
    const [ea, eb] = [await expected(m.franchiseA, String(m.startsOn), String(m.endsOn)), await expected(m.franchiseB, String(m.startsOn), String(m.endsOn))];
    for (const cat of [...COUNTING_HIT, ...COUNTING_PITCH]) {
      const pc = r.perCategory.find((c: any) => c.cat === cat);
      assert.equal(Number(pc.a ?? 0), ea[cat] ?? 0, `week ${week} ${cat} for side A matches the ledger`);
      assert.equal(Number(pc.b ?? 0), eb[cat] ?? 0, `week ${week} ${cat} for side B matches the ledger`);
    }
    // Weekly innings minimum: ERA is void exactly when the staff is under it.
    const era = r.perCategory.find((c: any) => c.cat === "ERA");
    const ipMinimum = scaled(opts.ipMinimum, String(m.startsOn), String(m.endsOn));
    const under = (t: Record<string, number>) => (t.OUTS ?? 0) / 3 < ipMinimum;
    assert.equal(era.a == null, under(ea), `week ${week}: side A ERA void matches the innings minimum`);
    assert.equal(era.b == null, under(eb), `week ${week}: side B ERA void matches the innings minimum`);
    if (opts.median && !m.playoffRound) assert.ok(r.median?.a && r.median?.b, `week ${week}: both sides play the median`);
  }
}

/** Standings: every team's W-L-T sums to the games it played, and the order follows the records. */
async function assertStandings(ctx: Ctx, gamesPerTeam: number, label: string) {
  const table = await h2hStandings(ctx.db, ctx.leagueId);
  assert.equal(table.length, ctx.franchiseIds.length);
  for (const row of table) assert.equal(row.w + row.l + row.t, gamesPerTeam, `${label}: ${row.franchiseId} W-L-T sums to ${gamesPerTeam}`);
  // Zero-sum across the league: every head-to-head win is someone's loss. (The median games are not zero-sum: a staff
  // under the innings minimum loses ERA to the median outright.)
  const h2h = (k: "w" | "l") => table.reduce((a, r) => a + r[k] - (r.vsMedian?.[k] ?? 0), 0);
  assert.equal(h2h("w"), h2h("l"), `${label}: league head-to-head wins equal losses`);
  for (let i = 1; i < table.length; i++) assert.ok(table[i - 1].pct >= table[i].pct - 1e-9, `${label}: standings row ${i} out of order (${table[i - 1].pct} before ${table[i].pct})`);
  return table;
}

/**
 * The day-seat worker for a stretch with no roster moves in it: the engine seats the first day, and the
 * later days repeat that seat (what the worker would write, since nothing changed), which keeps the
 * simulation fast. Every roster move in these scenarios happens between two calls.
 */
async function snapshotDays(db: any, leagueId: string, from: string, to: string) {
  await at(from, async () => snapshotDay(db, await leagueRow(db, leagueId), from, noon(from)));
  const first = await db.select().from(hostedLineups).where(and(eq(hostedLineups.leagueId, leagueId), eq(hostedLineups.periodKey, `D${from}`)));
  const rest = daysOf(from, to).slice(1);
  if (rest.length) await db.insert(hostedLineups).values(rest.flatMap((day) => first.map((r: any) => ({ leagueId, franchiseId: r.franchiseId, periodKey: `D${day}`, assignments: r.assignments, updatedAt: new Date(noon(day)) }))));
}

// ── Scenario A ───────────────────────────────────────────────────────────────

const SEASON = 2027;
const SLOTS_A = { C: 1, "1B": 1, SS: 1, OF: 2, DH: 1, SP: 2, RP: 1, BN: 3, IL: 1, NA: 1, TAXI: 1 };
const PLAN_A: Kind[] = ["C", "1B", "SS", "OF", "OF", "OF", "SP", "SP", "RP", "OF", "SP"];
const ROUND_SALARY: Record<number, number> = { 1: 40, 2: 30, 3: 25, 4: 20, 5: 15, 6: 12, 7: 10, 8: 8, 9: 6, 10: 4, 11: 3 };
const WEEKS_A = [
  { week: 1, startsOn: "2027-04-05", endsOn: "2027-04-11" },
  { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" },
  { week: 3, startsOn: "2027-04-19", endsOn: "2027-04-25" },
  { week: 4, startsOn: "2027-04-26", endsOn: "2027-05-02" },
];
const EXCLUDED = "2027-04-21";
const GAMES_CAP = 6;
const IP_MIN = 20;

test("season simulation A: 12-team salary-keeper dynasty with a team cap, draft to rollover, invariants after every step", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db, client } = await createTestDb();
  const settings = {
    scoring: { format: "h2h_categories", categories: CATS, medianGame: true, medianMode: "each" },
    roster: { slots: SLOTS_A },
    rules: { gamesCapPerSlot: GAMES_CAP, ipMinimum: IP_MIN, roster: { minActive: { SP: 2 } } },
    // The keeper engine's team cap: $200, a $150 floor, blocked over the cap, half a kept player's salary to drop him.
    keepers: { count: 3, costType: "salary", raisePct: 10, salaryCap: { enabled: true, amount: 200, floor: 150, overCap: "blocked", dropPct: 50 }, salarySource: { roundTable: ROUND_SALARY, pickup: "flat", pickupSalary: 2 } },
    draft: { rounds: 11 },
    faab: { budget: 100 },
    waivers: { mode: "faab", minBid: 0 },
    playoffs: { teams: 6, weeksPerRound: 1, toiletBowl: true, placement: "all" },
    dues: { amount: 50 },
    calendar: { openingDay: "2027-04-05", tradeDeadline: "2027-04-30", playoffsStart: "2027-05-03", seasonEnd: "2027-05-23", rollover: "2027-11-01" },
  };
  const { league, franchises, pool, byTeamRound, fas } = await seedLeague(db, client, {
    teams: 12, settings, season: SEASON, draftPlan: PLAN_A,
    freeAgents: ["OF", "OF", "OF", "OF", "SP", "SP", "RP", "RP", "1B", "SS", "C", "OF"],
  });
  const F = franchises.map((f) => f.id);
  const T = (i: number) => F[i];
  const pl = (t: number, r: number) => byTeamRound.get(`${t}|${r}`)!.id;
  let spent = 0;
  const ctx: Ctx = { db, leagueId: league.id, franchiseIds: F, slots: SLOTS_A, reserveCaps: { IL: 1, NA: 1, TAXI: 1 }, cap: true, faabBudget: 100, faabSpent: () => spent, floorSeen: new Map() };

  // The schedule is built before the draft.
  await at("2027-03-19", () => generateSchedule(db, league.id, WEEKS_A));

  // ── Startup draft ──────────────────────────────────────────────────────────
  await transitionLeagueState(db, league.id, "predraft", "commish");
  await transitionLeagueState(db, league.id, "drafting", "commish");
  const draft = await at("2027-03-20", () => runStartupDraft(db, league, franchises, 11, byTeamRound, "2027-03-20"));
  // WP8: the last pick filled the rosters and opened the season; a second fill adds nothing.
  assert.equal((await db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).length, 132);
  assert.equal((await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].state, "in_season");
  const pop = await at("2027-03-20", () => populateRostersFromDraft(db, draft.id));
  assert.equal(pop.added, 0);
  assert.equal(pop.overCap, undefined, "nobody drafts past the cap");
  // Salaries come from the round table. Two round-10 bats are marked as kept last season, so dropping them costs half their salary.
  await patchLeagueSettings(db, league.id, (cur: any) => ({ ...cur, keeperLedger: Object.fromEntries(Object.entries(cur.keeperLedger ?? {}).map(([id, e]: [string, any]) => [id, [pl(1, 10), pl(11, 10)].includes(id) ? { ...e, kept: 1, keptTotal: 1 } : e])) }));
  const c11 = (await loadContracts(db, league.id)).find((c) => c.playerId === pl(0, 1))!;
  assert.equal(c11.salary, 40, "round 1 signs at the round-table salary");
  await generatePicks(db, league.id, [2028, 2029], 3, "commish");
  await openDuesSeason(db, league.id, SEASON, 50);
  for (const fid of F.slice(0, 5)) await markDuesPaid(db, league.id, fid, SEASON, "manual", "commish");
  await assertInvariants(ctx, "after the draft");
  // Everyone drafted at 173 of 200: over the 150 floor from day one.
  assert.ok(F.every((fid) => ctx.floorSeen.get(fid)), "every team starts at or over the floor");

  const nStats = await seedStats(db, pool, "2027-04-05", "2027-05-23");
  assert.ok(nStats > 10_000);
  const stats = statIndex(pool, "2027-04-05", "2027-05-23");
  const periodOpts = { gamesCapPerSlot: GAMES_CAP, ipMinimum: IP_MIN, excluded: [] as string[], median: true };

  // ── Week 1 ─────────────────────────────────────────────────────────────────
  await snapshotDays(db, league.id, "2027-04-05", "2027-04-11");
  await at("2027-04-12", () => scoreWeek(db, league.id, 1));
  await assertPeriod(ctx, 1, stats, periodOpts);
  await assertStandings(ctx, CATS.length * 2, "after week 1");

  // ── Moves before week 2: add, drop with dead money, FAAB claims with a claim group ────
  await at("2027-04-12", async () => {
    // Team 1 fills its open spot.
    await addPlayer(db, league.id, T(0), fas[0].id, { season: SEASON, actorUserId: "mgr" });
    // Team 2 drops its kept round-10 bat: half this year's salary stays on the books, this season only.
    const before = (await loadContracts(db, league.id)).find((c) => c.playerId === pl(1, 10))!;
    const lg = await leagueRow(db, league.id);
    const schedule = deadMoneySchedule(before, SEASON, hostedCapConfig(lg.settings)!);
    const d = await dropPlayer(db, league.id, T(1), pl(1, 10), SEASON, "mgr");
    assert.deepEqual(d.deadMoney, schedule);
    const dead = await db.select().from(hostedCapLedger).where(and(eq(hostedCapLedger.leagueId, league.id), eq(hostedCapLedger.franchiseId, T(1)), eq(hostedCapLedger.entryType, "dead_cap")));
    assert.deepEqual(Object.fromEntries(dead.map((x: any) => [String(x.season), Number(x.amount)])), schedule, "dead money lands one row per season");
    assert.ok(Number(schedule[String(SEASON)]) > 0);
  });
  await assertInvariants(ctx, "after the add and the drop");
  const claimAt = noon("2027-04-12") + 3600_000;
  await at("2027-04-12", async () => {
    // Team 3 wants one closer out of two (a group of one add); team 4 outbids it on the first.
    const a = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: T(2), playerId: fas[6].id, bid: 10, processAfterMs: claimAt });
    const b = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: T(2), playerId: fas[7].id, bid: 8, processAfterMs: claimAt });
    await submitWaiverClaim(db, { leagueId: league.id, franchiseId: T(3), playerId: fas[6].id, bid: 12, processAfterMs: claimAt });
    await patchLeagueSettings(db, league.id, (s) => ({ ...s, claimOrder: { [T(2)]: [a.id, b.id] }, claimGroups: { [T(2)]: [{ id: "g1", name: "Closers", claimIds: [a.id, b.id], maxAdds: 1 }] } }));
    // Team 5 sits one under the limit and puts in two claims with no drop; only one can fit.
    await submitWaiverClaim(db, { leagueId: league.id, franchiseId: T(4), playerId: fas[1].id, bid: 5, processAfterMs: claimAt });
    await submitWaiverClaim(db, { leagueId: league.id, franchiseId: T(4), playerId: fas[2].id, bid: 4, processAfterMs: claimAt });
  });
  const run = await runWithClock(claimAt + 60_000, async () => runLeagueWaivers(db, await leagueRow(db, league.id), claimAt + 60_000));
  const won = (fid: string) => run.awarded.filter((a) => a.franchiseId === fid).map((a) => a.playerId).sort();
  assert.deepEqual(won(T(3)), [fas[6].id], "the higher bid takes the first closer");
  assert.deepEqual(won(T(2)), [fas[7].id], "the group's first claim lost, so its second runs");
  assert.equal(won(T(4)).length, 1, "a team one under the limit wins one claim without a drop, not two");
  spent += run.awarded.reduce((a, x) => a + x.bid, 0);
  await stampPickups(db, league.id, claimAt);
  const claims = await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id));
  assert.ok(claims.every((c: any) => c.status !== "pending"), "the run resolves every due claim");
  await assertInvariants(ctx, "after the first waiver run");

  // ── Week 2 ─────────────────────────────────────────────────────────────────
  await snapshotDays(db, league.id, "2027-04-12", "2027-04-18");
  await at("2027-04-19", () => scoreWeek(db, league.id, 2));
  await assertPeriod(ctx, 2, stats, periodOpts);
  await assertStandings(ctx, CATS.length * 4, "after week 2");

  // ── Trades before week 3: a cap trade with a pick, a floor refusal, a trade that leaves a team short of SPs ────
  await at("2027-04-19", async () => {
    const [pick] = await db.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.originalFranchiseId, T(0)), eq(hostedDraftPicks.season, 2028), eq(hostedDraftPicks.round, 1)));
    const sheetBefore = async (fid: string) => (await capSheets(db, league.id, SEASON)).sheets.find((s) => s.franchiseId === fid)!;
    const t7Before = await sheetBefore(T(6));
    const trade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: T(0), nowMs: noon("2027-04-19"), assets: [
      { kind: "player", playerId: pl(0, 2), from: T(0), to: T(6) },
      { kind: "pick", pickId: pick.id, from: T(0), to: T(6) },
      { kind: "cap_space", amount: 10, from: T(0), to: T(6) },
      { kind: "player", playerId: pl(6, 9), from: T(6), to: T(0) },
    ] });
    const r = await acceptAndSettle(db, trade.id, T(6), noon("2027-04-19"));
    assert.equal(r.status, "executed");
    const t7After = await sheetBefore(T(6));
    assert.equal(t7After.tradedIn, t7Before.tradedIn + 10, "cap space arrives as traded-in room");
    assert.equal(t7After.salaries, t7Before.salaries + ROUND_SALARY[2] - ROUND_SALARY[9]);
    assert.equal(t7After.room, t7Before.room + 10 - (ROUND_SALARY[2] - ROUND_SALARY[9]));
    const [moved] = await db.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.id, pick.id));
    assert.equal(moved.currentFranchiseId, T(6));
    // Team 8 cannot dump its first-rounder for a round-11 salary: that lands it under the floor in season.
    const floorTrade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: T(7), nowMs: noon("2027-04-19"), assets: [
      { kind: "player", playerId: pl(7, 1), from: T(7), to: T(8) },
      { kind: "player", playerId: pl(8, 11), from: T(8), to: T(7) },
    ] }).catch((e) => e);
    assert.ok(floorTrade instanceof DraftEngineError && floorTrade.code === "cap_over", `the floor refuses the dump (${floorTrade?.code ?? "accepted"})`);
    // ...and cannot simply drop him either.
    assert.equal(await code(dropPlayer(db, league.id, T(7), pl(7, 1), SEASON, "mgr")), "under_floor");
    // Team 10 sends both its starting SPs for two hitters and is left one SP short of the minimum.
    const spTrade = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: T(9), nowMs: noon("2027-04-19"), assets: [
      { kind: "player", playerId: pl(9, 7), from: T(9), to: T(10) },
      { kind: "player", playerId: pl(9, 8), from: T(9), to: T(10) },
      { kind: "player", playerId: pl(10, 4), from: T(10), to: T(9) },
      { kind: "player", playerId: pl(10, 5), from: T(10), to: T(9) },
    ] });
    assert.equal((await acceptAndSettle(db, spTrade.id, T(10), noon("2027-04-19"))).status, "executed");
    const issues = await sweepLeague(db, await leagueRow(db, league.id), noon("2027-04-19"));
    assert.ok(issues.some((i) => i.franchiseId === T(9) && i.code === "min_active:SP"), "the sweep warns the team now under the SP minimum");
    // Team 6 picks up the bat team 2 dropped, on a two-year deal.
    await addPlayer(db, league.id, T(5), pl(1, 10), { season: SEASON, actorUserId: "mgr" });
  });
  await stampPickups(db, league.id, noon("2027-04-19"));
  await assertInvariants(ctx, "after the trades");

  // ── Week 3, with a strike date inside it ───────────────────────────────────
  await updateLeagueSettings(db, league.id, { scoring: { excludeGames: { dates: [EXCLUDED], gamePks: [] } } } as any, "commish");
  periodOpts.excluded = [EXCLUDED];
  await snapshotDays(db, league.id, "2027-04-19", "2027-04-25");
  await at("2027-04-26", () => scoreWeek(db, league.id, 3));
  await assertPeriod(ctx, 3, stats, periodOpts);
  // Team 10 threw one starter all week: under the innings minimum, ERA void.
  const w3 = (await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.week, 3)))).find((m: any) => m.franchiseA === T(9) || m.franchiseB === T(9));
  assert.ok((w3!.result as any).ipMinimum, "the short staff is flagged under the innings minimum");

  // ── A claim with a drop before week 4: the waiver drop books dead money too ─
  const claim2At = noon("2027-04-26") + 3600_000;
  await at("2027-04-26", () => submitWaiverClaim(db, { leagueId: league.id, franchiseId: T(11), playerId: fas[8].id, dropPlayerId: pl(11, 10), bid: 3, processAfterMs: claim2At }));
  const run2 = await runWithClock(claim2At + 60_000, async () => runLeagueWaivers(db, await leagueRow(db, league.id), claim2At + 60_000));
  assert.deepEqual(run2.awarded.map((a) => a.playerId), [fas[8].id]);
  spent += 3;
  await stampPickups(db, league.id, claim2At);
  const dead12 = await db.select().from(hostedCapLedger).where(and(eq(hostedCapLedger.leagueId, league.id), eq(hostedCapLedger.franchiseId, T(11)), eq(hostedCapLedger.entryType, "dead_cap")));
  assert.ok(dead12.length >= 1 && (dead12[0].ref as any).playerId === pl(11, 10), "the waiver drop left dead money");
  await assertInvariants(ctx, "after the second waiver run");

  // ── Week 4 closes the regular season ───────────────────────────────────────
  await snapshotDays(db, league.id, "2027-04-26", "2027-05-02");
  await at("2027-05-03", () => scoreWeek(db, league.id, 4));
  await assertPeriod(ctx, 4, stats, periodOpts);
  const regular = await assertStandings(ctx, CATS.length * 2 * 4, "end of the regular season");

  // ── Playoffs: six-team bracket with byes, toilet bowl for the other six, placement games ──
  const started = await at("2027-05-03", () => startPlayoffs(db, league.id, "commish"));
  const seeds: Record<string, number> = started.seeds;
  assert.deepEqual(Object.entries(seeds).sort((a, b) => a[1] - b[1]).map(([id]) => id), regular.slice(0, 6).map((r) => r.franchiseId), "seeds follow the standings");
  const toiletTeams = Object.keys(started.toiletSeeds);
  assert.equal(toiletTeams.length, 6);
  assert.ok(toiletTeams.every((id) => !(id in seeds)), "no team is in both brackets");
  let champion: string | null = null;
  for (let round = 1; round <= 5 && !(champion && !(await leagueRow(db, league.id)).settings.playoffs.sidePending); round++) {
    const week = 4 + round;
    const rows = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.week, week)));
    assert.ok(rows.length > 0, `playoff round ${round} has games`);
    const teamsThisWeek = rows.flatMap((m: any) => [m.franchiseA, m.franchiseB]).filter(Boolean);
    assert.equal(new Set(teamsThisWeek).size, teamsThisWeek.length, `round ${round}: no team plays twice in a week`);
    const { startsOn, endsOn } = rows[0];
    await snapshotDays(db, league.id, String(startsOn), String(endsOn));
    await at(addDays(String(endsOn), 1), () => scoreWeek(db, league.id, week));
    await assertPeriod(ctx, week, stats, { ...periodOpts, median: false });
    const adv = await at(addDays(String(endsOn), 1), () => advancePlayoffs(db, league.id, "commish"));
    if (adv.champion) champion = adv.champion;
    // Playoff games never touch the regular-season table.
    await assertStandings(ctx, CATS.length * 2 * 4, `after playoff round ${round}`);
  }
  const done = (await leagueRow(db, league.id)).settings.playoffs;
  assert.ok(champion && champion in seeds, "a playoff team is champion");
  assert.equal(done.champion, champion);
  assert.ok(done.toiletBowlLoser && toiletTeams.includes(done.toiletBowlLoser), "the toilet bowl produced its loser");
  assert.equal(done.sidePending, false);
  const places = done.places as Record<string, number>;
  assert.deepEqual(Object.values(places).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6], "places 1 to 6 each go to one playoff team");
  assert.ok(Object.keys(places).every((id) => id in seeds));
  assert.equal(places[champion!], 1);
  await assertInvariants(ctx, "after the playoffs");

  // ── Rollover into 2028 ─────────────────────────────────────────────────────
  const beforeRoll = await loadContracts(db, league.id);
  const deadBefore = (await db.select().from(hostedCapLedger).where(and(eq(hostedCapLedger.leagueId, league.id), eq(hostedCapLedger.entryType, "dead_cap")))).length;
  const roll = await at("2027-11-02", () => rolloverSeason(db, league.id, "commish", {}, noon("2027-11-02")));
  assert.equal(roll.nextSeason, 2028);
  assert.equal(roll.released, 0, "a keeper league releases nobody at rollover; the keeper cut does");
  assert.equal(roll.capNext, 200, "no cap growth");
  assert.equal(roll.duesOpened, 12);
  const lg28 = await leagueRow(db, league.id);
  assert.deepEqual([lg28.seasonYear, lg28.state], [2028, "predraft"]);
  // Salaries carry unchanged until the keeper cut raises the kept ones; rollover books no dead money.
  const after = await loadContracts(db, league.id);
  assert.equal(after.length, beforeRoll.length);
  assert.equal((await db.select().from(hostedCapLedger).where(and(eq(hostedCapLedger.leagueId, league.id), eq(hostedCapLedger.entryType, "dead_cap")))).length, deadBefore, "rollover books no dead money");
  const cap28 = hostedCapConfig(lg28.settings, 2028)!;
  const r1 = after.find((c) => c.playerId === pl(0, 1));
  assert.equal(contractSalaryFor(r1!, 2028, cap28.config), 40, "no raise at rollover: the keeper cut is the one raise");
  const { sheets: sheets28 } = await capSheets(db, league.id, 2028);
  assert.ok(sheets28.every((s) => s.capTotal >= 200));
  assert.equal(sheets28.find((s) => s.franchiseId === T(1))!.deadCap, 0, "this season's drop penalty stays in 2027");
  // Picks: the traded 2028 first stays with its new team; three seasons on the board, one row per slot.
  const picks = await db.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.leagueId, league.id)).orderBy(asc(hostedDraftPicks.season));
  const keyCount = new Map<string, number>();
  for (const p of picks) keyCount.set(`${p.season}|${p.round}|${p.originalFranchiseId}`, (keyCount.get(`${p.season}|${p.round}|${p.originalFranchiseId}`) ?? 0) + 1);
  assert.ok(Array.from(keyCount.values()).every((n) => n === 1), "one pick per season, round and original team");
  assert.ok([2028, 2029, 2030].every((s) => picks.some((p: any) => p.season === s)), "picks through 2030");
  const traded = picks.find((p: any) => p.season === 2028 && p.round === 1 && p.originalFranchiseId === T(0));
  assert.equal(traded!.currentFranchiseId, T(6));
  // Dues: last season's ledger stands, next season's opens for everyone.
  const dues = await db.select().from(hostedDuesLedger).where(eq(hostedDuesLedger.leagueId, league.id));
  assert.equal(dues.filter((d: any) => d.season === 2028).length, 12);
  assert.equal((await duesSummary(db, league.id, SEASON)).paid, 5);
  // The archive keeps the season: standings, the champion, the toilet bowl loser and the places.
  const [arch] = await db.select().from(hostedSeasonArchive).where(and(eq(hostedSeasonArchive.leagueId, league.id), eq(hostedSeasonArchive.season, SEASON)));
  assert.ok(arch, "the season is archived");
  assert.equal((arch.standings as any[]).length, 12);
  const awards: any = arch.awards;
  assert.equal(awards.champion, champion);
  assert.equal(awards.toiletBowlLoser, done.toiletBowlLoser, "the archive remembers the toilet bowl loser");
  assert.deepEqual(Object.fromEntries(awards.places.map((p: any) => [p.franchiseId, p.place])), places, "the archive remembers the placement games");
  // Next season's playoff state is clean.
  assert.equal(lg28.settings.playoffs.champion, null);
  assert.deepEqual(lg28.settings.playoffs.places, {});
  await assertInvariants({ ...ctx, faabBudget: 0 }, "after the rollover");
});

// ── Scenario B ───────────────────────────────────────────────────────────────

const SLOTS_B = { C: 1, "1B": 1, SS: 1, OF: 2, DH: 1, SP: 2, RP: 1, BN: 2, IL: 1, NA: 1, TAXI: 1 };
const PERIODS_B = [
  { week: 1, startsOn: "2027-04-05", endsOn: "2027-04-18" }, // biweekly
  { week: 2, startsOn: "2027-04-19", endsOn: "2027-04-25" },
  { week: 3, startsOn: "2027-04-26", endsOn: "2027-05-02" },
];

test("season simulation B: 8 teams, a biweekly period, rolling waivers in priority rounds, a mid-period trade, playoffs and rollover", async () => {
  resetSchemaProbe(); resetDayTotalsCache();
  const { db, client } = await createTestDb();
  const settings = {
    scoring: { format: "h2h_categories", categories: CATS },
    roster: { slots: SLOTS_B },
    rules: { gamesCapPerSlot: GAMES_CAP, ipMinimum: IP_MIN },
    waivers: { mode: "rolling" },
    playoffs: { teams: 4, weeksPerRound: 1, toiletBowl: true, placement: "third" },
    calendar: { openingDay: "2027-04-05", tradeDeadline: "2027-04-30", playoffsStart: "2027-05-03", seasonEnd: "2027-05-16", rollover: "2027-11-01" },
  };
  const { league, franchises, pool, byTeamRound, fas } = await seedLeague(db, client, {
    teams: 8, settings, season: SEASON, draftPlan: PLAN_A.slice(0, 10), freeAgents: ["OF", "SP", "RP", "1B", "OF"],
  });
  const F = franchises.map((f) => f.id);
  const pl = (t: number, r: number) => byTeamRound.get(`${t}|${r}`)!.id;
  const ctx: Ctx = { db, leagueId: league.id, franchiseIds: F, slots: SLOTS_B, reserveCaps: { IL: 1, NA: 1, TAXI: 1 }, cap: false, faabBudget: 0, faabSpent: () => 0, floorSeen: new Map() };

  // Built before the draft, so the hand-off leaves it as it is (see simulation A).
  const sched = await at("2027-03-19", () => generateSchedule(db, league.id, PERIODS_B));
  assert.deepEqual(sched, { inserted: 12, weeks: 3 });
  await transitionLeagueState(db, league.id, "predraft", "commish");
  await transitionLeagueState(db, league.id, "drafting", "commish");
  const draft = await at("2027-03-20", () => runStartupDraft(db, league, franchises, 10, byTeamRound, "2027-03-20"));
  // WP8: the last pick filled the rosters and opened the season; a second fill adds nothing.
  assert.equal((await db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).length, 80);
  assert.equal((await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].state, "in_season");
  assert.equal((await at("2027-03-20", () => populateRostersFromDraft(db, draft.id))).added, 0);
  assert.equal(new Set((await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id))).map((m: any) => m.week)).size, 3, "the hand-off kept the league's own schedule");
  await seedStats(db, pool, "2027-04-05", "2027-05-16");
  const stats = statIndex(pool, "2027-04-05", "2027-05-16");
  const opts = { gamesCapPerSlot: GAMES_CAP, ipMinimum: IP_MIN, excluded: [] as string[], median: false };
  await assertInvariants(ctx, "B after the draft");

  // ── The biweekly period, with waivers and a trade in the middle of it ─────
  await snapshotDays(db, league.id, "2027-04-05", "2027-04-11");
  // Waiver order 1..8 for the run. Team 1 wants X then Y, team 2 wants X then Z, team 3 wants Y.
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, waiverOrder: F }));
  const runAt = noon("2027-04-12");
  const [X, Y, Z] = [fas[0].id, fas[1].id, fas[2].id];
  const c = async (fid: string, pid: string) => at("2027-04-12", () => submitWaiverClaim(db, { leagueId: league.id, franchiseId: fid, playerId: pid, bid: 0, processAfterMs: runAt - 60_000 }));
  const t1x = await c(F[0], X), t1y = await c(F[0], Y), t2x = await c(F[1], X), t2z = await c(F[1], Z), t3y = await c(F[2], Y);
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, claimOrder: { [F[0]]: [t1x.id, t1y.id], [F[1]]: [t2x.id, t2z.id], [F[2]]: [t3y.id] } }));
  const run = await runWithClock(runAt, async () => runLeagueWaivers(db, await leagueRow(db, league.id), runAt));
  await stampPickups(db, league.id, runAt);
  const got = Object.fromEntries(run.awarded.map((a) => [a.playerId, a.franchiseId]));
  // Round 1 takes every team's first choice by waiver number: team 1 gets X, team 3 gets Y. Round 2: team 2's Z.
  assert.deepEqual(got, { [X]: F[0], [Y]: F[2], [Z]: F[1] }, "priority rounds: nobody's second choice runs before everyone's first");
  const statuses = Object.fromEntries((await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.leagueId, league.id))).map((r: any) => [r.id, r.status]));
  assert.deepEqual([statuses[t1x.id], statuses[t1y.id], statuses[t2x.id], statuses[t2z.id], statuses[t3y.id]], ["won", "lost", "lost", "won", "won"]);
  const order = (await leagueRow(db, league.id)).settings.waiverOrder as string[];
  assert.deepEqual(order.slice(-3), run.awarded.map((a) => a.franchiseId), "each winner drops to the bottom in the order it won");
  assert.equal(new Set(order).size, 8);
  // A trade in the middle of the period: the days before it score for the old team, the days after for the new one.
  await at("2027-04-12", async () => {
    const tr = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: F[3], nowMs: noon("2027-04-12"), assets: [
      { kind: "player", playerId: pl(3, 4), from: F[3], to: F[4] },
      { kind: "player", playerId: pl(4, 5), from: F[4], to: F[3] },
    ] });
    assert.equal((await acceptAndSettle(db, tr.id, F[4], noon("2027-04-12"))).status, "executed");
  });
  await assertInvariants(ctx, "B after waivers and a trade");
  await snapshotDays(db, league.id, "2027-04-12", "2027-04-18");
  await at("2027-04-19", () => scoreWeek(db, league.id, 1));
  await assertPeriod(ctx, 1, stats, opts);
  const seatedBy = async (fid: string, day: string) => {
    const [snap] = await db.select().from(hostedLineups).where(and(eq(hostedLineups.franchiseId, fid), eq(hostedLineups.periodKey, `D${day}`)));
    return Object.values((snap?.assignments ?? {}) as Record<string, string[]>).flat();
  };
  assert.ok((await seatedBy(F[3], "2027-04-11")).includes(pl(3, 4)) && (await seatedBy(F[4], "2027-04-12")).includes(pl(3, 4)), "the traded player's seat moves with him mid-period");
  await assertStandings(ctx, CATS.length, "B after the biweekly period");

  // ── Two weekly periods ─────────────────────────────────────────────────────
  for (const p of PERIODS_B.slice(1)) {
    await snapshotDays(db, league.id, p.startsOn, p.endsOn);
    await at(addDays(p.endsOn, 1), () => scoreWeek(db, league.id, p.week));
    await assertPeriod(ctx, p.week, stats, opts);
  }
  const table = await assertStandings(ctx, CATS.length * 3, "B end of the regular season");

  // ── Playoffs: four-team bracket, toilet bowl for the other four, a third-place game ──
  const started = await at("2027-05-03", () => startPlayoffs(db, league.id, "commish"));
  assert.deepEqual(Object.keys(started.seeds).sort(), table.slice(0, 4).map((r) => r.franchiseId).sort());
  for (let round = 1; round <= 2; round++) {
    const week = 3 + round;
    const rows = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.week, week)));
    const { startsOn, endsOn } = rows[0];
    await snapshotDays(db, league.id, String(startsOn), String(endsOn));
    await at(addDays(String(endsOn), 1), () => scoreWeek(db, league.id, week));
    await assertPeriod(ctx, week, stats, opts);
    await at(addDays(String(endsOn), 1), () => advancePlayoffs(db, league.id, "commish"));
  }
  const po = (await leagueRow(db, league.id)).settings.playoffs;
  assert.ok(po.champion && po.champion in started.seeds);
  assert.ok(po.toiletBowlLoser && po.toiletBowlLoser in started.toiletSeeds);
  assert.deepEqual(Object.values(po.places).sort(), [1, 2, 3, 4], "the third-place game settles places 3 and 4");
  await assertStandings(ctx, CATS.length * 3, "B after the playoffs");

  // ── Rollover: no contracts, so nobody leaves; the new season's table starts empty ──
  const rostered = (await rostersOf(db, league.id)).length;
  const roll = await at("2027-11-02", () => rolloverSeason(db, league.id, "commish", {}, noon("2027-11-02")));
  assert.equal(roll.released, 0);
  assert.equal((await rostersOf(db, league.id)).length, rostered);
  const [arch] = await db.select().from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, league.id));
  assert.equal((arch.awards as any).champion, po.champion);
  assert.equal((arch.awards as any).toiletBowlLoser, po.toiletBowlLoser);
  assert.deepEqual(Object.fromEntries((arch.awards as any).places.map((p: any) => [p.franchiseId, p.place])), po.places);
  const fresh = await h2hStandings(db, league.id);
  assert.ok(fresh.every((r) => r.w + r.l + r.t === 0), "2028 standings start from zero");
  assert.equal(await code(generateSchedule(db, league.id, [{ week: 1, startsOn: "2028-04-03", endsOn: "2028-04-16" }])), null, "the new season schedules a biweekly opener");
  await assertInvariants(ctx, "B after the rollover");
});
