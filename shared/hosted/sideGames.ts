/**
 * Side games inside a league (dynasty build plan 7.8). Pure: week keys for
 * pick-em, scoring of picks against results, and the prospect bracket
 * (seeding, pairings, advancing a round from votes, and scoring entries).
 */
export const PICKEM_GAME = "pickem";
export const BRACKET_GAME = "bracket";
export const BRACKET_VOTE_GAME = "bracket_vote";
export const BRACKET_SIZES = [8, 16] as const;
export type BracketSize = typeof BRACKET_SIZES[number];

/** Monday of the week that holds the date, as YYYY-MM-DD. */
export function mondayOf(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}
export function addDays(isoDate: string, n: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Printed in place of the side games until their table is in (migration 0071). */
export const SIDE_GAMES_OFF_LINE = "Side games arrive with the next database update.";
/** Printed when no pick-em week takes picks. */
export const PICKEM_NONE_OPEN = "No week is open for picks right now.";

/** The pick-em question in a league without head-to-head weeks. */
export const PICKEM_TOP_QUESTION = "Which team scores the most this week?";

/** How the prospect bracket works, ready to print. */
export const BRACKET_HOW = "The league's rostered prospects, seeded by rank, in a single-elimination bracket. Everyone fills one in; the league votes each round; 1, 2, 4 and 8 points a round for right calls.";

/** Head-to-head weeks: one pick per matchup. Everyone else: name the top team of the week. */
export type PickemPicks = { winners?: Record<string, "a" | "b">; top?: string };
export type PickemResult = { winners?: Record<string, "a" | "b" | "tie">; top?: string | null };

export function validatePickemPicks(v: any, mode: "h2h" | "top", matchupIds: string[], franchiseIds: string[]): string | null {
  if (!v || typeof v !== "object") return "picks must be an object";
  if (mode === "h2h") {
    if (!v.winners || typeof v.winners !== "object") return "pick a winner for each matchup";
    for (const [id, side] of Object.entries(v.winners)) {
      if (!matchupIds.includes(id)) return "that matchup is not in this week";
      if (side !== "a" && side !== "b") return "a pick is a or b";
    }
    if (Object.keys(v.winners).length === 0) return "pick at least one matchup";
    return null;
  }
  if (typeof v.top !== "string" || !franchiseIds.includes(v.top)) return "pick one team";
  return null;
}

/** Points for one entry against one week's results: a point per correct call. */
export function scorePickem(picks: PickemPicks | null | undefined, result: PickemResult | null | undefined): { points: number; of: number } {
  if (!picks || !result) return { points: 0, of: 0 };
  if (result.winners) {
    const ids = Object.keys(result.winners);
    let points = 0;
    for (const id of ids) if (result.winners[id] !== "tie" && picks.winners?.[id] === result.winners[id]) points += 1;
    return { points, of: ids.filter((id) => result.winners![id] !== "tie").length };
  }
  if (result.top) return { points: picks.top === result.top ? 1 : 0, of: 1 };
  return { points: 0, of: 0 };
}

export interface Seed { id: string; name: string; rank: number | null; team?: string | null }
export interface Bracket { size: BracketSize; seeds: Seed[]; round: number; results: Record<string, string[]>; openedAt: string; closedAt?: string | null; champion?: string | null }

export function roundsFor(size: number): number { return Math.round(Math.log2(size)); }
export const ROUND_NAMES: Record<number, string[]> = { 8: ["Quarterfinals", "Semifinals", "Final"], 16: ["Round of 16", "Quarterfinals", "Semifinals", "Final"] };
export const ROUND_POINTS = [1, 2, 4, 8];
/** A round's name in a bracket of this size ("Quarterfinals"), else "Round <n>". */
export const bracketRoundName = (size: number, round: number): string => ROUND_NAMES[size]?.[round - 1] ?? `Round ${round}`;

/** Standard seeding order so 1 meets 16 and the top two seeds can only meet in the final. */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2 + 1;
    const next: number[] = [];
    for (const s of order) next.push(s, n - s);
    order = next;
  }
  return order;
}

/**
 * A round robin over the teams by the circle method: every pair meets exactly once, one slate per round. An odd count
 * gets a bye slot, so each round one team sits out.
 */
export function roundRobin<T>(teams: readonly T[]): [T, T][][] {
  const slots: (T | null)[] = [...teams];
  if (slots.length % 2 === 1) slots.push(null);
  const n = slots.length;
  const out: [T, T][][] = [];
  for (let r = 0; r < n - 1; r++) {
    const slate: [T, T][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = slots[i], b = slots[n - 1 - i];
      if (a != null && b != null) slate.push([a, b]);
    }
    out.push(slate);
    // Keep the first slot fixed and rotate the rest one place.
    slots.splice(1, 0, slots.pop()!);
  }
  return out;
}

/**
 * Plays a seeded single-elimination bracket of `field` teams and returns the champion's seed (1 = the top seed), or
 * null with no field. The bracket is the next power of two; the top seeds sit out the first round where the field
 * falls short of it. `winner` decides each match between two seeds, in bracket order; `final` says it is the last one
 * and `round` which round it is in, from 0.
 */
export function walkBracket(field: number, winner: (a: number, b: number, final: boolean, round: number) => number): number | null {
  if (field < 1) return null;
  let size = 1;
  while (size < field) size *= 2;
  let alive: (number | null)[] = seedOrder(size).map((seed) => (seed <= field ? seed : null));
  for (let round = 0; alive.length > 1; round++) {
    const through: (number | null)[] = [];
    for (let i = 0; i < alive.length; i += 2) {
      const a = alive[i], b = alive[i + 1];
      through.push(a != null && b != null ? winner(a, b, alive.length === 2, round) : a ?? b);
    }
    alive = through;
  }
  return alive[0];
}

export function buildBracket(seeds: Seed[], size: BracketSize, openedAt: string): Bracket {
  if (seeds.length < size) throw new Error(`a ${size}-player bracket needs ${size} prospects`);
  const ordered = seedOrder(size).map((n) => seeds[n - 1]);
  return { size, seeds: ordered, round: 1, results: {}, openedAt, closedAt: null, champion: null };
}

/** The ids meeting in a round: round 1 from the seeds, later rounds from the previous winners. */
export function pairingsFor(b: Bracket, round: number, override?: Record<string, string[]>): [string, string][] {
  const results = override ?? b.results;
  const ids = round === 1 ? b.seeds.map((s) => s.id) : results[`r${round - 1}`] ?? [];
  const out: [string, string][] = [];
  for (let i = 0; i + 1 < ids.length; i += 2) out.push([ids[i], ids[i + 1]]);
  return out;
}

export function seedNumber(b: Bracket, id: string): number {
  const idx = b.seeds.findIndex((s) => s.id === id);
  return idx < 0 ? 99 : seedOrder(b.size)[idx];
}

/** Winners for a round from votes; a tie goes to the better seed. */
export function tallyRound(b: Bracket, round: number, votes: { pair: number; playerId: string }[]): string[] {
  const pairs = pairingsFor(b, round);
  return pairs.map(([x, y], i) => {
    const vx = votes.filter((v) => v.pair === i && v.playerId === x).length;
    const vy = votes.filter((v) => v.pair === i && v.playerId === y).length;
    if (vx !== vy) return vx > vy ? x : y;
    return seedNumber(b, x) <= seedNumber(b, y) ? x : y;
  });
}

export function advanceBracket(b: Bracket, winners: string[], closedAt: string): Bracket {
  const key = `r${b.round}`;
  const results = { ...b.results, [key]: winners };
  const last = b.round >= roundsFor(b.size);
  return { ...b, results, round: last ? b.round : b.round + 1, closedAt: last ? closedAt : null, champion: last ? winners[0] ?? null : null };
}

/** An entry is a full set of picks per round; each round's picks must come from the entry's own previous winners. */
export type BracketEntry = { picks: Record<string, string[]> };
export function validateBracketEntry(v: any, b: Bracket): string | null {
  if (!v || typeof v !== "object" || !v.picks || typeof v.picks !== "object") return "fill in the bracket";
  const rounds = roundsFor(b.size);
  for (let r = 1; r <= rounds; r++) {
    const picks = v.picks[`r${r}`];
    const pairs = pairingsFor(b, r, r === 1 ? undefined : v.picks);
    if (!Array.isArray(picks) || picks.length !== pairs.length) return `pick every ${ROUND_NAMES[b.size]?.[r - 1] ?? `round ${r}`} winner`;
    for (const [i, id] of picks.entries()) if (!pairs[i] || !pairs[i].includes(id)) return "a pick must come from its own matchup";
  }
  return null;
}

export function scoreBracketEntry(entry: BracketEntry | null | undefined, b: Bracket): { points: number; max: number } {
  if (!entry) return { points: 0, max: 0 };
  let points = 0, max = 0;
  const rounds = roundsFor(b.size);
  for (let r = 1; r <= rounds; r++) {
    const actual = b.results[`r${r}`];
    const pts = ROUND_POINTS[r - 1];
    max += (b.size / Math.pow(2, r)) * pts;
    if (!actual) continue;
    const mine = entry.picks[`r${r}`] ?? [];
    for (const id of actual) if (mine.includes(id)) points += pts;
  }
  return { points, max };
}
