/**
 * Each season's first-year class, for a league's rookie draft and the FYPD consensus board.
 *
 * A first-year class is the players dynasty leagues draft together: one summer's MLB draft, and everyone who signs
 * with a club between that draft and the next. The MLB
 * Stats API says who:
 *
 *   - every pick of a season's draft who signed (a bonus on file) or is on a club's list: that season's class;
 *   - a player never drafted whose draft year is this season and who is first listed now (he signed after this
 *     summer's draft): this season's class;
 *   - everyone else first seen on an MLB or affiliate list this season: the January international signing class,
 *     pros arriving from overseas, and players passed over in last summer's draft. They signed outside this
 *     summer's draft, so they belong to the class before. A player who debuted in MLB in an earlier season, or
 *     whose draft year is two or more seasons back, is a returning pro and is left out.
 *
 * A player drafted in an earlier season who is first listed now (he signed late and did not play) belongs to his
 * draft year, so each run also stamps the class before this one. Once a week the class is written to
 * `players.rookie_class` (migration 0138), by MLBAM id, on rows that have none. A class is not changed once set,
 * with one exception: a row stamped with the season it was first listed moves to the class
 * before when this rule puts it there.
 * The rookie draft pool (server/hosted/pool.ts) and the FYPD board (server/baseball/fypdBoard.ts) read the column
 * beside the seeded draft class, through server/hosted/rookieClass.ts.
 *
 * What it cannot see: a January signing class before its players reach a roster (usually late spring), and the day
 * a player signed (an international player who signs after July 1 is still put with the class before).
 * Dry run by default from the CLI (server/scripts/syncRookieClasses.ts).
 */
import { sql } from "drizzle-orm";
import { db } from "../db";
import { players } from "@shared/schema";
import { sleep, defaultFetch, MILB_LEVELS, FULL_SEASON_MIN, ThinSeasonError, forListedSeason } from "./affiliateRosters";
import { columnExists } from "../hosted/schemaProbe";
import { ROOKIE_CLASS_COLUMN } from "@shared/hosted/rookieClass";

/** Seasons of lists and drafts read before the class year, to know who is new. */
export const ROOKIE_LOOKBACK = 4;
const PAUSE_MS = 120;

export interface ListedPro { id: number; draftYear: number | null; debutYear: number | null }
export interface DraftPick { id: number; signed: boolean }
export interface ClassInputs {
  season: number;
  /** Players on an MLB or affiliate list, by season: the class season and the ROOKIE_LOOKBACK before it. */
  listed: ReadonlyMap<number, ReadonlyMap<number, ListedPro>>;
  /** Draft picks by season, the same seasons. */
  drafts: ReadonlyMap<number, readonly DraftPick[]>;
}

/** The draft that made each pick a pro (the first one he signed out of, a bonus on file), and every player ever picked. */
function draftRoutes(input: ClassInputs): { signedIn: Map<number, number>; picked: Set<number> } {
  const signedIn = new Map<number, number>();
  const picked = new Set<number>();
  for (const [y, picks] of input.drafts) for (const p of picks) {
    picked.add(p.id);
    if (p.signed && (!signedIn.has(p.id) || y < signedIn.get(p.id)!)) signedIn.set(p.id, y);
  }
  return { signedIn, picked };
}

/**
 * Pure: everyone first seen on a club's list in the class season who did not sign out of a draft, with his class.
 * A pick with no bonus on file (he signed this season, whichever draft named him) and a player passed over in this
 * summer's draft are this season's class. The rest signed outside this summer's draft (the January international
 * class, arrivals from overseas, last summer's undrafted players), so dynasty leagues drafted them beside the class
 * before.
 */
export function firstListed(input: ClassInputs): { id: number; classYear: number }[] {
  const { season } = input;
  const now = input.listed.get(season) ?? new Map<number, ListedPro>();
  const earlier = (id: number) => { for (const [y, l] of input.listed) if (y < season && l.has(id)) return true; return false; };
  const { signedIn, picked } = draftRoutes(input);
  const out: { id: number; classYear: number }[] = [];
  for (const p of now.values()) {
    if (signedIn.has(p.id) || earlier(p.id)) continue;
    if (p.debutYear != null && p.debutYear < season) continue;
    if (!picked.has(p.id) && p.draftYear != null && p.draftYear < season - 1) continue;
    out.push({ id: p.id, classYear: picked.has(p.id) || p.draftYear === season ? season : season - 1 });
  }
  return out;
}

/**
 * Pure: the MLBAM ids of each class the inputs can settle, keyed by class year. The class season gets its draft
 * picks and the players who signed after its draft; the season before gets the picks of its own draft who are first
 * listed now and everyone who signed between the two drafts.
 */
export function rookieClasses(input: ClassInputs): Map<number, number[]> {
  const { signedIn } = draftRoutes(input);
  const out = new Map<number, Set<number>>();
  const put = (year: number, id: number) => { const s = out.get(year) ?? new Set<number>(); s.add(id); out.set(year, s); };
  // A pick who signed belongs to that draft, whenever a list first shows him.
  for (const [id, y] of signedIn) put(y, id);
  // Everyone else first seen on a club's list this season, each with the class dynasty leagues drafted him in.
  for (const p of firstListed(input)) put(p.classYear, p.id);
  return new Map(Array.from(out, ([y, s]) => [y, Array.from(s).sort((a, b) => a - b)]));
}

/**
 * The lists and drafts a class year needs. A thin list for the class season is an error, never an empty class, and so
 * is a draft that cannot be read or last season's draft coming back empty: with a draft missing, its picks would look
 * never-drafted and be stamped with the wrong class, which is never changed afterwards.
 */
export async function readClassInputs(season: number, fetchJson = defaultFetch, log: (l: string) => void = () => {}): Promise<ClassInputs> {
  const listed = new Map<number, Map<number, ListedPro>>();
  const drafts = new Map<number, DraftPick[]>();
  const year = (v: unknown): number | null => { const n = Number(String(v ?? "").slice(0, 4)); return Number.isInteger(n) && n > 1900 ? n : null; };
  // The class season first, so a thin year stops the run before the other thirty requests.
  for (let y = season; y >= season - ROOKIE_LOOKBACK; y -= 1) {
    const l = new Map<number, ListedPro>();
    for (const { sportId } of MILB_LEVELS) {
      await sleep(PAUSE_MS);
      const people: any[] = (await fetchJson(`https://statsapi.mlb.com/api/v1/sports/${sportId}/players?season=${y}&fields=people,id,draftYear,mlbDebutDate`)).people ?? [];
      for (const p of people) { const id = Number(p?.id); if (id && !l.has(id)) l.set(id, { id, draftYear: year(p?.draftYear), debutYear: year(p?.mlbDebutDate) }); }
    }
    listed.set(y, l);
    if (y === season && l.size < FULL_SEASON_MIN) throw new ThinSeasonError(season, l.size);
    await sleep(PAUSE_MS);
    const rounds: any[] = (await fetchJson(`https://statsapi.mlb.com/api/v1/draft/${y}`)).drafts?.rounds ?? [];
    drafts.set(y, rounds.flatMap((r) => r?.picks ?? []).filter((p: any) => Number(p?.person?.id)).map((p: any) => ({ id: Number(p.person.id), signed: !!p?.signingBonus })));
    log(`${y}: ${l.size} listed, ${drafts.get(y)!.length} draft picks`);
  }
  // This season's draft may not have been held yet; last season's has.
  if (!drafts.get(season - 1)?.length) throw new Error(`the ${season - 1} draft came back empty; not trusted, nothing read`);
  return { season, listed, drafts };
}

export interface RookieSyncResult { season: number; classes: Record<string, number>; toStamp: number; toMove: number; applied: boolean; column: boolean }

/** One pass: work out the classes, stamp the rows that have none. */
export async function syncRookieClasses(opts: { season?: number; apply?: boolean; log?: (line: string) => void; fetchJson?: (url: string) => Promise<any> } = {}): Promise<RookieSyncResult> {
  const log = opts.log ?? ((l: string) => console.log(`[rookie-classes] ${l}`));
  const apply = !!opts.apply;
  // January to spring: this year's lists are thin, and last season's class is the one rookie drafts are drawing from.
  const { season, classes, before } = await forListedSeason(opts.season, async (s) => {
    const inputs = await readClassInputs(s, opts.fetchJson ?? defaultFetch, log);
    return { season: s, classes: rookieClasses(inputs), before: firstListed(inputs).filter((p) => p.classYear === s - 1).map((p) => ({ mlbam_id: String(p.id) })) };
  });
  // Only this season's class and the one before are written: older picks seen now are too few to be a class.
  const rows = Array.from(classes).filter(([y]) => y >= season - 1).flatMap(([y, ids]) => ids.map((id) => ({ mlbam_id: String(id), year: y })));
  const onFile = new Set((await db.select({ mlbamId: players.mlbamId }).from(players).where(sql`${players.sport} = 'baseball' and ${players.mlbamId} is not null`)).map((r) => String(r.mlbamId)));
  const known = rows.filter((r) => onFile.has(r.mlbam_id));
  const column = await columnExists(db as any, "players", ROOKIE_CLASS_COLUMN);
  const result: RookieSyncResult = { season, classes: Object.fromEntries(Array.from(classes, ([y, ids]) => [String(y), ids.length])), toStamp: known.length, toMove: 0, applied: apply && column, column };
  log(`classes: ${Array.from(classes).sort((a, b) => a[0] - b[0]).map(([y, ids]) => `${y} ${ids.length}`).join(", ")}; ${known.length} of the ${rows.length} in ${season - 1} and ${season} are on file${apply ? "" : " (dry run)"}`);
  if (!column) { log(`not written: players.${ROOKIE_CLASS_COLUMN} is not there yet (migration 0138)`); return result; }
  // The Nov 20 rule stamped a player who signed between the drafts with the season he was first listed. Those rows,
  // and only those, move to the class before; a second run finds none.
  const stale = (chunk: { mlbam_id: string }[]) => sql`p.mlbam_id in (select x.mlbam_id from json_to_recordset(${JSON.stringify(chunk)}::json) as x(mlbam_id text)) and p.sport = 'baseball' and p.${sql.raw(ROOKIE_CLASS_COLUMN)} = ${season}`;
  for (let i = 0; i < before.length; i += 500) {
    const r: any = await db.execute(sql`select count(*)::int as n from players p where ${stale(before.slice(i, i + 500))}`);
    result.toMove += Number((r.rows ?? r)[0]?.n ?? 0);
  }
  if (result.toMove) log(`${result.toMove} rows stamped ${season} signed before the ${season} draft: they belong to ${season - 1}${apply ? "" : " (dry run)"}`);
  if (!apply) return result;
  for (let i = 0; result.toMove && i < before.length; i += 500) {
    await db.execute(sql`update players p set ${sql.raw(ROOKIE_CLASS_COLUMN)} = ${season - 1} where ${stale(before.slice(i, i + 500))}`);
  }
  for (let i = 0; i < known.length; i += 500) {
    await db.execute(sql`update players p set ${sql.raw(ROOKIE_CLASS_COLUMN)} = v.year from (select * from json_to_recordset(${JSON.stringify(known.slice(i, i + 500))}::json) as x(mlbam_id text, year int)) v where p.mlbam_id = v.mlbam_id and p.sport = 'baseball' and p.${sql.raw(ROOKIE_CLASS_COLUMN)} is null`);
  }
  log(`applied; up to ${known.length} rows stamped (a row with a class already keeps it)${result.toMove ? `, ${result.toMove} moved to ${season - 1}` : ""}`);
  return result;
}
