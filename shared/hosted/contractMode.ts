/**
 * Contract mode. Pure: no I/O. The one owner
 * of the facts about a contract in a FanRanked contract league, for the website, the app API and the later contract
 * steps (cap sheet, cut preview, contract card, history) alike:
 *
 *   - its years: the seasons a deal covers, the years left in a season, whether it is active then, its final season;
 *   - Set Years: the time after the auction in which the winner picks 1 to `maxYears` years, and the contract slots a
 *     team has for multi-year deals (Reality Sports Online style: a slot comes back when its deal ends; the commissioner
 *     may set each length's count);
 *   - the rollover: which deals run out (held for the Decision Window) and which count down, and the escalator (rules
 *     v2): a deal that continues takes a raise of half of what its player out-earned his salary by that season, rounded
 *     up to a whole dollar (all of it on a rookie deal);
 *   - the commissioner's edit of any contract: what may change and the sentence the league log prints;
 *   - the words: years left beside a salary, the slots line, the rule sentences.
 *
 * The settings (settings.keepers.contracts, contractModeOn) live with the keeper engine's cap in keeperSalaryCap.ts;
 * the contract row is hosted_contracts (years, start_season, contract_type), read by server/hosted/contractMode.ts. A
 * contract's salary is the one on its row: it starts at the price paid and only the rollover's escalator, a tag, arbitration
 * or the commissioner changes it, so the books carry today's salary into every later season. The cap engine reads the same
 * rows through capSectionOf, which turns contracts on in contract mode.
 */
import { activeIn, remainingYearsOf, floatingRow, deadMoneySchedule, hostedCapConfig, TAG_CONTRACT_TYPES, type ContractTerms, type HostedCapSettings } from "./contracts";
import { resolveContracts, contractModeOn, contractModelOf, keptModel, faAuctionModeOf, CONTRACT_AUCTION_ONLY, CONTRACT_MIN_SALARY, CONTRACT_YEARS_MAX, ROOKIE_DEAL_SALARY, ROOKIE_DEAL_YEARS, TAG_RAISE_PCT, TAG_TOP_N, type ContractSettings, type SlotCounts, type FloatRule, type FloatDown } from "./keeperSalaryCap";
import { resolveCalendar } from "./calendar";
import { etMidnightMs } from "./etTime";
import { fmtMoney } from "./money";
import { fieldAt, spreadOf } from "./jsonRead";
import { arbitrationRuleSentences } from "./arbitration";
import { freeAgentAuctionRuleSentences } from "./blindAuction";
import { resolveWaiverSettings } from "./waivers";
import { titleCase } from "./titleCase";
import { andList } from "../words";

export { contractModeOn, resolveContracts, CONTRACT_YEARS_MAX, type ContractSettings };

/** contract_type while the winning team's time to pick his years runs. The row is a 1-year deal meanwhile. */
export const CONTRACT_YEARS_UNSET = "unset";
/** contract_type of an in-season pickup (a waiver claim or a free agent add): a 1-year deal that cuts free (D4). */
export const CONTRACT_PICKUP = "pickup";
/** contract_type of a rookie deal, signed at the rookie draft. */
export const ROOKIE_CONTRACT_TYPE = "rookie";
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * The least time a team has to assign years after the auction, whatever the season's start says (the lead's call, rules
 * v2): an auction that ends on the eve of the season, or after it started, still leaves a day, as Set Years did before.
 */
export const SET_YEARS_FLOOR_MS = DAY_MS;

/** One contract as the rules read it: a hosted_contracts row. `signedAt` is when it was written (the auction's fill). */
export interface ContractFacts {
  playerId: string;
  franchiseId: string;
  salary: number;
  /** The deal's length in seasons, counting its first. */
  years: number;
  /** The season the deal starts. */
  startSeason: number;
  contractType?: string | null;
  signedAt?: string | number | Date | null;
  /** How its salary changes at each rollover, locked at signing; absent on a deal signed before (rules v2). */
  terms?: SalaryTerms | null;
}

type Years = Pick<ContractFacts, "years" | "startSeason">;
const deal = (c: Years) => ({ years: Math.max(1, Math.floor(Number(c.years) || 1)), startSeason: Number(c.startSeason) });

// ── Years ────────────────────────────────────────────────────────────────────

/** Which year of the deal a season is: 1 before it starts, its last year once it has run out. */
export function contractYearOf(c: Years, season: number): number {
  const d = deal(c);
  return Math.min(d.years, Math.max(1, season - d.startSeason + 1));
}

/** The last season the deal covers. */
export function contractFinalSeason(c: Years): number {
  const d = deal(c);
  return d.startSeason + d.years - 1;
}

/** Seasons left on the deal counting `season` itself: 0 once it has run out; a deal that starts later counts all its years. */
export function contractYearsLeft(c: Years, season: number): number {
  const d = deal(c);
  return Math.min(d.years, remainingYearsOf(d, season));
}

/** The deal covers `season`. */
export const contractActiveIn = (c: Years, season: number): boolean => activeIn(deal(c), season);

/** The holding team has not picked his years yet (contract_type unset). */
export const yearsUnset = (c: Pick<ContractFacts, "contractType">): boolean => c.contractType === CONTRACT_YEARS_UNSET;

/**
 * What ends a league's time to assign years: the commissioner's days after the auction is
 * complete, and the season's start (ms; null when the league has none to read).
 */
export interface AssignYearsWindow { days: number; seasonStartMs: number | null }

/** A league's window: its Days to Assign Years, and midnight Eastern on its calendar's Season Start. */
export function assignYearsWindow(league: { settings?: unknown; seasonYear?: number | string | null; mode?: string | null }): AssignYearsWindow {
  const days = resolveContracts(league.settings).assignYearsDays;
  const season = Number(league.seasonYear);
  if (!Number.isInteger(season)) return { days, seasonStartMs: null };
  const cal = resolveCalendar((league.settings as { calendar?: unknown } | null | undefined)?.calendar as never, season, league.mode === "postseason" ? "postseason" : "season", { contracts: true });
  return { days, seasonStartMs: etMidnightMs(cal.openingDay) };
}

/**
 * When the time to pick an unset deal's years ends (ms), or null for a deal whose years are set: the sooner of the
 * season's start and `days` after the auction filled his deal (`signedAt`), and never less than SET_YEARS_FLOOR_MS after it.
 */
export function setYearsDeadlineMs(c: Pick<ContractFacts, "contractType" | "signedAt">, w: AssignYearsWindow): number | null {
  return yearsUnset(c) ? assignDeadlineFrom(c.signedAt, w) : null;
}

/** When the time to pick ends for a deal the auction filled at `signedAt`, whether or not his years are picked yet. */
function assignDeadlineFrom(signedAt: ContractFacts["signedAt"], w: AssignYearsWindow): number | null {
  if (signedAt == null) return null;
  const at = new Date(signedAt).getTime();
  if (!Number.isFinite(at)) return null;
  const byDays = at + Math.max(1, Number(w.days) || 1) * DAY_MS;
  return w.seasonStartMs == null ? byDays : Math.min(byDays, Math.max(w.seasonStartMs, at + SET_YEARS_FLOOR_MS));
}

/** The team can still pick this deal's years at `nowMs`. */
export function setYearsOpen(c: Pick<ContractFacts, "contractType" | "signedAt">, nowMs: number, w: AssignYearsWindow): boolean {
  const end = setYearsDeadlineMs(c, w);
  return end != null && nowMs < end;
}

/** An unset deal whose time has passed: the job (and every read) makes it the 1-year deal it already is. */
export function setYearsLapsed(c: Pick<ContractFacts, "contractType" | "signedAt">, nowMs: number, w: AssignYearsWindow): boolean {
  return yearsUnset(c) && !setYearsOpen(c, nowMs, w);
}

// ── Contract slots ───────────────────────────────────────────────────────────

/** A team's slots for deals of one length: `count` null for 1-year deals (no limit). */
export interface ContractSlot { years: number; count: number | null; used: number; left: number | null }

/** The count worked out for one deal length from the league's size (what a blank Contract Slots box means). */
export function workedOutSlotCount(years: number, teamCount: number): number {
  const teams = Number(teamCount) > 0 ? Number(teamCount) : 12;
  return Math.max(1, Math.round(((6 - years) * 12) / teams));
}

/**
 * How many deals of each length a team may hold (D3, Reality Sports Online style). For 12 teams: four 2-year deals,
 * three 3-year, two 4-year and one 5-year, up to the league's longest deal, and 1-year deals without limit. A league
 * with fewer teams holds more stars per team, so the counts scale by 12 / teams (rounded, at least 1). Longest first.
 * `set` (rules v2, Nov 17 2026): the commissioner's own count for a length (keepers.contracts.slotCounts, 0 to 15); a
 * length he left blank keeps the worked-out count.
 */
export function contractSlotCounts(maxYears: number, teamCount: number, set: SlotCounts = {}): { years: number; count: number | null }[] {
  const longest = Math.max(1, Math.min(CONTRACT_YEARS_MAX, Math.floor(Number(maxYears) || 1)));
  const out: { years: number; count: number | null }[] = [];
  for (let n = longest; n >= 2; n--) out.push({ years: n, count: set[n] ?? workedOutSlotCount(n, teamCount) });
  out.push({ years: 1, count: null });
  return out;
}

/** A league's counts: its longest deal, its size and the commissioner's own counts (the one read of the setting). */
export function leagueSlotCounts(settings: unknown, teamCount: number): { years: number; count: number | null }[] {
  const c = resolveContracts(settings);
  return contractSlotCounts(c.maxYears, teamCount, c.slotCounts);
}

/**
 * A team's slots in `season`: each length's count, the deals of that length it holds that are active then (a slot comes
 * back when its deal ends; an unset deal is a 1-year deal and holds none), and what is left. A deal traded in counts for
 * the team holding it. A rookie deal holds none: it keeps
 * its own rules, and the slots stay for the deals teams pick at the auction.
 */
export function contractSlots(settings: unknown, teamCount: number, contracts: readonly ContractFacts[], franchiseId: string, season: number): ContractSlot[] {
  const held = contracts.filter((c) => c.franchiseId === franchiseId && contractActiveIn(c, season) && !yearsUnset(c) && !isRookieDeal(c));
  return leagueSlotCounts(settings, teamCount).map(({ years, count }) => {
    const used = held.filter((c) => deal(c).years === years).length;
    return { years, count, used, left: count == null ? null : Math.max(0, count - used) };
  });
}

/** A rookie deal (contract_type "rookie"), signed at the rookie draft. It never holds a contract slot. */
export const isRookieDeal = (c: Pick<ContractFacts, "contractType">): boolean => c.contractType === ROOKIE_CONTRACT_TYPE;

/** Why a team cannot pick `years` for a deal now, or null. */
export function setYearsProblem(slots: readonly ContractSlot[], years: number, maxYears: number): string | null {
  if (!Number.isInteger(years) || years < 1 || years > maxYears) return `Pick 1 to ${maxYears} years.`;
  const slot = slots.find((s) => s.years === years);
  if (slot && slot.count === 0) return `This league has no ${slotLabel(years)}. Pick another length.`;
  if (slot && slot.left != null && slot.left <= 0) return `Your ${slotLabel(years)} are all in use (${slot.used} of ${slot.count}). Pick a shorter deal.`;
  return null;
}

// ── Words ────────────────────────────────────────────────────────────────────

const COUNT_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/** "three" for 3, digits past ten. */
export const countWord = (n: number) => COUNT_WORDS[n] ?? String(n);
const yearsWord = (n: number) => `${n} Year${n === 1 ? "" : "s"}`;
/** "3-Year Deals", "1-Year Deals". */
export const slotLabel = (years: number): string => `${years}-Year Deals`;

/** Beside a salary: "3 Years Left", "Final Year", or "Expired" once it ran out. */
export function contractYearsText(left: number): string {
  if (left <= 0) return "Expired";
  return left === 1 ? "Final Year" : `${yearsWord(left)} Left`;
}

/** A deal in a few words: "3 Years, 2027 to 2029", "1 Year, 2027". */
export function contractTermLine(c: Years): string {
  const d = deal(c);
  return d.years === 1 ? `1 Year, ${d.startSeason}` : `${yearsWord(d.years)}, ${d.startSeason} to ${contractFinalSeason(d)}`;
}

/** A player's line in a contract league: "Salary $52 · 3 Years Left". */
export function contractSalaryLine(salary: number, left: number, unit = "$"): string {
  return `Salary ${fmtMoney(Math.round(Number(salary) * 100) / 100, unit)} · ${contractYearsText(left)}`;
}

/** One slot as a value: "2 of 3 left", "No limit". */
export const slotLeftText = (s: ContractSlot): string => (s.count == null ? "No limit" : `${s.left} of ${s.count} left`);

/** The slots in one line: "3-Year Deals: 2 of 3 left · 2-Year Deals: 4 of 4 left · 1-Year Deals: No limit". */
export const contractSlotsLine = (slots: readonly ContractSlot[]): string => slots.map((s) => `${slotLabel(s.years)}: ${slotLeftText(s)}`).join(" · ");

/** Hours as the Set Contract Years panel counts them down: "20 hours" up to two days, then whole days rounded up ("6 days"). */
export const timeLeftWords = (hours: number): string => (hours < 48 ? `${hours} hours` : `${Math.ceil(hours / 24)} days`);

/** The Set Contract Years panel's head line, with the time left on the earliest open deal. */
export function setYearsLine(open: number, hoursLeft: number | null): string {
  if (open === 0) return "Every deal has its years.";
  const when = hoursLeft == null ? "" : hoursLeft <= 1 ? " within the hour" : ` in the next ${timeLeftWords(hoursLeft)}`;
  return `Pick the years for ${open === 1 ? "1 player" : `${open} players`} you won at the auction${when}. A player you do not pick for signs a 1-year deal.`;
}

/** A player's line in the Set Contract Years list: "$45 to start · 20 hours left", "$45 to start · 6 days left". */
export const setYearsPlayerNote = (salary: number, hours: number, unit = "$"): string => `${fmtMoney(salary, unit)} to start · ${hours <= 1 ? "under an hour left" : `${timeLeftWords(hours)} left`}`;

/** Hours left in a window, rounded up (at least 0). */
export const hoursLeft = (deadlineMs: number, nowMs: number): number => Math.max(0, Math.ceil((deadlineMs - nowMs) / 3_600_000));

/** The Keepers step's and League Settings' words for contract mode (the editor lays them out; the setting is website-only). */
export const CONTRACT_MODE_LINES = {
  section: "Optional. Players sign contracts of one or more years instead of being kept by a count.",
  // The setup wizard.
  byType: "Each player won at the auction signs a 1-year contract unless his team picks more years by the deadline below. His salary starts at the price paid and rises at the rollover when he out-earns it. A player whose contract runs out is tagged, where the Franchise Tag is on, or goes back to the free-agent pool.",
  pickType: "A contract league, where every player signs a contract of one or more years, is its own league type. Pick Contract on Basics.",
  costByType: "In a contract league every player is paid the salary on his contract, so there is no other cost to pick. The league type is set on Basics.",
  auctionOnly: `${CONTRACT_AUCTION_ONLY} Switch the draft to an auction.`,
  longest: "The most years a team can pick for a player it wins at the auction.",
  cutPenalty: "Of his salary, for each season left on his contract. Cleared if another team claims him this season.",
  assignYears: "Days after the auction is complete that a team has to pick each contract's years. The season's start ends it sooner.",
  slots: "How many contracts of each length a team can hold at once. A blank box uses the count sized to the league. A slot comes back when its contract ends. Rookie deals do not use a slot.",
  salary: "A player's auction price is his first salary. At each rollover it rises by half of what he out-earned it by that season, rounded up to a whole dollar. A waiver claim's winning bid is his salary, and a free agent who cleared waivers signs for the lowest salary, both on 1-year contracts.",
  cap: "Contract Mode keeps every contract on the team salary cap, so the cap stays on.",
  values: "On: each contract shows Frank's projected value for every season beside its salary, priced in this league's settings. Each manager can still hide them for themselves.",
  tagsOn: "On: in the Decision Window each team can tag one player a year, a 1-year deal at the average of the top 5 salaries at his position or 120% of his salary, whichever is more. The same player cannot be tagged two years running.",
  tagsOff: "Off: a deal that runs out goes back to the free-agent pool, never tagged.",
  rookieDeals: `Rookie draft picks sign ${ROOKIE_DEAL_YEARS}-year rookie deals at ${fmtMoney(ROOKIE_DEAL_SALARY)}, which do not use a contract slot. A rookie deal counts nothing against the cap while he is in a Minors spot, and its years start in his first season out of the Minors. At the rollover its salary rises by all of what he out-earned it by.`,
  // Step 2b (D13): each off by default, and each can change after the league is created.
  arbitration: "Optional. In its own window after the Decision Window, teams raise the salaries of other teams' players.",
  capLoansOn: "On: cap space traded during the season is a loan for this season only. It ends with the season and cannot be traded between seasons.",
  capLoansOff: "Off: cap space trades follow Cap Space in Trades.",
  retainedOn: "On: in a trade the sending team can keep paying part of a player's salary. That share stays on its books.",
  retainedOff: "Off: a traded player's whole salary moves with him.",
  retainedPct: "The most of a traded player's salary the sending team can keep.",
  retainedSeasons: "How long the sending team can keep paying. The Rest of His Deal means as long as his contract runs.",
} as const;

/** "7 days", "1 day". */
const daysWords = (n: number) => (n === 1 ? "1 day" : `${n} days`);
/** The deadline in a sentence's middle: "by the season's start or within 7 days of the auction, whichever comes first". */
export const assignYearsDeadlineWords = (days: number): string => `by the season's start or within ${daysWords(days)} of the auction, whichever comes first`;

/** Under the Set Contract Years panel, with the league's days. */
export const setYearsHelp = (days: number, settings?: unknown): string => {
  const c = resolveContracts(settings);
  const salary = settings == null || c.salaryTypes === "floating"
    ? "His salary starts at the price you paid and rises at the rollover when he out-earns it."
    : c.salaryTypes === "choice"
      ? "His salary starts at the price you paid, and the contract type you pick decides how it changes at each rollover."
      : "His salary starts at the price you paid and rises by the league's static raise at each rollover.";
  if (settings != null && c.yearsBy === "same") return `Every contract in this league runs ${yearsWords(c.sameYears)}. ${salary}`;
  return `Each player you win at the auction signs for 1 year unless you pick more ${assignYearsDeadlineWords(days)}. ${salary} A multi-year deal uses one of your contract slots, which comes back when the deal ends.`;
};
const yearsWords = (n: number) => (n === 1 ? "1 year" : `${n} years`);
export const SET_YEARS_CLOSED = "The time to pick his years has passed, so he is on a 1-year deal. The commissioner can change a contract.";
/** The refusal when a team's Set Years window has passed: a same-length league signs the lapsed deal for its one length. */
export function setYearsClosed(settings: unknown): string {
  const c = resolveContracts(settings);
  return c.yearsBy === "same" ? `The time to pick his years has passed, so he signed for ${yearsWords(c.sameYears)}. The commissioner can change a contract.` : SET_YEARS_CLOSED;
}
export const SET_YEARS_DONE = "His years are already set. The commissioner can change a contract.";

/** The league chat line when a team picks a deal's years. */
export function contractSignedLine(team: string, player: string, years: number, salary: number, unit = "$"): string {
  return years === 1 ? `${team} signed ${player} for 1 year at ${fmtMoney(salary, unit)}.` : `${team} signed ${player} for ${years} years, starting at ${fmtMoney(salary, unit)}.`;
}

/** In-season pickups (rules v2, rule 9): a waiver bid is limited by cap room, and there is no separate waiver budget. */
export const WAIVER_RULES: readonly string[] = [
  "A waiver claim is a blind bid limited by the team's cap room, and the winning bid is his salary. There is no separate waiver budget.",
  `A free agent who cleared waivers signs for ${fmtMoney(CONTRACT_MIN_SALARY)}. In-season pickups sign 1-year contracts, and cutting one costs nothing.`,
];

/**
 * The league's in-season pickup sentences: WAIVER_RULES, with the first one saying the league's Winning Bid Pays rule
 *: under "$1 More Than the Next Bid" the winner's price, not its bid, is his salary.
 */
export function waiverRulesFor(settings: unknown): readonly string[] {
  if (resolveWaiverSettings(settings, null).winnerPays !== "next_bid") return WAIVER_RULES;
  return ["A waiver claim is a blind bid limited by the team's cap room. The highest bid wins and pays $1 more than the next-highest bid, never more than its own bid, and that price is his salary. There is no separate waiver budget.", ...WAIVER_RULES.slice(1)];
}

/** How a waiver claim's salary is set, for the kept model's plain words. */
const keptWaiverWords = (settings: unknown): string => resolveWaiverSettings(settings, null).winnerPays === "next_bid"
  ? "A waiver claim pays $1 more than the next-highest bid, never more than its own bid"
  : "A waiver claim pays his winning bid";

/** Prospects (rules v2, rule 8): the auctions leave them out; they are drafted. */
export const PROSPECT_RULE = "The auctions are for players who are not prospect-eligible. Prospects are drafted in a snake draft.";

// ── The escalator ────

/** The share of what a player out-earned his salary by that a rollover adds to it under rules v2: half, and all of it on a rookie deal. */
export const RAISE_SHARE = 0.5;
export const ROOKIE_RAISE_SHARE = 1;

/**
 * How one contract's salary changes at each rollover, locked into the contract the day it signs, so a later change to the league's rules reaches only the deals
 * signed after it. Stored in hosted_contracts.escalator as { type: "terms", ... }.
 *
 *   static     a fixed raise each season, `raisePct` of last season's salary rounded up to a whole dollar (0 is flat),
 *              whatever he earned;
 *   floating   moves with his dollars earned: `rule` gap adds `sharePct` of what he out-earned it by; `rule` value moves
 *              it to `sharePct` of what he earned when that is higher. `down` drops lowers it the same way when he earned
 *              less (never under the lowest salary); `limitPct` caps a rise at that percent of his salary;
 *   rookie     a rookie deal: the gap rule at `sharePct`, held when he earns less, no limit.
 */
export type SalaryKind = "static" | "floating" | "rookie";
export interface SalaryTerms {
  kind: SalaryKind;
  raisePct?: number;
  rule?: FloatRule;
  sharePct?: number;
  down?: FloatDown;
  limitPct?: number | null;
}

/** The terms a contract signed before Dec 1 2026 carries (it locked nothing): the rules v2 escalator. */
export function rulesV2Terms(contractType?: string | null): SalaryTerms {
  return contractType === ROOKIE_CONTRACT_TYPE
    ? { kind: "rookie", rule: "gap", sharePct: ROOKIE_RAISE_SHARE * 100, down: "holds", limitPct: null }
    : { kind: "floating", rule: "gap", sharePct: RAISE_SHARE * 100, down: "holds", limitPct: null };
}

/** The contract types a team may pick for a player it gives years to: both under Team's Choice, else the league's one. */
export function salaryKindsOffered(settings: unknown): ("static" | "floating")[] {
  const t = resolveContracts(settings).salaryTypes;
  return t === "choice" ? ["floating", "static"] : [t];
}

/** The terms a contract of `kind` signs on under the league's rules today. */
export function salaryTermsAtSigning(settings: unknown, kind: SalaryKind): SalaryTerms {
  const c = resolveContracts(settings);
  if (kind === "rookie") return { kind, rule: "gap", sharePct: c.rookieSharePct, down: "holds", limitPct: null };
  if (kind === "static") return { kind, raisePct: c.staticRaisePct };
  return { kind, rule: c.floatRule, sharePct: c.floatSharePct, down: c.floatDown, limitPct: c.raiseLimitPct };
}

/** The kind a deal signs as when its team picks no type: the league's own, and floating under Team's Choice. */
export function defaultSalaryKind(settings: unknown): "static" | "floating" {
  return salaryKindsOffered(settings)[0];
}

/** Why a team's pick of contract type cannot be saved, or null. */
export function salaryKindProblem(settings: unknown, kind: unknown): string | null {
  return (salaryKindsOffered(settings) as unknown[]).includes(kind) ? null : salaryKindsOffered(settings).length > 1 ? "Pick Floating or Static." : `This league's contracts are all ${salaryKindLabel(defaultSalaryKind(settings))}.`;
}

export const salaryKindLabel = (k: SalaryKind): string => (k === "static" ? "Static" : k === "rookie" ? "Rookie" : "Floating");

/**
 * A player won at the auction in a league with nothing for his team to pick: every contract runs the same length and
 * the league offers one contract type. He signs that deal at the auction's fill instead of waiting for Set Years. Null
 * in any other league.
 */
export function signsAtAuction(settings: unknown, opts: { rolledOver?: boolean } = {}): { years: number; terms: SalaryTerms } | null {
  // The every-player-kept model: the startup auction's winners wait for Set Years (lock or float); a lot won
  // at a later auction (the Free-Agent Auction, once the league has rolled over) floats for his first season.
  if (contractModelOf(settings) === "kept") return opts.rolledOver ? { years: 1, terms: salaryTermsAtSigning(settings, "floating") } : null;
  const c = resolveContracts(settings);
  if (c.yearsBy !== "same" || c.salaryTypes === "choice") return null;
  return { years: c.sameYears, terms: salaryTermsAtSigning(settings, c.salaryTypes) };
}

/** The escalator column's value for `terms`. */
export const termsEscalator = (terms: SalaryTerms) => ({ type: "terms" as const, ...terms });

/** The terms stored on a contract row's escalator column, or null when it holds none (a deal signed before Dec 1 2026). */
export function termsFromEscalator(e: unknown): SalaryTerms | null {
  if (!e || typeof e !== "object" || fieldAt(e, "type") !== "terms") return null;
  const x = e as Record<string, unknown>;
  const kind = x.kind === "static" || x.kind === "rookie" ? x.kind : "floating";
  const num = (v: unknown) => (v != null && Number.isFinite(Number(v)) ? Number(v) : undefined);
  if (kind === "static") return { kind, raisePct: num(x.raisePct) ?? 0 };
  return {
    kind,
    rule: x.rule === "value" ? "value" : "gap",
    sharePct: num(x.sharePct) ?? (kind === "rookie" ? ROOKIE_RAISE_SHARE * 100 : RAISE_SHARE * 100),
    down: x.down === "drops" ? "drops" : "holds",
    limitPct: num(x.limitPct) ?? null,
  };
}

/** A contract's terms: the ones it locked at signing, else the rules v2 escalator. */
export const termsOf = (c: Pick<ContractFacts, "contractType" | "terms">): SalaryTerms => c.terms ?? rulesV2Terms(c.contractType);

const toCents = (v: number) => Math.round(Number(v) * 100);
const money2 = (cents: number) => Math.round(cents) / 100;

/**
 * His salary after the rollover under `terms`, on his dollars earned that season (Player Values, the league's own
 * scoring). A floating or rookie deal with no dollars earned on file keeps its salary; a static deal rises either way.
 * Every share is rounded up to a whole dollar; a drop is rounded down, and no salary goes under the lowest salary.
 * Rules v2 (floating, half the gap, holds): paid $1 and earned $30, $16; a rookie deal paid $1 that earned $12.40, $13.
 */
export function salaryAfterRollover(salary: number, earned: number | null | undefined, terms: SalaryTerms): number {
  const from = toCents(salary);
  if (!Number.isFinite(from)) return Number(salary);
  if (terms.kind === "static") {
    const pct = Math.max(0, Number(terms.raisePct) || 0);
    return money2(from + Math.ceil((from * pct) / 100 / 100) * 100);
  }
  if (earned == null || !Number.isFinite(Number(earned))) return money2(from);
  const got = toCents(earned);
  const share = Math.max(0, Math.min(100, Number(terms.sharePct) || 0)) / 100;
  const floor = toCents(CONTRACT_MIN_SALARY);
  let to = from;
  if (terms.rule === "value") {
    const target = Math.ceil((got * share) / 100) * 100;
    if (target > from) to = target;
    else if (target < from && terms.down === "drops") to = Math.max(floor, target);
  } else {
    const gap = got - from;
    if (gap > 0) to = from + Math.ceil((gap * share) / 100) * 100;
    else if (gap < 0 && terms.down === "drops") to = Math.max(floor, from - Math.floor((-gap * share) / 100) * 100);
  }
  if (to > from && terms.limitPct != null && terms.limitPct > 0) to = Math.min(to, from + Math.max(100, Math.ceil((from * terms.limitPct) / 100 / 100) * 100));
  return money2(to);
}

/**
 * The raise a rollover adds under rules v2: where the player's dollars earned that season beat his full salary, the
 * share of the difference, rounded up to a whole dollar. Nothing when he earned his salary or less, or has no dollars
 * earned on file. Paid $1 and earned $30: $15. A rookie deal paid $1 that earned $12.40: $12. A $1 difference: $1.
 */
export function salaryRaise(salary: number, earned: number | null | undefined, opts: { rookie?: boolean } = {}): number {
  if (earned == null || !Number.isFinite(Number(earned)) || !Number.isFinite(Number(salary))) return 0;
  return Math.max(0, salaryAfterRollover(salary, earned, rulesV2Terms(opts.rookie ? ROOKIE_CONTRACT_TYPE : "standard")) - Number(salary));
}

/** His salary after the rollover under rules v2: never lower than it was. */
export const escalatedSalary = (salary: number, earned: number | null | undefined, opts: { rookie?: boolean } = {}): number =>
  salaryAfterRollover(salary, earned, rulesV2Terms(opts.rookie ? ROOKIE_CONTRACT_TYPE : "standard"));

/** The deals the escalator leaves alone: a tag's salary is set by the tag rule. */
const TAG_TYPES = TAG_CONTRACT_TYPES;

/** One salary a rollover changes. `raise` is the change (below 0 when a floating salary drops); `earned` null when none was on file (a static raise). */
export interface SalaryRaise<C extends ContractFacts = ContractFacts> { contract: C; from: number; to: number; raise: number; earned: number | null; rookie: boolean; terms: SalaryTerms }

/**
 * The salary changes a rollover makes: for each deal that continues into the next season (the caller leaves out a
 * rookie deal whose clock waited in a Minors spot), its own terms on his dollars earned that season. Only the deals
 * whose salary moves.
 */
export function rolloverRaises<C extends ContractFacts>(continuing: readonly C[], earned: ReadonlyMap<string, number>): SalaryRaise<C>[] {
  const out: SalaryRaise<C>[] = [];
  for (const c of continuing) {
    if (TAG_TYPES.has(String(c.contractType))) continue;
    const got = earned.get(c.playerId);
    const terms = termsOf(c);
    const to = salaryAfterRollover(c.salary, got, terms);
    const from = Number(c.salary);
    if (to !== from) out.push({ contract: c, from, to, raise: Math.round((to - from) * 100) / 100, earned: got != null && Number.isFinite(Number(got)) ? Number(got) : null, rookie: c.contractType === ROOKIE_CONTRACT_TYPE, terms });
  }
  return out;
}

/** The raises added up, for the rollover preview (a drop counts against it). */
export const raisesTotal = (raises: readonly { raise: number }[]): number => Math.round(raises.reduce((n, r) => n + r.raise, 0) * 100) / 100;

const shareWords = (pct: number, of: string) => (pct >= 100 ? `the whole ${of}` : pct === 50 ? `half the ${of}` : `${pct}% of the ${of}`);

/**
 * Why a salary changed, as the league log and the contract history say it: "he earned $30 in 2027, and half the
 * difference is added, rounded up". `terms` absent reads the rules v2 escalator (a log row written before Dec 1 2026).
 */
export function raiseReason(p: { earned?: number | null; season?: number | null; rookie?: boolean; terms?: SalaryTerms | null; dropped?: boolean }, unit = "$"): string {
  const t = p.terms ?? rulesV2Terms(p.rookie ? ROOKIE_CONTRACT_TYPE : "standard");
  if (t.kind === "static") return `a static contract rises ${Number(t.raisePct) || 0}% a season, rounded up`;
  const earned = p.earned != null ? `he earned ${fmtMoney(p.earned, unit)}${p.season ? ` in ${p.season}` : ""}, and ` : "";
  const pct = Number(t.sharePct) || 0;
  if (t.rule === "value") return `${earned}his salary moves to ${pct}% of that, rounded ${p.dropped ? "down" : "up"}`;
  if (t.kind === "rookie" && pct >= 100) return `${earned}a rookie deal adds the whole difference, rounded up`;
  return p.dropped ? `${earned}${shareWords(pct, "difference")} comes off, rounded down` : `${earned}${shareWords(pct, "difference")} is added, rounded up`;
}

/** The league log's sentence for one salary change. */
export function contractRaisedText(p: { name?: string | null; team?: string | null; from?: number | null; to?: number | null; earned?: number | null; season?: number | null; rookie?: boolean; terms?: SalaryTerms | null }): string {
  const dropped = Number(p.to ?? 0) < Number(p.from ?? 0);
  return `Salary ${dropped ? "lowered" : "raised"} at the rollover for ${p.name ?? "a player"}${p.team ? ` (${p.team})` : ""}: ${fmtMoney(p.from ?? 0)} to ${fmtMoney(p.to ?? 0)}, since ${raiseReason({ ...p, dropped })}`;
}

// ── Rule Check ─────────────

/** One made-up player run through the league's salary rules: his salary each season of a 3-year deal, by contract type. */
export interface RuleCheckCase { title: string; rows: { label: string; path: string }[] }

const RULE_CHECK_SEASONS = 3;
/** The made-up players: what each signs for and earns each season. */
const RULE_CHECK_PLAYERS: { title: string; salary: number; earns: number[]; rookie?: boolean }[] = [
  { title: "Signed at $10, Earns $30 a Season", salary: 10, earns: [30, 30] },
  { title: "Signed at $30, Earns $30 a Season", salary: 30, earns: [30, 30] },
  { title: "Signed at $30, Earns $15 a Season", salary: 30, earns: [15, 15] },
  { title: "A Rookie Earns $8, Then $15", salary: 1, earns: [8, 15], rookie: true },
];

/** Each made-up player's salary path under the league's rules as set, for each contract type the league offers. */
export function contractRuleCheck(settings: unknown): RuleCheckCase[] {
  const c = resolveContracts(settings);
  const path = (salary: number, earns: number[], terms: SalaryTerms) => {
    const out = [salary];
    for (let i = 1; i < RULE_CHECK_SEASONS; i++) out.push(salaryAfterRollover(out[i - 1], earns[i - 1], terms));
    return out.map((v) => fmtMoney(v)).join(", ");
  };
  return RULE_CHECK_PLAYERS.map((p) => ({
    title: p.title,
    rows: p.rookie
      ? [{ label: "Rookie Deal", path: path(c.rookieSalary, p.earns, salaryTermsAtSigning(settings, "rookie")) }]
      : salaryKindsOffered(settings).map((kind) => ({ label: salaryKindLabel(kind), path: path(p.salary, p.earns, salaryTermsAtSigning(settings, kind)) })),
  }));
}

/**
 * Under Team's Choice, rules where one type is always the better pick: a flat static salary never rises and a floating
 * one that holds never drops, so every team picks static. Null when the two types trade off.
 */
export function contractTypesImbalance(settings: unknown): string | null {
  const c = resolveContracts(settings);
  if (c.salaryTypes !== "choice" || c.staticRaisePct > 0 || c.floatDown !== "holds") return null;
  return "Static always wins with these rules: a static salary never rises and a floating one never drops, so every team will pick static. Give static salaries a yearly raise or let floating salaries drop.";
}

/** One sentence under the books: a later season is today's salary carried forward, never a forecast of raises. */
export const SALARY_CARRIED_NOTE = "A salary can rise at each rollover, so a later season shows today's salary carried forward, not a forecast.";

/** The escalator in one rule sentence (rules v2: floating, half the gap, holds, no limit). */
export const ESCALATOR_RULE = "A salary starts at the price paid. At each rollover a player who out-earned his salary that season, in dollars earned in this league's scoring, gets a raise of half the difference, rounded up to a whole dollar. No salary goes down.";

const pctOf = (pct: number) => (pct >= 100 ? "all" : pct === 50 ? "half" : `${pct}%`);

/** A static or floating contract's rule in one sentence, under the league's rules today (Set Years, the Rules tab, setup's Review). */
export function salaryKindLine(settings: unknown, kind: "static" | "floating"): string {
  const c = resolveContracts(settings);
  if (kind === "static") return c.staticRaisePct ? `The salary rises ${c.staticRaisePct}% each season, rounded up to a whole dollar, whatever he earns.` : "The salary stays what he signed for in every season of the deal, whatever he earns.";
  const floor = fmtMoney(CONTRACT_MIN_SALARY);
  const limit = !c.raiseLimitPct ? "" : c.raiseLimitPct === 100 ? " A salary never more than doubles in one season." : ` A raise is never more than ${c.raiseLimitPct}% of his salary.`;
  if (c.floatRule === "value") {
    const down = c.floatDown === "drops" ? ` When that is lower, the salary drops to it, never below ${floor}.` : " It never goes down.";
    return `At each rollover the salary moves to ${c.floatSharePct}% of what he earned that season when that is higher, rounded up to a whole dollar.${down}${limit}`;
  }
  const down = c.floatDown === "drops" ? ` When he earns less, it drops by ${pctOf(c.floatSharePct)} of the difference, never below ${floor}.` : " It never goes down.";
  return `At each rollover the salary rises by ${pctOf(c.floatSharePct)} of what he out-earned it by that season, rounded up to a whole dollar.${down}${limit}`;
}

/** True when the league's salary rules are the rules v2 escalator, word for word (a league saved before Dec 1 2026). */
const rulesV2Salaries = (c: ContractSettings) => c.salaryTypes === "floating" && c.floatRule === "gap" && c.floatSharePct === 50 && c.floatDown === "holds" && c.raiseLimitPct == null;

/** How salaries change over a contract, in rule sentences. */
export function salaryRuleSentences(settings: unknown): string[] {
  const c = resolveContracts(settings);
  if (rulesV2Salaries(c)) return [ESCALATOR_RULE];
  const earned = "What a player earned is his dollars earned that season in this league's scoring.";
  if (c.salaryTypes === "choice") {
    return [
      "A salary starts at the price paid. When a team gives a player his years it picks a floating or a static contract for him, and that choice is locked into the contract.",
      `Floating: ${salaryKindLine(settings, "floating")} ${earned}`,
      `Static: ${salaryKindLine(settings, "static")}`,
    ];
  }
  if (c.salaryTypes === "static") return [`A salary starts at the price paid. Every contract is static. ${salaryKindLine(settings, "static")}`];
  return [`A salary starts at the price paid. Every contract is floating. ${salaryKindLine(settings, "floating")} ${earned}`];
}

/** How a contract league's contracts work, for the setup wizard's Review: the length, the salary rules and the rookie deals. */
export function contractPlainWords(settings: unknown, teamCount: number): string[] {
  if (keptModel(settings)) return keptPlainWords(settings, teamCount);
  const c = resolveContracts(settings);
  return [
    c.yearsBy === "same" ? `Every player won at the auction signs a ${c.sameYears}-year contract at his auction price.`
      : `Players won at the auction sign 1 to ${c.maxYears} year contracts. The team picks the years within ${c.assignYearsDays === 1 ? "1 day" : `${c.assignYearsDays} days`} of the auction, or he signs for 1 year.`,
    ...salaryRuleSentences(settings),
    ...(c.rookieDeals ? [rookieDealsLine(settings)] : []),
    `Cutting a player under contract costs ${c.cutPenaltyPct}% of his salary for each season left.`,
    "A change to these salary rules later reaches only contracts signed after it.",
  ];
}

/** Rookie deals in one sentence, with the league's salary, length and raise share. */
export function rookieDealsLine(settings: unknown): string {
  const c = resolveContracts(settings);
  return `Rookie draft picks sign ${c.rookieYears}-year rookie deals at ${fmtMoney(c.rookieSalary)}, which do not use a contract slot. A rookie deal counts nothing against the cap while he is in a Minors spot, and its years start in his first season out of the Minors. At the rollover its salary rises by ${c.rookieSharePct >= 100 ? "all" : `${c.rookieSharePct}%`} of what he out-earned it by.`;
}

/** The Cap Loans sentence, when the league turned them on. */
const CAP_LOANS_RULE = "Cap space traded during the season is a cap loan: it counts for this season only, ends with the season, and cannot be traded between seasons.";
/** The Retained Salary sentence, when the league turned it on: how much and for how long. */
function retainedRuleLine(c: ContractSettings): string {
  return `In a trade the sending team can keep paying up to ${c.retained.maxPct}% of a player's salary, ${c.retained.seasons ? `for up to ${c.retained.seasons === 1 ? "1 season" : `${c.retained.seasons} seasons`} and never past his contract` : "for as long as his contract runs"}. That share stays on its books.`;
}

/** The rule sentences the Rules tab, the invite page and the apps print for a contract league. */
export function contractRuleSentences(settings: unknown, teamCount: number): string[] {
  // The every-player-kept model says its own rules: floating and locked, slots, the offseason window.
  if (keptModel(settings)) return keptRuleSentences(settings, teamCount);
  const c = resolveContracts(settings);
  const multi = leagueSlotCounts(settings, teamCount).filter((s) => s.count != null);
  const out = [
    c.yearsBy === "same" ? `Every player won at the auction signs a ${c.sameYears}-year contract at his auction price.`
      : c.maxYears === 1 ? "Every player signs a 1-year contract at his auction price." : `Players won at the auction sign 1 to ${c.maxYears} year contracts. The team picks the years ${assignYearsDeadlineWords(c.assignYearsDays)}, or he signs for 1 year.`,
    ...salaryRuleSentences(settings),
  ];
  if (multi.length && c.yearsBy !== "same") out.push(`Each team can hold ${multi.map((s) => `${countWord(s.count!)} ${s.years}-year`).join(", ")} contract${multi.length === 1 && multi[0].count === 1 ? "" : "s"} at a time, and any number of 1-year contracts. A slot comes back when its contract ends.`);
  out.push(...waiverRulesFor(settings));
  out.push(c.tags
    ? "When a contract runs out, his team has the Decision Window after the rollover to tag him or let him go. Anyone not tagged when it closes goes into the Free-Agent Auction."
    : "When a contract runs out, the player goes into the Free-Agent Auction once the Decision Window after the rollover closes.");
  if (c.tags) out.push(`Each team can tag one player a year: a 1-year deal at the average of the top ${TAG_TOP_N} salaries at his position or ${100 + TAG_RAISE_PCT}% of his salary, whichever is more. The same player cannot be tagged two years running.`);
  // The yearly Free-Agent Auction (rule 13): blind daily or live, in blindAuction.ts's own sentences.
  out.push(...freeAgentAuctionRuleSentences(settings));
  out.push(PROSPECT_RULE);
  if (c.rookieDeals) out.push(rookieDealsLine(settings));
  if (!rulesV2Salaries(c)) out.push("A change to these salary rules reaches only contracts signed after it.");
  out.push(`Cutting a player under contract costs ${c.cutPenaltyPct}% of his salary for each season left.`);
  out.push("That dead money comes off the cutting team's books if another team claims him the same season.");
  // Step 2b (D13): each switch adds its sentences only when on.
  out.push(...arbitrationRuleSentences(c.arbitration));
  if (c.capLoans) out.push(CAP_LOANS_RULE);
  if (c.retained.enabled) out.push(retainedRuleLine(c));
  return out;
}

// ── The cut penalty (D4) ─────────────────────────────────────────────────────

/** What dropping a contracted player costs, season by season, as the drop sheet and the app's drop preview print it. */
export interface CutPenalty {
  /** Dead money in all. */
  total: number;
  /** Each season charged, earliest first: "2027: $15". */
  seasons: { season: number; amount: number; label: string }[];
  /** True when dropping him costs nothing (a 1-year in-season pickup, or a salary of $0). */
  free: boolean;
  /** The sentence above the drop button. */
  line: string;
  /** How the dead money can come off; null when there is none. */
  note: string | null;
}

export const CUT_PENALTY_CLEARS = "The dead money comes off your books if another team claims him this season.";

/**
 * The cut penalty from the cap engine's schedule (contracts.deadMoneySchedule, season -> amount), in words. `pickup`: he is
 * a 1-year in-season pickup, which is why it is free.
 */
export function cutPenaltyOf(schedule: Record<string, number>, opts: { pct: number; pickup?: boolean; floating?: boolean; unit?: string }): CutPenalty {
  const unit = opts.unit ?? "$";
  const seasons = Object.entries(schedule).map(([k, v]) => ({ season: Number(k), amount: Math.round(Number(v) * 100) / 100 }))
    .filter((x) => Number.isFinite(x.season) && x.amount > 0).sort((a, b) => a.season - b.season)
    .map((x) => ({ ...x, label: `${x.season}: ${fmtMoney(x.amount, unit)}` }));
  const total = Math.round(seasons.reduce((n, x) => n + x.amount, 0) * 100) / 100;
  if (!seasons.length) {
    return { total: 0, seasons: [], free: true, line: opts.pickup ? "He signed as an in-season pickup, so dropping him costs nothing." : opts.floating ? "He floats, so dropping him costs nothing." : "Dropping him costs nothing.", note: null };
  }
  const each = seasons.map((x) => `${fmtMoney(x.amount, unit)} in ${x.season}`);
  const head = `Dropping him costs ${opts.pct}% of his salary for each season left on his contract: ${andList(each)}`;
  return { total, seasons, free: false, line: seasons.length === 1 ? `${head}.` : `${head}, ${fmtMoney(total, unit)} in all.`, note: CUT_PENALTY_CLEARS };
}

// ── Rollover ─────────────────────────────────────────────────────────────────

/** What the rollover from `season` does to each contract: the deals that run out, and the ones that count down. */
export interface ContractRolloverPlan<C extends ContractFacts = ContractFacts> {
  expiring: C[];
  continuing: { contract: C; leftNow: number; leftNext: number }[];
}

export function contractRolloverPlan<C extends ContractFacts>(contracts: readonly C[], season: number): ContractRolloverPlan<C> {
  const expiring: C[] = [];
  const continuing: ContractRolloverPlan<C>["continuing"] = [];
  for (const c of contracts) {
    if (!contractActiveIn(c, season)) continue;
    if (contractActiveIn(c, season + 1)) continuing.push({ contract: c, leftNow: contractYearsLeft(c, season), leftNext: contractYearsLeft(c, season + 1) });
    else expiring.push(c);
  }
  return { expiring, continuing };
}

/** What the escalator does at a rollover, for its preview: how many salaries rise and by how much in all; `onFile` false when the season has no dollars earned to read. */
export interface RolloverRaises { count: number; total: number; onFile: boolean; /** Floating salaries that drop, counted apart from `count`; `total` is the net change. */ drops?: number }

/** The raises and drops a rollover makes, counted for its preview. */
export function rolloverRaisesCount(raises: readonly { raise: number }[], onFile: boolean): RolloverRaises {
  const drops = raises.filter((r) => r.raise < 0).length;
  return { count: raises.filter((r) => r.raise > 0).length, total: raisesTotal(raises), onFile, ...(drops ? { drops } : {}) };
}

/** The preview's sentence about raises; "" when no deal continues. */
/**
 * The rollover result's words for the salaries it changed, past tense: "3 salaries rose by $12 in all", or with drops
 * "2 salaries rose and 1 dropped, less $3 in all". Empty when none changed.
 */
export function rolloverRaisedWords(r: Pick<RolloverRaises, "count" | "total" | "drops">, unit = "$"): string {
  const drops = r.drops ?? 0;
  if (!r.count && !drops) return "";
  if (drops) {
    const up = r.count ? `${r.count === 1 ? "1 salary rose" : `${r.count} salaries rose`} and ${drops === 1 ? "1 dropped" : `${drops} dropped`}` : drops === 1 ? "1 salary dropped" : `${drops} salaries dropped`;
    return `${up}, ${r.total < 0 ? "less " : ""}${fmtMoney(Math.abs(r.total), unit)} in all`;
  }
  return r.count === 1 ? `1 salary rose by ${fmtMoney(r.total, unit)}` : `${r.count} salaries rose by ${fmtMoney(r.total, unit)} in all`;
}

export function rolloverRaisesLine(r: RolloverRaises, countingDown: number, season: number, unit = "$"): string {
  if (!countingDown) return "";
  const drops = r.drops ?? 0;
  if (!r.count && !drops) {
    if (!r.onFile) return `No dollars earned are on file for ${season}, so no salary rises.`;
    return `No salary rises: nobody under contract out-earned his salary in ${season}.`;
  }
  if (drops) {
    const up = r.count === 1 ? "1 salary rises" : `${r.count} salaries rise`;
    return `${up} and ${drops === 1 ? "1 drops" : `${drops} drop`}, ${r.total < 0 ? "less " : ""}${fmtMoney(Math.abs(r.total), unit)} in all.`;
  }
  return r.count === 1 ? `1 salary rises by ${fmtMoney(r.total, unit)}.` : `${r.count} salaries rise, ${fmtMoney(r.total, unit)} in all.`;
}

/**
 * The rollover preview's line about contracts, from the plan's counts. `tags`: the league uses the Franchise Tag (the
 * default); `raises`: what the escalator will do (left out, the line says nothing about salaries).
 */
export function contractRolloverLine(p: { expiring: number; countingDown: number; tags?: boolean; raises?: RolloverRaises | null; unit?: string; /** The every-player-kept model: floating players kept for next season; their teams may also re-sign a contract that ran out. */ renewing?: number; kept?: boolean }, nextSeason: number): string {
  const n = p.expiring;
  const him = n === 1 ? "him" : "each one";
  // Step 2: a deal that runs out is held for the Decision Window, not released at the rollover.
  const decide = p.kept
    ? `${n === 1 ? "his team decides" : "their teams decide"} in the Decision Window whether to ${p.tags === false ? "" : "tag, "}re-sign or let ${him} go before ${nextSeason}`
    : p.tags === false
    ? `${n === 1 ? "he goes" : "they go"} into the Free-Agent Auction when the Decision Window closes`
    : `${n === 1 ? "his team decides" : "their teams decide"} in the Decision Window whether to tag ${him} or let him go before ${nextSeason}`;
  const parts = [n === 0 ? "No contract runs out this season." : `${n === 1 ? "1 contract runs out" : `${n} contracts run out`}: ${decide}.`];
  const m = p.countingDown;
  if (m) parts.push(`${m === 1 ? "1 contract counts" : `${m} contracts count`} down a year.`);
  const k = p.renewing ?? 0;
  if (k) parts.push(`${k === 1 ? "1 floating player is" : `${k} floating players are`} kept for ${nextSeason}.`);
  if (p.raises) { const line = rolloverRaisesLine(p.raises, m + k, nextSeason - 1, p.unit); if (line) parts.push(line); }
  return parts.join(" ");
}

// Undo Rollover (D11) is every league's since Nov 16 2026: its hours and words are the rollover's (rolloverCopy.ts).

// ── The commissioner's edit ──────────────────────────────────────────────────

/** The contract types the commissioner can set (step 1: labels; rookie deals and tags come in step 2). */
export type EditableContractType = "standard" | "rookie" | "franchise" | "transition" | "pickup";
export const EDITABLE_CONTRACT_TYPES: EditableContractType[] = ["standard", "rookie", "franchise", "transition", "pickup"];
export const CONTRACT_TYPE_LABELS: Record<string, string> = { standard: "Standard", rookie: "Rookie", franchise: "Franchise Tag", transition: "Transition Tag", taxi: "Taxi", [CONTRACT_PICKUP]: "In-Season Pickup", [CONTRACT_YEARS_UNSET]: "Years Not Set" };

export interface ContractEdit { salary?: number; years?: number; startSeason?: number; contractType?: EditableContractType }

/**
 * Why the commissioner's edit cannot be saved, or null. Salary $0 to $100,000; 1 to 5 years (the commissioner may pass
 * the league's longest deal); a start no later than next season; and the deal must still cover this season, since a
 * contract that is over is a free agent, not an edit.
 */
export function contractEditProblem(before: Years, patch: ContractEdit, season: number): string | null {
  if (patch.salary != null && !(Number.isFinite(patch.salary) && patch.salary >= 0 && patch.salary <= 100_000)) return "Salary must be $0 to $100,000.";
  if (patch.years != null && !(Number.isInteger(patch.years) && patch.years >= 1 && patch.years <= CONTRACT_YEARS_MAX)) return `Years must be 1 to ${CONTRACT_YEARS_MAX}.`;
  if (patch.startSeason != null && !(Number.isInteger(patch.startSeason) && patch.startSeason >= season - 10 && patch.startSeason <= season + 1)) return `Start Season must be ${season - 10} to ${season + 1}.`;
  if (patch.contractType != null && !EDITABLE_CONTRACT_TYPES.includes(patch.contractType)) return "Pick a contract type.";
  const after = { years: patch.years ?? before.years, startSeason: patch.startSeason ?? before.startSeason };
  if (contractFinalSeason(after) < season) return `That contract would have ended in ${contractFinalSeason(after)}. A contract must still cover ${season}.`;
  return null;
}

/** What an edit changed, for the league log: "Salary $20 to $25, 1 Year, 2027 to 3 Years, 2027 to 2029". Empty when nothing did. */
export function contractEditChange(before: ContractFacts, after: ContractFacts, unit = "$"): string {
  const parts: string[] = [];
  if (Number(before.salary) !== Number(after.salary)) parts.push(`Salary ${fmtMoney(before.salary, unit)} to ${fmtMoney(after.salary, unit)}`);
  if (deal(before).years !== deal(after).years || deal(before).startSeason !== deal(after).startSeason) parts.push(`${contractTermLine(before)} to ${contractTermLine(after)}`);
  const bt = before.contractType ?? "standard", at = after.contractType ?? "standard";
  if (bt !== at) parts.push(`${CONTRACT_TYPE_LABELS[bt] ?? bt} to ${CONTRACT_TYPE_LABELS[at] ?? at}`);
  return parts.join(", ");
}

/** The league log's sentence for a commissioner's contract edit. */
export function contractEditedText(p: { name?: string | null; team?: string | null; change?: string | null; reason?: string | null }): string {
  return `Contract changed by the commissioner for ${p.name ?? "a player"}${p.team ? ` (${p.team})` : ""}: ${p.change || "no change"}${p.reason ? ` (${p.reason})` : ""}`;
}

/** The league log's sentence for a team picking a deal's years. */
export function contractYearsSetText(p: { name?: string | null; team?: string | null; years?: number | null; byCommissioner?: boolean }): string {
  const y = Number(p.years) || 1;
  return `${p.team ?? "A team"} signed ${p.name ?? "a player"} for ${y === 1 ? "1 year" : `${y} years`}${p.byCommissioner ? " (set by the commissioner)" : ""}`;
}

/** The league log's sentence when unset deals become 1-year deals once the time to pick their years is up. */
export const contractYearsDefaultedText = (p: { count?: number | null }): string => `${Number(p.count) === 1 ? "1 player" : `${Number(p.count) || 0} players`} signed 1-year deals when the time to pick years passed`;

// ── The every-player-kept model ─────────────────────────────
// Every player on a roster is kept from season to season until his team cuts him. He floats unless his team locks him:
// a floating player is a 1-year row (floatingRow) that renews at every rollover, his salary rising by the league's share
// of what he out-earned it by and never dropping, and he cuts free. A locked contract is a 2 to 5 year row with static
// terms (the league's yearly raise) that takes one of the team's contract slots and costs the cut penalty to cut.
// Contracts are given right after the startup auction (Set Years, at the price paid) and in each offseason window (at
// the greater of what he earned last season and his salary). When a locked contract runs out, his team tags him,
// re-signs him from an open slot, or lets him go into the Free-Agent Auction. The settings flag is
// keeperSalaryCap.contractModelOf.

/** A floating player: a 1-year row that is not a tag and whose years are set. It renews at every rollover. */
export const isFloatingDeal = (c: Pick<ContractFacts, "contractType" | "years">): boolean => floatingRow(c) && !yearsUnset(c);

/** A locked contract: 2 years or more, not a tag. */
export const isLockedDeal = (c: Pick<ContractFacts, "contractType" | "years">): boolean => deal({ years: c.years, startSeason: 0 }).years >= 2 && !TAG_TYPES.has(String(c.contractType));

/** The terms a deal of `years` signs on in the kept model: static (the league's yearly raise) for a lock of 2 years or more, floating for 1. */
export function keptTermsFor(settings: unknown, years: number): SalaryTerms {
  return salaryTermsAtSigning(settings, keptKindFor(years));
}

/** In the kept model a deal of 2 years or more is a lock (static, the league's yearly raise); 1 year floats. */
export const keptKindFor = (years: number): "static" | "floating" => (Number(years) >= 2 ? "static" : "floating");

/**
 * The kept model's startup picks: when the team can no longer change a startup auction winner's pick (ms), or null when it is not one. A deal
 * the auction filled this season, still unset or picked in Set Years (standard), before the league's first rollover.
 */
export function keptPickDeadlineMs(c: Pick<ContractFacts, "contractType" | "signedAt" | "startSeason">, w: AssignYearsWindow, season: number, rolledOver: boolean): number | null {
  if (rolledOver || Number(c.startSeason) !== Number(season)) return null;
  if (!yearsUnset(c) && String(c.contractType ?? "standard") !== "standard") return null;
  return assignDeadlineFrom(c.signedAt, w);
}

/** A startup pick's salary in words: "Floats: $24 this season, then moves with what he earns." or the locked path. */
export function keptPickLine(price: number, years: number, terms: SalaryTerms, unit = "$"): string {
  return Number(years) >= 2 ? lockedLine(price, years, terms, unit) : `Floats: ${fmtMoney(price, unit)} this season, then moves with what he earns.`;
}

/** The locked salaries a team has ahead, season by season from `season` for `seasons` seasons (floating ones are not known ahead). */
export function lockedSalaryAhead(contracts: readonly ContractFacts[], season: number, seasons = 5): { season: number; amount: number }[] {
  const out = Array.from({ length: seasons }, (_, i) => ({ season: season + i, amount: 0 }));
  for (const c of contracts) {
    if (!isLockedDeal(c)) continue;
    const path = lockedPath(c.salary, c.years, termsOf(c));
    path.forEach((v, i) => { const at = Number(c.startSeason) + i - season; if (at >= 0 && at < seasons) out[at].amount += v; });
  }
  return out;
}

// ── My Team's contracts in the kept model ──

export type KeptRosterKind = "floating" | "locked" | "tagged" | "minors";

/** One row of My Team's contracts: what kind of deal, this season's salary, next season's, and what a cut costs. */
export interface KeptRosterRow {
  playerId: string; slot: string | null; kind: KeptRosterKind;
  /** "Floating", "Locked, Year 3 of 5", "Tagged", "Minors". */
  label: string;
  /** "Kept year to year", the locked path "$24, $27, $30, $33, $37", "1 season", "Drafted prospect". */
  detail: string;
  /** What counts against the cap this season ($0 for a rookie in the Minors). */
  salary: number;
  /** Next season, in words: "$33", "$44 or more", "Contract ends", "$1 when called up". */
  next: string;
  nextNote: string;
  /** "Free", or "$45 dead money". */
  cut: string;
  cutFree: boolean;
}

/** The row for one contract. `minors`: he sits in a Minors spot; `hit`: his cap hit this season (the cap sheet's). */
export function keptRosterRow(c: ContractTerms, p: { minors: boolean; hit: number; season: number; cap: HostedCapSettings; settings: unknown; unit?: string }): KeptRosterRow {
  const unit = p.unit ?? "$";
  const m = (n: number) => fmtMoney(n, unit);
  const dead = Object.values(deadMoneySchedule(c, p.season, p.cap)).reduce((a, b) => a + Number(b), 0);
  const cut = dead > 0 ? { cut: `${m(dead)} dead money`, cutFree: false } : { cut: "Free", cutFree: true };
  const base = { playerId: c.playerId, slot: c.slot ?? null, salary: p.hit };
  const terms = termsFromEscalator(c.escalator) ?? keptTermsFor(p.settings, c.years);
  const kind = keptDealKind(c, p.minors);
  if (kind === "tagged") return { ...base, kind, label: KEPT_KIND_LABELS.tagged, detail: KEPT_DEAL_WORDS.tagged, next: "Decide next winter", nextNote: "Re-sign or let go", ...cut };
  if (kind === "minors") {
    const up = String(c.contractType) === ROOKIE_CONTRACT_TYPE ? resolveContracts(p.settings).rookieSalary : c.salary;
    return { ...base, kind, label: KEPT_KIND_LABELS.minors, detail: keptMinorsDetail(c), next: `${m(up)} when called up`, nextNote: "Then floats", ...cut };
  }
  if (kind === "floating") return { ...base, kind, label: KEPT_KIND_LABELS.floating, detail: KEPT_DEAL_WORDS.floating, next: `${m(c.salary)} or more`, nextNote: "Set at the rollover by what he earns", ...cut };
  const at = Math.max(0, p.season - Number(c.startSeason));
  const more = at + 1 < Number(c.years);
  return {
    ...base, kind: "locked", label: keptDealLabel({ contractType: c.contractType ?? "standard", years: c.years, startSeason: c.startSeason }, p.season),
    // The row's salary is this season's, so the path runs from here to the contract's last season.
    detail: lockedPath(Number(c.salary), Number(c.years) - at, terms).map(m).join(", "),
    next: more ? m(salaryAfterRollover(Number(c.salary), null, terms)) : "Contract ends",
    nextNote: more ? "Set by his contract" : "Tag, re-sign or let go next winter", ...cut,
  };
}

/** What each kind of deal means on My Team, in the league's own numbers. */
export function keptRosterLegend(settings: unknown): { kind: KeptRosterKind; label: string; line: string }[] {
  const c = resolveContracts(settings);
  return [
    { kind: "floating", label: KEPT_KIND_LABELS.floating, line: `${KEPT_DEAL_WORDS.floating}. Rises by ${pctOf(c.floatSharePct)} of what he out-earns his salary by, never drops. ${KEPT_DEAL_WORDS.freeToCut}.` },
    { kind: "locked", label: KEPT_KIND_LABELS.locked, line: "A set salary and raise for the years shown. Cutting costs dead money." },
    { kind: "tagged", label: KEPT_KIND_LABELS.tagged, line: "Franchise Tag: 1 season, then his team decides again." },
    { kind: "minors", label: KEPT_KIND_LABELS.minors, line: "$0 until he comes up." },
  ];
}

/** Each kind of deal's chip on My Team, and the start of keptDealLabel's words. */
export const KEPT_KIND_LABELS: Record<KeptRosterKind, string> = { floating: "Floating", locked: "Locked", tagged: "Tagged", minors: "Minors" };

/** My Team's words under each kind of deal (keptRosterRow's detail) and for a free cut; the deal words below read the same. */
export const KEPT_DEAL_WORDS = {
  floating: "Kept year to year",
  tagged: "1 season",
  drafted: "Drafted prospect",
  minorsSpot: "In a Minors spot",
  freeToCut: "Free to cut",
} as const;

/** My Team's filter (All / Floating / Locked) and the kinds each shows: Floating holds the Minors too, Locked the tags. */
export type KeptRosterFilterKey = "all" | "floating" | "locked";
export const KEPT_ROSTER_FILTERS: readonly { key: KeptRosterFilterKey; label: string; kinds: readonly KeptRosterKind[] }[] = [
  { key: "all", label: "All", kinds: ["floating", "locked", "tagged", "minors"] },
  { key: "floating", label: KEPT_KIND_LABELS.floating, kinds: ["floating", "minors"] },
  { key: "locked", label: KEPT_KIND_LABELS.locked, kinds: ["locked", "tagged"] },
];

/** My Team's contracts side by side by kind of deal: each kind's rows as they came, how many and their salaries added up. */
export function keptByKind<T extends { kind: KeptRosterKind; salary: number }>(rows: readonly T[]): Record<KeptRosterKind, { rows: T[]; salary: number }> {
  const of = (kind: KeptRosterKind) => { const list = rows.filter((r) => r.kind === kind); return { rows: list, salary: list.reduce((n, r) => n + r.salary, 0) }; };
  return { locked: of("locked"), floating: of("floating"), tagged: of("tagged"), minors: of("minors") };
}

/** Which kind of deal a contract is on My Team: a tag first, then a floating row in a Minors spot (`minors`), floating, else locked. */
export function keptDealKind(c: Pick<ContractFacts, "contractType" | "years">, minors: boolean): KeptRosterKind {
  if (TAG_TYPES.has(String(c.contractType))) return "tagged";
  if (floatingRow({ contractType: c.contractType ?? null, years: Number(c.years) })) return minors ? "minors" : "floating";
  return "locked";
}

/** Under a player in a Minors spot: "Drafted prospect" for a rookie deal, else "In a Minors spot". */
export const keptMinorsDetail = (c: Pick<ContractFacts, "contractType">): string => (String(c.contractType) === ROOKIE_CONTRACT_TYPE ? KEPT_DEAL_WORDS.drafted : KEPT_DEAL_WORDS.minorsSpot);

/** A deal's words beside his salary: its type, the years left this season, and the deal in a few words. */
export interface ContractWords { typeLabel: string; yearsText: string; term: string }

/**
 * A contract's words in the league's contract list, the five-season books and the contract card. A classic league: the type's name
 * ("Standard", "Franchise Tag"), "3 Years Left" or "Final Year", and "3 Years, 2027 to 2029", as always. The every-player-
 * kept model says what My Team's Contracts panel says, in Title Case, so a floating player never reads as leaving:
 *
 *   Floating   "Floating"             "Kept Year to Year"                  "Free to Cut"
 *   Locked     "Locked, Year 1 of 3"  "3 Years Left" (the deal's own)      "3 Years, 2027 to 2029"
 *   Tagged     "Tagged"               "1 Season"                           "1 Year, 2027"
 *   Minors     "Minors"               "Drafted Prospect" or "In a Minors Spot"  "Free to Cut"
 *
 * `minors`: he sits in a Minors spot (contractOffseason.minorsSeat), which only a floating row reads as.
 */
export function contractWords(c: Pick<ContractFacts, "contractType" | "years" | "startSeason">, season: number, p: { kept: boolean; minors?: boolean }): ContractWords {
  const type = c.contractType ?? "standard";
  const classic: ContractWords = { typeLabel: CONTRACT_TYPE_LABELS[type] ?? type, yearsText: contractYearsText(contractYearsLeft(c, season)), term: contractTermLine(c) };
  if (!p.kept) return classic;
  const kind = keptDealKind(c, p.minors === true);
  const free = titleCase(KEPT_DEAL_WORDS.freeToCut);
  if (kind === "tagged") return { ...classic, typeLabel: keptDealLabel(c, season), yearsText: titleCase(KEPT_DEAL_WORDS.tagged) };
  if (kind === "minors") return { typeLabel: KEPT_KIND_LABELS.minors, yearsText: titleCase(keptMinorsDetail(c)), term: free };
  if (kind === "floating") return { typeLabel: keptDealLabel(c, season), yearsText: titleCase(KEPT_DEAL_WORDS.floating), term: free };
  return { ...classic, typeLabel: keptDealLabel(c, season) };
}

/** Whether a screen prints a deal's type beside its term: every kept-model label, and a classic type other than Standard. */
export const typeLabelShown = (typeLabel: string): boolean => typeLabel !== "" && typeLabel !== CONTRACT_TYPE_LABELS.standard;

/** The kept model's Set Years help: every player floats unless locked here, at the price paid, and picks change until the window closes. */
export const KEPT_ASSIGN_HELP = "Every player you won floats unless you lock him into a contract here, at the price you paid. You can change picks until the window closes. After that a locked player can be cut, but it costs dead money. A floating player can be cut free any time.";

/**
 * The deals a kept-model rollover finds running out, split: `renewing`, the floating players (and an unset deal, a 1-year
 * deal still), who start their next season on the same row; `held`, the locked contracts and tags that ran out, which
 * wait on their teams for the Decision Window (tag, re-sign or let go).
 */
export function keptExpiring<C extends Pick<ContractFacts, "contractType" | "years">>(expiring: readonly C[]): { renewing: C[]; held: C[] } {
  const renewing: C[] = [], held: C[] = [];
  for (const c of expiring) (isFloatingDeal(c) || yearsUnset(c) ? renewing : held).push(c);
  return { renewing, held };
}

/**
 * What a contract given in the offseason starts at: the greater of what he earned last season (rounded up to a whole
 * dollar) and his salary. No dollars earned on file: his salary. Earned $20 on an $8 salary: $20; earned $12 on $20: $20.
 */
export function lockPrice(salary: number, earned: number | null | undefined): number {
  const pay = Number(salary) || 0;
  const got = earned != null && Number.isFinite(Number(earned)) ? Math.ceil(Number(earned) - 1e-9) : -Infinity;
  return Math.max(pay, got);
}

/** A locked contract's salary each season, first to last: `price` rising by the league's yearly raise. */
export function lockedPath(price: number, years: number, terms: SalaryTerms): number[] {
  const out = [Number(price) || 0];
  for (let i = 1; i < Math.max(1, Math.floor(Number(years) || 1)); i++) out.push(salaryAfterRollover(out[i - 1], null, terms));
  return out;
}

export const LOCK_WINDOW_CLOSED = "Contracts can be given only right after the startup auction and in the offseason window.";

/** Why `years` cannot be a locked contract for this team now (2 to the longest contract, a slot of that length open), or null. */
export function lockYearsProblem(slots: readonly ContractSlot[], years: number, maxYears: number): string | null {
  if (maxYears < 2) return "This league has no contracts longer than 1 year.";
  if (!Number.isInteger(years) || years < 2 || years > maxYears) return `Pick 2 to ${maxYears} years.`;
  return setYearsProblem(slots, years, maxYears);
}

/** Why this floating player cannot be locked for `years` now, or null: the window, his deal, the length and the team's slots. */
/** A contract is never offered to a player in a Minors spot (a locked rookie still costs $0 there). */
export const MINORS_NO_CONTRACT = "A player in a Minors spot cannot be given a contract. Call him up first.";

export function lockProblem(p: { open: boolean; contract: Pick<ContractFacts, "contractType" | "years">; slots: readonly ContractSlot[]; years: number; maxYears: number; /** He sits in a Minors spot. */ minors?: boolean }): string | null {
  if (!p.open) return LOCK_WINDOW_CLOSED;
  if (!isFloatingDeal(p.contract)) return isLockedDeal(p.contract) ? "He is already under contract." : "Only a floating player can be given a contract.";
  if (p.minors) return MINORS_NO_CONTRACT;
  return lockYearsProblem(p.slots, p.years, p.maxYears);
}

/** The lengths a team may lock a player for now: 2 to the longest contract, each with a slot open. */
export function lockYearsOpen(slots: readonly ContractSlot[], maxYears: number): number[] {
  const out: number[] = [];
  for (let y = 2; y <= maxYears; y++) if (!lockYearsProblem(slots, y, maxYears)) out.push(y);
  return out;
}

/** "Locked 3 years at $20: $20, $22, $25." */
export function lockedLine(price: number, years: number, terms: SalaryTerms, unit = "$"): string {
  return `Locked ${years} years at ${fmtMoney(price, unit)}: ${lockedPath(price, years, terms).map((v) => fmtMoney(v, unit)).join(", ")}.`;
}

/** Beside a salary in the kept model: "Floating", "Tagged", or a locked contract's "Locked, Year 3 of 5". */
export function keptDealLabel(c: Pick<ContractFacts, "contractType" | "years" | "startSeason">, season: number): string {
  if (TAG_TYPES.has(String(c.contractType))) return KEPT_KIND_LABELS.tagged;
  if (!isLockedDeal(c)) return KEPT_KIND_LABELS.floating;
  return `${KEPT_KIND_LABELS.locked}, Year ${contractYearOf(c, season)} of ${deal(c).years}`;
}

// ── Setup in the every-player-kept model ──────────────────────────────────

/** "1 5-year, 2 4-year, 3 3-year, 4 2-year": the contracts of each length a team can hold, longest first. */
export function keptSlotWords(settings: unknown, teamCount: number): string {
  const rows = leagueSlotCounts(settings, teamCount).filter((x) => x.years > 1).map((x) => ({ years: x.years, n: x.count ?? workedOutSlotCount(x.years, teamCount) }));
  return rows.filter((x) => x.n > 0).sort((a, b) => b.years - a.years).map((x) => `${x.n} ${x.years}-year`).join(", ") || "None";
}

/** How many contracts a team can hold in all. */
export function keptSlotTotal(settings: unknown, teamCount: number): number {
  return leagueSlotCounts(settings, teamCount).filter((x) => x.years > 1).reduce((n, x) => n + (x.count ?? workedOutSlotCount(x.years, teamCount)), 0);
}

const withContracts = (settings: unknown, patch: Record<string, unknown>) => {
  const k = spreadOf(fieldAt(settings, "keepers"));
  return { ...spreadOf(settings), keepers: { ...k, contracts: { ...spreadOf(k.contracts), ...patch } } };
};
const pathWords = (v: readonly number[]) => v.map((x) => fmtMoney(x)).join(", ");
/** A floating salary season by season: signed at `salary`, then each season's raise from what he earned. */
function floatingPath(settings: unknown, salary: number, earns: readonly number[]): number[] {
  const terms = keptTermsFor(settings, 1);
  const out = [salary];
  for (const e of earns) out.push(salaryAfterRollover(out[out.length - 1], e, terms));
  return out;
}

/** A Floating Raise choice's example: "Paid $10, earns $30: next season $20. Paid $20, earns $12: stays $20." */
export function keptFloatExample(settings: unknown, sharePct: number): string {
  const s = withContracts(settings, { floatSharePct: sharePct });
  return `Paid $10, earns $30: next season ${fmtMoney(floatingPath(s, 10, [30])[1])}. Paid $20, earns $12: stays ${fmtMoney(floatingPath(s, 20, [12])[1])}.`;
}

/** A Yearly Raise choice's example: "Locked at $20: $20, $22, $25, $28." */
export function keptLockExample(settings: unknown, raisePct: number): string {
  return `Locked at $20: ${pathWords(lockedPath(20, 4, keptTermsFor(withContracts(settings, { staticRaisePct: raisePct }), 4)))}.`;
}

/** A cut penalty choice's example, through the books' own cut: "Cut a $20 player with 2 seasons left: $20 of dead money." */
export function keptCutExample(settings: unknown, pct: number): string {
  const season = 2027;
  const cap = hostedCapConfig(withContracts(settings, { cutPenaltyPct: pct }), season);
  const owed = cap ? Object.values(deadMoneySchedule({ franchiseId: "", playerId: "", salary: 20, years: 2, startSeason: season, contractType: "standard", escalator: null } as unknown as ContractTerms, season, cap)).reduce((a, b) => a + b, 0) : 0;
  return `Cut a $20 player with 2 seasons left: ${fmtMoney(owed)} of dead money. Cleared if another team claims him that season.`;
}

/** The two cards over the Contracts step: what a floating player is and what a locked one is. */
export function keptKindCards(settings: unknown, teamCount: number): { floating: string; locked: string } {
  const c = resolveContracts(settings);
  return {
    floating: `His salary rises at each rollover by ${c.floatSharePct}% of what he out-earned it by, and never goes down. Kept year to year; cutting him is free.`,
    locked: `A set salary for 2 to ${c.maxYears} years that rises ${c.staticRaisePct ? `${c.staticRaisePct}% a season` : "by nothing"}, however he plays. Uses one of the team's ${keptSlotTotal(settings, teamCount)} contract slots. Cutting him costs dead money.`,
  };
}

/** The Rule Check in the kept model: three made-up players, floating and locked (a 3-year contract at the auction price). */
export function keptRuleCheck(settings: unknown): RuleCheckCase[] {
  const c = resolveContracts(settings);
  const locked = (price: number) => pathWords(lockedPath(price, 3, keptTermsFor(settings, 3)));
  const floating = (price: number, earns: number[]) => pathWords(floatingPath(settings, price, earns));
  return [
    { title: "Bought for $10, Earns $30 Every Season", rows: [{ label: "Floating", path: floating(10, [30, 30]) }, { label: "Locked", path: locked(10) }] },
    { title: "Bought for $40, Earns $35, Then $50", rows: [{ label: "Floating", path: floating(40, [35, 50]) }, { label: "Locked", path: locked(40) }] },
    { title: "Rookie, First Season Up, Earns $18, Then $25", rows: [{ label: "Floating", path: floating(c.rookieSalary, [18, 25]) }] },
  ];
}
export const KEPT_RULE_CHECK_NOTE = "Salary in seasons 1, 2 and 3. Locked means a 3-year contract assigned right after the auction. Changes as you change the rules.";

/** The Free-Agent Auction's two kinds in the kept model, where every winner floats his first season. */
export const KEPT_FA_AUCTION_HINT: Record<"live" | "blind", string> = {
  live: "One live auction before the season, like the startup. Each winner floats his first season.",
  blind: "Each offseason every team can nominate one free agent a day, and teams bid blind. Bidding on a player closes 24 hours after he is nominated, or at the start of Opening Day if that is sooner. Each winner floats his first season.",
};

/**
 * Arbitration in the kept model: what it is, as the Contracts step's Arbitration table and the guide say
 * it. Its window comes after the offseason window and before the Free-Agent Auction (calendar.ts owns the dates).
 */
export const KEPT_ARBITRATION_WHAT = "Each offseason, after the offseason window and before the Free-Agent Auction, teams can raise the salaries of other teams' players. It keeps a bargain from staying cheap just because his own team holds him.";
export const KEPT_ARBITRATION_LANDS = "A raise lands on his salary when the window closes. A floating player's later raises start from the new salary, and a locked player's yearly raise builds on it. Nobody sees what was put on a player until the window closes.";

/** One sentence of arbitration for In Plain Words, or null when it is off. */
export function keptArbitrationWords(settings: unknown): string | null {
  const a = resolveContracts(settings).arbitration;
  if (a.mode === "off") return null;
  const limits = [
    a.mode === "allocation" && a.minPerTeam > 0 ? `at least ${fmtMoney(a.minPerTeam)}` : null,
    a.mode === "allocation" && a.maxPerTeam > 0 ? `at most ${fmtMoney(a.maxPerTeam)}` : null,
  ].filter(Boolean);
  const how = a.mode === "allocation" ? `each team spreads ${fmtMoney(a.budgetPerTeam)} over other teams' players${limits.length ? `, ${limits.join(" and ")} on each other team` : ""}, and each player's salary rises by what he was given`
    : a.mode === "bid" ? `each team bids new salaries on other teams' players with ${fmtMoney(a.budgetPerTeam)} of raises to spend, and the highest bid above his salary becomes his salary`
    : "the commissioner sets raises on salaries";
  const caps = [a.maxPerPlayer > 0 ? `no team puts more than ${fmtMoney(a.maxPerPlayer)}${a.mode === "bid" ? " over his salary" : ""} on one player` : null, a.raiseCapPct > 0 || a.raiseCapAmount > 0 ? `no raise is more than ${[a.raiseCapPct > 0 ? `${a.raiseCapPct}% of his salary` : null, a.raiseCapAmount > 0 ? fmtMoney(a.raiseCapAmount) : null].filter(Boolean).join(" or ")}` : null].filter(Boolean);
  return `In arbitration each offseason, ${how}${caps.length ? `; ${caps.join(", and ")}` : ""}.`;
}

/** The rules in plain words, as the invite page says them (the In Plain Words panel). */
export function keptPlainWords(settings: unknown, teamCount: number): string[] {
  const c = resolveContracts(settings);
  const live = faAuctionModeOf(settings) === "live";
  return [
    "Every player on a roster is kept from one season to the next until his team cuts him.",
    `A player's first salary is what he went for at the auction. ${keptWaiverWords(settings)}, and a free agent nobody claimed signs for $1.`,
    `Every player floats unless his team locks him. A floating salary rises each winter by ${c.floatSharePct}% of what he out-earned it by, rounded up, and never goes down. A floating player can be cut any time for free.`,
    `A team can lock a player into a contract of 2 to ${c.maxYears} years: a set salary that ${c.staticRaisePct ? `rises ${c.staticRaisePct}% a season` : "never changes"}, however he plays.`,
    `Each team can hold at most ${keptSlotWords(settings, teamCount)} contracts at once. A slot opens when its contract ends or the player is cut or traded, and the team can fill it in the next offseason window.`,
    "Contracts are given right after the startup auction, at the price he went for, and in each offseason window, at the greater of what he earned last season and his salary.",
    `Cutting a locked player costs ${c.cutPenaltyPct}% of his salary for each season left, unless another team claims him.`,
    `${c.tags ? "When a contract ends, his team can tag him (one a team a year) for 1 more season at the average of the top 5 salaries at his position or 120% of his salary, whichever is more, re-sign him with an open slot, or let him go." : "When a contract ends, his team can re-sign him with an open slot or let him go."} A player let go goes into the ${live ? "live" : "blind daily"} Free-Agent Auction, and the winner floats him his first season.`,
    `Rookies cost $0 in the Minors and ${fmtMoney(c.rookieSalary)} their first season up. A player in a Minors spot cannot be locked; once up, he floats like everyone else unless locked.`,
    `A traded player keeps his deal. ${c.retained.enabled ? "The sending team can keep paying part of his salary." : "His whole salary moves with him."}`,
    ...[keptArbitrationWords(settings)].filter((w): w is string => w != null),
  ];
}

/** The two notes under In Plain Words. */
export function keptSetupNotes(settings: unknown, teamCount: number): { title: string; line: string }[] {
  return [
    { title: "One Limit: Contract Slots", line: `Each team holds at most ${keptSlotWords(settings, teamCount)} contracts at once (${keptSlotTotal(settings, teamCount)} in all). There is no limit on how many a team assigns in one offseason, only on how many it holds.` },
    { title: "When Teams Assign Contracts", line: "Right after the startup auction, at the price each player went for. Then in each offseason window, into any slot that has opened, at the greater of what he earned last season and his salary." },
  ];
}

// ── The kept model once the league is made: League Settings and the Rules tab ──────────────────────────────────────────────────

/** The Floating Raise choices: the share of what he out-earns that a floating salary rises by. */
export const KEPT_FLOAT_SHARES = [25, 50, 75, 100] as const;
/** The Yearly Raise choices for a locked contract. */
export const KEPT_STATIC_RAISES = [0, 5, 10, 15, 20] as const;
/** The First Season Up salary choices for a drafted prospect. */
export const KEPT_ROOKIE_SALARIES = [1, 2, 3] as const;
export const keptFloatShareLabel = (pct: number): string => `${pct}% of What He Out-Earns`;
export const keptStaticRaiseLabel = (pct: number): string => (pct ? `+${pct}% a Season` : "Flat, Never Changes");

/** The rules the kept model fixes, as League Settings reads them back (the setup wizard's info rows say the same). */
export const KEPT_FIXED_LINES = {
  whoKept: "Every player, every year. A player stays on his team until it cuts him, trades him, or his contract ends and he is not tagged or re-signed.",
  floating: "A floating salary only ever rises: a bad season leaves it where it was. A floating player is kept one season at a time, so cutting him is free, in season or in the offseason.",
  price: "Right after the startup auction a contract locks at the price he went for. In an offseason window it locks at the greater of what he earned last season and his current salary.",
  rookies: "A drafted prospect costs nothing while he is in a Minors spot, and he cannot be locked there. From his second season up he floats like everyone else, unless his team locks him.",
  trades: "A traded player keeps his deal: a floating player stays floating, and a locked player keeps his salary, raise and years. The slot moves with him.",
} as const;

/**
 * The kept model's rule sentences for the Rules tab, the invite page and the apps: the plain words, then each switch the
 * league turned on (arbitration, cap loans, the retained share), as the classic rules add them.
 */
export function keptRuleSentences(settings: unknown, teamCount: number): string[] {
  const c = resolveContracts(settings);
  // The plain words' one arbitration sentence is left out here: arbitrationRuleSentences says it in full (once).
  const arb = keptArbitrationWords(settings);
  return [
    ...keptPlainWords(settings, teamCount).filter((w) => w !== arb),
    ...arbitrationRuleSentences(c.arbitration, { kept: true }),
    ...(c.capLoans ? [CAP_LOANS_RULE] : []),
    ...(c.retained.enabled ? [retainedRuleLine(c)] : []),
  ];
}
