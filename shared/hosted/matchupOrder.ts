/**
 * Which team reads on the left in a list of the week's matchups. The viewer reads on the left in the
 * viewer's own matchup, even when trailing; in every other matchup the leader reads on the left. A tie, a bye
 * or a week with no result keeps schedule order. The matchup detail screens keep their own order.
 */

export type MatchupSide = "a" | "b";

/** The slice of a matchup result the order rule reads: points a side, or categories won, lost and tied. */
export interface MatchupResultLike { notCounted?: unknown; tiebreak?: string | null; winner?: string | null; kind?: string | null; a?: number | string | null; b?: number | string | null; wins?: number | null; losses?: number | null; ties?: number | null }

/** Each side's number: points in a points matchup, categories won in a category matchup. Null for a bye or no result. */
export function sideTotals(result: MatchupResultLike | null | undefined): { a: number; b: number } | null {
  if (!result || result.kind === "bye") return null;
  if (result.kind === "h2h_points") return { a: Number(result.a ?? 0), b: Number(result.b ?? 0) };
  return { a: Number(result.wins ?? 0), b: Number(result.losses ?? 0) };
}

export type WeekLetter = "W" | "L" | "T";

/**
 * One side's week as a letter: points in a points matchup, categories won in a category matchup, the higher number
 * wins. A bye is the caller's to skip. Unlike sideTotals, a points result missing a side compares NaN and reads "T"
 * (the live season's dots and the past seasons' dots have always read it so; folding the two is its own change).
 */
export function weekLetter(result: MatchupResultLike, side: MatchupSide): WeekLetter {
  // A tied matchup a tie-breaker settled reads as the win or loss it counted as.
  if (result.tiebreak && (result.winner === "a" || result.winner === "b")) return result.winner === side ? "W" : "L";
  const a = result.kind === "h2h_points" ? Number(result.a) : Number(result.wins ?? 0);
  const b = result.kind === "h2h_points" ? Number(result.b) : Number(result.losses ?? 0);
  const mine = side === "a" ? a : b, theirs = side === "a" ? b : a;
  return mine > theirs ? "W" : mine < theirs ? "L" : "T";
}

/**
 * W, L or T per scored week for a franchise, oldest first, from the league's matchups. With several opponents a period
 * a week is one letter (periodLetter), and it counts once all of the week's games are final.
 */
export function weekResults(matchups: readonly (PeriodGame & { status?: string | null; week?: number | null })[], fid: string): WeekLetter[] {
  const byWeek = new Map<number, PeriodGame[]>();
  const finished = new Map<number, boolean>();
  for (const m of matchups) {
    if (!isTeamGame(m, fid) || m.result?.kind === "bye") continue;
    const week = Number(m.week);
    byWeek.set(week, [...(byWeek.get(week) ?? []), m]);
    finished.set(week, (finished.get(week) ?? true) && m.status === "final" && !!m.result);
  }
  return [...byWeek.entries()]
    .filter(([week]) => finished.get(week))
    .sort((a, b) => a[0] - b[0])
    .map(([, games]) => periodLetter(games, fid))
    .filter((l): l is WeekLetter => !!l);
}

/** A row of a week's games, as much of it as the period helpers read. */
export interface PeriodGame { franchiseA?: string | null; franchiseB?: string | null; result?: MatchupResultLike | null }

/** Whether this game has the team in it. */
export function isTeamGame(game: PeriodGame, teamId: string | null | undefined): boolean {
  return !!teamId && (game.franchiseA === teamId || game.franchiseB === teamId);
}

/** The week's games with the team's own first, in schedule order otherwise. */
export function teamGamesFirst<T extends PeriodGame>(games: T[], teamId: string | null | undefined): T[] {
  return [...games.filter((g) => isTeamGame(g, teamId)), ...games.filter((g) => !isTeamGame(g, teamId))];
}

/**
 * A team's record for one period across all its games (several opponents a period, Nov 6 2026): one result a game,
 * or, in a category league that counts each category, every category won, lost and tied. Games with no result yet
 * and byes don't count.
 */
export function periodRecord(games: PeriodGame[], teamId: string, eachCategory: boolean): { w: number; l: number; t: number; games: number } {
  const out = { w: 0, l: 0, t: 0, games: 0 };
  for (const g of games) {
    const r = g.result;
    if (!r || r.kind === "bye" || r.notCounted || !g.franchiseB || !isTeamGame(g, teamId)) continue;
    const side: MatchupSide = g.franchiseA === teamId ? "a" : "b";
    out.games++;
    if (eachCategory && r.kind === "h2h_categories") {
      out.w += Number((side === "a" ? r.wins : r.losses) ?? 0);
      out.l += Number((side === "a" ? r.losses : r.wins) ?? 0);
      out.t += Number(r.ties ?? 0);
    } else {
      const letter = weekLetter(r, side);
      if (letter === "W") out.w++; else if (letter === "L") out.l++; else out.t++;
    }
  }
  return out;
}

/**
 * A team's whole period as one letter (several opponents a period, Nov 6 2026): W if it won more games than it lost,
 * L if fewer, T if level. Null when none of its games has a result. One game a period gives weekLetter's letter.
 */
export function periodLetter(games: PeriodGame[], teamId: string): WeekLetter | null {
  const rec = periodRecord(games, teamId, false);
  if (rec.games === 0) return null;
  return rec.w > rec.l ? "W" : rec.w < rec.l ? "L" : "T";
}

/** Categories tied in a category matchup; 0 in a points matchup, a bye or with no result. */
export function categoryTies(result: MatchupResultLike | null | undefined): number {
  return result?.kind === "h2h_categories" ? Number(result.ties ?? 0) : 0;
}

/**
 * The side that reads on the left: the viewer in the viewer's matchup, else the leader, else schedule order ("a").
 * A franchise id may be missing (an imported past-season team with no FanRanked franchise); a bye reads "a".
 */
export function leftSide(result: MatchupResultLike | null | undefined, viewerId: string | null | undefined, franchiseA: string | null | undefined, franchiseB: string | null | undefined): MatchupSide {
  if (viewerId && franchiseB === viewerId) return "b";
  if (viewerId && franchiseA === viewerId) return "a";
  const t = sideTotals(result);
  return t && t.b > t.a ? "b" : "a";
}

export interface MatchupOrder { flip: boolean; left: string; right: string | null; leftSide: MatchupSide; rightSide: MatchupSide }

/** The two teams in reading order, with the result side each one reads from (scores, ties and chips flip with the teams). */
export function matchupOrder(m: { franchiseA: string; franchiseB?: string | null; result?: MatchupResultLike | null }, viewerId: string | null | undefined): MatchupOrder {
  const flip = !!m.franchiseB && leftSide(m.result, viewerId, m.franchiseA, m.franchiseB) === "b";
  return flip
    ? { flip, left: m.franchiseB as string, right: m.franchiseA, leftSide: "b", rightSide: "a" }
    : { flip, left: m.franchiseA, right: m.franchiseB ?? null, leftSide: "a", rightSide: "b" };
}
