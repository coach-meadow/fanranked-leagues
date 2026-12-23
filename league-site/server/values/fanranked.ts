/**
 * Player values from FanRanked with the host's key (shared/hosted/valuesApi.ts), priced for each league's settings.
 * Each answer is saved and served from the site for a day, then asked about again behind the page that needed it. When
 * FanRanked cannot be reached, or the key stops working, the last good answer stays.
 */
import { sql } from "drizzle-orm";
import { db } from "../../../server/db";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import type { ValueRow, ValueSource } from "../../../shared/hosted/valueSource";
import { STANDARD_SHAPE, VALUES_API_PATH, VALUES_CREDIT, shapeOfLeague, valuesAnswerSchema, valuesAuthHeader, valuesQuery, type LeagueShape } from "../../../shared/hosted/valuesApi";
import { forgetOldAnswers, noteProblem, saveValues, savedApiKey, savedValues, stillGood, type SavedValues } from "./store";

/** Under a day, so a check every few hours still asks every day. */
const FRESH_MS = 20 * 60 * 60_000;
/** How long a failed ask waits before the next, so a page view never waits on a FanRanked that is down. */
const RETRY_MS = 30 * 60_000;
const TIMEOUT_MS = 10_000;

/** Where FanRanked is (test seam). */
export const fanrankedDeps = { url: VALUES_CREDIT.url as string, now: () => Date.now() };

async function shapeOf(leagueId: string | null): Promise<LeagueShape> {
  if (leagueId == null) return STANDARD_SHAPE;
  // As text: the pricing also asks for a standard league, whose id is a name and has no row (playerValues.standardValueLeague).
  const [league] = await db.select({ teamCount: hostedLeagues.teamCount, settings: hostedLeagues.settings }).from(hostedLeagues).where(sql`${hostedLeagues.id}::text = ${leagueId}`);
  return league ? shapeOfLeague(league) : STANDARD_SHAPE;
}

const asking = new Map<string, Promise<ValueRow[] | null>>();
const failedAt = new Map<string, number>();

/** Asks FanRanked and saves what it says: the players, or null when it gave none. Never throws. */
function ask(season: number, query: string, had: SavedValues | null): Promise<ValueRow[] | null> {
  const running = asking.get(query);
  if (running) return running;
  if (fanrankedDeps.now() - (failedAt.get(query) ?? -Infinity) < RETRY_MS) return Promise.resolve(null);
  const p = askNow(season, query, had)
    .then(async (players) => { failedAt.delete(query); await noteProblem(null); return players; })
    .catch(async (e: Error) => {
      failedAt.set(query, fanrankedDeps.now());
      console.warn(`[values] FanRanked gave no values: ${e.message}`);
      await noteProblem(e.message).catch(() => undefined);
      return null;
    })
    .finally(() => asking.delete(query));
  asking.set(query, p);
  return p;
}

async function askNow(season: number, query: string, had: SavedValues | null): Promise<ValueRow[]> {
  const key = await savedApiKey();
  if (!key) throw new Error("There is no FanRanked key saved.");
  const res = await fetch(`${fanrankedDeps.url}${VALUES_API_PATH}?${query}`, {
    headers: { Authorization: valuesAuthHeader(key), ...(had?.etag ? { "If-None-Match": had.etag } : {}) },
    // A redirect would carry the key somewhere else.
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => { throw new Error("FanRanked could not be reached."); });
  if (res.status === 304 && had) {
    await stillGood("fanranked", query);
    return had.players;
  }
  if (res.status === 401) throw new Error("FanRanked did not accept the key. It may have been revoked.");
  if (res.status === 404) throw new Error(`FanRanked has no values for ${season} yet.`);
  if (!res.ok) throw new Error(`FanRanked answered with an error (${res.status}).`);
  const read = valuesAnswerSchema.safeParse(await res.json().catch(() => null));
  if (!read.success) throw new Error("FanRanked's answer could not be read.");
  await saveValues("fanranked", query, { season, players: read.data.players, etag: res.headers.get("etag") });
  return read.data.players;
}

export const fanrankedSource: ValueSource = {
  name: "FanRanked",
  async load({ season, leagueId }) {
    const query = valuesQuery(season, await shapeOf(leagueId));
    const had = await savedValues("fanranked", query);
    if (!had) return (await ask(season, query, null)) ?? [];
    if (fanrankedDeps.now() - had.checkedAt >= FRESH_MS) void ask(season, query, had);
    return had.players;
  },
};

/** Brings the standard league's values up to date and waits for them. `now`: the host asked, so due or not. */
export async function refreshFanranked(season: number, now: boolean): Promise<void> {
  if (now) failedAt.clear();
  const query = valuesQuery(season, STANDARD_SHAPE);
  const had = await savedValues("fanranked", query);
  const due = now || !had || fanrankedDeps.now() - had.checkedAt >= FRESH_MS;
  // Only after an answer: while FanRanked is down, old answers are all there is.
  if (due && (await ask(season, query, had))) await forgetOldAnswers();
}
