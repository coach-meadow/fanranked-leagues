/**
 * Arbitration in a contract league. Pure: no I/O. The one owner of:
 *
 *   - the modes (keeperSalaryCap.ts holds the settings, off by default): `allocation` (Ottoneu style: each team spreads a
 *     budget, default $25, over OTHER teams' players, at least $1 and at most $3 on each other team), `bid` (a bid is a
 *     new salary and spends only its raise over his salary) and `commissioner` (the commissioner sets each raise);
 *   - the window: its own phase on the contract calendar (Arbitration Opens to Arbitration Closes, after the Decision
 *     Window and before the Roster Deadline, and closed before an early Free-Agent Auction opens: calendar.ts
 *     arbitrationBeforeAuction owns those dates), real only once the league rolled into the season;
 *   - which players can be raised: every contract that covers the season, never a deal waiting for its years or one that
 *     ran out (held for the Decision Window);
 *   - an allocation's checks (budget, per team, per player, never your own player), what each team still owes, the
 *     minimums filled in at the close, and each player's raise (the raise limits applied);
 *   - the words.
 *
 * The server side (reads, the one write, the close that lands the raises) is server/hosted/arbitration.ts.
 */
import { resolveContracts, type ArbitrationMode, type ArbitrationSettings } from "./keeperSalaryCap";
import { activeIn, floatingRow } from "./contracts";
import type { CapConfig } from "../salaryCap/types";
import { type LeagueCalendar } from "./calendar";
import { fmtIsoMonthDay, daysBetween } from "./etTime";
import { fmtMoney } from "./money";

export type { ArbitrationMode, ArbitrationSettings };

export const ARBITRATION_MODE_LABELS: Record<ArbitrationMode, string> = {
  off: "Off",
  allocation: "Allocation",
  bid: "Bids",
  commissioner: "Set by the Commissioner",
};

/** The Keepers step's and League Settings' words for each mode. */
export const ARBITRATION_MODE_HINTS: Record<ArbitrationMode, string> = {
  off: "Off: salaries change only at the rollover, by a tag or by the commissioner.",
  allocation: "Each team spreads its budget over other teams' players. Each player's salary rises by what he was given.",
  bid: "Each team bids a new salary on other teams' players. The highest bid above his salary becomes his salary, and a bid spends only its raise.",
  commissioner: "The commissioner sets each raise during the window.",
};

/** The league's arbitration settings (contract mode only; off elsewhere). */
export const arbitrationSettingsOf = (settings: any): ArbitrationSettings => resolveContracts(settings).arbitration;

// ── The window ───────────────────────────────────────────────────────────────

export interface ArbitrationWindow {
  /** The league rolled into this season, so the window is real (a league in its first season has none). */
  rolled: boolean;
  opensOn: string;
  closesOn: string;
  open: boolean;
  /** Past its close: the raises land (once). */
  closed: boolean;
  /** Opening Day has come: the offseason's arbitration is over for the season (no panel, no commissioner fixes). */
  seasonStarted: boolean;
  daysLeft: number | null;
  line: string;
}

/**
 * The arbitration window for the season the league is in, from its calendar (Arbitration Opens to Arbitration Closes).
 * `rolled`: the league rolled into this season (contractOffseason.rolledInto), so the window is real.
 */
export function arbitrationWindowOf(cal: Required<LeagueCalendar>, rolled: boolean, today: string): ArbitrationWindow {
  const opensOn = cal.arbitrationOpen, closesOn = cal.arbitrationClose;
  const open = rolled && today >= opensOn && today <= closesOn;
  const closed = rolled && today > closesOn;
  const seasonStarted = rolled && today >= cal.openingDay;
  const daysLeft = open ? daysBetween(today, closesOn) : null;
  const span = `${fmtIsoMonthDay(opensOn)} to ${fmtIsoMonthDay(closesOn)}`;
  const line = !rolled ? `Arbitration runs ${span} in the offseason after a season is played.`
    : open ? `Arbitration is open through ${fmtIsoMonthDay(closesOn)}${daysLeft === 0 ? " (today is the last day)" : daysLeft === 1 ? " (1 day left)" : ` (${daysLeft} days left)`}. The raises land when it closes.`
    : closed ? `Arbitration closed on ${fmtIsoMonthDay(closesOn)}.`
    : `Arbitration runs ${span}.`;
  return { rolled, opensOn, closesOn, open, closed, seasonStarted, daysLeft, line };
}

/**
 * In the every-player-kept model, a row the league's "Locked Contracts" switch covers: a contract of 2 years or more, or a
 * Franchise Tag (neither floats, floatingRow). A rookie deal is not one: it stays open to arbitration either way.
 */
export const lockedRow = (c: { years: number; contractType?: string | null }): boolean =>
  !floatingRow({ contractType: c.contractType ?? null, years: Math.max(1, Math.floor(Number(c.years) || 1)) }) && c.contractType !== "rookie";

/**
 * A contract arbitration can raise in `season`: it covers the season, its years are set, and it has not run out. With the
 * league's cap config, a floating player in the every-player-kept model counts too (his row carries forward, activeIn).
 * `opts.lockedEligible` false (the league's arbitration setting, kept model only) leaves out locked contracts and tags.
 */
export function arbitrationEligible(c: { years: number; startSeason: number; contractType?: string | null }, season: number, config?: Pick<CapConfig, "contracts">, opts: { lockedEligible?: boolean } = {}): boolean {
  // "unset" is contractMode.CONTRACT_YEARS_UNSET (not imported: contractMode prints these rules).
  if (c.contractType === "unset") return false;
  if (!activeIn({ years: Math.max(1, Math.floor(Number(c.years) || 1)), startSeason: Number(c.startSeason), contractType: (c.contractType ?? null) as Parameters<typeof activeIn>[0]["contractType"] }, season, config)) return false;
  // The switch only means something where floating and locked players sit side by side: the kept model.
  if (opts.lockedEligible === false && config?.contracts.keptFloating && lockedRow(c)) return false;
  return true;
}

/** The rule sentence for a kept league that keeps arbitration off locked contracts (the Rules tab, the arbitration page). */
export const LOCKED_NOT_ELIGIBLE = "Players locked into contracts or on a Franchise Tag cannot be raised. Only floating players and rookie deals can.";

// ── Allocations ──────────────────────────────────────────────────────────────

/** One team's dollars on one player (the commissioner's raise in `commissioner` mode, from the team holding him). */
export interface Allocation { fromFranchiseId: string; playerId: string; amount: number }

/** What an allocation spends: its amount, or in bid mode only the raise it asks for over his salary. */
export function allocationCost(s: ArbitrationSettings, a: Allocation, salaryOf?: (playerId: string) => number): number {
  if (s.mode !== "bid") return a.amount;
  const salary = salaryOf ? Number(salaryOf(a.playerId)) || 0 : 0;
  return Math.max(0, a.amount - salary);
}

/**
 * Why this allocation cannot go in, or null: never on your own player, a bid must beat his salary, the per-player limit,
 * the per-team limit (allocation mode) and the budget. `ownerOf` names the team holding each player. The commissioner's
 * raise (`commissioner` mode) passes `byCommissioner` and is only checked for being zero or more.
 */
export function allocationProblem(
  s: ArbitrationSettings, existing: readonly Allocation[], next: Allocation, ownerOf: (playerId: string) => string | null,
  opts: { salaryOf?: (playerId: string) => number; byCommissioner?: boolean; unit?: string } = {},
): string | null {
  const unit = opts.unit ?? "$";
  if (!(Number.isFinite(next.amount) && next.amount >= 0)) return "Put $0 or more.";
  if (!Number.isInteger(next.amount)) return "Use whole dollars.";
  if (s.mode === "commissioner") return opts.byCommissioner ? null : "The commissioner sets every raise in this league.";
  const owner = ownerOf(next.playerId);
  if (owner === next.fromFranchiseId) return "You cannot put arbitration on your own player.";
  if (next.amount === 0) return null;
  if (s.mode === "bid" && opts.salaryOf) {
    const salary = Number(opts.salaryOf(next.playerId)) || 0;
    if (next.amount <= salary) return `A bid must be more than his salary of ${fmtMoney(salary, unit)}.`;
  }
  const cost = allocationCost(s, next, opts.salaryOf);
  if (s.maxPerPlayer > 0 && cost > s.maxPerPlayer) return s.mode === "bid" ? `At most ${fmtMoney(s.maxPerPlayer, unit)} over his salary on one player.` : `At most ${fmtMoney(s.maxPerPlayer, unit)} on one player.`;
  const mine = existing.filter((a) => a.fromFranchiseId === next.fromFranchiseId && a.playerId !== next.playerId);
  if (s.mode === "allocation" && s.maxPerTeam > 0 && owner) {
    const onTeam = mine.filter((a) => ownerOf(a.playerId) === owner).reduce((n, a) => n + a.amount, 0);
    if (onTeam + next.amount > s.maxPerTeam) return `At most ${fmtMoney(s.maxPerTeam, unit)} on one team's players (${fmtMoney(onTeam, unit)} there already).`;
  }
  const spent = mine.reduce((n, a) => n + allocationCost(s, a, opts.salaryOf), 0);
  if (spent + cost > s.budgetPerTeam) return `That would put you over your ${fmtMoney(s.budgetPerTeam, unit)} budget (${fmtMoney(spent, unit)} used).`;
  return null;
}

/**
 * A $ stepper on another team's player: the amounts one step down and one step up from what you put on him, and whether
 * each would go in (allocationProblem). In bid mode the first step up is a dollar over his salary, and a step down to
 * his salary or below takes the bid off.
 */
export function allocationSteps(
  s: ArbitrationSettings, existing: readonly Allocation[], at: { fromFranchiseId: string; playerId: string }, ownerOf: (playerId: string) => string | null,
  opts: { salaryOf?: (playerId: string) => number } = {},
): { less: boolean; more: boolean; down: number; up: number } {
  const cur = existing.find((a) => a.fromFranchiseId === at.fromFranchiseId && a.playerId === at.playerId)?.amount ?? 0;
  const salary = s.mode === "bid" ? Number(opts.salaryOf?.(at.playerId)) || 0 : 0;
  const up = s.mode === "bid" && cur <= salary ? salary + 1 : cur + 1;
  const down = cur <= 0 || (s.mode === "bid" && cur - 1 <= salary) ? 0 : cur - 1;
  return {
    less: cur > 0 && allocationProblem(s, existing, { ...at, amount: down }, ownerOf, opts) === null,
    more: allocationProblem(s, existing, { ...at, amount: up }, ownerOf, opts) === null,
    down, up,
  };
}

/** A team's spending: what it used of its budget, what is left. */
export function budgetOf(s: ArbitrationSettings, mine: readonly Allocation[], salaryOf?: (playerId: string) => number): { spent: number; left: number } {
  const spent = mine.reduce((n, a) => n + allocationCost(s, a, salaryOf), 0);
  return { spent, left: Math.max(0, s.budgetPerTeam - spent) };
}

/** What a team still owes each other team in allocation mode (the least per team, less what it put there). */
export function minimumsOwed(s: ArbitrationSettings, mine: readonly Allocation[], fromFranchiseId: string, teams: readonly string[], ownerOf: (playerId: string) => string | null): { teamId: string; owed: number }[] {
  if (s.mode !== "allocation" || s.minPerTeam <= 0) return [];
  return teams.filter((t) => t !== fromFranchiseId).map((t) => ({ teamId: t, owed: Math.max(0, s.minPerTeam - mine.filter((a) => ownerOf(a.playerId) === t).reduce((n, a) => n + a.amount, 0)) })).filter((x) => x.owed > 0);
}

/**
 * The minimums filled in at the close (allocation mode): every dollar a team still owed another team goes on that team's
 * highest-paid player who can be raised (`eligibleByTeam`, highest salary first). Returns the allocations to add.
 */
export function fillMinimums(s: ArbitrationSettings, allocations: readonly Allocation[], teams: readonly string[], eligibleByTeam: ReadonlyMap<string, readonly string[]>, ownerOf: (playerId: string) => string | null): Allocation[] {
  const out: Allocation[] = [];
  for (const from of teams) {
    const mine = allocations.filter((a) => a.fromFranchiseId === from);
    for (const o of minimumsOwed(s, mine, from, teams, ownerOf)) {
      const top = eligibleByTeam.get(o.teamId)?.[0];
      if (top) out.push({ fromFranchiseId: from, playerId: top, amount: o.owed });
    }
  }
  return out;
}

/** The raise limits applied to a proposed raise, whole dollars. */
export function capRaise(s: ArbitrationSettings, salary: number, raise: number): number {
  let r = Math.max(0, raise);
  if (s.raiseCapPct > 0) r = Math.min(r, (salary * s.raiseCapPct) / 100);
  if (s.raiseCapAmount > 0) r = Math.min(r, s.raiseCapAmount);
  return Math.round(r);
}

/** playerId -> raise from every allocation in the round: the sum (allocation, commissioner) or the top bid over his salary (bid). */
export function arbitrationRaises(s: ArbitrationSettings, allocations: readonly Allocation[], salaryOf: (playerId: string) => number): Map<string, number> {
  const out = new Map<string, number>();
  const byPlayer = new Map<string, Allocation[]>();
  for (const a of allocations) byPlayer.set(a.playerId, [...(byPlayer.get(a.playerId) ?? []), a]);
  for (const [pid, list] of byPlayer) {
    const salary = Number(salaryOf(pid)) || 0;
    const raise = s.mode === "bid" ? Math.max(0, Math.max(...list.map((a) => a.amount)) - salary) : list.reduce((n, a) => n + a.amount, 0);
    const capped = capRaise(s, salary, raise);
    if (capped > 0) out.set(pid, capped);
  }
  return out;
}

/** What you have put on one team's players: the sum of your dollars on each. */
export const spentOnTeam = (players: readonly { mine: number }[]): number => players.reduce((n, p) => n + p.mine, 0);

// ── Words ────────────────────────────────────────────────────────────────────

/** The budget line over a team's allocations: "$9 of $25 left. At least $1 and at most $3 on each other team." */
export function budgetLine(s: ArbitrationSettings, left: number, unit = "$"): string {
  if (s.mode === "commissioner") return "The commissioner sets every raise.";
  const parts = [`${fmtMoney(left, unit)} of ${fmtMoney(s.budgetPerTeam, unit)} left.`];
  if (s.mode === "allocation" && (s.minPerTeam > 0 || s.maxPerTeam > 0)) {
    parts.push(s.minPerTeam > 0 && s.maxPerTeam > 0 ? `At least ${fmtMoney(s.minPerTeam, unit)} and at most ${fmtMoney(s.maxPerTeam, unit)} on each other team.`
      : s.minPerTeam > 0 ? `At least ${fmtMoney(s.minPerTeam, unit)} on each other team.` : `At most ${fmtMoney(s.maxPerTeam, unit)} on each other team.`);
  }
  if (s.maxPerPlayer > 0) parts.push(`At most ${fmtMoney(s.maxPerPlayer, unit)}${s.mode === "bid" ? " over his salary" : ""} on one player.`);
  return parts.join(" ");
}

/** The line under the budget while a team still owes minimums: "You still owe $1 to 3 teams. Anything left owed goes on each team's highest-paid player at the close." */
export function owedLine(owed: readonly { owed: number }[], unit = "$"): string | null {
  if (!owed.length) return null;
  return `You still owe ${fmtMoney(owedTotal(owed), unit)} across ${owed.length === 1 ? "1 team" : `${owed.length} teams`}. ${OWED_AT_CLOSE}`;
}

/** What a team still owes in minimums, across the teams it owes (the phone's tile prints it beside the count). */
export const owedTotal = (owed: readonly { owed: number }[]): number => owed.reduce((n, o) => n + o.owed, 0);

/** What happens to minimums still owed when the window closes (the owed line's second sentence). */
export const OWED_AT_CLOSE = "Anything still owed at the close goes on each team's highest-paid player.";

/**
 * The rule sentences the Rules tab and the apps print (contract mode with arbitration on). `opts.kept`: the league is on
 * the every-player-kept model, the only one where the Locked Contracts switch applies.
 */
export function arbitrationRuleSentences(s: ArbitrationSettings, opts: { kept?: boolean } = {}): string[] {
  if (s.mode === "off") return [];
  const out: string[] = [];
  if (s.mode === "allocation") out.push(`Arbitration: in its window after the Decision Window, each team spreads ${fmtMoney(s.budgetPerTeam)} over other teams' players${s.minPerTeam > 0 ? `, at least ${fmtMoney(s.minPerTeam)} on each other team` : ""}${s.maxPerTeam > 0 ? ` and at most ${fmtMoney(s.maxPerTeam)}` : ""}. Each player's salary rises by what he was given.`);
  if (s.mode === "bid") out.push(`Arbitration: in its window after the Decision Window, each team bids new salaries on other teams' players with ${fmtMoney(s.budgetPerTeam)} of raises to spend. The highest bid above his salary becomes his salary.`);
  if (s.mode === "commissioner") out.push("Arbitration: in its window after the Decision Window, the commissioner sets raises on salaries.");
  if (s.maxPerPlayer > 0) out.push(`No team puts more than ${fmtMoney(s.maxPerPlayer)}${s.mode === "bid" ? " over his salary" : ""} on one player.`);
  if (s.raiseCapPct > 0 || s.raiseCapAmount > 0) out.push(`No raise is more than ${[s.raiseCapPct > 0 ? `${s.raiseCapPct}% of his salary` : null, s.raiseCapAmount > 0 ? fmtMoney(s.raiseCapAmount) : null].filter(Boolean).join(" or ")}.`);
  if (opts.kept && s.lockedEligible === false) out.push(LOCKED_NOT_ELIGIBLE);
  out.push("What each team put on a player stays hidden until the window closes. The raises land then and stay for the rest of his contract.");
  return out;
}

/** What the close did to salaries, the sentence after the window's "Arbitration closed on ..." line. */
export function arbitrationRaisesLine(n: number): string {
  return n === 0 ? "No salary went up." : `${n === 1 ? "1 salary went up" : `${n} salaries went up`}; each team's new salaries are on its Cap Sheet.`;
}

/** The league chat line when the raises land. */
export function arbitrationChatLine(n: number): string {
  return `Arbitration closed. ${arbitrationRaisesLine(n)}`;
}

/** The league log's sentence for the close (activity feed). */
export function arbitrationLogText(p: { count?: number | null; season?: number | null }): string {
  const n = Number(p.count) || 0;
  return `Arbitration for ${p.season ?? "the season"} closed: ${n === 1 ? "1 salary went up" : `${n} salaries went up`}`;
}

export const ARBITRATION_HELP = "Put dollars on other teams' players to raise their salaries. Totals stay hidden until the window closes, then each raise lands for the rest of his contract.";
export const ARBITRATION_CLOSED = "Arbitration is closed.";
export const ARBITRATION_SOON = "Arbitration starts once the league's arbitration table is switched on.";
