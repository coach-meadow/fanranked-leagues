/**
 * Auction draft math (dynasty build plan 4.1). Pure and shared by the engine
 * and the room: settings with Fantrax-style defaults, each team's biggest
 * legal bid, how a lot is settled under each kind of bidding, and whose turn it is to nominate.
 */
import { wholeNumberProblem } from "./wholeNumber";
import { clockText } from "./funDraftClock";
import { fmtMoney } from "./money";

export interface AuctionSettings {
  /** Dollars every team starts with. */
  budget: number;
  /** Lowest opening bid; also what every unfilled spot must be able to pay. */
  minBid: number;
  /** Bids move in this step. */
  increment: number;
  /** Time the nominator has to put a player up. */
  nominationClockSeconds: number;
  /** Time a lot runs once a player is put up. */
  bidClockSeconds: number;
  /**
   * A price change with less than this left puts the clock back up to this many seconds; with more left the clock runs
   * on. Never more than the bid clock, which is the old reset on every price change.
   */
  bidTopUpSeconds: number;
  /** How bids work (AUCTION_BIDDING). */
  bidding: AuctionBidding;
}

/**
 * How an auction's bids work. Open: a live room's bidding, where every bid is the price
 * and the highest bid wins at what it bid ("if I bid 45 and someone bids 50, that player goes for 50"). Proxy: each bid
 * is a hidden most, and the winner pays one step over the next-best most. Sealed: bids are hidden until the
 * clock ends and the highest pays its own bid.
 */
export type AuctionBidding = "open" | "proxy" | "sealed";
export const AUCTION_BIDDING: readonly AuctionBidding[] = ["open", "proxy", "sealed"];
/** The bidding an auction runs when none is chosen. */
export const STANDARD_AUCTION_BIDDING: AuctionBidding = "open";
/** A stored or sent bidding choice, the standard when it is none of them. */
export const auctionBiddingOf = (v: unknown): AuctionBidding => (AUCTION_BIDDING.includes(v as AuctionBidding) ? (v as AuctionBidding) : STANDARD_AUCTION_BIDDING);
/** Each bidding's name and what it means, for the setup wizard, Schedule the Draft and the rules. */
export const AUCTION_BIDDING_CHOICES: readonly { value: AuctionBidding; label: string; desc: string }[] = [
  { value: "open", label: "Open", desc: "Like a live room: every bid is the price, and the highest bid wins at what it bid." },
  { value: "proxy", label: "Proxy", desc: "Each bid is your hidden most. The winner pays one step over the next-best bid." },
  { value: "sealed", label: "Sealed", desc: "Bids are hidden until the clock ends. The highest bid wins and pays what it bid." },
];

/**
 * The classic auction budget per team, $260: a league's auction when none is set, and a new league's start up to
 * LARGE_LEAGUE_AUCTION.teamsOver teams (shared/hosted/setup.ts, which imports this module, so the constant lives here).
 */
export const STANDARD_AUCTION_BUDGET = 260;

/**
 * A MiLB auction's budget per team when none is set: its own $50, separate from the MLB auction's
 * budget, so nothing spent in the MLB auction counts against it.
 */
export const MILB_AUCTION_BUDGET = 50;

/** An auction whose budget cannot pay the minimum bid for every spot, worded for the form; null when it can. */
export function auctionBudgetProblem(budget: number, minBid: number, spots: number): string | null {
  return Number(budget) >= Number(minBid) * Number(spots) ? null : `The auction budget must cover the minimum bid for every spot: at least ${fmtMoney(Number(minBid) * Number(spots))} for ${spots} spots at ${fmtMoney(minBid)}.`;
}

/**
 * The clocks an auction starts with when none are set, in seconds: a live auction gives 45 seconds to nominate and
 * 30 to outbid, a slow one 8 hours to nominate and 1 hour to outbid.
 */
export const AUCTION_CLOCKS = {
  live: { nominationClockSeconds: 45, bidClockSeconds: 30 },
  slow: { nominationClockSeconds: 8 * 3600, bidClockSeconds: 3600 },
} as const;
/** The shortest a nomination or bid clock may run, in seconds. */
export const AUCTION_CLOCK_MIN_SECONDS = 15;
/**
 * An auction's bid top-up when none is set, in seconds: in a live auction a bid with under 10 seconds
 * left puts the clock back to 10, in a slow one a bid with under a minute left puts it back to a minute, so a
 * last-second bid always leaves time to answer it.
 */
export const AUCTION_BID_TOP_UPS = { live: 10, slow: 60 } as const;
/** A live auction's bid top-up when none is set (the wizard's auction is live). */
export const AUCTION_BID_TOP_UP_SECONDS = AUCTION_BID_TOP_UPS.live;
/** The shortest a bid top-up may be, in seconds. */
export const AUCTION_TOP_UP_MIN_SECONDS = 5;
/** The longest a nomination or bid clock may run on the League tab, in seconds: 7 days. */
const AUCTION_CLOCK_MAX_SECONDS = 7 * 86400;
/** An auction's two clocks in words: "45 seconds to nominate and 30 seconds to outbid". */
export function auctionClocksLine(c: { nominationClockSeconds: number; bidClockSeconds: number }): string {
  return `${clockText(c.nominationClockSeconds)} to nominate and ${clockText(c.bidClockSeconds)} to outbid`;
}

export function resolveAuctionSettings(raw: any, mode: "live" | "slow", capAmount?: number | null): AuctionSettings {
  const clocks = mode === "live" ? AUCTION_CLOCKS.live : AUCTION_CLOCKS.slow;
  const n = (v: any, d: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  const bidClock = n(raw?.bidClockSeconds, clocks.bidClockSeconds);
  return {
    budget: n(raw?.budget, capAmount && capAmount > 0 ? capAmount : STANDARD_AUCTION_BUDGET),
    // A missing or $0 minimum bid is the floor, the lowest a request may set.
    minBid: n(raw?.minBid, AUCTION_MIN_BID_MIN),
    increment: n(raw?.increment, 1),
    nominationClockSeconds: n(raw?.nominationClockSeconds, clocks.nominationClockSeconds),
    bidClockSeconds: bidClock,
    bidTopUpSeconds: Math.min(n(raw?.bidTopUpSeconds, AUCTION_BID_TOP_UPS[mode]), bidClock),
    bidding: auctionBiddingOf(raw?.bidding),
  };
}

/**
 * Seconds to put the bid clock to after a bid that moves the price, or null to leave it running: a bid with less than
 * the top-up left gets the top-up back, a bid with more left changes nothing. `leftMs` is the time the lot had left.
 */
export function bidClockAfterBid(leftMs: number, s: Pick<AuctionSettings, "bidClockSeconds" | "bidTopUpSeconds">): number | null {
  const topUp = Math.min(s.bidTopUpSeconds, s.bidClockSeconds);
  return leftMs < topUp * 1000 ? topUp : null;
}

/**
 * What a late bid does to the clock, in words, for open bidding (every bid moves the price) or proxy (only a price
 * change does): "A bid with under 10 seconds left puts the clock back to 10 seconds."
 */
function lateBidLine(s: Pick<AuctionSettings, "bidClockSeconds" | "bidTopUpSeconds">, bidding: "open" | "proxy"): string {
  const t = clockText(s.bidTopUpSeconds);
  if (s.bidTopUpSeconds >= s.bidClockSeconds) return bidding === "open" ? "The clock starts over on each new bid." : "The clock starts over when the price moves.";
  return bidding === "open" ? `A bid with under ${t} left puts the clock back to ${t}.` : `When the price moves with under ${t} left, the clock goes back to ${t}.`;
}

/**
 * The least an auction's minimum bid may be: $1, so every spot costs something and the budget check the
 * wizard, Review and the draft route run reads the same number the league stores.
 */
export const AUCTION_MIN_BID_MIN = 1;
/** The most an auction budget, minimum bid and bid increment may be set to. */
export const AUCTION_BUDGET_MAX = 100_000;
export const AUCTION_MIN_BID_MAX = 1000;
export const AUCTION_INCREMENT_MAX = 1000;

/**
 * An auction's settings as a request sends them, or null when they are fine. Budget, minimum bid and bid increment
 * are whole dollars. `prefix` names which auction ("MiLB ") so the message says which budget it means.
 */
export function validateAuctionSettings(v: any, prefix = ""): string | null {
  if (v == null) return null;
  if (typeof v !== "object") return "auction must be an object";
  const money = wholeNumberProblem(`${prefix}Auction Budget`, v.budget, 1, AUCTION_BUDGET_MAX, "dollars")
    ?? wholeNumberProblem(`${prefix}Auction Minimum Bid`, v.minBid, AUCTION_MIN_BID_MIN, AUCTION_MIN_BID_MAX, "dollars")
    ?? wholeNumberProblem(`${prefix}Bid Increment`, v.increment, 1, AUCTION_INCREMENT_MAX, "dollars");
  if (money) return money;
  // Each clock named as the League tab labels it, in a plain sentence (not the stored path).
  const clockProblem = (label: string, secs: unknown) => secs != null && !(Number.isInteger(secs) && Number(secs) >= AUCTION_CLOCK_MIN_SECONDS && Number(secs) <= AUCTION_CLOCK_MAX_SECONDS) ? `${prefix}${label} must be ${AUCTION_CLOCK_MIN_SECONDS} seconds to 7 days.` : null;
  const clock = clockProblem("Nomination Clock", v.nominationClockSeconds) ?? clockProblem("Bid Clock", v.bidClockSeconds);
  if (clock) return clock;
  const topUp = v.bidTopUpSeconds;
  if (topUp != null && !(Number.isInteger(topUp) && topUp >= AUCTION_TOP_UP_MIN_SECONDS && topUp <= AUCTION_CLOCK_MAX_SECONDS)) return `${prefix}Bid Top-Up must be ${AUCTION_TOP_UP_MIN_SECONDS} seconds to 7 days.`;
  if (v.bidding != null && !AUCTION_BIDDING.includes(v.bidding)) return "Bidding must be one of the listed choices.";
  return null;
}

export interface TeamBooks { spent: number; filled: number }

/** Most a team may bid: what is left after every other open spot is guaranteed the minimum. */
export function maxBidFor(s: AuctionSettings, books: TeamBooks, spots: number): number {
  const open = spots - books.filled;
  if (open <= 0) return 0;
  return Math.max(0, Math.round((s.budget - books.spent - (open - 1) * s.minBid) * 100) / 100);
}

/**
 * Most a team may bid under a hard team cap: the budget's max (maxBidFor), and no more than its cap room
 * after every other open spot is guaranteed the minimum bid, the same reserve the budget keeps. `capRoom` null: no
 * hard cap, the budget alone.
 */
export function maxBidUnderCap(s: AuctionSettings, books: TeamBooks, spots: number, capRoom: number | null): number {
  const budget = maxBidFor(s, books, spots);
  if (capRoom == null) return budget;
  const open = spots - books.filled;
  if (open <= 0) return 0;
  return Math.max(0, Math.min(budget, Math.round((capRoom - (open - 1) * s.minBid) * 100) / 100));
}

/**
 * The most a team could bid on one player where the cap room is the only budget (a contract league outside the auction
 * room: the Front Office's Top Bid and the blind daily auction): its room after every other open roster spot is held at
 * the lowest bid. `filled` of `spots` roster spots are taken. The reserve rule is maxBidUnderCap's.
 */
export function topBidInCapRoom(minBid: number, filled: number, spots: number, capRoom: number): number {
  const s: AuctionSettings = { budget: Number.POSITIVE_INFINITY, minBid, increment: 1, nominationClockSeconds: 0, bidClockSeconds: 0, bidTopUpSeconds: 0, bidding: "proxy" };
  return maxBidUnderCap(s, { spent: 0, filled }, spots, capRoom);
}

/**
 * The lowest bid a team may make on the lot up now. Sealed: the opening bid. Proxy: one step over the price, or over
 * its own most when it leads. Open: one step over the price (the team with the high bid does not bid; the room hides
 * its box). `leading` and `myMax` are the viewer's.
 */
export function lowestNextBid(bidding: AuctionBidding, increment: number, lot: { price: number; myMax: number | null }, leading: boolean): number {
  if (bidding === "sealed") return lot.price;
  const base = bidding === "proxy" && leading ? lot.myMax ?? lot.price : lot.price;
  return Math.round((base + increment) * 100) / 100;
}

/** What the room says under the bid box, and what it calls the box, for the auction's bidding and clock. */
export function auctionBiddingRoom(bidding: AuctionBidding, s: Pick<AuctionSettings, "bidClockSeconds" | "bidTopUpSeconds">): { box: string; note: string } {
  if (bidding === "open") return { box: "Your Bid", note: `Every bid is the price, and the high bid when the clock ends wins at what it bid. ${lateBidLine(s, "open")}` };
  if (bidding === "proxy") return { box: "Your Max", note: `You pay one step over the next-best max. ${lateBidLine(s, "proxy")}` };
  return { box: "Your Sealed Bid", note: "Nobody sees the other bids. When the clock ends the highest bid wins and pays what it bid. You can change your bid until then." };
}

/**
 * Why a team has no bid box on the lot up now (its Max Bid is under the minimum bid): its roster is full, or its money
 * (held to a hard cap's room) cannot cover the minimum bid for each spot it still has open.
 */
export function cannotBidLine(books: Pick<TeamBooks, "filled"> & { maxBid: number }, spots: number): string {
  return books.filled >= spots ? "Your roster is full." : "Your money left cannot cover the minimum bid for each of your open spots, so you cannot bid.";
}

/** Auction money is whole dollars, so a bid with cents is refused (AU7). */
export const WHOLE_DOLLAR_BID = "Bids are in whole dollars. Enter a bid with no cents.";

/** A bid or nomination sent for a lot that is no longer the one up (AU2): the room was behind. */
export const LOT_CLOSED_MESSAGE = "That lot has closed.";

/** A bid past the team's cap room, refused at the podium (website and app). */
export const bidOverCapMessage = (most: number, unit = "$"): string =>
  most > 0
    ? `That bid would put your team over its salary cap, counting keepers and salaries already on the roster. You can bid at most ${fmtMoney(most, unit)}.`
    : "Your team has no cap room left for another player, counting keepers and salaries already on the roster.";

/**
 * Who leads a lot and at what price. Every kind: the highest bid leads, ties to whoever bid first. Proxy: the price is
 * one increment over the runner-up, never above the leader's most and never below the price already on the board.
 * Open and sealed: the leader pays exactly what it bid (in open bidding each bid is the price when it is made).
 */
export function resolveLot(maxBids: Record<string, number>, bidOrder: string[], increment: number, floor: number, bidding: AuctionBidding = "proxy"): { leader: string | null; price: number } {
  const entries = bidOrder.filter((id) => maxBids[id] != null).map((id) => ({ id, max: Number(maxBids[id]) }));
  if (entries.length === 0) return { leader: null, price: floor };
  let leader = entries[0];
  for (const e of entries) if (e.max > leader.max) leader = e;
  if (bidding !== "proxy") return { leader: leader.id, price: Math.round(Math.max(floor, leader.max) * 100) / 100 };
  const second = entries.filter((e) => e.id !== leader.id).reduce((m, e) => Math.max(m, e.max), -Infinity);
  const raw = second === -Infinity ? floor : Math.min(leader.max, second + increment);
  return { leader: leader.id, price: Math.round(Math.max(floor, raw) * 100) / 100 };
}

/**
 * The lot's bid order after a team bids: a team bidding for the first time joins the end, and a team that changes its
 * bid goes to the end too, so a tie goes to the team that reached that bid first (resolveLot), never to one that came up
 * to it later. Saving the same bid again keeps its place.
 */
export function bidOrderAfterBid(bidOrder: readonly string[], franchiseId: string, before: number | null | undefined, max: number): string[] {
  if (bidOrder.includes(franchiseId) && before != null && Number(before) === max) return [...bidOrder];
  return [...bidOrder.filter((id) => id !== franchiseId), franchiseId];
}

/**
 * Whose turn to nominate for `turn` (1-based), skipping teams with a full roster and the teams in `broke`: those that
 * cannot pay the minimum bid for every open spot (teamsShortOfMinimum), so could neither open nor win a lot.
 * `from` is the seat the search starts at (AU1, Nov 22 2026): the seat after the last nominator (seatAfter), so the team
 * after a full one nominates once each time around, not twice. Without it the turn number picks the seat.
 */
export function nominatorFor(order: string[], turn: number, filled: Record<string, number>, spots: number, broke: ReadonlySet<string> = new Set(), from?: string | null): string | null {
  const n = order.length;
  if (n === 0) return null;
  const at = from != null ? order.indexOf(from) : -1;
  const start = at >= 0 ? at : (((turn - 1) % n) + n) % n;
  for (let i = 0; i < n; i++) {
    const id = order[(start + i) % n];
    if ((filled[id] ?? 0) < spots && !broke.has(id)) return id;
  }
  return null;
}

/** The seat after `id` in the nominating order, wrapping around; null when `id` is not in it. */
export function seatAfter(order: string[], id: string | null | undefined): string | null {
  const at = id != null ? order.indexOf(id) : -1;
  return at >= 0 ? order[(at + 1) % order.length] : null;
}

/** Every team has filled its spots, or has too little money left to bid on another player (`broke`). */
export function auctionDone(order: string[], filled: Record<string, number>, spots: number, broke: ReadonlySet<string> = new Set()): boolean {
  return order.every((id) => (filled[id] ?? 0) >= spots || broke.has(id));
}

/**
 * The teams with open spots that cannot bid even the minimum (maxBidFor below minBid), for example after keepers
 * took nearly all of the budget. The auction passes over them rather than stalling on their turn.
 */
export function teamsShortOfMinimum(s: AuctionSettings, order: string[], books: Record<string, TeamBooks>, spots: number): Set<string> {
  return new Set(order.filter((id) => { const b = books[id] ?? { spent: 0, filled: 0 }; return b.filled < spots && maxBidFor(s, b, spots) < s.minBid; }));
}

export interface PublicLot {
  state: "nominating" | "bidding";
  turn: number;
  lotNo: number;
  nominator: string | null;
  playerId: string | null;
  nominatedBy: string | null;
  price: number;
  leader: string | null;
  bidders: number;
  deadline: string | null;
  /** Only the viewer's own bid (its hidden most under proxy bidding). */
  myMax: number | null;
}

export interface StoredLot {
  state: "nominating" | "bidding";
  turn: number;
  lotNo: number;
  nominator: string | null;
  playerId: string | null;
  nominatedBy: string | null;
  price: number;
  leader: string | null;
  maxBids: Record<string, number>;
  /** Contract years called at the podium; contracts are gone, so it stays empty. Kept for stored lots. */
  years?: Record<string, number>;
  bidOrder: string[];
  deadline: string | null;
  /** The opening bid (AU5), the floor when a lot is resolved again at the close; missing on lots opened before Nov 22 2026. */
  openingBid?: number;
}

/** The lot as a viewer may see it. Sealed: no leader, and the price stays the opening bid until the lot closes. */
export function publicLot(lot: StoredLot | null | undefined, viewer: string | null, sealed = false): PublicLot | null {
  if (!lot) return null;
  return {
    state: lot.state, turn: lot.turn, lotNo: lot.lotNo, nominator: lot.nominator, playerId: lot.playerId, nominatedBy: lot.nominatedBy,
    price: lot.price, leader: sealed && lot.state === "bidding" ? null : lot.leader, bidders: lot.bidOrder?.length ?? 0, deadline: lot.deadline,
    myMax: viewer && lot.maxBids?.[viewer] != null ? Number(lot.maxBids[viewer]) : null,
  };
}
