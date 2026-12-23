/**
 * The desktop Players tab's views on the server: GET /fun/available-view. My Team's views over the page of players the board is showing, never the whole
 * pool. The range is team-day's (teamRange.ts: the same parse, the same Offseason Mode read, the same days), the cells
 * are My Team's (teamViewCells.ts teamCellView), and Projections is Frank's line for the period, read as team-day reads
 * it. Nothing here is a second copy of a view: a row is a player off the board instead of a roster seat.
 *
 * What differs from a roster: no seat (so no Total row: a pool has no starters), the date is today, and each player's
 * side is the board's (Hitters or Pitchers), as the board's own rows have it.
 */
import { etDate } from "@shared/hosted/etTime";
import { catStats } from "@shared/hosted/ledgerLines";
import { parsePlayersViewQuery, PLAYERS_PROJ_VIEW } from "@shared/hosted/playersViews";
import { derivedStat, isPitcherStat, scoringContext } from "@shared/hosted/scoringFormats";
import { dayRowScore, scoresPoints } from "@shared/hosted/teamDayTotals";
import { parseTeamCellOpt, type ViewCells } from "@shared/hosted/teamViewCells";
import { clockNow } from "../../lib/clock";
import { getIlByMlbam } from "../../lib/ilStatus";
import { scoresByDay } from "../dayLineups";
import type { Membership } from "../membership";
import { gameFor, isDynasty } from "./dynastyShell";
import { dayRowMultiplier } from "./kinds";
import { projectedLeadStats } from "./playersProjected";
import { withSingles } from "./roundTotals";
import { nameMap } from "./teamDay";
import { cellsAnswer, cellWindowOf, teamRangeLines, teamRangeOf, type TeamRangeView } from "./teamRange";
import { teamCellView, type CellRow } from "./teamViewCells";

type Db = typeof import("../../db").db;

/** A player's Projections line, in the fields My Team's projected rows carry (team-day): the client prints it the same way. */
export interface PlayersProjLine {
  played: boolean;
  pitcher: boolean;
  box: { H: number; AB: number; IP: number | null };
  lead: Record<string, number | null>;
  stats: Record<string, number | null>;
  points: number | null;
}

export interface PlayersViewAnswer {
  view: string;
  opt: string | null;
  range: TeamRangeView;
  /** False where the view has nothing for the range (a split of a past season): every cell is a dash. */
  answers: boolean;
  /** A cell view's cells, by player. */
  cells: Record<string, ViewCells>;
  /** Projections: each player's line, by player (null without one in the period). */
  lines: Record<string, PlayersProjLine | null> | null;
  /** Projections: whether Frank has a fresh run to show. */
  projAvailable?: boolean;
  /** What the note and the dates beside the period say (team-day's view.meta). */
  meta: Record<string, unknown>;
}

export async function playersViewAnswer(db: Db, m: Membership, query: Record<string, unknown>): Promise<PlayersViewAnswer | { error: string }> {
  const league = m.league;
  if (!isDynasty(league)) return { error: "The Players views are for season leagues" };
  const ask = parsePlayersViewQuery(query);
  if ("error" in ask) return ask;
  const opt = parseTeamCellOpt(query.opt);
  const date = etDate(clockNow());
  const tr = await teamRangeOf(db, league, query, date, { logOn: false });
  if ("error" in tr) return tr;
  const proj = ask.view === PLAYERS_PROJ_VIEW;
  const answers = proj ? tr.sel.kind === "proj" : cellsAnswer(ask.view as Exclude<typeof ask.view, typeof PLAYERS_PROJ_VIEW>, tr);
  const base: PlayersViewAnswer = { view: ask.view, opt, range: tr.range, answers, cells: {}, lines: proj ? {} : null, meta: {} };
  if (!answers || ask.ids.length === 0) return base;

  const game = gameFor(league);
  const sctx = scoringContext(league.settings);
  const categories: string[] = game.categories ?? [];
  const hitCats = categories.filter((c) => !isPitcherStat(c, sctx));
  const pitCats = categories.filter((c) => isPitcherStat(c, sctx));
  const pitcher = ask.slot === "P";
  const cats = pitcher ? pitCats : hitCats;
  const points = scoresPoints(game.format);
  const [names, il] = await Promise.all([nameMap(db, ask.ids), getIlByMlbam().catch(() => new Map<number, unknown>())]);
  const mlbOf = (id: string) => { const v = Number(names.get(id)?.mlbamId); return Number.isFinite(v) && v > 0 ? v : null; };
  // Per Game, Projections and a points league's Trends read each player's line over the range; the others read their own sources.
  const needLines = proj || ask.view === "pergame" || (points && ask.view === "trends");
  const rl = needLines
    ? await teamRangeLines(db, league, ask.ids, tr, { date, today: date, ledgerTotals: scoresByDay(league as any) && !tr.mlbOnly, playerOf: (id) => ({ team: names.get(id)?.team ?? null, mlbamId: names.get(id)?.mlbamId ?? null }) })
    : null;
  // mlbOnly (no fantasy points) is about the date's own stats; a projected period scores in a points league whatever the date.
  const rowsMlbOnly = tr.statsRange ? tr.mlbOnly : false;
  const lineOf = (id: string) => withSingles(rl?.lines.get(id) ?? {});
  const pointsOf = (id: string) => (rl ? dayRowScore(lineOf(id), game.weights ?? {}, sctx, { format: game.format, mlbOnly: rowsMlbOnly, multiplier: dayRowMultiplier(game, null, true) }).points : null);

  if (proj) {
    const lines: Record<string, PlayersProjLine | null> = {};
    for (const id of ask.ids) {
      // A player with no line in the period (no projection, or no game or start in it) reads blank, never zero.
      if (!rl?.lines.has(id)) { lines[id] = null; continue; }
      const line = lineOf(id);
      lines[id] = {
        played: Object.keys(rl.lines.get(id) ?? {}).length > 0,
        pitcher,
        box: { H: line.H ?? 0, AB: line.AB ?? 0, IP: derivedStat("IP", line) },
        lead: projectedLeadStats(line, pitcher),
        stats: catStats(cats, line, rl.statedRates.get(id), sctx, rl.unknownOf.get(id)),
        points: pointsOf(id),
      };
    }
    return { ...base, lines, projAvailable: rl?.projAvailable ?? false, range: rl?.projRange ? { ...tr.range, ...rl.projRange } : tr.range };
  }

  const rows: CellRow[] = ask.ids.map((id) => ({
    playerId: id, pitcher, slot: null, line: lineOf(id), gp: rl?.gpOf.get(id) ?? 0, points: pointsOf(id),
    mlbamId: mlbOf(id), team: names.get(id)?.team ?? null, il: mlbOf(id) != null && il.has(mlbOf(id)!),
  }));
  const cv = await teamCellView({
    view: ask.view as Exclude<typeof ask.view, typeof PLAYERS_PROJ_VIEW>, opt, league, rows, hitCats, pitCats, ctx: sctx, points,
    // A pool has no starters, so no Total row reads this.
    startersOnly: false,
    stated: rl?.statedRates ?? new Map(), unknown: rl?.unknownOf, window: cellWindowOf(tr, league),
  });
  return { ...base, cells: Object.fromEntries(cv.rows), meta: cv.meta };
}
