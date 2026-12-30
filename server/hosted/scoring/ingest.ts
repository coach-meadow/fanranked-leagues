/**
 * Stat feed abstraction (D8, FR-SCR-3, MASTER-SPEC §4.4): the scoring
 * engine consumes StatFeedAdapter, never a vendor SDK. Development and P1
 * run on the statsapi adapter; a licensed feed drops in behind the same
 * interface when "absolutely necessary" arrives (see PRD Section 12).
 */
import type { StatEvent } from "./ledger";

import {
  wantsBoxScore, qualityStart, wantsPlayByPlay, gameSeason, voidsGame, skipsGameType,
  boxScoreSettled, inGameBoxScores, PER_PITCH_STATS, PER_PITCH_WRITE_MS, type SettledFetch,
} from "./ingestRules";
import { mapLimit } from "../../lib/mapLimit";
import { recordsExtendedBox, STAT_CATALOG } from "../../../shared/hosted/statCatalog";
import { lineFeats, playFeats, type PbpPlay } from "../../../shared/hosted/gameFeats";
import { isPitcherStat, type StatLine } from "../../../shared/hosted/scoringFormats";
import { twoWayFor } from "../../../shared/baseball/twoWayPlayers";
import { noteUnmappedPlayer, clearUnmappedPlayer } from "./unmappedPlayers";

/** A day's fetch with the games whose box score did not load (WP6 6.3); the sync reports them and the next tick fetches them again. */
export interface DayFetch {
  events: StatEvent[];
  failedGames: number[];
  /**
   * ING-2: every player the loaded box scores list, as "<gamePk>:<playerId>", stats or not. The sync zeroes a
   * stat that vanished only for a player listed here, so a correction that removes a player's only stat (a pinch
   * runner's lone SB) still zeroes it. Without it the sync falls back to the players that have events.
   */
  presentPlayers?: string[];
  /** ING-4: games the schedule now lists as Postponed or Cancelled on this date; their stats on the date are zeroed. */
  voidedGames?: number[];
  /**
   * Stats this fetch did not read for some of its games (the extended box score of a game before
   * EXTENDED_BOX_FROM_SEASON). The sync never zeroes them: a backfill may have written them.
   */
  unreadStats?: string[];
  /** The sync calls this once the fetch is in the ledger, so a run that fails after its fetch reads the same games again. */
  onApplied?: () => void;
}

export interface FetchDayOptions {
  /** A run on the in-game cadence: a feed may leave out what cannot have moved since the last run. */
  inGame?: boolean;
}

/** A plain event list is a fetch with nothing failed. */
export const asDayFetch = (r: StatEvent[] | DayFetch): DayFetch => Array.isArray(r) ? { events: r, failedGames: [] } : r;

export interface StatFeedAdapter {
  name: string;
  /** All stat events for games on a date (YYYY-MM-DD). Idempotent keys. A DayFetch also names the games that failed. */
  fetchDayEvents(date: string, opts?: FetchDayOptions): Promise<StatEvent[] | DayFetch>;
  /** Stats this feed owns. When set, sync only corrects/zeroes these keys. */
  stats?: Set<string>;
  /** Stats another feed owns. The sync never corrects or zeroes these (statsapi must not touch Statcast's HR_DIST). */
  excludeStats?: Set<string>;
}

// ── MLBAM id -> player record (replay finding F5, Oct 17 2026) ─────────────

/** Which side of a two-way player a ledger stat belongs to: the catalog's hitter/pitcher split. */
export type StatSide = "hitter" | "pitcher";

/**
 * The side a stat is credited to. Pitching stats (the catalog's pitcher stats) go to the pitcher record; everything
 * else, batting, fielding and Statcast's home-run keys, to the hitter record (shared/baseball/twoWayPlayers.ts: the
 * DH entity owns the bat, the SP entity the arm).
 */
export const statSide = (stat: string): StatSide => (isPitcherStat(stat) ? "pitcher" : "hitter");

/** A feed's MLBAM id to the record that stat side lands on. One for every feed (statsapi and Statcast). */
export type MlbamResolver = (mlbamId: number, side: StatSide) => string | null;

/**
 * The resolver over the players that carry an MLBAM id. Two rules:
 *  - a two-way player's MLBAM id resolves by side: batting to the hitter record, pitching to the pitcher record
 *    (Ohtani's two records share 660271; the old map sent all of a game to whichever row the query returned last);
 *  - any other MLBAM id two records share resolves to the lowest player id, whatever order the rows come in.
 * When one of a two-way player's records is missing from the rows, both sides resolve to the one that is there.
 */
export function mlbamResolver(rows: readonly { id: string; mlbamId: unknown }[]): MlbamResolver {
  const byMlbam = new Map<number, string>();
  const ids = new Set<string>();
  for (const r of rows) {
    const mlbam = Number(r.mlbamId);
    if (r.mlbamId == null || !Number.isFinite(mlbam)) continue;
    ids.add(r.id);
    const cur = byMlbam.get(mlbam);
    if (cur == null || r.id < cur) byMlbam.set(mlbam, r.id);
  }
  return (mlbamId, side) => {
    const any = byMlbam.get(Number(mlbamId)) ?? null;
    if (any == null) return null;
    const t = twoWayFor(String(mlbamId));
    if (!t) return any;
    const want = side === "pitcher" ? t.pitcherId : t.hitterId;
    if (ids.has(want)) return want;
    const other = side === "pitcher" ? t.hitterId : t.pitcherId;
    return ids.has(other) ? other : any;
  };
}

/** A box-score line's record: one id, or a two-way player's two records (each event goes to its stat's side). */
export type LineRecord = string | { hitter: string; pitcher: string };

/** What a 2027+ game adds to boxscoreToEvents. */
export interface BoxExtras {
  /** Record the extended box score fields and the game feats (games of EXTENDED_BOX_FROM_SEASON or later). */
  extended?: boolean;
  /** The player's play-by-play feats for this game (GSH, WOH), read only when extended. */
  playFeats?: StatLine | null;
}

/**
 * Map a statsapi boxscore player blob to ledger stat events.
 *
 * Custom categories widened the feed to every per-game count
 * the boxscore carries: plate appearances, intentional walks, GIDP, sacrifice
 * hits, left on base, the fielding line (errors, assists, putouts), and for
 * pitchers appearances, starts, finishes, complete games, shutouts, runs and
 * homers allowed, hit batters, wild pitches, balks, batters faced, pitches
 * and save chances. Total bases and extra-base hits are NOT stored: they are
 * derived from H/2B/3B/HR at aggregation time (derivedStat), so they work for
 * every game already in the ledger. Skipped on purpose before 2027: fly/ground/pop/line
 * outs, pickoffs, catcher's interference, inherited runners (niche, and they
 * would roughly double the ledger's rows), and the feed's own rate strings
 * (stolenBasePercentage, runsScoredPer9...) which are computed from sums.
 *
 * Extended box score: with
 * `extras.extended` the ground and air outs, pickoffs, fielding chances, catcher caught stealing and steals
 * against, passed balls, inherited runners, steals against, strikes and at bats against are recorded too, plus the game
 * feats from the line (lineFeats) and the play-by-play (`extras.playFeats`). Without it the events are
 * exactly what they were before, so a 2026 game never gains a key and the sync never corrects or zeroes one.
 */
export function boxscoreToEvents(
  gamePk: number,
  gameDate: string,
  record: LineRecord,
  batting: Record<string, number> | undefined,
  pitching: Record<string, number> | undefined,
  fielding?: Record<string, number> | undefined,
  extras?: BoxExtras,
): StatEvent[] {
  const extended = extras?.extended === true;
  const events: StatEvent[] = [];
  const push = (stat: string, value: number | undefined) => {
    if (value == null || value === 0) return;
    const playerId = typeof record === "string" ? record : record[statSide(stat)];
    events.push({
      sourceEventKey: `${gamePk}:${playerId}:${stat}`,
      gameDate, gamePk, playerId, stat, value,
    });
  };
  if (batting) {
    push("AB", batting.atBats);
    push("H", batting.hits);
    push("2B", batting.doubles);
    push("3B", batting.triples);
    push("HR", batting.homeRuns);
    push("R", batting.runs);
    push("RBI", batting.rbi);
    push("BB", batting.baseOnBalls);
    push("HBP", batting.hitByPitch);
    push("SB", batting.stolenBases);
    push("CS_B", batting.caughtStealing);
    push("K_B", batting.strikeOuts);
    push("SF", batting.sacFlies);
    push("PA", batting.plateAppearances);
    push("IBB", batting.intentionalWalks);
    push("GIDP", batting.groundIntoDoublePlay);
    push("SAC", batting.sacBunts);
    push("LOB", batting.leftOnBase);
    if (extended) {
      push("GO_B", batting.groundOuts);
      push("AO_B", batting.airOuts);
      push("PKO_B", batting.pickoffs);
    }
  }
  if (fielding) {
    push("E", fielding.errors);
    push("A", fielding.assists);
    push("PO", fielding.putOuts);
    if (extended) {
      push("CH", fielding.chances);
      push("CS_C", fielding.caughtStealing);
      // Dec 4 2026: steals against him as catcher, the other half of Caught Stealing Percentage (Catching).
      push("SB_C", fielding.stolenBases);
      push("PB", fielding.passedBall);
    }
  }
  if (pitching) {
    // IP stored as OUTS to dodge the .1/.2 innings notation.
    let outs = 0;
    if (pitching.outs != null) outs = pitching.outs;
    else if (pitching.inningsPitched != null) {
      const [whole, frac] = String(pitching.inningsPitched).split(".");
      outs = Number(whole) * 3 + Number(frac ?? 0);
    }
    push("OUTS", outs);
    push("ER", pitching.earnedRuns);
    push("K_P", pitching.strikeOuts);
    push("BB_P", pitching.baseOnBalls);
    push("H_P", pitching.hits);
    push("W", pitching.wins);
    push("L", pitching.losses);
    push("SV", pitching.saves);
    push("HLD", pitching.holds);
    push("BS", pitching.blownSaves);
    push("QS", qualityStart(pitching, outs));
    push("G_P", pitching.gamesPitched);
    push("GS", pitching.gamesStarted);
    push("GF", pitching.gamesFinished);
    push("CG", pitching.completeGames);
    push("SHO", pitching.shutouts);
    push("SVO", pitching.saveOpportunities);
    push("R_P", pitching.runs);
    push("HR_P", pitching.homeRuns);
    push("IBB_P", pitching.intentionalWalks);
    push("HBP_P", pitching.hitBatsmen ?? pitching.hitByPitch);
    push("WP", pitching.wildPitches);
    push("BK", pitching.balks);
    push("TBF", pitching.battersFaced);
    push("PC", pitching.numberOfPitches ?? pitching.pitchesThrown);
    if (extended) {
      push("IR", pitching.inheritedRunners);
      push("IRS", pitching.inheritedRunnersScored);
      push("SB_P", pitching.stolenBases);
      push("CS_P", pitching.caughtStealing);
      push("PKO_P", pitching.pickoffs);
      push("GO_P", pitching.groundOuts);
      push("AO_P", pitching.airOuts);
      push("STR", pitching.strikes);
      push("AB_P", pitching.atBats);
      // Dec 4 2026: the parts of Total Bases Allowed the ledger did not keep (hits and home runs allowed it always has).
      push("2B_P", pitching.doubles);
      push("3B_P", pitching.triples);
    }
  }
  if (extended) {
    const line: StatLine = Object.fromEntries(events.map((e) => [e.stat, e.value]));
    for (const [stat, v] of Object.entries({ ...lineFeats(line), ...(extras?.playFeats ?? {}) })) push(stat, v);
  }
  return events;
}

/** The box score stats read only for a game whose extended box score is recorded. */
const EXTENDED_STATS = STAT_CATALOG.filter((s) => s.source === "feed" && s.fromSeason != null).map((s) => s.key);

/** Options for a one-off run of the statsapi feed (the live sync passes none). */
export interface StatsapiOptions {
  /**
   * Record the extended box score and the game feats for games of this season or later too, below
   * EXTENDED_BOX_FROM_SEASON: the 2026 backfill of those stats, backfillLedgerStat.ts --extended.
   */
  extendedFrom?: number;
  /** Test seam for the clock the in-game reads go by. */
  now?: () => number;
}

/** Box scores read at once. */
const BOX_SCORE_CONCURRENCY = 4;
/** Dates whose finished games are remembered: only today and yesterday are ever read on the in-game cadence. */
const SETTLED_DATES_KEPT = 3;

/** statsapi.mlb.com adapter — dev/P1 feed per D8. Resolves mlbamId ->
 *  FanRanked player id via the mapping the caller provides so the ledger
 *  stays keyed on internal ids; a two-way player's batting and pitching
 *  resolve to their own records (mlbamResolver, F5).
 *
 *  WP6 6.3: one game's box score failing (a timeout, a bad body) no longer aborts the day; the game is
 *  logged once per failure streak, counted in `failedGames`, and fetched again on the next tick like every
 *  other game that wants a box score. The remaining games land, and syncDay zeroes nothing for a player who
 *  did not appear in the fetch, so a partial day never wipes stats.
 *  WP6 6.4: a player the mapping cannot place is noted for the admin's Unmapped Players card instead of
 *  being skipped in silence. */
export function createStatsapiAdapter(resolvePlayerId: MlbamResolver, opts: StatsapiOptions = {}): StatFeedAdapter {
  // Games whose failure was already logged, so a game that fails on every run while live logs once until it loads.
  const loggedFailures = new Set<string>();
  // Play-by-play feats of finished 2027+ games, by gamePk (a final game's grand slams and walk-off do not change).
  const pbpFeats = new Map<number, Map<number, StatLine>>();
  const PBP_CACHE_MAX = 500;
  async function finalGameFeats(gamePk: number): Promise<Map<number, StatLine>> {
    const hit = pbpFeats.get(gamePk);
    if (hit) return hit;
    const pbp = await fetch(
      `https://statsapi.mlb.com/api/v1/game/${gamePk}/playByPlay`,
      { signal: AbortSignal.timeout(15_000) },
    ).then((r) => r.json());
    const feats = playFeats((pbp?.allPlays ?? []) as PbpPlay[]);
    if (pbpFeats.size >= PBP_CACHE_MAX) pbpFeats.delete(pbpFeats.keys().next().value as number);
    pbpFeats.set(gamePk, feats);
    return feats;
  }
  const now = opts.now ?? Date.now;
  // What the in-game runs go by, per date: each finished game's last read, and when live pitch counts were last read.
  const inGameReads = new Map<string, { settled: Map<number, SettledFetch>; pitchCountsAt: number }>();
  return {
    name: "statsapi",
    async fetchDayEvents(date: string, { inGame = false }: FetchDayOptions = {}): Promise<DayFetch> {
      const fetchedAt = now();
      const reads = inGameReads.get(date) ?? { settled: new Map<number, SettledFetch>(), pitchCountsAt: -Infinity };
      inGameReads.set(date, reads);
      for (const d of Array.from(inGameReads.keys()).sort().slice(0, -SETTLED_DATES_KEPT)) if (d !== date) inGameReads.delete(d);
      const sched = await fetch(
        `https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=${date}`,
        { signal: AbortSignal.timeout(15_000) },
      ).then((r) => r.json());
      // SC3: spring, exhibition and All-Star games never enter the ledger.
      const listed: any[] = (sched?.dates?.[0]?.games ?? []).filter((g: any) => !skipsGameType(g));
      const games: any[] = listed.filter((g: any) => wantsBoxScore(g?.status));
      const played = new Set(games.map((g: any) => Number(g.gamePk)));
      // A gamePk the slate also lists as played (a same-day makeup) is never voided.
      const voidedGames = Array.from(new Set(listed.filter((g: any) => voidsGame(g?.status)).map((g: any) => Number(g.gamePk))))
        .filter((pk) => Number.isFinite(pk) && !played.has(pk));
      const events: StatEvent[] = [];
      const failedGames: number[] = [];
      const presentPlayers: string[] = [];
      const toRead = inGame ? inGameBoxScores(games, reads.settled, fetchedAt) : games;
      const holdPitchCounts = inGame && fetchedAt - reads.pitchCountsAt < PER_PITCH_WRITE_MS;
      const settledNow = new Map<number, SettledFetch>();
      let unread = false;
      // Read a few at a time, then taken in schedule order.
      const loaded = await mapLimit(toRead, BOX_SCORE_CONCURRENCY, async (game) => {
        const gamePk: number = game.gamePk;
        // The 2027 gate: only games of EXTENDED_BOX_FROM_SEASON or later record the extended fields and feats.
        const season = gameSeason(game, date);
        const extended = recordsExtendedBox(season) || (opts.extendedFrom != null && season >= opts.extendedFrom);
        try {
          const box: any = await fetch(
            `https://statsapi.mlb.com/api/v1/game/${gamePk}/boxscore`,
            { signal: AbortSignal.timeout(15_000) },
          ).then((r) => r.json());
          // A failed play-by-play fails the whole game for this run, like a failed box score: emitting the box
          // without the feats would let the sync zero a grand slam or walk-off it recorded on an earlier run.
          const feats = extended && wantsPlayByPlay(game?.status) ? await finalGameFeats(gamePk) : null;
          return { game, gamePk, extended, box, feats, error: null };
        } catch (error: any) {
          return { game, gamePk, extended, box: null, feats: null, error: error ?? new Error("unknown") };
        }
      });
      for (const { game, gamePk, extended, box, feats, error } of loaded) {
        if (!extended) unread = true;
        if (error) {
          failedGames.push(gamePk);
          const key = `${date}:${gamePk}`;
          if (!loggedFailures.has(key)) {
            loggedFailures.add(key);
            console.warn(`[hosted-stats:statsapi] box score ${gamePk} on ${date} did not load: ${error?.message ?? error}`);
          }
          continue;
        }
        loggedFailures.delete(`${date}:${gamePk}`);
        const live = !boxScoreSettled(game?.status);
        if (!live) {
          const state = String(game?.status?.detailedState ?? "");
          const last = reads.settled.get(gamePk);
          settledNow.set(gamePk, { state, since: last?.state === state ? last.since : fetchedAt, at: fetchedAt });
        }
        for (const side of ["home", "away"]) {
          const players = box?.teams?.[side]?.players ?? {};
          const teamAbbrev: string | null = box?.teams?.[side]?.team?.abbreviation ?? null;
          for (const key of Object.keys(players)) {
            const p = players[key];
            const mlbamId = p?.person?.id;
            const hitter = mlbamId != null ? resolvePlayerId(Number(mlbamId), "hitter") : null;
            const pitcher = mlbamId != null ? resolvePlayerId(Number(mlbamId), "pitcher") : null;
            if (!hitter || !pitcher) {
              if (mlbamId != null) noteUnmappedPlayer({ mlbamId: Number(mlbamId), name: p?.person?.fullName ?? null, team: teamAbbrev, gameDate: date });
              continue;
            }
            clearUnmappedPlayer(Number(mlbamId));
            // A two-way player is in the game on both records, so a stat keyed to the wrong one is zeroed there.
            presentPlayers.push(`${gamePk}:${hitter}`);
            if (pitcher !== hitter) presentPlayers.push(`${gamePk}:${pitcher}`);
            const line = boxscoreToEvents(
              gamePk, date, pitcher === hitter ? hitter : { hitter, pitcher },
              p?.stats?.batting && Object.keys(p.stats.batting).length ? p.stats.batting : undefined,
              p?.stats?.pitching && Object.keys(p.stats.pitching).length ? p.stats.pitching : undefined,
              p?.stats?.fielding && Object.keys(p.stats.fielding).length ? p.stats.fielding : undefined,
              extended ? { extended, playFeats: feats?.get(Number(mlbamId)) ?? null } : undefined,
            );
            events.push(...(live && holdPitchCounts ? line.filter((e) => !PER_PITCH_STATS.includes(e.stat)) : line));
          }
        }
      }
      // Held pitch counts were not read this run, so the sync leaves the ones it has alone.
      const unreadStats = [...(unread ? EXTENDED_STATS : []), ...(holdPitchCounts ? PER_PITCH_STATS : [])];
      const onApplied = () => {
        for (const [pk, read] of Array.from(settledNow.entries())) reads.settled.set(pk, read);
        if (!holdPitchCounts) reads.pitchCountsAt = fetchedAt;
      };
      return { events, failedGames, presentPlayers, voidedGames, ...(unreadStats.length ? { unreadStats } : {}), onApplied };
    },
  };
}
