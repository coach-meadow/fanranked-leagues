/**
 * Fills a league site's players from MLB's public stats feed and keeps them current: every major and minor leaguer with
 * his club, positions, age, level, MLB id, handedness and injured list status, then last season's and this season's
 * stats, and the college and high school players clubs follow. A new site can run a draft on this alone. FanRanked does not call it: its own jobs do these reads with an
 * admin's approval of club changes, and share the parts underneath (affiliateRosters, mlbSeasonStats, the position jobs).
 *
 * The feed is free and public, so the load is gentle with it: about 190 requests the first time and 50 to 90 a day after
 * that, spaced out, a finished season read once and never again. Every step writes by MLB id and is safe to run
 * twice, and a load the server stopped in the middle of goes on from the step it was at.
 */
import { sql } from "drizzle-orm";
import { players } from "@shared/schema";
import { GAME_LEVELS, initialPositions } from "@shared/baseball/positionEligibility";
import { MINORS_LEVELS, ROSTER_SOURCE } from "@shared/baseball/playerLevels";
import { TWO_WAY_PLAYERS } from "@shared/baseball/twoWayPlayers";
import { etDate, shiftIsoDay } from "@shared/hosted/etTime";
import { lastCompletedMlbSeason, seasonFrame } from "@shared/hosted/calendar";
import { invalidateRankingCaches } from "../cache";
import { db } from "../db";
import { parseRosterStatuses } from "../hosted/availability";
import { clearValueOrder } from "../hosted/valueOrder";
import { loadHandedness, saveHandedness, type HandednessMap } from "../jobs/ingestHandedness";
import { buildOrgAbbrevMap } from "../jobs/mlbTeamResolve";
import { clearValueLinesCache } from "./actualLines";
import { syncAmateurPlayers } from "./amateurPlayers";
import {
  ageOn, defaultFetch, forListedSeason, FULL_SEASON_MIN, readAffiliateRosters, sleep, syncMinorLeagueRosters, ThinSeasonError,
  type RosteredPlayer,
} from "./affiliateRosters";
import { applyPositionEligibility } from "./applyPositionEligibility";
import { computePositionEligibility } from "./computePositionEligibility";
import { HEARTBEAT_MS, isLoading, readPlayerLoad, resumableSteps, savePlayerLoad, type PlayerLoadProgress } from "./loadProgress";
import { loadMlbSeasonStats } from "./mlbSeasonStats";
import { syncRookieClasses } from "./rookieClasses";
import { syncPositionGames } from "./syncPositionGames";

const PAUSE_MS = 150;
/** How often a second load looks at the one already running. */
const WAIT_MS = 5_000;
const log = (line: string) => console.log(`[players] ${line}`);

/** Where a player stands today, off his club's 40-man roster when he is on one. */
export interface PlayerToday { mlbamId: number; team: string; org: string | null; level: string; injury: string | null }

type On40 = Map<number, { player: RosteredPlayer; injury: string | null }>;

/** Reads the 30 clubs' 40-man rosters: who is on each, and his roster status. */
async function read40Man(): Promise<{ on40: On40; clubs: ReadonlyMap<number, string> }> {
  const clubs = buildOrgAbbrevMap((await defaultFetch("https://statsapi.mlb.com/api/v1/teams?sportId=1")).teams ?? []);
  const out: On40 = new Map();
  for (const [clubId, club] of clubs) {
    await sleep(PAUSE_MS);
    const blob = await defaultFetch(`https://statsapi.mlb.com/api/v1/teams/${clubId}/roster?rosterType=40Man`);
    const statuses = parseRosterStatuses([blob]);
    for (const entry of blob.roster ?? []) {
      const mlbamId = Number(entry?.person?.id);
      const name = String(entry?.person?.fullName ?? "").trim();
      if (!mlbamId || !name) continue;
      const status = statuses.get(mlbamId);
      out.set(mlbamId, {
        player: { mlbamId, name, birthDate: null, position: String(entry?.position?.abbreviation ?? "").toUpperCase(), level: "MLB", org: club, affiliate: "" },
        // The words the league rules read an injured list stay from ("Injured 60-Day").
        injury: status?.il ? status.description : null,
      });
    }
  }
  // A club that answered with nobody would send its whole roster to free agency.
  if (out.size < clubs.size * 25) throw new Error(`The 40-man rosters came back short (${out.size} players); nothing was changed.`);
  return { on40: out, clubs };
}

/** Pure: the MLB organization a player's roster history says he is with now, or null for a free agent. */
export function orgNow(entries: readonly any[] | null | undefined, clubs: ReadonlyMap<number, string>): string | null {
  const now = (entries ?? []).find((e) => e?.isActive);
  return clubs.get(Number(now?.team?.parentOrgId ?? now?.team?.id)) ?? null;
}

/**
 * The organizations of major leaguers no 40-man roster lists. A season's list names a player's last club long after he
 * has left it, so a free agent and one sent outright to the minors read the same there; his roster entries tell them apart.
 */
async function orgsOff40(ids: readonly number[], clubs: ReadonlyMap<number, string>): Promise<Map<number, string | null>> {
  const out = new Map<number, string | null>();
  for (let i = 0; i < ids.length; i += 100) {
    await sleep(PAUSE_MS);
    const fields = "people,id,rosterEntries,isActive,team,parentOrgId";
    const { people } = await defaultFetch(`https://statsapi.mlb.com/api/v1/people?personIds=${ids.slice(i, i + 100).join(",")}&hydrate=rosterEntries&fields=${fields}`);
    for (const p of people ?? []) out.set(Number(p.id), orgNow(p.rosterEntries, clubs));
  }
  return out;
}

/** Pure: each listed player's club today. The 40-man roster wins, then what `off40` found; a player with no club is a free agent. */
export function playersToday(listed: ReadonlyMap<number, RosteredPlayer>, on40: Pick<On40, "get">, off40: ReadonlyMap<number, string | null>): PlayerToday[] {
  return Array.from(listed.values(), (p) => {
    const forty = on40.get(p.mlbamId);
    const org = forty?.player.org ?? (off40.has(p.mlbamId) ? off40.get(p.mlbamId)! : p.org);
    return { mlbamId: p.mlbamId, team: org ?? "FA", org, level: p.level, injury: forty?.injury ?? null };
  });
}

/** A two-way player is two records with fixed ids (shared/baseball/twoWayPlayers.ts), so his are made before the list sync could make one. */
async function addTwoWayRecords(listed: ReadonlyMap<number, RosteredPlayer>): Promise<void> {
  for (const t of TWO_WAY_PLAYERS) {
    const p = listed.get(Number(t.mlbamId));
    if (!p) continue;
    const both = { sport: "baseball", team: p.org ?? "FA", age: ageOn(p.birthDate) ?? 0, birthDate: p.birthDate, isProspect: false, mlbamId: t.mlbamId, level: p.level, org: p.org, rosterSource: ROSTER_SOURCE.milb };
    await db.insert(players).values([
      { ...both, id: t.hitterId, name: t.hitterName, positions: initialPositions("TWP", { side: "hitter" }) },
      { ...both, id: t.pitcherId, name: t.pitcherName, positions: initialPositions("TWP", { side: "pitcher" }) },
    ]).onConflictDoNothing();
  }
}

/**
 * Writes today's club, injured list status and age on rows that differ. Only a changed row's updated_at moves, which is
 * what tells the player pool to rebuild. A player who has dropped off every list becomes a free agent.
 */
async function writeToday(today: readonly PlayerToday[], births: ReadonlyMap<number, RosteredPlayer>): Promise<number> {
  const twoWayIds = sql.join(TWO_WAY_PLAYERS.flatMap((t) => [t.hitterId, t.pitcherId]).map((id) => sql`${id}`), sql`, `);
  let changed = 0;
  for (let i = 0; i < today.length; i += 1000) {
    const rows = today.slice(i, i + 1000).map((p) => ({ mlbam_id: String(p.mlbamId), team: p.team, org: p.org, level: p.level, injury: p.injury, age: ageOn(births.get(p.mlbamId)?.birthDate ?? null) }));
    const r = await db.execute(sql`
      update players p set team = v.team, org = v.org, injury_status = v.injury, age = coalesce(v.age, p.age), updated_at = now(),
        level = case when p.id in (${twoWayIds}) then v.level else p.level end
      from json_to_recordset(${JSON.stringify(rows)}::json) as v(mlbam_id text, team text, org text, level text, injury text, age int)
      where p.mlbam_id = v.mlbam_id and p.sport = 'baseball'
        and (p.team, p.org, p.injury_status, p.age) is distinct from (v.team, v.org, v.injury, coalesce(v.age, p.age))`);
    changed += r.rowCount ?? 0;
  }
  const ids = JSON.stringify(today.map((p) => String(p.mlbamId)));
  const gone = await db.execute(sql`
    update players set team = 'FA', org = null, injury_status = null, updated_at = now()
    where sport = 'baseball' and roster_source = ${ROSTER_SOURCE.milb} and team <> 'FA'
      and mlbam_id not in (select json_array_elements_text(${ids}::json))`);
  return changed + (gone.rowCount ?? 0);
}

/** The season stats join to players through player_id_map. */
async function mapIds(): Promise<void> {
  await db.execute(sql`
    insert into player_id_map (mlbam_id, internal_player_id, birth_date)
    select distinct on (mlbam_id) mlbam_id::int, id, birth_date from players
    where sport = 'baseball' and mlbam_id ~ '^[0-9]+$' order by mlbam_id, id
    on conflict (mlbam_id) do update set internal_player_id = excluded.internal_player_id, updated_at = now()
    where player_id_map.internal_player_id is null`);
}

async function loadRosters(): Promise<void> {
  // From January until clubs post rosters, last season's lists are still the ones to read.
  const { season, rosters } = await forListedSeason(undefined, async (season) => {
    const rosters = await readAffiliateRosters(season, defaultFetch, log, { listsOnly: true });
    if (rosters.players.size < FULL_SEASON_MIN) throw new ThinSeasonError(season, rosters.players.size);
    return { season, rosters };
  });
  const listed = rosters.players;
  // A level whose list did not come back would send all its players to free agency.
  const read = new Set(Array.from(listed.values(), (p) => p.level));
  const missing = ["MLB", ...MINORS_LEVELS].filter((level) => !read.has(level));
  if (missing.length) throw new Error(`MLB's player list did not come back for ${missing.join(", ")}; nothing was changed.`);
  const { on40, clubs } = await read40Man();
  // Someone signed from overseas this winter is on a 40-man roster before he is on a season's list.
  for (const [id, { player }] of on40) if (!listed.has(id)) listed.set(id, player);

  const off40 = await orgsOff40(Array.from(listed.values()).filter((p) => p.level === "MLB" && !on40.has(p.mlbamId)).map((p) => p.mlbamId), clubs);

  await addTwoWayRecords(listed);
  await syncMinorLeagueRosters({ season, apply: true, rosters, log });
  const changed = await writeToday(playersToday(listed, on40, off40), listed);
  await mapIds();

  // Matchups read handedness for players who have been in the majors.
  const hands: HandednessMap = await loadHandedness();
  for (const p of listed.values()) if (p.level === "MLB" && p.bats && p.throws) hands[String(p.mlbamId)] = { b: p.bats, t: p.throws } as HandednessMap[string];
  await saveHandedness(hands);
  log(`${listed.size} players, ${on40.size} on 40-man rosters, ${changed} with a new club, status or age`);
}

async function loadPositions(season: number): Promise<void> {
  for (const level of GAME_LEVELS) {
    await syncPositionGames({ seasons: [season], levels: [level], log });
    await sleep(PAUSE_MS);
  }
}

async function settlePositions(): Promise<void> {
  // The rows already start on MLB's listed position, so the feed's lists are not read again for it.
  const { season } = await computePositionEligibility({ profiles: ["standard"], primaryByMlbam: new Map(), log });
  await applyPositionEligibility({ season, log });
}

export interface LoadStep {
  key: string;
  /** What it reads, as the setup page says it. */
  label: string;
  /** Set for a season that is over: once read, it is never read again. */
  settles: boolean;
  run: () => Promise<unknown>;
}

/** MLB corrects a season's stats for a few days after its last game. */
const CORRECTION_DAYS = 7;
/** The first-year class and the amateurs change slowly and take 35 and 50 requests, so once they are there only Monday's load reads them. */
const WEEKLY = ["classes", "amateurs"];
const WEEKLY_DAY = 1;

async function loadAmateurs(): Promise<void> {
  const { byLevel } = await syncAmateurPlayers({ apply: true, log });
  // The sync takes a list that failed for an empty one, and this step is not tried again until Monday.
  if (!byLevel.NCAA) throw new Error("MLB's list of college players did not come back.");
}

/** Pure: the steps of a load on `today` (ISO, Eastern), leaving out finished seasons already read. */
export function loadSteps(today: string, settled: readonly string[]): LoadStep[] {
  const year = Number(today.slice(0, 4));
  const over = (season: number) => season <= lastCompletedMlbSeason(today) && today > shiftIsoDay(seasonFrame(season).lastGame, CORRECTION_DAYS);
  const monday = new Date(`${today}T12:00:00Z`).getUTCDay() === WEEKLY_DAY;
  const steps: LoadStep[] = [
    { key: "rosters", label: "Players and rosters", settles: false, run: loadRosters },
    ...[year - 1, year].flatMap((season) => [
      { key: `stats-${season}`, label: `${season} stats`, settles: over(season), run: () => loadMlbSeasonStats(season, { trim: true }) },
      { key: `positions-${season}`, label: `${season} games by position`, settles: over(season), run: () => loadPositions(season) },
    ]),
    { key: "eligibility", label: "Position eligibility", settles: false, run: settlePositions },
    // Settled in name only: Monday reads both again.
    { key: "classes", label: "First-year players", settles: true, run: () => syncRookieClasses({ apply: true, log }) },
    { key: "amateurs", label: "College and high school players", settles: true, run: loadAmateurs },
  ];
  return steps.filter((s) => !settled.includes(s.key) || (monday && WEEKLY.includes(s.key)));
}

/** Pure: whether something a load reads once has never been read, as when the site's update added a step. */
export const owesStep = (today: string, settled: readonly string[]): boolean => loadSteps(today, settled).some((s) => s.settles && !settled.includes(s.key));

let running: Promise<PlayerLoadProgress> | null = null;

/** Starts the load, or joins the one already going. Resolves with how it ended; it never rejects. */
export function loadPlayers(): Promise<PlayerLoadProgress> {
  running ??= runLoad().finally(() => { running = null; });
  return running;
}

/** The daily refresh: skipped when a load finished within `hours`, so a server that restarts does not read the feed again, unless an update gave it more to read. */
export async function refreshPlayers(hours = 20): Promise<PlayerLoadProgress> {
  const last = await readPlayerLoad();
  const fresh = last.status === "done" && last.finishedAt != null && Date.now() - Date.parse(last.finishedAt) < hours * 3_600_000
    && !owesStep(etDate(Date.now()), last.settled);
  return fresh ? last : loadPlayers();
}

async function runLoad(): Promise<PlayerLoadProgress> {
  let last = await readPlayerLoad();
  // Another copy of the site is loading, or one just stopped in the middle: wait for it to finish or fall silent, then
  // go on from where it was.
  while (isLoading(last)) {
    await sleep(WAIT_MS);
    last = await readPlayerLoad();
    if (last.status === "done") return last;
  }
  const steps = loadSteps(etDate(Date.now()), last.settled);
  const finished = resumableSteps(last).filter((key) => steps.some((s) => s.key === key));
  const now = () => new Date().toISOString();
  const p: PlayerLoadProgress = {
    ...last, status: "running", done: finished.length, total: steps.length, step: null, finishedAt: last.finishedAt,
    startedAt: finished.length ? last.startedAt : now(), heardAt: now(), finished,
  };
  const save = () => savePlayerLoad({ ...p, heardAt: now() });
  const beat = setInterval(() => void save().catch(() => {}), HEARTBEAT_MS);
  try {
    for (const step of steps.filter((s) => !finished.includes(s.key))) {
      p.step = step.label;
      await save();
      await step.run();
      p.finished = [...p.finished, step.key];
      p.done += 1;
      if (step.settles && !p.settled.includes(step.key)) p.settled = [...p.settled, step.key];
    }
    Object.assign(p, { status: "done", step: null, lastError: null, finishedAt: now(), finished: [] });
  } catch (e) {
    Object.assign(p, { status: "failed", lastError: e instanceof Error ? e.message : String(e) });
    console.error(`[players] stopped at ${p.step}:`, e);
  } finally {
    clearInterval(beat);
    // Even a load that stopped part way has changed the players and the stats read from them.
    clearValueLinesCache();
    invalidateRankingCaches();
    clearValueOrder();
  }
  await save();
  return p;
}
