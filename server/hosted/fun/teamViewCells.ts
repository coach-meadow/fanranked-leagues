/**
 * The desktop Team tab's cell views on the server (Team Page Views wave A, Oct 29 2026): team-day's `view=` answer.
 * The pure rules are shared/hosted/teamViewCells.ts; this reads what they need and fills each roster row's cells and,
 * where a view has one, each side's Total row.
 *
 *  - Per Game reads the rows' own range lines (whatever the Stats view shows for the period).
 *  - Z-Scores and Ranks read every MLB player's line over the same days (the value lines the range rows come from)
 *    and run the Player Values pass once over them (playerValues.categoryZ), so a rostered player is scored against
 *    the whole pool, never just his own team.
 *  - Statcast, Board and Ownership (wave C, Oct 30 2026) read their own owners, each in its own module
 *    (teamViewStatcast.ts, teamViewBoard.ts, teamViewOwnership.ts).
 */
import type { ScoringContext, StatLine } from "@shared/hosted/scoringFormats";
import { catStats, hitterLedgerLine, pitcherLedgerLine, statedRates, unstatedKeys } from "@shared/hosted/ledgerLines";
import { countingRows } from "@shared/hosted/teamDayTotals";
import { CELL_KEY, perGameCells, rankBy, ranksLowFirst, sumCells, zCell, type TeamCellView, type ViewCells } from "@shared/hosted/teamViewCells";
import { categoryZ, configFor, rateCategoryWeights } from "../playerValues";
import type { StatLine as ValLine } from "../frankPricing";
import { getRangeValueLines, getValueLines, rangeSampleGate, VALUE_GATE } from "../frankValues";
import { trendsView } from "./teamViewTrends";
import { splitsView } from "./teamViewSplits";
import { scheduleView } from "./teamViewSchedule";
import { statcastView } from "./teamViewStatcast";
import { boardView } from "./teamViewBoard";
import { ownershipView } from "./teamViewOwnership";

/** One roster row as team-day builds it: his side, seat, range line, games and points. */
export interface CellRow {
  playerId: string; pitcher: boolean; slot: string | null; line: StatLine; gp: number; points?: number | null;
  /** His MLB id and club, and whether he is on the injured list (Trends, Splits and Schedule read MLB by them). */
  mlbamId?: number | null; team?: string | null; il?: boolean;
}

export interface CellViewInput {
  view: TeamCellView;
  /** The view's own choice beside the range (team-day `opt=`, shared parseTeamCellOpt); null where it has none. */
  opt?: string | null;
  league: any;
  rows: readonly CellRow[];
  hitCats: readonly string[];
  pitCats: readonly string[];
  ctx: ScoringContext | null;
  /** A points league: Per Game adds points per game, Z-Scores is points above average, Ranks rank Overall by points. */
  points: boolean;
  /** The Total row adds the rows scoring counts (team-day's startersOnly). */
  startersOnly: boolean;
  /** The rates each row's source states (team-day's statedRates), which a Per Game rate cell keeps. */
  stated: ReadonlyMap<string, Record<string, number>>;
  /** The stats each row's line does not state (team-day's unknownOf: a value line's or a projection's), which a Per Game cell reading one leaves blank. */
  unknown?: ReadonlyMap<string, readonly string[]>;
  /** The days the lines cover: a window ending on the date, or the season to date. */
  window: { season: number; from: string; to: string; wholeSeason: boolean };
}

export interface CellViewResult {
  rows: Map<string, ViewCells>;
  /** Each side's Total row (Z-Scores); null where the view has none. */
  totals: { hitters: ViewCells | null; pitchers: ViewCells | null };
  /** What the note and the dates beside the period control say (the pool, how many were ranked). */
  meta: Record<string, unknown>;
}

type PoolLines = { hitters: ValLine[]; pitchers: ValLine[] };
export interface CellViewDeps { poolLines: (w: CellViewInput["window"]) => Promise<PoolLines> }

/** Every MLB player's line over the window, ungated, from the loaders the range rows read (same cache entries). */
const defaultDeps: CellViewDeps = {
  poolLines: (w) => (w.wholeSeason ? getValueLines(w.season, "display") : getRangeValueLines(w.season, w.from, w.to, { gate: { pa: 0, ip: 0 } })),
};

const daysIn = (from: string, to: string) => Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86400_000) + 1);

/** The sample a player needs to be ranked: the season's Player Values gate, or the window's (valueLines). */
export function rankGate(w: CellViewInput["window"]): { pa: number; ip: number } {
  return w.wholeSeason ? VALUE_GATE : rangeSampleGate(daysIn(w.from, w.to));
}

export async function teamCellView(input: CellViewInput, deps: CellViewDeps = defaultDeps): Promise<CellViewResult> {
  if (input.view === "pergame") return perGame(input);
  // Wave B: each view's own module.
  if (input.view === "trends") return trendsView(input);
  if (input.view === "splits") return splitsView(input);
  if (input.view === "sched") return scheduleView(input);
  // Wave C: views with their own sources, each in its own module.
  if (input.view === "statcast") return statcastView(input);
  if (input.view === "board") return boardView(input);
  if (input.view === "own") return ownershipView(input);
  const pool = await deps.poolLines(input.window);
  const z = categoryZ(pool, configFor(input.league), [...input.hitCats, ...input.pitCats]);
  return input.view === "z" ? zScores(input, z) : ranks(input, pool, z);
}

function perGame(input: CellViewInput): CellViewResult {
  const rows = new Map<string, ViewCells>();
  for (const r of input.rows) {
    const cells = perGameCells(r.line, r.gp, r.pitcher, r.pitcher ? input.pitCats : input.hitCats, {
      ctx: input.ctx, stated: input.stated.get(r.playerId), unknown: input.unknown?.get(r.playerId), points: input.points ? r.points ?? null : null,
    });
    if (cells) rows.set(r.playerId, cells);
  }
  return { rows, totals: { hitters: null, pitchers: null }, meta: {} };
}

function zScores(input: CellViewInput, z: ReturnType<typeof categoryZ>): CellViewResult {
  const rows = new Map<string, ViewCells>();
  for (const r of input.rows) {
    const mine = (r.pitcher ? z.pitchers : z.hitters).get(r.playerId);
    if (!mine) continue;
    if (input.points) { rows.set(r.playerId, { [CELL_KEY.points]: zCell(mine.total) }); continue; }
    const cells: ViewCells = {};
    for (const c of r.pitcher ? input.pitCats : input.hitCats) cells[c] = zCell(mine.cats[c]);
    cells[CELL_KEY.total] = zCell(mine.total);
    rows.set(r.playerId, cells);
  }
  const total = (pitcher: boolean) => {
    const keys = input.points ? [CELL_KEY.points] : [...(pitcher ? input.pitCats : input.hitCats), CELL_KEY.total];
    const counted = countingRows(input.rows.filter((r) => r.pitcher === pitcher), input.startersOnly);
    return sumCells(counted.map((r) => rows.get(r.playerId)), keys);
  };
  const cfg = configFor(input.league);
  return {
    rows,
    totals: { hitters: total(false), pitchers: total(true) },
    meta: { pool: z.pool, teams: cfg.teams, points: input.points, rates: rateCategoryWeights([...input.hitCats, ...input.pitCats]) },
  };
}

function ranks(input: CellViewInput, pool: PoolLines, z: ReturnType<typeof categoryZ>): CellViewResult {
  const gate = rankGate(input.window);
  const side = (lines: ValLine[], pitcher: boolean, totals: Map<string, { total: number }>) => {
    const gated = lines.filter((l) => (pitcher ? Number(l.stats.ip ?? 0) >= gate.ip : Number(l.stats.pa ?? 0) >= gate.pa));
    const cats = pitcher ? input.pitCats : input.hitCats;
    const byCat = new Map<string, Map<string, number>>();
    const values = new Map(gated.map((l) => [l.playerId, catStats(cats, pitcher ? pitcherLedgerLine(l.stats) : hitterLedgerLine(l.stats), statedRates(l.stats), input.ctx, unstatedKeys(l.stats, pitcher ? "P" : "H"))] as const));
    for (const c of cats) byCat.set(c, rankBy(new Map(gated.map((l) => [l.playerId, values.get(l.playerId)?.[c] ?? null])), ranksLowFirst(c, input.ctx)));
    const overall = rankBy(new Map(gated.map((l) => [l.playerId, totals.get(l.playerId)?.total ?? null])), false);
    return { cats, byCat, overall, count: gated.length };
  };
  const h = side(pool.hitters, false, z.hitters);
  const p = side(pool.pitchers, true, z.pitchers);
  const rows = new Map<string, ViewCells>();
  for (const r of input.rows) {
    const s = r.pitcher ? p : h;
    const ovr = s.overall.get(r.playerId);
    if (ovr == null) continue;
    const cells: ViewCells = { [CELL_KEY.overall]: ovr };
    for (const c of s.cats) cells[c] = s.byCat.get(c)?.get(r.playerId) ?? null;
    rows.set(r.playerId, cells);
  }
  return { rows, totals: { hitters: null, pitchers: null }, meta: { ranked: { H: h.count, P: p.count }, points: input.points } };
}
