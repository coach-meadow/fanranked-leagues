/**
 * Every affiliated minor leaguer in the players table.
 *
 * The MLB Stats API names every player under contract with an MLB organization, with a stable id (the MLBAM
 * id our `mlbam_id` column already uses), a position, a birth date, and the affiliate's parent club. Once a
 * night this walks every affiliate roster (AAA down to the complex leagues) and:
 *
 *   - refreshes level, org and last_seen_on on rows we already have (by MLBAM id);
 *   - backfills the MLBAM id on rows we hold by name only, on an exact normalized-name match (one candidate);
 *   - creates the rest as `roster_source = 'milb_roster'` rows: name, org as the team, positions from the MLB
 *     position (initialPositions: pitchers as SP until the engine has games), birth date and age, level. They are NOT prospects
 *     (`is_prospect` stays false, so the prospect boards and votes keep their current filters); the hosted
 *     minors slot reads `level` instead (rosterStatus.ts).
 *
 * Nothing is ever deleted: a player unseen for two seasons keeps his row (leagues and history point at it) and
 * only his last_seen_on tells the story. Read-only by default from the CLI (server/scripts/syncMinorLeagueRosters.ts);
 * the nightly job (server/jobs/syncMinorLeagueRosters.ts) applies.
 */
import { sql } from "drizzle-orm";
import { db } from "../db";
import { players } from "@shared/schema";
import { buildOrgAbbrevMap, resolveTeam, type OrgAbbrevMap, type StatsApiTeamRef } from "../jobs/mlbTeamResolve";
import { fetchWithTimeout } from "../lib/http";
import { initialPositions } from "@shared/baseball/positionEligibility";
import { ROSTER_SOURCE, OUTSIDE_SOURCES, isOutsideSource, isOutsideLevel } from "@shared/baseball/playerLevels";

export const MILB_ROSTER_SOURCE = ROSTER_SOURCE.milb;
/** Affiliate levels, highest first; a player on two rosters keeps the higher one. */
export const MILB_LEVELS: { level: string; sportId: number; rostersToo: boolean }[] = [
  // MLB comes from the season player list only: it names the 60-day injured who sit off every roster (Adam Mazur, Cristian
  // Mena, Sep 24 2026); syncPlayerMLBData owns the 40-man rosters themselves.
  { level: "MLB", sportId: 1, rostersToo: false },
  { level: "AAA", sportId: 11, rostersToo: true }, { level: "AA", sportId: 12, rostersToo: true }, { level: "A+", sportId: 13, rostersToo: true }, { level: "A", sportId: 14, rostersToo: true }, { level: "ROK", sportId: 16, rostersToo: true },
];
const LEVEL_RANK: Record<string, number> = { MLB: 0, AAA: 1, AA: 2, "A+": 3, A: 4, ROK: 5 };
const PAUSE_MS = 120;
/**
 * Starting positions for a new row, via the eligibility engine's shared helper (the engine replaces them once games
 * exist). A two-way player carries both classes so a pitcher hint and a hitter hint both match him (Conrad Cason,
 * Sep 24 2026); an unknown code (UT, X) starts as DH, never UTIL.
 */
export const positionsFor = (mlbPos: string): string[] => initialPositions(mlbPos, { fallback: ["DH"] });

export interface RosterSyncOptions { season?: number; apply?: boolean; log?: (line: string) => void; fetchJson?: (url: string) => Promise<any>;
  /** Rosters the caller has already read (a league site: server/players/leaguePlayers.ts). They carry their birth dates, so only the players they leave undated are looked up. */
  rosters?: AffiliateRosters }
export interface RosterSyncResult { season: number; teams: number; rostered: number; seen: number; refreshed: number; idBackfilled: number; created: number; skipped: number; byLevel: Record<string, number>; /** Marked retired yet on a roster today (Cedric Mullins, hidden Feb 7 to Nov 20 2026): named in the log, never changed here. */ retiredOnRoster: string[]; applied: boolean }

export interface RosteredPlayer { mlbamId: number; name: string; birthDate: string | null; position: string; level: string; org: string | null; affiliate: string; /** Which way he bats and throws (L, R, S), where the season list says. */ bats?: string | null; throws?: string | null }
export interface AffiliateRosters { players: Map<number, RosteredPlayer>; teams: number; rostered: number }

/** Codes as a SQL list, for `level in (...)` or `roster_source in (...)`: the codes live in shared/baseball/playerLevels.ts and nowhere else. */
export const levelList = (codes: readonly string[]) => sql.join(codes.map((c) => sql`${c}::text`), sql`, `);

/** A season whose MLB and affiliate lists hold fewer players than this has not filled in yet (January to spring), or the feed is down. */
export const FULL_SEASON_MIN = 5000;
/** Thrown by a job that reads a whole season's lists and found them thin: reading on would make every player look new or clubless. */
export class ThinSeasonError extends Error {
  constructor(season: number, held: number) { super(`the ${season} lists hold only ${held} players; not trusted, nothing read`); this.name = "ThinSeasonError"; }
}
/**
 * Run a whole-season job for the season asked for, or with none named for this calendar year, falling back to last
 * year while this year's lists are thin: from January until rosters post, last season is still the one to read.
 */
export async function forListedSeason<T>(asked: number | undefined, run: (season: number) => Promise<T>, today = new Date()): Promise<T> {
  if (asked) return run(asked);
  const year = today.getUTCFullYear();
  try { return await run(year); } catch (e) { if (!(e instanceof ThinSeasonError)) throw e; return run(year - 1); }
}

/** The name key the list syncs match on: accents, punctuation and suffixes off. */
export const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z\s]/g, "").replace(/\b(jr|sr|ii|iii|iv)\b/g, "").replace(/\s+/g, " ").trim();
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function defaultFetch(url: string): Promise<any> {
  const r = await fetchWithTimeout(url, { headers: { "User-Agent": "LeagueSite/1.0" }, timeoutMs: 30_000 });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
export function ageOn(birthDate: string | null, today = new Date()): number | null {
  if (!birthDate) return null;
  const d = new Date(birthDate);
  if (Number.isNaN(d.getTime())) return null;
  let age = today.getUTCFullYear() - d.getUTCFullYear();
  if (today.getUTCMonth() < d.getUTCMonth() || (today.getUTCMonth() === d.getUTCMonth() && today.getUTCDate() < d.getUTCDate())) age -= 1;
  return age;
}

/** A club as the feed's team list names it, with the MLB club that owns it. */
const affiliateRef = (t: any): StatsApiTeamRef => ({ id: Number(t.id), name: String(t.name ?? ""), parentOrgId: t.parentOrgId != null ? Number(t.parentOrgId) : undefined, parentOrgName: t.parentOrgName ? String(t.parentOrgName) : undefined });

/**
 * Every affiliate roster for the season, one row per player at his highest level. `listsOnly` reads each level's season
 * player list and no club's roster: 13 requests instead of about 210, for a site that can take a player's club from
 * the list. FanRanked reads the rosters too, which put a player who moved today at his new club sooner.
 */
export async function readAffiliateRosters(season: number, fetchJson = defaultFetch, log: (l: string) => void = () => {}, opts: { listsOnly?: boolean } = {}): Promise<AffiliateRosters> {
  const mlbTeams = (await fetchJson(`https://statsapi.mlb.com/api/v1/teams?sportId=1&season=${season}`)).teams ?? [];
  const orgs: OrgAbbrevMap = buildOrgAbbrevMap(mlbTeams);
  const out = new Map<number, RosteredPlayer>();
  let teams = 0, rostered = 0;
  for (const { level, sportId, rostersToo: hasRosters } of MILB_LEVELS) {
    const rostersToo = hasRosters && !opts.listsOnly;
    if (opts.listsOnly) await sleep(PAUSE_MS);
    const list = (await fetchJson(`https://statsapi.mlb.com/api/v1/teams?sportId=${sportId}&season=${season}`)).teams ?? [];
    const orgOfAffiliate = new Map<number, string | null>();
    if (!rostersToo) for (const t of list) orgOfAffiliate.set(Number(t.id), resolveTeam(affiliateRef(t), orgs));
    for (const t of rostersToo ? list : []) {
      await sleep(PAUSE_MS);
      let roster: any[] = [];
      try { roster = (await fetchJson(`https://statsapi.mlb.com/api/v1/teams/${t.id}/roster?rosterType=fullRoster&season=${season}`)).roster ?? []; }
      catch (e: any) { log(`${level} ${t?.name ?? t?.id}: ${e?.message ?? e}`); continue; }
      teams += 1;
      const org = resolveTeam(affiliateRef(t), orgs);
      orgOfAffiliate.set(Number(t.id), org);
      for (const p of roster) {
        const id = Number(p?.person?.id); const name = String(p?.person?.fullName ?? "").trim();
        if (!id || !name) continue;
        rostered += 1;
        const prior = out.get(id);
        if (prior && LEVEL_RANK[prior.level] <= LEVEL_RANK[level]) continue;
        out.set(id, { mlbamId: id, name, birthDate: p?.person?.birthDate ? String(p.person.birthDate).slice(0, 10) : null, position: String(p?.position?.abbreviation ?? "").toUpperCase(), level, org, affiliate: String(t?.name ?? "") });
      }
    }
    // The season's player list for the level catches the injured and the inactive, who sit off every current roster
    // (Aaron Sabato, St. Paul, Sep 24 2026). They keep the level; the org comes from the affiliate they last played for.
    let listed = 0;
    try {
      const people: any[] = (await fetchJson(`https://statsapi.mlb.com/api/v1/sports/${sportId}/players?season=${season}&fields=people,id,fullName,birthDate,currentTeam,id,primaryPosition,abbreviation,batSide,pitchHand,code`)).people ?? [];
      for (const p of people) {
        const id = Number(p?.id); const name = String(p?.fullName ?? "").trim();
        if (!id || !name || out.has(id)) continue;
        const affiliate = p?.currentTeam?.id != null ? Number(p.currentTeam.id) : null;
        out.set(id, { mlbamId: id, name, birthDate: p?.birthDate ? String(p.birthDate).slice(0, 10) : null, position: String(p?.primaryPosition?.abbreviation ?? "").toUpperCase(), level, org: affiliate != null ? orgOfAffiliate.get(affiliate) ?? null : null, affiliate: "", bats: p?.batSide?.code ?? null, throws: p?.pitchHand?.code ?? null });
        listed += 1;
      }
    } catch (e: any) { log(`${level} season list: ${e?.message ?? e}`); }
    log(`${level}: ${list.length} teams read, ${listed} more from the season's player list`);
  }
  return { players: out, teams, rostered };
}

/** The roster feed names players without birth dates; /people fills them in, a hundred ids a call. */
export async function hydratePeople(ids: number[], fetchJson = defaultFetch): Promise<Map<number, { birthDate: string | null; age: number | null; position: string | null }>> {
  const out = new Map<number, { birthDate: string | null; age: number | null; position: string | null }>();
  for (let i = 0; i < ids.length; i += 100) {
    const slice = ids.slice(i, i + 100);
    await sleep(PAUSE_MS);
    let people: any[] = [];
    try { people = (await fetchJson(`https://statsapi.mlb.com/api/v1/people?personIds=${slice.join(",")}&fields=people,id,birthDate,currentAge,primaryPosition,abbreviation`)).people ?? []; }
    catch { continue; }
    for (const p of people) { const id = Number(p?.id); if (!id) continue; out.set(id, { birthDate: p?.birthDate ? String(p.birthDate).slice(0, 10) : null, age: p?.currentAge != null ? Number(p.currentAge) : null, position: p?.primaryPosition?.abbreviation ? String(p.primaryPosition.abbreviation).toUpperCase() : null }); }
  }
  return out;
}

export interface NameOnlyRow { id: string; mlbamId: string | null; birthDate: string | null; level?: string | null; rosterSource?: string | null }
/**
 * Pure: the same-name rows that may be this rostered player and so may take his MLBAM id. A row needs no id of its own
 * and no conflicting birth date. A college, high school or overseas row is held to more: both birth dates known and
 * equal, because the kept overseas list has no ids and a new signee with a common name must never take such a row.
 */
export function nameOnlyMatches(p: { birthDate: string | null }, sameName: readonly NameOnlyRow[]): NameOnlyRow[] {
  return sameName.filter((c) => {
    if (c.mlbamId) return false;
    if (isOutsideSource(c.rosterSource) || isOutsideLevel(c.level)) return !!c.birthDate && !!p.birthDate && c.birthDate === p.birthDate;
    return !c.birthDate || !p.birthDate || c.birthDate === p.birthDate;
  });
}

/**
 * Pure: the players marked retired who are on a roster this season. The flag hides a player from every list and
 * search, and only an admin sets it, so a wrong click hides a regular until someone notices.
 */
export function retiredOnRoster(rows: readonly { name: string; mlbamId: string | null; retired?: boolean | null }[], rostered: ReadonlyMap<number, unknown>): string[] {
  return rows.filter((r) => r.retired && r.mlbamId && rostered.has(Number(r.mlbamId))).map((r) => r.name).sort();
}

/** One pass: read every roster, then refresh, backfill and create. */
export async function syncMinorLeagueRosters(opts: RosterSyncOptions = {}): Promise<RosterSyncResult> {
  const season = opts.season ?? new Date().getFullYear();
  const log = opts.log ?? ((l: string) => console.log(`[milb-rosters] ${l}`));
  const apply = !!opts.apply;
  const today = new Date().toISOString().slice(0, 10);
  const { players: rostered, teams, rostered: rosteredCount } = opts.rosters ?? await readAffiliateRosters(season, opts.fetchJson ?? defaultFetch, log);
  const rows = await db.select({ id: players.id, name: players.name, mlbamId: players.mlbamId, level: players.level, birthDate: players.birthDate, retired: players.retired, rosterSource: players.rosterSource }).from(players).where(sql`${players.sport} = 'baseball'`);
  const byMlbam = new Map<string, { id: string; level: string | null; birthDate: string | null }>();
  const byName = new Map<string, NameOnlyRow[]>();
  for (const r of rows) {
    if (r.mlbamId) byMlbam.set(String(r.mlbamId), { id: r.id, level: r.level ?? null, birthDate: r.birthDate ? String(r.birthDate).slice(0, 10) : null });
    const k = norm(r.name); const list = byName.get(k) ?? []; list.push({ id: r.id, mlbamId: r.mlbamId ?? null, birthDate: r.birthDate ? String(r.birthDate).slice(0, 10) : null, level: r.level ?? null, rosterSource: r.rosterSource ?? null }); byName.set(k, list);
  }
  // A player on an MLB 40-man roster today is MLB, whatever affiliate also lists him; syncPlayerMLBData owns those rows' team.
  const result: RosterSyncResult = { season, teams, rostered: rosteredCount, seen: rostered.size, refreshed: 0, idBackfilled: 0, created: 0, skipped: 0, byLevel: {}, retiredOnRoster: retiredOnRoster(rows, rostered), applied: apply };
  if (result.retiredOnRoster.length) log(`${season}: marked retired but on a roster (hidden from every list until un-retired in Admin): ${result.retiredOnRoster.join(", ")}`);
  const refresh: { id: string; level: string; org: string | null; mlbamId: number; birthDate: string | null }[] = [];
  const backfill: { id: string; mlbamId: number; level: string; org: string | null }[] = [];
  const create: RosteredPlayer[] = [];
  // The roster feed names players without birth dates. Where a new player shares a name with an overseas or amateur
  // row that has no MLBAM id, his birth date is looked up first: it is the only thing that says whether he is that player.
  const outsideNames = new Set(rows.filter((r) => !r.mlbamId && (isOutsideSource(r.rosterSource) || isOutsideLevel(r.level))).map((r) => norm(r.name)));
  const undated = Array.from(rostered.values()).filter((p) => !p.birthDate && !byMlbam.has(String(p.mlbamId)) && outsideNames.has(norm(p.name)));
  // No answer for him (the call failed): making a row now could make a second one of the same player, so he waits a night.
  const unanswered = new Set<number>();
  if (undated.length) {
    const born = await hydratePeople(undated.map((p) => p.mlbamId), opts.fetchJson ?? defaultFetch);
    for (const p of undated) {
      const found = born.get(p.mlbamId);
      if (found) p.birthDate = found.birthDate;
      else unanswered.add(p.mlbamId);
    }
    if (unanswered.size) log(`${season}: no birth date answer for ${unanswered.size} players who share a name with another row; left for the next run`);
  }
  for (const p of rostered.values()) {
    result.byLevel[p.level] = (result.byLevel[p.level] ?? 0) + 1;
    const known = byMlbam.get(String(p.mlbamId));
    if (known) { refresh.push({ id: known.id, level: known.level === "MLB" ? "MLB" : p.level, org: p.org, mlbamId: p.mlbamId, birthDate: known.birthDate }); continue; }
    const cands = nameOnlyMatches(p, byName.get(norm(p.name)) ?? []);
    if (cands.length === 1) { backfill.push({ id: cands[0].id, mlbamId: p.mlbamId, level: p.level, org: p.org }); continue; }
    if (cands.length > 1 || unanswered.has(p.mlbamId)) { result.skipped += 1; continue; }
    create.push(p);
  }
  result.refreshed = refresh.length; result.idBackfilled = backfill.length; result.created = create.length;
  log(`${season}: ${rosteredCount} roster spots on ${teams} affiliates, ${rostered.size} players; ${refresh.length} to refresh, ${backfill.length} ids to backfill, ${create.length} to create, ${result.skipped} ambiguous by name${apply ? "" : " (dry run)"}`);
  if (!apply) return result;
  // Birth dates and ages come from /people: for every row we create and every known row still missing one.
  const needDates = [...create.filter((p) => !opts.rosters || !p.birthDate).map((p) => p.mlbamId), ...refresh.filter((r) => !r.birthDate).map((r) => r.mlbamId), ...backfill.filter((b) => !opts.rosters || !rostered.get(b.mlbamId)?.birthDate).map((b) => b.mlbamId)];
  const people = needDates.length ? await hydratePeople(Array.from(new Set(needDates)), opts.fetchJson ?? defaultFetch) : new Map();
  log(`${season}: birth dates looked up for ${people.size} of ${new Set(needDates).size} players`);
  // A college, high school or overseas row, or a pro who had no club (syncAmateurPlayers, syncOverseasPlayers, syncFormerPlayers), the day a club's affiliate lists him: the club
  // becomes his team and this sync owns the row from then on.
  for (let i = 0; i < refresh.length; i += 500) {
    const slice = refresh.slice(i, i + 500).map((r) => ({ id: r.id, level: r.level, org: r.org, birth_date: r.birthDate ?? people.get(r.mlbamId)?.birthDate ?? null, age: people.get(r.mlbamId)?.age ?? null }));
    await db.execute(sql`update players p set team = case when p.roster_source in (${levelList(OUTSIDE_SOURCES)}) and v.org is not null then v.org else p.team end, roster_source = case when p.roster_source in (${levelList(OUTSIDE_SOURCES)}) and v.org is not null then ${MILB_ROSTER_SOURCE}::text else p.roster_source end, level = v.level, org = coalesce(v.org, p.org), last_seen_on = ${today}::date, birth_date = coalesce(p.birth_date, v.birth_date::date), age = case when (p.age is null or p.age = 0) and v.age is not null then v.age else p.age end from (select * from json_to_recordset(${JSON.stringify(slice)}::json) as x(id text, level text, org text, birth_date text, age int)) v where p.id = v.id`);
  }
  for (let i = 0; i < backfill.length; i += 500) {
    const slice = backfill.slice(i, i + 500);
    await db.execute(sql`update players p set mlbam_id = v.mlbam_id::text, team = case when p.roster_source in (${levelList(OUTSIDE_SOURCES)}) and v.org is not null then v.org else p.team end, roster_source = case when p.roster_source in (${levelList(OUTSIDE_SOURCES)}) and v.org is not null then ${MILB_ROSTER_SOURCE}::text else p.roster_source end, level = v.level, org = coalesce(v.org, p.org), last_seen_on = ${today}::date, birth_date = coalesce(p.birth_date, v.birth_date::date), age = case when (p.age is null or p.age = 0) and v.age is not null then v.age else p.age end from (select * from json_to_recordset(${JSON.stringify(slice.map((b) => ({ id: b.id, mlbam_id: b.mlbamId, level: b.level, org: b.org, birth_date: people.get(b.mlbamId)?.birthDate ?? null, age: people.get(b.mlbamId)?.age ?? null })))}::json) as x(id text, mlbam_id int, level text, org text, birth_date text, age int)) v where p.id = v.id and p.mlbam_id is null`);
  }
  for (let i = 0; i < create.length; i += 200) {
    const slice = create.slice(i, i + 200);
    await db.insert(players).values(slice.map((p) => ({
      sport: "baseball", name: p.name.slice(0, 255), team: p.org ?? "FA", positions: positionsFor(p.position || people.get(p.mlbamId)?.position || ""), age: people.get(p.mlbamId)?.age ?? ageOn(p.birthDate ?? people.get(p.mlbamId)?.birthDate ?? null) ?? 0, birthDate: p.birthDate ?? people.get(p.mlbamId)?.birthDate ?? null, isProspect: false,
      mlbamId: String(p.mlbamId), level: p.level, org: p.org, rosterSource: MILB_ROSTER_SOURCE, lastSeenOn: today,
    }) as any)).onConflictDoNothing();
  }
  log(`${season}: applied; ${create.length} created, ${backfill.length} ids backfilled, ${refresh.length} refreshed`);
  return result;
}
