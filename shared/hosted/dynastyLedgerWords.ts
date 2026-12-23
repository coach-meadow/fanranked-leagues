/**
 * The words of a contract league's Dynasty section on phones: the one line
 * under the team that says what the stage asks and by when, the sheet's sentence behind What to Do, the live draft's
 * way in, the Contract Slots before a startup draft. Pure. Every date, figure and count comes from today's reads; these
 * only put them into words.
 */
import { timeLeftWords, slotLabel } from "./contractMode";
import { etDate, fmtIsoDay, fmtIsoMonthDay, fmtWhenEt, daysBetween } from "./etTime";
import { ROOKIE_DEAL_SALARY, ROOKIE_DEAL_YEARS } from "./keeperSalaryCap";
import { fmtMoney } from "./money";
import { type LedgerStage } from "./dynastyLedger";
import { plural } from "../words";

/** The stage line and its sheet: `k` the stage, `due` when (a warning tint unless `calm`), `line` the sheet's sentence,
 *  `info` the (i) beside it. */
export interface StageLine { k: string; due: string; calm: boolean; line: string; info: string | null }

/** The live draft's line: what is live and since when, with Open Draft Room beside it. */
export interface RoomLine { head: string; when: string; line: string; info: string }

const days = (a: string, b: string): number => daysBetween(a.slice(0, 10), b.slice(0, 10));

/** How far off a day is: "Today", "Tomorrow", "Yesterday", "19 days", "3 days ago". */
export function awayWords(today: string, iso: string): string {
  const n = days(today, iso);
  return n === 0 ? "Today" : n === 1 ? "Tomorrow" : n === -1 ? "Yesterday" : n < 0 ? `${-n} days ago` : `${n} days`;
}


/** The stage's name on the header line: Auction Live or Draft Live by the draft's format (the yearly Free-Agent Auction
 *  when run live after the first season). */
export function stageName(stage: LedgerStage, draftFormat?: string | null, freeAgent = false): string {
  switch (stage) {
    case "pre": return "Pre-Draft";
    case "draft": return freeAgent ? "Free-Agent Auction" : draftFormat === "auction" ? "Auction Live" : "Draft Live";
    case "years": return "Set Years";
    case "in": return "In Season";
    case "dec": return "Decision Window";
    case "arb": return "Arbitration";
    case "rookie": return "Rookie Draft";
    case "fa": return "Free-Agent Auction";
    default: return "Offseason";
  }
}

/** The key dates of a season, in order, as the league calendar names them. */
const SEASON_DATES: [key: string, label: string][] = [["tradeDeadline", "Trade Deadline"], ["playoffsStart", "Playoffs Start"], ["seasonEnd", "Season Ends"], ["rollover", "Rollover"]];

/** In season: the next key date (on the line; its name in the info), and the room a trade has to fit. */
export function inSeasonLine(o: { today: string; calendar: Record<string, string | null | undefined> | null | undefined; room: number; cap: number; ending: number; overCapBlocked: boolean; unit?: string }): StageLine {
  const unit = o.unit ?? "$";
  const next = SEASON_DATES.map(([k, label]) => ({ label, at: o.calendar?.[k] ?? null })).find((d) => d.at && d.at.slice(0, 10) >= o.today);
  return {
    k: "In Season",
    due: next?.at ? `${fmtIsoDay(next.at)} · ${awayWords(o.today, next.at)}` : "Season Under Way",
    calm: !next,
    line: `You have ${fmtMoney(o.room, unit)} of room under the ${fmtMoney(o.cap, unit)} cap, so a trade has to send out as much salary as it takes in. ${plural(o.ending, "deal")} end after this season.`,
    info: [next ? `${next.label}: ${fmtIsoDay(next.at!)}.` : "", o.overCapBlocked ? "A trade or pickup that puts a team over the cap is blocked in season." : "", "In-season pickups sign 1-year deals."].filter(Boolean).join(" "),
  };
}

/** The rest of the offseason (Offseason Trading, the Roster Deadline): the phase on now and the next one. */
export function offseasonLine(o: { today: string; phases: readonly { key: string; label: string; help: string; from: string; state: string }[]; current: string | null }): StageLine {
  const now = o.phases.find((p) => p.key === o.current) ?? null;
  const next = o.phases.find((p) => p.state === "next") ?? null;
  return {
    k: now?.label ?? "Offseason",
    due: next ? `${next.label} ${fmtIsoMonthDay(next.from)} · ${awayWords(o.today, next.from)}` : "Offseason",
    calm: true,
    line: [now?.help, next ? `Next: ${next.label}, ${fmtIsoDay(next.from)}.` : ""].filter(Boolean).join(" "),
    info: next?.help ?? null,
  };
}

/** The Decision Window: when it closes, what each deal that ran out waits for, and the tag's state. */
export function decisionLine(o: { window: { closesOn?: string | null; daysLeft?: number | null } | null | undefined; kept: boolean; tagLine: string | null; help: string | null }): StageLine {
  const w = o.window;
  return {
    k: "Decision Window",
    due: w?.closesOn ? `Closes ${fmtIsoMonthDay(w.closesOn)} · ${plural(w.daysLeft ?? 0, "day")} left` : "Open Now",
    calm: false,
    line: [o.kept ? "Each deal that ran out waits for you: tag him for one year, re-sign him, or let him go into the Free-Agent Auction." : "Each deal that ran out waits for you: tag him for one year, or let him go into the Free-Agent Auction.", o.tagLine].filter(Boolean).join(" "),
    info: o.help,
  };
}

/** Arbitration: when it closes and the budget's line. */
export function arbitrationLine(o: { window: { closesOn?: string | null; daysLeft?: number | null } | null | undefined; budgetLine: string | null; owedLine: string | null }): StageLine {
  const w = o.window;
  return {
    k: "Arbitration",
    due: w?.closesOn ? `Closes ${fmtIsoMonthDay(w.closesOn)} · ${plural(w.daysLeft ?? 0, "day")} left` : "Open Now",
    calm: false,
    line: [o.budgetLine, "Each dollar raises that player's salary when it closes."].filter(Boolean).join(" "),
    info: o.owedLine,
  };
}

/** The blind Free-Agent Auction: the next lot's close, your room and top bid, your slots. `nextTimeLeft` is the next lot's
 *  own words from the read ("2 hr 28 min left"). */
export function auctionLine(o: { nextTimeLeft: string | null; room: number; openSpots: number; topBid: number; slotsLine: string | null; rules: string | null; unit?: string }): StageLine {
  const unit = o.unit ?? "$";
  const slots = (o.slotsLine ?? "").replace(/ · 1-Year Deals: No limit/, "");
  return {
    k: "Free-Agent Auction",
    due: o.nextTimeLeft ? `Next Lot Closes in ${o.nextTimeLeft.replace(/ left$/, "")}` : "No Lots Open",
    calm: !o.nextTimeLeft,
    line: `Blind bids. Your room is ${fmtMoney(o.room, unit)} for ${plural(o.openSpots, "open spot")}, so your top bid is ${fmtMoney(o.topBid, unit)}.${slots ? ` ${slots}.` : ""}`,
    info: o.rules,
  };
}

/** A lot's time left, short, under Time Left: "2 hr 28 min left" to "2h 28m". */
export const lotTimeShort = (timeLeft: string): string => timeLeft.replace(/ left$/, "").replace(" hr", "h").replace(/ min$/, "m");

/** A lot's line under the player: your bid and the close, or the projected price and the close ("Closes Dec 6, 2:57 PM"). */
export function lotDetail(o: { closesText: string; price: number | null; myBidLine: string | null; unit?: string }): string {
  const closes = `Closes ${o.closesText.replace(/ ET$/, "")}`;
  if (o.myBidLine) return `Your bid: ${o.myBidLine} · ${closes}`;
  return [o.price != null ? `Price ${fmtMoney(o.price, o.unit ?? "$")}` : "", closes].filter(Boolean).join(" · ");
}

/** Set Contract Years: the soonest deadline and how long is left. */
export function yearsLine(o: { deadline: string | null; hoursLeft: number | null; help: string | null }): StageLine {
  return {
    k: "Set Contract Years",
    due: o.deadline ? `By ${fmtIsoDay(etDate(Date.parse(o.deadline)))}${o.hoursLeft != null ? ` · ${o.hoursLeft <= 1 ? "under an hour" : timeLeftWords(o.hoursLeft)} left` : ""}` : "Open Now",
    calm: false,
    line: "Each player signs for 1 year unless you pick more. A multi-year deal uses a slot, and the slot comes back when the deal ends.",
    info: o.help,
  };
}

/** Before the startup draft: its day and how far off, the budget and the spots. */
export function preDraftLine(o: { today: string; draftAt: string | null; live: boolean; auction: boolean; rounds: number | null; cap: number; help: string | null; unit?: string }): StageLine {
  const unit = o.unit ?? "$";
  const day = o.draftAt ? etDate(Date.parse(o.draftAt)) : null;
  const what = o.auction ? "Auction Draft" : "Draft";
  const spots = o.rounds ? ` for ${o.rounds} roster spots` : "";
  return {
    k: "Before the Draft",
    due: day ? `${fmtIsoDay(day)} · ${awayWords(o.today, day)}` : `${what} Not Scheduled`,
    calm: true,
    line: `${day ? `${fmtIsoDay(day)}${o.live ? ", live" : ""}. ` : ""}${o.auction ? `${fmtMoney(o.cap, unit)} a team${spots}.` : `The ${what.toLowerCase()} fills every roster.`} Every player you win signs for 1 year unless you give him more years after the ${o.auction ? "auction" : "draft"}.`,
    info: o.help,
  };
}

/** A draft live in the Draft Room: what is live and since when. `freeAgent`: a league past its first season, so the live
 *  auction is the yearly Free-Agent Auction run live, not the startup. */
export function roomLine(o: { rookie: boolean; auction: boolean; startedAt: string | null; freeAgent?: boolean }): RoomLine {
  const head = o.rookie ? "Rookie Draft Is Live" : o.freeAgent ? "Free-Agent Auction Is Live" : o.auction ? "Startup Auction Is Live" : "Startup Draft Is Live";
  const when = o.startedAt ? `Started ${fmtWhenEt(o.startedAt, { hour: "numeric", minute: "2-digit" })}` : "Under Way";
  const line = o.rookie
    ? `The order, the clock, the picks and the prospects left are all in the Draft Room. Each pick signs a Rookie deal: ${ROOKIE_DEAL_YEARS} years at ${fmtMoney(ROOKIE_DEAL_SALARY)}.`
    : `${o.auction || o.freeAgent ? "Nominations, bids, money left" : "The order, the clock"} and who has won whom are all in the Draft Room. Players you win show here when it ends${o.freeAgent ? "" : ", ready for their years"}.`;
  const info = o.rookie ? "Players you take show under My Contracts when the draft ends." : "This section picks up when the draft ends: your contracts, their years and every team's books.";
  return { head, when, line, info };
}

/** The Contract Slots card before any deal is signed: each length's slots, then the rookie deal. */
export function slotRows(slots: readonly { years: number; count: number | null; left: number | null }[], rookieDeals: boolean): [string, string][] {
  return [
    ...slots.map((s): [string, string] => [slotLabel(s.years), s.count == null ? "No limit" : `${s.left ?? s.count} of ${s.count} left`]),
    ...(rookieDeals ? [["Rookie Deals", `${ROOKIE_DEAL_YEARS} Years at ${fmtMoney(ROOKIE_DEAL_SALARY)}, no slot`] as [string, string]] : []),
  ];
}

/** The heading over your contracts: next season's books in the offseason ("My Contracts for 2027"), the players you won
 *  while years are set. */
export function contractsHead(stage: LedgerStage, season: number): { title: string; meta: string } {
  if (stage === "years") return { title: "Players You Won", meta: "Price" };
  if (stage === "in" || stage === "pre" || stage === "draft") return { title: "My Contracts", meta: "Salary" };
  return { title: `My Contracts for ${season}`, meta: "Salary" };
}

/** The empty contracts card before the startup draft is done. */
export const NO_CONTRACTS_YET: Partial<Record<LedgerStage, string>> = {
  pre: "No contracts yet. Players you win at the auction show here, grouped by the years you give them.",
  draft: "No contracts yet. Players you win show here when the auction ends, ready for their years.",
};
