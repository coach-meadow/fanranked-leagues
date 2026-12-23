/**
 * Playoff odds: the chance each team finishes in a playoff spot,
 * from a simulation of the regular-season matchups still to play. Each
 * remaining matchup is decided by a coin weighted by the two teams' strength;
 * the season is played out a few thousand times and the finishes counted.
 * Pure, so it tests without a database.
 */
import { rankStandings, type StandingRow, type Tiebreaker, winPct } from "./standings";

/**
 * SC12: what the real seeding reads (standings.ts rankStandings): each team's row, each pair's record,
 * the league's tie-breakers and the draft order. Given to simulatePlayoffOdds, every simulated finish ranks by winning
 * percentage and then the league's tie-breakers, as the bracket will.
 */
export interface OddsSeeding { rows: readonly StandingRow[]; h2h: ReadonlyMap<string, { w: number; l: number; t: number }>; tiebreakers: Tiebreaker[]; draftOrder: string[] }

/** One simulated finish ranked as the seeding ranks it: the played rows plus each simulated game, by rankStandings. */
function seededFinish(seeding: OddsSeeding, ids: readonly string[], games: readonly { a: number; b: number }[], wins: readonly number[], perMatchup: number): string[] {
  const base = new Map(seeding.rows.map((r) => [r.franchiseId, r]));
  const rows = new Map<string, StandingRow>(ids.map((id) => {
    const r = base.get(id);
    return [id, r ? { ...r } : { franchiseId: id, w: 0, l: 0, t: 0, pct: 0, pointsFor: 0, catWins: 0, divW: 0, divL: 0, divT: 0, division: null }];
  }));
  const h2h = new Map(Array.from(seeding.h2h, ([k, v]) => [k, { ...v }]));
  const pair = (a: string, b: string, w: number, l: number) => { const x = h2h.get(`${a}|${b}`) ?? { w: 0, l: 0, t: 0 }; x.w += w; x.l += l; h2h.set(`${a}|${b}`, x); };
  games.forEach((g, i) => {
    const a = rows.get(ids[g.a])!, b = rows.get(ids[g.b])!;
    const ka = wins[i], kb = perMatchup - wins[i];
    a.w += ka; a.l += kb; b.w += kb; b.l += ka;
    a.pointsFor += ka; b.pointsFor += kb; a.catWins += ka; b.catWins += kb;
    if (a.division != null && a.division === b.division) { a.divW += ka; a.divL += kb; b.divW += kb; b.divL += ka; }
    pair(a.franchiseId, b.franchiseId, ka, kb); pair(b.franchiseId, a.franchiseId, kb, ka);
  });
  const list = Array.from(rows.values()).map((r) => ({ ...r, pct: winPct(r.w, r.l, r.t) }));
  return rankStandings(list, seeding.tiebreakers, h2h, seeding.draftOrder).map((r) => r.franchiseId);
}

export interface OddsTeam { franchiseId: string; w: number; l: number; t: number; pointsFor: number; /** 0..1, how strong the team is; 0.5 is average. */ strength: number }
export interface OddsMatchup { a: string; b: string }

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

/** Simulations a league gets by default. */
export const ODDS_SIMS = 3000;
/**
 * Random draws one odds run may spend in a league with several opponents a period (games x perMatchup x sims). A
 * 30-team, k=7 league has about 2,300 games left at the start: 2,300 x 18 x 3,000 is 124M draws, around 3 seconds of
 * blocked event loop in a single-process server. 10M draws is about 250 ms. One game a period never hits this, so
 * those leagues keep ODDS_SIMS and their seeded output.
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
 * category count in a category league (a week's 18 categories are split by
 * a weighted coin each), so simulated weeks weigh the same as played ones.
 */
// Known simplification: a team's games inside one period share a single stat line in real life, but each game here is
// drawn on its own coin, so the spread of a team's wins is understated when several opponents are played a period.
export function simulatePlayoffOdds(teams: OddsTeam[], remaining: OddsMatchup[], spots: number, sims = 3000, rand: () => number = Math.random, perMatchup = 1,
  /** The league's seeding from a ranked list, when it is not simply the ranking: division winners first (standings seedOrder). */
  seed?: (ranked: string[]) => string[],
  /** SC12: rank each simulated finish as the seeding does (winning percentage, then the league's tie-breakers). Without it: wins, then points, then a coin. */
  seeding?: OddsSeeding): Map<string, number> {
  const out = new Map<string, number>(teams.map((t) => [t.franchiseId, 0]));
  if (!teams.length || spots <= 0) return out;
  if (spots >= teams.length) { for (const t of teams) out.set(t.franchiseId, 100); return out; }
  const idx = new Map(teams.map((t, i) => [t.franchiseId, i]));
  const games = remaining.filter((m) => idx.has(m.a) && idx.has(m.b)).map((m) => ({ a: idx.get(m.a)!, b: idx.get(m.b)!, p: winChance(teams[idx.get(m.a)!].strength, teams[idx.get(m.b)!].strength) }));
  const made = new Array(teams.length).fill(0);
  const w = new Array(teams.length), pf = new Array(teams.length);
  const ids = teams.map((t) => t.franchiseId);
  const kas = new Array(games.length).fill(0);
  for (let s = 0; s < sims; s++) {
    for (let i = 0; i < teams.length; i++) { w[i] = teams[i].w + 0.5 * teams[i].t; pf[i] = teams[i].pointsFor; }
    games.forEach((g, gi) => {
      let ka = 0;
      for (let c = 0; c < perMatchup; c++) if (rand() < g.p) ka += 1;
      kas[gi] = ka;
      w[g.a] += ka; pf[g.a] += ka; w[g.b] += perMatchup - ka; pf[g.b] += perMatchup - ka;
    });
    // Rank as the seeding does when it is known (SC12); else by wins, then points for, then a coin. Count who is inside the line.
    const order = seeding
      ? seededFinish(seeding, ids, games, kas, perMatchup).map((id) => idx.get(id)!)
      : teams.map((_, i) => i).sort((x, y) => w[y] - w[x] || pf[y] - pf[x] || (rand() < 0.5 ? -1 : 1));
    const field = seed ? seed(order.map((i) => teams[i].franchiseId)).map((id) => idx.get(id)!) : order;
    for (let k = 0; k < spots; k++) made[field[k]] += 1;
  }
  for (let i = 0; i < teams.length; i++) out.set(teams[i].franchiseId, Math.round((made[i] / sims) * 1000) / 10);
  return out;
}

/** Games back of the leader the standings way: half the win gap plus half the loss gap. */
export function gamesBack(leader: { w: number; l: number }, row: { w: number; l: number }): number {
  return Math.max(0, ((leader.w - row.w) + (row.l - leader.l)) / 2);
}
