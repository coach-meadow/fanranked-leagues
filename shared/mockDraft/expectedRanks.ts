/**
 * Pick Impact while rosters are unfinished. Pure.
 *
 * Early in a draft every team is mostly replacement lines, so the teams sit level in every category and a plain rank
 * counts any edge as a full place. A middle reliever a hair over the replacement line in all five pitching categories
 * went "1st" in five and outscored a first-round bat, and a starter with no saves fell to last in saves for being a few
 * saves short. A plain rank says who is ahead, never by how much.
 *
 * Here a category is scored by how likely your total ends up ahead of each other team's once the open starting seats
 * are drafted. One seat swings a team's total by the category's `spread` (how far one starter moves it, measured across
 * the players who will be starters), so two teams with `a` and `b` seats still to draft are sqrt(a + b) spreads apart
 * in doubt, and a lead is worth its share of that doubt. With no seats left to draft the doubt is zero and this is the
 * plain comparison, a tie worth half: the roto points of standings.ts.
 */
import { normCdf } from "./odds";

/** Starting seats a team has still to draft, per side. */
export interface OpenSeats { hitters: number; pitchers: number }

export interface DoubtCategory {
  /** Each team's total (null = no line, behind every number). */
  values: ReadonlyArray<number | null>;
  lowerIsBetter: boolean;
  side: "hitting" | "pitching";
  /** How far one starting seat moves a team's total (seatSpread in pickImpact.ts); 0 = no doubt. */
  spread: number;
}

/** How unsure the gap between two teams is: one spread per seat either still has to draft. */
export function doubtBetween(spread: number, seatsA: number, seatsB: number): number {
  const seats = Math.max(0, seatsA) + Math.max(0, seatsB);
  return spread > 0 && seats > 0 ? spread * Math.sqrt(seats) : 0;
}

/** The chance `mine` finishes ahead of `theirs`. Without doubt: 1 ahead, 0 behind, half for a tie. */
export function aheadChance(mine: number | null, theirs: number | null, lowerIsBetter: boolean, doubt: number): number {
  if (mine == null || theirs == null) return mine == null ? (theirs == null ? 0.5 : 0) : 1;
  const lead = lowerIsBetter ? theirs - mine : mine - theirs;
  if (!(doubt > 0)) return lead > 0 ? 1 : lead < 0 ? 0 : 0.5;
  return normCdf(lead / doubt);
}

const seatsOn = (open: OpenSeats, side: DoubtCategory["side"]) => (side === "hitting" ? open.hitters : open.pitchers);

export interface ExpectedRoom {
  teams: number;
  me: number;
  cats: DoubtCategory[];
  open: ReadonlyArray<OpenSeats>;
  /** ahead[c][t]: the teams team t is expected to finish ahead of in category c (0 to teams - 1). */
  ahead: number[][];
  /** total[t]: `ahead` summed over the categories. Roto points are the category count plus this. */
  total: number[];
  /** mineVs[c][t]: the chance `me` finishes ahead of team t in category c. */
  mineVs: number[][];
  /** unsure[c]: some seat that moves category c is still to be drafted, so its ranks are expected ranks. */
  unsure: boolean[];
}

/** Every team's expected standing in every category, as the room stands. */
export function expectedRoom(cats: DoubtCategory[], open: ReadonlyArray<OpenSeats>, me: number): ExpectedRoom {
  const teams = open.length;
  const total = new Array<number>(teams).fill(0);
  const ahead: number[][] = [];
  const mineVs: number[][] = [];
  const unsure: boolean[] = [];
  for (const cat of cats) {
    const row = new Array<number>(teams).fill(0);
    const vs = new Array<number>(teams).fill(0);
    for (let i = 0; i < teams; i++) {
      for (let j = i + 1; j < teams; j++) {
        const p = aheadChance(cat.values[i] ?? null, cat.values[j] ?? null, cat.lowerIsBetter, doubtBetween(cat.spread, seatsOn(open[i], cat.side), seatsOn(open[j], cat.side)));
        row[i] += p;
        row[j] += 1 - p;
        if (i === me) vs[j] = p;
        else if (j === me) vs[i] = 1 - p;
      }
    }
    row.forEach((v, t) => { total[t] += v; });
    ahead.push(row);
    mineVs.push(vs);
    unsure.push(cat.spread > 0 && open.some((o) => seatsOn(o, cat.side) > 0));
  }
  return { teams, me, cats, open, ahead, total, mineVs, unsure };
}

export interface ExpectedAfter {
  /** mine[c]: the teams `me` is expected to finish ahead of in category c after the pick. */
  mine: number[];
  /** total[t]: every team's summed `ahead` after the pick (a team `me` passes loses what `me` gains on it). */
  total: number[];
  unsure: boolean[];
}

/**
 * The room after `me` moves to `values[c]` in each category (undefined = that category is unchanged) with `openAfter`
 * seats still to draft. Only `me`'s pairs are worked again.
 */
export function expectedAfter(room: ExpectedRoom, values: ReadonlyArray<number | null | undefined>, openAfter: OpenSeats): ExpectedAfter {
  const { teams, me, cats, open } = room;
  const total = room.total.slice();
  const mine: number[] = [];
  const unsure: boolean[] = [];
  cats.forEach((cat, c) => {
    const v = values[c];
    if (v === undefined) { mine.push(room.ahead[c][me]); unsure.push(room.unsure[c]); return; }
    let sum = 0;
    for (let t = 0; t < teams; t++) {
      if (t === me) continue;
      const p = aheadChance(v, cat.values[t] ?? null, cat.lowerIsBetter, doubtBetween(cat.spread, seatsOn(openAfter, cat.side), seatsOn(open[t], cat.side)));
      sum += p;
      total[t] += room.mineVs[c][t] - p;
    }
    total[me] += sum - room.ahead[c][me];
    mine.push(sum);
    unsure.push(cat.spread > 0 && (seatsOn(openAfter, cat.side) > 0 || open.some((o, t) => t !== me && seatsOn(o, cat.side) > 0)));
  });
  return { mine, total, unsure };
}

/** The place a team is expected to finish in a category, from the teams it is expected to finish ahead of. */
export function expectedRank(ahead: number, teams: number): number {
  return Math.min(teams, Math.max(1, Math.round(teams - ahead)));
}

/** Standard deviation of the numbers given (0 for fewer than two). */
export function spreadOf(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
}
