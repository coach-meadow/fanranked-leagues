/**
 * Matchup sprint H1 — player handedness (batSide / pitchHand).
 * Bulk-fetches statsapi people for every mlbam id we have MLB component rows
 * for, and stores a compact map in projection_config under 'player_handedness':
 *   { [mlbamId]: { b: "L"|"R"|"S", t: "L"|"R" } }
 * No migration needed; refresh is idempotent (re-run any time — covers new
 * call-ups since the map was last built).
 *
 * Usage: npx tsx server/jobs/ingestHandedness.ts
 */
import { db } from "../db";
import { projectionConfig } from "@shared/schema";
import { sql, eq } from "drizzle-orm";
import { fetchWithTimeout } from "../lib/http";
import { cacheGetOrCompute } from "../cache";

export const HANDEDNESS_KEY = "player_handedness";
export interface Handedness { b: "L" | "R" | "S"; t: "L" | "R" }
export type HandednessMap = Record<string, Handedness>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function loadHandedness(): Promise<HandednessMap> {
  const rows = await db.select().from(projectionConfig).where(eq(projectionConfig.configKey, HANDEDNESS_KEY));
  return rows.length ? (rows[0].configValue as HandednessMap) : {};
}

/** The map as loadHandedness reads it, read again at most every six hours (the ingest is run by hand): the league
 *  player card's probable starters read it on every card. */
const HANDEDNESS_TTL_MS = 6 * 60 * 60 * 1000;
export function cachedHandedness(): Promise<HandednessMap> {
  return cacheGetOrCompute(`config:${HANDEDNESS_KEY}`, HANDEDNESS_TTL_MS, loadHandedness);
}

export async function saveHandedness(map: HandednessMap): Promise<void> {
  const existing = await db.select().from(projectionConfig).where(eq(projectionConfig.configKey, HANDEDNESS_KEY));
  if (existing.length) {
    await db.update(projectionConfig)
      .set({ configValue: map, updatedAt: new Date(), updatedBy: "ingestHandedness" })
      .where(eq(projectionConfig.configKey, HANDEDNESS_KEY));
  } else {
    await db.insert(projectionConfig).values({ configKey: HANDEDNESS_KEY, configValue: map, updatedBy: "ingestHandedness" });
  }
}

export async function runHandednessIngest(): Promise<number> {
  const r = await db.execute(sql`
    select distinct mlbam_id from player_component_seasons
    where level = 'MLB' and season >= 2021 and mlbam_id is not null`);
  const ids = (r.rows as any[]).map((x) => Number(x.mlbam_id)).filter(Boolean);
  console.log(`handedness: ${ids.length} players to fetch`);

  const map: HandednessMap = await loadHandedness(); // keep prior entries (retired players roll off the query)
  let fetched = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const url = `https://statsapi.mlb.com/api/v1/people?personIds=${batch.join(",")}&fields=people,id,batSide,pitchHand,code`;
    const res = await fetchWithTimeout(url, { timeoutMs: 30_000 });
    if (!res.ok) { console.error(`people batch ${i}: HTTP ${res.status}`); await sleep(3000); continue; }
    const json: any = await res.json();
    for (const p of json.people ?? []) {
      const b = p.batSide?.code, t = p.pitchHand?.code;
      if (b && t) { map[String(p.id)] = { b, t }; fetched++; }
    }
    await sleep(600);
  }

  await saveHandedness(map);
  console.log(`handedness: ${fetched} fetched, ${Object.keys(map).length} total in map`);
  return Object.keys(map).length;
}

if (process.argv[1]?.includes("ingestHandedness")) {
  runHandednessIngest().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}
