import { siteName } from "../../league-site/identity";
/**
 * The Team Log: a running list of every player who started for a
 * team over a period, each with the stats he piled up on the days he was in its starting lineup. Its lines are the
 * counted lines the Stats view's Total row adds up (seasonEngine.teamCountedLines), so the log's Total rows are that
 * Total. A player the team traded or dropped stays on the log for the days he started for it.
 *
 * Pure: the game counting behind each row (games in the lineup, games on the team, % used, the calendar run), how he
 * came to the team and how he left, and the row order. The team-day route reads the ledger and the roster history
 * (server/hosted/fun/lineupLog.ts); this module counts.
 *
 * Only a day he played counts. A day off, or a day he sat, counts for neither the lineup nor the team.
 *
 * Not in Your Lineup: the same log over the days each player was on the team and out of its
 * starting lineup (the bench, the injured list, the minors). Days on another team are in neither.
 */
import { fmtIsoMonthDay, shiftIsoDay } from "./etTime";
import type { SideTotals } from "./teamDayTotals";
import type { HistoryDraftPick, HistoryMove } from "./historyShapes";

/** The Team tab view the team-day route answers with the log (`view=log`). */
export const TEAM_LOG_VIEW = "log";

/**
 * One calendar day of a player's run: he played from the starting lineup, he played from the bench, he was on the team
 * and did not play (never counted), he was not on the team, or not a scored day.
 */
export const LOG_DAY = { lineup: "L", bench: "B", idle: "N", off: "-", none: "." } as const;
export type LogDayMark = (typeof LOG_DAY)[keyof typeof LOG_DAY];

export interface LogDays {
  /** Games he played on scored days in the starting lineup. */
  inLineup: number;
  /** Games he played on scored days on the team, the lineup's included. */
  onTeam: number;
  /** One LOG_DAY mark per calendar day from the log's first day to its last. */
  cal: string;
}

/**
 * Each counted player's games over the log's scored days (`days`, any order). A day `countedByDay` lists him is a
 * lineup day; a day `held` says the team had him, or a lineup day, is a day on the team; `games` says how many games
 * he played that day (a doubleheader is two), and a day with none counts for neither. Absent: every day is one game
 * (a Yahoo season added up before the log kept the days each player played). `canonical` maps a two-way partner
 * record to the roster record whose days it shares; `games` is asked for the canonical id. Keyed by every id counted
 * on at least one day, and every id in `also` (players the team held who never started: Not in Your Lineup).
 */
export function logDays(days: readonly string[], countedByDay: ReadonlyMap<string, readonly string[]>, held: (playerId: string, day: string) => boolean, canonical: (playerId: string) => string = (id) => id, games?: (playerId: string, day: string) => number, also: Iterable<string> = []): Map<string, LogDays> {
  const scored = Array.from(new Set(days)).sort();
  const out = new Map<string, LogDays>();
  if (scored.length === 0) return out;
  const isScored = new Set(scored);
  const lineup = new Set<string>();
  const ids = new Set<string>(also);
  for (const day of scored) for (const id of countedByDay.get(day) ?? []) { ids.add(id); lineup.add(`${canonical(id)}|${day}`); }
  const run: string[] = [];
  for (let d = scored[0]; d <= scored[scored.length - 1]; d = shiftIsoDay(d, 1)) run.push(d);
  for (const id of Array.from(ids)) {
    const who = canonical(id);
    let inLineup = 0, onTeam = 0, cal = "";
    for (const day of run) {
      if (!isScored.has(day)) { cal += LOG_DAY.none; continue; }
      const inLine = lineup.has(`${who}|${day}`);
      if (!inLine && !held(who, day)) { cal += LOG_DAY.off; continue; }
      const g = games ? games(who, day) : 1;
      if (g <= 0) { cal += LOG_DAY.idle; continue; }
      onTeam += g;
      if (inLine) { inLineup += g; cal += LOG_DAY.lineup; } else cal += LOG_DAY.bench;
    }
    out.set(id, { inLineup, onTeam, cal });
  }
  return out;
}

/**
 * Each scored day, the players in `ids` the team held out of its starting lineup (Not in Your Lineup), for reading
 * their lines over those days. `held` and the lineup are asked for the canonical id, as in logDays.
 */
export function benchByDay(days: readonly string[], countedByDay: ReadonlyMap<string, readonly string[]>, ids: readonly string[], held: (playerId: string, day: string) => boolean, canonical: (playerId: string) => string = (id) => id): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const day of Array.from(new Set(days))) {
    const lineup = new Set((countedByDay.get(day) ?? []).map(canonical));
    out.set(day, ids.filter((id) => { const who = canonical(id); return !lineup.has(who) && held(who, day); }));
  }
  return out;
}

/** His games on the team out of its starting lineup. */
export const benchGames = (d: Pick<LogDays, "inLineup" | "onTeam">): number => d.onTeam - d.inLineup;

/** % Used: his games in the lineup out of his games on the team, whole; null with no games on the team. */
export function pctUsed(d: Pick<LogDays, "inLineup" | "onTeam">): number | null {
  return d.onTeam > 0 ? Math.round((d.inLineup / d.onTeam) * 100) : null;
}

/**
 * How a player came to the team.
 * "start": on the team on the season's first day, not in its draft (a Yahoo season); "import": on the roster the league
 * brought to FanRanked; "added": a move the history has no kind for.
 */
export type LogCame = "draft" | "keeper" | "trade" | "waiver" | "free_agent" | "commissioner" | "reversal" | "start" | "import" | "added";
/** How he left: traded, dropped, sent back by a reversed trade, or with the team at the season's end (a Yahoo season). */
export type LogLeft = "traded" | "dropped" | "reversal" | "season_end";

/** One stay with the team: how and when he came, how and when he left (`left` null: still on the team). `on` and `off`
 *  are null when the history has no date; `from` and `to` name the other team in a trade. */
export interface LogStay {
  came: LogCame; on: string | null; from?: string | null;
  left: LogLeft | null; off?: string | null; to?: string | null;
}

/** A ledger stint's way in (hosted_roster_history.via) as a LogCame. */
const CAME_BY_VIA: Record<string, LogCame> = {
  draft: "draft", keeper: "keeper", trade: "trade", waiver: "waiver", free_agent: "free_agent", add: "free_agent",
  commissioner: "commissioner", reversal: "reversal", import: "import",
};

export interface LogStint { franchiseId: string; playerId: string; from: string; to: string | null; via: string }

/**
 * A player's stays with the team (`stints`: his stints with every team) that touch the log's days [`first`, `last`],
 * oldest first. He came the way the stint opened, from the team whose stint closed that day in a trade; he left traded
 * (or sent back) when another team's stint opened by trade (or reversal) the day his closed, else dropped. `teamName`
 * names the other team.
 */
export function logStays(franchiseId: string, stints: readonly LogStint[], first: string, last: string, teamName: (franchiseId: string) => string | null): LogStay[] {
  const other = stints.filter((s) => s.franchiseId !== franchiseId);
  return stints
    .filter((s) => s.franchiseId === franchiseId && s.from <= last && (s.to == null || s.to > first))
    .sort((a, b) => a.from.localeCompare(b.from))
    .map((s) => {
      const came = CAME_BY_VIA[s.via] ?? "added";
      const stay: LogStay = { came, on: s.from, left: null };
      if (came === "trade" || came === "reversal") {
        const gave = other.find((o) => o.to === s.from);
        if (gave) stay.from = teamName(gave.franchiseId);
      }
      if (s.to != null) {
        const took = other.find((o) => o.from === s.to && (o.via === "trade" || o.via === "reversal"));
        stay.left = took ? (took.via === "trade" ? "traded" : "reversal") : "dropped";
        stay.off = s.to;
        if (took) stay.to = teamName(took.franchiseId);
      }
      return stay;
    });
}

/** The runs of days in a set of dates (any order): each unbroken run's first and last day, oldest first. */
export function dayRuns(days: Iterable<string>): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (const d of Array.from(new Set(days)).sort()) {
    const run = out[out.length - 1];
    if (run && shiftIsoDay(run.to, 1) === d) run.to = d; else out.push({ from: d, to: d });
  }
  return out;
}

/** A move this close to a stay's first day, or the day after its last, is the move that made it. */
const MOVE_NEAR_DAYS = 3;

/**
 * A player's stays with the team in a season played on Yahoo: each run of days the Yahoo Team Log has him on it
 * (`runs`), between the season's `first` and `last` days. He came by the season's imported move bringing him to one of
 * the team's keys within a few days (a trade, a waiver claim, a free agent pickup, a commissioner's move), else drafted
 * by the team (on the first day, in its draft) or on the team from the first day; he left by a move sending him from
 * the team (a trade, else a drop), or was with the team at the season's end. `teamName` names a Yahoo team key.
 */
export function yahooStays(runs: readonly { from: string; to: string }[], season: {
  first: string; last: string; yahooId: string; keys: ReadonlySet<string>; moves: readonly HistoryMove[];
  picks: readonly HistoryDraftPick[]; draftAt: string | null; teamName: (teamKey: string | null) => string | null;
}): LogStay[] {
  const ms = (iso: string) => Date.parse(`${iso.slice(0, 10)}T12:00:00Z`);
  const near = (at: string | null, day: string) => at == null || Math.abs(Date.parse(at) - ms(day)) <= MOVE_NEAR_DAYS * 86_400_000;
  const mine = (key: string | null | undefined) => !!key && season.keys.has(key);
  const moved = (day: string, side: "to" | "from") => {
    for (const m of season.moves) {
      if (!near(m.at, day)) continue;
      const x = m.players.find((p) => p.yahooPlayerId === season.yahooId && mine(p[side]?.teamKey));
      if (x) return { m, x };
    }
    return null;
  };
  return runs.map((run) => {
    let stay: LogStay;
    const inMove = moved(run.from, "to");
    if (inMove) {
      const { m, x } = inMove;
      const came: LogCame = m.type === "trade" || x.move === "trade" ? "trade" : m.type === "commish" ? "commissioner"
        : x.from?.type === "waivers" ? "waiver" : x.from?.type === "freeagents" ? "free_agent" : "added";
      stay = { came, on: run.from, left: null };
      if (came === "trade") stay.from = x.from?.name ?? season.teamName(x.from?.teamKey ?? null);
    } else if (run.from === season.first && season.picks.some((p) => p.yahooPlayerId === season.yahooId && mine(p.teamKey))) {
      stay = { came: "draft", on: season.draftAt ? season.draftAt.slice(0, 10) : null, left: null };
    } else stay = { came: run.from === season.first ? "start" : "added", on: run.from, left: null };
    if (run.to >= season.last) stay.left = "season_end";
    else {
      const off = shiftIsoDay(run.to, 1);
      const outMove = moved(off, "from");
      const traded = !!outMove && (outMove.m.type === "trade" || outMove.x.move === "trade");
      stay.left = traded ? "traded" : "dropped";
      stay.off = off;
      if (traded) stay.to = outMove!.x.to?.name ?? season.teamName(outMove!.x.to?.teamKey ?? null);
    }
    return stay;
  });
}

/**
 * A stay in words for the calendar popup: "Drafted, Mar 20", "Trade from Beta, Jun 1", "Dropped, Aug 2". `left` is null
 * while he is still on the team or was with it at the season's end: nothing to say he was let go. A
 * date outside `year` (the log's season) carries its year.
 */
export function stayText(stay: LogStay, year: number): { came: string; left: string | null } {
  const when = (iso: string | null | undefined) => (iso ? `, ${fmtIsoMonthDay(iso)}${Number(iso.slice(0, 4)) !== year ? `, ${iso.slice(0, 4)}` : ""}` : "");
  const team = (dir: "from" | "to", name: string | null | undefined) => (name ? ` ${dir} ${name}` : "");
  const came: Record<LogCame, string> = {
    draft: "Drafted", keeper: "Kept", trade: `Trade${team("from", stay.from)}`, waiver: "Waiver claim", free_agent: "Free agent pickup",
    commissioner: "Added by the commissioner", reversal: `Back from a reversed trade${team("from", stay.from)}`,
    start: "On your team on the season's first day", import: `On your roster when the league came to ${siteName()}`, added: "Added",
  };
  const noDate = stay.came === "start" || stay.came === "import";
  const left = stay.left == null || stay.left === "season_end" ? null
    : `${{ traded: `Trade${team("to", stay.to)}`, dropped: "Dropped", reversal: `Sent back by a reversed trade${team("to", stay.to)}` }[stay.left]}${when(stay.off)}`;
  return { came: `${came[stay.came]}${noDate ? "" : when(stay.on)}`, left };
}

/** One logged player as team-day sends him (`log.hitters`, `log.pitchers`), shaped like a roster row's stat cells. */
export interface LineupLogRow {
  playerId: string; name: string; team: string | null; positions: string[]; pitcher: boolean;
  /** `playerId` is a FanRanked player (his name opens his card). A player from a Yahoo season FanRanked has no match for
   *  is keyed by his Yahoo id and shows his name only. */
  linked: boolean;
  /** His stays with the team over the log's days, oldest first (the calendar popup). */
  stays: LogStay[];
  /** Games he played in the lineup and on the team (logDays), and the one out of the other. */
  inLineup: number; onTeam: number; pct: number | null;
  /** One LOG_DAY mark per calendar day from the log's `from` to its `to`. */
  cal: string;
  /** Has a counted line (a starter who never batted or pitched has none: his cells read "-"). Not in Your Lineup: his
   *  line from the days he was out of it. */
  played: boolean;
  stats: Record<string, number | null>;
  box: Record<string, number | null>;
  points: number | null;
}

/**
 * The Team Log over the days the Total counts: the first and last scored day and how many (null and 0 with none).
 * `source` "yahoo": a season the league played on Yahoo, read from the Yahoo Team Log (History Tools).
 */
export interface LineupLog {
  from: string | null; to: string | null; days: number;
  source?: "yahoo";
  hitters: LineupLogRow[]; pitchers: LineupLogRow[];
  /** Not in Your Lineup; null (or absent) when the season's lines don't have it yet (a Yahoo season not yet added up
   *  again under TEAM_LOG_LINES 3). */
  bench?: LogBench | null;
}

/**
 * Not in Your Lineup: each player who played a game for the team out of its starting lineup, his row's stats from those
 * games, most of them first, and the Total rows those lines add up to.
 */
export interface LogBench {
  hitters: LineupLogRow[]; pitchers: LineupLogRow[];
  totals: { hitters: SideTotals; pitchers: SideTotals };
}

/** The log's order: most games in the lineup first, then by name. */
export function byLineupDays<T extends { inLineup: number; name: string }>(a: T, b: T): number {
  return b.inLineup - a.inLineup || a.name.localeCompare(b.name);
}

/** Not in Your Lineup's order: most games out of the lineup first, then by name. */
export function byBenchGames<T extends { inLineup: number; onTeam: number; name: string }>(a: T, b: T): number {
  return benchGames(b) - benchGames(a) || a.name.localeCompare(b.name);
}

/** Who Did It: every player's part of the team's total in one counting stat, most first. `share` is his percent of the
 *  total (null with none); `bar` his amount against the leader's, 0 to 1. */
export function logShares(rows: readonly LineupLogRow[], total: number, amount: (r: LineupLogRow) => number): { row: LineupLogRow; value: number; share: number | null; bar: number }[] {
  const list = rows.map((row) => ({ row, value: amount(row) })).sort((a, b) => b.value - a.value || a.row.name.localeCompare(b.row.name));
  const top = Math.max(0, ...list.map((x) => x.value));
  return list.map((x) => ({ ...x, share: total > 0 ? Math.round((x.value / total) * 100) : null, bar: top > 0 ? Math.max(0, x.value) / top : 0 }));
}
