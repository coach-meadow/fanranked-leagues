/**
 * A draft order from last season's stats in a league's own scoring, for a site with no player values connected. Points
 * leagues rank on the points each player scored; category leagues on how far he would move an average team in each
 * category. Either way he is worth what he does above the best player left over at his position once every team's
 * starting lineup is full, so a good catcher is not buried under average outfielders. Players with no line last season
 * follow: major leaguers, then prospects from the highest level down, the youngest first. Pure.
 */
import { MINORS_LEVELS } from "../baseball/playerLevels";
import { activeKeys, hasSlots, leagueRosterSlotsOf, matchSeats, normalizeCustomSlots, slotCount, slotEligible, STANDARD_SLOTS } from "./rosterSlots";
import {
  categoryValue, DEFAULT_POINTS_WEIGHTS, DEFAULT_ROTO_CATS, isLowerBetter, isPitcherStat, isPointsFormat, pointsScoreRaw, scoringContext, sumStatLines, type ScoringContext, type StatLine,
} from "./scoringFormats";

export interface LastSeasonPlayer {
  id: string;
  name: string;
  /** Where he is eligible in this league. */
  positions: string[];
  level: string | null;
  age: number | null;
  /** Last season's totals in ledger keys, a side he did not play left out. */
  bat: StatLine | null;
  arm: StatLine | null;
}

export const isPitcherPosition = (p: string) => p === "SP" || p === "RP" || p === "P";

/** What last season was worth in the league's scoring, before position is weighed. */
export function lastSeasonWorth(players: readonly LastSeasonPlayer[], settings: any, teams: number): Map<string, number> {
  const scoring = settings?.scoring;
  const ctx = scoringContext(settings);
  const played = players.filter((p) => p.bat || p.arm);
  if (isPointsFormat(scoring?.format)) {
    const weights: Record<string, number> = scoring?.weights ?? DEFAULT_POINTS_WEIGHTS;
    return new Map(played.map((p) => [p.id, (p.bat ? pointsScoreRaw(p.bat, weights, ctx) : 0) + (p.arm ? pointsScoreRaw(p.arm, weights, ctx) : 0)]));
  }

  const cats: string[] = Array.isArray(scoring?.categories) && scoring.categories.length ? scoring.categories.map(String) : DEFAULT_ROTO_CATS;
  const worth = new Map<string, number>(played.map((p) => [p.id, 0]));
  const { seats } = startingSeats(settings, 1);
  for (const side of ["bat", "arm"] as const) {
    const sideCats = cats.filter((c) => isPitcherStat(c, ctx) === (side === "arm"));
    const spots = Math.max(1, seats.filter((s) => (side === "arm" ? isPitcherPosition(s) : !isPitcherPosition(s))).length);
    const lines = played.flatMap((p) => (p[side] ? [{ id: p.id, line: p[side]! }] : []));
    if (!lines.length || !sideCats.length) continue;
    // Who a league this size starts depends on what each is worth, and what each is worth depends on who starts, so it
    // is settled in rounds from everyone who played. By playing time alone no closer would start, and every save would
    // look priceless.
    let found = new Map<string, number>();
    let starters: readonly { id: string; line: StatLine }[] = lines;
    for (let round = 0; round < SETTLING_ROUNDS; round++) {
      found = categoryWorth(lines, starters, sideCats, spots, ctx);
      starters = [...lines].sort((a, b) => found.get(b.id)! - found.get(a.id)!).slice(0, spots * teams);
    }
    for (const [id, v] of Array.from(found)) worth.set(id, worth.get(id)! + v);
  }
  return worth;
}

/** Enough for the starters to stop changing by more than a player or two. */
const SETTLING_ROUNDS = 5;

/** One side's players: how far each moves a team of average `starters`, in steps the size of the spread between them. */
function categoryWorth(lines: readonly { id: string; line: StatLine }[], starters: readonly { line: StatLine }[], cats: readonly string[], spots: number, ctx: ScoringContext): Map<string, number> {
  const worth = new Map(lines.map((l) => [l.id, 0]));
  const average = scaled(sumStatLines(starters.map((s) => s.line)), 1 / starters.length);
  const team = scaled(average, spots);
  for (const cat of cats) {
    const base = categoryValue(cat, team, ctx);
    if (base == null || !Number.isFinite(base)) continue;
    // Taking an average starter's place on that team: his own total for a counting stat, his pull on the rate for a rate.
    const move = (line: StatLine) => {
      const v = categoryValue(cat, swapped(team, average, line), ctx);
      return v == null || !Number.isFinite(v) ? 0 : (v - base) * (isLowerBetter(cat, ctx) ? -1 : 1);
    };
    const spread = deviation(starters.map((s) => move(s.line)));
    if (!(spread > 0)) continue;
    for (const { id, line } of lines) worth.set(id, worth.get(id)! + move(line) / spread);
  }
  return worth;
}

const scaled = (line: StatLine, by: number): StatLine => Object.fromEntries(Object.entries(line).map(([k, v]) => [k, v * by]));
function swapped(team: StatLine, out: StatLine, into: StatLine): StatLine {
  const next: StatLine = { ...team };
  for (const k of Array.from(new Set([...Object.keys(out), ...Object.keys(into)]))) next[k] = (next[k] ?? 0) - (out[k] ?? 0) + (into[k] ?? 0);
  return next;
}
function deviation(values: readonly number[]): number {
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);
}

/** Every team's starting seats, one entry a seat. */
function startingSeats(settings: any, teams: number) {
  const saved = leagueRosterSlotsOf(settings);
  const slots = hasSlots(saved) ? saved : STANDARD_SLOTS;
  const custom = normalizeCustomSlots(settings?.roster?.customSlots ?? settings?.customSlots);
  const count = (key: string) => custom.find((c) => c.key === key)?.count ?? slotCount(slots, key);
  const seats = activeKeys(custom).flatMap((key) => new Array<string>(count(key) * teams).fill(key));
  return { seats, custom };
}

/** Pure: every player's id, best first. */
export function rankByLastSeason(players: readonly LastSeasonPlayer[], league: { settings: any; teams: number }): string[] {
  const worth = lastSeasonWorth(players, league.settings, league.teams);
  const byWorth = players.filter((p) => worth.has(p.id)).sort((a, b) => worth.get(b.id)! - worth.get(a.id)! || a.name.localeCompare(b.name));
  const { seats, custom } = startingSeats(league.settings, league.teams);
  // Seated best first. Once a set of positions has no seat left it never has one again, so it is not searched twice.
  const kind = (i: number) => [...byWorth[i].positions].sort().join("/");
  const full = new Set<string>();
  const seated = matchSeats(byWorth, seats, custom, {
    order: byWorth.map((_, i) => i),
    admit: (i) => { if (full.has(kind(i))) return false; full.add(kind(i)); return true; },
    onSeat: (i) => { full.delete(kind(i)); },
  });
  const spare = byWorth.filter((_, i) => seated[i] == null);
  const leftOver = new Map<string, number>();
  for (const slot of Array.from(new Set(seats))) {
    const next = spare.find((p) => slotEligible(p, slot, custom)) ?? [...byWorth].reverse().find((p) => slotEligible(p, slot, custom));
    if (next) leftOver.set(slot, worth.get(next.id)!);
  }
  const above = new Map(byWorth.map((p) => {
    const levels = Array.from(leftOver).filter(([slot]) => slotEligible(p, slot, custom)).map(([, v]) => v);
    // A player who fits no seat follows everyone who does.
    return [p.id, levels.length ? worth.get(p.id)! - Math.min(...levels) : -Infinity] as const;
  }));
  const regulars = [...byWorth].sort((a, b) => above.get(b.id)! - above.get(a.id)! || worth.get(b.id)! - worth.get(a.id)!);
  const rest = players.filter((p) => !worth.has(p.id))
    .sort((a, b) => levelPlace(a.level) - levelPlace(b.level) || (a.age ?? 99) - (b.age ?? 99) || a.name.localeCompare(b.name));
  return [...regulars, ...rest].map((p) => p.id);
}

/** The majors, then the affiliate levels from the top, then everyone else. */
const LEVELS: readonly string[] = ["MLB", ...MINORS_LEVELS];
const levelPlace = (level: string | null) => { const at = LEVELS.indexOf(level ?? ""); return at < 0 ? LEVELS.length : at; };
