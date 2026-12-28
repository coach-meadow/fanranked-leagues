/**
 * College and high school players in the players table.
 *
 * The MLB Stats API keeps its own list of the amateurs its clubs follow: college players (sport 22: Division I
 * schools plus the Cape Cod, Appalachian and MLB Draft leagues, about 3,900 a season) and high school players
 * (sport 586: the showcase circuit, about 290). Each has the same MLBAM id he will carry as a pro, so the day a
 * club drafts and assigns him the affiliate sync (affiliateRosters.ts) finds this row by id, makes the club
 * his team and owns the row from then on. No second row is ever made for him.
 *
 * Each run reads this season's lists and next season's (the next class is posted in the fall) and:
 *
 *   - leaves every player a club already holds alone (a row with the id that this sync did not make);
 *   - refreshes level, school and last_seen_on on rows it made earlier and that are still amateurs;
 *   - gives the MLBAM id to a row held by name only when the name and the birth date both match and it is the one
 *     such row (an unsigned draft pick who went to school keeps the row he already has); a same-name row with no
 *     birth date to compare is named in the log and nothing is written for him;
 *   - creates the rest as `roster_source = 'amateur_list'` rows: team "FA", level NCAA or HS, positions from the MLB
 *     position, birth date and age. They are not prospects (`is_prospect` stays false, so the prospect boards keep
 *     their filters) and carry no rank until a source names them.
 *
 * Nothing is deleted: a senior who is never drafted keeps his row and only last_seen_on ages. The school is written
 * to `players.affiliation` once migration 0137 is applied; until then the column is skipped. Dry run by default from
 * the CLI (server/scripts/syncAmateurPlayers.ts); FanRanked's nightly job (server/jobs/syncAmateurPlayers.ts) and a
 * league site's player load (leaguePlayers.ts) apply.
 */
import { sql } from "drizzle-orm";
import { db } from "../db";
import { players } from "@shared/schema";
import { norm, sleep, defaultFetch, ageOn, positionsFor, levelList } from "./affiliateRosters";
import { columnExists } from "../hosted/schemaProbe";
import { ROSTER_SOURCE, AMATEUR_LEVELS, isAmateurLevel, type AmateurLevel } from "@shared/baseball/playerLevels";

/** MLB's amateur lists, the higher level first: a high school senior on a college list is a college player. */
export const AMATEUR_LISTS: { level: AmateurLevel; sportId: number }[] = [{ level: "NCAA", sportId: 22 }, { level: "HS", sportId: 586 }];
const LEVEL_RANK: Record<AmateurLevel, number> = { NCAA: 0, HS: 1 };
const PAUSE_MS = 120;
/** The column the school is kept in (migrations/0137_players_affiliation.sql); read and written only once it exists. */
export const AFFILIATION_COLUMN = "affiliation";
const AFFILIATION_MAX = 120;

export interface AmateurPlayer { mlbamId: number; name: string; birthDate: string | null; age: number | null; position: string; level: AmateurLevel }
export interface AmateurRow { id: string; name: string; mlbamId: string | null; level: string | null; rosterSource: string | null; birthDate: string | null }
export interface AmateurPlan {
  /** No row yet. */
  create: AmateurPlayer[];
  /** A row this sync made, still an amateur. */
  refresh: { id: string; player: AmateurPlayer }[];
  /** A row held by name only, with his birth date: it gets the id, and the level when it has none. */
  backfill: { id: string; player: AmateurPlayer }[];
  /** A club already holds him, or the row was made by hand: left alone. */
  held: number;
  /** Held rows that are still amateurs (a hand-made row a ranking named): only the school is written. */
  heldAmateurs: AmateurPlayer[];
  /** A same-name row with no id that may or may not be him (no birth date to compare, or two such rows): nothing is written, a person sorts it out. */
  ambiguous: string[];
}
export interface AmateurSyncOptions { seasons?: number[]; apply?: boolean; log?: (line: string) => void; fetchJson?: (url: string) => Promise<any> }
export interface AmateurSyncResult { seasons: number[]; listed: number; byLevel: Record<string, number>; created: number; refreshed: number; idBackfilled: number; held: number; ambiguous: number; schools: number; applied: boolean }

/** This season and the next: the next class is posted in the fall, months before its first game. */
export const amateurSeasons = (today = new Date()): number[] => [today.getUTCFullYear(), today.getUTCFullYear() + 1];

/** Every listed amateur once, at his higher level, with the facts of the later season. */
export async function readAmateurLists(seasons: number[], fetchJson = defaultFetch, log: (l: string) => void = () => {}): Promise<Map<number, AmateurPlayer>> {
  const out = new Map<number, AmateurPlayer>();
  for (const season of [...seasons].sort((a, b) => a - b)) {
    for (const { level, sportId } of AMATEUR_LISTS) {
      await sleep(PAUSE_MS);
      let people: any[] = [];
      // A season with no list yet answers 404; that is an empty list, not a failed run.
      try { people = (await fetchJson(`https://statsapi.mlb.com/api/v1/sports/${sportId}/players?season=${season}&fields=people,id,fullName,birthDate,currentAge,primaryPosition,abbreviation`)).people ?? []; }
      catch (e: any) { log(`${level} ${season}: ${e?.message ?? e}`); }
      let kept = 0;
      for (const p of people) {
        const id = Number(p?.id); const name = String(p?.fullName ?? "").trim();
        if (!id || !name) continue;
        const prior = out.get(id);
        if (prior && LEVEL_RANK[prior.level] < LEVEL_RANK[level]) continue;
        out.set(id, { mlbamId: id, name, birthDate: p?.birthDate ? String(p.birthDate).slice(0, 10) : null, age: p?.currentAge != null ? Number(p.currentAge) : null, position: String(p?.primaryPosition?.abbreviation ?? "").toUpperCase(), level });
        kept += 1;
      }
      log(`${level} ${season}: ${people.length} listed, ${kept} kept`);
    }
  }
  return out;
}

/**
 * Pure: what one pass does with each listed amateur, given the baseball rows on file.
 * A row with his id that this sync did not make belongs to whoever made it (the affiliate sync for a drafted
 * player, an admin for a ranked one) and is never touched; nor is a row of ours the affiliate sync has since
 * moved to a pro level.
 */
export function planAmateurSync(listed: Iterable<AmateurPlayer>, rows: readonly AmateurRow[]): AmateurPlan {
  const byMlbam = new Map<string, AmateurRow>();
  const byName = new Map<string, AmateurRow[]>();
  for (const r of rows) {
    if (r.mlbamId) byMlbam.set(String(r.mlbamId), r);
    const k = norm(r.name); const list = byName.get(k) ?? []; list.push(r); byName.set(k, list);
  }
  const plan: AmateurPlan = { create: [], refresh: [], backfill: [], held: 0, heldAmateurs: [], ambiguous: [] };
  const day = (d: string | null) => (d ? String(d).slice(0, 10) : null);
  // A name-only row goes to one listed player, never two.
  const taken = new Set<string>();
  for (const p of listed) {
    const known = byMlbam.get(String(p.mlbamId));
    if (known) {
      if (known.rosterSource === ROSTER_SOURCE.amateur && (known.level == null || isAmateurLevel(known.level))) plan.refresh.push({ id: known.id, player: p });
      else { plan.held += 1; if (isAmateurLevel(known.level)) plan.heldAmateurs.push(p); }
      continue;
    }
    // Same name, no id, and not plainly someone else (both birth dates known and different).
    const cands = (byName.get(norm(p.name)) ?? []).filter((c) => !c.mlbamId && !taken.has(c.id) && !(day(c.birthDate) && p.birthDate && day(c.birthDate) !== p.birthDate));
    const exact = cands.filter((c) => !!p.birthDate && day(c.birthDate) === p.birthDate);
    // Only a name and a birth date together say it is him: a wrong merge would hand one player's row to another for good.
    if (exact.length === 1 && cands.length === 1) { plan.backfill.push({ id: exact[0].id, player: p }); taken.add(exact[0].id); }
    else if (cands.length) plan.ambiguous.push(p.name);
    else plan.create.push(p);
  }
  return plan;
}

/** Pure: the school a /people education block names, the college first; null when it names none. */
export function schoolOf(education: any): string | null {
  const pick = (list: any): string | null => {
    const last = Array.isArray(list) && list.length ? list[list.length - 1] : null;
    const name = String(last?.name ?? "").trim();
    return name ? name.slice(0, AFFILIATION_MAX) : null;
  };
  return pick(education?.colleges) ?? pick(education?.highschools);
}

/** The schools of these players, a hundred ids a call. */
export async function readSchools(ids: number[], fetchJson = defaultFetch): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for (let i = 0; i < ids.length; i += 100) {
    await sleep(PAUSE_MS);
    let people: any[] = [];
    try { people = (await fetchJson(`https://statsapi.mlb.com/api/v1/people?personIds=${ids.slice(i, i + 100).join(",")}&hydrate=education&fields=people,id,education,colleges,highschools,name`)).people ?? []; }
    catch { continue; }
    for (const p of people) { const school = schoolOf(p?.education); if (Number(p?.id) && school) out.set(Number(p.id), school); }
  }
  return out;
}

/** One pass: read the lists, then refresh, backfill and create. */
export async function syncAmateurPlayers(opts: AmateurSyncOptions = {}): Promise<AmateurSyncResult> {
  const seasons = opts.seasons?.length ? opts.seasons : amateurSeasons();
  const log = opts.log ?? ((l: string) => console.log(`[amateur-players] ${l}`));
  const fetchJson = opts.fetchJson ?? defaultFetch;
  const apply = !!opts.apply;
  const today = new Date().toISOString().slice(0, 10);
  const listed = await readAmateurLists(seasons, fetchJson, log);
  const rows = (await db.select({ id: players.id, name: players.name, mlbamId: players.mlbamId, level: players.level, rosterSource: players.rosterSource, birthDate: players.birthDate }).from(players).where(sql`${players.sport} = 'baseball'`))
    .map((r) => ({ ...r, birthDate: r.birthDate ? String(r.birthDate).slice(0, 10) : null }));
  const plan = planAmateurSync(listed.values(), rows);
  const byLevel: Record<string, number> = {};
  listed.forEach((p) => { byLevel[p.level] = (byLevel[p.level] ?? 0) + 1; });
  const result: AmateurSyncResult = { seasons, listed: listed.size, byLevel, created: plan.create.length, refreshed: plan.refresh.length, idBackfilled: plan.backfill.length, held: plan.held, ambiguous: plan.ambiguous.length, schools: 0, applied: apply };
  log(`${seasons.join(" + ")}: ${listed.size} amateurs listed (${Object.entries(byLevel).map(([k, n]) => `${k} ${n}`).join(", ")}); ${plan.create.length} to create, ${plan.refresh.length} to refresh, ${plan.backfill.length} ids to backfill, ${plan.held} already held by a club or made by hand, ${plan.ambiguous.length} ambiguous by name${apply ? "" : " (dry run)"}`);
  if (plan.backfill.length) log(`ids to backfill: ${plan.backfill.map((b) => b.player.name).join(", ")}`);
  if (plan.ambiguous.length) log(`ambiguous (a same-name row with no id that may be him; give that row his MLBAM id or a birth date in Admin): ${plan.ambiguous.slice(0, 60).join(", ")}`);
  if (!apply) return result;

  for (let i = 0; i < plan.create.length; i += 200) {
    await db.insert(players).values(plan.create.slice(i, i + 200).map((p) => ({
      sport: "baseball", name: p.name.slice(0, 255), team: "FA", positions: positionsFor(p.position), age: p.age ?? ageOn(p.birthDate) ?? 0, birthDate: p.birthDate, isProspect: false,
      mlbamId: String(p.mlbamId), level: p.level, org: null, rosterSource: ROSTER_SOURCE.amateur, lastSeenOn: today,
    }) as any)).onConflictDoNothing();
  }
  const refresh = plan.refresh.map((r) => ({ id: r.id, level: r.player.level, birth_date: r.player.birthDate, age: r.player.age }));
  for (let i = 0; i < refresh.length; i += 500) {
    await db.execute(sql`update players p set level = v.level, last_seen_on = ${today}::date, birth_date = coalesce(p.birth_date, v.birth_date::date), age = coalesce(v.age, p.age) from (select * from json_to_recordset(${JSON.stringify(refresh.slice(i, i + 500))}::json) as x(id text, level text, birth_date text, age int)) v where p.id = v.id and p.roster_source = ${ROSTER_SOURCE.amateur}`);
  }
  const backfill = plan.backfill.map((b) => ({ id: b.id, mlbam_id: b.player.mlbamId, level: b.player.level, birth_date: b.player.birthDate }));
  for (let i = 0; i < backfill.length; i += 500) {
    await db.execute(sql`update players p set mlbam_id = v.mlbam_id::text, level = coalesce(p.level, v.level), last_seen_on = ${today}::date, birth_date = coalesce(p.birth_date, v.birth_date::date) from (select * from json_to_recordset(${JSON.stringify(backfill.slice(i, i + 500))}::json) as x(id text, mlbam_id int, level text, birth_date text)) v where p.id = v.id and p.mlbam_id is null`);
  }
  // Schools, for every amateur this sync owns or just matched; a pro's row is never given one here.
  if (await columnExists(db as any, "players", AFFILIATION_COLUMN)) {
    const ours = [...plan.create, ...plan.refresh.map((r) => r.player), ...plan.backfill.map((b) => b.player), ...plan.heldAmateurs].map((p) => p.mlbamId);
    const schools = await readSchools(ours, fetchJson);
    const list = Array.from(schools, ([mlbam_id, school]) => ({ mlbam_id: String(mlbam_id), school }));
    for (let i = 0; i < list.length; i += 500) {
      await db.execute(sql`update players p set ${sql.raw(AFFILIATION_COLUMN)} = v.school from (select * from json_to_recordset(${JSON.stringify(list.slice(i, i + 500))}::json) as x(mlbam_id text, school text)) v where p.mlbam_id = v.mlbam_id and p.sport = 'baseball' and p.level in (${levelList(AMATEUR_LEVELS)})`);
    }
    result.schools = list.length;
  } else log(`school names skipped: players.${AFFILIATION_COLUMN} is not there yet (migration 0137)`);
  log(`applied; ${plan.create.length} created, ${plan.backfill.length} ids backfilled, ${plan.refresh.length} refreshed, ${result.schools} schools written`);
  return result;
}
