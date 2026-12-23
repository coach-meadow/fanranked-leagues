/**
 * The days and the lines behind a team-day range (moved out of teamDay.ts unchanged, Dec 10 2026, so the Players tab's
 * views read the range and the lines My Team's views read): which range a query asks for, the days it covers once
 * Offseason Mode and the league's scored days have had their say, each player's line over them, and the window a cell
 * view scores. team-day (teamDay.ts) and the Players tab's views (playersViews.ts) both call it.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { StatLine } from "@shared/hosted/scoringFormats";
import type { DayWindow } from "@shared/hosted/calendar";
import { clampToWindows } from "@shared/hosted/calendar";
import { leagueScoringWindows } from "@shared/hosted/seasonWindow";
import type { SeasonModeInfo } from "@shared/hosted/seasonMode";
import { floorRead } from "@shared/hosted/scoringExtras";
import { cellViewAnswers, type TeamCellView } from "@shared/hosted/teamViewCells";
import { parseTeamDayRange, offseasonLinesRange, teamDayRangeLabel, teamDaySpanParam, statSpanFrom, FIRST_PAST_SEASON, FIRST_LOG_SEASON, type TeamDayRange } from "@shared/hosted/teamDayRange";
import { hostedScoringEvents } from "../../../shared/models/hostedScoring";
import { clockNow } from "../../lib/clock";
import { getRangeValueLines, getValueLines, seasonWithValueLines, preseasonReady } from "../frankValues";
import { seasonModeFor } from "../seasonMode";
import { addPerGame, demoCutWhere, playerTotals, playerGamesPlayed } from "../scoring/ledger";
import { ledgerRows } from "../scoring/foldedLedger";
import { etDate } from "../scoring/statSync";
import { windowFor as mlbSeasonWindow } from "../tradeHistoryValues";
import { isDynasty } from "./dynastyShell";
import { projectedTeamWindow, projectedNextSeason } from "./playersProjected";
import { rangeLinesFor } from "./rangeLines";
import type { CellViewInput } from "./teamViewCells";

type Db = typeof import("../../db").db;

/** The range as the answer names it. */
export interface TeamRangeView { kind: "stats" | "proj"; span: string | null; proj?: string; from: string; to: string; label: string }

/** What a team-day query's range comes to on its date. */
export interface TeamRange {
  /** The range the query asked for. */
  asked: TeamDayRange;
  /** The range the lines read (Offseason Mode's Season reads the season just played in full). */
  sel: TeamDayRange;
  seasonMode: SeasonModeInfo | null;
  /** Offseason Mode's Season, read in full: the answer still names the range asked. */
  offSeasonRead: boolean;
  statsRange: boolean;
  span: number | "season";
  /** A dynasty league's scored days, else null. */
  windows: DayWindow[] | null;
  /** The range cut to the scored days; null when none of it is scored. */
  clamped: DayWindow | null;
  /** A day outside the scored days: the player's MLB line, no fantasy points. */
  mlbOnly: boolean;
  lineFrom: string;
  lineTo: string;
  from: string;
  seasonYear: number;
  range: TeamRangeView;
}

/** The range a team-day query asks for on `date`, or `{ error }` for one it cannot ask for. */
export async function teamRangeOf(db: Db, league: any, query: { span?: unknown; proj?: unknown }, date: string, opts: { logOn: boolean }): Promise<TeamRange | { error: string }> {
  const dyn = isDynasty(league);
  // Stat range: the lines and totals cover today (the league ledger), or
  // the player's own MLB numbers for the last 7, 14 or 30 days ending on the date, his season, a past season (span=2025), or Frank's projection for a period
  // (proj=today|n7|ros). The roster, games, locks and lineups stay the date's own. shared/hosted/teamDayRange owns
  // the spans and labels (span=15 still answers, as 14).
  // The Team Log reads a season the league played on Yahoo back to its first one.
  const viewYear = Number(date.slice(0, 4));
  const firstPast = opts.logOn ? FIRST_LOG_SEASON : FIRST_PAST_SEASON;
  const asked = parseTeamDayRange(query, viewYear, firstPast);
  if ("error" in asked) return { error: asked.error };
  const seasonMode = dyn ? await seasonModeFor(db as any, league as any, clockNow()).catch(() => null) : null;
  // Offseason Mode's Season reads the season just played in full, the one the bar and the Rank and $ name
  // (offseasonLinesRange, Dec 4 2026): not the date's own year from the league ledger, which after a rollover or in a
  // league imported with no ledger days reads nothing ("-/-"). The season is the one seasonValuesFor names by default.
  const playedSeason = seasonMode?.mode === "offseason" ? await seasonWithValueLines(Number(league.seasonYear)).then((r) => r.season).catch(() => null) : null;
  const sel = offseasonLinesRange(asked, { offseason: seasonMode?.mode === "offseason", playedSeason, viewYear, span: query.span, firstPast });
  // The season read in full for Offseason Mode's Season: the response still names the range asked ("season", "2026 Season").
  const offSeasonRead = sel !== asked && asked.kind === "stats" && asked.span === "season";
  const statsRange = sel.kind === "stats";
  // A past season or a projected period brings its own lines; everything else below reads the date as a one-day view.
  const span: number | "season" = sel.kind === "stats" ? sel.span : 1;
  // The Season is the date's own season: after a rollover a date in last season still reads that
  // season's scored days, as its other ranges do, not next season's (which starts after it, so read nothing).
  const seasonStart = `${date.slice(0, 4)}-03-01`;
  const rawFrom = statSpanFrom(span, date, seasonStart);
  // Scored days only: a dynasty
  // league's lines and totals come from Opening Day through Season Ends, plus last season's days after a
  // rollover. A day or range outside them shows the roster with no stats. The current season runs to its last
  // scored day (Season Mode's finalDay), so playoff weeks past Season Ends still score.
  const finalDay = seasonMode?.finalDay ?? null;
  const windows = dyn ? leagueScoringWindows(league as any, { finalDay }) : null;
  const clamped = windows ? clampToWindows(rawFrom, date, windows) : { from: rawFrom, to: date };
  // A day outside the scored days still shows the player's real MLB line on the team page,
  // marked mlbOnly, with no fantasy points; counted stays false, and standings and matchups never read this.
  const mlbOnly = !!windows && !clamped;
  const lineFrom = clamped?.from ?? (span === "season" ? `${date.slice(0, 4)}-03-01` : rawFrom);
  const lineTo = clamped?.to ?? date;
  const from = clamped?.from ?? lineFrom;
  // The range the lines cover, named. A past season covers its Opening Day to its last regular-season game; a
  // projected period's days come with Frank's lines below. Next season is the year after seasonYear ("2027").
  const seasonYear = Number(lineTo.slice(0, 4));
  let range: TeamRangeView = {
    kind: sel.kind === "proj" ? "proj" : "stats", span: teamDaySpanParam(offSeasonRead ? asked : sel), ...(sel.kind === "proj" ? { proj: sel.proj } : {}),
    from, to: lineTo, label: offSeasonRead && sel.kind === "past" ? teamDayRangeLabel(asked, { onToday: false, seasonYear: sel.season }) : teamDayRangeLabel(sel, { onToday: date === etDate(clockNow()), seasonYear }),
  };
  if (sel.kind === "past") { const w = await mlbSeasonWindow(db as any, sel.season); range = { ...range, from: w.start, to: w.end }; }
  return { asked, sel, seasonMode, offSeasonRead, statsRange, span, windows, clamped, mlbOnly, lineFrom, lineTo, from, seasonYear, range };
}

/** Each player's line over a range, his games, the rates his source states and the stats it does not. */
export interface TeamRangeLines {
  lines: Map<string, StatLine>;
  gpOf: Map<string, number>;
  statedRates: Map<string, Record<string, number>>;
  /** The stats a line built from a value line or a projection does not state (rangeLinesFor, projectedWindowLines): a
   *  category that reads one is blank, never a false zero. A ledger line has none: a stat missing there did not happen. */
  unknownOf: Map<string, string[]>;
  /** A projected period with no fresh ROS run (off-season, a stale run): no lines at all, and the page says so. */
  projAvailable: boolean;
  /** A projected period's own days (Frank's window), where it has them. */
  projRange: { from: string; to: string } | null;
}

/**
 * The players' lines over the range. `ledgerTotals`: a dynasty league that scores by day reads its range from the league
 * stat ledger. `playerOf` names a player's club and MLB id (a projected period cuts his line to his club's games).
 */
export async function teamRangeLines(db: Db, league: any, ids: string[], tr: TeamRange, o: { date: string; today: string; ledgerTotals: boolean; playerOf: (id: string) => { team: string | null; mlbamId: unknown } }): Promise<TeamRangeLines> {
  const { sel, seasonMode, span, mlbOnly, windows, from, lineFrom, lineTo, seasonYear } = tr;
  const { date, today } = o;
  let lines = new Map<string, StatLine>();
  let gpOf = new Map<string, number>();
  let statedRates = new Map<string, Record<string, number>>();
  let unknownOf = new Map<string, string[]>();
  let projAvailable = true;
  let projRange: { from: string; to: string } | null = null;
  if (sel.kind === "past") {
    // A past season: each player's own MLB line that year, from the player pool's
    // season actuals, the reader span=season uses.
    // A season before the MLB lines begin (only the Team Log asks for one) reads no lines.
    // Offseason Mode prices that season too (seasonValuesFor, below): its actuals start loading now, beside the display
    // lines, so a cold cache costs one load's wait, not two in a row.
    if (seasonMode?.mode === "offseason" && sel.season >= FIRST_PAST_SEASON) void getValueLines(sel.season, "actuals").catch(() => null);
    const r = rangeLinesFor(ids, sel.season >= FIRST_PAST_SEASON ? await getValueLines(sel.season, "display") : { hitters: [], pitchers: [] } as any);
    lines = r.lines; gpOf = r.gp; statedRates = r.rates; unknownOf = r.unknown;
    // A year's MLB line cannot see a single game: the floor the league's season played under comes from the ledger, so the rows add up to the Total.
    await addPerGame(db as any, lines, ids, `${sel.season}-01-01`, `${sel.season}-12-31`, floorRead(league.settings));
  } else if (sel.kind === "proj") {
    const period = sel.proj;
    if (period === "next") {
      // Next season (Team Page Views, Oct 29 2026): Frank's full-season line from his preseason set, once it is in.
      const pn = await projectedNextSeason(ids, seasonYear + 1, async (s) => ((await preseasonReady(s)) ? getValueLines(s, "preseason", "season") : null));
      lines = pn.lines; gpOf = pn.gp; statedRates = pn.rates; unknownOf = pn.unknown; projAvailable = pn.available;
    } else {
      // Frank's rest-of-season line, whole or cut to today or the next seven days (playersProjected owns the shares).
      const pw = await projectedTeamWindow(db, { today, period, players: ids.map((id) => ({ id, team: o.playerOf(id).team ?? null, mlbamId: (o.playerOf(id).mlbamId ?? null) as any })) }, (s) => getValueLines(s, "ros", "season"));
      lines = pw.lines; gpOf = pw.gp; statedRates = pw.rates; unknownOf = pw.unknown; projAvailable = pw.available;
      projRange = { from: pw.from, to: pw.to };
    }
  } else if (span === 1) {
    const ev = await db.select({ playerId: hostedScoringEvents.playerId, stat: hostedScoringEvents.stat, total: sql<string>`sum(${hostedScoringEvents.value})` })
      .from(ledgerRows())
      .where(and(inArray(hostedScoringEvents.playerId, ids), eq(hostedScoringEvents.gameDate, date), demoCutWhere()))
      .groupBy(hostedScoringEvents.playerId, hostedScoringEvents.stat);
    for (const e of ev) { const l = lines.get(e.playerId) ?? {}; l[e.stat] = Number(e.total); lines.set(e.playerId, l); }
    await addPerGame(db as any, lines, ids, date, date, floorRead(league.settings));
    // A past day outside the scored days that the league ledger never synced (before stat sync began) reads the
    // day's MLB lines from statsapi instead. Display only; mlbOnly means no points.
    if (mlbOnly && lines.size === 0) {
      const dayVl = await getRangeValueLines(Number(date.slice(0, 4)), date, date, { gate: { pa: 0, ip: 0 } }).catch(() => null);
      if (dayVl) { const r = rangeLinesFor(ids, dayVl); lines = r.lines; gpOf = r.gp; statedRates = r.rates; unknownOf = r.unknown; }
    }
  } else if (o.ledgerTotals) {
    // One source of truth: a dynasty range reads the league stat ledger scoring reads, so the page never
    // disagrees with the matchup scores. Each row is still the player's own line over the range, wherever he sat.
    const [own, gp] = await Promise.all([playerTotals(db as any, ids, from, lineTo, floorRead(league.settings)), playerGamesPlayed(db as any, ids, from, lineTo)]);
    lines = own; gpOf = gp;
  } else {
    // The player pool's season actuals (ungated) or a statsapi date-range split with the gate open.
    // A range cut to last season's days reads that season's lines.
    const season = windows ? Number(lineTo.slice(0, 4)) : Number(league.seasonYear);
    const vl = span === "season" ? await getValueLines(season, "display") : await getRangeValueLines(season, lineFrom, lineTo, { gate: { pa: 0, ip: 0 } });
    const r = rangeLinesFor(ids, vl);
    lines = r.lines; gpOf = r.gp; statedRates = r.rates; unknownOf = r.unknown;
  }
  return { lines, gpOf, statedRates, unknownOf, projAvailable, projRange };
}

/** Whether a cell view answers the range (Offseason Mode's Season answers as the Season asked). */
export function cellsAnswer(view: TeamCellView, tr: TeamRange): boolean {
  return cellViewAnswers(view, tr.offSeasonRead ? tr.asked : tr.sel);
}

/** The days a cell view scores: Offseason Mode's Season is the season just played, whole; else the range's days. */
export function cellWindowOf(tr: TeamRange, league: any): CellViewInput["window"] {
  return tr.offSeasonRead && tr.sel.kind === "past"
    ? { season: tr.sel.season, from: tr.range.from, to: tr.range.to, wholeSeason: true }
    : { season: tr.windows ? Number(tr.lineTo.slice(0, 4)) : Number(league.seasonYear), from: tr.lineFrom, to: tr.lineTo, wholeSeason: tr.span === "season" };
}
