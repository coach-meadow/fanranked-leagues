/**
 * The roster page's two groups: the Active Roster and the Reserve Roster, each with its count and its
 * salary, and the total against the roster maximum and the team cap:
 *
 *   Active Roster 23/23 · $331 / $350
 *   Reserve Roster 17 · $157
 *   Total 40/40 · $488 / $500
 *
 * Which spots make up each group is the league's Reserve Roster (rosterSlots.countsAsReserve, the one rule). Pure: the
 * team day (server/hosted/fun/teamDay.ts) hands in the seats and the cap sheet, and the website and the app print the
 * lines as they come.
 */
import { fmtMoney, cents } from "./money";
import { RESERVE_SLOTS, activeRosterSpots, benchIsReserve, countsAsReserve, slotCount, type CustomSlot, type ReserveRoster, type RosterSlots } from "./rosterSlots";
import type { CapSheet } from "./contracts";

export interface RosterGroup {
  count: number;
  /** The most players the group may hold: the active limit, or the roster maximum for the total. Null for the Reserve Roster. */
  limit: number | null;
  /** The group's salary in a salary cap league, else null. */
  salary: number | null;
  /** The cap the salary is held to: the Active Roster Cap or the team cap; null where there is none. */
  cap: number | null;
  /** The group in one line, ready to print. */
  line: string;
}
export interface RosterGroups { active: RosterGroup; reserve: RosterGroup; total: RosterGroup }

/**
 * The groups for one team. `seats`: each rostered player's seat on the day (a lineup slot, BN, or a reserve spot, in any
 * vocabulary). `activeLimit`: the active roster limit the league enforces today (the roster limit, with its offseason
 * size and IL replacement spots); where the league counts the Bench as reserve the Active Roster is the lineup, so its
 * size is the lineup's spots instead (rosterSlots.activeRosterSpots). `sheet`: the team's cap sheet in a salary cap
 * league, else null.
 */
export function rosterGroupsOf(o: {
  seats: Readonly<Record<string, string | null | undefined>>;
  slots: RosterSlots | null | undefined;
  custom?: readonly CustomSlot[];
  reserve: ReserveRoster;
  activeLimit: number;
  sheet: Pick<CapSheet, "used" | "room" | "capUnit" | "active" | "contracts"> | null;
}): RosterGroups {
  const ids = Object.keys(o.seats);
  const inReserve = ids.filter((id) => countsAsReserve(o.seats[id], o.reserve));
  const reserveIds = new Set(inReserve);
  const activeIds = ids.filter((id) => !reserveIds.has(id));
  const bench = benchIsReserve(o.reserve);
  const activeLimit = bench ? activeRosterSpots(o.slots, o.custom, o.reserve) : o.activeLimit;
  // The roster maximum: the active limit plus every spot the Reserve Roster holds (the Bench is in the limit already
  // where the Bench counts as reserve: activeRosterSpots leaves it out, so it is added here).
  const reserveSpots = RESERVE_SLOTS.filter((k) => countsAsReserve(k, o.reserve)).reduce((a, k) => a + slotCount(o.slots, k), 0) + (bench ? slotCount(o.slots, "BN") : 0);
  const totalMax = activeLimit + reserveSpots;
  const s = o.sheet;
  const salaryOf = new Map((s?.contracts ?? []).map((c) => [c.playerId, c.salary]));
  const sum = (list: readonly string[]) => cents(list.reduce((a, id) => a + (salaryOf.get(id) ?? 0), 0));
  const unit = s?.capUnit ?? "$";
  const m = (n: number) => fmtMoney(n, unit);
  // The Active Roster Cap's own books where the league has one (the salary it is held to), else the players' salaries.
  const activeSalary = s ? (s.active ? s.active.used : sum(activeIds)) : null;
  const reserveSalary = s ? sum(inReserve) : null;
  const totalCap = s ? cents(s.used + s.room) : null;
  const money = (salary: number | null, cap: number | null) => (salary == null ? "" : ` · ${m(salary)}${cap != null ? ` / ${m(cap)}` : ""}`);
  const active: RosterGroup = { count: activeIds.length, limit: activeLimit, salary: activeSalary, cap: s?.active?.cap ?? null, line: "" };
  active.line = `Active Roster ${active.count}/${activeLimit}${money(activeSalary, active.cap)}`;
  const reserve: RosterGroup = { count: inReserve.length, limit: null, salary: reserveSalary, cap: null, line: `Reserve Roster ${inReserve.length}${money(reserveSalary, null)}` };
  const total: RosterGroup = { count: ids.length, limit: totalMax, salary: s ? s.used : null, cap: totalCap, line: `Total ${ids.length}/${totalMax}${money(s ? s.used : null, totalCap)}` };
  return { active, reserve, total };
}
