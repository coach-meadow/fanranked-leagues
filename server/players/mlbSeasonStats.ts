/**
 * One MLB season's totals for every player, hitting and pitching, from MLB's public stats feed into
 * player_component_seasons: two requests a season. FanRanked's backfill (server/jobs/backfillMlbSeasons.ts) and a league
 * site's loader (./leaguePlayers.ts) both write through here; the season actuals (./actualLines.ts) read it.
 */
import { sql } from "drizzle-orm";
import { playerComponentSeasons } from "@shared/schema";
import { db } from "../db";
import { fetchWithTimeout } from "../lib/http";
import { fetchQsMap } from "../lib/qualityStarts";
import { RAW_STAT_KEYS } from "./actualLines";

const SLEEP_MS = 1500; // polite crawl
const GROUPS = ["hitting", "pitching"] as const;
type StatGroup = (typeof GROUPS)[number];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchSplits(season: number, group: StatGroup) {
  const url = `https://statsapi.mlb.com/api/v1/stats?stats=season&group=${group}&season=${season}&sportId=1&playerPool=All&limit=5000`;
  const res = await fetchWithTimeout(url, { timeoutMs: 60_000 });
  if (!res.ok) throw new Error(`statsapi ${season} ${group}: HTTP ${res.status}`);
  const json: any = await res.json();
  return json.stats?.[0]?.splits ?? [];
}

function n(v: any): number | null {
  if (v === undefined || v === null || v === ".---" || v === "-.--") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

function ipToOuts(ip: any): number | null {
  if (ip === undefined || ip === null) return null;
  const s = String(ip);
  const [whole, frac] = s.split(".");
  return Number(whole) + (Number(frac || 0)) / 3 || 0;
}

async function upsertBatch(rows: any[]) {
  for (let i = 0; i < rows.length; i += 250) {
    const batch = rows.slice(i, i + 250);
    await db.insert(playerComponentSeasons).values(batch).onConflictDoUpdate({
      target: [
        playerComponentSeasons.mlbamId, playerComponentSeasons.season,
        playerComponentSeasons.level, playerComponentSeasons.playerType,
        playerComponentSeasons.source,
      ],
      set: {
        pa: sql`excluded.pa`, ab: sql`excluded.ab`, games: sql`excluded.games`,
        gamesStarted: sql`excluded.games_started`, ip: sql`excluded.ip`, tbf: sql`excluded.tbf`,
        hits: sql`excluded.hits`, doubles: sql`excluded.doubles`, triples: sql`excluded.triples`,
        hr: sql`excluded.hr`, bb: sql`excluded.bb`, so: sql`excluded.so`, hbp: sql`excluded.hbp`,
        sb: sql`excluded.sb`, cs: sql`excluded.cs`, rbi: sql`excluded.rbi`, runs: sql`excluded.runs`,
        wins: sql`excluded.wins`, losses: sql`excluded.losses`, saves: sql`excluded.saves`,
        holds: sql`excluded.holds`, er: sql`excluded.er`, hitsAllowed: sql`excluded.hits_allowed`,
        hrAllowed: sql`excluded.hr_allowed`, bbAllowed: sql`excluded.bb_allowed`,
        soPitched: sql`excluded.so_pitched`, age: sql`excluded.age`, team: sql`excluded.team`,
        raw: sql`excluded.raw`, updatedAt: sql`now()`,
      },
    });
  }
}

/** One split of the feed as a feature store row. */
function seasonRow(s: any, season: number, group: StatGroup) {
  const st = s.stat ?? {};
  const base = {
    mlbamId: s.player.id,
    season,
    level: "MLB",
    playerType: group === "hitting" ? "hitter" : "pitcher",
    age: null as number | null,
    team: s.team?.abbreviation ?? null,
    leagueId: s.league?.id ?? null,
    source: "statsapi",
    raw: st,
  };
  if (group === "hitting") {
    return {
      ...base,
      pa: n(st.plateAppearances), ab: n(st.atBats), games: n(st.gamesPlayed),
      hits: n(st.hits), doubles: n(st.doubles), triples: n(st.triples), hr: n(st.homeRuns),
      bb: n(st.baseOnBalls), so: n(st.strikeOuts), hbp: n(st.hitByPitch),
      sb: n(st.stolenBases), cs: n(st.caughtStealing), rbi: n(st.rbi), runs: n(st.runs),
    };
  }
  return {
    ...base,
    games: n(st.gamesPlayed), gamesStarted: n(st.gamesStarted),
    ip: ipToOuts(st.inningsPitched), tbf: n(st.battersFaced),
    wins: n(st.wins), losses: n(st.losses), saves: n(st.saves), holds: n(st.holds),
    er: n(st.earnedRuns), hitsAllowed: n(st.hits), hrAllowed: n(st.homeRuns),
    bbAllowed: n(st.baseOnBalls), soPitched: n(st.strikeOuts),
  };
}

/** Pure: only the split's stats a season line reads, about a tenth of the row, with the quality starts counted from his game logs. */
export function trimmedRaw(raw: Record<string, unknown>, qualityStarts?: number): Record<string, unknown> {
  const kept = Object.fromEntries(RAW_STAT_KEYS.filter((k) => raw[k] != null).map((k) => [k, raw[k]]));
  return qualityStarts == null ? kept : { ...kept, qualityStarts };
}

/** Quality starts for each pitcher row, by MLBAM id: five or so requests, for starters only. A log that could not be read is left out. */
async function countQualityStarts(season: number, rows: ReturnType<typeof seasonRow>[]): Promise<Map<number, number>> {
  const starters = rows.filter((r) => Number("gamesStarted" in r ? r.gamesStarted : 0) > 0).map((r) => Number(r.mlbamId));
  const { map, failed } = await fetchQsMap(season, starters);
  const unread = new Set(failed);
  return new Map(rows.map((r) => Number(r.mlbamId)).filter((id) => !unread.has(id)).map((id) => [id, map.get(id)?.total ?? 0]));
}

/**
 * Reads one season and upserts it, so it is safe to run again. `trim` is for a league site with a small database: it
 * keeps only the stats a season line reads, and counts quality starts here instead of on every start of the server.
 */
export async function loadMlbSeasonStats(season: number, opts: { trim?: boolean } = {}): Promise<number> {
  let total = 0;
  for (const group of GROUPS) {
    const splits = await fetchSplits(season, group);
    let rows = splits.filter((s: any) => s.player?.id).map((s: any) => seasonRow(s, season, group));
    if (opts.trim) {
      const qs = group === "pitching" ? await countQualityStarts(season, rows) : null;
      rows = rows.map((r: any) => ({ ...r, raw: trimmedRaw(r.raw, qs?.get(Number(r.mlbamId))) }));
    }
    await upsertBatch(rows);
    console.log(`${season} ${group}: ${rows.length} players`);
    total += rows.length;
    await sleep(SLEEP_MS);
  }
  return total;
}
