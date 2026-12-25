/**
 * A contract league's blind daily Free-Agent Auction. Pure: no I/O. The
 * second way to run the yearly Free-Agent Auction, beside the live auction room; the startup auction is always live. The
 * one owner of:
 *
 *   - when the auction is open: from the calendar's Free-Agent Auction date to the day before
 *     Opening Day, sooner once every roster is full or after BLIND_QUIET_DAYS straight days with no nomination;
 *   - who may nominate today (one free agent a team a day, Eastern), and whether a bid is allowed, in plain words;
 *   - ranking the bids on a lot and pricing the award: a bid's value is its salary plus half of it for
 *     each year after the first, the highest value wins, and the winner signs for the years it offered at the lowest
 *     salary whose value beats the second-highest value by the minimum raise, never more than its own bid; a lone bid
 *     pays its own salary; a tie in value goes to the earlier bid; a bid that no longer fits at the award is void, so the
 *     next one wins under the same rule;
 *   - the page a manager reads (blindAuctionPage), which never carries another team's bid, and every sentence it prints.
 *
 * Built on the owners, never beside them: cap room is the cap sheet's (contracts.buildCapSheet), the top bid is the
 * auction's reserve rule (auction.topBidInCapRoom), slots and the years a team may offer are contractMode's
 * (contractSlots, setYearsProblem), the minimum bid and raise are the league's auction settings
 * (auction.resolveAuctionSettings), and the offseason this auction belongs to is the contract calendar's (rolledInto).
 * The server side (tables, writes, the award job) is server/hosted/blindAuction.ts.
 */
import { contractModeOn, contractModelOf, resolveContracts, faAuctionModeOf, type FaAuctionMode } from "./keeperSalaryCap";
import { contractSlots, contractSlotsLine, setYearsProblem, assignYearsDeadlineWords, type ContractSlot } from "./contractMode";
import { buildCapSheet, type ContractTerms, type LedgerEntry, type HostedCapSettings } from "./contracts";
import { resolveAuctionSettings, topBidInCapRoom } from "./auction";
import { rolledInto, type LastRollover } from "./contractOffseason";
import { CONTRACT_CALENDAR_LABELS, type LeagueCalendar } from "./calendar";
import { reserveRosterOf, rowsHeldAgainstLimit } from "./rosterSlots";
import { fieldAt, spreadOf } from "./jsonRead";
import { etDate, etMidnightMs, shiftIsoDay, fmtIsoDay, fmtIsoMonthDay, fmtWhenEt, hoursText, daysBetween } from "./etTime";
import { fmtMoney } from "./money";

// ── The setting and the lead's calls ─────────────────────────────────────────

/** How long bidding on a player stays open after he is nominated. */
export const BLIND_LOT_HOURS = 24;
/** How many free agents a team may nominate in one Eastern day. */
export const BLIND_NOMINATIONS_PER_DAY = 1;
/**
 * The auction ends after this many straight days with no nomination; 0 means it never ends for want of nominations.
 * It was 2 while the auction ran for a few days in March. It now opens Dec 1, where one quiet weekend
 * would have ended it, so it was 0 for a day;
 */
export const BLIND_QUIET_DAYS = 14;
/**
 * What each year after the first adds to a bid's value, as a share of its salary. A bid's value is its
 * salary times (1 + this x (years - 1)): 1 year counts 1x, 2 years 1.5x, 3 years 2x. The salary is the bid's starting
 * salary; the raises a deal may get at later rollovers do not count. The rule sentences say it in words ("half of it").
 */
export const BLIND_EXTRA_YEAR_WEIGHT = 0.5;

/** How many times its salary a bid of this many years is worth: 1, 1.5, 2. */
export const blindYearsFactor = (years: number): number => 1 + BLIND_EXTRA_YEAR_WEIGHT * (Math.max(1, Math.floor(Number(years) || 1)) - 1);
/** A bid's value: its starting salary times its years' factor. The bids on a lot are ranked by it. */
export const blindBidValue = (b: { salary: number; years: number }): number => Math.round(Number(b.salary) * blindYearsFactor(b.years) * 100) / 100;

export interface BlindAuctionSettings {
  /** The league runs its Free-Agent Auction as the blind daily auction (contract mode, and the format not set to Live). */
  on: boolean;
  mode: FaAuctionMode;
  /** The lowest bid, and the lowest salary a winner pays: the league's auction minimum bid. */
  minBid: number;
  /**
   * How much the winner's value must beat the second-highest bid's value by, and the step its salary is rounded up to:
   * the league's bid increment.
   */
  minRaise: number;
  /** The longest deal a bid may offer. */
  maxYears: number;
  /** A league whose contracts all run the same length: the one length every bid offers; null where teams pick. */
  onlyYears: number | null;
  lotMs: number;
  nominationsPerDay: number;
  quietDays: number;
}

export function resolveBlindAuction(settings: unknown): BlindAuctionSettings {
  const auction = resolveAuctionSettings(fieldAt(settings, "draft", "auction"), "live", null);
  const mode = faAuctionModeOf(settings);
  return {
    on: contractModeOn(settings) && mode === "blind", mode, minBid: auction.minBid, minRaise: auction.increment,
    // The every-player-kept model: a Free-Agent Auction winner floats for his first season, so every bid is a 1-year one.
    ...(() => { const c = resolveContracts(settings); return contractModelOf(settings) === "kept" ? { maxYears: 1, onlyYears: 1 } : c.yearsBy === "same" ? { maxYears: c.sameYears, onlyYears: c.sameYears } : { maxYears: c.maxYears, onlyYears: null }; })(),
    lotMs: BLIND_LOT_HOURS * 3_600_000, nominationsPerDay: BLIND_NOMINATIONS_PER_DAY, quietDays: BLIND_QUIET_DAYS,
  };
}

/**
 * The league's settings with its startup auction's minimum bid and bid increment filled in where settings.draft.auction
 * does not carry them (AU4): Schedule Draft saves them there from Nov 22 2026, and a league scheduled before that reads
 * them from its startup auction (`startup`, null where the startup draft was not an auction, which keeps $1). A saved
 * value always wins.
 */
export function withStartupAuctionPrices(settings: unknown, startup: { minBid?: number | null; increment?: number | null } | null): unknown {
  const saved = spreadOf(fieldAt(settings, "draft", "auction"));
  if (!startup || (saved.minBid != null && saved.increment != null)) return settings;
  const fill = { ...(startup.minBid != null ? { minBid: startup.minBid } : {}), ...(startup.increment != null ? { increment: startup.increment } : {}) };
  return { ...spreadOf(settings), draft: { ...spreadOf(fieldAt(settings, "draft")), auction: { ...fill, ...saved } } };
}

/** The league's Free-Agent Auction is the blind daily auction. */
export const blindAuctionOn = (settings: unknown): boolean => resolveBlindAuction(settings).on;

/**
 * "Free-Agent Auction", the calendar's own name for it. Read from calendar.ts (which imports nothing of the contract
 * rules) because this is evaluated when the module loads, and contractMode.ts imports this module for its rule sentences.
 */
export const BLIND_AUCTION_TITLE = CONTRACT_CALENDAR_LABELS.faAuction;

/** The League Calendar's and the offseason phase strip's sentence for the Free-Agent Auction date in a blind daily league. */
export const BLIND_CALENDAR_HELP = "The blind daily Free-Agent Auction opens. Each team can nominate one free agent a day, and every team bids blind with a salary and years.";

/** The same date in a league that holds a live auction: who is up for bid, and the league's deadline to pick each deal's years. */
export const liveCalendarHelp = (assignYearsDays: number): string =>
  `Every player whose deal ran out is up for bid at a live auction. Winners pick the years ${assignYearsDeadlineWords(assignYearsDays)}.`;

/**
 * The Free-Agent Auction date's sentence in one league (the League Calendar, the key dates and the offseason phase
 * strip): the blind daily auction's, or a live auction's with the league's own days to assign years.
 */
export function faAuctionCalendarHelp(settings: unknown): string {
  return faAuctionModeOf(settings) === "blind" ? BLIND_CALENDAR_HELP : liveCalendarHelp(resolveContracts(settings).assignYearsDays);
}

/** The league's choice in the setting's own words: "Blind Daily" or "Live". */
export const faAuctionModeLabel = (settings: unknown): string => FA_AUCTION_SETTING.options.find((o) => o.value === faAuctionModeOf(settings))?.label ?? "";

/** The setting as the Keepers step and League Settings print it (website only). */
export const FA_AUCTION_SETTING = {
  label: BLIND_AUCTION_TITLE,
  options: [{ value: "live", label: "Live" }, { value: "blind", label: "Blind Daily" }] as readonly { value: FaAuctionMode; label: string }[],
  hint: {
    blind: "Blind Daily: each offseason every team can nominate one free agent a day, and teams bid blind with a salary and a number of years. Bidding on a player closes 24 hours after he is nominated, or at the start of Opening Day if that is sooner. The startup auction is always live.",
    live: "Live: each offseason the league holds a live auction for its free agents, as it does at startup, and each winner picks his deal's years after it.",
  } as Record<FaAuctionMode, string>,
} as const;

/**
 * A deal in words. A salary can rise at each rollover (rules v2), so a deal of more than one year names where it
 * starts, never a flat price a year: "1 year at $50", "3 years, starting at $50".
 */
const dealWords = (years: number, salary: number, unit = "$"): string =>
  years === 1 ? `1 year at ${fmtMoney(salary, unit)}` : `${years} years, starting at ${fmtMoney(salary, unit)}`;
const daysWords = (n: number) => (n === 1 ? "1 day" : `${n} straight days`);
const bidsWords = (n: number) => (n === 1 ? "1 bid" : `${n} bids`);
/** What each year after the first adds to a bid's value, in words: "half of it". */
const extraYearWords = (): string => (BLIND_EXTRA_YEAR_WEIGHT === 0.5 ? "half of it" : `${Math.round(BLIND_EXTRA_YEAR_WEIGHT * 100)}% of it`);

/**
 * How a lot is won, in two sentences: the value rule with an example at the league's longest deal ("3 years at $10 is
 * worth $20"), then what the winner pays. A league whose deals are all 1 year has no value to explain.
 */
function blindWinSentences(s: Pick<BlindAuctionSettings, "minRaise" | "maxYears" | "onlyYears">): [string, string] {
  const raise = fmtMoney(s.minRaise);
  // A raise above $1 is also the step the price is rounded up to (blindPrice), so the sentence says so (AU4).
  const stepped = s.minRaise > 1;
  // The last day's lots close at the start of Opening Day, which can be sooner (blindLotClosesAt; AU8).
  const closes = `Bidding on a player closes ${BLIND_LOT_HOURS} hours after he is nominated, or at the start of Opening Day if that is sooner.`;
  if (s.maxYears <= 1 || s.onlyYears != null) return [`${closes} The highest bid wins.`, `The winner pays the second-highest bid plus ${raise}${stepped ? `, rounded up to a multiple of ${raise}` : ""}, never more than its own bid. A lone bid pays its own salary, and a tie goes to the earlier bid.`];
  const example = { salary: 10, years: s.maxYears };
  return [
    `${closes} The highest bid value wins. A bid's value is its salary, plus ${extraYearWords()} for each year after the first: ${example.years} years at ${fmtMoney(example.salary)} is worth ${fmtMoney(blindBidValue(example))}.`,
    `The winner signs for the years it offered, at the lowest salary${stepped ? `, a multiple of ${raise},` : ""} whose value beats the second-highest bid's value by at least ${raise}, never more than its own bid. A lone bid pays its own salary, and a tie in value goes to the earlier bid.`,
  ];
}

/** The rule sentences the Rules tab prints for the Free-Agent Auction (contractRuleSentences adds them). */
export function freeAgentAuctionRuleSentences(settings: unknown): string[] {
  const s = resolveBlindAuction(settings);
  if (s.mode === "live") return ["The Free-Agent Auction each offseason is a live auction, like the startup auction."];
  const min = fmtMoney(s.minBid);
  return [
    "The Free-Agent Auction each offseason is a blind daily auction. The startup auction is live.",
    `Each team can nominate ${s.nominationsPerDay === 1 ? "one free agent" : `${s.nominationsPerDay} free agents`} a day and must bid on him. Every other team can then bid blind: ${s.onlyYears != null ? `a salary for a ${s.onlyYears}-year contract` : `a salary and ${s.maxYears === 1 ? "1 year" : `1 to ${s.maxYears} years`}`}. No team sees another team's bid.`,
    ...blindWinSentences(s),
    "A bid can be changed or withdrawn until bidding closes. The nominating team can change its bid but cannot withdraw it.",
    "No bid can be more than the team could pay under the cap, and a deal longer than 1 year needs an open contract slot. Both are checked again when the player is awarded: a bid that no longer fits is void, so the next bid wins.",
    `The auction opens on the Free-Agent Auction date and ends the day before Opening Day, sooner once every roster is full${s.quietDays > 0 ? ` or after ${daysWords(s.quietDays)} with no nomination` : ""}. Anyone not signed is then a free agent at the ${min} minimum.`,
  ];
}

// ── When the auction is open ─────────────────────────────────────────────────

export type BlindWindowState = "before" | "open" | "ended";

export interface BlindWindow {
  state: BlindWindowState;
  /** The season this auction signs players for. */
  season: number;
  /** The day nominations open (the calendar's Free-Agent Auction date). */
  opensOn: string;
  /** The last day a player can be nominated: the day before Opening Day. */
  lastDay: string;
  /** Opening Day: bidding on every lot is over when it starts. */
  openingDay: string;
  /** Why it ended: the season started, every roster is full, or no nomination for the quiet days. */
  endedBy: "season" | "rosters_full" | "quiet" | null;
  /** The sentence over the page. */
  line: string;
}

/**
 * The auction's window today. A league that has not rolled over yet is in its startup season (the startup auction is
 * live), so its first blind auction is next offseason's. `nominationDays`: the Eastern days this season's auction has a
 * nomination on. Derived every time, never stored: once it ends by the quiet rule nobody can nominate, so it stays ended.
 */
export function blindAuctionWindow(p: {
  cal: Required<LeagueCalendar>; next: Required<LeagueCalendar>; season: number; last: LastRollover | null; today: string;
  rostersFull: boolean; nominationDays: readonly string[]; settings: Pick<BlindAuctionSettings, "minBid" | "quietDays" | "nominationsPerDay">;
}): BlindWindow {
  const perDay = p.settings.nominationsPerDay === 1 ? "one free agent" : `${p.settings.nominationsPerDay} free agents`;
  const after = `Anyone not signed is a free agent at the ${fmtMoney(p.settings.minBid)} minimum.`;
  if (!rolledInto(p.last, p.season)) {
    return {
      state: "before", season: p.season + 1, opensOn: p.next.faAuction, lastDay: shiftIsoDay(p.next.openingDay, -1), openingDay: p.next.openingDay, endedBy: null,
      line: `The first blind daily ${BLIND_AUCTION_TITLE} opens on ${fmtIsoDay(p.next.faAuction, true)}, after the rollover. The startup auction is live.`,
    };
  }
  const base = { season: p.season, opensOn: p.cal.faAuction, lastDay: shiftIsoDay(p.cal.openingDay, -1), openingDay: p.cal.openingDay };
  if (p.today < base.opensOn) {
    return { ...base, state: "before", endedBy: null, line: `The ${BLIND_AUCTION_TITLE} opens on ${fmtIsoMonthDay(base.opensOn)}. From then each team can nominate ${perDay} a day.` };
  }
  if (p.today > base.lastDay) {
    return { ...base, state: "ended", endedBy: "season", line: `The ${p.season} ${BLIND_AUCTION_TITLE} ended when the season started. The next one opens on ${fmtIsoDay(p.next.faAuction, true)}.` };
  }
  if (p.rostersFull) return { ...base, state: "ended", endedBy: "rosters_full", line: `Every roster is full, so the ${BLIND_AUCTION_TITLE} is over. ${after}` };
  const days = p.nominationDays.filter((d) => d >= base.opensOn && d <= p.today).sort();
  // The day before it opened stands in for "the last nomination" until there is one, so two empty days end it too.
  const lastActive = days.length ? days[days.length - 1] : shiftIsoDay(base.opensOn, -1);
  if (p.settings.quietDays > 0 && daysBetween(lastActive, p.today) > p.settings.quietDays) {
    return { ...base, state: "ended", endedBy: "quiet", line: `The ${BLIND_AUCTION_TITLE} ended after ${daysWords(p.settings.quietDays)} with no nomination. ${after}` };
  }
  return {
    ...base, state: "open", endedBy: null,
    line: `The ${BLIND_AUCTION_TITLE} is open. The last day to nominate is ${fmtIsoMonthDay(base.lastDay)}. It ends sooner once every roster is full${p.settings.quietDays > 0 ? `, or after ${daysWords(p.settings.quietDays)} with no nomination` : ""}.`,
  };
}

/** When bidding on a lot closes: the lot's hours after the nomination, and never past the start of Opening Day. */
export function blindLotClosesAt(nominatedAtMs: number, openingDay: string, lotMs: number): number {
  return Math.min(nominatedAtMs + lotMs, etMidnightMs(openingDay));
}

// ── A team's room to bid ─────────────────────────────────────────────────────

export interface BlindTeamBooks {
  franchiseId: string;
  /** Cap room this season, from the cap sheet. */
  room: number;
  /** Open roster spots (reserve spots do not count, as the Front Office counts them). */
  openSpots: number;
  /** The most it could bid on one player: its room less the minimum bid for each other open roster spot. */
  topBid: number;
  /** Its contract slots this season, longest first. */
  slots: ContractSlot[];
}

/** Every team's room to bid, from the books' owners. */
export function blindTeamBooks(p: {
  settings: unknown; season: number; cap: HostedCapSettings; contracts: ContractTerms[]; ledger: LedgerEntry[];
  rosters: readonly { franchiseId: string; slot?: string | null }[]; franchiseIds: readonly string[]; rosterLimit: number;
}): Map<string, BlindTeamBooks> {
  const s = resolveBlindAuction(p.settings);
  const out = new Map<string, BlindTeamBooks>();
  for (const franchiseId of p.franchiseIds) {
    const room = buildCapSheet(franchiseId, p.contracts, p.ledger, p.cap, p.season).room;
    const filled = rowsHeldAgainstLimit(p.rosters.filter((r) => r.franchiseId === franchiseId).map((r) => ({ slot: r.slot ?? null })), reserveRosterOf(p.settings)).length;
    out.set(franchiseId, {
      franchiseId, room, openSpots: Math.max(0, p.rosterLimit - filled), topBid: topBidInCapRoom(s.minBid, filled, p.rosterLimit, room),
      slots: contractSlots(p.settings, p.franchiseIds.length, p.contracts, franchiseId, p.season),
    });
  }
  return out;
}

/** Every team's active roster is full: nobody could sign another player. */
export const blindRostersFull = (books: ReadonlyMap<string, BlindTeamBooks>): boolean => books.size > 0 && Array.from(books.values()).every((b) => b.openSpots <= 0);

/** The deal lengths a team may offer now: 1 always, and each longer length it has a slot for (contractMode.setYearsProblem). */
export const blindYearChoices = (slots: readonly ContractSlot[], maxYears: number, onlyYears: number | null = null): number[] =>
  onlyYears != null ? [onlyYears] : Array.from({ length: Math.max(1, maxYears) }, (_, i) => i + 1).filter((y) => !setYearsProblem(slots, y, maxYears));

// ── Whether a bid is allowed ─────────────────────────────────────────────────

export const BLIND_NO_TEAM = "You have no team in this league.";
export const BLIND_ROSTER_FULL = "Your roster is full. Open a roster spot before you bid.";
export const BLIND_BIDDING_CLOSED = "Bidding on him has closed.";
export const BLIND_NOT_READY = "The Free-Agent Auction is not open yet.";
export const BLIND_NOT_BLIND = "This league runs its Free-Agent Auction live, in the auction room.";
export const BLIND_NO_CONTRACTS = "This league does not sign contracts, so it has no Free-Agent Auction.";
export const BLIND_NOMINATOR_KEEPS = "Your team nominated him, so its bid stays in. You can change it until bidding closes.";
export const BLIND_NO_BID = "Your team has no bid on him.";
export const BLIND_LOT_GONE = "That player is not up for bid.";

/** Why this team cannot bid on anyone now, whatever the bid: a full roster, or no cap room for the lowest bid. Null when it can. */
export function blindTeamProblem(books: BlindTeamBooks | null | undefined, s: Pick<BlindAuctionSettings, "minBid">, unit = "$"): string | null {
  if (!books) return BLIND_NO_TEAM;
  if (books.openSpots <= 0) return BLIND_ROSTER_FULL;
  if (books.topBid < s.minBid) return `Your team has no cap room for another player at the ${fmtMoney(s.minBid, unit)} minimum bid.`;
  return null;
}

export interface BlindBidAsk { salary: number; years: number }

/**
 * Why a team cannot place this bid, or null. The one check for a new bid, a changed bid and the award: a whole-dollar
 * salary from the minimum bid up to the team's top bid, an open roster spot, and years it has a contract slot for.
 */
export function blindBidProblem(ask: BlindBidAsk, books: BlindTeamBooks | null | undefined, s: Pick<BlindAuctionSettings, "minBid" | "maxYears"> & { onlyYears?: number | null }, unit = "$"): string | null {
  const team = blindTeamProblem(books, s, unit);
  if (team) return team;
  const salary = Number(ask.salary);
  if (!Number.isInteger(salary) || salary < s.minBid) return `Bid a whole dollar salary of at least ${fmtMoney(s.minBid, unit)}.`;
  if (salary > books!.topBid) return `That bid is more than your team can pay under the cap. Your top bid is ${fmtMoney(books!.topBid, unit)}: your cap room less ${fmtMoney(s.minBid, unit)} for each of your other open roster spots.`;
  if (s.onlyYears != null) return Number(ask.years) === s.onlyYears ? null : `Every contract in this league runs ${s.onlyYears === 1 ? "1 year" : `${s.onlyYears} years`}.`;
  return setYearsProblem(books!.slots, Number(ask.years), s.maxYears);
}

/**
 * Why this team cannot nominate this player now, or null. The nominating team must also bid, so the server runs
 * blindBidProblem on its bid next. `player.poolMessage` is the player pool's own refusal when he is outside it.
 */
export function blindNominationProblem(p: {
  window: BlindWindow; nominatedToday: number; settings: Pick<BlindAuctionSettings, "nominationsPerDay">;
  player: { name: string; rostered: boolean; poolMessage: string | null; onLot: boolean; /** He is prospect-eligible in a league whose auctions leave prospects out (rule 8). */ prospect?: boolean };
}): string | null {
  if (p.window.state !== "open") return p.window.line;
  if (p.nominatedToday >= p.settings.nominationsPerDay) return blindNominatedTodayLine(p.settings.nominationsPerDay);
  if (p.player.onLot) return `${p.player.name} is already up for bid.`;
  if (p.player.rostered) return `${p.player.name} is on a roster in this league, so he is not a free agent.`;
  if (p.player.prospect) return blindProspectLine(p.player.name);
  if (p.player.poolMessage) return p.player.poolMessage;
  return null;
}

/** Rule 8: the auctions are for players who are not prospect-eligible; a prospect is drafted. */
export const blindProspectLine = (name: string): string =>
  `${name} is prospect-eligible, so he cannot be nominated. Prospects are drafted in the league's snake draft for prospects, not bid on at the Free-Agent Auction.`;

export const blindNominatedTodayLine = (perDay: number): string =>
  `Your team has made its ${perDay === 1 ? "nomination" : `${perDay} nominations`} for today. Each team can nominate ${perDay === 1 ? "one free agent" : `${perDay} free agents`} a day, and the day turns over at midnight Eastern.`;

// ── Ranking the bids and pricing the award ───────────────────────────────────

export interface BlindBid {
  franchiseId: string;
  salary: number;
  years: number;
  /** When this bid's value was set (ms): a tie in value goes to the earlier. A change to its salary or years moves it. */
  atMs: number;
}

/** The bids best first: the highest value (blindBidValue), then the earlier bid at that value (then the team id, so the order is fixed). */
export function rankBlindBids<B extends BlindBid>(bids: readonly B[]): B[] {
  return [...bids].sort((a, b) => blindBidValue(b) - blindBidValue(a) || a.atMs - b.atMs || a.franchiseId.localeCompare(b.franchiseId));
}

/**
 * The winner's salary, for the years it offered: the lowest salary, rounded up to the league's increment (the minimum
 * raise), whose value at those years beats the second-highest bid's value by at least the minimum raise. Never above
 * its own bid's salary, never below the minimum bid. A lone bid (`runnerUp` null) pays its own salary.
 *
 *   $13 for 3 years (worth $26) over $25 for 1 year (worth $25): ceil((25 + 1) / 2) = $13.
 *   $25 for 1 year over $10 for 3 years (worth $20): (20 + 1) / 1 = $21.
 */
export function blindPrice(winner: BlindBidAsk, runnerUp: BlindBidAsk | null, s: Pick<BlindAuctionSettings, "minBid" | "minRaise">): number {
  const own = Number(winner.salary);
  if (runnerUp == null) return own;
  const step = s.minRaise > 0 ? s.minRaise : 1;
  const needed = (blindBidValue(runnerUp) + s.minRaise) / blindYearsFactor(winner.years);
  // The small allowance keeps a salary that is exactly enough (13.000000001 from float division) from rounding a step up.
  const salary = Math.ceil(needed / step - 1e-9) * step;
  return Math.round(Math.min(own, Math.max(s.minBid, salary)) * 100) / 100;
}

export interface BlindAward<B extends BlindBid> {
  /** The winning bid, or null when no bid is valid (he stays a free agent). */
  winner: B | null;
  /** The salary the winner signs him at. */
  price: number | null;
  /** The bids that no longer fit, each with why. They neither win nor set the price. */
  voided: { bid: B; why: string }[];
  /** The valid bids, best first (the winner leads). */
  ranked: B[];
  /** Every bid on the lot, valid or void. */
  bids: number;
}

/**
 * Award a lot. Every bid is checked again (`problem`: why it no longer fits, or null); a bid that does not fit is void,
 * so it neither wins nor sets the price. The valid bid with the highest value wins at blindPrice over the next valid one.
 */
export function awardBlindLot<B extends BlindBid>(bids: readonly B[], problem: (bid: B) => string | null, s: Pick<BlindAuctionSettings, "minBid" | "minRaise">): BlindAward<B> {
  const voided: { bid: B; why: string }[] = [];
  const valid: B[] = [];
  for (const bid of rankBlindBids(bids)) {
    const why = problem(bid);
    if (why) voided.push({ bid, why }); else valid.push(bid);
  }
  const winner = valid[0] ?? null;
  return { winner, price: winner ? blindPrice(winner, valid[1] ?? null, s) : null, voided, ranked: valid, bids: bids.length };
}

// ── Words ────────────────────────────────────────────────────────────────────

/** How long bidding has left: "23 hr 10 min left", "5 hours left", "12 minutes left", or "Bidding closed". */
export function blindTimeLeft(closesAtMs: number, nowMs: number): string {
  const min = Math.ceil((closesAtMs - nowMs) / 60_000);
  if (min <= 0) return "Bidding closed";
  if (min < 60) return min === 1 ? "1 minute left" : `${min} minutes left`;
  const h = Math.floor(min / 60), m = min % 60;
  return m === 0 ? `${hoursText(h)} left` : `${h} hr ${m} min left`;
}

/** The auction's day, counted from the day it opened (that day is Day 1); null before it opens or without a day. */
export function blindAuctionDay(from: string | null | undefined, today: string): number | null {
  if (!from) return null;
  const n = daysBetween(from, today);
  return Number.isFinite(n) && n >= 0 ? n + 1 : null;
}

const WHEN: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
/** "Mar 21, 3:15 PM ET" */
export const blindWhen = (ms: number): string => fmtWhenEt(ms, WHEN);

/** A bid in words: "3 years, starting at $50". */
export const blindBidLine = (b: BlindBidAsk, unit = "$"): string => dealWords(b.years, b.salary, unit);

/** The league chat lines. */
export const blindNominatedChat = (p: { team: string; player: string; closesAtMs: number }): string =>
  `${p.team} nominated ${p.player} for the ${BLIND_AUCTION_TITLE}. Blind bids close ${blindWhen(p.closesAtMs)}.`;
export const blindAwardChat = (p: { team: string; player: string; years: number; price: number; bids: number }, unit = "$"): string =>
  `${p.team} won ${p.player} in the ${BLIND_AUCTION_TITLE}: ${dealWords(p.years, p.price, unit)} (${bidsWords(p.bids)}).`;
export const blindUnsoldChat = (p: { player: string }): string => `${p.player} drew no valid bid in the ${BLIND_AUCTION_TITLE} and stays a free agent.`;

/** The league log's actions and their sentences (shared/hosted/auditText.ts prints them). */
export const BLIND_LOG_ACTIONS = ["blind_lot_nominated", "blind_lot_awarded", "blind_lot_unsold"] as const;
export type BlindLogAction = (typeof BLIND_LOG_ACTIONS)[number];
export function blindAuctionLogText(action: BlindLogAction, p: { team?: string | null; name?: string | null; years?: number | null; salary?: number | null; bids?: number | null }): string {
  const who = p.team ?? "A team", name = p.name ?? "a player";
  if (action === "blind_lot_nominated") return `${who} nominated ${name} for the ${BLIND_AUCTION_TITLE}`;
  if (action === "blind_lot_awarded") return `${who} won ${name} in the ${BLIND_AUCTION_TITLE} for ${dealWords(Number(p.years) || 1, p.salary ?? 0)}`;
  return `${name} drew no valid bid in the ${BLIND_AUCTION_TITLE}`;
}

export const BLIND_HELP = {
  nominate: "Pick a free agent and enter your bid. Your team must bid on the player it nominates, and that bid cannot be withdrawn.",
  bid: `Your bid is a starting salary and a number of years. No other team sees it. The highest bid value wins: its salary, plus ${extraYearWords()} for each year after the first. If you win, his salary is just enough to beat the next bid's value by the minimum raise, never more than your bid.`,
  openEmpty: "No player is up for bid.",
  closedEmpty: "No player has been awarded yet.",
  closing: "Bidding is closed. The award posts within a few minutes.",
  teams: "Spots is a team's open roster spots. Top Bid is its cap room less the minimum bid for each of its other open spots.",
  noTeam: "You have no team in this league, so you cannot nominate or bid.",
  search: "Type at least two letters of a free agent's name.",
  noMatch: "No free agent matches that name.",
  blind: "Bids are blind. Each team sees only its own, and the page shows no count of bids until a player is awarded.",
} as const;

// ── The page a manager reads ─────────────────────────────────────────────────

export type BlindLotStatus = "open" | "awarded" | "unsold";
export type BlindBidResult = "won" | "lost" | "void";

/** A lot as stored. */
export interface BlindLotFacts {
  id: string;
  playerId: string;
  nominatedBy: string;
  /** The Eastern day he was nominated on. */
  nominatedOn: string;
  nominatedAtMs: number;
  closesAtMs: number;
  status: BlindLotStatus;
  winnerFranchiseId: string | null;
  price: number | null;
  years: number | null;
  bidCount: number | null;
  awardedAtMs: number | null;
}

/** A bid as stored, with how it came out once its lot closed. */
export interface BlindBidFacts extends BlindBid { lotId: string; result: BlindBidResult | null; voidReason: string | null }

export interface BlindPlayerFacts { name: string; positions: string[]; mlbTeam: string | null; age: number | null }

/** Everything the page is built from. `bids` should hold only the viewer's own; the page drops any other team's anyway. */
export interface BlindBooks {
  settings: unknown;
  unit: string;
  nowMs: number;
  /** The Eastern day at `nowMs`. */
  today: string;
  window: BlindWindow;
  teams: { franchiseId: string; name: string; abbr: string }[];
  books: Map<string, BlindTeamBooks>;
  lots: BlindLotFacts[];
  bids: BlindBidFacts[];
  players: Map<string, BlindPlayerFacts>;
}

export interface BlindTeamRef { franchiseId: string; name: string; abbr: string; mine: boolean }
export interface BlindPlayerLine extends BlindPlayerFacts { playerId: string }

export interface BlindMyBid {
  salary: number; years: number; /** "3 years, starting at $50" */ line: string;
  /** What the bid is worth when the lot is won (blindBidValue): its salary plus half of it for each year after the first. */
  value: number;
  canWithdraw: boolean; /** Why it cannot be withdrawn, when it cannot. */ keepWhy: string | null;
}

export interface BlindOpenLot extends BlindPlayerLine {
  lotId: string;
  nominatedBy: BlindTeamRef;
  closesAt: string;
  /** "Mar 21, 3:15 PM ET" */
  closesText: string;
  /** "23 hr 10 min left", or "Bidding closed" while the award is on its way. */
  timeLeft: string;
  /** Bidding is still open. */
  biddable: boolean;
  /** Only the viewer's own bid. Another team's bid, salary or years is never here. */
  myBid: BlindMyBid | null;
}

export interface BlindClosedLot extends BlindPlayerLine {
  lotId: string;
  /** "Mar 21" */
  closedText: string;
  winner: BlindTeamRef | null;
  /** The salary the winner signs him at, and for how many years; null when nobody won. */
  price: number | null;
  years: number | null;
  bids: number;
  /** "3 bids" */
  bidsText: string;
  /** "T2 won him for 3 years, starting at $11.", or that no bid was valid. */
  line: string;
  /** How the viewer's own bid came out, in a sentence; null when he had none. */
  myLine: string | null;
}

export interface BlindMe {
  franchiseId: string;
  name: string;
  room: number;
  openSpots: number;
  topBid: number;
  slots: ContractSlot[];
  /** "3-Year Deals: 2 of 3 left · ..." */
  slotsLine: string;
  /** The deal lengths this team may offer now. */
  yearChoices: number[];
  /** Why this team cannot bid on anyone now (a full roster, no cap room); null when it can. */
  bidWhy: string | null;
  canNominate: boolean;
  /** Why it cannot nominate now; null when it can. */
  nominateWhy: string | null;
  /** The players this team nominated today. */
  nominatedToday: { lotId: string; playerId: string; name: string }[];
}

export interface BlindTeamLine extends BlindTeamRef { room: number; openSpots: number; topBid: number }

export interface BlindAuctionPage {
  /** The league runs the blind daily auction. False: show `line` and nothing else. */
  on: boolean;
  /** The auction's tables are in place. False: show `line` and nothing else. */
  ready: boolean;
  title: string;
  season: number;
  unit: string;
  state: BlindWindowState;
  /** The sentence over the page. */
  line: string;
  minBid: number;
  minRaise: number;
  maxYears: number;
  /** The viewer's team, or null for a member with no team. */
  me: BlindMe | null;
  /** Players up for bid, soonest close first. */
  open: BlindOpenLot[];
  /** Lots that closed this auction, latest first. */
  closed: BlindClosedLot[];
  /** Every team's room to bid, the most room first. */
  teams: BlindTeamLine[];
  rules: string[];
  help: typeof BLIND_HELP;
}

/** The page for a league that has no blind auction to show (not a contract league, a live auction, or no tables yet). */
export function blindAuctionOff(season: number, line: string, opts: { on?: boolean } = {}): BlindAuctionPage {
  return { on: !!opts.on, ready: false, title: BLIND_AUCTION_TITLE, season, unit: "$", state: "before", line, minBid: 1, minRaise: 1, maxYears: 1, me: null, open: [], closed: [], teams: [], rules: [], help: BLIND_HELP };
}

const NO_PLAYER: BlindPlayerFacts = { name: "", positions: [], mlbTeam: null, age: null };

/** How the viewer's own bid on a closed lot came out. */
function myClosedLine(bid: BlindBidFacts, lot: BlindLotFacts, unit: string): string {
  const mine = blindBidLine(bid, unit);
  if (bid.result === "won") return `Your bid of ${mine} won. ${bid.years === 1 ? "You pay" : "His salary starts at"} ${fmtMoney(lot.price ?? bid.salary, unit)}.`;
  if (bid.result === "void") return `Your bid of ${mine} was void. ${bid.voidReason ?? "It no longer fit when he was awarded."}`;
  return `Your bid of ${mine} did not win.`;
}

/**
 * The Free-Agent Auction page for one viewer. Blind on purpose: the only bids in it are the viewer's own team's, and an
 * open lot carries no count of bids. A closed lot shows the winner, the price, the years and how many bids there were.
 */
export function blindAuctionPage(x: BlindBooks, viewer: { franchiseId: string | null }): BlindAuctionPage {
  const s = resolveBlindAuction(x.settings);
  const mineId = viewer.franchiseId && x.teams.some((t) => t.franchiseId === viewer.franchiseId) ? viewer.franchiseId : null;
  const ref = (franchiseId: string | null): BlindTeamRef | null => {
    const t = x.teams.find((y) => y.franchiseId === franchiseId);
    return t ? { franchiseId: t.franchiseId, name: t.name, abbr: t.abbr, mine: t.franchiseId === mineId } : null;
  };
  const player = (playerId: string): BlindPlayerLine => { const f = x.players.get(playerId) ?? NO_PLAYER; return { playerId, name: f.name || playerId, positions: f.positions, mlbTeam: f.mlbTeam, age: f.age }; };
  // Only the viewer's own bids, by lot.
  const myBids = new Map(x.bids.filter((b) => mineId != null && b.franchiseId === mineId).map((b) => [b.lotId, b] as [string, BlindBidFacts]));

  const open: BlindOpenLot[] = x.lots.filter((l) => l.status === "open").sort((a, b) => a.closesAtMs - b.closesAtMs || a.nominatedAtMs - b.nominatedAtMs).map((l) => {
    const bid = myBids.get(l.id);
    const nominator = l.nominatedBy === mineId;
    return {
      ...player(l.playerId), lotId: l.id, nominatedBy: ref(l.nominatedBy) ?? { franchiseId: l.nominatedBy, name: "A team", abbr: "", mine: false },
      closesAt: new Date(l.closesAtMs).toISOString(), closesText: blindWhen(l.closesAtMs), timeLeft: blindTimeLeft(l.closesAtMs, x.nowMs), biddable: x.nowMs < l.closesAtMs,
      myBid: bid ? { salary: bid.salary, years: bid.years, line: blindBidLine(bid, x.unit), value: blindBidValue(bid), canWithdraw: !nominator, keepWhy: nominator ? BLIND_NOMINATOR_KEEPS : null } : null,
    };
  });

  const closed: BlindClosedLot[] = x.lots.filter((l) => l.status !== "open").sort((a, b) => (b.awardedAtMs ?? b.closesAtMs) - (a.awardedAtMs ?? a.closesAtMs)).map((l) => {
    const winner = l.status === "awarded" ? ref(l.winnerFranchiseId) : null;
    const bid = myBids.get(l.id);
    const bids = Number(l.bidCount) || 0;
    return {
      ...player(l.playerId), lotId: l.id, closedText: fmtIsoMonthDay(etDate(l.closesAtMs)), winner,
      price: winner ? l.price : null, years: winner ? l.years : null, bids, bidsText: bidsWords(bids),
      line: winner && l.price != null && l.years != null ? `${winner.name} won him for ${dealWords(l.years, l.price, x.unit)}.` : "No valid bid. He stays a free agent.",
      myLine: bid ? myClosedLine(bid, l, x.unit) : null,
    };
  });

  const books = mineId ? x.books.get(mineId) ?? null : null;
  const team = x.teams.find((t) => t.franchiseId === mineId);
  let me: BlindMe | null = null;
  if (books && team) {
    const nominatedToday = x.lots.filter((l) => l.nominatedBy === mineId && l.nominatedOn === x.today);
    const bidWhy = blindTeamProblem(books, s, x.unit);
    const nominateWhy = x.window.state !== "open" ? x.window.line : nominatedToday.length >= s.nominationsPerDay ? blindNominatedTodayLine(s.nominationsPerDay) : bidWhy;
    me = {
      franchiseId: team.franchiseId, name: team.name, room: books.room, openSpots: books.openSpots, topBid: books.topBid, slots: books.slots, slotsLine: contractSlotsLine(books.slots),
      yearChoices: blindYearChoices(books.slots, s.maxYears, s.onlyYears), bidWhy, canNominate: nominateWhy == null, nominateWhy,
      nominatedToday: nominatedToday.map((l) => ({ lotId: l.id, playerId: l.playerId, name: player(l.playerId).name })),
    };
  }

  const teams: BlindTeamLine[] = x.teams.map((t) => { const b = x.books.get(t.franchiseId); return { ...ref(t.franchiseId)!, room: b?.room ?? 0, openSpots: b?.openSpots ?? 0, topBid: b?.topBid ?? 0 }; })
    .sort((a, b) => b.room - a.room || a.name.localeCompare(b.name));

  return {
    on: true, ready: true, title: BLIND_AUCTION_TITLE, season: x.window.season, unit: x.unit, state: x.window.state, line: x.window.line,
    minBid: s.minBid, minRaise: s.minRaise, maxYears: s.maxYears, me, open, closed, teams, rules: freeAgentAuctionRuleSentences(x.settings), help: BLIND_HELP,
  };
}

// ── The results, grouped ─────────────────────────────────────────────────────

/** Closed lots under one heading: how many signed, and their first-year salaries added up. */
export interface BlindLotGroup { key: string; team: BlindTeamRef | null; lots: BlindClosedLot[]; signed: number; spent: number }

function lotGroups(closed: readonly BlindClosedLot[], keyOf: (lot: BlindClosedLot) => string): BlindLotGroup[] {
  const by = new Map<string, BlindClosedLot[]>();
  for (const lot of closed) { const k = keyOf(lot); const has = by.get(k); if (has) has.push(lot); else by.set(k, [lot]); }
  return Array.from(by, ([key, list]) => {
    const lots = [...list].sort((a, b) => (b.price ?? -1) - (a.price ?? -1) || a.name.localeCompare(b.name));
    const won = lots.filter((l) => l.price != null);
    return { key, team: lots[0].winner, lots, signed: won.length, spent: Math.round(won.reduce((s, l) => s + l.price!, 0) * 100) / 100 };
  });
}
/** The results by the day each lot closed, in the order the page lists them (the latest day first), the highest salary first in a day. */
export const blindLotsByDay = (closed: readonly BlindClosedLot[]): BlindLotGroup[] => lotGroups(closed, (l) => l.closedText);
/** Every result in one group: what the whole auction has signed so far. */
export const blindLotsTotal = (closed: readonly BlindClosedLot[]): Pick<BlindLotGroup, "signed" | "spent"> => lotGroups(closed, () => "all")[0] ?? { signed: 0, spent: 0 };
/** The players each team won, the team that spent the most first. A lot nobody won is in no group. */
export const blindLotsByTeam = (closed: readonly BlindClosedLot[]): BlindLotGroup[] =>
  lotGroups(closed.filter((l) => l.winner), (l) => l.winner!.franchiseId).sort((a, b) => b.spent - a.spent || b.signed - a.signed || a.team!.name.localeCompare(b.team!.name));

/** Where a nomination's salary box starts: the player's projected price, kept between the least bid and this team's top bid. */
export const blindStartingBid = (price: number | null | undefined, minBid: number, topBid: number): number => Math.max(minBid, Math.min(Math.max(minBid, Math.floor(topBid)), Math.round(price ?? minBid)));
