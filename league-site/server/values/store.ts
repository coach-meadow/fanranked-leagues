/**
 * What the site remembers about player values (migration 0157): the source its host picked, their FanRanked key and the
 * last good answer of each kind. The key is encrypted with the site's TOKEN_ENCRYPTION_KEY and leaves this file only
 * for the request it signs: never to a log, never to a browser.
 */
import { sql } from "drizzle-orm";
import { decryptToken, encryptToken, isEncryptionEnabled } from "../../../server/crypto";
import { db } from "../../../server/db";
import type { ValueRow } from "../../../shared/hosted/valueSource";

export type ValueChoice = "none" | "fanranked" | "sheet";
export interface ValueSettings { source: ValueChoice; hasKey: boolean; problem: string | null }

export async function valueSettings(): Promise<ValueSettings> {
  const { rows } = await db.execute<ValueSettings & Record<string, unknown>>(sql`select source, api_key is not null as "hasKey", problem from league_site_value_settings`);
  return rows[0] ?? { source: "none", hasKey: false, problem: null };
}

/** Changes what is given and leaves the rest. */
export async function saveValueSettings(change: { source?: ValueChoice; apiKey?: string | null }): Promise<void> {
  // encryptToken hands the text back as it came when there is nothing to encrypt it with.
  if (change.apiKey != null && !isEncryptionEnabled()) throw new Error("Set TOKEN_ENCRYPTION_KEY before saving a key.");
  const key = change.apiKey == null ? null : encryptToken(change.apiKey);
  await db.execute(sql`
    insert into league_site_value_settings (source, api_key) values (${change.source ?? "none"}, ${key})
    on conflict (id) do update set
      source = coalesce(${change.source ?? null}, league_site_value_settings.source),
      api_key = ${change.apiKey === undefined ? sql`league_site_value_settings.api_key` : key},
      problem = null, updated_at = now()`);
}

export async function savedApiKey(): Promise<string | null> {
  const { rows } = await db.execute<{ k: string | null }>(sql`select api_key as k from league_site_value_settings`);
  return rows[0]?.k ? decryptToken(rows[0].k) : null;
}

/** Why the last refresh failed, for the host to read, or null once one works. */
export async function noteProblem(problem: string | null): Promise<void> {
  await db.execute(sql`update league_site_value_settings set problem = ${problem} where problem is distinct from ${problem}`);
}

export interface SavedValues { season: number; players: ValueRow[]; etag: string | null; checkedAt: number }

export async function savedValues(source: ValueChoice, asked: string): Promise<SavedValues | null> {
  const { rows } = await db.execute<{ season: number; players: [number, number, number | null][]; etag: string | null; at: string }>(sql`
    select season, players, etag, extract(epoch from checked_at) * 1000 as at from league_site_values where source = ${source} and asked = ${asked}`);
  const r = rows[0];
  return r ? { season: r.season, players: r.players.map(([mlbamId, rank, dollars]) => ({ mlbamId, rank, dollars })), etag: r.etag, checkedAt: Number(r.at) } : null;
}

export async function saveValues(source: ValueChoice, asked: string, v: { season: number; players: readonly ValueRow[]; etag: string | null }): Promise<void> {
  const players = JSON.stringify(v.players.map((p) => [p.mlbamId, p.rank, p.dollars]));
  await db.execute(sql`
    insert into league_site_values (source, asked, season, players, etag) values (${source}, ${asked}, ${v.season}, ${players}::jsonb, ${v.etag})
    on conflict (source, asked) do update set season = excluded.season, players = excluded.players, etag = excluded.etag, checked_at = now()`);
}

/** The saved answer was asked about again and had not changed. */
export async function stillGood(source: ValueChoice, asked: string): Promise<void> {
  await db.execute(sql`update league_site_values set checked_at = now() where source = ${source} and asked = ${asked}`);
}

/** Drops FanRanked answers nobody has asked for in two weeks: past seasons, and settings no league has any more. */
export async function forgetOldAnswers(): Promise<void> {
  await db.execute(sql`delete from league_site_values where source = 'fanranked' and checked_at < now() - interval '14 days'`);
}
