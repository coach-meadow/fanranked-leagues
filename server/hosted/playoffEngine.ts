/**
 * Playoffs (task B6): bracket generation, round advancement, and champion
 * determination on top of the existing matchup + scoring machinery. Playoff
 * matchups are ordinary hosted_matchups rows (playoff_round set) whose
 * window spans the round's full length, so scoreWeek/previewWeek score them
 * with zero new code.
 *
 * settings.playoffs: { teams: 4|6|8 (any 2..16 accepted), weeksPerRound: 1-3,
 * reseed: boolean }. Seeds snapshot into settings.playoffs.seeds at start.
 * Ties in a playoff matchup advance the higher seed (documented in UI), unless
 * settings.playoffs.tiebreakers settled them when the round scored (result.tiebreak).
 *
 * Side brackets, each a distinct `bracket` value
 * on hosted_matchups:
 *   "consolation"  round-1 losers play on (settings.playoffs.consolation)
 *   "toilet"       the teams that missed the playoffs play a losers-advance
 *                  bracket from round 1; the team left is the toilet bowl
 *                  loser (settings.playoffs.toiletBowl, toiletBowlLoser). With
 *                  toiletBowlFormat "winners" it is seeded by
 *                  record and the winner moves on, and every team in it gets a
 *                  place, 1 its winner (settings.playoffs.toiletPlaces)
 *   "place3", "place5", ...  placement games (settings.playoffs.placement):
 *                  "third" is one game for third between the semifinal
 *                  losers; "all" has every championship loser keep playing
 *                  for the best place left. Final places land in
 *                  settings.playoffs.places, with 1 and 2 from the final.
 * Once a champion is crowned every playoff team has a finish, 1 the champion
 * (settings.playoffs.finish, bracket.ts bracketPlaces), kept up to date while
 * placement games still play. A league can order its next draft by the two
 * (shared/hosted/draftOrderBasis.ts).
 */
import { and, asc, eq, isNull, isNotNull } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { bumpLeague } from "./leagueReadCache";
import { resolveCalendar } from "../../shared/hosted/calendar";
import { etDate, fmtIsoMonthDay } from "../../shared/hosted/etTime";
import { hostedMatchups, type HostedMatchup } from "../../shared/models/hostedMatchups";
import { hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { h2hStandings, seasonStandings, matchupScope, matchupSeasonPatch } from "./seasonEngine";
import { resolveDivisions, seedOrder, playoffTeamsOverProblem } from "../../shared/hosted/standings";
import { matchupColumns } from "./seasonEngine";
import { roundWeeksOf, MAX_WEEKS_PER_ROUND } from "@shared/hosted/scoringPeriods";
import { bracketPlaces, lostInRounds, toiletBowlFormatOf, type ToiletBowlFormat, effectiveSideOptions, matchupSide, placementModeOf, playoffRoundOneStart, playoffDatesNote, playoffsLocked, playoffShapeChanged, bracketRoundCount, PLAYOFFS_LOCKED_LINE, type PlacementMode } from "../../shared/hosted/bracket";
import { notifySeasonClosed } from "./notifyEvents";
import { fieldAt, spreadOf } from "../../shared/hosted/jsonRead";
import { requireLeague, teamNamesOf, savedCalendarOf } from "./rows";

/** A hosted_matchups row as matchupColumns reads it: the 0033 columns always, the later ones where they exist. */
type MatchupRow = Pick<HostedMatchup, "id" | "leagueId" | "week" | "franchiseA" | "franchiseB" | "startsOn" | "endsOn" | "status" | "result"> & Partial<Pick<HostedMatchup, "bracket" | "seasonYear">> & { playoffRound?: number | null };
/** A playoff game: a row read where playoff_round is set. */
type PlayoffRow = MatchupRow & { playoffRound: number };
/** The fields of a game the bracket math reads. */
type BracketGame = { playoffRound?: unknown; status?: unknown; franchiseA: string; franchiseB: string | null };
/**
 * settings.playoffs as the engine reads and writes it: the commissioner's options, unchecked, beside what the bracket
 * has recorded (the header comment names each).
 */
type PlayoffState = Record<string, unknown> & {
  teams?: unknown; weeksPerRound?: unknown; roundWeeks?: unknown; reseed?: unknown; consolation?: unknown; divisionWinnersFirst?: unknown; toiletBowl?: unknown; toiletBowlFormat?: unknown; placement?: unknown;
  seeds?: Record<string, number>; toiletSeeds?: Record<string, number>; places?: Record<string, number> | null; placeGroups?: Record<string, string[]>;
  champion?: string | null; runnerUp?: string | null; consolationChampion?: string | null; toiletBowlLoser?: string | null;
  toiletPlaces?: Record<string, number> | null; finish?: Record<string, number>; sidePending?: boolean;
};
/** A league's settings copied for a write, with the bracket's part typed. */
type SettingsDraft = Record<string, unknown> & { playoffs?: PlayoffState };
/** settings.playoffs for a read: an empty object when the league has none. */
const playoffsOf = (settings: unknown) => (fieldAt(settings, "playoffs") ?? {}) as PlayoffState;
/** Settings as playoffsLocked takes them. */
type PlayoffsHolder = Parameters<typeof playoffsLocked>[0];
/** What one advance did: the next round it drew, or the champion, and each side bracket's step. */
interface AdvanceResult {
  round?: number; week?: number; startsOn?: string; endsOn?: string; matchups?: number;
  champion?: string; crowned?: boolean; runnerUp?: string | null; sidePending?: boolean;
  consolationChampion?: string; consolationMatchups?: number; toiletBowlWinner?: string; toiletBowlLoser?: string; toiletMatchups?: number; placeMatchups?: number;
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

interface PlayoffConfig { teams: number; weeksPerRound: number; reseed: boolean; consolation: boolean; toiletBowl: boolean; toiletBowlFormat: ToiletBowlFormat; placement: PlacementMode; /** Weeks per round, round 1 first (custom periods, Sep 26 2026); unset rounds use weeksPerRound. */ roundWeeks?: number[] }

function playoffConfig(settings: unknown): PlayoffConfig {
  const p = playoffsOf(settings);
  const teams = Number(p.teams ?? 0);
  if (!Number.isInteger(teams) || teams < 2 || teams > 32) {
    throw err("playoffs_unconfigured", "set settings.playoffs.teams (2-32) first");
  }
  return {
    teams,
    weeksPerRound: Math.min(MAX_WEEKS_PER_ROUND, Math.max(1, Number(p.weeksPerRound ?? 1))),
    reseed: Boolean(p.reseed),
    // X03: a consolation bracket only where the bracket can play one (2 or more first-round losers, and not the
    // placement mode that takes those losers). Placement, reseed and toilet bowl stay as stored: the engine already
    // plays them the way the bracket allows.
    consolation: effectiveSideOptions(p).consolation,
    toiletBowl: Boolean(p.toiletBowl),
    toiletBowlFormat: toiletBowlFormatOf(p),
    placement: placementModeOf(p),
    roundWeeks: Array.isArray(p.roundWeeks) ? p.roundWeeks.map(Number) : undefined,
  };
}

/** The bracket value of a placement group playing for `place`. */
export const placeBracket = (place: number) => `place${place}`;
const isChampionship = (m: { bracket?: string | null }) => !m.bracket;

/** Pair a placement group best seed against worst; an odd group gives its best seed a bye. */
function pairGroup(members: string[], seedsObj: Record<string, number>): { pairs: [string, string][]; bye: string | null } {
  const ordered = [...members].sort((x, y) => (seedsObj[x] ?? 99) - (seedsObj[y] ?? 99));
  const bye = ordered.length % 2 === 1 ? ordered.shift()! : null;
  const pairs: [string, string][] = [];
  for (let i = 0; i < ordered.length / 2; i++) pairs.push([ordered[i], ordered[ordered.length - 1 - i]]);
  return { pairs, bye };
}

/** Round-1 pairs for a field from the classic slot order; slots past the field are byes. */
function firstRoundPairs(seeded: string[]): [string, string][] {
  const slots = bracketSlots(seeded.length);
  const pairs: [string, string][] = [];
  for (let i = 0; i < slots.length; i += 2) {
    const a = slots[i], b = slots[i + 1];
    if (a <= seeded.length && b <= seeded.length) pairs.push([seeded[a - 1], seeded[b - 1]]);
  }
  return pairs;
}

const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

async function insertRound(
  tx: HostedDb,
  leagueId: string,
  round: number,
  pairs: [string, string | null][],
  week: number,
  startsOn: string,
  weeksPerRound: number,
  bracket: string | null = null,
  seasonYear: number | null = null,
) {
  const endsOn = addDays(startsOn, 7 * weeksPerRound - 1);
  // One row (one result) for the whole round; a weekly league still locks a longer round week by week.
  const seasonPatch = await matchupSeasonPatch(tx, seasonYear);
  for (const [a, b] of pairs) {
    await tx.insert(hostedMatchups).values({
      leagueId, week, franchiseA: a, franchiseB: b, startsOn, endsOn, playoffRound: round, bracket, ...seasonPatch,
    });
  }
  return { week, startsOn, endsOn, matchups: pairs.length };
}

/** Order survivors and pair adjacently (fixed bracket) or best-vs-worst
 *  (reseed). Shared by both brackets. An odd number left gives the best
 *  seed a bye row (franchiseB null), never a game against itself. */
export function pairSurvivors(alive: string[], seedsObj: Record<string, number>, cfg: Pick<PlayoffConfig, "teams" | "reseed">): [string, string | null][] {
  const pairs: [string, string | null][] = [];
  if (cfg.reseed) {
    const ordered = [...alive].sort((x, y) => (seedsObj[x] ?? 99) - (seedsObj[y] ?? 99));
    if (ordered.length % 2 === 1) pairs.push([ordered.shift()!, null]);
    for (let i = 0; i < ordered.length / 2; i++) {
      pairs.push([ordered[i], ordered[ordered.length - 1 - i]]);
    }
    return pairs;
  }
  const slots = bracketSlots(cfg.teams);
  const slotIndexOfSeed = new Map(slots.map((seed, idx) => [seed, idx]));
  const ordered = [...alive].sort(
    (x, y) => (slotIndexOfSeed.get(seedsObj[x]) ?? 99) - (slotIndexOfSeed.get(seedsObj[y]) ?? 99),
  );
  for (let i = 0; i < ordered.length; i += 2) pairs.push([ordered[i], ordered[i + 1] ?? null]);
  return pairs;
}

/** Seed and create round 1. Requires every regular-season matchup final. */
export async function startPlayoffs(db: HostedDb, leagueId: string, actorUserId: string, opts: { nowMs?: number } = {}) {
  const out = await startPlayoffsTx(db, leagueId, actorUserId, opts.nowMs ?? clockNow());
  bumpLeague(leagueId); // the nightly job starts and advances playoffs outside any request
  import("./discord").then((d) => d.discordInBackground(d.postPlayoffsCard(db, leagueId))).catch(() => undefined);
  return out;
}
async function startPlayoffsTx(db: HostedDb, leagueId: string, actorUserId: string, nowMs: number) {
  return db.transaction(async (tx: HostedDb) => {
    const league = await requireLeague(tx, leagueId);
    const cfg = playoffConfig(league.settings);

    const existing: { id: string }[] = await tx
      .select({ id: hostedMatchups.id })
      .from(hostedMatchups)
      .where(and(await matchupScope(tx, league), isNotNull(hostedMatchups.playoffRound)))
      .limit(1);
    if (existing.length > 0) throw err("playoffs_exist", "playoffs already started");

    const regular: MatchupRow[] = await tx
      .select(await matchupColumns(tx))
      .from(hostedMatchups)
      .where(and(await matchupScope(tx, league), isNull(hostedMatchups.playoffRound)));
    if (regular.length === 0) throw err("no_schedule", "no regular season to seed from");
    const unfinished = regular.filter((m) => m.status !== "final");
    if (unfinished.length > 0) {
      throw err("not_ready", `${unfinished.length} regular-season matchups are not final`);
    }

    // Seeds from standings for the league's format.
    const format = fieldAt(league.settings, "scoring", "format") ?? "h2h_categories";
    let order: string[];
    if (format === "h2h_categories" || format === "h2h_points") {
      order = (await h2hStandings(tx, leagueId)).map((r) => r.franchiseId);
    } else {
      const s = await seasonStandings(tx, leagueId, `${league.seasonYear}-01-01`, `${league.seasonYear}-12-31`);
      // A points table is a list of teams. A roto league has no matchups, so it stops at no_schedule above.
      order = (s.standings as { franchiseId: string }[]).map((r) => r.franchiseId);
    }
    // Division winners first when the league seeds that way (plan 2.6).
    order = seedOrder(order, resolveDivisions(league.settings), !!fieldAt(league.settings, "playoffs", "divisionWinnersFirst"));
    const seeded = order.slice(0, cfg.teams);
    if (seeded.length < cfg.teams) throw err("too_small", "not enough teams for the configured bracket");

    // Round 1 pairs from bracket slots; slots beyond the field are byes.
    const slots = bracketSlots(cfg.teams);
    const pairs: [string, string][] = [];
    for (let i = 0; i < slots.length; i += 2) {
      const a = slots[i], b = slots[i + 1];
      if (a <= cfg.teams && b <= cfg.teams) pairs.push([seeded[a - 1], seeded[b - 1]]);
    }
    if (pairs.length === 0) throw err("bad_bracket", "bracket produced no round-1 matchups");

    const lastWeek = Math.max(...regular.map((m) => m.week));
    const lastEnd = regular.reduce((max: string, m) => (m.endsOn > max ? m.endsOn : max), "");
    // SP1: round 1 starts on Playoffs Start when the calendar puts it after the regular season's last day.
    const cal = resolveCalendar(savedCalendarOf(league.settings), league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
    const roundOneStart = playoffRoundOneStart(String(lastEnd), cal.playoffsStart, etDate(nowMs));
    const datesNote = playoffDatesNote(String(lastEnd), cal.playoffsStart);
    const round = await insertRound(tx, leagueId, 1, pairs, lastWeek + 1, roundOneStart, roundWeeksOf(cfg, 1), null, league.seasonYear);

    const settings: SettingsDraft = { ...spreadOf(league.settings) };
    // A finish or toilet bowl places left from an earlier bracket go; this one records its own.
    const { finish: _finish, toiletPlaces: _toiletPlaces, ...before } = settings.playoffs ?? {};
    const seeds: Record<string, number> = Object.fromEntries(seeded.map((id, i) => [id, i + 1]));
    settings.playoffs = { ...before, seeds, places: {}, placeGroups: {}, toiletBowlLoser: null };
    // Toilet bowl: every team outside the field, the worst record as toilet seed 1 (so a bye goes to the worst team).
    // A winners-advance toilet bowl seeds by record the other way: the best record outside the field is seed 1.
    let toiletMatchups = 0;
    const winnersBowl = cfg.toiletBowlFormat === "winners";
    if (cfg.toiletBowl) {
      const rest = winnersBowl ? order.slice(cfg.teams) : order.slice(cfg.teams).reverse();
      if (rest.length >= 2) {
        const tPairs = firstRoundPairs(rest);
        await insertRound(tx, leagueId, 1, tPairs, lastWeek + 1, roundOneStart, roundWeeksOf(cfg, 1), "toilet", league.seasonYear);
        toiletMatchups = tPairs.length;
      }
      settings.playoffs.toiletSeeds = Object.fromEntries(rest.map((id, i) => [id, i + 1]));
      if (rest.length === 1 && !winnersBowl) settings.playoffs.toiletBowlLoser = rest[0];
      // One team or none outside the field: its places are settled now.
      if (rest.length < 2 && winnersBowl) settings.playoffs.toiletPlaces = Object.fromEntries(rest.map((id) => [id, 1]));
    }
    await tx.update(hostedLeagues).set({ settings, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
    await tx.insert(hostedLeagueAudit).values({
      leagueId, actorUserId, action: "playoffs_started",
      payload: { teams: cfg.teams, seeds, round1: pairs.length, ...(datesNote ? { datesNote } : {}) },
    });
    return { round: 1, ...round, seeds, toiletMatchups, toiletSeeds: settings.playoffs.toiletSeeds ?? {}, datesNote };
  });
}

function matchWinner(m: { result?: unknown; franchiseA: string; franchiseB: string | null }, seedOf: Map<string, number>): string {
  const r = m.result;
  if (!r) throw err("not_scored", "playoff matchup has no result");
  let winner = matchupSide(r);
  if (winner === "tie") {
    // Higher seed advances on a tied playoff matchup: the rule with no list set, and after a list that separates nobody.
    winner = (seedOf.get(m.franchiseA) ?? 99) <= (seedOf.get(m.franchiseB as string) ?? 99) ? "a" : "b";
  }
  // Every caller skips a bye row, so the second team is there.
  return winner === "a" ? m.franchiseA : m.franchiseB as string;
}

/**
 * The teams still alive in one bracket, read from its latest round. The teams in that round's rows (a
 * bye row included) are the ones that advanced into it, and its losers drop. Earlier rounds are not re-read: a stat
 * correction that flips a finished round's result after the next round was drawn changes that game's score, not who
 * advanced, the way the seeds stay as they were drawn. Re-reading every round's current result brought the
 * corrected-in team back beside the team that had already advanced in its place.
 * `firstField` is the bracket's round-1 field, whose byes have no row; a bracket that starts later (the consolation
 * bracket) has every team in its rows.
 */
export function bracketSurvivors<M extends BracketGame>(rows: M[], firstField: string[], winnerOf: (m: M) => string): string[] {
  if (rows.length === 0) return [...firstField];
  const last = Math.max(...rows.map((m) => Number(m.playoffRound)));
  const latest = rows.filter((m) => Number(m.playoffRound) === last);
  const entrants = last === 1 ? [...firstField] : Array.from(new Set(latest.flatMap((m) => [m.franchiseA, m.franchiseB]).filter(Boolean))) as string[];
  const losers = new Set<string>();
  for (const m of latest) {
    if (m.status !== "final" || !m.franchiseB) continue;
    const w = winnerOf(m);
    losers.add(w === m.franchiseA ? m.franchiseB : m.franchiseA);
  }
  return entrants.filter((id) => !losers.has(id));
}

/** When the current round is fully scored: create the next round, or crown
 *  the champion when one team remains. */
export async function advancePlayoffs(db: HostedDb, leagueId: string, actorUserId: string) {
  const out = await advancePlayoffsTx(db, leagueId, actorUserId);
  bumpLeague(leagueId);
  const champion = out?.champion;
  if (champion && out?.crowned) {
    import("./discord").then(async (d) => {
      const fr: { id: string; name: string }[] = await teamNamesOf(db, leagueId);
      const name = (id: string | null | undefined) => (id ? fr.find((f) => f.id === id)?.name ?? "Team" : null);
      const [lg]: { seasonYear: number }[] = await db.select({ seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
      d.discordInBackground(d.postChampionCard(db, leagueId, { champion: name(champion) ?? "The champion", runnerUp: name(out.runnerUp), seasonYear: lg?.seasonYear ?? null }));
      // Oct 2 2026: members hear it too, not only the Discord feed.
      await notifySeasonClosed(db, leagueId, { season: Number(lg?.seasonYear ?? new Date(clockNow()).getFullYear()), championFranchiseId: champion, championName: name(champion), runnerUpName: name(out.runnerUp), places: [{ franchiseId: champion, rank: 1 }, ...(out.runnerUp ? [{ franchiseId: out.runnerUp, rank: 2 }] : [])], source: "playoffs" });
    }).catch(() => undefined);
  }
  return out;
}
async function advancePlayoffsTx(db: HostedDb, leagueId: string, actorUserId: string) {
  return db.transaction(async (tx: HostedDb) => {
    const league = await requireLeague(tx, leagueId);
    const cfg = playoffConfig(league.settings);
    const seedsObj: Record<string, number> = playoffsOf(league.settings).seeds ?? {};
    const seedOf = new Map(Object.entries(seedsObj));
    if (seedOf.size === 0) throw err("playoffs_unconfigured", "playoffs have not been started");

    const playoff = (await tx
      .select(await matchupColumns(tx))
      .from(hostedMatchups)
      .where(and(await matchupScope(tx, league), isNotNull(hostedMatchups.playoffRound)))
      .orderBy(asc(hostedMatchups.week))) as PlayoffRow[];
    if (playoff.length === 0) throw err("playoffs_unconfigured", "playoffs have not been started");

    const currentRound = Math.max(...playoff.map((m) => m.playoffRound));
    const current = playoff.filter((m) => m.playoffRound === currentRound);
    if (current.some((m) => m.status !== "final")) {
      throw err("not_ready", `round ${currentRound} is not fully scored`);
    }

    const championship = playoff.filter(isChampionship);
    const consolation = playoff.filter((m) => m.bracket === "consolation");

    // Losers of a round's games (championship round-1 losers drop INTO consolation).
    const bracketLosers = (rows: PlayoffRow[]) => {
      const out = new Set<string>();
      for (const m of rows) {
        if (m.status !== "final" || !m.franchiseB) continue;
        const w = matchWinner(m, seedOf);
        out.add(w === m.franchiseA ? m.franchiseB : m.franchiseA);
      }
      return out;
    };
    // Who is alive comes from each bracket's latest round, never from re-reading earlier results (bracketSurvivors).
    const winnerBySeed = (m: PlayoffRow) => matchWinner(m, seedOf);
    const survivors = new Set(bracketSurvivors(championship, Object.keys(seedsObj), winnerBySeed));
    const alive = Object.keys(seedsObj).filter((id) => survivors.has(id));

    const lastWeek = Math.max(...playoff.map((m) => m.week));
    const lastEnd = current.reduce((max: string, m) => (m.endsOn > max ? m.endsOn : max), "");
    const nextStart = addDays(lastEnd, 1);
    const settings: SettingsDraft = { ...spreadOf(league.settings) };
    const result: AdvanceResult = {};

    // ── Consolation bracket: round-1 losers play on among themselves ────────
    // A consolation bracket already in play finishes as it began, even under a rule that would not start one now.
    if ((cfg.consolation || consolation.length > 0) && !settings.playoffs?.consolationChampion) {
      let consAlive: string[];
      if (consolation.length === 0) {
        // Seeded from the championship round-1 losers, once round 1 is done.
        consAlive = currentRound === 1 ? Array.from(bracketLosers(current.filter(isChampionship))) : [];
      } else {
        consAlive = bracketSurvivors(consolation, [], winnerBySeed);
      }
      if (consAlive.length === 1) {
        settings.playoffs = { ...settings.playoffs, consolationChampion: consAlive[0] };
        await tx.insert(hostedLeagueAudit).values({
          leagueId, actorUserId, action: "consolation_champion", payload: { franchiseId: consAlive[0] },
        });
        result.consolationChampion = consAlive[0];
      } else if (consAlive.length >= 2) {
        const pairs = pairSurvivors(consAlive, seedsObj, cfg);
        await insertRound(tx, leagueId, currentRound + 1, pairs, lastWeek + 1, nextStart, roundWeeksOf(cfg, currentRound + 1), "consolation", league.seasonYear);
        result.consolationMatchups = pairs.length;
      }
    }

    // ── Toilet bowl: the teams outside the field, losers advance ─────────────
    const toiletSeeds: Record<string, number> = settings.playoffs?.toiletSeeds ?? {};
    if (cfg.toiletBowl && cfg.toiletBowlFormat === "winners" && Object.keys(toiletSeeds).length >= 2 && !settings.playoffs?.toiletPlaces) {
      // Winners advance, seeded by record (toilet seed 1 the best), and a tie sends the better seed on, as in the playoffs.
      const toiletSeedOf = new Map(Object.entries(toiletSeeds));
      const winnerOf = (m: PlayoffRow) => matchWinner(m, toiletSeedOf);
      const rows = playoff.filter((x) => x.bracket === "toilet");
      const left = bracketSurvivors(rows, Object.keys(toiletSeeds), winnerOf);
      if (left.length === 1) {
        const toiletPlaces = bracketPlaces({ seeds: toiletSeeds, winner: left[0], lostIn: lostInRounds(rows, winnerOf) });
        settings.playoffs = { ...settings.playoffs, toiletPlaces };
        await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "toilet_bowl_places", payload: { franchiseId: left[0], places: toiletPlaces } });
        result.toiletBowlWinner = left[0];
      } else if (left.length >= 2) {
        const tPairs = pairSurvivors(left, toiletSeeds, { ...cfg, teams: Object.keys(toiletSeeds).length });
        await insertRound(tx, leagueId, currentRound + 1, tPairs, lastWeek + 1, nextStart, roundWeeksOf(cfg, currentRound + 1), "toilet", league.seasonYear);
        result.toiletMatchups = tPairs.length;
      }
    } else if (cfg.toiletBowl && cfg.toiletBowlFormat !== "winners" && Object.keys(toiletSeeds).length >= 2 && !settings.playoffs?.toiletBowlLoser) {
      // A tie sends the worse team on (toilet seed 1 is the worst record), so the better team escapes.
      // Losers advance here, so the bracket's "survivors" are the teams still stuck: the winner escapes.
      const escapeSeed = new Map(Object.entries(toiletSeeds).map(([id, n]) => [id, -n]));
      const loserOf = (m: PlayoffRow) => { const w = matchWinner(m, escapeSeed); return w === m.franchiseA ? m.franchiseB as string : m.franchiseA; };
      const stuck = bracketSurvivors(playoff.filter((x) => x.bracket === "toilet"), Object.keys(toiletSeeds), loserOf);
      if (stuck.length === 1) {
        settings.playoffs = { ...settings.playoffs, toiletBowlLoser: stuck[0] };
        await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "toilet_bowl_loser", payload: { franchiseId: stuck[0] } });
        result.toiletBowlLoser = stuck[0];
      } else if (stuck.length >= 2) {
        const tPairs = pairSurvivors(stuck, toiletSeeds, { ...cfg, teams: Object.keys(toiletSeeds).length });
        await insertRound(tx, leagueId, currentRound + 1, tPairs, lastWeek + 1, nextStart, roundWeeksOf(cfg, currentRound + 1), "toilet", league.seasonYear);
        result.toiletMatchups = tPairs.length;
      }
    }

    // ── Placement games: championship losers keep playing for places ─────────
    if (cfg.placement !== "none") {
      const places: Record<string, number> = { ...(settings.playoffs?.places ?? {}) };
      const groups: Record<string, string[]> = {};
      const addTo = (place: number, ids: string[]) => { if (ids.length) groups[place] = [...(groups[place] ?? []), ...ids]; };
      // Groups that played this round: winners (and a bye) keep the place, losers play for the next one down.
      for (const [placeKey, members] of Object.entries((settings.playoffs?.placeGroups ?? {}) as Record<string, string[]>)) {
        const place = Number(placeKey);
        const rows = current.filter((m) => m.bracket === placeBracket(place));
        const losers = new Set<string>();
        for (const m of rows) { if (!m.franchiseB) continue; const w = matchWinner(m, seedOf); losers.add(w === m.franchiseA ? m.franchiseB : m.franchiseA); }
        const winners = members.filter((id) => !losers.has(id));
        addTo(place, winners);
        addTo(place + winners.length, members.filter((id) => losers.has(id)));
      }
      // This round's championship losers play for the best place left: one past the teams still alive.
      const roundLosers = Array.from(bracketLosers(current.filter(isChampionship)));
      const feedsConsolation = cfg.consolation && currentRound === 1;
      const wanted = cfg.placement === "all" ? !feedsConsolation : alive.length === 2;
      if (wanted) addTo(alive.length + 1, roundLosers);
      const nextGroups: Record<string, string[]> = {};
      let placeMatchups = 0;
      for (const [placeKey, members] of Object.entries(groups)) {
        const place = Number(placeKey);
        if (members.length === 1) { places[members[0]] = place; continue; }
        const { pairs } = pairGroup(members, seedsObj);
        await insertRound(tx, leagueId, currentRound + 1, pairs, lastWeek + 1, nextStart, roundWeeksOf(cfg, currentRound + 1), placeBracket(place), league.seasonYear);
        placeMatchups += pairs.length;
        nextGroups[place] = members;
      }
      settings.playoffs = { ...settings.playoffs, places, placeGroups: nextGroups };
      if (placeMatchups) result.placeMatchups = placeMatchups;
    }

    // ── Championship bracket ─────────────────────────────────────────────────
    if (alive.length === 1) {
      if (settings.playoffs?.champion !== alive[0]) {
        settings.playoffs = { ...settings.playoffs, champion: alive[0] };
        await tx.insert(hostedLeagueAudit).values({
          leagueId, actorUserId, action: "playoff_champion", payload: { franchiseId: alive[0] },
        });
        result.crowned = true; // first time: the Discord card goes out once
        const finalMatch = ((await tx.select(await matchupColumns(tx)).from(hostedMatchups).where(and(await matchupScope(tx, league), eq(hostedMatchups.playoffRound, currentRound))))as PlayoffRow[]).find((m) => m.franchiseA === alive[0] || m.franchiseB === alive[0]);
        if (finalMatch) result.runnerUp = finalMatch.franchiseA === alive[0] ? finalMatch.franchiseB : finalMatch.franchiseA;
        if (result.runnerUp) settings.playoffs = { ...settings.playoffs, runnerUp: result.runnerUp };
        if (cfg.placement !== "none") settings.playoffs = { ...settings.playoffs, places: { ...(settings.playoffs.places ?? {}), [alive[0]]: 1, ...(result.runnerUp ? { [result.runnerUp]: 2 } : {}) } };
      }
      result.champion = alive[0];
    } else {
      const pairs = pairSurvivors(alive, seedsObj, cfg);
      const round = await insertRound(tx, leagueId, currentRound + 1, pairs, lastWeek + 1, nextStart, roundWeeksOf(cfg, currentRound + 1), null, league.seasonYear);
      await tx.insert(hostedLeagueAudit).values({
        leagueId, actorUserId, action: "playoff_round_created",
        payload: { round: currentRound + 1, matchups: pairs.length },
      });
      Object.assign(result, { round: currentRound + 1, ...round });
    }

    // Every playoff team's finish once there is a champion, read again each round while placement games still play.
    if (settings.playoffs?.champion) {
      const finish = bracketPlaces({ seeds: seedsObj, winner: settings.playoffs.champion, runnerUp: settings.playoffs.runnerUp ?? null, places: settings.playoffs.places ?? null, lostIn: lostInRounds(championship, winnerBySeed) });
      if (finish) settings.playoffs = { ...settings.playoffs, finish };
    }

    // The nightly job keeps advancing after the title while a side bracket still has games to play.
    const sidePending = (result.consolationMatchups ?? 0) > 0 || (result.toiletMatchups ?? 0) > 0 || (result.placeMatchups ?? 0) > 0;
    settings.playoffs = { ...settings.playoffs, sidePending };
    result.sidePending = sidePending;
    await tx.update(hostedLeagues).set({ settings, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
    return result;
  });
}

/**
 * Why a settings save is refused for the bracket, or null, on the settings before and as they would be
 * written. A seeded bracket keeps its shape until the season ends, since the engine reads it again every round (a smaller
 * field mis-pairs the next round, No Playoffs leaves no champion). Playoff Teams stops at the league's team count. And a
 * save may not push the bracket further past Season End: the rounds run from the regular season's last week (or
 * Playoffs Start) and nothing else moves them, so a longer bracket mid-season is played on MLB's postseason. A plan
 * applied before the season rebuilds the weeks to fit, so it is not checked here.
 */
export async function playoffsSaveProblem(tx: HostedDb, league: { id: string; seasonYear: number; mode?: string | null; state?: string | null; teamCount?: number | null }, before: unknown, after: unknown, opts: { planApplied?: boolean } = {}): Promise<string | null> {
  const b = playoffsOf(before), a = playoffsOf(after);
  if (playoffsLocked(before as PlayoffsHolder, league.state) && playoffShapeChanged(b, a)) return PLAYOFFS_LOCKED_LINE;
  const teams = Number(a.teams ?? 0);
  const teamCount = Number(league.teamCount ?? 0);
  if (teams !== Number(b.teams ?? 0) && playoffTeamsOverProblem(teams, teamCount)) return playoffTeamsOverProblem(teams, teamCount);
  if (opts.planApplied || !(teams > 0) || playoffsLocked(after as PlayoffsHolder, league.state)) return null;
  const regular: { endsOn: string }[] = await tx.select({ endsOn: hostedMatchups.endsOn }).from(hostedMatchups).where(and(await matchupScope(tx, league), isNull(hostedMatchups.playoffRound)));
  if (!regular.length) return null;
  const regEnd = regular.reduce((max, m) => (String(m.endsOn) > max ? String(m.endsOn) : max), "");
  const mode = league.mode === "postseason" ? "postseason" : "season";
  const reach = (s: unknown) => {
    const p = playoffsOf(s);
    const cal = resolveCalendar(savedCalendarOf(s), league.seasonYear, mode);
    if (!(Number(p.teams ?? 0) > 0)) return { end: "", over: 0, seasonEnd: cal.seasonEnd };
    let days = 0;
    for (let r = 1; r <= bracketRoundCount(p, teamCount || null); r++) days += 7 * roundWeeksOf(p, r);
    const end = addDays(playoffRoundOneStart(regEnd, cal.playoffsStart), days - 1);
    return { end, over: Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${cal.seasonEnd}T12:00:00Z`)) / 86_400_000), seasonEnd: cal.seasonEnd };
  };
  const now = reach(after), was = reach(before);
  if (now.over <= 0 || now.over <= was.over) return null;
  return `That bracket runs to ${fmtIsoMonthDay(now.end)}, past Season End (${fmtIsoMonthDay(now.seasonEnd)}). Use fewer playoff teams or shorter rounds, or move Season End.`;
}

/** Bracket read model for the UI. */
export async function playoffBracket(db: HostedDb, leagueId: string) {
  const league = await requireLeague(db, leagueId);
  const seeds: Record<string, number> = playoffsOf(league.settings).seeds ?? {};
  const matchups = (await db
    .select(await matchupColumns(db))
    .from(hostedMatchups)
    .where(and(await matchupScope(db, league), isNotNull(hostedMatchups.playoffRound)))
    .orderBy(asc(hostedMatchups.playoffRound), asc(hostedMatchups.createdAt))) as PlayoffRow[];
  const rounds = new Map<number, PlayoffRow[]>();
  for (const m of matchups) {
    const list = rounds.get(m.playoffRound) ?? [];
    list.push(m);
    rounds.set(m.playoffRound, list);
  }
  const p = playoffsOf(league.settings);
  const regular: Pick<HostedMatchup, "week" | "status" | "endsOn">[] = await db
    .select({ week: hostedMatchups.week, status: hostedMatchups.status, endsOn: hostedMatchups.endsOn })
    .from(hostedMatchups)
    .where(and(await matchupScope(db, league), isNull(hostedMatchups.playoffRound)));
  const regularOpen = regular.filter((m) => m.status !== "final").length;
  const cal = resolveCalendar(savedCalendarOf(league.settings), league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  const regularEnd = regular.reduce((max: string, m) => (String(m.endsOn) > max ? String(m.endsOn) : max), "");
  // The side brackets the league can play, so the bracket sentence never promises one it cannot (X03).
  const sides = effectiveSideOptions(p, { teamCount: league.teamCount });
  return {
    configured: Number(p.teams ?? 0) > 0,
    config: { teams: Number(p.teams ?? 0), weeksPerRound: Math.min(MAX_WEEKS_PER_ROUND, Math.max(1, Number(p.weeksPerRound ?? 1))), roundWeeks: Array.isArray(p.roundWeeks) ? p.roundWeeks.map(Number) : null, reseed: Boolean(p.reseed), consolation: sides.consolation, toiletBowl: sides.toiletBowl, placement: sides.placement },
    regularWeeks: new Set(regular.map((m) => m.week)).size,
    regularOpen,
    regularFinal: regular.length > 0 && regularOpen === 0,
    startsOn: regularEnd ? playoffRoundOneStart(regularEnd, cal.playoffsStart) : cal.playoffsStart ?? null,
    /** SP1: the regular season's last day and Playoffs Start disagree (a gap, or weeks past it), before the bracket starts. */
    datesNote: rounds.size === 0 && Number(p.teams ?? 0) > 0 ? playoffDatesNote(regularEnd, cal.playoffsStart) : null,
    seeds,
    champion: fieldAt(league.settings, "playoffs", "champion") as PlayoffState["champion"] ?? null,
    consolationChampion: fieldAt(league.settings, "playoffs", "consolationChampion") as PlayoffState["consolationChampion"] ?? null,
    toiletBowlLoser: p.toiletBowlLoser ?? null,
    toiletBowlFormat: toiletBowlFormatOf(p),
    toiletPlaces: p.toiletPlaces ?? null,
    toiletSeeds: p.toiletSeeds ?? {},
    places: p.places ?? {},
    rounds: Array.from(rounds.entries()).map(([round, ms]) => ({ round, matchups: ms })),
  };
}
