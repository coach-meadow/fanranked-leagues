/**
 * The words of the Keeper, Salary Cap and Dynasty Front Office on phones: the
 * stage's name on the header, the one line under the team (what the stage asks and by when) and the sentence behind
 * What to Do, the live draft's way in, the heads over the players, the empty states and the checklist before a first
 * draft. Pure. Every date, figure and count comes from today's reads (the keeper and dynasty Front Office reads, the
 * league read); these only put them into words. The line and room shapes are part 1's (dynastyLedgerWords.ts).
 */
import { awayWords, type RoomLine, type StageLine } from "./dynastyLedgerWords";
import type { AssetsStage, KeeperStage } from "./foLedger";
import { countWord } from "./contractMode";
import { etDate, fmtIsoDay, fmtWhenEt } from "./etTime";
import { KEEPER_DEADLINE_TIME } from "./keeperCost";
import { fmtMoney, fmtValue } from "./money";
import { ordinal } from "./ordinal";
import { capFirst, plural } from "../words";

/** A day as the reads print it ("Mon, Mar 1") and how far off it is ("9 days", "today"); null where it has passed. */
export interface DayAway { day: string; away: string | null }

/** A day the league read carries (an ISO date, or a time read on the Eastern day) as the reads print one, with how far
 *  off it is from `today`; null away once it has passed. */
export function dayFromIso(iso: string | null | undefined, today: string, withYear = false): DayAway | null {
  if (!iso) return null;
  const d = iso.length > 10 ? etDate(Date.parse(iso)) : iso.slice(0, 10);
  return { day: fmtIsoDay(d, withYear), away: d >= today ? awayWords(today, d).toLowerCase() : null };
}

/** In season, the next keeper deadline on the league's calendar ("Mon, Mar 1, 2027"), or null where the calendar still
 *  holds one that has passed. */
export const nextKeeperDeadline = (calendarIso: string | null | undefined, today: string): DayAway | null =>
  (calendarIso && calendarIso.slice(0, 10) >= today ? dayFromIso(calendarIso, today, true) : null);

/** "Mon, Mar 1 · 9 days", "Mon, Mar 1 · Today". */
export const dayAway = (d: DayAway): string => (d.away ? `${d.day} · ${d.away.charAt(0).toUpperCase()}${d.away.slice(1)}` : d.day);

/** The stage's name on the header line. */
export function keeperStageName(stage: KeeperStage, auction: boolean): string {
  switch (stage) {
    case "pre": return "Pre-Draft";
    case "draft": return auction ? "Auction Live" : "Draft Live";
    case "in": return "In Season";
    case "kd": return "Keeper Deadline";
    default: return "Keepers Locked";
  }
}

export function assetsStageName(stage: AssetsStage): string {
  return stage === "pre" ? "Pre-Draft" : stage === "draft" ? "Draft Live" : stage === "in" ? "In Season" : "Offseason";
}

/** What a keeper league's line and sheet need, all from the keeper Front Office read and the league read. */
export interface KeeperLineInput {
  stage: KeeperStage;
  /** Keepers cost a salary (a Salary Cap league), a draft round, or nothing. */
  cost: "salary" | "pick" | "none";
  values: boolean;
  auction: boolean;
  /** The season the keepers are for. */
  season: number;
  count: number;
  /** "3 of 5 kept" and the Suggested Keepers' line (the team's view). */
  countLine: string;
  suggestLine: string;
  /** The team's first season on the books: kept, Frank $ kept, room, spots, top bid. */
  kept: number; keptValue: number | null; room: number | null; spots: number; maxBid: number | null;
  /** Its place in the draft order. */
  slot: number | null;
  teams: number;
  rounds: number;
  /** The keeper deadline (the read's, or the calendar's next one), and the draft's day. */
  deadline: DayAway | null;
  draft: DayAway | null;
  /** The auction's inflation line, where the read has one. */
  inflation: string | null;
  unit: string;
}

/** A keeper or Salary Cap league's stage line and the sentence behind What to Do. */
export function keeperLine(o: KeeperLineInput): StageLine {
  const salary = o.cost === "salary";
  const draftWord = o.auction ? "Auction Draft" : "Draft";
  const deadlineAt = o.deadline ? `${o.deadline.day}, ${KEEPER_DEADLINE_TIME}` : null;
  switch (o.stage) {
    case "in":
      return {
        k: "In Season",
        due: o.deadline ? `Keeper Deadline ${o.deadline.day}` : "Keeper Deadline Not Set",
        calm: true,
        line: salary ? o.suggestLine
          : o.cost === "pick" ? `${o.countLine}. Each keeper costs a draft round; you can change them until the keeper deadline.`
          : `${o.countLine}${o.values && o.keptValue != null ? `, ${fmtValue(o.keptValue, o.unit)} of ${o.season} Frank $` : ""}. Keeping is free in this league; you can change them until the keeper deadline.`,
        info: salary ? `A keeper's ${o.season} salary is his salary now plus the league's raise.${o.values ? ` Surplus is his ${o.season} Frank $ less that salary.` : ""}`
          : `Keepers per team: up to ${o.count}${o.cost === "none" ? ", at no cost" : ""}.${deadlineAt ? ` Declare them by ${deadlineAt}.` : ""}`,
      };
    case "kd":
      return {
        k: "Keeper Deadline",
        due: o.deadline ? dayAway(o.deadline) : "Open Now",
        calm: false,
        line: salary ? `${o.countLine}. Each keeper costs his ${o.season} salary, and what is left is your ${o.auction ? "auction money" : "cap room"}.`
          : o.cost === "pick" ? `${o.countLine}. Each keeper costs a draft round. Everyone else goes back into the draft.`
          : `${o.countLine}, free to keep. Everyone else goes back into the draft.`,
        info: [o.suggestLine, deadlineAt ? `Save them by ${deadlineAt}.` : ""].filter(Boolean).join(" "),
      };
    case "next":
      return {
        k: "Keepers Locked",
        due: o.draft ? dayAway(o.draft) : `${draftWord} Not Scheduled`,
        calm: true,
        line: salary && o.auction
          ? `You kept ${o.kept}. You take ${fmtMoney(o.room, o.unit)} into the auction for ${plural(o.spots, "spot")}; your top bid is ${fmtMoney(o.maxBid, o.unit)}.`
          : `You kept ${o.kept}. ${o.slot != null ? `You pick ${ordinal(o.slot)} in round 1 and fill` : "You fill"} ${plural(o.spots, "spot")}.`,
        info: o.inflation ?? "Thrown-back players go into the draft pool.",
      };
    case "pre": {
      // "Sun, Mar 14, live. $260 a team for 23 spots." / "Sun, Mar 14, snake, 23 rounds."
      const when = o.draft ? `${o.draft.day}, ${o.auction ? "live. " : "snake, "}` : "";
      return {
        k: "Before the Draft",
        due: o.draft ? dayAway(o.draft) : `${draftWord} Not Scheduled`,
        calm: true,
        line: o.auction
          ? `${when}${fmtMoney(o.room, o.unit)} a team for ${plural(o.rounds, "spot")}. From next year you may keep up to ${o.count}${salary ? ", each at his salary plus the league's raise" : ""}.`
          : `${when}${plural(o.rounds, "round")}.${o.slot != null ? ` You pick ${ordinal(o.slot)}.` : ""} From next year you may keep up to ${o.count}${o.cost === "none" ? " at no cost" : ""}.`,
        info: "Your keepers start next season. This season you draft a full roster.",
      };
    }
    default:
      return { k: draftWord, due: "Live Now", calm: true, line: "", info: null };
  }
}

/** The checklist before a first draft: the budget or the draft order, the keepers to come, the rounds. */
export function keeperChecklist(o: Pick<KeeperLineInput, "cost" | "auction" | "room" | "rounds" | "count" | "slot" | "teams" | "unit">): { title: string; line: string; ok: boolean }[] {
  return [
    o.auction
      ? { title: "Your Budget", line: `${fmtMoney(o.room, o.unit)} for ${plural(o.rounds, "spot")}`, ok: true }
      : { title: "Draft Order", line: o.slot != null ? `You pick ${ordinal(o.slot)} of ${o.teams}` : "Not set yet: the commissioner sets it", ok: o.slot != null },
    { title: "Keepers From Next Year", line: `Up to ${o.count}${o.cost === "none" ? ", free" : o.cost === "salary" ? ", each at his salary plus the league's raise" : ", each for a draft round"}`, ok: true },
    ...(o.auction ? [] : [{ title: "Rounds", line: String(o.rounds), ok: false }]),
  ];
}

/** A dynasty league's stage line. `tradeDeadline` and `draft` are the dynasty read's own dates. */
export function assetsLine(o: { stage: AssetsStage; team: string; total: number | null; rank: number | null; u25Rank: number | null; seasons: readonly number[]; tradeDeadline: DayAway | null; draft: DayAway | null; unit: string }): StageLine {
  const n = o.seasons.length;
  const span = n ? `${o.seasons[0]} to ${o.seasons[n - 1]}` : "";
  switch (o.stage) {
    case "in":
      return {
        k: "In Season",
        due: o.tradeDeadline ? dayAway(o.tradeDeadline) : "Season Under Way",
        calm: true,
        line: `${o.team} has ${fmtValue(o.total, o.unit)} of ${sevenWord(n)} Frank $${o.rank != null ? `, ${ordinal(o.rank)} in the league` : ""}${o.u25Rank != null ? `, and ${ordinal(o.u25Rank)} for players under 25` : ""}.`,
        info: `${o.tradeDeadline ? `Trade Deadline: ${o.tradeDeadline.day}. ` : ""}${capFirst(sevenWord(n))} Frank $ counts ${span}.`,
      };
    case "off":
      return {
        k: "Offseason",
        due: o.draft ? `Draft ${o.draft.day}` : "Trades Are Open",
        calm: true,
        line: `Rosters carried over.${o.draft ? ` The spring draft is ${o.draft.day}; the best players on no roster, prospects included, go there.` : " Trades are open."}`,
        info: `${capFirst(sevenWord(n))} Frank $ now counts ${span}.`,
      };
    case "pre":
      return {
        k: "Before the Draft",
        due: o.draft ? dayAway(o.draft) : "Draft Not Scheduled",
        calm: true,
        line: `${o.draft ? `${o.draft.day}. ` : ""}Everyone you take stays year to year, so ${countWord(n)} seasons of value count, not just this one.`,
        info: "The commissioner sets the draft order before the draft.",
      };
    default:
      return { k: "Draft Live", due: "Live Now", calm: true, line: "", info: null };
  }
}

/** The checklist before a dynasty league's startup draft. */
export function assetsChecklist(o: { seasons: readonly number[] }): { title: string; line: string; ok: boolean }[] {
  const n = o.seasons.length;
  return [
    { title: "Draft Order", line: "Not set yet: the commissioner sets it", ok: false },
    { title: "Rounds", line: "The full roster, Minors included", ok: true },
    ...(n ? [{ title: "Values", line: `${capFirst(countWord(n))} seasons of Frank $, ${o.seasons[0]} to ${o.seasons[n - 1]}`, ok: true }] : []),
  ];
}

/** A draft live in the Draft Room: what is live and since when. */
export function foRoomLine(o: { kind: "keeper" | "dynasty"; auction: boolean; startup: boolean; startedAt: string | null }): RoomLine {
  const head = o.kind === "dynasty" && o.startup ? "Startup Draft Is Live" : o.auction ? "Auction Draft Is Live" : "Draft Is Live";
  const when = o.startedAt ? `Started ${fmtWhenEt(o.startedAt, { hour: "numeric", minute: "2-digit" })}` : "Under Way";
  const line = o.auction
    ? "Nominations, bids, money left and who has won whom are all in the Draft Room. Your keepers are below."
    : o.kind === "dynasty" && o.startup ? "The order, the clock, the picks and who is left are all in the Draft Room. Your team shows here when the draft ends."
    : "The order, the clock, the picks and who is left are all in the Draft Room. Your keepers are below.";
  const info = o.kind === "dynasty" ? "This section picks up when the draft ends: every team's value by season." : "This section picks up when the draft ends: your keepers for next year and every team's books.";
  return { head, when, line, info };
}

/** The head over a keeper team's players and the figure's name on its right. */
export function keeperHead(o: { stage: KeeperStage; season: number; salary: boolean; values: boolean }): { title: string; meta: string } {
  const meta = o.stage === "pre" ? "" : o.salary ? `${o.season} Salary` : o.values ? `${o.season} Frank $` : "";
  switch (o.stage) {
    case "pre": return { title: "My Team", meta };
    case "in": return { title: `My Keepers for ${o.season}`, meta };
    case "kd": return { title: "Pick My Keepers", meta };
    default: return { title: "My Keepers, Locked", meta };
  }
}

/** "Seven-Year Frank $": the head over a dynasty roster's figures. */
export const assetsMeta = (seasons: number, values: boolean): string => (values ? `${capFirst(countWord(seasons))}-Year Frank $` : "");

/** The empty players card. */
export function emptyPlayers(kind: "keeper" | "dynasty", stage: KeeperStage | AssetsStage): string {
  if (kind === "dynasty") return stage === "draft" ? "No players yet. Your team shows here when the startup draft ends." : "No players yet. Your roster fills at the startup draft.";
  return stage === "draft" ? "No keepers yet. Your team shows here when the draft ends." : stage === "pre" ? "No players yet. Your roster fills at the draft; keepers start next year." : "No players on this roster.";
}

/** The pool's head and the figure on its right. */
export function poolHead(o: { kind: "keeper" | "dynasty"; stage: KeeperStage | AssetsStage; season: number }): { title: string; meta: string; short: string } {
  if (o.kind === "dynasty" && o.stage === "off") return { title: "Prospects Not on a Roster", meta: "Prospect Rank", short: "Best Prospects Not on a Roster" };
  if (o.stage === "next") return { title: "Draft Pool", meta: `${o.season} Frank $`, short: "Best Players Thrown Back" };
  return { title: `Players by ${o.season} Frank $`, meta: "Frank $", short: `Best Players by ${o.season} Frank $` };
}

/** "seven-year" for the seasons a dynasty read values. */
const sevenWord = (n: number): string => `${countWord(n)}-year`;
