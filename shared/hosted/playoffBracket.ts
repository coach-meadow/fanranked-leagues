/**
 * The playoff bracket of an imported season. Pure: from the season's matchup weeks and its standings it works out
 * which playoff-week games were bracket games, third-place games or consolation
 * games, labels the rounds, and gives every team its playoff record and result.
 *
 * Yahoo marks a week as playoffs and, in newer imports, each game as
 * consolation. Older imports carry only the week flag, so the bracket is also
 * inferred: the seeded teams (Yahoo's playoff seed, else the bracket's teams a
 * season built from the archive names, unseeded, else the top N of the final
 * order) start alive, a game between two alive teams is a bracket game and its
 * loser drops out, a game between two seeded teams no longer alive is a
 * placement game, and everything else is consolation.
 */
import type { HistoryMatchups, HistoryGame, HistoryStandingRow, HistoryStandings, HistoryWeek } from "./historyShapes";
import { titleCase } from "./titleCase";
import { matchupSide } from "./bracket";
import { isPointsFormat } from "./scoringFormats";

export type BracketKind = "bracket" | "placement" | "consolation";
export interface BracketTeam { teamKey: string; name: string; franchiseId: string | null; seed: number | null; score: string; won: boolean }
export interface BracketGame { week: number; kind: BracketKind; a: BracketTeam; b: BracketTeam; tie: boolean; label: string | null }
export interface BracketRound { label: string; weeks: number[]; games: BracketGame[]; byes: { teamKey: string; name: string; seed: number | null }[]; consolation: BracketGame[] }
export interface PlayoffLine { teamKey: string; wins: number; losses: number; result: string | null; seed: number | null }
export interface Bracket { rounds: BracketRound[]; teams: number; lines: Map<string, PlayoffLine>; champion: string | null; runnerUp: string | null }

const scoreOf = (g: HistoryGame, s: "a" | "b"): string => {
  const r = g.result;
  if (r.kind === "bye") return "";
  if (r.kind === "h2h_points") { const v = s === "a" ? r.a : r.b; return Number.isInteger(v) ? String(v) : v.toFixed(1); }
  return String(s === "a" ? r.wins : r.losses);
};
/** A tie here stays one: an imported season's tie keeps both teams alive in the rebuilt bracket. Only a hosted season's stored tie-breaker names a winner. */
const winnerOf = (g: HistoryGame): "a" | "b" | "tie" => {
  const r = g.result;
  if (r.kind === "bye") return "a";
  return matchupSide(r);
};

export function roundLabel(index: number, total: number): string {
  const fromEnd = total - index;
  if (fromEnd === 1) return "Championship";
  if (fromEnd === 2) return "Semifinals";
  if (fromEnd === 3) return "Quarterfinals";
  return `Round ${index + 1}`;
}

/** Who starts a season's bracket: the team keys, each one's seed (none for an unseeded field), and the field's size. */
export interface BracketEntrants { teams: string[]; seeds: Map<string, number>; size: number }

/**
 * Who starts a season's bracket (moved from buildBracket, unchanged). Yahoo's seeds when two or more rows carry one,
 * capped at N; else the known field, unseeded (a season built from the archive); else the top N of the final order.
 * N is the known field's size, else the league's playoff field today, else the seeded count, else up to six.
 */
export function bracketEntrants(rows: readonly HistoryStandingRow[], playoffTeams?: number | null, field?: readonly string[] | null): BracketEntrants {
  const seeded = rows.filter((r) => r.playoffSeed != null && r.playoffSeed > 0);
  const known = seeded.length >= 2 ? [] : Array.from(new Set(field ?? []));
  const unseededField = known.length >= 2;
  const n = unseededField ? known.length : playoffTeams && playoffTeams >= 2 ? playoffTeams : seeded.length >= 2 ? seeded.length : Math.min(rows.length, 6);
  const seeds = new Map<string, number>();
  if (seeded.length >= 2) {
    for (const r of seeded) if (r.playoffSeed! <= n) seeds.set(r.teamKey, r.playoffSeed!);
  } else if (!unseededField) {
    for (const r of [...rows].sort((a, b) => a.rank - b.rank).slice(0, n)) seeds.set(r.teamKey, r.rank);
  }
  return { teams: unseededField ? known : Array.from(seeds.keys()), seeds, size: n };
}

/**
 * `field`: the team keys known to have made the championship bracket when their seeds are not (a season built from
 * the archive, HistoryStandings.playoffField). With no seeds from the standings they start alive with no seed
 * numbers, so no rebuilt seed reads as the real one.
 */
export function buildBracket(matchups: HistoryMatchups | null | undefined, rows: HistoryStandingRow[], playoffTeams?: number | null, field?: readonly string[] | null): Bracket | null {
  const weeks: HistoryWeek[] = (matchups?.weeks ?? []).filter((w) => w.playoff).sort((a, b) => a.week - b.week);
  if (!weeks.length) return null;
  const byKey = new Map(rows.map((r) => [r.teamKey, r]));
  const { teams: entrants, seeds: seedOf, size: n } = bracketEntrants(rows, playoffTeams, field);
  const inField = new Set(entrants);
  const alive = new Set(entrants);
  const lines = new Map<string, PlayoffLine>();
  for (const k of entrants) lines.set(k, { teamKey: k, wins: 0, losses: 0, result: null, seed: seedOf.get(k) ?? null });

  // Consecutive playoff weeks with the same pairings are one round (two-week rounds).
  const groups: HistoryWeek[][] = [];
  const pairKey = (w: HistoryWeek) => w.games.filter((g) => g.b).map((g) => [g.a.teamKey, g.b!.teamKey].sort().join("|")).sort().join(",");
  for (const w of weeks) {
    const last = groups[groups.length - 1];
    if (last && pairKey(last[0]) === pairKey(w) && pairKey(w)) last.push(w); else groups.push([w]);
  }
  const rounds: BracketRound[] = [];
  let champion: string | null = null, runnerUp: string | null = null;
  groups.forEach((ws, gi) => {
    const label = roundLabel(gi, groups.length);
    const games: BracketGame[] = [];
    const consolation: BracketGame[] = [];
    const playing = new Set<string>();
    // A multi-week round: sum the category wins (or points) across its weeks per pairing.
    const merged = new Map<string, { g: HistoryGame; aWins: number; bWins: number; ties: number; aPts: number; bPts: number; week: number; consolation: boolean }>();
    for (const w of ws) for (const g of w.games) {
      if (!g.b) continue;
      const k = [g.a.teamKey, g.b.teamKey].sort().join("|");
      const flip = merged.has(k) && merged.get(k)!.g.a.teamKey !== g.a.teamKey;
      const r = g.result;
      const aw = r.kind === "h2h_categories" ? r.wins : 0, bw = r.kind === "h2h_categories" ? r.losses : 0, t = r.kind === "h2h_categories" ? r.ties : 0;
      const ap = r.kind === "h2h_points" ? r.a : 0, bp = r.kind === "h2h_points" ? r.b : 0;
      const cur = merged.get(k) ?? { g, aWins: 0, bWins: 0, ties: 0, aPts: 0, bPts: 0, week: w.week, consolation: !!(g as any).consolation };
      cur.aWins += flip ? bw : aw; cur.bWins += flip ? aw : bw; cur.ties += t; cur.aPts += flip ? bp : ap; cur.bPts += flip ? ap : bp;
      merged.set(k, cur);
    }
    for (const m of merged.values()) {
      const g = m.g;
      const a = g.a, b = g.b!;
      const points = g.result.kind === "h2h_points";
      const w: "a" | "b" | "tie" = ws.length > 1
        ? (points ? (m.aPts > m.bPts ? "a" : m.bPts > m.aPts ? "b" : "tie") : (m.aWins > m.bWins ? "a" : m.bWins > m.aWins ? "b" : "tie"))
        : winnerOf(g);
      const sA = ws.length > 1 ? (points ? String(m.aPts) : String(m.aWins)) : scoreOf(g, "a");
      const sB = ws.length > 1 ? (points ? String(m.bPts) : String(m.bWins)) : scoreOf(g, "b");
      const flagged = (g as any).consolation === true;
      const bothSeeded = inField.has(a.teamKey) && inField.has(b.teamKey);
      const bothAlive = alive.has(a.teamKey) && alive.has(b.teamKey);
      const kind: BracketKind = flagged ? "consolation" : bothAlive ? "bracket" : bothSeeded ? "placement" : "consolation";
      const game: BracketGame = {
        week: m.week, kind, tie: w === "tie", label: null,
        a: { teamKey: a.teamKey, name: a.name, franchiseId: a.franchiseId, seed: seedOf.get(a.teamKey) ?? null, score: sA, won: w === "a" },
        b: { teamKey: b.teamKey, name: b.name, franchiseId: b.franchiseId, seed: seedOf.get(b.teamKey) ?? null, score: sB, won: w === "b" },
      };
      if (kind === "bracket") {
        playing.add(a.teamKey); playing.add(b.teamKey);
        const loser = w === "a" ? b.teamKey : w === "b" ? a.teamKey : null;
        const winner = w === "a" ? a.teamKey : w === "b" ? b.teamKey : null;
        if (loser) { alive.delete(loser); const l = lines.get(loser); if (l) { l.losses += 1; l.result = l.result ?? `Out in the ${label.toLowerCase()}`; } }
        if (winner) { const l = lines.get(winner); if (l) l.wins += 1; }
        if (gi === groups.length - 1) { game.label = "Championship"; if (winner) { champion = winner; runnerUp = loser; } }
        games.push(game);
      } else if (kind === "placement") {
        game.label = gi === groups.length - 1 ? "Third place" : "Placement";
        const la = lines.get(a.teamKey), lb = lines.get(b.teamKey);
        if (w === "a") { if (la) la.wins += 1; if (lb) lb.losses += 1; } else if (w === "b") { if (lb) lb.wins += 1; if (la) la.losses += 1; }
        if (game.label === "Third place" && w !== "tie") { const third = w === "a" ? a.teamKey : b.teamKey; const l = lines.get(third); if (l) l.result = "Third place"; }
        games.push(game);
      } else consolation.push(game);
    }
    const byes = Array.from(alive).filter((k) => !playing.has(k) && gi < groups.length - 1).map((k) => ({ teamKey: k, name: byKey.get(k)?.name ?? "Team", seed: seedOf.get(k) ?? null })).sort((x, y) => (x.seed ?? 99) - (y.seed ?? 99));
    // Bracket games first (the championship ahead of the third-place game), then by the better seed.
    const order = (g: BracketGame) => (g.kind === "bracket" ? 0 : 1) * 100 + Math.min(g.a.seed ?? 99, g.b.seed ?? 99);
    games.sort((x, y) => order(x) - order(y));
    rounds.push({ label, weeks: ws.map((w) => w.week), games, byes, consolation });
  });
  if (champion) { const l = lines.get(champion); if (l) l.result = "Champion"; }
  if (runnerUp) { const l = lines.get(runnerUp); if (l) l.result = "Runner-up"; }
  return { rounds, teams: n, lines, champion, runnerUp };
}

/** The league's playoff field size, or null when none is set (0, missing or not a number). The past-season bracket
 *  reads it; screens that need the raw value or 0 keep their own reads. */
export function playoffTeamsOf(settings: unknown): number | null {
  return Number((settings as { playoffs?: { teams?: unknown } } | null | undefined)?.playoffs?.teams ?? 0) || null;
}

/** A past season's playoff seed for one standings row: the seed the import kept, else the rebuilt bracket's, else null
 *  (a season built from the archive keeps no seeds, so only its bracket can name one). */
export function standingSeed(row: Pick<HistoryStandingRow, "teamKey" | "playoffSeed">, bracket: Pick<Bracket, "lines"> | null | undefined): number | null {
  return row.playoffSeed ?? bracket?.lines.get(row.teamKey)?.seed ?? null;
}

/** A bracket as plain JSON: everything but the per-team `lines` Map, which the season summary sends as its own seeds. */
export type BracketJson = Pick<Bracket, "rounds" | "teams" | "champion" | "runnerUp">;
export function bracketToJson(b: Bracket | null): BracketJson | null {
  return b ? { rounds: b.rounds, teams: b.teams, champion: b.champion, runnerUp: b.runnerUp } : null;
}

/** 3 -> "Third"; past tenth, "11th". The word a final place goes by. */
export const placeWord = (n: number): string => ["", "First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth"][n] ?? `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

/** "Third Place", "Fifth Place": a final place as a label. */
export const placeTitle = (n: number): string => `${placeWord(n)} Place`;

/**
 * A bracket game's or a playoff result's label as the screens show it, in Title Case through the one shared helper
 * (titleCase): "Third place" reads "Third Place", "Runner-up" reads "Runner-Up". The values buildBracket stores stay as
 * they are, because podiumOf and the bracket compare them ("Third place" decides the podium's third step); only the
 * display goes through here.
 */
export function bracketLabelText(label: string): string {
  return titleCase(label);
}

/** A past round over one of its games: "Semifinal, Week 23"; the last round reads "Final", and a round played over
 *  more than one week names them all. */
export function playedRoundText(r: Pick<BracketRound, "label" | "weeks">): string {
  const name = r.label === "Championship" ? "Final" : r.label.replace(/s$/, "");
  if (!r.weeks.length) return name;
  return `${name}, ${r.weeks.length > 1 ? `Weeks ${r.weeks[0]} to ${r.weeks[r.weeks.length - 1]}` : `Week ${r.weeks[0]}`}`;
}

/**
 * The line under a past season's bracket: the field, what its scores are by the season's scoring (`format`, the
 * season's stored HistoryStandings.format: points in a points league, categories won in a categories one), and the tint.
 */
export function bracketNote(bracket: Pick<BracketJson, "teams" | "rounds">, format: unknown): string {
  const scores = isPointsFormat(format) ? "points scored that week" : "categories won that week";
  const twoWeek = bracket.rounds.some((r) => r.weeks.length > 1) ? ", summed across a two-week round" : "";
  return `${bracket.teams} teams made the playoffs. Scores are ${scores}${twoWeek}. The tinted team advanced.`;
}

/** "2-0, Champion" for the standings column; null for a team that did not make the playoffs. */
export function playoffText(line: PlayoffLine | undefined | null): string | null {
  if (!line) return null;
  const rec = `${line.wins}-${line.losses}`;
  return line.result ? `${rec}, ${line.result}` : rec;
}

export interface Podium { first: HistoryStandingRow | null; second: HistoryStandingRow | null; third: HistoryStandingRow | null }
/** A team a commissioner placed on a podium. */
export interface PodiumPick { teamKey: string; name: string }

/**
 * The season's top three for the off-season podium. The bracket decides it when there is one: the
 * final's winner and loser, and the winner of the third-place game. Without a bracket the season's named champion and
 * runner-up lead: Fantrax's rank is the regular season, so its order cannot crown anyone. Anything still
 * open takes the final order, which on Yahoo already counts the playoffs. With the playoffs played and their result not
 * in hand (`winnerUnknown`), there is no podium: the regular-season order is no finish. A commissioner's decision
 * (`decided`, shared/hosted/commishOverrides.ts) outranks all of it; a team is found by key, then by name.
 */
export function podiumOf(bracket: Bracket | null | undefined, rows: HistoryStandingRow[], named?: Pick<HistoryStandings, "champion" | "runnerUp" | "winnerUnknown"> | null, decided?: { first: PodiumPick; second: PodiumPick | null; third: PodiumPick | null } | null): Podium {
  if (decided) {
    const pick = (t: PodiumPick | null) => (t ? rows.find((r) => r.teamKey === t.teamKey) ?? rows.find((r) => r.name.trim().toLowerCase() === t.name.trim().toLowerCase()) ?? null : null);
    return { first: pick(decided.first), second: pick(decided.second), third: pick(decided.third) };
  }
  if (!bracket && named?.winnerUnknown) return { first: null, second: null, third: null };
  const byKey = new Map(rows.map((r) => [r.teamKey, r]));
  const byRank = (n: number, skip: Set<string>) => rows.find((r) => r.rank === n && !skip.has(r.teamKey)) ?? null;
  const byName = (name: string | null | undefined) => {
    const want = String(name ?? "").trim().toLowerCase();
    return want ? rows.find((r) => r.name.trim().toLowerCase() === want) ?? null : null;
  };
  const first = (bracket?.champion ? byKey.get(bracket.champion) : null) ?? byName(named?.champion) ?? byRank(1, new Set());
  const second = (bracket?.runnerUp ? byKey.get(bracket.runnerUp) : null) ?? byName(named?.runnerUp) ?? byRank(2, new Set(first ? [first.teamKey] : []));
  const taken = new Set([first?.teamKey, second?.teamKey].filter((k): k is string => !!k));
  const thirdKey = bracket ? Array.from(bracket.lines.values()).find((l) => l.result === "Third place")?.teamKey : undefined;
  const third = (thirdKey && !taken.has(thirdKey) ? byKey.get(thirdKey) : null) ?? byRank(3, taken);
  return { first: first ?? null, second: second ?? null, third: third ?? null };
}

/** What a past season shows in the podium's place when its playoff result did not come over. */
export function winnerUnknownLine(season: number, finalists: readonly string[] | null | undefined): string {
  const final = finalists?.length === 2 ? `The ${season} final was ${finalists[0]} vs ${finalists[1]}. ` : "";
  return `${final}The playoff result did not come over from Fantrax. Run the import again to read it.`;
}
