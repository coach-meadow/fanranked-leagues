import {
  type Player, type Position, type PlayerWithRankings, type RankingMode, players as playersTable,
  rankingSources as rankingSourcesTable, rankingEntries as rankingEntriesTable, playerRatings, rankingPublishSnapshots,
  isSourceStale,
} from "@shared/schema";
import { db } from "../db";
import { eq, and, inArray, desc, sql } from "drizzle-orm";
import { calculateDecimalAge } from "./utils";
import { winsorizedAverage, medianOf, consensusRanks, redraftListsNeeded, positionListsNeeded, derivePositionList, positionBoardLists, chargedForMissingLists, twoWayDynastyVoice, CONSENSUS_RULE_VERSION } from "./consensusMath";
import { withinCutoff, type SnapshotRank } from "../lib/publishSnapshots";
import { staffConsensusSource } from "@shared/constants/staffBoards";
import { createHash } from "crypto";
import { cacheGet, cacheSet, CACHE_KEYS, customConsensusPoolCache, rankingInvalidationCount } from "../cache";
import { poolSnapshots, jsonCodec, type SnapshotCodec } from "../lib/poolSnapshots";
import { sportForMode } from "@shared/constants/sports";
import { isRankingMode, positionOfBoardMode } from "@shared/constants/rankingModes";

// ── Stamp-gated caching ─────────────────────────────────────────────────────
// Supabase bills egress, and the pool builds below re-download several whole
// tables (~5 MB per build). The data only changes when a scraper lands or an
// admin edits, so an expired cache entry is revalidated with a one-row change
// stamp first and re-downloaded only when the stamp moved. Two keys per pool:
// the data (kept POOL_TTL_MS for reuse) and a short-lived ":fresh" marker
// recording that the stamp was checked recently. Explicit invalidation
// (invalidateRankingCaches*) deletes both, so it still forces a rebuild.
// Shared boards are also saved to pool_snapshots, so the first read after a
// deploy reuses the last build when its stamp still matches instead of
// re-downloading (server/lib/poolSnapshots.ts).

/** How long a stamp check is trusted before the next read re-checks. */
const STAMP_VERIFY_TTL_MS = 5 * 60 * 1000;
/** Hard lifetime of a built pool. isSourceStale() reads the clock, so this
 *  also caps how long a time-driven staleness transition can go unreflected
 *  (the windows themselves are 14-180 days; hours of drift are immaterial). */
const POOL_TTL_MS = 6 * 60 * 60 * 1000;
/** Shared boards (the ones saved to pool_snapshots) live a day: a matching
 *  stamp already proves they are current, and the same 24 h cap applies to
 *  their snapshots (SNAPSHOT_MAX_AGE_MS). Per-user combos keep POOL_TTL_MS. */
const SHARED_POOL_TTL_MS = 24 * 60 * 60 * 1000;

const stampPart = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? ""));

/**
 * Change stamps of every pool input, read in three small grouped queries.
 * Entry counts catch deletions, max(updated_at) catches upserts (scrapers
 * delete+reinsert their slice, so a landed scrape always moves it),
 * sum(total_votes) catches votes on existing rating rows (their updated_at is
 * not bumped), and the sources columns catch content-change bumps,
 * (de)activations, and the staleness display input.
 * ranking_sources.last_updated is deliberately NOT included: it bumps on every
 * scrape even when content is unchanged, which would defeat reuse.
 * Entries and players are grouped (by mode, by sport) so one read stamps every
 * board, the penalty data and each shared input download below.
 */
export interface InputStamps {
  /** Per mode: count(*) and max(updated_at), raw as the driver returns them. */
  entries: Map<string, { n: number; t: unknown }>;
  /** Per sport: "count|max(updated_at)". */
  players: Map<string, string>;
  /** "count|sum(total_votes)|max(updated_at)" over RATING_MODES. */
  ratings: string;
  /** "active count|max(last_changed_at)|max(published_at)". A publish moves it: the staff board's published ranks are a pool input. */
  sources: string;
}

async function readInputStamps(reader: PoolReader): Promise<InputStamps> {
  const ratingModesIn = sql.join(RATING_MODES.map((m) => sql`${m}`), sql`, `);
  const [entryRows, playerRows, other] = await Promise.all([
    reader.execute<Record<string, unknown>>(sql`select mode, count(*) as n, max(updated_at) as t from ranking_entries group by mode`),
    reader.execute<Record<string, unknown>>(sql`select sport, count(*) as n, max(updated_at) as t from players group by sport`),
    reader.execute<Record<string, unknown>>(sql`
      select
        (select count(*) from player_ratings where mode in (${ratingModesIn})) as pr_n,
        (select sum(total_votes) from player_ratings where mode in (${ratingModesIn})) as pr_v,
        (select max(updated_at) from player_ratings where mode in (${ratingModesIn})) as pr_t,
        (select count(*) from ranking_sources where is_active = true) as s_n,
        (select max(last_changed_at) from ranking_sources) as s_c,
        (select max(published_at) from ranking_sources) as ps_t
    `),
  ]);
  const row = other.rows[0];
  return {
    entries: new Map(entryRows.rows.map((r) => [String(r.mode), { n: Number(r.n), t: r.t }])),
    players: new Map(playerRows.rows.map((r) => [String(r.sport), `${stampPart(r.n)}|${stampPart(r.t)}`])),
    ratings: ["pr_n", "pr_v", "pr_t"].map((k) => stampPart(row[k])).join("|"),
    sources: ["s_n", "s_c", "ps_t"].map((k) => stampPart(row[k])).join("|"),
  };
}

/** One stamp read in flight at a time on the shared connection: a burst of
 *  board checks (a deploy, a crawler) shares it. */
let inflightStamps: Promise<InputStamps> | null = null;
export function sharedInputStamps(): Promise<InputStamps> {
  inflightStamps ??= readInputStamps(db).finally(() => { inflightStamps = null; });
  return inflightStamps;
}

const timeOf = (v: unknown): number => (v instanceof Date ? v.getTime() : v == null ? -Infinity : new Date(String(v)).getTime());

/** "count|max(updated_at)" over these entry modes (all modes when omitted),
 *  the same string a single filtered count/max query returns. */
export function entriesStamp(stamps: InputStamps, modes?: readonly string[]): string {
  let n = 0;
  let t: unknown = null;
  for (const [mode, s] of stamps.entries) {
    if (modes && !modes.includes(mode)) continue;
    n += s.n;
    if (s.t != null && (t == null || timeOf(s.t) > timeOf(t))) t = s.t;
  }
  return `${n}|${stampPart(t)}`;
}

/** A board's stamp: its entry modes, the ratings, its sport's players and the
 *  sources, in the order (and format) the pool snapshots were saved with, then
 *  the consensus rule version, so a rule change rebuilds every saved board. */
function poolStamp(stamps: InputStamps, entryModes: readonly string[], sport: string): string {
  return [entriesStamp(stamps, entryModes), stamps.ratings, stamps.players.get(sport) ?? "0|", stamps.sources, `r${CONSENSUS_RULE_VERSION}`].join("|");
}

/**
 * The handle a consensus pool is read through: the shared connection (`db`), or a caller's own handle (an open
 * transaction, a replay or test database) that answers the same select/execute calls.
 */
export type PoolReader = Pick<typeof db, "select" | "execute">;

/** Only these three rating modes are read by the pool build (seasonLong /
 *  dynasty maps for every player, football_dynasty for the football boards). */
const RATING_MODES = ["season_long", "dynasty", "football_dynasty"] as const;

interface Stamped<T> {
  stamp: string;
  data: T;
}

/** Where a stamp-verified entry lives: the default store, or a bounded one. */
interface StampStore {
  get<V>(key: string): V | undefined;
  set(key: string, value: unknown, ttlMs: number): void;
}
const defaultStampStore: StampStore = { get: cacheGet, set: cacheSet };
/** Pro custom-consensus pools: their own LRU (server/cache.ts) so many combos can't crowd the default store. */
const customPoolStampStore: StampStore = {
  get: <V>(key: string) => customConsensusPoolCache.get(key) as V | undefined,
  set: (key, value, ttlMs) => customConsensusPoolCache.set(key, value, ttlMs),
};

/** In-flight verify-or-build per cache key: concurrent misses (crawler bursts
 *  hit several SSR callers at once) share one stamp check and one build. */
const inflightStamped = new Map<string, Promise<unknown>>();

/**
 * Two-tier cached read: serve `key` while its ":fresh" marker lives; after
 * that, re-check `getStamp()` (one cheap row) and only run `build()` (the
 * full-table downloads) when the stamp moved or the data itself expired.
 */
export function getStampVerified<T>(
  key: string,
  getStamp: () => Promise<string>,
  build: () => Promise<T>,
  /** Save builds to pool_snapshots and warm-start from them after a restart
   *  (server/lib/poolSnapshots.ts). Omit for per-user pools. */
  snapshotCodec?: SnapshotCodec<T>,
  store: StampStore = defaultStampStore,
): Promise<T> {
  const freshKey = `${key}:fresh`;
  const cached = store.get<Stamped<T>>(key);
  if (cached && store.get(freshKey)) return Promise.resolve(cached.data);

  const running = inflightStamped.get(key);
  if (running) return running as Promise<T>;

  const promise = (async () => {
    const stamp = await getStamp();
    const prev = store.get<Stamped<T>>(key);
    if (prev && prev.stamp === stamp) {
      store.set(freshKey, true, STAMP_VERIFY_TTL_MS);
      return prev.data;
    }
    const ttl = snapshotCodec ? SHARED_POOL_TTL_MS : POOL_TTL_MS;
    if (!prev && snapshotCodec) {
      const saved = await poolSnapshots.read(key, stamp, snapshotCodec);
      if (saved) {
        store.set(key, { stamp, data: saved }, ttl);
        store.set(freshKey, true, STAMP_VERIFY_TTL_MS);
        return saved;
      }
    }
    const generation = poolSnapshots.currentGeneration;
    const data = await build();
    store.set(key, { stamp, data }, ttl);
    store.set(freshKey, true, STAMP_VERIFY_TTL_MS);
    if (snapshotCodec) void poolSnapshots.write(key, stamp, data, snapshotCodec, generation);
    return data;
  })().finally(() => inflightStamped.delete(key));
  inflightStamped.set(key, promise);
  return promise;
}

export function getPlayersWithRankings(
  mode: RankingMode,
  opts?: {
    /** Pro custom consensus: restrict the pool to these source ids. The full
     *  pipeline (staleness, penalties, winsorized mean, ordinal ranks) then
     *  runs against just the chosen sources. */
    sourceIds?: string[];
    /** A staff board the member added to a custom consensus (staffConsensusBoard): its published ranks vote like
     *  any chosen source's. Ignored without sourceIds. */
    staffBoard?: StaffConsensusBoard;
    /** The member's own boards they added to a custom consensus. The route checks they are the caller's; here they
     *  simply vote. Ignored without sourceIds. */
    ownBoardIds?: string[];
    /** Read the tables through this handle (the db a hosted engine was given) instead of the shared connection.
     *  Replay O5: createDraftForLeague's Long Ball and Playoff Draft boards read its own db. */
    db?: PoolReader;
  },
): Promise<PlayerWithRankings[]> {
  // Each mode builds and caches a full pool (and a pool snapshot); an unknown
  // one from bad input must never mint a new cache entry. Routes 400 first.
  if (!isRankingMode(mode)) return Promise.reject(new Error(`getPlayersWithRankings: unknown ranking mode "${String(mode)}"`));
  const customIds = opts?.sourceIds?.length ? Array.from(new Set(opts.sourceIds)).sort() : null;
  // Custom combos live in their own bounded store (customConsensusPoolCache)
  // under the same "players:rankings:<mode>:custom:" key shape, so both
  // ranking invalidators clear them alongside the default pools.
  const staff = customIds ? opts?.staffBoard : undefined;
  const own = customIds ? Array.from(new Set(opts?.ownBoardIds ?? [])).filter((id) => customIds.includes(id)).sort() : [];
  // The staff board's published version is in the key, so a publish builds a fresh combo. Own boards are in it too:
  // the same ids from someone who does not own a board leave that board out, so the two combos differ.
  const customKey = customIds && [
    ...customIds,
    ...(staff ? [`staff:${staff.sourceId}:${staff.version}`] : []),
    ...own.map((id) => `own:${id}`),
  ].join(",");
  const cacheKey = customKey
    ? `${CACHE_KEYS.playersWithRankings(mode)}:custom:${createHash("md5").update(customKey).digest("hex")}`
    : CACHE_KEYS.playersWithRankings(mode);
  const build = (inputs: PoolInputs) => {
    const withStaff = staff ? withStaffBoard(inputs, mode, staff) : inputs;
    const withOwn = own.length ? withOwnBoards(withStaff, own) : withStaff;
    // A position board adds the overall lists cut to the position.
    return buildPlayersWithRankings(mode, customIds, withPositionLists(withOwn, mode));
  };
  // A custom combo reads the same tables as its mode's default pool, so the
  // same stamp revalidates it.
  const sport = sportForMode(mode);
  const entryModes = poolEntryModes(mode);
  const store = customIds ? customPoolStampStore : defaultStampStore;
  if (opts?.db && opts.db !== db) {
    const reader = opts.db;
    return poolThrough(cacheKey, store, async () => poolStamp(await readInputStamps(reader), entryModes, sport),
      async () => build(await readPoolInputs(reader, entryModes, sport)));
  }
  // The stamp read is kept for the build, so the shared downloads it picks are
  // the ones the stamp describes.
  let stamps: InputStamps;
  return getStampVerified(
    cacheKey,
    async () => {
      stamps = await sharedInputStamps();
      return poolStamp(stamps, entryModes, sport);
    },
    async () => build(await sharedPoolInputs(stamps, entryModes, sport)),
    // Per-user combos stay memory-only; the shared boards warm-start.
    customIds ? undefined : jsonCodec,
    store,
  );
}

/**
 * The entry modes a board reads: the payload carries season_long + dynasty +
 * prospects consensus for every player plus the requested mode (the per-player
 * loop in buildPlayersWithRankings reads only those four buckets, incl.
 * sourceCount).
 */
function poolEntryModes(mode: RankingMode): string[] {
  return Array.from(new Set(["season_long", "dynasty", "prospects", mode]));
}

/**
 * A pool read through a caller's own handle. Its tables decide: the shared cache serves it only when the handle's
 * change stamp matches the cached build (a transaction on the shared database sees the same tables, so it hits);
 * otherwise the pool is built from the handle and kept out of the shared cache, the shared input downloads and
 * pool_snapshots, so another database's rows can never serve a shared read.
 */
async function poolThrough(
  key: string,
  store: StampStore,
  getStamp: () => Promise<string>,
  build: () => Promise<PlayerWithRankings[]>,
): Promise<PlayerWithRankings[]> {
  const stamp = await getStamp();
  const cached = store.get<Stamped<PlayerWithRankings[]>>(key);
  if (cached && cached.stamp === stamp) return cached.data;
  return build();
}

// ── Pool inputs ─────────────────────────────────────────────────────────────
// Every board (every Pro custom combo too, and the penalty data) reads the same
// four tables, so each input is downloaded once per stamp change and shared:
// the players of a sport, the entries of one mode, the active sources and the
// ratings. Only the columns the build reads are selected. Each download is
// saved with the stamp it was read under, so a board whose stamp moved only
// re-downloads the inputs that changed. Ranking invalidations drop the inputs
// a write may have touched (server/cache.ts).

const poolPlayerColumns = {
  id: playersTable.id,
  sport: playersTable.sport,
  name: playersTable.name,
  team: playersTable.team,
  positions: playersTable.positions,
  birthDate: playersTable.birthDate,
  age: playersTable.age,
  isProspect: playersTable.isProspect,
  prospectEta: playersTable.prospectEta,
  mlbamId: playersTable.mlbamId,
  fangraphsId: playersTable.fangraphsId,
  fangraphsSlug: playersTable.fangraphsSlug,
  savantId: playersTable.savantId,
  imageUrl: playersTable.imageUrl,
  // Where he plays (MLB, an affiliate level, NCAA, HS, NPB, KBO, CPBL): league screens sort amateurs and overseas pros with the minors.
  level: playersTable.level,
  rosterSource: playersTable.rosterSource,
  // His school or overseas club, for the team pill of a player no MLB club holds (clubLabel in shared/baseball/playerLevels.ts).
  affiliation: playersTable.affiliation,
};
const poolEntryColumns = {
  sourceId: rankingEntriesTable.sourceId,
  playerId: rankingEntriesTable.playerId,
  mode: rankingEntriesTable.mode,
  rank: rankingEntriesTable.rank,
  scrapedPlayerName: rankingEntriesTable.scrapedPlayerName,
};
const poolSourceColumns = {
  id: rankingSourcesTable.id,
  // The name and config say which overall list a published position list stands in for (withPositionLists).
  name: rankingSourcesTable.name,
  scraperConfig: rankingSourcesTable.scraperConfig,
  modesSupported: rankingSourcesTable.modesSupported,
  lastChangedAt: rankingSourcesTable.lastChangedAt,
  excludeFromConsensus: rankingSourcesTable.excludeFromConsensus,
  isDraft: rankingSourcesTable.isDraft,
  // Which source is the staff dynasty board, and what of it is published (staffDynastyBoard).
  url: rankingSourcesTable.url,
  scraperType: rankingSourcesTable.scraperType,
  isActive: rankingSourcesTable.isActive,
  isArchived: rankingSourcesTable.isArchived,
  publishedRankLimit: rankingSourcesTable.publishedRankLimit,
};
const poolRatingColumns = {
  playerId: playerRatings.playerId,
  mode: playerRatings.mode,
  rating: playerRatings.rating,
};

type PoolPlayerRow = Pick<typeof playersTable.$inferSelect, keyof typeof poolPlayerColumns>;
type PoolEntryRow = Pick<typeof rankingEntriesTable.$inferSelect, keyof typeof poolEntryColumns>;
/** Only the staff board lookup reads these, so a hand-built source row (tests, a replay) may leave them out. */
type StaffLookupColumn = "url" | "scraperType" | "isActive" | "isArchived" | "publishedRankLimit";
type PoolSourceRow = Pick<typeof rankingSourcesTable.$inferSelect, Exclude<keyof typeof poolSourceColumns, StaffLookupColumn>> &
  Partial<Pick<typeof rankingSourcesTable.$inferSelect, StaffLookupColumn>>;
type PoolRatingRow = Pick<typeof playerRatings.$inferSelect, keyof typeof poolRatingColumns>;

/** What one board build reads. The arrays are shared: the build never mutates them. */
export interface PoolInputs {
  /** The sport's non-retired players, in table order. */
  players: readonly PoolPlayerRow[];
  /** Entries, as one list per entry mode (or one list over them all). */
  entries: readonly (readonly PoolEntryRow[])[];
  sources: readonly PoolSourceRow[];
  ratings: readonly PoolRatingRow[];
  /** The staff dynasty board's published list (null: none live, or never published). Absent = not read. */
  staffBoard?: PublishedStaffBoard | null;
}

/** The staff dynasty board as readers see it: its latest publish snapshot within the publish cutoff, never the editor's live order. */
export interface PublishedStaffBoard {
  sourceId: string;
  publishedAt: Date | string;
  ranks: readonly { playerId: string; rank: number }[];
}

/** The staff dynasty board's published list, read through `reader`; null when the board is not live or was never published. */
async function loadStaffDynastyBoard(reader: PoolReader, sources: readonly PoolSourceRow[]): Promise<PublishedStaffBoard | null> {
  const src = staffConsensusSource(sources, "dynasty");
  if (!src || src.isArchived) return null;
  const [snap] = await reader
    .select({ publishedAt: rankingPublishSnapshots.publishedAt, ranks: rankingPublishSnapshots.ranks })
    .from(rankingPublishSnapshots)
    .where(eq(rankingPublishSnapshots.sourceId, src.id))
    .orderBy(desc(rankingPublishSnapshots.publishedAt))
    .limit(1);
  if (!snap) return null;
  const ranks = withinCutoff(snap.ranks as SnapshotRank[], src.publishedRankLimit).map((r) => ({ playerId: r.playerId, rank: r.rank }));
  return { sourceId: src.id, publishedAt: snap.publishedAt, ranks };
}

const loadPlayers = (reader: PoolReader, sport: string): Promise<PoolPlayerRow[]> =>
  reader.select(poolPlayerColumns).from(playersTable).where(and(eq(playersTable.sport, sport), eq(playersTable.retired, false)));
const loadEntries = (reader: PoolReader, modes: readonly string[]): Promise<PoolEntryRow[]> =>
  reader.select(poolEntryColumns).from(rankingEntriesTable).where(inArray(rankingEntriesTable.mode, [...modes]));
const loadSources = (reader: PoolReader): Promise<PoolSourceRow[]> =>
  reader.select(poolSourceColumns).from(rankingSourcesTable).where(eq(rankingSourcesTable.isActive, true));
// RATING_MODES is shared with the stamp so it always covers exactly the rating rows read here.
const loadRatings = (reader: PoolReader): Promise<PoolRatingRow[]> =>
  reader.select(poolRatingColumns).from(playerRatings).where(inArray(playerRatings.mode, [...RATING_MODES]));

/** A caller's own handle: read straight through it, never through the shared downloads. */
async function readPoolInputs(reader: PoolReader, entryModes: readonly string[], sport: string): Promise<PoolInputs> {
  const [players, entries, sources, ratings] = await Promise.all([
    loadPlayers(reader, sport),
    loadEntries(reader, entryModes),
    loadSources(reader),
    loadRatings(reader),
  ]);
  return { players, entries: [entries], sources, ratings, staffBoard: await loadStaffDynastyBoard(reader, sources) };
}

/** In-flight downloads per input, invalidation count and stamp: concurrent board builds share one. */
const inflightInputs = new Map<string, Promise<unknown>>();

/**
 * One shared input: the saved download when it was read under `stamp`, else one
 * download (shared by concurrent callers) saved under it. A download that
 * overlaps a ranking invalidation is returned to its callers but not saved.
 */
function sharedInput<T>(name: string, stamp: string, load: () => Promise<T>): Promise<T> {
  const key = CACHE_KEYS.poolInput(name);
  const saved = cacheGet<Stamped<T>>(key);
  if (saved && saved.stamp === stamp) return Promise.resolve(saved.data);
  const generation = rankingInvalidationCount();
  const flightKey = `${key}@${generation}@${stamp}`;
  const running = inflightInputs.get(flightKey);
  if (running) return running as Promise<T>;
  const promise = load()
    .then((data) => {
      if (rankingInvalidationCount() === generation) cacheSet(key, { stamp, data }, SHARED_POOL_TTL_MS);
      return data;
    })
    .finally(() => inflightInputs.delete(flightKey));
  inflightInputs.set(flightKey, promise);
  return promise;
}

export function sharedEntries(mode: string, stamps: InputStamps): Promise<PoolEntryRow[]> {
  return sharedInput(`entries:${mode}`, entriesStamp(stamps, [mode]), () => loadEntries(db, [mode]));
}

export async function sharedPoolInputs(stamps: InputStamps, entryModes: readonly string[], sport: string): Promise<PoolInputs> {
  const sourcesRead = sharedInput("sources", stamps.sources, () => loadSources(db));
  const [players, entries, sources, ratings, staffBoard] = await Promise.all([
    sharedInput(`players:${sport}`, stamps.players.get(sport) ?? "0|", () => loadPlayers(db, sport)),
    Promise.all(entryModes.map((m) => sharedEntries(m, stamps))),
    sourcesRead,
    sharedInput("ratings", stamps.ratings, () => loadRatings(db)),
    sourcesRead.then((rows) => sharedInput("staffBoard", stamps.sources, () => loadStaffDynastyBoard(db, rows))),
  ]);
  return { players, entries, sources, ratings, staffBoard };
}

/** A staff board's published ranks, ready to vote in a custom consensus (server/lib/publicStaffBoard.ts makes it). */
export interface StaffConsensusBoard {
  sourceId: string;
  /** Changes with each publish (the publish time), so a cached combo is rebuilt. */
  version: string;
  /** The ranks readers see on the board's page: the publish snapshot within its cutoff, never the editor's live order. */
  ranks: readonly { playerId: string; rank: number }[];
}

/**
 * The pool inputs with a staff board voting in `mode`: its stored entries (the editor's live, maybe unpublished order)
 * give way to its published ranks, and its source row counts for the consensus. A staff board is kept out of the
 * default consensus (exclude_from_consensus); here a member chose it. Its age is the publish time, so the staleness
 * window treats it like any list.
 */
export function withStaffBoard(inputs: PoolInputs, mode: string, board: StaffConsensusBoard): PoolInputs {
  const source = inputs.sources.find((s) => s.id === board.sourceId);
  if (!source || source.isDraft || !(source.modesSupported as string[]).includes(mode)) return inputs;
  const published: PoolEntryRow[] = board.ranks.map((r) => ({ sourceId: board.sourceId, playerId: r.playerId, mode, rank: r.rank, scrapedPlayerName: null }));
  const entries = inputs.entries.map((list) => list.filter((e) => e.sourceId !== board.sourceId));
  return {
    ...inputs,
    entries: [...entries, published],
    sources: inputs.sources.map((s) =>
      s.id === board.sourceId ? { ...s, excludeFromConsensus: false, lastChangedAt: new Date(board.version) } : s,
    ),
  };
}

/**
 * The pool inputs for a redraft position board. The position's mode already holds the lists experts publish for
 * it. Added here: for every source counted in the overall redraft consensus whose expert has no published list for
 * the position, its overall list cut down to the position (derivePositionList), voting under the position's mode
 * with the source's own age. Any other mode's inputs come back untouched.
 *
 * A player is at a position when FanRanked lists him there (players.positions), so a cut list follows FanRanked's
 * eligibility while a published list follows its outlet's.
 */
export function withPositionLists(inputs: PoolInputs, mode: string, now: Date = new Date()): PoolInputs {
  const position = positionOfBoardMode(mode);
  if (!position) return inputs;
  const { cut } = positionBoardLists(inputs.sources, mode, now);
  if (cut.length === 0) return inputs;

  const cutIds = new Set(cut.map((s) => s.id));
  const atPosition = new Set(inputs.players.filter((p) => (p.positions as string[]).includes(position)).map((p) => p.id));
  const overallBySource = new Map<string, { playerId: string; rank: number }[]>();
  for (const list of inputs.entries) for (const e of list) {
    // A stored "unranked" row is a charge, not a rank the expert gave.
    if (e.mode !== "season_long" || !cutIds.has(e.sourceId) || isUnrankedRow(e)) continue;
    let rows = overallBySource.get(e.sourceId);
    if (!rows) overallBySource.set(e.sourceId, (rows = []));
    // One row per player per source, as the board build counts them.
    if (!rows.some((r) => r.playerId === e.playerId)) rows.push({ playerId: e.playerId, rank: e.rank });
  }
  const derived: PoolEntryRow[] = [];
  for (const [sourceId, rows] of overallBySource) {
    for (const r of derivePositionList(rows, (id) => atPosition.has(id))) {
      derived.push({ sourceId, playerId: r.playerId, mode, rank: r.rank, scrapedPlayerName: null });
    }
  }
  return {
    ...inputs,
    entries: [...inputs.entries, derived],
    sources: inputs.sources.map((s) => (cutIds.has(s.id) ? { ...s, modesSupported: [...(s.modesSupported as string[]), mode] } : s)),
  };
}

/**
 * The pool inputs with a member's own boards voting. A member board is kept out of every consensus
 * (exclude_from_consensus); here its owner chose it, so its stored entries count. It never goes stale: the member
 * picked it knowing how old it is.
 */
export function withOwnBoards(inputs: PoolInputs, boardIds: readonly string[]): PoolInputs {
  const chosen = new Set(boardIds);
  return {
    ...inputs,
    sources: inputs.sources.map((s) => (chosen.has(s.id) && !s.isDraft ? { ...s, excludeFromConsensus: false, lastChangedAt: null } : s)),
  };
}

/** A stored row for a player a list dropped: a charge against him, never a rank the list gave. */
export const isUnrankedRow = (e: Pick<PoolEntryRow, "scrapedPlayerName">): boolean => e.scrapedPlayerName === "unranked";

/** Where each of a board's sources stands at `now`: which are in, which are stale in a mode, which are kept out. */
interface SourceStanding {
  includedSourceIds: Set<string>;
  staleSourceModeKeys: Set<string>;
  excludedSourceIds: Set<string>;
}

export function sourceStanding(dbSources: readonly PoolSourceRow[], now: Date): SourceStanding {
  // Entries must come from a source in the (possibly filtered) active set.
  const includedSourceIds = new Set(dbSources.map((s) => s.id));
  // Exclude sources whose content hasn't changed for SOURCE_STALENESS_DAYS days
  // from every part of the consensus: their entries are dropped, they don't get
  // counted as "active sources" so they contribute no penalty rank, and they
  // don't count toward the season_long minimum-source threshold. lastChangedAt
  // null is treated as not-stale (newly added sources / pre-backfill).
  // Staleness is season-aware (30d in-season, 180d off-season — see
  // shared/constants/staleness). Still keyed by `${sourceId}:${mode}` so the
  // exclusion lines up with the per-mode entry index.
  const staleSourceModeKeys = new Set<string>();
  // Sources flagged exclude_from_consensus (self-authored spotlight rankings)
  // are dropped from every part of the consensus computation — they have their
  // own dedicated page and shouldn't pull the multi-source average.
  // Draft sources are similarly hidden until published.
  const excludedSourceIds = new Set<string>();
  for (const s of dbSources) {
    for (const m of (s.modesSupported as string[])) {
      if (isSourceStale(s.lastChangedAt, now, m)) staleSourceModeKeys.add(`${s.id}:${m}`);
    }
    if (s.excludeFromConsensus || s.isDraft) excludedSourceIds.add(s.id);
  }
  return { includedSourceIds, staleSourceModeKeys, excludedSourceIds };
}

/** Whether a stored row votes: its list is in, is not stale in the row's mode and is not kept out of the consensus. */
export const listVotes = (st: SourceStanding, e: Pick<PoolEntryRow, "sourceId" | "mode">): boolean =>
  st.includedSourceIds.has(e.sourceId) && !st.staleSourceModeKeys.has(`${e.sourceId}:${e.mode}`) && !st.excludedSourceIds.has(e.sourceId);

function buildPlayersWithRankings(
  mode: RankingMode,
  customIds: string[] | null,
  inputs: PoolInputs,
): PlayerWithRankings[] {
  // For prospects mode, only prospect players. Retired players are never read.
  // The pool is scoped to the mode's sport so cross-sport players never
  // receive penalty ranks on a board that can't rank them.
  const dbPlayers = mode === "prospects" ? inputs.players.filter((p) => p.isProspect) : inputs.players;
  const dbSourcesAll = inputs.sources;
  const allRatings = inputs.ratings;

  // Custom consensus: keep only the chosen sources. (Unknown ids simply match
  // nothing — the caller validates existence/eligibility at the API layer.)
  const dbSources = customIds
    ? dbSourcesAll.filter((s) => customIds.includes(s.id))
    : dbSourcesAll;
  // Entries must come from a source in the (possibly filtered) active set.
  // This also closes a long-standing leak: entries belonging to DEACTIVATED
  // sources were never filtered (the stale/excluded sets are built from active
  // sources only), so an archived list kept voting in the consensus.
  const standing = sourceStanding(dbSources, new Date());
  const { staleSourceModeKeys, excludedSourceIds } = standing;

  // Single pass: compute penalty data AND pre-index entries by player+mode so the
  // per-player loop below is O(1) lookup instead of O(entries) .filter() per player.
  const sourceMaxRankByMode = new Map<string, number>();
  const sourcePlayersByMode = new Map<string, Set<string>>();
  type PlayerEntry = { sourceId: string; rank: number; isUnranked: boolean };
  // Keyed by mode string — NOT a fixed three-key shape, so football (and any
  // future sport's) modes bucket the same way the baseball modes do.
  type PlayerModeEntries = Record<string, PlayerEntry[]>;
  const entriesByPlayer = new Map<string, PlayerModeEntries>();
  for (const modeEntries of inputs.entries) for (const e of modeEntries) {
    if (!listVotes(standing, e)) continue;
    const key = `${e.sourceId}:${e.mode}`;
    const currentMax = sourceMaxRankByMode.get(key) ?? 0;
    if (e.rank > currentMax) sourceMaxRankByMode.set(key, e.rank);
    if (!sourcePlayersByMode.has(key)) sourcePlayersByMode.set(key, new Set());
    sourcePlayersByMode.get(key)!.add(e.playerId);

    let bucket = entriesByPlayer.get(e.playerId);
    if (!bucket) {
      bucket = {};
      entriesByPlayer.set(e.playerId, bucket);
    }
    const list = (bucket[e.mode] ??= []);
    // One vote per source per mode: several scraped sources carry exact
    // duplicate entry rows (audited Jul 2026: CBS/NBC/FantraxHQ/RotoBaller
    // at 2x per player), which silently DOUBLED those sources' weight in
    // every consensus average relative to clean sources.
    if (!list.some((x) => x.sourceId === e.sourceId)) {
      list.push({
        sourceId: e.sourceId,
        rank: e.rank,
        isUnranked: isUnrankedRow(e),
      });
    }
  }

  const activeSourcesByMode = new Map<string, { sourceId: string; penaltyRank: number }[]>();
  for (const source of dbSources) {
    if (excludedSourceIds.has(source.id)) continue;
    const modes = source.modesSupported as string[];
    for (const m of modes) {
      if (staleSourceModeKeys.has(`${source.id}:${m}`)) continue;
      const key = `${source.id}:${m}`;
      const maxRank = sourceMaxRankByMode.get(key);
      if (maxRank === undefined) continue;
      if (!activeSourcesByMode.has(m)) activeSourcesByMode.set(m, []);
      activeSourcesByMode.get(m)!.push({ sourceId: source.id, penaltyRank: maxRank + 1 });
    }
  }

  // FRV ratings were fetched in parallel above. Index for O(1) lookup per mode.
  const seasonLongRatingMap = new Map<string, number>();
  const dynastyRatingMap = new Map<string, number>();
  const footballRatingMap = new Map<string, number>();
  for (const r of allRatings) {
    if (r.mode === "season_long") seasonLongRatingMap.set(r.playerId, r.rating);
    else if (r.mode === "dynasty") dynastyRatingMap.set(r.playerId, r.rating);
    else if (r.mode === "football_dynasty") footballRatingMap.set(r.playerId, r.rating);
  }

  // Use current mode's FRV for consensusRank tiebreaking. Football's superflex
  // board shares the same underlying FRV pool as 1QB (there's one football
  // playerRatings mode, "football_dynasty" — votes aren't format-split), so sf
  // resolves to the football map same as 1QB does.
  const frvMode = mode === "prospects" ? "dynasty" : mode === "football_dynasty_sf" ? "football_dynasty" : mode;
  const ratingMap =
    frvMode === "season_long" ? seasonLongRatingMap
    : frvMode === "football_dynasty" ? footballRatingMap
    : dynastyRatingMap;

  const players: Player[] = dbPlayers.map(p => ({
    id: p.id,
    // getPlayerUrl branches on sport client-side (/football/players vs
    // /player), so every rankings payload row must carry it.
    sport: p.sport,
    name: p.name,
    team: p.team,
    positions: p.positions as Position[],
    age: calculateDecimalAge(p.birthDate, p.age),
    birthDate: p.birthDate ?? undefined,
    isProspect: p.isProspect,
    prospectEta: p.prospectEta ?? undefined,
    mlbamId: p.mlbamId ?? undefined,
    fangraphsId: p.fangraphsId ?? undefined,
    fangraphsSlug: p.fangraphsSlug ?? undefined,
    savantId: p.savantId ?? undefined,
    imageUrl: p.imageUrl ?? undefined,
    level: p.level ?? undefined,
    rosterSource: p.rosterSource ?? undefined,
    affiliation: p.affiliation ?? undefined,
  }));

  // Consensus values are winsorized means (see consensusMath.ts): one extreme
  // rank per side is clamped so a single deep-list penalty (e.g. 598 for
  // missing a 597-deep list) can't define a player, while 2+ misses still
  // punish hard. Ties break on the plain median of the same ranks.
  const calculateAverage = winsorizedAverage;

  // Charge players who are ranked by at least one source but missing from other
  // active sources: each missing source's maxRank + 1. Which of those charges
  // count is consensusRanks' call (consensusMath.ts): only the ones worse than
  // the player's own standing. Players with zero entries in a mode remain unranked.
  // A two-way player's records are never charged (chargedForMissingLists).
  const getPenaltyRanks = (playerId: string, m: string): number[] => {
    if (!chargedForMissingLists(playerId)) return [];
    const activeSources = activeSourcesByMode.get(m);
    if (!activeSources) return [];
    // Only apply penalties if the player has at least one entry in this mode
    const hasAnyEntry = activeSources.some(({ sourceId }) => {
      const key = `${sourceId}:${m}`;
      return sourcePlayersByMode.get(key)?.has(playerId) ?? false;
    });
    if (!hasAnyEntry) return [];
    const penalties: number[] = [];
    for (const { sourceId, penaltyRank } of activeSources) {
      const key = `${sourceId}:${m}`;
      if (!sourcePlayersByMode.get(key)?.has(playerId)) {
        penalties.push(penaltyRank);
      }
    }
    return penalties;
  };

  // Minimum source threshold: for season_long (redraft), a player must be ranked
  // by at least 50% of active sources to receive a consensus rank. This prevents
  // players ranked by only 1-2 niche sources from appearing artificially high.
  const seasonLongActiveSourceCount = activeSourcesByMode.get("season_long")?.length ?? 0;
  const minSeasonLongSources = redraftListsNeeded(seasonLongActiveSourceCount);
  // A redraft position board holds its own, lower bar against its lists, the published ones and the cut ones.
  const minPositionLists = positionOfBoardMode(mode) ? positionListsNeeded(activeSourcesByMode.get(mode)?.length ?? 0) : 0;

  const EMPTY_BUCKET: PlayerModeEntries = {};
  // How many dynasty lists rank a record on their own (a stored "unranked" row is a charge, not a rank).
  const dynastyListsRanking = (playerId: string): number =>
    (entriesByPlayer.get(playerId)?.dynasty ?? []).filter((e) => !e.isUnranked).length;
  // The staff board's published ranks, for a two-way record no dynasty list ranks (twoWayDynastyVoice). The default
  // boards only: a custom consensus votes with the lists its member chose. Its age is the publish, as for any list.
  const staffBoard = !customIds && inputs.staffBoard && !isSourceStale(inputs.staffBoard.publishedAt, new Date(), "dynasty") ? inputs.staffBoard : null;
  const staffRankOf = new Map(staffBoard?.ranks.map((r) => [r.playerId, r.rank]) ?? []);

  // Plain medians of the same rank sets, kept OUT of the returned payload —
  // they exist only to break ties between equal winsorized means.
  const tieMedians = {
    season_long: new Map<string, number | undefined>(),
    dynasty: new Map<string, number | undefined>(),
    prospects: new Map<string, number | undefined>(),
    currentMode: new Map<string, number | undefined>(),
  };

  // Build player data with median ranks
  const playersWithMedians = players.map((player) => {
    const bucket = entriesByPlayer.get(player.id) ?? EMPTY_BUCKET;
    const seasonLongEntries = bucket.season_long ?? [];
    const dynastyEntries = bucket.dynasty ?? [];
    const prospectsEntries = bucket.prospects ?? [];

    // A stored "unranked" row (a player a list dropped) is a charge like the
    // ones getPenaltyRanks adds for lists that never had him.
    const ranksFor = (entries: readonly PlayerEntry[], m: string): number[] => {
      const real: number[] = [];
      const charges = getPenaltyRanks(player.id, m);
      for (const e of entries) (e.isUnranked ? charges : real).push(e.rank);
      return consensusRanks(real, charges);
    };
    const seasonLongRanks = ranksFor(seasonLongEntries, "season_long");
    // A two-way record no dynasty list ranks on its own: the staff board's published rank, else its redraft lists, speak for it.
    const staffRank = staffRankOf.get(player.id);
    const voice = twoWayDynastyVoice(player.id, dynastyListsRanking, staffRank);
    const dynastyVotes: readonly PlayerEntry[] =
      voice === "staff" ? [{ sourceId: staffBoard!.sourceId, rank: staffRank!, isUnranked: false }]
      : voice === "redraft" ? seasonLongEntries
      : dynastyEntries;
    const dynastyRanks = ranksFor(dynastyVotes, "dynasty");
    const prospectsRanks = ranksFor(prospectsEntries, "prospects");

    // The requested mode reads its bucket directly — identical to the old
    // three-way ternary for the baseball modes, and it works for every mode.
    const actualModeEntries = mode === "dynasty" ? dynastyVotes : bucket[mode] ?? [];
    const modeRanks = mode === "dynasty" ? dynastyRanks : ranksFor(actualModeEntries, mode);
    const frvRating = ratingMap.get(player.id) ?? 50;
    const seasonLongFrv = seasonLongRatingMap.get(player.id) ?? 50;
    const dynastyFrv = dynastyRatingMap.get(player.id) ?? 50;

    // Average of only real source rankings (exclude "unranked" penalty entries)
    // Used for consensus snapshots/charts so the value is stable and meaningful
    const rankedModeRanks: number[] = [];
    for (const e of actualModeEntries) if (!e.isUnranked) rankedModeRanks.push(e.rank);

    // Build the set of distinct "ranked" source IDs across all modes, reading the
    // season_long count first so we can gate the season_long threshold check.
    const allRankedSourceIds = new Set<string>();
    for (const e of seasonLongEntries) if (!e.isUnranked) allRankedSourceIds.add(e.sourceId);
    const meetsSeasonLongThreshold = allRankedSourceIds.size >= minSeasonLongSources;
    for (const e of dynastyEntries) if (!e.isUnranked) allRankedSourceIds.add(e.sourceId);
    for (const e of prospectsEntries) if (!e.isUnranked) allRankedSourceIds.add(e.sourceId);
    // The union above only covers the three baseball buckets, so football
    // modes always produced sourceCount 0 (the rankings table's Sources
    // column showed 0 on every football board). Fold in the requested
    // mode's own entries — a duplicate no-op for baseball modes.
    for (const e of actualModeEntries) if (!e.isUnranked) allRankedSourceIds.add(e.sourceId);

    // Apply threshold: players below the season_long threshold get no SL consensus
    const effectiveSeasonLongMedian = meetsSeasonLongThreshold
      ? calculateAverage(seasonLongRanks) : undefined;

    // For the current mode's consensus, apply the threshold if mode is season_long
    // or one of its position boards (no other board has one: minPositionLists is 0).
    const meetsCurrentThreshold = mode === "season_long" ? meetsSeasonLongThreshold : rankedModeRanks.length >= minPositionLists;

    tieMedians.season_long.set(player.id, meetsSeasonLongThreshold ? medianOf(seasonLongRanks) : undefined);
    tieMedians.dynasty.set(player.id, medianOf(dynastyRanks));
    tieMedians.prospects.set(player.id, medianOf(prospectsRanks));
    tieMedians.currentMode.set(player.id, meetsCurrentThreshold ? medianOf(modeRanks) : undefined);

    return {
      ...player,
      seasonLongMedian: effectiveSeasonLongMedian,
      dynastyMedian: calculateAverage(dynastyRanks),
      prospectsMedian: calculateAverage(prospectsRanks),
      medianRank: meetsCurrentThreshold ? calculateAverage(modeRanks) : undefined,
      sourceAverageRank: meetsCurrentThreshold ? calculateAverage(rankedModeRanks) : undefined,
      frvRating,
      seasonLongFrv,
      dynastyFrv,
      sourceCount: allRankedSourceIds.size,
      modeSourceCount: rankedModeRanks.length,
      rankRange:
        rankedModeRanks.length > 0
          ? { min: Math.min(...rankedModeRanks), max: Math.max(...rankedModeRanks) }
          : undefined,
    };
  });

  // Helper to assign unique ranks. Tie chain: winsorized mean → plain median
  // of the same ranks (lower wins) → name. FRV (fan votes) never orders the
  // consensus: it is expert-only.
  const assignUniqueRanks = <T extends { name: string }>(
    items: T[],
    getMedian: (item: T) => number | undefined,
    getTieMedian: (item: T) => number | undefined,
  ): Map<T, number | undefined> => {
    const rankMap = new Map<T, number | undefined>();
    const sorted = [...items].sort((a, b) => {
      const aMedian = getMedian(a) ?? 9999;
      const bMedian = getMedian(b) ?? 9999;
      if (aMedian !== bMedian) return aMedian - bMedian;
      const aTie = getTieMedian(a) ?? 9999;
      const bTie = getTieMedian(b) ?? 9999;
      if (aTie !== bTie) return aTie - bTie;
      return a.name.localeCompare(b.name);
    });
    let rank = 0;
    sorted.forEach(item => {
      if (getMedian(item) !== undefined) {
        rank++;
        rankMap.set(item, rank);
      } else {
        rankMap.set(item, undefined);
      }
    });
    return rankMap;
  };

  // Compute unique ranks for each mode
  const seasonLongRankMap = assignUniqueRanks(
    playersWithMedians,
    p => p.seasonLongMedian,
    p => tieMedians.season_long.get(p.id),
  );
  const dynastyRankMap = assignUniqueRanks(
    playersWithMedians,
    p => p.dynastyMedian,
    p => tieMedians.dynasty.get(p.id),
  );
  const prospectsRankMap = assignUniqueRanks(
    playersWithMedians,
    p => p.prospectsMedian,
    p => tieMedians.prospects.get(p.id),
  );
  const consensusRankMap = assignUniqueRanks(
    playersWithMedians,
    p => p.medianRank,
    p => tieMedians.currentMode.get(p.id),
  );

  // Build final result with unique ranks
  const result = playersWithMedians.map((player) => ({
    ...player,
    seasonLongRank: seasonLongRankMap.get(player),
    dynastyRank: dynastyRankMap.get(player),
    prospectsRank: prospectsRankMap.get(player),
    consensusRank: consensusRankMap.get(player),
  }));

  // Sort by current mode's consensus rank
  result.sort((a, b) => (a.consensusRank ?? 9999) - (b.consensusRank ?? 9999));

  return result;
}
