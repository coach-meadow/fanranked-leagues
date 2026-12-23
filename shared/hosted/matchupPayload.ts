/**
 * What a league page is sent for a league with several opponents a period. At 30 teams and 7 games a
 * week a season is over 2,300 rows, and the category lines stored on each one are most of the weight. A team's line is
 * the same in all of its games that week, so most of those lines are repeats.
 *
 * A game keeps its category lines when it is the viewer's, when it is a playoff game, or when it is the first game seen
 * that week for one of its teams, which leaves Team of the Week (weekLeader) a line for every team. Every other game
 * keeps its score, and its own screen reads the lines from its recap. A league with one opponent a period gets its rows
 * back untouched.
 */

export interface GameRow { id?: string; week?: number | null; franchiseA: string; franchiseB: string | null; playoffRound?: unknown; result?: any }

/** Whether a phone card draws a game's chips and lines. Another team's game can come without its lines, and nothing should draw gray. */
export function drawsCategoryLines(result: any, perPeriod: number): boolean {
  return result?.kind === "h2h_categories" && (perPeriod <= 1 || Array.isArray(result.perCategory));
}

function withoutLines(result: any): any {
  if (result?.kind !== "h2h_categories") return result;
  const { perCategory: _lines, ...rest } = result;
  return rest;
}

/** Which rows keep their category lines, in row order. */
function linesKept(rows: readonly GameRow[], viewerTeams: ReadonlySet<string>): boolean[] {
  const seen = new Set<string>();
  const unseen = (week: unknown, team: string | null) => !!team && !seen.has(`${week}|${team}`);
  return rows.map((m) => {
    const keep = !!m.playoffRound
      || viewerTeams.has(m.franchiseA) || (!!m.franchiseB && viewerTeams.has(m.franchiseB))
      || unseen(m.week, m.franchiseA) || unseen(m.week, m.franchiseB);
    if (keep) for (const team of [m.franchiseA, m.franchiseB]) if (team) seen.add(`${m.week}|${team}`);
    return keep;
  });
}

/** GET /matchups for a whole season. The stored league and season columns and the empty playoff columns go too. */
export function lightSeason<T extends Record<string, any>>(rows: T[], perPeriod: number, viewerTeams: ReadonlySet<string>): T[] {
  if (perPeriod <= 1) return rows;
  const keep = linesKept(rows as unknown as GameRow[], viewerTeams);
  return rows.map((row, i) => {
    const { leagueId: _league, seasonYear: _season, ...m } = row as any;
    if (m.bracket == null) delete m.bracket;
    if (m.playoffRound == null) delete m.playoffRound;
    return keep[i] ? m : { ...m, result: withoutLines(m.result) };
  });
}

/**
 * GET /scoreboard and the live push, which goes out uncompressed. A page joins these rows to the season's by id and
 * reads only the result, so a row carries just those, and a game with no result yet is left out. A week where no team
 * plays twice, a playoff round, stays whole. A null board (a One and Done pool) stays null.
 */
export function lightScoreboard<B extends { matchups: any[] } | null>(board: B, perPeriod: number, viewerTeams: ReadonlySet<string>): B {
  if (!board || perPeriod <= 1) return board;
  const rows = board.matchups as GameRow[];
  const teams = rows.flatMap((m) => [m.franchiseA, m.franchiseB]).filter(Boolean);
  if (new Set(teams).size === teams.length) return board;
  const keep = linesKept(rows, viewerTeams);
  const matchups = rows.flatMap((m, i) => (m.result ? [{ id: m.id, result: keep[i] ? m.result : withoutLines(m.result) }] : []));
  return { ...board, matchups };
}
