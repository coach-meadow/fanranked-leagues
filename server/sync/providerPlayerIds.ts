/**
 * Provider player-id memo for league syncs (migration 0072).
 *
 * Every provider hands us a stable player id (ESPN athlete id, Yahoo
 * player id, Fantrax id, CBS id) next to the name, and every sync threw it
 * away and matched by name again. A name that stops matching (a provider
 * switches to a nickname, an accent changes, the pool renames a row) turns
 * a rostered player into a free agent on the league's boards.
 *
 * The memo is a (provider, sport, provider id) -> player id table that the
 * sync reads before matching and consults ONLY when the name match comes
 * back empty, so a working name match is never overridden, and writes back
 * after the rebuild with what the name matcher decided, so the freshest
 * name match always wins. Ids the provider invents from a name ("Name|TEAM"
 * scrape fallbacks) are never learned.
 *
 * Runs without the table: load returns an empty memo and flush is a no-op
 * with one warning per process.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { providerPlayerIds } from "@shared/schema";
import type { ProviderPlayerMatcher } from "../fantrax/playerMapping";
import { chunk } from "../lib/chunk";
import { stampedRead, type StampedRead } from "../lib/stampedRead";

type MatchedPlayer = NonNullable<ReturnType<ProviderPlayerMatcher>>;

export interface LearnedProviderId {
  providerPlayerId: string;
  playerId: string;
}

export interface ProviderIdMemo {
  readonly provider: string;
  readonly sport: string;
  /** Known player for a provider id, or null. Counts a rescue. */
  rescue(providerPlayerId: string | null | undefined): MatchedPlayer | null;
  /** Record a name match for later rescues (no-op without an id). */
  learn(providerPlayerId: string | null | undefined, playerId: string | null | undefined): void;
  /** Name match first, memo second; learns from every name match. */
  wrap(match: ProviderPlayerMatcher): ProviderPlayerMatcher;
  /** Persist what was learned. Never throws. */
  flush(): Promise<{ learned: number; persisted: boolean }>;
  /** Entries loaded from the table. */
  readonly size: number;
  /** Rows the memo rescued this sync. */
  readonly rescued: number;
}

/** A provider id worth remembering: non-empty and not a scrape fallback. */
export function isLearnableProviderId(id: string | null | undefined): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 100 && !id.includes("|");
}

export interface ProviderIdMemoOptions {
  /**
   * The ids and names come from a member's browser (a relayed draft room), not from the host. Every league on the
   * provider shares the table, so such a read only fills an id nobody has saved yet: it never re-points a saved id,
   * and within one memo the first match of an id stands.
   */
  fillOnly?: boolean;
}

/**
 * Build a memo over `known` (loaded rows). `persist` receives the learned
 * pairs on flush; tests pass a fake, production passes the upsert.
 */
export function createProviderIdMemo(
  provider: string,
  sport: string,
  known: Map<string, string>,
  persist: (rows: LearnedProviderId[]) => Promise<void>,
  opts: ProviderIdMemoOptions = {},
): ProviderIdMemo {
  const learned = new Map<string, string>();
  let rescued = 0;
  const memo: ProviderIdMemo = {
    provider,
    sport,
    get size() {
      return known.size;
    },
    get rescued() {
      return rescued;
    },
    rescue(providerPlayerId) {
      if (!isLearnableProviderId(providerPlayerId)) return null;
      const id = learned.get(providerPlayerId) ?? known.get(providerPlayerId);
      if (!id) return null;
      rescued++;
      return { id } as MatchedPlayer;
    },
    learn(providerPlayerId, playerId) {
      if (!isLearnableProviderId(providerPlayerId) || !playerId) return;
      if (known.get(providerPlayerId) === playerId) return;
      if (opts.fillOnly && (known.has(providerPlayerId) || learned.has(providerPlayerId))) return;
      learned.set(providerPlayerId, playerId);
    },
    wrap(match) {
      return (playerName, hints, providerPlayerId) => {
        const byName = match(playerName, hints, providerPlayerId);
        if (byName) {
          memo.learn(providerPlayerId, byName.id);
          return byName;
        }
        return memo.rescue(providerPlayerId);
      };
    },
    async flush() {
      const rows = Array.from(learned, ([providerPlayerId, playerId]) => ({ providerPlayerId, playerId }));
      if (rows.length === 0) return { learned: 0, persisted: true };
      try {
        await persist(rows);
        for (const r of rows) known.set(r.providerPlayerId, r.playerId);
        learned.clear();
        return { learned: rows.length, persisted: true };
      } catch (err) {
        console.warn(`[provider-ids] ${provider}/${sport}: could not persist ${rows.length} learned id(s):`, err);
        return { learned: rows.length, persisted: false };
      }
    },
  };
  return memo;
}

/** An empty memo that never persists (tests, and providers without ids). */
export function emptyProviderIdMemo(provider: string, sport: string): ProviderIdMemo {
  return createProviderIdMemo(provider, sport, new Map(), async () => {});
}

let tableMissingWarned = false;
const isTableMissing = (err: unknown) =>
  String((err as any)?.code) === "42P01" || /relation "provider_player_ids" does not exist/i.test(String((err as any)?.message ?? err));

/** Saved rows are read again after this long even when their stamp reads the same. */
const KNOWN_IDS_MAX_AGE_MS = 10 * 60 * 1000;
const sharedKnownIds = new Map<string, StampedRead<ReadonlyMap<string, string>>>();

/**
 * One provider + sport's saved rows, as provider id -> player id. Every league on a provider reads the same rows, so
 * a run of syncs shares one download until the rows change (see stampedRead). The stamp is the row count and the
 * newest last_seen: every save sets last_seen to now (the upsert in loadProviderIdMemo), and a deleted player takes
 * his rows with him.
 */
function knownProviderIds(provider: string, sport: string): Promise<ReadonlyMap<string, string>> {
  const key = `${provider}|${sport}`;
  let shared = sharedKnownIds.get(key);
  if (!shared) {
    const scope = sql`${providerPlayerIds.provider} = ${provider} and ${providerPlayerIds.sport} = ${sport}`;
    shared = stampedRead({
      stamp: async () => {
        const [row] = await db
          .select({ n: sql<string>`count(*)`, newest: sql<string | null>`max(${providerPlayerIds.lastSeen})::text` })
          .from(providerPlayerIds)
          .where(scope);
        return `${row?.n ?? 0}|${row?.newest ?? ""}`;
      },
      load: async () => {
        const rows = await db
          .select({ providerPlayerId: providerPlayerIds.providerPlayerId, playerId: providerPlayerIds.playerId })
          .from(providerPlayerIds)
          .where(scope);
        return new Map(rows.map((r) => [r.providerPlayerId, r.playerId]));
      },
      maxAgeMs: KNOWN_IDS_MAX_AGE_MS,
    });
    sharedKnownIds.set(key, shared);
  }
  return shared.read();
}

/**
 * The player each of these provider ids is known to be (provider id -> player id), for a read that holds a host's id
 * without a link: a stored move whose host sent no name. Only the asked ids are read. Empty when the table is not
 * applied yet; any other failure throws.
 */
export async function knownPlayersForProviderIds(provider: string, sport: string, ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  const list = Array.from(new Set(ids.filter(isLearnableProviderId)));
  if (!list.length) return new Map();
  try {
    const rows = await db
      .select({ providerPlayerId: providerPlayerIds.providerPlayerId, playerId: providerPlayerIds.playerId })
      .from(providerPlayerIds)
      .where(and(eq(providerPlayerIds.provider, provider), eq(providerPlayerIds.sport, sport), inArray(providerPlayerIds.providerPlayerId, list)));
    return new Map(rows.map((r) => [r.providerPlayerId, r.playerId]));
  } catch (err) {
    if (isTableMissing(err)) return new Map();
    throw err;
  }
}

/**
 * The other way round: each host's ids known to be this player (provider -> ids), for a stored row with the host's id
 * and no link of ours (a draft_results pick, an imported move FanRanked could not place). One indexed read
 * (provider_player_ids_player_idx). Empty when the table is not applied yet; any other failure throws.
 */
export async function providerIdsOfPlayer(playerId: string, sport = "baseball"): Promise<Map<string, string[]>> {
  try {
    const rows = await db
      .select({ provider: providerPlayerIds.provider, providerPlayerId: providerPlayerIds.providerPlayerId })
      .from(providerPlayerIds)
      .where(and(eq(providerPlayerIds.playerId, playerId), eq(providerPlayerIds.sport, sport)));
    const out = new Map<string, string[]>();
    for (const r of rows) out.set(r.provider, [...(out.get(r.provider) ?? []), r.providerPlayerId]);
    return out;
  } catch (err) {
    if (isTableMissing(err)) return new Map();
    throw err;
  }
}

/** Load the memo for one provider + sport from the table (empty when the
 *  table is not applied yet, or on any read failure). A `fillOnly` memo saves only ids the table does not hold. */
export async function loadProviderIdMemo(provider: string, sport: string, opts: ProviderIdMemoOptions = {}): Promise<ProviderIdMemo> {
  let known: Map<string, string>;
  try {
    // The memo's own copy: a flush writes what it learned into `known`, and the shared rows must stay as loaded.
    known = new Map(await knownProviderIds(provider, sport));
  } catch (err) {
    if (isTableMissing(err)) {
      if (!tableMissingWarned) {
        tableMissingWarned = true;
        console.warn("[provider-ids] provider_player_ids is not applied yet (migration 0072); syncing without the id memo");
      }
      return emptyProviderIdMemo(provider, sport);
    }
    console.warn(`[provider-ids] ${provider}/${sport}: load failed, syncing without the id memo:`, err);
    return emptyProviderIdMemo(provider, sport);
  }
  return createProviderIdMemo(provider, sport, known, async (rows) => {
    if (tableMissingWarned) return;
    for (const slice of chunk(rows, 500)) {
      const insert = db
        .insert(providerPlayerIds)
        .values(slice.map((r) => ({ provider, sport, providerPlayerId: r.providerPlayerId, playerId: r.playerId })));
      if (opts.fillOnly) {
        await insert.onConflictDoNothing({ target: [providerPlayerIds.provider, providerPlayerIds.sport, providerPlayerIds.providerPlayerId] });
        continue;
      }
      await insert
        .onConflictDoUpdate({
          target: [providerPlayerIds.provider, providerPlayerIds.sport, providerPlayerIds.providerPlayerId],
          set: {
            playerId: sql`excluded.player_id`,
            lastSeen: sql`now()`,
            confirmedCount: sql`${providerPlayerIds.confirmedCount} + 1`,
          },
        });
    }
  }, opts);
}
