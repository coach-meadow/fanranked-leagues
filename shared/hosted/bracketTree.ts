/**
 * The championship bracket as a tree: every round,
 * the ones still to be drawn included, each game's two sides, and which games of the round before feed it. The engine
 * (server/hosted/playoffEngine.ts) stores a round only once the one before is final, so the later rounds are worked out
 * here from its own rules: byes to the best seeds, the classic slot order, or best against worst where the league
 * reseeds. Where reseeding leaves the pairings open, the round says so and no game claims a feeder. Pure.
 */
import { bracketSlots, firstRoundPairs, matchupSide, orderEntrants, pairOrdered, playoffRoundName } from "./bracket";
import { andList } from "../words";
import { fmtIsoMonthDay, shiftIsoDay } from "./etTime";
import type { BracketGame, BracketJson } from "./playoffBracket";
import { playoffRoundCount, roundWeeksOf } from "./scoringPeriods";

/** One side of a game: a team; the winner of a game (by its two seeds, null when they are not known); or a seed among those left. */
export type TreeSide = { teamId: string } | { winnerOf: [number, number] | null } | { rank: number; of: number };
export interface TreeMatchup { franchiseA: string; franchiseB: string | null; status?: string | null; result?: unknown; startsOn?: string | null; endsOn?: string | null; bracket?: string | null }
export interface TreeGame<M> { /** The stored game; null in a round not drawn yet. */ game: M | null; a: TreeSide; /** Null for a bye. */ b: TreeSide | null; /** The games of the round before that feed it, by index, top to bottom. */ feeders: number[] }
export interface TreeRound<M> { round: number; startsOn: string | null; endsOn: string | null; games: TreeGame<M>[]; /** Reseeding decides who plays whom once the round before is over: every game before feeds the round as a whole. */ open: boolean }
export interface TreeInput<M> { rounds: readonly { round: number; matchups: readonly M[] }[]; seeds: Readonly<Record<string, number>>; config: { teams?: unknown; reseed?: unknown; weeksPerRound?: unknown; roundWeeks?: unknown } }

/** A team or game on its way into the next round. */
interface Entrant { side: TreeSide; /** The team, once it is known. */ teamId: string | null; from: number | null; /** Its place in the slot order, and its best possible seed. */ slot: number; seed: number }

export function bracketTree<M extends TreeMatchup>({ rounds, seeds, config }: TreeInput<M>): TreeRound<M>[] {
  const seedOf = (id: string) => seeds[id] ?? 99;
  const field = Object.keys(seeds).length || Number(config.teams ?? 0);
  const slotOf = new Map(bracketSlots(field).map((seed, i) => [seed, i]));
  const drawn = rounds.map((r) => ({ round: r.round, main: r.matchups.filter((m) => !m.bracket) })).filter((r) => r.main.length > 0).sort((x, y) => x.round - y.round);
  if (drawn.length === 0) return [];
  const out: TreeRound<M>[] = drawn.map(({ round, main }, i) => {
    const used = new Set<number>();
    const before = i > 0 ? drawn[i - 1].main : [];
    const feeder = (id: string | null) => {
      const k = id ? before.findIndex((m, n) => !used.has(n) && (m.franchiseA === id || m.franchiseB === id)) : -1;
      if (k >= 0) used.add(k);
      return k >= 0 ? [k] : [];
    };
    return {
      round, open: false, startsOn: main[0].startsOn ?? null, endsOn: main[0].endsOn ?? null,
      games: main.map((m) => ({ game: m, a: { teamId: m.franchiseA }, b: m.franchiseB ? { teamId: m.franchiseB } : null, feeders: [...feeder(m.franchiseA), ...feeder(m.franchiseB)] })),
    };
  });

  const last = drawn[drawn.length - 1];
  const team = (id: string, from: number | null): Entrant => ({ side: { teamId: id }, teamId: id, from, slot: slotOf.get(seedOf(id)) ?? 99, seed: seedOf(id) });
  let entrants: Entrant[] = last.main.map((m, k) => {
    if (!m.franchiseB) return team(m.franchiseA, k);
    const won = m.status === "final" && m.result ? matchupSide(m.result) : "tie";
    // A level game sends the better seed on; the engine says so when it draws the next round, so it stays open here.
    if (won !== "tie") return team(won === "a" ? m.franchiseA : m.franchiseB, k);
    const [x, y] = [team(m.franchiseA, k), team(m.franchiseB, k)].sort((p, q) => p.seed - q.seed);
    return { side: { winnerOf: y.seed < 99 ? [x.seed, y.seed] : null }, teamId: null, from: k, slot: Math.min(x.slot, y.slot), seed: x.seed };
  });
  if (last.round === 1) {
    const playing = new Set(last.main.flatMap((m) => [m.franchiseA, m.franchiseB]));
    entrants.push(...Object.keys(seeds).filter((id) => !playing.has(id)).map((id) => team(id, null)));
  }

  let endsOn = last.main[0].endsOn ?? null;
  const total = playoffRoundCount(field);
  for (let round = last.round + 1; round <= total && entrants.length >= 2; round++) {
    const reseed = Boolean(config.reseed);
    const n = entrants.length;
    const ordered = orderEntrants(entrants, reseed, { seed: (e) => e.seed, slot: (e) => e.slot });
    const open = reseed && n > 2 && entrants.filter((e) => !e.teamId).length > 1;
    // The teams with a bye hold the best seeds, so their ranks among those left are already settled.
    const settled = ordered.findIndex((e) => !(e.teamId && e.from == null));
    const at = (i: number): Entrant => (open && (settled < 0 || i >= settled) ? { ...ordered[i], side: { rank: i + 1, of: n } } : ordered[i]);
    // A main bracket is a power of two once its byes are in, so no team is left without a game here.
    const pairs = pairOrdered(ordered.map((_, i) => at(i)), reseed).filter((p): p is [Entrant, Entrant] => p[1] != null);
    const startsOn = endsOn ? shiftIsoDay(endsOn, 1) : null;
    endsOn = startsOn ? shiftIsoDay(startsOn, 7 * roundWeeksOf(config, round) - 1) : null;
    out.push({ round, open, startsOn, endsOn, games: pairs.map(([a, b]) => ({ game: null, a: a.side, b: b.side, feeders: open ? [] : [a.from, b.from].filter((x): x is number => x != null) })) });
    entrants = pairs.map(([a, b], k) => ({ side: { winnerOf: !open && a.teamId && b.teamId ? [a.seed, b.seed] : null }, teamId: null, from: k, slot: Math.min(a.slot, b.slot), seed: Math.min(a.seed, b.seed) }));
  }
  return untangled(out);
}

/**
 * What bracketTree draws for a bracket not started yet: round 1 as the engine would pair it if the playoffs began with
 * these teams, best seed first (standings.ts seedOrder). The Rules tab's Playoffs card.
 */
export function projectedRounds(seeded: readonly string[], config: TreeInput<TreeMatchup>["config"], startsOn: string): Pick<TreeInput<TreeMatchup>, "rounds" | "seeds"> {
  const endsOn = shiftIsoDay(startsOn, 7 * roundWeeksOf(config, 1) - 1);
  return {
    seeds: Object.fromEntries(seeded.map((id, i) => [id, i + 1])),
    rounds: [{ round: 1, matchups: firstRoundPairs(seeded).map(([franchiseA, franchiseB]) => ({ franchiseA, franchiseB, startsOn, endsOn })) }],
  };
}

/** The same rounds with each one's games in the order the next round takes them, so no two lines cross. */
function untangled<M>(rounds: TreeRound<M>[]): TreeRound<M>[] {
  const out = rounds.map((r) => ({ ...r, games: r.games.map((g) => ({ ...g })) }));
  for (let i = out.length - 1; i > 0; i--) {
    if (out[i].open) continue;
    const before = out[i - 1];
    const fed = out[i].games.flatMap((g) => g.feeders);
    const order = [...fed, ...before.games.map((_, k) => k).filter((k) => !fed.includes(k))];
    before.games = order.map((k) => before.games[k]);
    for (const g of out[i].games) g.feeders = g.feeders.map((k) => order.indexOf(k));
  }
  return out;
}

/** One day on the way to the title: "Aug 31", "Semifinals", "1 v 4 and 2 v 3". */
export interface PlayoffDate { date: string; label: string; sub: string }

/**
 * The playoffs as dates: the last regular-season day, each round's
 * first day with who plays in it, and the day the champion is known. A round already drawn keeps its stored days; the
 * rest follow the one before, as the engine will draw them. Empty with no bracket or no first day.
 */
export function playoffDates({ config, startsOn, rounds = [], lastWeek, seasonEnd }: {
  config: TreeInput<TreeMatchup>["config"]; /** The day round 1 starts. */ startsOn: string | null | undefined; rounds?: TreeInput<TreeMatchup>["rounds"];
  /** The regular season's last week and its last day. */ lastWeek?: { label: string; endsOn: string } | null; seasonEnd?: string | null;
}): PlayoffDate[] {
  const teams = Number(config.teams ?? 0);
  const total = playoffRoundCount(teams);
  const stored = (round: number) => rounds.find((r) => r.round === round)?.matchups.find((m) => !m.bracket && m.startsOn && m.endsOn);
  let from = stored(1)?.startsOn ?? startsOn ?? null;
  if (!total || !from) return [];
  const first = firstRoundPairs(Array.from({ length: teams }, (_, i) => String(i + 1))).map(([a, b]) => `${a} v ${b}`);
  const byes = bracketSlots(teams).length - teams;
  const out: PlayoffDate[] = lastWeek ? [{ date: lastWeek.endsOn, label: `${lastWeek.label} Ends`, sub: "Seeds lock" }] : [];
  let last = from;
  for (let round = 1; round <= total; round++) {
    from = stored(round)?.startsOn ?? from;
    const before = round > 1 ? `${playoffRoundName(round - 1, teams).replace(/s$/, "")} winners` : "";
    out.push({ date: from, label: playoffRoundName(round, teams), sub: round === 1 ? andList(first) : round === 2 && byes > 0 ? `${byes === 1 ? "Seed 1" : `Seeds ${andList(Array.from({ length: byes }, (_, i) => i + 1))}`} and the ${before}` : before });
    last = stored(round)?.endsOn ?? shiftIsoDay(from, 7 * roundWeeksOf(config, round) - 1);
    from = shiftIsoDay(last, 1);
  }
  out.push({ date: last, label: "Champion", sub: seasonEnd && seasonEnd >= last ? `Season ends ${fmtIsoMonthDay(seasonEnd)}` : "The title is decided" });
  return out;
}

/** A finished bracket's game or bye as the tree takes it; `game` is null for a bye. */
export interface PlayedMatchup extends TreeMatchup { game: BracketGame | null }

/** A past season's rebuilt bracket (playoffBracket.ts) as the same tree: every round is played, a bye keeps its team's
 *  place in the first round it sat out, and placement and consolation games stay out of it. */
export function playedBracketTree(bracket: Pick<BracketJson, "rounds">): TreeRound<PlayedMatchup>[] {
  return bracketTree<PlayedMatchup>({
    seeds: {}, config: {},
    rounds: bracket.rounds.map((r, i) => ({
      round: i + 1,
      matchups: [
        ...r.games.filter((g) => g.kind === "bracket").map((g): PlayedMatchup => ({ franchiseA: g.a.teamKey, franchiseB: g.b.teamKey, status: "final", game: g })),
        ...r.byes.map((b): PlayedMatchup => ({ franchiseA: b.teamKey, franchiseB: null, status: "final", game: null })),
      ],
    })),
  });
}
