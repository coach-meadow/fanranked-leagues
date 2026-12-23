/**
 * The hosted phone's Front Office, Cap Sheet, Free-Agent Auction and Arbitration wording (spec blocks fo-dynasty,
 * fo-keeper, fo-books, cap, auction, arbitration). Formatting only: every figure, date and name comes from today's reads
 * (L/front-office, L/front-office/dynasty, L/front-office/keepers, L/cap-sheet, L/contracts/blind-auction,
 * L/contracts/offseason, L/contracts/arbitration).
 */
import { blindAuctionDay } from "@shared/hosted/blindAuction";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { countWord, yy } from "../../../fun/frontOffice/kdFmt";
import { usd } from "../../primitives/money";

/** "Trade deadline Sat, Aug 15 · 36 days": a Front Office date as the spec's line under the tabs. */
export function dateLine(d: { label: string; day?: string | null; away?: string | null } | null | undefined): string | null {
  if (!d?.label) return null;
  const label = d.label.charAt(0) + d.label.slice(1).toLowerCase();
  return [[label, d.day].filter(Boolean).join(" "), d.away].filter(Boolean).join(" · ");
}

/**
 * The dynasty tiles' plain line (spec fo-dynasty: the fifth tile becomes one line): "Most valuable: Pete Crow-Armstrong,
 * Rally Boys, $179 over seven years. Youngest roster: Cutter Club, 25.1." From the page's `best` and `age` tiles
 * (shared/hosted/foDynasty.ts); null when it has neither.
 */
export function dynastyLine(tiles: readonly { key: string; value: string; sub?: string | null }[], seasons: number): string | null {
  const best = tiles.find((t) => t.key === "best");
  const age = tiles.find((t) => t.key === "age");
  const young = age?.sub ? age.sub.replace(/^Youngest:\s*/, "") : null;
  const parts = [
    best?.sub ? `Most valuable: ${best.sub}, ${best.value} over ${countWord(seasons).toLowerCase()} ${seasons === 1 ? "year" : "years"}.` : null,
    young ? `Youngest roster: ${young}.` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

/** "'27 $384 · '28 $236 · '29 $220": a team's first three seasons under its name. */
export function seasonsLine(seasons: readonly number[], amounts: readonly (number | null | undefined)[], fmt: (n: number | null | undefined) => string, n = 3): string {
  return seasons.slice(0, n).map((s, k) => `${yy(s)} ${fmt(amounts[k])}`).join(" · ");
}

/** A contract's deal under the name (spec fo-books): "Final Year, 2026" in the season shown when it is his last, else the
 *  read's term ("3 Years, 2025 to 2027"). */
export function dealText(c: { term: string; finalSeason?: number | null }, season: number): string {
  return c.finalSeason === season ? `Final Year, ${season}` : c.term;
}

/** Arbitration's deal under the name (spec arbitration): "Final Year, 2027" when the term's last season ("1 Year, 2027",
 *  "3 Years, 2025 to 2027") is the season being raised, else the term. */
export function arbitrationTerm(term: string | null | undefined, season: number | null | undefined): string | null {
  if (!term) return null;
  const last = term.match(/(\d{4})\s*$/)?.[1];
  return season != null && last != null && Number(last) === season ? `Final Year, ${season}` : term;
}

/** What the League Books are sorted by, as the line under the seasons says it: "sorted by cap room". */
export function booksSortWord(metric: "room" | "pay" | "val" | "net", head: string): string {
  return metric === "room" ? "cap room" : metric === "pay" ? "payroll" : metric === "val" ? head : `${head} less salary`;
}

/** A bid as the lot row prints it: "1 Year at $8", "3 Years at $12". */
export function lotBidLine(b: { salary: number; years: number }, unit = "$"): string {
  return `${b.years} ${b.years === 1 ? "Year" : "Years"} at ${usd(b.salary, unit)}`;
}

/** The time left on a lot as its row prints it (spec auction "Closes in 2h 28m"), from the read's own words
 *  (shared/hosted/blindAuction.ts blindTimeLeft: "2 hr 28 min left" reads "Closes in 2h 28m"); "Bidding closed"
 *  stays as it is. */
export function closesWords(timeLeft: string | null | undefined): string | null {
  if (!timeLeft) return null;
  const m = timeLeft.match(/^(.*\S)\s+left$/i);
  const short = (s: string) => s.replace(/(\d+) hr(?= |$)/, "$1h").replace(/(\d+) min(?= |$)/, "$1m");
  return m ? `Closes in ${short(m[1])}` : timeLeft;
}

/** The auction's three tiles (spec auction): the day and when it opened, the last nomination day, the lots up for bid.
 *  The day tiles come from the offseason calendar's Free-Agent Auction phase; without it, only the lots. */
export function auctionTiles(phase: { from?: string | null; to?: string | null } | null | undefined, today: string, upForBid: number): { value: string; label: string }[] {
  const day = blindAuctionDay(phase?.from, today);
  return [
    ...(day != null && phase?.from ? [{ value: `Day ${day}`, label: `Opened ${fmtIsoMonthDay(phase.from)}` }] : []),
    ...(phase?.to ? [{ value: fmtIsoMonthDay(phase.to), label: "Last Nomination" }] : []),
    { value: String(upForBid), label: "Up for Bid" },
  ];
}
