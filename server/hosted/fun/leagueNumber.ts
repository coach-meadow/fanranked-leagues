/**
 * Readable league numbers: every hosted league gets a
 * seven-digit number, YY + a five-digit counter that starts at 00001 each
 * year, so the first league created in 2026 is 2600001 and the next is
 * 2600002. URLs use it: /leagues/fun/2600001. The UUID still works
 * everywhere; the number is a friendlier alias.
 *
 * Stored in hosted_leagues.settings.leagueNumber (no DDL). Assignment
 * runs under an advisory lock and numbers any league still missing one in
 * creation order, so old leagues get numbers that respect their age.
 */
import { sql } from "drizzle-orm";
import type { HostedDb } from "../core/db";
import { bumpLeague } from "../leagueReadCache";

export const LEAGUE_NUMBER_RE = /^\d{7}$/;

export function leagueNumberOf(league: { settings: any } | null | undefined): number | null {
  const n = Number(league?.settings?.leagueNumber);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Pure: the number after `maxForYear` (null = none yet) for a given 4-digit year. */
export function nextLeagueNumber(year: number, maxForYear: number | null): number {
  const yy = year % 100;
  const base = yy * 100000;
  const seq = maxForYear != null && Math.floor(maxForYear / 100000) === yy ? (maxForYear % 100000) + 1 : 1;
  if (seq > 99999) throw new Error(`League numbers for ${year} are exhausted`);
  return base + seq;
}

// The league page calls ensureLeagueNumbers on every load, and its probe reads every league's settings.
// After a pass that found nothing to number, the next minute's calls skip the probe. League creation calls
// ensureLeagueNumbers directly, and the page runs it anyway when the league it loaded has no number.
const ENSURE_QUIET_MS = 60_000;
const ensureQuietUntil = new WeakMap<object, number>();

/** ensureLeagueNumbers, skipped for a minute after a pass that found every league numbered. */
export async function ensureLeagueNumbersThrottled(db: HostedDb): Promise<number> {
  const until = ensureQuietUntil.get(db as any) ?? 0;
  if (Date.now() < until) return 0;
  const n = await ensureLeagueNumbers(db);
  if (n === 0) ensureQuietUntil.set(db as any, Date.now() + ENSURE_QUIET_MS);
  return n;
}

/** Number every league that lacks one, oldest first. Idempotent; safe to call often. */
export async function ensureLeagueNumbers(db: HostedDb): Promise<number> {
  const pending: any = await (db as any).execute(sql`
    select id, extract(year from created_at)::int as yr
    from hosted_leagues
    where (settings->>'leagueNumber') is null
    order by created_at asc, id asc`);
  const rows: { id: string; yr: number }[] = pending.rows ?? pending;
  if (rows.length === 0) return 0;
  let assigned = 0;
  const numbered: string[] = [];
  await (db as any).transaction(async (tx: any) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hosted_league_number'))`);
    const maxByYear = new Map<number, number | null>();
    for (const r of rows) {
      const yy = r.yr % 100;
      if (!maxByYear.has(yy)) {
        const m: any = await tx.execute(sql`
          select max((settings->>'leagueNumber')::int) as m from hosted_leagues
          where (settings->>'leagueNumber') ~ '^[0-9]+$'
            and (settings->>'leagueNumber')::int between ${yy * 100000} and ${yy * 100000 + 99999}`);
        const v = (m.rows ?? m)[0]?.m;
        maxByYear.set(yy, v == null ? null : Number(v));
      }
      const n = nextLeagueNumber(r.yr, maxByYear.get(yy) ?? null);
      // Only fill if still empty (another writer may have raced before the lock).
      const upd: any = await tx.execute(sql`
        update hosted_leagues set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('leagueNumber', ${n}::int)
        where id = ${r.id} and (settings->>'leagueNumber') is null`);
      if ((upd.rowCount ?? upd.count ?? 1) > 0) { maxByYear.set(yy, n); assigned++; numbered.push(r.id); }
    }
  });
  // A read path can number a league (the list, the league page): no write request bumps it.
  for (const id of numbered) bumpLeague(id);
  return assigned;
}

// Every hosted request resolves its league number, and the acting-team
// middleware resolves it a second time. A number, once assigned, names the same league, so a hit is
// remembered for a minute per database handle. Misses are never remembered, so a new league resolves at once.
const NUMBER_TTL_MS = 60_000;
const NUMBER_CACHE_MAX = 5_000;
const numberCache = new WeakMap<object, Map<string, { id: string; at: number }>>();
/** Forget remembered league numbers (tests, or after a league is deleted). */
export function resetLeagueIdCache(db?: HostedDb) { if (db) numberCache.delete(db as any); }

/** The league a draft belongs to (football playoff spec SC1: a draft write bumps only its league's cache). Throws when unknown. */
export async function leagueIdOfDraft(db: HostedDb, draftId: string): Promise<string> {
  const s = String(draftId ?? "").trim();
  if (!UUID_RE.test(s)) throw new Error(`not a draft id: ${s}`);
  const r: any = await (db as any).execute(sql`select league_id from hosted_drafts where id = ${s}::uuid limit 1`);
  const row = (r.rows ?? r)[0];
  if (!row?.league_id) throw new Error(`no draft ${s}`);
  return String(row.league_id);
}

/** Accept a UUID or a seven-digit league number; return the UUID (or the input untouched). */
export async function resolveLeagueId(db: HostedDb, idOrNumber: string): Promise<string> {
  const s = String(idOrNumber ?? "").trim();
  if (LEAGUE_NUMBER_RE.test(s)) {
    return cachedLookup(db, s, () => (db as any).execute(sql`select id from hosted_leagues where (settings->>'leagueNumber') = ${s} limit 1`));
  }
  // A sample league's slug: /leagues/sample/dynasty reads the same routes as its number.
  // A league UUID that starts with a letter also fits the slug pattern, and used to cost a sample lookup
  // on every request. No slug is UUID shaped, so a UUID skips it.
  // Cached like a number: a sample request resolved its slug twice, once in
  // sampleGate and once for the membership.
  if (SAMPLE_SLUG_RE.test(s) && !UUID_RE.test(s)) {
    return cachedLookup(db, `slug:${s}`, () => (db as any).execute(sql`select id from hosted_leagues where visibility = 'sample' and (settings->'sample'->>'slug') = ${s} limit 1`), s);
  }
  return s;
}

/** A number's or slug's league id, kept a minute per database. A miss is never kept, so a new league resolves at once. */
async function cachedLookup(db: HostedDb, key: string, query: () => Promise<any>, input: string = key): Promise<string> {
  const cache = numberCache.get(db as any);
  const hit = cache?.get(key);
  if (hit && Date.now() - hit.at < NUMBER_TTL_MS) return hit.id;
  const r: any = await query();
  const row = (r.rows ?? r)[0];
  if (row?.id) {
    const m = cache ?? new Map<string, { id: string; at: number }>();
    if (m.size >= NUMBER_CACHE_MAX) m.clear();
    m.set(key, { id: String(row.id), at: Date.now() });
    if (!cache) numberCache.set(db as any, m);
  }
  return row?.id ?? input;
}
const SAMPLE_SLUG_RE = /^[a-z][a-z0-9-]{1,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
