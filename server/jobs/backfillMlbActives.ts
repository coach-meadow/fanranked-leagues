/**
 * Backfill fringe MLB players missing from the players table.
 *
 * StreamMachine's pool is whoever is in today's MLB lineups (by MLBAM id), but
 * ownership matching goes through the players table — and that table is
 * dynasty-rankings-driven, so utility infielders and backup catchers (exactly
 * the streamer-tier population) were never created. The ownership scrapers
 * capture their percentages every morning and then discard them as unmatched:
 * on 7/17 that was ~29 hitters including Ezequiel Duran (40% owned) and Tyler
 * Tolbert (10%). This script creates the missing rows so the next scrape's
 * name-matching lands.
 *
 * Source: statsapi /sports/1/players (everyone who appeared in MLB this
 * season). For each player absent from the DB:
 *   - players row (name, team abbrev, position, age, birth date, mlbam id)
 *   - player_id_map row (mlbam -> internal), or link an existing unlinked row
 * A statsapi player whose exact name matches a single existing players row
 * with no mlbam id is LINKED (mlbam stamped onto the existing row), never
 * duplicated — covers prospects who debuted after being imported.
 *
 * Dry-run by default; --apply writes. --hitters-only skips pitchers (TWP
 * counts as a hitter).
 */
import { db } from "../db";
import { players, playerIdMap } from "@shared/schema";
import { sql } from "drizzle-orm";
import { MLB_TEAM_ABBREV } from "@shared/constants/mlbTeamNames";
import { fetchWithTimeout } from "../lib/http";
import { initialPositions } from "@shared/baseball/positionEligibility";
import { etDate } from "@shared/hosted/etTime";
import { clockNow } from "../lib/clock";

const STATSAPI = "https://statsapi.mlb.com/api/v1";

interface StatsApiPlayer {
  id: number;
  fullName: string;
  firstName?: string;
  lastName?: string;
  birthDate?: string;
  currentAge?: number;
  active?: boolean;
  primaryPosition?: { abbreviation?: string };
  currentTeam?: { id?: number };
}

/**
 * statsapi position -> the site's players.positions vocabulary, via the
 * eligibility engine's shared helper (generic P starts as SP, LF/CF/RF as OF,
 * TWP as DH + SP, unknown as DH). The engine replaces it once games exist.
 */
export function sitePositions(abbrev: string | undefined): string[] {
  return initialPositions(abbrev, { fallback: ["DH"] });
}

function isPitcherOnly(abbrev: string | undefined): boolean {
  return (abbrev ?? "").toUpperCase() === "P";
}

export interface BackfillSummary {
  applied: boolean;
  hittersOnly: boolean;
  created: number;
  linked: number;
  mapLinked: number;
  mapInserted: number;
  skippedPitchers: number;
  createdNames: string[];
  linkedNames: string[];
}

/**
 * `mlbamIds` (WP6 6.4): only these players, read from statsapi's people endpoint instead of the season's
 * whole MLB list, so the Unmapped Players card can map the handful the box scores named right now.
 */
export async function runBackfillMlbActives(opts: { apply: boolean; hittersOnly?: boolean; mlbamIds?: number[] }): Promise<BackfillSummary> {
  const apply = opts.apply;
  // Read at each run, not when the module loaded: a server up since the winter runs March's backfill for the new season.
  const season = Number(etDate(clockNow()).slice(0, 4));
  const hittersOnly = !!opts.hittersOnly;
  const onlyIds = opts.mlbamIds ? Array.from(new Set(opts.mlbamIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))) : null;
  if (onlyIds && onlyIds.length === 0) return { applied: apply, hittersOnly, created: 0, linked: 0, mapLinked: 0, mapInserted: 0, skippedPitchers: 0, createdNames: [], linkedNames: [] };

  // team id -> site abbreviation (via full name; statsapi's own abbreviations
  // disagree with the site's in places: AZ vs ARI, WSH vs WAS)
  const teamsRes = await fetchWithTimeout(`${STATSAPI}/teams?sportId=1&season=${season}&fields=teams,id,name`);
  if (!teamsRes.ok) throw new Error(`teams fetch failed: ${teamsRes.status}`);
  const teamsJson: any = await teamsRes.json();
  const abbrevByTeamId = new Map<number, string>();
  for (const t of teamsJson.teams ?? []) {
    const ab = MLB_TEAM_ABBREV[String(t.name)] ?? null;
    if (ab) abbrevByTeamId.set(Number(t.id), ab);
  }

  const mlbPlayers: StatsApiPlayer[] = [];
  if (onlyIds) {
    // The people endpoint takes a batch of ids; 100 at a time stays well inside its URL limit.
    for (let i = 0; i < onlyIds.length; i += 100) {
      const res = await fetchWithTimeout(`${STATSAPI}/people?personIds=${onlyIds.slice(i, i + 100).join(",")}&hydrate=currentTeam`, { timeoutMs: 30_000 });
      if (!res.ok) throw new Error(`people fetch failed: ${res.status}`);
      const json: any = await res.json();
      mlbPlayers.push(...((json.people ?? []) as StatsApiPlayer[]));
    }
    console.log(`statsapi: ${mlbPlayers.length} of ${onlyIds.length} requested players found`);
  } else {
    const res = await fetchWithTimeout(`${STATSAPI}/sports/1/players?season=${season}`, { timeoutMs: 60_000 });
    if (!res.ok) throw new Error(`players fetch failed: ${res.status}`);
    const json: any = await res.json();
    mlbPlayers.push(...((json.people ?? []) as StatsApiPlayer[]));
    console.log(`statsapi: ${mlbPlayers.length} MLB players for ${season}`);
  }

  // Existing coverage: players with an mlbam id, plus id-map rows already
  // linked to an internal player.
  const existing: any = await db.execute(sql.raw(`
    select p.mlbam_id::int as mlbam from players p where p.mlbam_id is not null
    union
    select m.mlbam_id as mlbam from player_id_map m where m.internal_player_id is not null`));
  const covered = new Set<number>((existing.rows as any[]).map((r) => Number(r.mlbam)));

  // Exact-name lookup for linking rather than duplicating. Only names that
  // appear ONCE with a null mlbam id are linkable — ambiguous names (the two
  // Max Muncys) always get a fresh row instead of a guess.
  const unlinked: any = await db.execute(sql.raw(`
    select id, name from players where sport = 'baseball' and mlbam_id is null and retired = false`));
  const unlinkedByName = new Map<string, string[]>();
  for (const r of unlinked.rows as any[]) {
    const key = String(r.name).toLowerCase();
    unlinkedByName.set(key, [...(unlinkedByName.get(key) ?? []), String(r.id)]);
  }

  // Unlinked id-map rows (Chadwick ingest creates mlbam rows with no internal
  // player) — reuse instead of inserting a duplicate mlbam row.
  const mapRows: any = await db.execute(sql.raw(`
    select mlbam_id from player_id_map where internal_player_id is null`));
  const unlinkedMapMlbams = new Set<number>((mapRows.rows as any[]).map((r) => Number(r.mlbam_id)));

  let created = 0, linked = 0, skippedPitchers = 0, mapLinked = 0, mapInserted = 0;
  const createdNames: string[] = [];
  const linkedNames: string[] = [];

  for (const p of mlbPlayers) {
    if (!p.id || !p.fullName) continue;
    if (covered.has(p.id)) continue;
    const posAbbrev = p.primaryPosition?.abbreviation;
    if (hittersOnly && isPitcherOnly(posAbbrev)) { skippedPitchers++; continue; }

    const team = (p.currentTeam?.id && abbrevByTeamId.get(Number(p.currentTeam.id))) || "FA";
    const nameKey = p.fullName.toLowerCase();
    const linkCandidates = unlinkedByName.get(nameKey) ?? [];

    let internalId: string;
    if (linkCandidates.length === 1) {
      internalId = linkCandidates[0];
      linked++;
      linkedNames.push(`${p.fullName} (${team})`);
      if (apply) {
        await db.execute(sql`
          update ${players} set mlbam_id = ${String(p.id)}, savant_id = ${String(p.id)},
            team = ${team}, updated_at = now()
          where id = ${internalId}`);
      }
    } else {
      created++;
      createdNames.push(`${p.fullName} (${team}, ${posAbbrev ?? "?"})`);
      if (apply) {
        const [row] = await db.insert(players).values({
          name: p.fullName,
          team,
          positions: sitePositions(posAbbrev),
          age: p.currentAge ?? (p.birthDate ? Math.floor((Date.now() - new Date(p.birthDate).getTime()) / (365.25 * 24 * 3600 * 1000)) : 0),
          birthDate: p.birthDate ?? null,
          isProspect: false,
          retired: false,
          mlbamId: String(p.id),
          savantId: String(p.id),
        }).returning({ id: players.id });
        internalId = row.id;
      } else {
        internalId = "(dry-run)";
      }
    }

    if (apply) {
      if (unlinkedMapMlbams.has(p.id)) {
        await db.execute(sql`
          update ${playerIdMap} set internal_player_id = ${internalId}, updated_at = now()
          where mlbam_id = ${p.id} and internal_player_id is null`);
        mapLinked++;
      } else {
        await db.insert(playerIdMap).values({
          mlbamId: p.id,
          internalPlayerId: internalId,
          nameFirst: p.firstName ?? null,
          nameLast: p.lastName ?? null,
          birthDate: p.birthDate ?? null,
        });
        mapInserted++;
      }
    } else {
      if (unlinkedMapMlbams.has(p.id)) mapLinked++; else mapInserted++;
    }
  }

  console.log(`\n${apply ? "APPLIED" : "DRY RUN"} — season ${season}${hittersOnly ? ", hitters only" : ""}`);
  console.log(`  players created:            ${created}`);
  console.log(`  existing players linked:    ${linked}`);
  console.log(`  id-map rows linked:         ${mapLinked}`);
  console.log(`  id-map rows inserted:       ${mapInserted}`);
  if (hittersOnly) console.log(`  pitchers skipped:           ${skippedPitchers}`);
  if (linkedNames.length) console.log(`\nLinked (existing row gains mlbam id):\n  ${linkedNames.join("\n  ")}`);
  if (createdNames.length) console.log(`\nCreated:\n  ${createdNames.join("\n  ")}`);
  if (!apply) console.log(`\nRe-run with --apply to write.`);
  return { applied: apply, hittersOnly, created, linked, mapLinked, mapInserted, skippedPitchers, createdNames, linkedNames };
}

// CLI: npx tsx server/jobs/backfillMlbActives.ts [--apply] [--hitters-only]
if (/backfillMlbActives\.[cm]?[jt]s$/.test(process.argv[1] ?? "")) {
  runBackfillMlbActives({
    apply: process.argv.includes("--apply"),
    hittersOnly: process.argv.includes("--hitters-only"),
  }).then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}
