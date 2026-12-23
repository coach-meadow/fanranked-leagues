/**
 * The Team tab's Board view on the server (Team Page Views wave C, Oct 30 2026): the public staff board's rank and
 * 30-day move (server/lib/publicStaffBoard.ts, the board /rankings shows), the dynasty consensus pool's dynasty and
 * redraft ranks, source range and age (the same fields the board's own rows carry, read here for every rostered
 * player, on the board or not), and each player's $ Earned in this league (Player Values). The cells are laid out by
 * shared/hosted/teamViewBoard.ts. The Total row adds the starters' $ Earned.
 */
import { BOARD_KEY, boardCells, type BoardEntryIn, type BoardPoolIn } from "@shared/hosted/teamViewBoard";
import { countingRows } from "@shared/hosted/teamDayTotals";
import { sumCells, type ViewCells } from "@shared/hosted/teamViewCells";
import { getPlayersWithRankings } from "../../storage/players.storage";
import { getStaffDynastyEntries, seasonWithValueLines } from "../frankValues";
import { valuesFor } from "../playerValues";
import type { CellViewInput, CellViewResult } from "./teamViewCells";

export interface BoardDeps {
  /** The published staff board's rows (rank, 30-day move), or null with no board. */
  staffBoard: () => Promise<readonly (BoardEntryIn & { playerId: string })[] | null>;
  /** The dynasty consensus pool. */
  dynastyPool: () => Promise<readonly (BoardPoolIn & { id: string })[]>;
  /** Each player's dollars in this league, and the season they describe. */
  earned: (league: any, ids: string[]) => Promise<{ season: number; dollars: Map<string, number> }>;
}

const defaultDeps: BoardDeps = {
  staffBoard: getStaffDynastyEntries,
  dynastyPool: async () => (await getPlayersWithRankings("dynasty")) as any[],
  earned: async (league, ids) => {
    const [values, { season }] = await Promise.all([valuesFor(league, ids), seasonWithValueLines(Number(league.seasonYear))]);
    return { season, dollars: new Map(Object.entries(values).map(([id, v]) => [id, v.dollars])) };
  },
};

export async function boardView(input: CellViewInput, deps: BoardDeps = defaultDeps): Promise<CellViewResult> {
  const ids = input.rows.map((r) => r.playerId);
  const [board, pool, earned] = await Promise.all([deps.staffBoard(), deps.dynastyPool(), deps.earned(input.league, ids)]);
  const want = new Set(ids);
  const onBoard = new Map((board ?? []).filter((e) => want.has(e.playerId)).map((e) => [e.playerId, e] as const));
  const inPool = new Map(pool.filter((p) => want.has(p.id)).map((p) => [p.id, p] as const));
  const rows = new Map<string, ViewCells>();
  for (const r of input.rows) rows.set(r.playerId, boardCells(onBoard.get(r.playerId), inPool.get(r.playerId), earned.dollars.get(r.playerId)));
  const total = (pitcher: boolean) => sumCells(countingRows(input.rows.filter((r) => r.pitcher === pitcher), input.startersOnly).map((r) => rows.get(r.playerId)), [BOARD_KEY.earned]);
  return { rows, totals: { hitters: total(false), pitchers: total(true) }, meta: { valueSeason: earned.season, board: !!board, points: input.points } };
}
