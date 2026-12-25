/**
 * Arbitration in a contract league, the I/O, over
 * the pure rules in shared/hosted/arbitration.ts:
 *
 *   - arbitrationRead: the window, the team's budget and what it still owes, every other team's players it can raise
 *     with its own dollars on each, and (after the close, or for the commissioner) each player's total and raise. The
 *     website's Team tab panel and the app read it;
 *   - setArbitration: the one write (the website and the app both call it): a team's dollars on one player, or the
 *     commissioner's raise in `commissioner` mode;
 *   - closeArbitration: the hourly job's step. Once the window has closed, the minimums a team still owed go on each
 *     team's highest-paid player, every raise lands on the contract (it stays on his salary for the rest of the deal), and the close is
 *     logged once (arbitration_applied) with a contract history row per raise.
 *
 * Allocations live in hosted_arbitration (migration 0066, applied Sep 3 2026); every read and write checks the table
 * first, so a database without it does nothing.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { hostedArbitration } from "../../shared/models/hostedArbitration";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { arbitrationOn, contractModeOn, keptModel, resolveContracts } from "@shared/hosted/keeperSalaryCap";
import { contractTermLine } from "@shared/hosted/contractMode";
import { ownMoveLockRefusal } from "@shared/hosted/leagueGuards";
import { lastRolloverOf, rolledInto } from "@shared/hosted/contractOffseason";
import {
  arbitrationWindowOf, arbitrationEligible, allocationProblem, budgetOf, minimumsOwed, fillMinimums, arbitrationRaises, capRaise, budgetLine, owedLine,
  arbitrationRuleSentences, arbitrationChatLine, arbitrationRaisesLine, ARBITRATION_MODE_LABELS, ARBITRATION_HELP, ARBITRATION_CLOSED, ARBITRATION_SOON,
  type Allocation, type ArbitrationSettings, type ArbitrationWindow,
} from "@shared/hosted/arbitration";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { etDate } from "@shared/hosted/etTime";
import { fmtMoney } from "@shared/hosted/money";
import { clockNow } from "../lib/clock";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { contractFactsFor, contractsV2On } from "./contracts";
import { recordContractEvents } from "./contractHistory";
import { calendarsOf, playerFacts, rosteredOf, teamsOf } from "./contractOffseason";
import { playerNamesFor } from "./transactions";
import { postSystemMessage } from "./fun/onboarding";
import { tableExists } from "./schemaProbe";
import { notDemo } from "./demoLeagues";
import { lockLeague, requireLockedLeague } from "./rows";

export const ARBITRATION_TABLE = "hosted_arbitration";

/** The arbitration window for a league now (real once it rolled into its season). */
export function arbitrationWindowFor(league: any, nowMs = clockNow()): ArbitrationWindow {
  return arbitrationWindowOf(calendarsOf(league).cal, rolledInto(lastRolloverOf(league.settings), Number(league.seasonYear)), etDate(nowMs));
}

/** Each contract arbitration can raise this season: rostered, years set, covering the season. playerId -> facts. */
async function eligibleOf(db: HostedDb, league: any): Promise<Map<string, { playerId: string; franchiseId: string; salary: number; years: number; startSeason: number }>> {
  const season = Number(league.seasonYear);
  const [contracts, rostered] = await Promise.all([contractFactsFor(db, league.id), rosteredOf(db, league.id)]);
  // The cap config tells a kept league's floating rows (they carry forward) from deals that ran out.
  const config = hostedCapConfig(league.settings, season)?.config;
  const out = new Map<string, { playerId: string; franchiseId: string; salary: number; years: number; startSeason: number }>();
  // The league's Locked Contracts switch (kept model): off leaves locked contracts and tags out of every read, write and close.
  const lockedEligible = resolveContracts(league.settings).arbitration.lockedEligible;
  for (const c of contracts) if (rostered.has(`${c.franchiseId}:${c.playerId}`) && arbitrationEligible(c, season, config, { lockedEligible })) out.set(c.playerId, { playerId: c.playerId, franchiseId: c.franchiseId, salary: c.salary, years: c.years, startSeason: c.startSeason });
  return out;
}

async function allocationsOf(db: HostedDb, leagueId: string, season: number): Promise<{ rows: any[]; allocations: Allocation[] }> {
  const rows: any[] = await (db as any).select().from(hostedArbitration).where(and(eq(hostedArbitration.leagueId, leagueId), eq(hostedArbitration.season, season)));
  return { rows, allocations: rows.map((r) => ({ fromFranchiseId: String(r.fromFranchiseId), playerId: String(r.playerId), amount: Number(r.amount) })) };
}

/** This season's close already ran (its log row). */
async function closedFor(db: HostedDb, leagueId: string, season: number): Promise<any | null> {
  const rows: any[] = await (db as any).select({ payload: hostedLeagueAudit.payload }).from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, leagueId), eq(hostedLeagueAudit.action, "arbitration_applied")));
  return rows.find((r) => Number(r.payload?.season) === season)?.payload ?? null;
}

// ── The read ─────────────────────────────────────────────────────────────────

export interface ArbitrationPlayer { playerId: string; name: string; positions: string[]; mlbTeam: string | null; /** Added Dec 3 2026 (the hosted phone's rows). */ age: number | null; salary: number; term: string; mine: number; /** His salary with your dollars alone, under the raise limits; null with none on him, or in a league of bids. */ withMine: number | null; total: number | null; raise: number | null }
export interface ArbitrationTeam { teamId: string; teamName: string; owed: number; players: ArbitrationPlayer[] }
export interface ArbitrationRead {
  /** Arbitration runs in this league (contract mode with a mode); false: show nothing. */
  on: boolean;
  /** hosted_arbitration is there. */
  ready: boolean;
  season: number;
  capUnit: string;
  mode: ArbitrationSettings["mode"];
  modeLabel: string;
  window: ArbitrationWindow | null;
  /** The close ran: raises landed and totals show to everyone. */
  applied: boolean;
  teamId: string | null;
  teamName: string | null;
  /** The viewer can put dollars in now (the window is open; the commissioner while it is not applied, until Opening Day). */
  canAllocate: boolean;
  /**
   * The Team tab shows arbitration now: the league rolled into the season, Opening Day has not come, and the window is
   * open, the raises landed, or the viewer can still act. The website panel and the apps both go by it.
   */
  show: boolean;
  budget: { total: number; spent: number; left: number };
  budgetLine: string;
  /** What the team still owes each other team (allocation mode). */
  owedLine: string | null;
  /** The teams whose players the viewer can raise (every team for the commissioner in commissioner mode), most owed first. */
  teams: ArbitrationTeam[];
  /** After the close: every raise, biggest first. */
  /** mlbTeam, positions and age added Dec 3 2026 (the hosted phone's rows). */
  results: { playerId: string; name: string; mlbTeam: string | null; positions: string[]; age: number | null; teamId: string; teamName: string; from: number; raise: number; salary: number }[];
  rules: string[];
  line: string;
  help: string;
}

const OFF: Omit<ArbitrationRead, "season"> = {
  on: false, ready: false, capUnit: "$", mode: "off", modeLabel: ARBITRATION_MODE_LABELS.off, window: null, applied: false, teamId: null, teamName: null, canAllocate: false, show: false,
  budget: { total: 0, spent: 0, left: 0 }, budgetLine: "", owedLine: null, teams: [], results: [], rules: [], line: "", help: ARBITRATION_HELP,
};

/**
 * Arbitration for one team (the website's Team tab and the app). `commissioner`: totals show before the close, the
 * commissioner may act while it is not applied, and in `commissioner` mode every team's players are listed with the raise.
 * `holdsTeam`: the commissioner also runs a team here, so where teams put dollars on players (every mode but
 * commissioner) the totals and the raise stay hidden from them until the close, as from every other bidder.
 */
export async function arbitrationRead(db: HostedDb, league: any, franchiseId: string | null, opts: { nowMs?: number; commissioner?: boolean; holdsTeam?: boolean } = {}): Promise<ArbitrationRead> {
  const season = Number(league.seasonYear);
  if (!arbitrationOn(league.settings)) return { ...OFF, season };
  const s = resolveContracts(league.settings).arbitration;
  const unit = hostedCapConfig(league.settings, season)?.config.capUnit ?? "$";
  const window = arbitrationWindowFor(league, opts.nowMs ?? clockNow());
  const ready = await tableExists(db, ARBITRATION_TABLE);
  const base = { ...OFF, on: true, ready, season, capUnit: unit, mode: s.mode, modeLabel: ARBITRATION_MODE_LABELS[s.mode], window, rules: arbitrationRuleSentences(s, { kept: keptModel(league.settings) }), line: ready ? window.line : ARBITRATION_SOON };
  if (!ready) return base;
  const [teams, eligible, { allocations }, closed] = await Promise.all([teamsOf(db, league.id), eligibleOf(db, league), allocationsOf(db, league.id, season), closedFor(db, league.id, season)]);
  const applied = !!closed;
  const ownerOf = (pid: string) => eligible.get(pid)?.franchiseId ?? null;
  const salaryOf = (pid: string) => eligible.get(pid)?.salary ?? 0;
  const team = franchiseId ? teams.find((t) => t.id === franchiseId) ?? null : null;
  const commissionerMode = s.mode === "commissioner";
  const showTotals = applied || (!!opts.commissioner && (commissionerMode || !opts.holdsTeam));
  const totals = new Map<string, number>();
  for (const a of allocations) totals.set(a.playerId, (totals.get(a.playerId) ?? 0) + a.amount);
  // After the close, the raises that landed (a bid's raise was over the salary before it); before it, the commissioner's preview.
  const raises = applied ? new Map<string, number>(((closed?.raises ?? []) as any[]).map((r) => [String(r.playerId), Number(r.raise)])) : showTotals ? arbitrationRaises(s, allocations, salaryOf) : new Map<string, number>();
  const lister = commissionerMode ? (opts.commissioner ? teams : []) : team ? teams.filter((t) => t.id !== team.id) : [];
  const listed = Array.from(eligible.values()).filter((c) => lister.some((t) => t.id === c.franchiseId));
  const facts = await playerFacts(db, [...listed.map((c) => c.playerId), ...((closed?.raises ?? []).map((r: any) => String(r.playerId)))]);
  const mine = commissionerMode ? allocations.filter((a) => a.fromFranchiseId === ownerOf(a.playerId)) : team ? allocations.filter((a) => a.fromFranchiseId === team.id) : [];
  const mineOf = new Map(mine.map((a) => [a.playerId, a.amount]));
  const owed = team && !commissionerMode ? minimumsOwed(s, mine, team.id, teams.map((t) => t.id), ownerOf) : [];
  const owedOf = new Map(owed.map((o) => [o.teamId, o.owed]));
  const list: ArbitrationTeam[] = lister.map((t) => ({
    teamId: t.id, teamName: t.name, owed: owedOf.get(t.id) ?? 0,
    players: listed.filter((c) => c.franchiseId === t.id).sort((a, b) => b.salary - a.salary).map((c) => {
      const f = facts.get(c.playerId);
      return { playerId: c.playerId, name: f?.name ?? c.playerId, positions: f?.positions ?? [], mlbTeam: f?.mlbTeam ?? null, age: f?.age ?? null, salary: c.salary, term: contractTermLine(c), mine: mineOf.get(c.playerId) ?? 0, withMine: s.mode !== "bid" && mineOf.get(c.playerId) ? c.salary + capRaise(s, c.salary, mineOf.get(c.playerId)!) : null, total: showTotals ? totals.get(c.playerId) ?? 0 : null, raise: showTotals ? raises.get(c.playerId) ?? 0 : null };
    }),
  })).sort((a, b) => b.owed - a.owed || a.teamName.localeCompare(b.teamName));
  const b = budgetOf(s, mine, salaryOf);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const results = applied ? ((closed?.raises ?? []) as any[]).map((r) => { const f = facts.get(String(r.playerId)); return { playerId: String(r.playerId), name: f?.name ?? String(r.playerId), mlbTeam: f?.mlbTeam ?? null, positions: f?.positions ?? [], age: f?.age ?? null, teamId: String(r.franchiseId ?? ""), teamName: names.get(String(r.franchiseId ?? "")) ?? "", from: Number(r.from), raise: Number(r.raise), salary: Number(r.salary) }; }).sort((a, b) => b.raise - a.raise) : [];
  // The commissioner's hand (commissioner mode, or fixing a team's dollars after the close) runs from the window's opening
  // to Opening Day: before it opens there is nothing to set, and the card shows only its line in the offseason panel.
  const commissionerHand = !!opts.commissioner && (window.open || window.closed) && !window.seasonStarted;
  const canAllocate = !applied && (commissionerMode ? commissionerHand : !!team && (window.open || commissionerHand));
  const show = window.rolled && !window.seasonStarted && (window.open || applied || canAllocate);
  return {
    ...base, applied, teamId: team?.id ?? null, teamName: team?.name ?? null, canAllocate, show,
    budget: { total: commissionerMode ? 0 : s.budgetPerTeam, spent: b.spent, left: commissionerMode ? 0 : b.left },
    budgetLine: budgetLine(s, b.left, unit), owedLine: applied ? null : owedLine(owed, unit), teams: list, results,
    line: applied ? `${window.line} ${arbitrationRaisesLine(results.length)}` : window.line,
  };
}

// ── The write ────────────────────────────────────────────────────────────────

/**
 * One team's dollars on one player (0 takes them off), or the commissioner's raise in `commissioner` mode. The team needs
 * the window open; the commissioner (`byCommissioner`) may act for any team until the close. One write at a time per
 * league (the league row is locked), so a budget is never spent twice.
 */
export async function setArbitration(db: HostedDb, league: { id: string }, franchiseId: string | null, playerId: string, amount: number, actorUserId: string, nowMs = clockNow(), opts: { byCommissioner?: boolean } = {}): Promise<{ playerId: string; amount: number; line: string }> {
  if (!(await tableExists(db, ARBITRATION_TABLE))) throw err("not_ready", ARBITRATION_SOON);
  return (db as any).transaction(async (tx: any) => {
    const fresh = await requireLockedLeague(tx, league.id);
    if (!arbitrationOn(fresh.settings)) throw err("no_arbitration", "This league does not run arbitration.");
    const s = resolveContracts(fresh.settings).arbitration;
    const season = Number(fresh.seasonYear);
    const window = arbitrationWindowFor(fresh, nowMs);
    if (await closedFor(tx, fresh.id, season)) throw err("window_closed", ARBITRATION_CLOSED);
    if (!window.open && !(opts.byCommissioner && window.closed && !window.seasonStarted)) throw err("window_closed", window.closed ? ARBITRATION_CLOSED : window.line);
    const eligible = await eligibleOf(tx, fresh);
    const target = eligible.get(String(playerId));
    if (!target) throw err("not_found", "That player has no contract arbitration can raise.");
    const from = s.mode === "commissioner" ? target.franchiseId : franchiseId;
    if (!from) throw err("no_team", "Pick the team whose dollars these are.");
    { const locked = opts.byCommissioner ? null : ownMoveLockRefusal(fresh.settings, from); if (locked) throw err("team_locked", locked); }
    if (s.mode === "commissioner" && !opts.byCommissioner) throw err("commissioner_only", "The commissioner sets every raise in this league.");
    const unit = hostedCapConfig(fresh.settings, season)?.config.capUnit ?? "$";
    const { rows, allocations } = await allocationsOf(tx, fresh.id, season);
    const problem = allocationProblem(s, allocations, { fromFranchiseId: from, playerId: String(playerId), amount: Number(amount) }, (pid) => eligible.get(pid)?.franchiseId ?? null, { salaryOf: (pid) => eligible.get(pid)?.salary ?? 0, byCommissioner: opts.byCommissioner, unit });
    if (problem) throw err("bad_request", problem);
    const cur = rows.find((r) => String(r.fromFranchiseId) === from && String(r.playerId) === String(playerId));
    const amt = Number(amount);
    if (amt <= 0) { if (cur) await tx.delete(hostedArbitration).where(eq(hostedArbitration.id, cur.id)); }
    else if (cur) await tx.update(hostedArbitration).set({ amount: String(amt), updatedAt: new Date(nowMs) }).where(eq(hostedArbitration.id, cur.id));
    else await tx.insert(hostedArbitration).values({ leagueId: fresh.id, season, fromFranchiseId: from, playerId: String(playerId), amount: String(amt), createdAt: new Date(nowMs), updatedAt: new Date(nowMs) });
    const name = (await playerNamesFor(tx, [String(playerId)]))[String(playerId)] ?? "him";
    const money = fmtMoney(amt, unit);
    const line = amt <= 0 ? `Took your dollars off ${name}` : s.mode === "commissioner" ? `Raise for ${name}: ${money}` : s.mode === "bid" ? `You bid ${money} on ${name}` : `You put ${money} on ${name}`;
    return { playerId: String(playerId), amount: Math.max(0, amt), line };
  });
}

// ── The close ────────────────────────────────────────────────────────────────

/**
 * Land the raises once the window has closed (one league; the job). The minimums still owed are filled first (allocation
 * mode), then each raise goes on the contract's salary for the rest of the deal, with a history row and one log row for
 * the close. Safe to rerun: the log row makes it once a season. Returns how many salaries went up.
 */
export async function closeArbitration(db: HostedDb, leagueId: string, nowMs = clockNow()): Promise<number> {
  if (!(await tableExists(db, ARBITRATION_TABLE))) return 0;
  const out = await (db as any).transaction(async (tx: any) => {
    const fresh = await lockLeague(tx, leagueId);
    if (!fresh || !arbitrationOn(fresh.settings) || !arbitrationWindowFor(fresh, nowMs).closed) return null;
    const season = Number(fresh.seasonYear);
    if (await closedFor(tx, fresh.id, season)) return null;
    const s = resolveContracts(fresh.settings).arbitration;
    const [eligible, teams] = await Promise.all([eligibleOf(tx, fresh), teamsOf(tx, fresh.id)]);
    const { allocations } = await allocationsOf(tx, fresh.id, season);
    const ownerOf = (pid: string) => eligible.get(pid)?.franchiseId ?? null;
    // Allocation mode: a team that left a minimum unpaid pays it on that team's highest-paid player.
    const byTeam = new Map<string, string[]>();
    for (const c of Array.from(eligible.values()).sort((a, b) => b.salary - a.salary)) byTeam.set(c.franchiseId, [...(byTeam.get(c.franchiseId) ?? []), c.playerId]);
    const filled = fillMinimums(s, allocations.filter((a) => ownerOf(a.playerId) != null), teams.map((t) => t.id), byTeam, ownerOf);
    for (const f of filled) {
      await tx.execute(sql`INSERT INTO hosted_arbitration (league_id, season, from_franchise_id, player_id, amount, created_at, updated_at)
        VALUES (${fresh.id}::uuid, ${season}, ${f.fromFranchiseId}::uuid, ${f.playerId}, ${f.amount}, ${new Date(nowMs).toISOString()}::timestamptz, ${new Date(nowMs).toISOString()}::timestamptz)
        ON CONFLICT (league_id, season, from_franchise_id, player_id) DO UPDATE SET amount = hosted_arbitration.amount + EXCLUDED.amount, updated_at = EXCLUDED.updated_at`);
    }
    const all = [...allocations, ...filled].filter((a) => ownerOf(a.playerId) != null);
    const raises = arbitrationRaises(s, all, (pid) => eligible.get(pid)?.salary ?? 0);
    const landed: { playerId: string; franchiseId: string; from: number; raise: number; salary: number }[] = [];
    const v2 = await contractsV2On(tx);
    for (const [pid, raise] of raises) {
      const c = eligible.get(pid)!;
      const salary = c.salary + raise;
      // The raise lands on the salary for the rest of the deal: a contract's salary is the one on its row (contract mode, D3).
      if (v2) await tx.update(hostedContractsV2).set({ salary: String(salary), updatedAt: new Date(nowMs) }).where(and(eq(hostedContractsV2.leagueId, fresh.id), eq(hostedContractsV2.franchiseId, c.franchiseId), eq(hostedContractsV2.playerId, pid)));
      landed.push({ playerId: pid, franchiseId: c.franchiseId, from: c.salary, raise, salary });
    }
    await tx.update(hostedArbitration).set({ appliedAt: new Date(nowMs) }).where(and(eq(hostedArbitration.leagueId, fresh.id), eq(hostedArbitration.season, season)));
    await tx.insert(hostedLeagueAudit).values({ createdAt: new Date(nowMs), leagueId: fresh.id, actorUserId: "system", action: "arbitration_applied", payload: { season, mode: s.mode, count: landed.length, filled: filled.length, raises: landed } });
    await recordContractEvents(tx, fresh, landed.map((r) => {
      const c = eligible.get(r.playerId)!;
      return { playerId: r.playerId, franchiseId: r.franchiseId, event: "arbitrated" as const, season, salary: r.salary, years: c.years, startSeason: c.startSeason, actorUserId: "system", detail: { from: r.from, raise: r.raise } };
    }), nowMs);
    return landed.length;
  });
  if (out != null) await postSystemMessage(db, leagueId, arbitrationChatLine(out)).catch(() => {});
  return out ?? 0;
}

const LIVE_STATES = ["setup", "predraft", "drafting", "in_season", "offseason"];

/** The hourly step: close arbitration in every live contract league that runs it (never a demo or sample league). */
export async function runArbitration(db: HostedDb, nowMs = clockNow()): Promise<{ leagues: number; raised: number }> {
  if (!(await tableExists(db, ARBITRATION_TABLE))) return { leagues: 0, raised: 0 };
  const leagues: any[] = await (db as any).select().from(hostedLeagues).where(and(
    inArray(hostedLeagues.state, LIVE_STATES), sql`${hostedLeagues.visibility} <> 'sample'`, notDemo(),
    sql`${hostedLeagues.settings}->'keepers'->'contracts'->>'enabled' = 'true'`,
  ));
  let seen = 0, raised = 0;
  for (const league of leagues) {
    if (!contractModeOn(league.settings) || !arbitrationOn(league.settings)) continue;
    seen++;
    try { raised += await closeArbitration(db, league.id, nowMs); } catch (e: any) { console.warn(`[arbitration] ${league.id}:`, e?.message ?? e); }
  }
  return { leagues: seen, raised };
}
