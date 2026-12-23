/**
 * The hard cap on a roster move a manager makes himself. Bringing a player back from the IL or up from the Minors puts
 * his full salary back on the cap (the league's IL Relief and the Minors share apply only while he is parked), so in a
 * hard-cap league the move is refused when it would leave the team over the cap. The rule is
 * shared/hosted/capEnforcement.ts capMoveProblem; this reads the books. Its own module because the cap sheet's store
 * (contracts.ts) cannot import the offseason calendar (contractOffseason.ts imports it).
 *
 * Callers: the lineup move (fun/slotMove.ts, the website's Activate and the app's lineup writes), the park route
 * (PUT /roster/park) and a planned day's seats when they land (dayLineups.ts applyPlannedSeat). Not refused: the
 * commissioner acting for another team, and the system's own moves (the forced IL return and the Minors graduation in
 * newsFeed.ts activateByRule); the nightly legality sweep flags a team those leave over the cap.
 */
import { activeSalaryFor, buildCapSheet, hostedCapConfig } from "@shared/hosted/contracts";
import { benchIsReserve, reserveRosterOf, type SeatBudget } from "@shared/hosted/rosterSlots";
import { capMoveProblem, enforcementOn, resolveEnforcement, type EnforcementSettings } from "@shared/hosted/capEnforcement";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { etDate } from "@shared/hosted/etTime";
import { clockNow } from "../lib/clock";
import { loadContracts, loadLedger, withTodaysSeats } from "./contracts";
import { calendarsOf } from "./contractOffseason";
import type { HostedDb } from "./core/db";

/** The league's Over the Cap rule as a move meets it today: a contract league's hard cap is soft until its Free-Agent Auction (CO6). */
export function enforcementToday(league: { settings?: unknown; seasonYear?: number | null; mode?: string | null }, nowMs = clockNow()): EnforcementSettings {
  return enforcementOn(resolveEnforcement(league.settings), contractModeOn(league.settings) ? calendarsOf(league).cal.faAuction : null, etDate(nowMs));
}

/**
 * Why moving these players of one team to these stored slots (player id -> slot, as hosted_rosters stores it: "il",
 * "minors", "bench", a seat key) would break a hard cap, or null. Nothing is read in a league with no cap or no hard cap.
 * `slotsBefore`: where the moving players sit before the move, where that is not their stored row (a league that counts
 * the Bench as reserve passes each one's seat on the day, so a bench row the lineup seats reads as active, Dec 5 2026).
 */
export async function rosterMoveCapProblem(db: HostedDb, league: { id: string; settings?: unknown; seasonYear: number; mode?: string | null }, franchiseId: string, slotsAfter: Record<string, string | null>, nowMs = clockNow(), slotsBefore?: Record<string, string | null>): Promise<string | null> {
  const cap = hostedCapConfig(league.settings, league.seasonYear);
  if (!cap || !Object.keys(slotsAfter).length) return null;
  const e = enforcementToday(league, nowMs);
  if (e.mode !== "hard") return null;
  const season = Number(league.seasonYear);
  const [contracts, ledger] = await Promise.all([loadContracts(db, league.id).then((c) => withTodaysSeats(db, league, c)), loadLedger(db, league.id)]);
  const moving = (c: { franchiseId: string; playerId: string }) => String(c.franchiseId) === String(franchiseId) && c.playerId in slotsAfter;
  if (!contracts.some(moving)) return null;
  const before = slotsBefore ? contracts.map((c) => (moving(c) && c.playerId in slotsBefore ? { ...c, slot: slotsBefore[c.playerId] } : c)) : contracts;
  const after = contracts.map((c) => (moving(c) ? { ...c, slot: slotsAfter[c.playerId] } : c));
  return capMoveProblem(e, buildCapSheet(franchiseId, before, ledger, cap, season), buildCapSheet(franchiseId, after, ledger, cap, season), cap.config.capUnit);
}

/**
 * The Active Roster Cap each team's automatic seating must hold, by team, or null where the seating is
 * free: only a league that counts the Bench as reserve, holds an Active Roster Cap and blocks moves over the cap today.
 * There a player seated into the lineup joins the active roster, so every seating (the day's lineup, the team page,
 * Start Active Players, Optimize Lineup, a lineup move's reseat) passes this to rosterSlots.assignSlots, the one rule.
 * Each team's salaries are its contracts' Active Roster Cap salaries for the season (activeSalaryFor).
 */
export type SeatBudgets = (franchiseId?: string | null) => SeatBudget;
export async function seatBudgetsFor(db: HostedDb, league: { id: string; settings?: unknown; seasonYear: number; mode?: string | null }, nowMs = clockNow()): Promise<SeatBudgets | null> {
  const reserve = reserveRosterOf(league.settings);
  if (!benchIsReserve(reserve)) return null;
  const cap = hostedCapConfig(league.settings, league.seasonYear);
  if (!cap || cap.activeCap == null || enforcementToday(league, nowMs).mode !== "hard") return null;
  const season = Number(league.seasonYear);
  const byTeam = new Map<string, Map<string, number>>();
  // A seating handed one team's rows without its id reads each player's salary league-wide (one contract per player,
  // except in a league that lets teams hold copies of a player).
  const all = new Map<string, number>();
  for (const c of await loadContracts(db, league.id)) {
    const fid = String(c.franchiseId);
    const salary = activeSalaryFor(c, season, cap.config);
    if (!byTeam.has(fid)) byTeam.set(fid, new Map());
    byTeam.get(fid)!.set(c.playerId, salary);
    all.set(c.playerId, salary);
  }
  const activeCap = cap.activeCap;
  return (franchiseId) => {
    const m = franchiseId ? byTeam.get(String(franchiseId)) : all;
    return { cap: activeCap, reserve, salaryOf: (id: string) => m?.get(id) ?? 0 };
  };
}
