/**
 * A player's height, weight, bats and throws for the player card, read from MLB's people record by
 * his MLB id. Nothing is stored: the facts barely move, so each player's read is kept a week in the process cache (a
 * failed read is tried again after ten minutes). Never holds the card up: a slow or failed read answers null.
 */
import { bioFromPerson, type PlayerBio } from "@shared/baseball/playerBio";
import { fetchWithTimeout } from "../lib/http";
import { cacheGetOrCompute } from "../cache";

const BIO_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 10 * 60 * 1000;
const BIO_TIMEOUT_MS = 4_000;

async function fetchBio(mlbamId: number): Promise<PlayerBio | null> {
  try {
    const res = await fetchWithTimeout(`https://statsapi.mlb.com/api/v1/people/${mlbamId}?fields=people,id,height,weight,batSide,pitchHand,code`, { timeoutMs: BIO_TIMEOUT_MS });
    if (!res.ok) return null;
    const json: any = await res.json();
    return bioFromPerson(json?.people?.[0]);
  } catch {
    return null;
  }
}

/** His bio by MLB id; null for no id or when MLB has none or does not answer. */
export function playerBio(mlbamId: number | null | undefined): Promise<PlayerBio | null> {
  if (mlbamId == null || !Number.isFinite(mlbamId) || mlbamId <= 0) return Promise.resolve(null);
  return cacheGetOrCompute(`player-bio:${mlbamId}`, (v: PlayerBio | null) => (v ? BIO_TTL_MS : MISS_TTL_MS), () => fetchBio(mlbamId));
}
