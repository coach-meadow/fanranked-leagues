/**
 * A past season's standings tallies (League History refactor, Oct 14 2026): what a past season's standings
 * print beside each team, read from the stored season (an import, or the shapes ./archivedSeason builds
 * from the archive and the league's own finals). Pure; PastStandings renders it. The arithmetic used to sit in the
 * component; it moved here unchanged, so every value prints exactly as before.
 */
import { regularSeasonOrder } from "./pastStandings";
import { gamesBack } from "./playoffOdds";
import { divisionStandings, h2hStandingsApply } from "./standings";
import { weekLetter, type WeekLetter } from "./matchupOrder";
import { fmtPct } from "./numberFormats";
import type { HistoryMatchups, HistoryStandingRow, HistoryStandings, HistoryTransactions } from "./historyShapes";

/** Each team's regular-season weeks in order, by team key: every game in a week not flagged playoff, byes skipped.
 *  The dots beside a past season's team names show the last five. */
export function regularSeasonResults(matchups: Pick<HistoryMatchups, "weeks"> | null | undefined): Map<string, WeekLetter[]> {
  const out = new Map<string, WeekLetter[]>();
  for (const w of matchups?.weeks ?? []) {
    if (w.playoff) continue;
    for (const g of w.games) {
      const r = g.result;
      if (!g.b || !r || r.kind === "bye" || r.notCounted) continue;
      const push = (k: string, letter: WeekLetter) => { const l = out.get(k) ?? []; l.push(letter); out.set(k, l); };
      push(g.a.teamKey, weekLetter(r, "a")); push(g.b.teamKey, weekLetter(r, "b"));
    }
  }
  return out;
}

/** The season's moves per team key: adds, drops, claims and trades (a trade counts once for each side), never a
 *  commissioner move. Null when the season imported no moves. A season played here counts its own (movesByTeam); a
 *  pasted one has none, so the table shows no count rather than a row of zeros. */
export function movesPerTeam(transactions: Pick<HistoryTransactions, "items"> | null | undefined): Map<string, number> | null {
  if (!transactions) return null;
  const out = new Map<string, number>();
  for (const m of transactions.items ?? []) {
    if (m.type === "commish") continue;
    const keys = m.type === "trade" && m.trade ? [m.trade.traderTeamKey, m.trade.tradeeTeamKey] : [m.teamKey];
    for (const k of keys) if (k) out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

/** A row's winning percentage, as the live standings print one (fmtPct: .625, 1.000): the import's own figure when it
 *  has one (Fantrax sends 0.826, Yahoo .826), else wins plus half the ties over games; "-" with no games. An import's
 *  text that is no number stays as it came. */
export function seasonPctText(r: Pick<HistoryStandingRow, "pct" | "wins" | "losses" | "ties">): string {
  if (r.pct != null) return r.pct.trim() !== "" && Number.isFinite(Number(r.pct)) ? fmtPct(r.pct) : r.pct;
  const g = r.wins + r.losses + r.ties;
  return g ? fmtPct((r.wins + r.ties / 2) / g) : "-";
}

/** Games back of the regular-season leader ("1.5"), "-" for the leader, a team level with it or ahead, and every row
 *  of a table whose leader or own archive line read as no record (that row shows its own words instead). */
export function seasonGamesBackText(lead: HistoryStandingRow | null | undefined, r: HistoryStandingRow): string {
  if (!lead || lead.line != null || r.line != null) return "-";
  const v = gamesBack({ w: lead.wins, l: lead.losses }, { w: r.wins, l: r.losses });
  return v <= 0 ? "-" : v % 1 === 0 ? String(v) : v.toFixed(1);
}

/** One team in a past season's regular-season table. `moves` is null when the season stores no moves. */
export interface PastStandingLine { row: HistoryStandingRow; pct: string; gb: string; moves: number | null; results: WeekLetter[] }

/** The parts of the season read (archivedSeasonDetail, through the history parts) the table reads. */
export interface PastSeasonParts { standings?: HistoryStandings | null; matchups?: Pick<HistoryMatchups, "weeks"> | null; transactions?: Pick<HistoryTransactions, "items"> | null; /** A season played here: moves per team key. */ movesByTeam?: Readonly<Record<string, number>> | null }

/**
 * A past season's regular-season table, best first (historyImport regularSeasonOrder: by record, or by points in a
 * season-points league), each team with its tallies. Empty when the season has no standings.
 */
export function pastStandingLines(season: PastSeasonParts | null | undefined): PastStandingLine[] {
  const rows = season?.standings?.rows ?? [];
  const ordered = regularSeasonOrder(rows, season?.standings?.format === "points");
  const results = regularSeasonResults(season?.matchups);
  const moves = movesPerTeam(season?.transactions) ?? (season?.movesByTeam ? new Map(Object.entries(season.movesByTeam)) : null);
  const lead = ordered[0];
  return ordered.map((row) => ({
    row,
    pct: seasonPctText(row),
    gb: seasonGamesBackText(lead, row),
    moves: moves ? moves.get(row.teamKey) ?? 0 : null,
    results: results.get(row.teamKey) ?? [],
  }));
}

/** A past season's table by division: the groups in order, each team's place in the whole league, the line under it. */
export interface PastDivisionTable<L> { groups: { label: string; lines: L[] }[]; place: Map<string, number>; note: string }

/** The division a season's row names. A Yahoo row keeps a bare division id, which is no name to show. */
const rowDivision = (r: HistoryStandingRow): string | null => {
  const name = String(r.division ?? "").trim();
  return name && !/^\d+$/.test(name) ? name : null;
};

/**
 * A past season's regular-season table by division, through the live table's one reading (divisionStandings). Each team sits
 * under the division its season row kept, so a league that realigned reads as it played. `lines` come best first and
 * keep that order inside a group, with games behind measured from the division leader. `order` is the league's saved
 * order; a division it no longer has follows, best team first. Null for a season with fewer than two named divisions,
 * or one that was not head-to-head (W010).
 */
export function pastDivisionTable<L extends { row: HistoryStandingRow; gb: string }>(lines: readonly L[], format: string | null | undefined, order: readonly string[] = []): PastDivisionTable<L> | null {
  if (!h2hStandingsApply(format)) return null;
  const played = new Set(lines.flatMap((l) => rowDivision(l.row) ?? []));
  if (played.size < 2) return null;
  const names = [...order.filter((n) => played.has(n)), ...[...played].filter((n) => !order.includes(n))];
  const assignments = Object.fromEntries(lines.flatMap((l) => {
    const i = names.indexOf(rowDivision(l.row) ?? "");
    return i < 0 ? [] : [[l.row.teamKey, i] as const];
  }));
  const read = divisionStandings(lines.map((line) => ({ franchiseId: line.row.teamKey, line })), { names, assignments }, { playoffTeams: 0, winnersFirst: false, started: true });
  return {
    groups: read.groups.map((g) => ({ label: g.label, lines: g.rows.map(({ line }) => ({ ...line, gb: seasonGamesBackText(g.rows[0].line.row, line.row) })) })),
    place: read.place,
    note: `The number is each team's place in the whole league. ${read.note}`,
  };
}
