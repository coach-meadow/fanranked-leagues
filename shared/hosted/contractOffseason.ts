/**
 * A contract league's offseason. Pure: no I/O.
 * The one owner of:
 *
 *   - the offseason calendar: seven phases (Rollover, Decision Window, Offseason Trading, Roster Deadline, Rookie Draft,
 *     Free-Agent Auction, Season), their dates from the league calendar (calendar.ts holds the dates; a commissioner moves
 *     them under League Calendar, never removes them), which one is on now, and when its reminders go;
 *   - the Decision Window: the deals that ran out with last season are held on their teams until it closes, and each one
 *     gets Tag or Let Go. Anything not tagged at the close is let go into the Free-Agent Auction;
 *   - the Franchise Tag: one a team a season, a 1-year deal at the cap book's tag price (salaryCap/contractSalary.ts tagSalary:
 *     the top-5 salary average at his position or 120% of his salary), never two years running on one player;
 *   - rookie deals: $1 for every rookie draft pick (contracts.rookieSalary), 3 seasons, $0 against
 *     the cap in a Minors spot, and the clock that waits for his first season out of the Minors;
 *   - the words: phase lines, the decision line, who still owes a decision, each choice's sentence.
 *
 * The server side (reads, writes, the job and its reminders) is server/hosted/contractOffseason.ts; the contract facts
 * stay contractMode.ts's.
 */
import { tagSalary } from "../salaryCap/contractSalary";
import type { CapConfig, CapContract } from "../salaryCap/types";
import { ROOKIE_DEAL_SALARY, ROOKIE_DEAL_YEARS } from "./keeperSalaryCap";
import { contractFinalSeason, contractActiveIn, contractRolloverPlan, contractYearsLeft, CONTRACT_YEARS_UNSET, type ContractFacts, type ContractRolloverPlan } from "./contractMode";
import { minorsRookieDeal, rookieSalary, onTaxi } from "./contracts";
import { isMinorsSlot } from "./rosterSlots";
import { CONTRACT_CALENDAR_HELP, DECISION_WINDOW_DAYS, type EditorCalendarKey, type LeagueCalendar } from "./calendar";
import { etDate, fmtIsoMonthDay, shiftIsoDay, daysBetween } from "./etTime";
import { fmtMoney } from "./money";
import { rfaLogText } from "./contractRfa";

// ── The calendar ─────────────────────────────────────────────────────────────

export type ContractPhaseKey = "rollover" | "decision" | "arbitration" | "trading" | "rosterDeadline" | "rookieDraft" | "faAuction" | "season";

export const CONTRACT_PHASE_LABELS: Record<ContractPhaseKey, string> = {
  rollover: "Rollover", decision: "Decision Window", arbitration: "Arbitration", trading: "Offseason Trading", rosterDeadline: "Roster Deadline",
  rookieDraft: "Rookie Draft", faAuction: "Free-Agent Auction", season: "Season",
};

export const CONTRACT_PHASE_HELP: Record<ContractPhaseKey, string> = {
  rollover: "Every deal counts down a year, and a salary a player out-earned rises. Deals that ran out stay on their teams for the Decision Window.",
  decision: "Tag or let go each deal that ran out. Anyone not tagged when it closes goes into the Free-Agent Auction.",
  arbitration: "Teams put dollars on other teams' players to raise their salaries. The raises land when it closes.",
  trading: "Trades are open. The cap is soft until the Free-Agent Auction, so a team may be over it for now.",
  rosterDeadline: CONTRACT_CALENDAR_HELP.rosterDeadline,
  rookieDraft: CONTRACT_CALENDAR_HELP.rookieDraft,
  faAuction: CONTRACT_CALENDAR_HELP.faAuction,
  season: "The hard cap applies: no move may put a team over it. In-season pickups sign 1-year deals.",
};

/** Where a phase stands today. */
export type PhaseState = "past" | "now" | "next" | "later";

export interface ContractPhase {
  key: ContractPhaseKey;
  label: string;
  help: string;
  /** The day it starts (ISO) and, for a span, the day it ends. */
  from: string;
  to: string | null;
  /** "Nov 3", or "Nov 3 to Nov 17" for a span. */
  when: string;
  state: PhaseState;
  /** The League Calendar date that moves it (null: it follows another phase, or is the rollover already run). */
  calendarKey: EditorCalendarKey | null;
}

export interface ContractCalendar {
  /** The season this offseason leads into. */
  season: number;
  phases: ContractPhase[];
  /** The phase on now (the Decision Window first while it runs), or null between the season's start and the next rollover. */
  current: ContractPhaseKey | null;
}

/** The league's last rollover as settings.history keeps it: the season it ended and when it ran (ISO). */
export interface LastRollover { season: number; at: string }

/** settings.history.lastRollover, or null. */
export function lastRolloverOf(settings: any): LastRollover | null {
  const r = settings?.history?.lastRollover;
  const season = Number(r?.season);
  const at = typeof r?.at === "string" && Number.isFinite(Date.parse(r.at)) ? r.at : null;
  return Number.isInteger(season) && at ? { season, at } : null;
}

/** The league rolled into `season` (its last rollover ended the season before), so this offseason's window is real. */
export const rolledInto = (last: LastRollover | null, season: number): boolean => !!last && last.season === season - 1;

const span = (from: string, to: string | null) => (to && to !== from ? `${fmtIsoMonthDay(from)} to ${fmtIsoMonthDay(to)}` : fmtIsoMonthDay(from));

/**
 * The seven phases of the offseason a league is in or heading to, from its calendar (resolved with the contract defaults).
 * Rolled into this season and before its Opening Day: this offseason, from the rollover that ran. Otherwise: the next
 * one, from this season's Rollover date, with `next` (next season's calendar) for the spring dates. The Decision Window
 * runs from the rollover to Decision Window Closes (the rollover writes it 14 days out; before then it shows 14 days).
 */
export function contractCalendar(p: { cal: Required<LeagueCalendar>; next: Required<LeagueCalendar>; season: number; last: LastRollover | null; today: string; arbitration?: boolean; /** The Free-Agent Auction phase's sentence for this league (blindAuction.faAuctionCalendarHelp); the stock one without it. */ faAuctionHelp?: string; /** A blind daily auction: the phase runs from its date to the day before Opening Day, not for one day. */ faAuctionDaily?: boolean }): ContractCalendar {
  const thisOne = rolledInto(p.last, p.season) && p.today < p.cal.openingDay;
  const spring = thisOne ? p.cal : p.next;
  const rollover = thisOne ? etDate(Date.parse(p.last!.at)) : p.cal.rollover;
  const decisionTo = thisOne ? p.cal.decisionClose : shiftIsoDay(rollover, DECISION_WINDOW_DAYS);
  const raw: Omit<ContractPhase, "label" | "help" | "when" | "state">[] = [
    { key: "rollover", from: rollover, to: null, calendarKey: thisOne ? null : "rollover" },
    { key: "decision", from: rollover, to: decisionTo, calendarKey: thisOne ? "decisionClose" : null },
    // Arbitration (step 2b, only where it is on): its own window after the Decision Window, closed before an early
    // Free-Agent Auction opens (calendar.arbitrationBeforeAuction).
    ...(p.arbitration ? [{ key: "arbitration" as const, from: spring.arbitrationOpen, to: spring.arbitrationClose, calendarKey: thisOne ? "arbitrationClose" as const : null }] : []),
    { key: "trading", from: rollover, to: shiftIsoDay(spring.faAuction, -1), calendarKey: null },
    { key: "rosterDeadline", from: spring.rosterDeadline, to: null, calendarKey: thisOne ? "rosterDeadline" : null },
    { key: "rookieDraft", from: spring.rookieDraft, to: null, calendarKey: thisOne ? "rookieDraft" : null },
    { key: "faAuction", from: spring.faAuction, to: p.faAuctionDaily && spring.faAuction < shiftIsoDay(spring.openingDay, -1) ? shiftIsoDay(spring.openingDay, -1) : null, calendarKey: thisOne ? "faAuction" : null },
    { key: "season", from: spring.openingDay, to: null, calendarKey: thisOne ? "openingDay" : null },
  ];
  // A blind daily auction that opens before the spring dates is listed where it starts: after
  // Offseason Trading, ahead of the Roster Deadline and the Rookie Draft.
  const fa = raw.findIndex((r) => r.key === "faAuction"), deadline = raw.findIndex((r) => r.key === "rosterDeadline");
  if (p.faAuctionDaily && raw[fa].from < raw[deadline].from) raw.splice(deadline, 0, ...raw.splice(fa, 1));
  // Arbitration closes before an early auction by default, so it is listed above it. Where a commissioner's own dates
  // put it after the auction opens, it is listed below the auction, so the strip still reads in date order.
  const arb = raw.findIndex((r) => r.key === "arbitration");
  if (arb >= 0) {
    const auction = raw.find((r) => r.key === "faAuction")!;
    if (raw[arb].from > auction.from) { const [moved] = raw.splice(arb, 1); raw.splice(raw.indexOf(auction) + 1, 0, moved); }
  }
  let seenNext = false;
  const phases: ContractPhase[] = raw.map((r) => {
    const end = r.to ?? r.from;
    let state: PhaseState = end < p.today ? "past" : r.from <= p.today ? "now" : "later";
    if (state === "later" && !seenNext) { state = "next"; seenNext = true; }
    return { ...r, label: CONTRACT_PHASE_LABELS[r.key], help: r.key === "faAuction" && p.faAuctionHelp ? p.faAuctionHelp : CONTRACT_PHASE_HELP[r.key], when: span(r.from, r.to), state };
  });
  const now = phases.filter((x) => x.state === "now");
  const current = (now.find((x) => x.key === "decision") ?? now.find((x) => x.key !== "trading") ?? now[0])?.key ?? null;
  return { season: thisOne ? p.season : p.season + 1, phases, current };
}

// ── The Decision Window ──────────────────────────────────────────────────────

export interface DecisionWindow {
  /** The league rolled into this season, so its window is real (else it is the next one, not open yet). */
  rolled: boolean;
  opensOn: string;
  closesOn: string;
  open: boolean;
  /** Past its close: the job lets every undecided deal go. */
  closed: boolean;
  daysLeft: number | null;
  /** The sentence above the decisions. */
  line: string;
}

/** The Decision Window for `season` (the one this offseason leads into): from the rollover that ran to Decision Window Closes. */
export function decisionWindowOf(cal: Required<LeagueCalendar>, season: number, last: LastRollover | null, today: string): DecisionWindow {
  const rolled = rolledInto(last, season);
  const opensOn = rolled ? etDate(Date.parse(last!.at)) : cal.rollover;
  const closesOn = rolled ? cal.decisionClose : shiftIsoDay(cal.rollover, DECISION_WINDOW_DAYS);
  const open = rolled && today >= opensOn && today <= closesOn;
  const closed = rolled && today > closesOn;
  const daysLeft = open ? daysBetween(today, closesOn) : null;
  const line = !rolled ? `The Decision Window opens at the rollover (${fmtIsoMonthDay(cal.rollover)}) and runs ${DECISION_WINDOW_DAYS} days.`
    : open ? `The Decision Window is open through ${fmtIsoMonthDay(closesOn)}${daysLeft === 0 ? " (today is the last day)" : daysLeft === 1 ? " (1 day left)" : ` (${daysLeft} days left)`}. Anyone not tagged then is let go into the Free-Agent Auction.`
    : closed ? `The Decision Window closed on ${fmtIsoMonthDay(closesOn)}.`
    : `The Decision Window opens on ${fmtIsoMonthDay(opensOn)}.`;
  return { rolled, opensOn, closesOn, open, closed, daysLeft, line };
}

/** How many days before the close the reminder goes. */
export const DECISION_REMINDER_DAYS = 2;

/** Which Decision Window notice is due today: when it opens, then 2 days before it closes; null otherwise. */
export function decisionNoticeDue(w: DecisionWindow): "opened" | "closing" | null {
  if (!w.open) return null;
  if (w.daysLeft != null && w.daysLeft <= DECISION_REMINDER_DAYS) return "closing";
  return "opened";
}

/** How many days before the Roster Deadline its reminder goes (to a team over the cap). */
export const ROSTER_DEADLINE_REMINDER_DAYS = 3;
export const rosterDeadlineNoticeDue = (cal: Required<LeagueCalendar>, today: string): boolean => {
  const d = daysBetween(today, cal.rosterDeadline);
  return d >= 0 && d <= ROSTER_DEADLINE_REMINDER_DAYS;
};

/**
 * A deal held for the Decision Window: it ran out before `season` (the season the offseason leads into) and his team
 * still holds him. In step 1 the rollover released these; in step 2 they wait for a decision.
 */
export function heldForDecision(c: Pick<ContractFacts, "years" | "startSeason" | "contractType">, season: number): boolean {
  return c.contractType !== CONTRACT_YEARS_UNSET && Number(c.startSeason) < season && !contractActiveIn(c, season) && contractFinalSeason(c) < season;
}

/**
 * What a decision can be. `extend` and `tender` left the rules in v2: they stay in the type for the
 * league log rows written before, and for the app API, whose request still names them; the write refuses both in plain words.
 */
export type DecisionAction = "extend" | "tag" | "let_go" | "tender" | "resign";
/** The choices the Decision Window offers. */
export const DECISION_ACTIONS: readonly DecisionAction[] = ["tag", "let_go"];
/** Why a request to extend, or to tender, is refused. */
export const EXTENSIONS_REMOVED = "A contract that ran out can no longer be extended. Tag him or let him go into the Free-Agent Auction.";
export const TENDERS_REMOVED = "Contract leagues no longer use restricted free agency. Tag him or let him go into the Free-Agent Auction.";

/** "3 decisions left for your team." / "Every deal that ran out has a decision." */
export function decisionsLeftLine(n: number): string {
  return n === 0 ? "Every deal that ran out has a decision." : `${n === 1 ? "1 deal" : `${n} deals`} that ran out still ${n === 1 ? "needs" : "need"} a decision.`;
}

export interface OwedTeam { teamId: string; teamName: string; count: number }
/** Who still owes a decision: each team with deals held and undecided, most first, then by name. */
export function owedByTeam(held: readonly { franchiseId: string }[], teams: readonly { id: string; name: string }[]): OwedTeam[] {
  const n = new Map<string, number>();
  for (const h of held) n.set(h.franchiseId, (n.get(h.franchiseId) ?? 0) + 1);
  return teams.filter((t) => (n.get(t.id) ?? 0) > 0).map((t) => ({ teamId: t.id, teamName: t.name, count: n.get(t.id)! }))
    .sort((a, b) => b.count - a.count || a.teamName.localeCompare(b.teamName));
}

/** How many teams still owe a decision, and how many decisions in all. */
export function owedTotals(owed: readonly OwedTeam[]): { teams: number; decisions: number } {
  return { teams: owed.length, decisions: owed.reduce((x, t) => x + t.count, 0) };
}

/** The line over who still owes: "3 teams still owe 5 decisions." */
export function owedLine(owed: readonly OwedTeam[]): string {
  const deals = owedTotals(owed).decisions;
  if (!owed.length) return "No team owes a decision.";
  return `${owed.length === 1 ? "1 team still owes" : `${owed.length} teams still owe`} ${deals === 1 ? "1 decision" : `${deals} decisions`}.`;
}

// ── The Franchise Tag (D6) ───────────────────────────────────────────────────

/** The most seasons in a row one player may be tagged (rules v2: not two years running; he can be tagged again after a year off). */
export const TAG_IN_A_ROW_MAX = 1;

/**
 * The tag price: the cap book's tagSalary over every contract in the league as it stands (each player at his salary now),
 * with his position. The greater of the top-5 salary average there or 120% of his salary (capSectionOf's franchise rule).
 */
export function tagPrice(position: string, salary: number, pool: readonly { playerId: string; franchiseId: string; salary: number; position: string | null }[], season: number, config: CapConfig): number {
  // Each contract counts once, in the tag's season, at the salary it carries now.
  const contracts: CapContract[] = pool.map((c) => ({
    id: `${c.franchiseId}:${c.playerId}`, teamId: c.franchiseId, playerId: c.playerId, playerName: c.playerId, position: c.position,
    salary: Number(c.salary), years: 1, startSeason: season, contractType: "standard", status: "active", deadCap: null,
  }));
  return tagSalary(position, Number(salary) || 0, contracts, season, config, "franchise");
}

/**
 * Why this team cannot tag him for `season`, or null: tags off, the team's one tag this season used, or he was tagged the
 * season before (`tagSeasons`, the seasons he was tagged for in this league).
 */
export function tagProblem(p: { on: boolean; teamTagsThisSeason: number; tagSeasons: readonly number[]; season: number }): string | null {
  if (!p.on) return "This league does not use the Franchise Tag.";
  if (p.teamTagsThisSeason >= 1) return `Your team has used its tag for ${p.season}.`;
  const seasons = new Set(p.tagSeasons.map(Number));
  let run = 0;
  for (let s = p.season - 1; seasons.has(s); s--) run++;
  if (run >= TAG_IN_A_ROW_MAX) return `He was tagged in ${p.season - 1}. The same player cannot be tagged two years running.`;
  return null;
}

// ── One held deal's choices ──────────────────────────────────────────────────

/**
 * The Decision Window's choices for one held deal (rules v2: Tag or Let Go). The every-player-kept model
 * adds `resign`: a new locked contract from an open slot at the greater of what he earned and his salary.
 */
export interface DecisionChoices {
  tag: { allowed: boolean; why: string | null; salary: number | null; line: string | null };
  letGo: { allowed: boolean; line: string };
  resign?: { allowed: boolean; why: string | null; salary: number | null; years: number[]; line: string | null };
}

/** Each choice for one held deal, with its price and the sentence beside its button. `resign` only in the kept model. */
export function decisionChoices(p: { season: number; tag: { problem: string | null; price: number | null }; resign?: { years: number[]; price: number; why?: string | null }; unit?: string }): DecisionChoices {
  const unit = p.unit ?? "$";
  const out: DecisionChoices = {
    tag: p.tag.problem
      ? { allowed: false, why: p.tag.problem, salary: null, line: null }
      : { allowed: true, why: null, salary: p.tag.price, line: `A 1-year deal for ${p.season} at ${fmtMoney(p.tag.price ?? 0, unit)}.` },
    letGo: { allowed: true, line: "He goes into the Free-Agent Auction, free of dead money." },
  };
  if (p.resign) {
    const why = p.resign.why ?? (p.resign.years.length ? null : "Your contract slots are all in use.");
    out.resign = why
      ? { allowed: false, why, salary: null, years: [], line: null }
      : { allowed: true, why: null, salary: p.resign.price, years: p.resign.years, line: `A new contract from ${p.season} at ${fmtMoney(p.resign.price, unit)}, the greater of what he earned and his salary.` };
  }
  return out;
}

/** The league chat line for a decision. */
export function decisionChatLine(p: { team: string; player: string; action: "tag" | "let_go" | "resign" | "lock"; salary?: number | null; years?: number | null; season: number; auto?: boolean }, unit = "$"): string {
  if (p.action === "resign" || p.action === "lock") return `${p.team} ${p.action === "lock" ? "locked" : "re-signed"} ${p.player} for ${Number(p.years) || 2} years at ${fmtMoney(p.salary ?? 0, unit)}, starting in ${p.season}.`;
  if (p.action === "tag") return `${p.team} tagged ${p.player} for ${p.season} at ${fmtMoney(p.salary ?? 0, unit)}.`;
  return p.auto ? `${p.player}'s deal ran out and ${p.team} made no decision, so he goes into the Free-Agent Auction.` : `${p.team} let ${p.player} go into the Free-Agent Auction.`;
}

/** The league log's sentence for a decision (activity feed). The extend and tender sentences print rows written before rules v2. */
export function decisionLogText(p: { team?: string | null; name?: string | null; action?: string | null; salary?: number | null; years?: number | null; season?: number | null; auto?: boolean; byCommissioner?: boolean }): string {
  const who = p.team ?? "A team", name = p.name ?? "a player";
  const by = p.byCommissioner ? " (by the commissioner)" : "";
  if (p.action === "extend") return `${who} extended ${name} for ${Number(p.years) === 1 ? "1 year" : `${p.years} years`} at ${fmtMoney(p.salary ?? 0)} a year${by}`;
  if (p.action === "tag") return `${who} tagged ${name} for ${p.season ?? "next season"} at ${fmtMoney(p.salary ?? 0)}${by}`;
  if (p.action === "resign" || p.action === "lock") return `${who} ${p.action === "lock" ? "locked" : "re-signed"} ${name} for ${Number(p.years) || 2} years at ${fmtMoney(p.salary ?? 0)}${by}`;
  if (p.action === "tender") return rfaLogText("contract_tendered", { team: p.team, name: p.name, byCommissioner: p.byCommissioner });
  return p.auto ? `${name} was let go when the Decision Window closed` : `${who} let ${name} go${by}`;
}

export const DECISION_HELP = "Each deal that ran out waits for your decision. Tag him for one year, or let him go into the Free-Agent Auction. Anyone not tagged when the window closes is let go.";
/** The every-player-kept model's help: re-signing joins Tag and Let Go, and floating players can be locked. */
export const KEPT_DECISION_HELP = "Each contract that ran out waits for your decision: tag him for one year, re-sign him from an open slot, or let him go into the Free-Agent Auction. Anyone with no decision when the window closes is let go. You can also lock a floating player into a contract from an open slot, at the greater of what he earned last season and his salary.";
export const DECISION_CLOSED = "The Decision Window is closed. The commissioner can still change a contract.";
export const DECISION_NOT_HELD = "His deal has not run out, so there is nothing to decide.";

// ── Rookie deals (D7) ────────────────────────────────────────────────────────

/**
 * A rookie deal from the rookie draft's pick: the league's rookie salary whatever the pick (default $1; the cap book's
 * scale holds it) for the league's rookie deal length (default 3 seasons; the cap book's rookies.years).
 */
export function rookieDealFor(config: CapConfig, pick: { round: number; slotInRound: number; teamCount: number }): { salary: number; years: number; contractType: "rookie" } {
  const years = Number(config.rookies?.years) > 0 ? Number(config.rookies.years) : ROOKIE_DEAL_YEARS;
  return { salary: rookieSalary(config, Number(pick.round) || 1, Number(pick.slotInRound) || 1, Number(pick.teamCount) || 12) ?? ROOKIE_DEAL_SALARY, years, contractType: "rookie" };
}

/** True when the league signs rookie deals (contract mode with rookieDeals on): capSectionOf turned the scale on. */
export const rookieDealsOn = (config: Pick<CapConfig, "rookies"> | null | undefined): boolean => !!config?.rookies.enabled;

/**
 * The spot the rookie clock reads for a rookie deal at the rollover: where he spent
 * most of the season, not the spot he sits in on rollover day. `days`: the season's daily lineups that seat him, and how
 * many of them in a Minors spot; with none (no daily lineups kept) his spot today decides, as before.
 */
export function rookieClockSlot(current: string | null, days: { minors: number; total: number } | undefined): string | null {
  if (!days || !(days.total > 0)) return current;
  if (days.minors * 2 > days.total) return "minors";
  return minorsSeat(current) ? "bench" : current;
}

/** A Minors spot as the rookie clock counts one: the roster's minors slot, the lineup's MiLB seat or a TAXI seat (contracts.onTaxi). */
export const minorsSeat = (slot: string | null | undefined): boolean => isMinorsSlot(slot) || onTaxi({ slot: slot ?? null });

/**
 * The rookie clock at a rollover (D7): a season a rookie deal spends in a Minors spot does not count, so its start moves a
 * season on and its years wait. Returns the contracts as the rollover counts them (only paused ones change).
 */
export function withRookieClock<C extends Pick<ContractFacts, "contractType" | "startSeason" | "years"> & { slot?: string | null }>(contracts: readonly C[], config: Pick<CapConfig, "rookies">, season: number): { contracts: C[]; paused: C[] } {
  const paused: C[] = [];
  const out = contracts.map((c) => {
    if (!minorsRookieDeal(c as any, config) || !contractActiveIn(c, season)) return c;
    // The season just played does not count: the deal's years move a season on, the ones already used stay used.
    const moved = { ...c, startSeason: Number(c.startSeason) + 1 };
    paused.push(moved);
    return moved;
  });
  return { contracts: out, paused };
}

/**
 * The rollover's plan with the rookie clock (D7): contractMode.contractRolloverPlan, except a rookie deal in a Minors spot
 * neither runs out nor counts down; it starts over next season (`paused`, with its new start season).
 */
export function rolloverPlanWithRookieClock<C extends ContractFacts & { slot?: string | null }>(contracts: readonly C[], config: Pick<CapConfig, "rookies">, season: number): ContractRolloverPlan<C> & { paused: C[] } {
  const { paused } = withRookieClock(contracts, config, season);
  const key = (c: C) => `${c.franchiseId}:${c.playerId}`;
  const waits = new Set(paused.map(key));
  const plan = contractRolloverPlan(contracts, season);
  return {
    expiring: plan.expiring.filter((c) => !waits.has(key(c))),
    continuing: [...plan.continuing.filter((x) => !waits.has(key(x.contract))), ...paused.map((c) => ({ contract: c, leftNow: contractYearsLeft(c, season + 1), leftNext: contractYearsLeft(c, season + 1) }))],
    paused,
  };
}

// ── Notices ──────────────────────────────────────────────────────────────────

/** The outbox type of every contract offseason notice (payload.stage says which). */
export const CONTRACT_OFFSEASON_NOTICE = "contract_offseason";
/** `rfa_offer` (step 2b, no longer sent since rules v2): another team signed a player this team tendered. Its words stay for notices already in an inbox. */
export type OffseasonNoticeStage = "opened" | "closing" | "roster_deadline" | "rfa_offer";

/** One notice's words for the email (subject, lead) and the push (title, body), from its payload. */
export function contractOffseasonNotice(p: any): { subject: string; lead: string; title: string; body: string } {
  const league = String(p?.leagueName ?? "your league");
  const n = Number(p?.count) || 0;
  const deals = n === 1 ? "1 deal" : `${n} deals`;
  const close = p?.closesOn ? fmtIsoMonthDay(String(p.closesOn)) : "the close";
  if (p?.stage === "roster_deadline") {
    const when = p?.deadline ? fmtIsoMonthDay(String(p.deadline)) : "the Roster Deadline";
    const over = p?.over != null ? fmtMoney(Number(p.over), String(p?.unit ?? "$")) : null;
    return {
      subject: `Roster Deadline ${when}: ${league}`,
      lead: `${over ? `Your team is ${over} over the cap. ` : ""}Every team must fit under the cap by the Roster Deadline on ${when}. Cuts before then show the cut penalty first.`,
      title: `Roster Deadline ${when}`,
      body: `${over ? `You are ${over} over the cap. ` : ""}Fit under it by ${when}.`,
    };
  }
  if (p?.stage === "rfa_offer") {
    const player = String(p?.playerName ?? "A player you tendered");
    const signer = String(p?.signingTeam ?? "Another team");
    const salary = p?.salary != null ? fmtMoney(Number(p.salary), String(p?.unit ?? "$")) : null;
    return {
      subject: `Match or take the pick for ${player}: ${league}`,
      lead: `${signer} signed ${player}${salary ? ` at ${salary} a year` : ""}. You have 24 hours to match and keep him, or take their pick. With no answer you take the pick.`,
      title: `Match ${player}?`,
      body: `${signer} signed him${salary ? ` at ${salary}` : ""}. Match within 24 hours or take their pick.`,
    };
  }
  if (p?.stage === "closing") {
    return {
      subject: `Decision Window closes ${close}: ${league}`,
      lead: `${deals} that ran out on your team still ${n === 1 ? "needs" : "need"} a decision. Tag or let go by ${close}. Anyone not tagged then goes into the Free-Agent Auction.`,
      title: `Decision Window closes ${close}`,
      body: `${deals} still ${n === 1 ? "needs" : "need"} a decision. Players not tagged go into the Free-Agent Auction.`,
    };
  }
  return {
    subject: `Decision Window open: ${league}`,
    lead: `${deals} on your team ran out at the rollover. Tag or let go each one by ${close}. Anyone not tagged then goes into the Free-Agent Auction.`,
    title: "Decision Window open",
    body: `${deals} ran out. Tag or let go by ${close}.`,
  };
}
