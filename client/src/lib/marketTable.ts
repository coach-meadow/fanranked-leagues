/**
 * The open leagues table on Join a League: what each cell and expanded line of a
 * league says, and how the list filters and sorts. The facts come from the server (shared/hosted/marketplace.ts
 * leagueFacts) with every name and price already in words, so this file needs none of the league rules. A row without them still reads, with a dash where a fact is missing.
 */
import { entriesClosed } from "@/pages/hosted/fun/poolEntries";
import {
  type MarketRow, clockText, groupFromParam, groupParam, hasOpening, isPoolKind, joinHref, marketFormat, pageOf, promoLine, roomDraftLine, scoringText, whenText,
} from "@/lib/marketLeague";

export type DraftFilter = "" | "live" | "slow" | "none";
export type StartFilter = "" | "today" | "week" | "set";
export type RunByFilter = "" | "fanranked" | "members";
export interface MarketFilters { format: string; runBy: RunByFilter; scoring: string; draft: DraftFilter; starts: StartFilter; showClosed: boolean }
export const NO_FILTERS: MarketFilters = { format: "", runBy: "", scoring: "", draft: "", starts: "", showClosed: false };

export type SortKey = "name" | "scoring" | "teams" | "roster" | "minors" | "dues" | "draft" | "seats";
export interface MarketSort { key: SortKey; dir: 1 | -1 }
/** Nearest to full first, so a league close to its draft fills. */
export const DEFAULT_SORT: MarketSort = { key: "seats", dir: -1 };
const ASCENDING_FIRST: SortKey[] = ["name", "scoring", "draft"];
/** A header click: the other way on the same column, else that column's natural first direction. */
export const nextSort = (now: MarketSort, key: SortKey): MarketSort =>
  now.key === key ? { key, dir: now.dir === 1 ? -1 : 1 } : { key, dir: ASCENDING_FIRST.includes(key) ? 1 : -1 };

export interface MarketFact { label: string; value: string }
/** One league as the table and the phone list print it. */
export interface MarketView {
  id: string; name: string; format: string; formatLabel: string;
  scoring: string; categories: number | null; teams: string; roster: string; minors: string; dues: string;
  /** The phone list's dues words, "$50 Dues"; null for a league with none. */
  duesLine: string | null;
  /** "Sat, Apr 24, 10:59 PM", "When Full", "Date Not Set" or "No Draft", and how it runs ("Live, 30 sec"). */
  draft: string; draftHow: string | null;
  /** "13 Open", "Full" or "Entries Closed", and "11 of 24 Taken". */
  seats: string; taken: string;
  closed: boolean; room: boolean; joinHref: string; viewHref: string;
  /** The commissioner's line about the league. */
  note: string | null;
  /** The expanded row: every fact the phone lists, and the ones the table has no column for. */
  facts: MarketFact[]; extraFacts: MarketFact[];
}

const DASH = "-";
/** Facts the table already shows in a column. */
const IN_COLUMNS = ["Roster Spots", "Minors Spots", "Pick Clock"];

const noDraft = (r: MarketRow) => isPoolKind(r.kind) || (r.state === "in_season" && !r.draftAt && !r.draftMode);

function draftCell(r: MarketRow, now: Date): string {
  if (r.room?.state === "open") return "When Full";
  if (r.room) return whenText(r.room.draftAt ?? r.draftAt, now)?.text ?? roomDraftLine(r.room, now) ?? "Date Not Set";
  if (noDraft(r)) return "No Draft";
  return whenText(r.draftAt, now)?.text ?? "Date Not Set";
}

function draftHow(r: MarketRow): string | null {
  if (!r.draftMode || noDraft(r)) return null;
  return [r.draftMode === "live" ? "Live" : "Slow", clockText(r.pickClockSeconds)].filter(Boolean).join(", ");
}

/** A format key by name, from any league that has it; a key no league has is spelled out ("best_ball" is Best Ball). */
const formatLabel = (rows: MarketRow[], key: string): string =>
  rows.find((r) => marketFormat(r) === key)?.formatGroup ?? key.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

const scoringOf = (r: MarketRow) => r.facts?.scoring ?? scoringText(r);

export function marketView(r: MarketRow, now: Date): MarketView {
  const f = r.facts;
  const closed = !hasOpening(r, now.getTime());
  const how = draftHow(r);
  const facts = ([
    ["Roster Spots", f?.rosterSpots], ["Minors Spots", f?.minorsSpots], ["Keepers", f?.keepers],
    ["Salary Cap", f?.salaryCap], ["Waivers", f?.waivers], ["Trade Review", f?.tradeReview],
    ["Pick Clock", how], ["Prize", promoLine(r)], ["Grand Prize", r.grandPrize?.on ? r.grandPrize.line : null],
    ["Managers", r.managers?.join(", ")],
  ] as [string, string | number | null | undefined][]).filter(([, v]) => v != null && v !== "").map(([label, v]) => ({ label, value: String(v) }));
  return {
    id: r.id, name: r.name, format: marketFormat(r), formatLabel: r.formatName ?? formatLabel([r], marketFormat(r)),
    scoring: scoringOf(r), categories: f?.categories ?? null,
    teams: r.entryOpen ? DASH : String(r.teamCount), roster: String(f?.rosterSpots ?? DASH), minors: String(f?.minorsSpots ?? DASH), dues: f?.duesText ?? DASH, duesLine: f?.duesText ? `${f.duesText} Dues` : null,
    draft: draftCell(r, now), draftHow: how,
    seats: entriesClosed(r.entries, now.getTime()) ? "Entries Closed" : closed ? "Full" : r.entryOpen ? "Open" : `${r.openSeats} Open`,
    taken: r.entryOpen ? `${r.members} In` : `${r.members} of ${r.teamCount} Taken`,
    closed, room: !!r.room, joinHref: joinHref(r), viewHref: pageOf(r),
    note: (r.note ?? "").trim() || r.blurb || null,
    facts, extraFacts: facts.filter((x) => !IN_COLUMNS.includes(x.label)),
  };
}

function matches(r: MarketRow, f: MarketFilters, now: Date): boolean {
  if (!f.showClosed && !hasOpening(r, now.getTime())) return false;
  if (f.format && marketFormat(r) !== f.format) return false;
  if (f.runBy && (r.hostedBy === "fanranked") !== (f.runBy === "fanranked")) return false;
  if (f.scoring && scoringOf(r) !== f.scoring) return false;
  if (f.draft && (f.draft === "none" ? !noDraft(r) : noDraft(r) || r.draftMode !== f.draft)) return false;
  if (f.starts) {
    if (!r.draftAt) return false;
    const at = new Date(r.draftAt);
    if (f.starts === "today" && at.toDateString() !== now.toDateString()) return false;
    if (f.starts === "week" && at.getTime() - now.getTime() > 7 * 86_400_000) return false;
  }
  return true;
}

/** How full, 0 to 1; null for open entry, which has no seats to fill. */
const filled = (r: MarketRow): number | null => (r.entryOpen || r.teamCount <= 0 ? null : r.members / r.teamCount);

function sortValue(r: MarketRow, key: SortKey): string | number | null {
  switch (key) {
    case "name": return r.name;
    case "scoring": return scoringOf(r);
    case "teams": return r.entryOpen ? null : r.teamCount;
    case "roster": return r.facts?.rosterSpots ?? null;
    case "minors": return r.facts?.minorsSpots ?? null;
    case "dues": return r.facts?.dues ?? null;
    case "draft": return r.draftAt ? Date.parse(r.draftAt) : null;
    case "seats": return filled(r);
  }
}

/** The leagues to list: the matches, any full or closed one last, then the sorted column, blanks after every value. */
export function marketTable(rows: MarketRow[], f: MarketFilters, sort: MarketSort, now: Date): MarketRow[] {
  const shut = (r: MarketRow) => Number(!hasOpening(r, now.getTime()));
  return rows.filter((r) => matches(r, f, now)).sort((a, b) => {
    if (shut(a) !== shut(b)) return shut(a) - shut(b);
    const x = sortValue(a, sort.key), y = sortValue(b, sort.key);
    if (x == null || y == null) { if (x !== y) return x == null ? 1 : -1; }
    else {
      const d = typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
      if (d) return d * sort.dir;
    }
    return (filled(b) ?? 0) - (filled(a) ?? 0);
  });
}

const FORMAT_ORDER = ["dynasty", "keeper", "redraft", "best_ball", "playoff_draft", "october_box", "one_and_done", "long_ball", "guillotine"];
const inOrder = (order: string[], found: Iterable<string>) => {
  const all = Array.from(new Set(found));
  return [...order.filter((k) => all.includes(k)), ...all.filter((k) => !order.includes(k))];
};

export interface FormatChoice { key: string; label: string; count: number }
/** The format buttons, each with how many leagues it would list under the other filters. One with none is left out, unless it is on. */
export function formatChoices(rows: MarketRow[], f: MarketFilters, now: Date): FormatChoice[] {
  const under = rows.filter((r) => matches(r, { ...f, format: "" }, now));
  const kinds = inOrder(FORMAT_ORDER, [...under.map(marketFormat), ...(f.format ? [f.format] : [])]);
  return [{ key: "", label: "All", count: under.length }, ...kinds.map((k) => ({ key: k, label: formatLabel(rows, k), count: under.filter((r) => marketFormat(r) === k).length }))];
}

/** The scorings on the page, for the Scoring filter. */
export const scoringChoices = (rows: MarketRow[]): string[] => inOrder(["H2H Categories", "H2H Points", "Roto", "Points"], rows.map(scoringOf));

/** The ?type= a set of filters is linked by (the Open Now strip's See All links), and the filters a ?type= opens with. */
export const typeOfFilters = (f: MarketFilters): string | null =>
  f.runBy ? groupParam(f.runBy) : f.format === "best_ball" ? groupParam("rooms") : null;
export function filtersOfType(type: string | null): Pick<MarketFilters, "format" | "runBy"> {
  const g = groupFromParam(type);
  return { format: g === "rooms" ? "best_ball" : "", runBy: g && g !== "rooms" ? g : "" };
}
