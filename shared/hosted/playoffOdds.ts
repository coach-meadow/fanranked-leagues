/**
 * Playoff odds: the chance each team finishes in a playoff spot,
 * from a simulation of the regular-season matchups still to play. Each
 * remaining matchup is decided by a coin weighted by the two teams' strength;
 * the season is played out a few thousand times and the finishes counted.
 * Pure, so it tests without a database.
 */
import { ordinal } from "./ordinal";
import { matchupRecord, rankTeams, winPct, type H2HMode, type RankingFacts, type StandingRow, type Tiebreaker } from "./standings";

/**
 * SC12: what the real seeding reads (standings.ts rankStandings): each team's row, each pair's record,
 * the league's tie-breakers and the draft order. Given to simulatePlayoffOdds, every simulated finish ranks by winning
 * percentage and then the league's tie-breakers, as the bracket will.
 */
export interface OddsSeeding { rows: readonly StandingRow[]; h2h: ReadonlyMap<string, { w: number; l: number; t: number }>; tiebreakers: Tiebreaker[]; draftOrder: string[] }

interface OddsGame { a: number; b: number }

/**
 * What the real standings add for a week still to play beyond its games (seasonEngine h2hTable), so simulated weeks count
 * as played ones do.
 */
export interface OddsWeekRules {
  /** A points league: Points For grows by each team's points a week (pointsPerWeekOf), once a week it plays, never by its wins. */
  pointsPerWeek?: ReadonlyMap<string, number>;
  /** The league median game: the games a week adds against the median (1, or one a category), for every team that plays. */
  medianPerWeek?: number;
}

/** Each team's points a week so far (Points For over the weeks it played), for OddsWeekRules.pointsPerWeek; 0 before it played. */
export function pointsPerWeekOf(rows: readonly { franchiseId: string; pointsFor: number }[], weeksPlayed: ReadonlyMap<string, number>): Map<string, number> {
  return new Map(rows.map((r) => { const n = weeksPlayed.get(r.franchiseId) ?? 0; return [r.franchiseId, n > 0 ? r.pointsFor / n : 0]; }));
}

/**
 * The games one matchup hands out, from the final matchups' own results (matchupRecord in the league's mode): 1 in a points
 * league or a most-categories one, the categories in a game-per-category one. Never from the records, which also hold the
 * median games and the commissioner's adjustments.
 */
export function perMatchupOf(finals: readonly { result: (Parameters<typeof matchupRecord>[0] & Record<string, unknown>) | null | undefined }[], mode: H2HMode): number {
  const games = finals.flatMap((m) => (m.result && (m.result.kind === "h2h_points" || m.result.kind === "h2h_categories") ? [matchupRecord(m.result, mode)] : [])).map((r) => r.w + r.l + r.t);
  return games.length ? Math.max(1, Math.round(games.reduce((x, y) => x + y, 0) / games.length)) : 1;
}

/** Each team-week a remaining schedule plays (a game with no week is a week of its own), in the order the games list them. */
function teamWeeksOf(games: readonly { a: number; b: number; week?: number }[]): number[] {
  const seen = new Set<string>(), out: number[] = [];
  games.forEach((g, gi) => { for (const t of [g.a, g.b]) { const k = `${t}|${g.week ?? `g${gi}`}`; if (!seen.has(k)) { seen.add(k); out.push(t); } } });
  return out;
}

/**
 * Ranks simulated finishes as the seeding does: the played rows plus each simulated game, by standings.ts rankTeams.
 * A run ranks thousands of finishes, so teams are places in arrays that each finish starts over from the played season;
 * a row and a head-to-head map per finish held the server up for about 0.4 s a league.
 */
function finishRanker(seeding: OddsSeeding, ids: readonly string[], games: readonly OddsGame[], perMatchup: number, week: WeekAdds): (wins: readonly number[], medianWins: readonly number[]) => number[] {
  const n = ids.length;
  const byId = new Map(seeding.rows.map((r) => [r.franchiseId, r]));
  const start = (read: (r: StandingRow) => number) => Float64Array.from(ids, (id) => { const r = byId.get(id); return r ? read(r) : 0; });
  const played = { w: start((r) => r.w), l: start((r) => r.l), pf: start((r) => r.pointsFor), cat: start((r) => r.catWins), divW: start((r) => r.divW), divL: start((r) => r.divL), h2hW: new Float64Array(n * n), h2hL: new Float64Array(n * n) };
  // A simulated game is never a tie, so ties stay as played.
  const t = start((r) => r.t), divT = start((r) => r.divT), h2hT = new Float64Array(n * n);
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    const x = seeding.h2h.get(`${ids[a]}|${ids[b]}`);
    if (x) { played.h2hW[a * n + b] = x.w; played.h2hL[a * n + b] = x.l; h2hT[a * n + b] = x.t; }
  }
  const now = { w: new Float64Array(n), l: new Float64Array(n), pf: new Float64Array(n), cat: new Float64Array(n), divW: new Float64Array(n), divL: new Float64Array(n), h2hW: new Float64Array(n * n), h2hL: new Float64Array(n * n) };
  const { w, l, pf, cat, divW, divL, h2hW, h2hL } = now;
  const pct = new Float64Array(n);
  const divisionOf = ids.map((id) => byId.get(id)?.division ?? null);
  const sameDivision = games.map((g) => divisionOf[g.a] != null && divisionOf[g.a] === divisionOf[g.b]);
  const draftPos = new Map(seeding.draftOrder.map((id, i) => [id, i]));
  const draft = ids.map((id) => draftPos.get(id) ?? 0);
  const teams = ids.map((_, i) => i);
  const facts: RankingFacts<number> = {
    pct: (i) => pct[i],
    pointsFor: (i) => pf[i],
    catWins: (i) => cat[i],
    divPct: (i) => winPct(divW[i], divL[i], divT[i]),
    draftPosition: (i) => draft[i],
    h2hPct: (i, group) => {
      let hw = 0, hl = 0, ht = 0;
      for (const o of group) if (o !== i) { const k = i * n + o; hw += h2hW[k]; hl += h2hL[k]; ht += h2hT[k]; }
      return winPct(hw, hl, ht);
    },
  };
  return (wins, medianWins) => {
    for (const k of Object.keys(now) as (keyof typeof now)[]) now[k].set(played[k]);
    for (let i = 0; i < games.length; i++) {
      const { a, b } = games[i], ka = wins[i], kb = perMatchup - ka;
      w[a] += ka; l[a] += kb; w[b] += kb; l[b] += ka;
      if (!week.pointsPerWeek) { pf[a] += ka; pf[b] += kb; }
      cat[a] += ka; cat[b] += kb;
      if (sameDivision[i]) { divW[a] += ka; divL[a] += kb; divW[b] += kb; divL[b] += ka; }
      h2hW[a * n + b] += ka; h2hL[a * n + b] += kb; h2hW[b * n + a] += kb; h2hL[b * n + a] += ka;
    }
    week.teamWeeks.forEach((i, k) => {
      if (week.pointsPerWeek) pf[i] += week.pointsPerWeek[i];
      if (week.medianPerWeek > 0) { w[i] += medianWins[k]; l[i] += week.medianPerWeek - medianWins[k]; }
    });
    for (let i = 0; i < n; i++) pct[i] = winPct(w[i], l[i], t[i]);
    return rankTeams(teams, seeding.tiebreakers, facts);
  };
}

/** OddsWeekRules by team place: the team-weeks left (teamWeeksOf), each team's points a week, the median's games a week. */
interface WeekAdds { teamWeeks: number[]; pointsPerWeek: Float64Array | null; medianPerWeek: number }

export interface OddsTeam { franchiseId: string; w: number; l: number; t: number; pointsFor: number; /** 0..1, how strong the team is; 0.5 is average. */ strength: number }
export interface OddsMatchup { a: string; b: string; /** The week it is played: a team's points and its median game count once a week (OddsWeekRules). */ week?: number }

/**
 * Team strength from the season so far, pulled toward average early: the
 * win rate over (games + 6), so a 3-0 start reads .667 rather than 1.000.
 * `power` (0..1) blends in half and half when the caller has one.
 */
export function strengthOf(w: number, l: number, t: number, power?: number | null): number {
  const g = w + l + t;
  const rate = (w + 0.5 * t + 3) / (g + 6);
  return power == null ? rate : 0.5 * rate + 0.5 * power;
}

/** Chance the first team wins a matchup, from the strength gap; a gap of 0.25 is about 3 to 1. */
export function winChance(a: number, b: number): number {
  return 1 / (1 + Math.exp(-(a - b) * 4.4));
}

/**
 * How many of a matchup's wins go to the first team, from one random draw: `atLeast[k - 1]` is the chance of k or more
 * when each win is its own coin of chance `p` (the binomial tail). The same spread as one draw a win, at a fraction of
 * the draws in a category league. With one win a matchup this is `rand() < p`.
 */
export function winTails(p: number, perMatchup: number): number[] {
  // The chance of exactly k wins, built up one coin at a time.
  let exact = [1];
  for (let c = 0; c < perMatchup; c++) exact = Array.from({ length: c + 2 }, (_, k) => (exact[k] ?? 0) * (1 - p) + (exact[k - 1] ?? 0) * p);
  const tails: number[] = [];
  let sum = 0;
  for (let k = perMatchup; k >= 1; k--) { sum += exact[k]; tails[k - 1] = sum; }
  return tails;
}

/** Simulations a league gets by default. */
export const ODDS_SIMS = 3000;
/**
 * What one odds run may spend in a league with several opponents a period (games x perMatchup x sims), so a big schedule
 * cannot hold the server up: a 30-team, k=7 league has about 2,300 games left at the start. Set when a matchup took one
 * draw a category; it takes one in all since Dec 26 2026, so the cap is well inside what a run can afford now. One game a
 * period never hits this, so those leagues keep ODDS_SIMS.
 */
export const ODDS_DRAW_BUDGET = 10_000_000;
export const ODDS_MIN_SIMS = 200;

/** How many simulations to run: ODDS_SIMS, fewer for a big many-opponent schedule so the run stays bounded. */
export function simsFor(gameCount: number, perMatchup: number, opponentsPerPeriod: number): number {
  if (opponentsPerPeriod <= 1) return ODDS_SIMS;
  const perSim = Math.max(1, gameCount * Math.max(1, perMatchup));
  return Math.max(ODDS_MIN_SIMS, Math.min(ODDS_SIMS, Math.floor(ODDS_DRAW_BUDGET / perSim)));
}

/**
 * `perMatchup` is how many wins a matchup hands out: 1 in a points league, the
 * category count in a category league (a week's 18 categories are split as
 * by a weighted coin each, winTails), so simulated weeks weigh the same as played ones.
 */
// Known simplification: a team's games inside one period share a single stat line in real life, but each game here is
// drawn on its own coin, so the spread of a team's wins is understated when several opponents are played a period.
export function simulatePlayoffOdds(teams: OddsTeam[], remaining: OddsMatchup[], spots: number, sims = 3000, rand: () => number = Math.random, perMatchup = 1,
  /** The league's seeding from a ranked list, when it is not simply the ranking: division winners first (standings seedOrder). */
  seed?: (ranked: string[]) => string[],
  /** SC12: rank each simulated finish as the seeding does (winning percentage, then the league's tie-breakers). Without it: wins, then points, then a coin. */
  seeding?: OddsSeeding, rules?: OddsWeekRules): Map<string, number> {
  return new Map(Array.from(simulateSeedOdds(teams, remaining, spots, sims, rand, perMatchup, seed, seeding, rules), ([id, o]) => [id, o.odds]));
}

/** One team's chances, in percent to the tenth: of a playoff spot, and of each playoff seed (the 1st first). */
export interface SeedOdds { odds: number; seeds: number[] }

/** The one simulation (arguments as simulatePlayoffOdds'): who makes the field, and in which seed, counted over the same seasons. */
export function simulateSeedOdds(teams: OddsTeam[], remaining: OddsMatchup[], spots: number, sims = ODDS_SIMS, rand: () => number = Math.random, perMatchup = 1,
  seed?: (ranked: string[]) => string[], seeding?: OddsSeeding, rules?: OddsWeekRules): Map<string, SeedOdds> {
  if (!teams.length || spots <= 0) return new Map(teams.map((t) => [t.franchiseId, { odds: 0, seeds: [] }]));
  const places = Math.min(spots, teams.length);
  const idx = new Map(teams.map((t, i) => [t.franchiseId, i]));
  const games = remaining.filter((m) => idx.has(m.a) && idx.has(m.b)).map((m) => ({ a: idx.get(m.a)!, b: idx.get(m.b)!, week: m.week, tails: winTails(winChance(teams[idx.get(m.a)!].strength, teams[idx.get(m.b)!].strength), perMatchup) }));
  const ppw = rules?.pointsPerWeek;
  const week: WeekAdds = { teamWeeks: teamWeeksOf(games), pointsPerWeek: ppw ? Float64Array.from(teams, (t) => ppw.get(t.franchiseId) ?? 0) : null, medianPerWeek: Math.max(0, Math.floor(rules?.medianPerWeek ?? 0)) };
  // A team's game against the median: its strength against an average team's.
  const medianTails = week.medianPerWeek > 0 ? teams.map((t) => winTails(winChance(t.strength, 0.5), week.medianPerWeek)) : [];
  const made = new Array(teams.length).fill(0);
  const seeded = teams.map(() => new Array<number>(places).fill(0));
  const w = new Array(teams.length), pf = new Array(teams.length);
  const ids = teams.map((t) => t.franchiseId);
  const kas = new Array(games.length).fill(0);
  const medianKs = new Array(week.medianPerWeek > 0 ? week.teamWeeks.length : 0).fill(0);
  const rankFinish = seeding ? finishRanker(seeding, ids, games, perMatchup, week) : null;
  for (let s = 0; s < sims; s++) {
    for (let i = 0; i < teams.length; i++) { w[i] = teams[i].w + 0.5 * teams[i].t; pf[i] = teams[i].pointsFor; }
    games.forEach((g, gi) => {
      const u = rand();
      let ka = 0;
      while (ka < perMatchup && u < g.tails[ka]) ka += 1;
      kas[gi] = ka;
      w[g.a] += ka; w[g.b] += perMatchup - ka;
      if (!week.pointsPerWeek) { pf[g.a] += ka; pf[g.b] += perMatchup - ka; }
    });
    week.teamWeeks.forEach((i, k) => {
      if (week.pointsPerWeek) pf[i] += week.pointsPerWeek[i];
      if (week.medianPerWeek > 0) {
        const u = rand();
        let km = 0;
        while (km < week.medianPerWeek && u < medianTails[i][km]) km += 1;
        medianKs[k] = km;
        w[i] += km;
      }
    });
    // Rank as the seeding does when it is known (SC12); else by wins, then points for, then a coin. Count who is inside the line.
    const order = rankFinish
      ? rankFinish(kas, medianKs)
      : teams.map((_, i) => i).sort((x, y) => w[y] - w[x] || pf[y] - pf[x] || (rand() < 0.5 ? -1 : 1));
    const field = seed ? seed(order.map((i) => teams[i].franchiseId)).map((id) => idx.get(id)!) : order;
    for (let k = 0; k < places; k++) { made[field[k]] += 1; seeded[field[k]][k] += 1; }
  }
  const share = (n: number) => Math.round((n / sims) * 1000) / 10;
  return new Map(teams.map((t, i) => [t.franchiseId, { odds: share(made[i]), seeds: seeded[i].map(share) }]));
}

/** Best first: the chance of a spot, then of the 1st seed, the 2nd and so on, so teams already in read in seed order. */
export function bySeedOdds(a: { odds: number; seeds?: number[] }, b: { odds: number; seeds?: number[] }): number {
  if (b.odds !== a.odds) return b.odds - a.odds;
  const x = a.seeds ?? [], y = b.seeds ?? [];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((y[i] ?? 0) !== (x[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  return 0;
}

/** The most seed columns a table draws; the seeds past the last one share it. */
export const SEED_COLUMNS = 8;
export interface SeedColumn { from: number; to: number; label: string }
/** A table's seed columns: 1st to 6th by name, plain numbers in a bigger field, and one column for the tail past eight. */
export function seedColumns(spots: number, most = SEED_COLUMNS): SeedColumn[] {
  return Array.from({ length: Math.min(spots, most) }, (_, i) => {
    const from = i + 1, to = from === most ? spots : from;
    return { from, to, label: to > from ? `${from}-${to}` : spots <= 6 ? ordinal(from) : String(from) };
  });
}
/** A team's chance of a seed in the column. */
export const seedColumnOdds = (seeds: readonly number[], c: SeedColumn): number => Math.round(seeds.slice(c.from - 1, c.to).reduce((n, v) => n + v, 0) * 10) / 10;

/** A chance as a whole number that never rounds a live one away: 0.3 reads "<1" and 99.8 reads ">99". */
export const chanceText = (v: number): string => (v <= 0 ? "0" : v < 1 ? "<1" : v >= 100 ? "100" : v > 99 ? ">99" : String(Math.round(v)));

/** The last regular-season week with every matchup final; null before one is. */
export function lastFinalWeek(matchups: readonly { week: number; status: string; playoffRound?: number | null }[]): number | null {
  const regular = matchups.filter((m) => !m.playoffRound);
  const open = new Set(regular.filter((m) => m.status !== "final").map((m) => Number(m.week)));
  const done = regular.map((m) => Number(m.week)).filter((w) => !open.has(w));
  return done.length ? Math.max(...done) : null;
}

/** Games back of the leader the standings way: half the win gap plus half the loss gap. */
export function gamesBack(leader: { w: number; l: number }, row: { w: number; l: number }): number {
  return Math.max(0, ((leader.w - row.w) + (row.l - leader.l)) / 2);
}
