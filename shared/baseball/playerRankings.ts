/**
 * Baseball player page, Rankings tab: the pure shaping behind its modules
 * (Where Every Expert Has Him, Rank Over Time KPIs, Every Board Over Time).
 * The client maps over what these return; it never decides which ranks to
 * show, what is off the chart, what is stale or which value is a season best.
 * What only the player page shows (the expert ladder, the full boards table) is ./playerPageRankings.ts.
 */
import type { PlayerComparison, SourceRanking } from "../schema";
import { isSourceStale, redraftListCutoff, stalenessWindowDays } from "../constants/staleness";
import { shownOnLeagueCard, sourcePageUrl } from "../rankings/sourceCredit";
import { shortDate } from "../playerStatsCard";
import type { BoardHistory, BoardHistoryLine, BoardMoveRow, BoardMoves, PlayerPageHeader, PlayerSummary } from "./playerPage";

export type RankingsMode = "dynasty" | "season_long" | "prospects";

/** One board in the expert ladder and its three-column list. */
export interface ExpertRow {
  id: string;
  name: string;
  /** Block label (shortSourceLabel): a short name, never initials ("FantraxHQ Dynasty" -> "FantraxHQ"). */
  label: string;
  url: string;
  author: string | null;
  /** Null when the board leaves him off (the consensus penalty row). */
  rank: number | null;
  /** How deep the board goes when it leaves him off ("outside their top 300"). */
  listSize: number | null;
  /** YYYY-MM-DD the board last changed its list. */
  updated: string;
  /** Out of the consensus for not updating inside the staleness window. */
  stale: boolean;
}

/** Board-type words dropped from the end of a block label; the full name stays in the list. */
const LABEL_SUFFIX = /(?:^|\s+)(Dynasty|Redraft|Season-Long|Rankings?|Prospects?|ROS|Top \d+)$/i;

/**
 * Short names for boards whose stripped name is long or generic. Every value
 * is a word a reader still recognizes: a block is
 * never cut to initials.
 */
const SHORT_LABEL: Record<string, string> = {
  "Prospects Live": "Pros Live",
  "Dynasty Guru": "Dyn Guru",
  HarryKnowsBall: "HKB",
  "NBC Sports": "NBC",
  "MLB Pipeline": "Pipeline",
  "Baseball Prospectus": "Prospectus",
  "Upside Prospect": "Upside",
  "Prospect Professor": "Prospect Prof",
  "Just Baseball": "Just Baseball",
  "Keith Law": "Keith Law",
  My: "My Board",
};

/**
 * The ladder block's label: the board's name without board-type words and a
 * leading "The"; for "Outlet - Person" boards the person (or model) after the
 * dash, so "Yahoo - Scott Pianowski" and "Yahoo Rankings" stay apart; then the
 * SHORT_LABEL map. "FantraxHQ Dynasty" -> "FantraxHQ", "The Athletic ROS Top
 * 250" -> "Athletic", "Prospects Live Dynasty" -> "Pros Live". Never empty.
 */
export function shortSourceLabel(name: string): string {
  const strip = (raw: string) => {
    let s = raw.replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+/g, " ").trim();
    while (LABEL_SUFFIX.test(s)) s = s.replace(LABEL_SUFFIX, "");
    return s.replace(/^The\s+/i, "").trim();
  };
  const [outlet, ...rest] = name.split(/\s+-\s+/);
  const byline = rest.length ? strip(rest.join(" - ")) : "";
  const s = byline || strip(outlet);
  return SHORT_LABEL[s] ?? (s || name);
}

export const isoDay = (d: string | Date | null | undefined): string => {
  if (!d) return "";
  const t = typeof d === "string" ? new Date(d) : d;
  return Number.isNaN(t.getTime()) ? "" : t.toISOString().slice(0, 10);
};

/**
 * The comparison payload's rows for one mode as ladder rows: ranked boards
 * best rank first (ties by name), then the boards that leave him off by name.
 * Stale is the consensus's own test (isSourceStale on the board's lastChangedAt).
 */
export function expertRowsOf(rankings: readonly SourceRanking[], mode: RankingsMode, now: Date = new Date()): ExpertRow[] {
  const rows = rankings.map((r): ExpertRow => ({
    id: r.source.id,
    name: r.source.name,
    label: shortSourceLabel(r.source.name),
    url: r.source.url,
    author: r.source.author ?? null,
    rank: r.isUnranked ? null : r.rank,
    listSize: r.isUnranked ? r.rank - 1 : null,
    // When the SOURCE last changed its list, not when we last re-scraped it.
    updated: isoDay(r.source.lastChangedAt ?? r.updatedAt),
    stale: isSourceStale(r.source.lastChangedAt, now, mode),
  }));
  return rows.sort((a, b) => {
    if ((a.rank == null) !== (b.rank == null)) return a.rank == null ? 1 : -1;
    return (a.rank ?? 0) - (b.rank ?? 0) || a.name.localeCompare(b.name);
  });
}

/* ---- The league player card's Rankings tab ---- */

/**
 * The day a board last changed his rank: the date of the last sample on its line whose rank differs from the one before,
 * else its first sample (he has held one rank all season). Null without a line.
 */
export function rankSetDateOf(history: readonly { date: string; rank: number | null }[]): string | null {
  if (!history.length) return null;
  let at = history[0].date.slice(0, 10);
  for (let i = 1; i < history.length; i++) if (history[i].rank !== history[i - 1].rank) at = history[i].date.slice(0, 10);
  return at;
}

/**
 * Why a stale board is out of the consensus, in the words of the rule that made it stale (shared/constants/staleness.ts
 * isSourceStale): a redraft list from before this off-season's cutoff is last year's list; any other list has not
 * changed inside the window that applies today. Null for a board that is not stale.
 */
export function staleBoardTagOf(updated: string, mode: RankingsMode, now: Date = new Date()): string | null {
  if (!updated || !isSourceStale(updated, now, mode)) return null;
  const cutoff = redraftListCutoff(now, mode);
  if (cutoff && new Date(updated).getTime() < cutoff.getTime()) return `Still a ${cutoff.getUTCFullYear()} list`;
  return `Not updated in ${stalenessWindowDays(now, mode)} days`;
}

/** A board's 30-day move in the card's table: up or down by spots, even, a move on or off his list, or none on record. */
export interface BoardMoveCell {
  tone: "up" | "down" | "even" | "none";
  text: string;
}

/** One row of the card's Every Board table. */
export interface CardBoardRow {
  id: string;
  name: string;
  /** The board's own page (sourcePageUrl); null when it has none to link. */
  url: string | null;
  rank: number | null;
  /** The day the board last changed his rank (rankSetDateOf), else the day it last changed its list. */
  rankSet: string | null;
  move: BoardMoveCell;
  stale: boolean;
  /** Why a stale board is out of the consensus (staleBoardTagOf); null for a live one. */
  staleTag: string | null;
}

const rankText = (r: number | null) => (r == null ? "NR" : `#${r}`);

/** A board's move from its Board Moves row: "▲30", "▼5", "even", "NR to #4"; "-" where the read has no row for it. */
export function boardMoveCellOf(row: BoardMoveRow | undefined): BoardMoveCell {
  if (!row) return { tone: "none", text: "-" };
  if (row.delta == null) return row.from == null && row.to == null ? { tone: "none", text: "-" } : { tone: row.to == null ? "down" : "up", text: `${rankText(row.from)} to ${rankText(row.to)}` };
  if (row.delta > 0) return { tone: "up", text: `▲${row.delta}` };
  if (row.delta < 0) return { tone: "down", text: `▼${-row.delta}` };
  return { tone: "even", text: "even" };
}

/**
 * The card's Every Board table for one mode: the boards in expertRowsOf's order, each with the day it last changed his
 * rank (its line in board-history, else the day it last changed its list), its move from Board Moves and, for a stale
 * board, the tag that says why the consensus leaves it out. A source held off the league card (shownOnLeagueCard,
 * shared/rankings/sourceCredit.ts) is left out.
 */
export function cardBoardRowsOf(rows: readonly ExpertRow[], lines: readonly BoardHistoryLine[], moves: readonly BoardMoveRow[], mode: RankingsMode, now: Date = new Date()): CardBoardRow[] {
  const lineOf = new Map(lines.map((l) => [l.sourceId, l]));
  const moveOf = new Map(moves.map((m) => [m.sourceId, m]));
  return rows.filter((r) => shownOnLeagueCard(r)).map((r) => {
    const line = lineOf.get(r.id);
    return {
      id: r.id,
      name: r.name,
      url: sourcePageUrl(r.url),
      rank: r.rank,
      rankSet: (line ? rankSetDateOf(line.history) : null) ?? (r.updated || null),
      move: r.stale ? { tone: "none", text: "-" } : boardMoveCellOf(moveOf.get(r.id)),
      stale: r.stale,
      staleTag: r.stale ? staleBoardTagOf(r.updated, mode, now) : null,
    };
  });
}

/** What Moved under Rank Over Time: each board that moved him, biggest move first, and the average board rank's line. */
export interface WhatMoved {
  boards: { name: string; text: string }[];
  /** "8.0, unchanged over 30 days" or "11.0 to 8.0 since Nov 11"; null without both ends. */
  average: string | null;
  /** The line under an empty list. */
  empty: string;
}

/** The boards What Moved lists, in its order (biggest move first), each with the words printed after its name: the rows
 *  of Board Moves that moved him, less the sources held off the league card (shownOnLeagueCard). */
export function whatMovedRowsOf(m: BoardMoves | null | undefined): { row: BoardMoveRow; text: string }[] {
  if (!m) return [];
  const since = shortDate(m.since);
  return m.rows
    .filter((r) => r.from !== r.to && shownOnLeagueCard({ name: r.source }))
    .sort((a, b) => (b.delta == null ? -1 : Math.abs(b.delta)) - (a.delta == null ? -1 : Math.abs(a.delta)) || a.source.localeCompare(b.source))
    .map((row) => ({ row, text: `${rankText(row.from)} to ${rankText(row.to)} since ${since}` }));
}

/** Board Moves as the card's What Moved list (the same read the player page's Board Moves card draws), less the sources
 *  held off the league card (shownOnLeagueCard). */
export function whatMovedOf(m: BoardMoves | null | undefined): WhatMoved {
  if (!m) return { boards: [], average: null, empty: "No board moves on record." };
  const since = shortDate(m.since);
  const span = m.reason === "il" ? "since the injury" : "over 30 days";
  const a = m.average;
  const average = a.from == null || a.to == null ? null : Math.abs(a.to - a.from) < 0.05 ? `${a.to.toFixed(1)}, unchanged ${span}` : `${a.from.toFixed(1)} to ${a.to.toFixed(1)} since ${since}`;
  return {
    boards: whatMovedRowsOf(m).map(({ row, text }) => ({ name: row.source, text })),
    average,
    empty: `No live board moved him since ${since}.`,
  };
}

/** What Moved as rows of a name and its change, with when it counts from said once: the desktop hosted
 *  card. The same boards and order as whatMovedOf.
 */
export function whatMovedColumnsOf(m: BoardMoves | null | undefined): { since: string | null; rows: { name: string; change: string }[]; empty: string | null } {
  if (!m) return { since: null, rows: [], empty: "No board moves on record." };
  const since = m.reason === "il" ? `Since the injury, ${shortDate(m.since)}` : `Since ${shortDate(m.since)}`;
  const rows = whatMovedRowsOf(m).map(({ row }) => ({ name: row.source, change: `${rankText(row.from)} to ${rankText(row.to)}` }));
  const { from, to } = m.average;
  return {
    since,
    rows: from == null || to == null ? rows : [...rows, { name: "Average Board Rank", change: Math.abs(to - from) < 0.05 ? `${to.toFixed(1)}, even` : `${from.toFixed(1)} to ${to.toFixed(1)}` }],
    empty: rows.length ? null : `No live board moved him since ${shortDate(m.since)}.`,
  };
}

/** One of the four tiles over the card's Rankings tab. */
export interface RankTile {
  label: string;
  value: string;
  sub: string;
  /** The staff board's own color. */
  staff: boolean;
}

/** His market ADP as the card reads it: the blend and each site in order (GET /api/players/:id/market-adp, server/baseball/adpHistory.ts playerMarketAdp). */
export interface CardMarketAdp {
  adp: number | null;
  sites: { site: string; adp: number; asOf: string | null }[];
}

/** An ADP as the draft room prints it, to two decimals at most: 1.02, 1.3, 14. */
export const adpText = (adp: number) => String(Math.round(adp * 100) / 100);

/** The Staff Board tile's words for the staff rank against the consensus: "4 spots above consensus", "even with consensus". */
export function staffVsConsensusText(vs: NonNullable<PlayerPageHeader["staff"]>["vsConsensus"] | null | undefined): string | null {
  if (!vs) return null;
  return vs.direction === "even" ? "even with consensus" : `${vs.spots} ${vs.spots === 1 ? "spot" : "spots"} ${vs.direction} consensus`;
}

/**
 * The Rankings tab's four tiles from the player page's read (header, summary, comparison), the staff board's history and
 * his market ADP: Staff Board, Dynasty Consensus, Redraft Consensus, Market ADP. A tile with nothing to show says why.
 */
export function rankTilesOf(x: {
  header: PlayerPageHeader | undefined;
  summary: PlayerSummary | undefined;
  comparison: Pick<PlayerComparison, "ordinalDynasty" | "consensusDynasty">;
  staffHistory: readonly { date: string; rank: number }[];
  adp: CardMarketAdp | null | undefined;
}): RankTile[] {
  const { header, summary, comparison, staffHistory, adp } = x;
  const pos = summary?.primaryPos ?? null;
  const staff = header?.staff ?? null;
  const staffSet = rankSetDateOf(staffHistory.map((h) => ({ date: h.date, rank: h.rank })));
  const staffSub = staff
    ? [
        staff.posRank != null && pos ? `${pos} #${staff.posRank}` : null,
        staffVsConsensusText(staff.vsConsensus),
        staffSet ? shortDate(staffSet) : null,
      ].filter(Boolean).join(" · ")
    : "Not on the staff board";
  const dyn = header?.dynasty;
  const dynRank = comparison.ordinalDynasty ?? comparison.consensusDynasty;
  const dynSub = dyn && dyn.averageRank != null
    ? [`Avg ${dyn.averageRank.toFixed(1)} across ${dyn.boards} ${dyn.boards === 1 ? "board" : "boards"}`, dyn.range ? `range ${dyn.range.min} to ${dyn.range.max}` : null].filter(Boolean).join(" · ")
    : "No dynasty board ranks him";
  const live = summary?.redraftLive;
  const redraftPos = header?.redraft.posRank;
  const redraftSub = live?.rank != null
    ? [`Median of ${live.boardsRanking} live ${live.boardsRanking === 1 ? "board" : "boards"}`, redraftPos != null && pos ? `${pos} #${redraftPos}` : null].filter(Boolean).join(" · ")
    : "No live redraft board ranks him";
  const sites = adp?.sites ?? [];
  return [
    { label: "Staff Board", value: staff ? `#${staff.rank}` : "-", sub: staffSub, staff: !!staff },
    { label: "Dynasty Consensus", value: dynRank != null ? `#${dynRank}` : "-", sub: dynSub, staff: false },
    { label: "Redraft Consensus", value: live?.rank != null ? `#${live.rank}` : "-", sub: redraftSub, staff: false },
    {
      label: "Market ADP",
      value: adp?.adp != null ? adp.adp.toFixed(1) : "-",
      sub: adp?.adp != null ? sites.map((s) => `${s.site} ${adpText(s.adp)}`).join(" · ") || "The draft room's blend" : "No market ADP for him yet",
      staff: false,
    },
  ];
}

/** The views under the tiles: each board type with its count of the boards the card lists (shownOnLeagueCard), and ADP by
 *  Site; a view with nothing to show is off and says why. */
export type CardRankView = "dynasty" | "season_long" | "adp";
export function rankViewChipsOf(comparison: Pick<PlayerComparison, "dynastyRankings" | "seasonLongRankings">, adp: CardMarketAdp | null | undefined): { key: CardRankView; label: string; off: string | null }[] {
  const boards = (n: number) => `${n} ${n === 1 ? "Board" : "Boards"}`;
  const shown = (list: readonly SourceRanking[]) => list.filter((x) => shownOnLeagueCard(x.source)).length;
  const d = shown(comparison.dynastyRankings), r = shown(comparison.seasonLongRankings);
  return [
    { key: "dynasty", label: `Dynasty (${boards(d)})`, off: d ? null : "No dynasty board ranks him yet." },
    { key: "season_long", label: `Redraft (${boards(r)})`, off: r ? null : "No redraft board ranks him yet." },
    { key: "adp", label: "ADP by Site", off: adp?.sites.length ? null : "No site has a market ADP for him yet." },
  ];
}

/**
 * Rank Over Time on the card: the weekly line (the average board rank on a dynasty board, the median of the live boards
 * on a redraft one, as the player page draws them), the highest-to-lowest band, and the two points it labels: his
 * lowest week and his best.
 */
export function cardRankChartOf(h: BoardHistory): {
  line: { date: string; value: number | null }[];
  band: { date: string; lo: number | null; hi: number | null }[];
  pins: { date: string; value: number; label: string; tone: "low" | "best" }[];
  lineName: string;
} {
  const redraft = h.mode === "season_long";
  const ext = redraft ? h.median : h.average;
  const pins: { date: string; value: number; label: string; tone: "low" | "best" }[] = [];
  if (ext.worst && ext.best && ext.worst.date !== ext.best.date && ext.worst.rank !== ext.best.rank) pins.push({ date: ext.worst.date, value: ext.worst.value, label: `#${ext.worst.rank} ${shortDate(ext.worst.date)}`, tone: "low" });
  if (ext.best) pins.push({ date: ext.best.date, value: ext.best.value, label: `#${ext.best.rank} ${shortDate(ext.best.date)}`, tone: "best" });
  return {
    line: h.points.map((p) => ({ date: p.date, value: redraft ? p.median : p.average })),
    band: h.points.map((p) => ({ date: p.date, lo: p.lo, hi: p.hi })),
    pins,
    lineName: redraft ? "Median Live Board Rank, Weekly" : "Average Board Rank, Weekly",
  };
}
