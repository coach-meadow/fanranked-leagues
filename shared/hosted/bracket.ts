/**
 * Playoff bracket rules and text helpers (hardening plan 0.2), shared by the shell, the season plan, the settings
 * screens and the playoff engine.
 */
import { byeCount, finishOrder, matchupTiebreakerLabel, type MatchupTiebreaker } from "./standings";
import { STANDARD_PLAYOFF_SIDES } from "./setup";
import { playoffRoundCount, roundWeeksOf } from "./scoringPeriods";
import { shiftIsoDay, fmtIsoMonthDay, fmtDaySpan } from "./etTime";

/** Round names by how many rounds are left for the configured field: Championship, Semifinals, Quarterfinals, else "Round N" (W087 SE4). */
export function roundName(round: number, teams: number): string {
  const total = Math.max(1, Math.ceil(Math.log2(Math.max(2, Number(teams) || 2))));
  const left = total - round + 1;
  if (left === 1) return "Championship";
  if (left === 2) return "Semifinals";
  if (left === 3) return "Quarterfinals";
  return `Round ${round}`;
}

/** A playoff round's name in the season plan: with byes (6 or 12 teams) the first round is "Round 1", not a quarterfinal. */
export function playoffRoundName(round: number, teams: number): string {
  const base = roundName(round, teams);
  return round === 1 && byeCount(teams) > 0 && base === "Quarterfinals" ? "Round 1" : base;
}

/** Standard bracket slot order for a power-of-two field: [1] -> [1,2] ->
 *  [1,4,2,3] -> [1,8,4,5,2,7,3,6]. Adjacent pairs are round-1 matches, and
 *  pairing adjacent survivors reproduces the classic fixed bracket. */
export function bracketSlots(fieldSize: number): number[] {
  let size = 1;
  while (size < fieldSize) size *= 2;
  let slots = [1];
  while (slots.length < size) {
    const next: number[] = [];
    for (const s of slots) next.push(s, 2 * slots.length + 1 - s);
    slots = next;
  }
  return slots;
}

/** Round-1 pairs for a field, best seed first, from the classic slot order; slots past the field are byes. */
export function firstRoundPairs(seeded: readonly string[]): [string, string][] {
  const slots = bracketSlots(seeded.length);
  const pairs: [string, string][] = [];
  for (let i = 0; i < slots.length; i += 2) {
    const a = slots[i], b = slots[i + 1];
    if (a <= seeded.length && b <= seeded.length) pairs.push([seeded[a - 1], seeded[b - 1]]);
  }
  return pairs;
}

// ── Placement games ──────────────────────────────────────────────────────────

/** settings.playoffs.placement: no placement games, one game for third, or a game for every place. */
export const PLACEMENT_MODES = ["none", "third", "all"] as const;
export type PlacementMode = (typeof PLACEMENT_MODES)[number];
export const PLACEMENT_LABELS: Record<PlacementMode, string> = { none: "None", third: "Third-place game", all: "Every place" };

/** The stored placement mode; an old `true` reads as a third-place game, anything else as none. */
export function placementModeOf(p: { placement?: unknown } | null | undefined): PlacementMode {
  const v = p?.placement;
  if (v === "third" || v === "all") return v;
  if (v === true) return "third";
  return "none";
}

// ── Toilet bowl format ───────────────────────────────────────────────────────

/**
 * settings.playoffs.toiletBowlFormat: how the teams that miss the
 * playoffs play their bracket. "losers", the standard: the loser of each game moves on and the last team left is the
 * toilet bowl loser. "winners": seeded by regular-season record, the winner of each game moves on, and every team gets
 * a place in it, 1 for its winner (settings.playoffs.toiletPlaces), which a league can set its next draft's order by
 * (draftOrderBasis.ts). Unset reads as "losers", so every league saved before it plays as it did.
 */
export const TOILET_BOWL_FORMATS = ["losers", "winners"] as const;
export type ToiletBowlFormat = (typeof TOILET_BOWL_FORMATS)[number];
export const TOILET_BOWL_FORMAT_LABELS: Record<ToiletBowlFormat, string> = { losers: "Loser moves on", winners: "Winner moves on" };

/** The stored toilet bowl format; anything but "winners" reads as the standard losers-advance bracket. */
export function toiletBowlFormatOf(p: { toiletBowlFormat?: unknown } | null | undefined): ToiletBowlFormat {
  return p?.toiletBowlFormat === "winners" ? "winners" : "losers";
}

/** The toilet bowl in the rule book's and the summaries' words, by format: the short value, the full line and the phrase the playoff sentence lists. */
export const TOILET_BOWL_RULE: Record<ToiletBowlFormat, { short: string; full: string; phrase: string }> = {
  losers: { short: "Yes, loser moves on", full: "Yes. Teams that miss the playoffs play a bracket where the loser moves on; the last team left is the toilet bowl loser.", phrase: "a toilet bowl for the teams that miss" },
  winners: { short: "Yes, winner moves on", full: "Yes. Teams that miss the playoffs play a bracket seeded by record where the winner moves on; every team in it gets a place, the winner first.", phrase: "a toilet bowl for the teams that miss, winner moves on" },
};

/** The round each team went out in, from a bracket's finished games (a bye row has no loser). `winnerOf` names a game's winner. */
export function lostInRounds<M extends { playoffRound?: unknown; status?: unknown; franchiseA: string; franchiseB: string | null }>(rows: readonly M[], winnerOf: (m: M) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of rows) {
    if (m.status !== "final" || !m.franchiseB) continue;
    const w = winnerOf(m);
    out[w === m.franchiseA ? m.franchiseB : m.franchiseA] = Number(m.playoffRound);
  }
  return out;
}

/**
 * Every team's place in a finished knockout bracket, 1 for its winner, or null until it has one. The winner first, then
 * each team by the round it went out in, the later round first (the final's loser is 2nd), and teams out in the same
 * round by seed, the better seed first. Places games settled (placement games, `places`) win over that order, through
 * the season's final order (standings.ts finishOrder). The championship bracket's places are every playoff team's
 * finish (settings.playoffs.finish); a winners-advance toilet bowl's are its teams' places (settings.playoffs.toiletPlaces).
 */
export function bracketPlaces(x: { seeds: Record<string, number>; winner: string | null | undefined; lostIn: Record<string, number>; runnerUp?: string | null; places?: Record<string, number> | null }): Record<string, number> | null {
  const ids = Object.keys(x.seeds);
  if (!x.winner || !ids.includes(x.winner)) return null;
  const out = (id: string) => (id === x.winner ? Number.MAX_SAFE_INTEGER : x.lostIn[id] ?? 0);
  const base = [...ids].sort((a, b) => out(b) - out(a) || (x.seeds[a] ?? 99) - (x.seeds[b] ?? 99));
  const order = finishOrder(base, { champion: x.winner, runnerUp: x.runnerUp ?? null, places: x.places ?? null });
  return Object.fromEntries(order.map((id, i) => [id, i + 1]));
}

// ── Side options ─────────────────────────────────────────────────────────────
//
// What each side option needs (checked over every bracket size from 2 to 24):
//   reseeding changes a pairing only from 6 teams up;
//   a consolation bracket needs 2 or more first-round losers (4, 6, 7, 8, 10 to 16, 18 and up; not 2, 3, 5, 9, 17);
//   in a 4-team bracket the consolation game and the third-place game are the same game (the two semifinal losers),
//   and from 5 teams up Every place takes the first-round losers, so each of those turns the consolation bracket off;
//   a toilet bowl needs 2 or more teams outside the bracket;
//   Every place needs 3 or more rounds, a third-place game needs two semifinal losers (4 or more teams);
//   seeding division winners first needs 2 or more divisions.

/** The side options a bracket plays (settings.playoffs, plus the effective placement mode). */
export interface SideOptions { reseed: boolean; consolation: boolean; divisionWinnersFirst: boolean; toiletBowl: boolean; placement: PlacementMode }
/** The league facts a side option can need; one left out is not checked. */
export interface BracketContext { teamCount?: number; divisions?: number }

/** Which side options can change anything for a bracket of `teams`. ctx fields left out are not checked. */
export function bracketOptions(teams: number, ctx: BracketContext = {}) {
  const rounds = playoffRoundCount(teams);
  const firstRoundLosers = teams >= 2 ? (teams - byeCount(teams)) / 2 : 0;
  return {
    reseed: teams >= 6,
    consolation: firstRoundLosers >= 2,
    toiletBowl: ctx.teamCount == null || ctx.teamCount - teams >= 2,
    divisionWinnersFirst: ctx.divisions == null || ctx.divisions >= 2,
    placements: (rounds >= 3 ? ["none", "third", "all"] : teams >= 4 ? ["none", "third"] : ["none"]) as PlacementMode[],
    /** The placement mode that takes the first-round losers and so turns the consolation bracket off: every place, or in a 4-team bracket the third-place game, which is the consolation game there. */
    consolationClash: (rounds >= 3 ? "all" : "third") as PlacementMode,
  };
}

/** The side options a bracket plays. One that cannot apply reads as standard; the placement mode wins a clash with the consolation bracket. */
export function effectiveSideOptions(p: { teams?: unknown; reseed?: unknown; consolation?: unknown; divisionWinnersFirst?: unknown; toiletBowl?: unknown; placement?: unknown } | null | undefined, ctx: BracketContext = {}): SideOptions {
  const teams = Number(p?.teams ?? 0);
  const ok = bracketOptions(teams, ctx);
  let placement = placementModeOf(p);
  if (!ok.placements.includes(placement)) placement = ok.placements.includes("third") ? "third" : "none";
  return {
    reseed: ok.reseed ? Boolean(p?.reseed) : STANDARD_PLAYOFF_SIDES.reseed,
    consolation: ok.consolation && Boolean(p?.consolation) && placement !== ok.consolationClash,
    divisionWinnersFirst: ok.divisionWinnersFirst && Boolean(p?.divisionWinnersFirst),
    toiletBowl: ok.toiletBowl && Boolean(p?.toiletBowl),
    placement,
  };
}

/** One side option changed, with the interlock: the consolation bracket and its clashing placement mode turn each other off. */
/**
 * What each side option does, in one line: the hint under its switch in League Settings and under its row in the setup
 * wizard. `ok` is bracketOptions for the league's bracket, which decides how the consolation bracket and the placement
 * games read where the two clash.
 */
export function sideOptionHint(k: keyof SideOptions, ok: ReturnType<typeof bracketOptions>): string {
  const clashThird = ok.consolationClash === "third";
  switch (k) {
    case "reseed": return "The top seed always meets the lowest seed left.";
    case "consolation": return clashThird ? "The two semifinal losers play one more game. It takes the place of a third-place game." : "Teams that lose in the first round play their own bracket.";
    case "divisionWinnersFirst": return "Division winners take the top seeds regardless of record.";
    case "toiletBowl": return "Teams that miss the playoffs play a bracket where the loser moves on.";
    case "placement": return `Losers keep playing for a final place: 3rd, 5th, 7th and on with Every place.${!ok.consolation ? "" : clashThird ? " The third-place game takes the place of the consolation bracket." : " Every place uses the first-round losers, so it turns the consolation bracket off."}`;
  }
}

export function withSideOption(cur: SideOptions, patch: Partial<SideOptions>, teams: number): SideOptions {
  const clash = bracketOptions(teams).consolationClash;
  const next = { ...cur, ...patch };
  if (patch.consolation === true && next.placement === clash) next.placement = clash === "all" ? "third" : "none";
  if (patch.placement === clash) next.consolation = false;
  return next;
}

/**
 * The side options a change actually moved. A screen that keeps the league's stored value for an option it hides
 * (reseed under 6 teams reads as standard) writes only these, so an unrelated click never overwrites it.
 */
export function sideOptionChanges(cur: SideOptions, next: SideOptions): Partial<SideOptions> {
  const out: Partial<SideOptions> = {};
  for (const k of Object.keys(next) as (keyof SideOptions)[]) if (next[k] !== cur[k]) (out as Record<string, unknown>)[k] = next[k];
  return out;
}

/**
 * Who took a stored head-to-head result: points read the winner, categories compare wins and losses. A tied matchup a
 * tie-breaker settled (result.tiebreak, matchup or playoff tie-breakers) carries its winner beside the even score.
 */
export function matchupSide(r: any): "a" | "b" | "tie" {
  if (r.kind === "h2h_points") return r.winner;
  if (r.tiebreak && (r.winner === "a" || r.winner === "b")) return r.winner;
  return r.wins > r.losses ? "a" : r.losses > r.wins ? "b" : "tie";
}

/** The line under a tied matchup a tie-breaker settled, or null. */
export function tiebreakLine(result: any, aName: string, bName: string | null, playoff: boolean): string | null {
  if (!result?.tiebreak) return null;
  const rule = matchupTiebreakerLabel(result.tiebreak as MatchupTiebreaker, result.kind, playoff);
  return `The matchup tied, and ${result.winner === "a" ? aName : bName ?? "the other team"} took it on ${rule.charAt(0).toLowerCase()}${rule.slice(1)}.`;
}

/**
 * A side's result for the week: categories compare wins and losses from that side, points read the winner.
 * null for a bye or no result. The one-win matchup head (h2hMode most_categories) shows it as a pill.
 */
export function sideOutcome(result: any, side: "a" | "b"): "win" | "loss" | "tie" | null {
  if (!result || result.kind === "bye" || result.notCounted) return null;
  if (result.kind === "h2h_points") return result.winner === side ? "win" : result.winner === "a" || result.winner === "b" ? "loss" : "tie";
  if (result.tiebreak && (result.winner === "a" || result.winner === "b")) return result.winner === side ? "win" : "loss";
  const mine = Number(side === "a" ? result.wins : result.losses), theirs = Number(side === "a" ? result.losses : result.wins);
  return mine > theirs ? "win" : theirs > mine ? "loss" : "tie";
}

export function sideWon(result: any, side: "a" | "b"): boolean {
  return sideOutcome(result, side) === "win";
}

/** A side's score as the shell prints it: points to one decimal, categories as wins-losses-ties from that side. */
export function scoreText(result: any, side: "a" | "b"): string {
  if (!result || result.kind === "bye") return "";
  if (result.kind === "h2h_points") return Number(side === "a" ? result.a : result.b).toFixed(1);
  return side === "a" ? `${result.wins}-${result.losses}-${result.ties}` : `${result.losses}-${result.wins}-${result.ties}`;
}

// ── Week and round labels ────────────────────────────────────────────────────

/** "Playoff Round 2": a playoff week's label. The live week, the schedule, week scoring
 *  and the past seasons all name a round with it.
 */
export const playoffRoundLabel = (round: number) => `Playoff Round ${round}`;

/** A week as the commissioner's scoring list names it: "Week 5", or "Playoff Round 1" for a playoff week. */
export const scoringWeekLabel = (w: { week: number; round: number | null }) => (w.round ? playoffRoundLabel(w.round) : `Week ${w.week}`);

// ── When round 1 starts ──────────────────────────────────────────────────────

/**
 * The day Playoff Round 1 starts: the day after the last regular-season matchup ends, or the
 * league's Playoffs Start when that is later, so a gap left before the playoffs stays a gap and no round is dated
 * before the night it is created. A regular season that runs past Playoffs Start still finishes first. `today`, the day
 * the bracket is drawn: the commissioner's Start before Playoffs Start opens round 1 that day, never a day already gone.
 */
export function playoffRoundOneStart(regularEnd: string, playoffsStart: string | null | undefined, today?: string | null): string {
  const next = shiftIsoDay(regularEnd, 1);
  const wanted = playoffsStart && today && today < playoffsStart ? today : playoffsStart;
  return wanted && wanted > next ? wanted : next;
}

/** A sentence for the commissioner when the regular season's last day and Playoffs Start disagree, else null. */
export function playoffDatesNote(regularEnd: string | null | undefined, playoffsStart: string | null | undefined): string | null {
  if (!regularEnd || !playoffsStart) return null;
  const next = shiftIsoDay(regularEnd, 1);
  if (playoffsStart === next) return null;
  if (playoffsStart > next) {
    const last = shiftIsoDay(playoffsStart, -1);
    const gap = last === next ? fmtIsoMonthDay(next) : fmtDaySpan(next, last);
    return `The regular season ends ${fmtIsoMonthDay(regularEnd)} and Playoffs Start is ${fmtIsoMonthDay(playoffsStart)}, so ${gap} has no matchup.`;
  }
  return `The regular season runs to ${fmtIsoMonthDay(regularEnd)}, past Playoffs Start (${fmtIsoMonthDay(playoffsStart)}), so Playoff Round 1 starts ${fmtIsoMonthDay(next)}.`;
}

// ── A bracket under way, and how long one runs ───────────────────────────────

/** True while a seeded bracket is being played: the league is in season and the seeds are drawn. */
export function playoffsLocked(settings: { playoffs?: { seeds?: unknown } | null } | null | undefined, state: string | null | undefined): boolean {
  const seeds = settings?.playoffs?.seeds;
  return state === "in_season" && !!seeds && typeof seeds === "object" && Object.keys(seeds).length > 0;
}

/**
 * True when a save changes how the bracket plays, read the way the engine reads it: the field, each
 * round's length and the side options as the bracket can play them. A page re-sending the same bracket in another
 * spelling changes nothing.
 */
export function playoffShapeChanged(before: Record<string, unknown> | null | undefined, after: Record<string, unknown> | null | undefined): boolean {
  const shape = (p: Record<string, unknown> | null | undefined) => {
    const teams = Math.max(0, Number(p?.teams ?? 0) || 0);
    const rounds = Array.from({ length: Math.max(1, playoffRoundCount(teams)) }, (_, i) => roundWeeksOf(p, i + 1));
    // As playoffEngine.ts playoffConfig reads them. Division winners first is read only at the seeding, already done.
    return JSON.stringify({ teams, rounds, reseed: Boolean(p?.reseed), consolation: effectiveSideOptions(p).consolation, toiletBowl: Boolean(p?.toiletBowl), toiletBowlFormat: toiletBowlFormatOf(p), placement: placementModeOf(p) });
  };
  return shape(before) !== shape(after);
}

/** The line a save that changes a bracket under way gets. */
export const PLAYOFFS_LOCKED_LINE = "The playoffs have started. Playoff Teams, the round lengths and the bracket options stay as they are until the season ends.";

/**
 * Rounds a bracket plays: the championship bracket's, or the toilet bowl's when it needs more. The toilet
 * bowl takes every team outside the field and plays losers-advance rounds on the same byes, so 6 teams outside a
 * 4-team field need 3 rounds to the championship's 2.
 */
export function bracketRoundCount(p: { teams?: unknown; toiletBowl?: unknown } | null | undefined, teamCount?: number | null): number {
  const teams = Math.max(0, Number(p?.teams ?? 0) || 0);
  const main = playoffRoundCount(teams);
  const rest = teamCount != null && main > 0 && p?.toiletBowl ? Math.max(0, Number(teamCount) - teams) : 0;
  return Math.max(main, rest >= 2 ? playoffRoundCount(rest) : 0);
}

// ── The commissioner's Start and Advance (League Settings, Season) ──────────

/** What the bracket read (playoffEngine.ts playoffBracket) gives the controls: its rounds, whether the regular season is final, the champion. */
export interface PlayoffControlsInput { rounds: { matchups: { status: string }[] }[]; regularFinal: boolean; champion: string | null }

/**
 * The commissioner's playoff controls. Start shows until the bracket has a round and opens once every regular-season
 * week is final; Advance shows once it has started, until there is a champion, and opens once every matchup in the
 * round is final. `line` is the sentence beside the buttons. Rounds start and advance on their own from the nightly
 * job; the controls are for the commissioner who will not wait.
 */
export function playoffControls(b: PlayoffControlsInput): { showStart: boolean; canStart: boolean; showAdvance: boolean; canAdvance: boolean; line: string } {
  const started = b.rounds.length > 0;
  const current = started ? b.rounds[b.rounds.length - 1] : null;
  const currentFinal = !!current && current.matchups.every((m) => m.status === "final");
  const line = !started
    ? (b.regularFinal ? "The regular season is final. The job starts the bracket on the playoff date; start it now if you do not want to wait." : "Start opens once every regular-season week is final.")
    : b.champion ? "The bracket is complete."
    : currentFinal ? "This round is final. The job advances it overnight; advance now if you do not want to wait."
    : "Advance opens once every matchup in the round is final.";
  return { showStart: !started, canStart: !started && b.regularFinal, showAdvance: started && !b.champion, canAdvance: started && !b.champion && currentFinal, line };
}

/** The teams left in a bracket in the order the next round pairs them: by seed when the league reseeds, else by bracket slot. */
export function orderEntrants<T>(left: readonly T[], reseed: boolean, keys: { seed: (t: T) => number; slot: (t: T) => number }): T[] {
  const key = reseed ? keys.seed : keys.slot;
  return [...left].sort((x, y) => key(x) - key(y));
}

/** That order as games: best against worst when the league reseeds (an odd team out, the best, gets the bye), else neighbours. */
export function pairOrdered<T>(ordered: readonly T[], reseed: boolean): [T, T | null][] {
  const byes: [T, T | null][] = reseed && ordered.length % 2 === 1 ? [[ordered[0], null]] : [];
  const rest = ordered.slice(byes.length);
  if (reseed) return [...byes, ...Array.from({ length: rest.length / 2 }, (_, i): [T, T | null] => [rest[i], rest[rest.length - 1 - i]])];
  return Array.from({ length: Math.ceil(rest.length / 2) }, (_, i): [T, T | null] => [rest[2 * i], rest[2 * i + 1] ?? null]);
}
