/**
 * Player season stats: merged MLB seasons (FanGraphs base, MLB counting
 * stats, Savant Statcast), career totals, and MiLB lines. Extracted from the
 * GET /api/players/:id/stats handler so the ChatGPT app's MCP tools read the
 * same numbers the player page does. Behavior is unchanged.
 */
import { db } from "../db";
import { players, hitterSeasonStats, pitcherSeasonStats, minorLeagueStats, playerComponentSeasons } from "@shared/schema";
import { and, eq, desc, ne } from "drizzle-orm";
import { derivedStat } from "@shared/hosted/scoringFormats";
import { withParentOrgs } from "./milbParentOrgs";
export type PlayerStatsPayload = Awaited<ReturnType<typeof getPlayerStats>>;
export async function getPlayerStats(playerId: string) {
  // Check player positions to determine type
  const [playerInfo] = await db
    .select({ positions: players.positions, birthDate: players.birthDate, mlbamId: players.mlbamId })
    .from(players)
    .where(eq(players.id, playerId));

  const positions = (playerInfo?.positions as string[]) || [];
  const birthDate = playerInfo?.birthDate ?? null;
  const isPitcher = positions.some((p: string) => p === "SP" || p === "RP");
  const isHitter = positions.some((p: string) => p !== "SP" && p !== "RP");
  // Two-way players (like Ohtani) have both pitcher and non-pitcher positions
  const isTwoWay = isPitcher && isHitter;

  // Fetch hitter stats only for hitters and two-way players (skip for pure pitchers)
  const hitterRows = (!isPitcher || isTwoWay) ? await db
    .select()
    .from(hitterSeasonStats)
    .where(eq(hitterSeasonStats.playerId, playerId))
    .orderBy(desc(hitterSeasonStats.season)) : [];

  // Fetch pitcher stats only for pitchers and two-way players (skip for pure hitters)
  const pitcherRows = (isPitcher || isTwoWay) ? await db
    .select()
    .from(pitcherSeasonStats)
    .where(eq(pitcherSeasonStats.playerId, playerId))
    .orderBy(desc(pitcherSeasonStats.season)) : [];

  // ─── Merge each season's source rows (priority: fangraphs > mlb > savant): mergeSeasonSources ─────
  const hitterBySeason = mergedBySeason(hitterRows, "hitter");
  const pitcherBySeason = mergedBySeason(pitcherRows, "pitcher");

  // Build sorted season arrays (descending by season)
  const hittingSeasons = Array.from(hitterBySeason.values())
    .sort((a, b) => b.season - a.season)
    .map(stripMetadata);

  const pitchingSeasons = Array.from(pitcherBySeason.values())
    .sort((a, b) => b.season - a.season)
    .map(stripMetadata);

  // ─── Career totals ─────────────────────────────────────────────────
  const hittingCareer = computeHittingCareer(hittingSeasons);
  const pitchingCareer = computePitchingCareer(pitchingSeasons);

  // ─── Minor-league seasons (AAA→A; Statcast on AAA only) ─────────────
  const milbTableRows = await db
    .select()
    .from(minorLeagueStats)
    .where(eq(minorLeagueStats.playerId, playerId));
  // minor_league_stats starts in 2023 (and covers few players before 2026, no Rookie ball);
  // the statsapi component seasons go back to 2015 with Rk, so they fill every season and
  // level the table lacks.
  const mlbamNum = Number(playerInfo?.mlbamId);
  const componentRows = Number.isFinite(mlbamNum) && mlbamNum > 0
    ? await db
        .select()
        .from(playerComponentSeasons)
        .where(and(eq(playerComponentSeasons.mlbamId, mlbamNum), eq(playerComponentSeasons.source, "statsapi"), ne(playerComponentSeasons.level, "MLB")))
    : [];
  const milbRows = mergeMinorHistory(milbTableRows, componentRows);
  // One combined full-season line per year (summed across levels), earliest→latest.
  const minorHitRows = milbRows.filter((r) => r.playerType === "hitter");
  const minorPitchRows = milbRows.filter((r) => r.playerType === "pitcher");
  // Each row also carries its affiliate's parent org (`org`), which the table shows like an MLB row's team.
  const [minorHittingSeasons, minorPitchingSeasons, minorHittingLevels, minorPitchingLevels] = await Promise.all([
    withParentOrgs(aggregateMinorBySeason(minorHitRows, "hitter", birthDate)),
    withParentOrgs(aggregateMinorBySeason(minorPitchRows, "pitcher", birthDate)),
    // Per-level detail rows (for the "show level splits" toggle), same sort order.
    withParentOrgs(flattenMinorLevelRows(minorHitRows, birthDate)),
    withParentOrgs(flattenMinorLevelRows(minorPitchRows, birthDate)),
  ]);

  return {
    hittingSeasons,
    pitchingSeasons,
    hittingCareer,
    pitchingCareer,
    minorHittingSeasons,
    minorPitchingSeasons,
    minorHittingLevels,
    minorPitchingLevels,
  };
}

export type StatSide = "hitter" | "pitcher";

/**
 * One player's rows for one season, by source, merged into the line the player page shows: FanGraphs is the best base
 * (it has WAR and wRC+), then MLB, then Savant; the MLB row fills the counting stats and slash line the base lacks, and
 * the Savant row the Statcast fields. The one merge: the player page (getPlayerStats) and a roster's season lines
 * (getSeasonStatLines) both read through it.
 */
export function mergeSeasonSources(sources: Map<string, Record<string, any>>, side: StatSide): Record<string, any> {
  // Pick best base: fangraphs > mlb > savant
  const base = sources.get("fangraphs") || sources.get("mlb") || sources.get("savant")!;
  const merged = { ...base };
  // Overlay MLB counting stats if base isn't MLB
  const mlbRow = sources.get("mlb");
  if (mlbRow && base.source !== "mlb") (side === "hitter" ? overlayMLBHitter : overlayMLBPitcher)(merged, mlbRow);
  // Overlay Statcast fields from savant
  const savantRow = sources.get("savant");
  if (savantRow) (side === "hitter" ? overlayStatcastHitter : overlayStatcastPitcher)(merged, savantRow);
  return merged;
}

/** One player's season rows (any seasons, one per source) merged to one line per season, in the order the seasons first appear. */
function mergedBySeason(rows: Record<string, any>[], side: StatSide): Map<number, Record<string, any>> {
  const sourcesBySeason = new Map<number, Map<string, Record<string, any>>>();
  for (const row of rows) {
    if (!sourcesBySeason.has(row.season)) sourcesBySeason.set(row.season, new Map());
    sourcesBySeason.get(row.season)!.set(row.source, { ...row });
  }
  const out = new Map<number, Record<string, any>>();
  for (const [season, sources] of sourcesBySeason) out.set(season, mergeSeasonSources(sources, side));
  return out;
}

// ─── Helper: flatten a minor_league_stats row for the client ───────────────
// Promoted columns + everything in statsJson + the nested Statcast block get
// hoisted to a single flat object the StatsCard table can read by key.
const MINOR_LEVEL_RANK: Record<string, number> = { AAA: 0, AA: 1, "A+": 2, A: 3, Rk: 4 };
const MINOR_LEVELS = new Set(Object.keys(MINOR_LEVEL_RANK));

/**
 * One minor-league row per season, level and side: the minor_league_stats row when the
 * table has it (fresher, with team and AAA Statcast), else the statsapi component season
 * (player_component_seasons, 2015+ with Rookie ball) mapped to the table's shape.
 *
 * The table was linked by name and holds a few namesakes' lines (Oct 2026: the D-backs
 * pitcher Max Clark's innings on the Tigers outfielder's page); the component seasons are
 * keyed by MLBAM id. So when he has component rows, a table row is kept only if they have
 * the same season, level and side, or it is newer than his latest component season on a
 * side he plays (the component refresh can lag the current season).
 */
export function mergeMinorHistory(
  milbTableRows: Record<string, any>[],
  componentRows: Record<string, any>[],
): Record<string, any>[] {
  const key = (season: number, level: string, type: string) => `${season}|${level}|${type}`;
  const comp = componentRows.filter((c) => MINOR_LEVELS.has(c.level));
  const compKeys = new Set(comp.map((c) => key(c.season, c.level, c.playerType)));
  const lastCompSeason = new Map<string, number>();
  for (const c of comp) lastCompSeason.set(c.playerType, Math.max(lastCompSeason.get(c.playerType) ?? 0, c.season));
  const milbRows = comp.length === 0
    ? milbTableRows
    : milbTableRows.filter((r) => compKeys.has(key(r.season, r.level, r.playerType)) || (lastCompSeason.has(r.playerType) && r.season > lastCompSeason.get(r.playerType)!));
  const have = new Set(milbRows.map((r) => key(r.season, r.level, r.playerType)));
  const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  const out = [...milbRows];
  for (const c of comp) {
    if (have.has(key(c.season, c.level, c.playerType))) continue;
    const raw = (c.raw as Record<string, any>) ?? {};
    // K% and BB% as fractions, like the table: per PA for hitters, per batter faced for pitchers.
    const pitcher = c.playerType === "pitcher";
    const ptOf = pitcher ? num(c.tbf) : num(c.pa);
    const kOf = pitcher ? num(c.soPitched) : num(c.so);
    const bbOf = pitcher ? num(c.bbAllowed) : num(c.bb);
    const rate = (n: number | null, d: number | null) => (n != null && d != null && d > 0 ? Math.round((n / d) * 1000) / 1000 : null);
    const statsJson: Record<string, any> = pitcher
      ? {
          g: c.games ?? 0, gs: c.gamesStarted ?? 0, ip: c.ip ?? 0, w: c.wins ?? 0, l: c.losses ?? 0, sv: c.saves ?? 0, hld: c.holds ?? 0,
          so: c.soPitched ?? 0, bb: c.bbAllowed ?? 0, h: c.hitsAllowed ?? 0, hr: c.hrAllowed ?? 0, er: c.er ?? 0,
          era: num(raw.era), whip: num(raw.whip), k9: num(raw.strikeoutsPer9Inn), bb9: num(raw.walksPer9Inn),
        }
      : {
          g: c.games ?? 0, pa: c.pa ?? 0, ab: c.ab ?? 0, h: c.hits ?? 0, doubles: c.doubles ?? 0, triples: c.triples ?? 0, hr: c.hr ?? 0,
          r: c.runs ?? 0, rbi: c.rbi ?? 0, sb: c.sb ?? 0, cs: c.cs ?? 0, bb: c.bb ?? 0, so: c.so ?? 0, hbp: c.hbp ?? 0,
          avg: num(raw.avg), obp: num(raw.obp), slg: num(raw.slg), ops: num(raw.ops),
          iso: num(raw.slg) != null && num(raw.avg) != null ? Math.round((num(raw.slg)! - num(raw.avg)!) * 1000) / 1000 : null,
        };
    out.push({
      season: c.season, level: c.level, team: c.team ?? null, age: c.age ?? num(raw.age), playerType: c.playerType,
      statsJson, pa: c.pa ?? null, ip: c.ip ?? null, kPct: rate(kOf, ptOf), bbPct: rate(bbOf, ptOf), source: "statsapi",
    });
  }
  return out;
}

// Baseball "season age" convention: age as of July 1 of that season.
export function seasonAge(birthDate: string | null, season: number): number | null {
  if (!birthDate) return null;
  const d = new Date(birthDate);
  if (isNaN(d.getTime())) return null;
  const ref = new Date(Date.UTC(season, 6, 1)); // July 1
  let age = ref.getUTCFullYear() - d.getUTCFullYear();
  const m = ref.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && ref.getUTCDate() < d.getUTCDate())) age--;
  return age >= 0 && age < 70 ? age : null;
}

// Flatten raw minor rows into per-level display rows (one per season+level),
// sorted earliest→latest then highest level first. Powers the level-splits toggle.
export function flattenMinorLevelRows(rows: Record<string, any>[], birthDate: string | null): Record<string, any>[] {
  return rows
    .map((r) => {
      const json = (r.statsJson as Record<string, any>) || {};
      const { statcast, ...line } = json;
      return {
        season: r.season,
        level: r.level,
        team: r.team,
        age: r.age ?? seasonAge(birthDate, r.season),
        ...line,
        pa: r.pa ?? line.pa ?? null,
        ip: r.ip ?? line.ip ?? null,
        kPct: r.kPct ?? line.kPct ?? null,
        bbPct: r.bbPct ?? line.bbPct ?? null,
        exitVelocity: statcast?.exitVelocity ?? null,
        maxExitVelocity: statcast?.maxExitVelocity ?? null,
        barrelPct: statcast?.barrelPct ?? null,
        hardHitPct: statcast?.hardHitPct ?? null,
        sweetSpotPct: statcast?.sweetSpotPct ?? null,
      };
    })
    .sort((a, b) =>
      a.season - b.season || (MINOR_LEVEL_RANK[a.level] ?? 9) - (MINOR_LEVEL_RANK[b.level] ?? 9));
}

// Combine a player's minor-league rows into one full-season line per year,
// summing counting stats across levels and recomputing rate + Statcast metrics.
// Level shows every stop reached (high→low, e.g. "AAA/AA"); team is the stop
// with the most playing time. Returns rows sorted earliest → latest.
export function aggregateMinorBySeason(
  rows: Record<string, any>[],
  playerType: "hitter" | "pitcher",
  birthDate: string | null,
): Record<string, any>[] {
  const bySeason = new Map<number, Record<string, any>[]>();
  for (const r of rows) {
    if (!bySeason.has(r.season)) bySeason.set(r.season, []);
    bySeason.get(r.season)!.push(r);
  }

  const r1 = (x: number) => Math.round(x * 10) / 10;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  const out: Record<string, any>[] = [];

  for (const [season, group] of Array.from(bySeason.entries())) {
    const levels = group
      .map((g) => g.level)
      .sort((a, b) => (MINOR_LEVEL_RANK[a] ?? 9) - (MINOR_LEVEL_RANK[b] ?? 9));
    const levelLabel = Array.from(new Set(levels)).join("/");
    const weightOf = (g: Record<string, any>) =>
      playerType === "hitter" ? Number(g.pa ?? g.statsJson?.pa ?? 0) : Number(g.statsJson?.ip ?? g.ip ?? 0);
    const primary = [...group].sort((a, b) => weightOf(b) - weightOf(a))[0];

    // BBE-weighted Statcast across whatever levels were tracked.
    let bbe = 0, evW = 0, hhW = 0, brlW = 0, ssW = 0, xwW = 0, xwN = 0, maxEV = 0;
    for (const g of group) {
      const sc = g.statsJson?.statcast;
      if (!sc || !sc.battedBallEvents) continue;
      const w = sc.battedBallEvents;
      bbe += w;
      if (sc.exitVelocity != null) evW += sc.exitVelocity * w;
      if (sc.hardHitPct != null) hhW += sc.hardHitPct * w;
      if (sc.barrelPct != null) brlW += sc.barrelPct * w;
      if (sc.sweetSpotPct != null) ssW += sc.sweetSpotPct * w;
      if (sc.xwobacon != null) { xwW += sc.xwobacon * w; xwN += w; }
      if (sc.maxExitVelocity != null && sc.maxExitVelocity > maxEV) maxEV = sc.maxExitVelocity;
    }
    const statcast = bbe > 0 ? {
      exitVelocity: r1(evW / bbe),
      hardHitPct: r1(hhW / bbe),
      barrelPct: r1(brlW / bbe),
      sweetSpotPct: r1(ssW / bbe),
      maxExitVelocity: maxEV || null,
      xwobacon: xwN > 0 ? r3(xwW / xwN) : null,
    } : null;

    const base = {
      season,
      level: levelLabel,
      team: primary.team,
      age: primary.age ?? seasonAge(birthDate, season),
      playerType,
      ...(statcast ?? {}),
    };

    if (playerType === "hitter") {
      const sum = (k: string) => group.reduce((t, g) => t + Number(g.statsJson?.[k] ?? 0), 0);
      const pa = sum("pa"), ab = sum("ab"), h = sum("h");
      const doubles = sum("doubles"), triples = sum("triples"), hr = sum("hr");
      const bb = sum("bb"), so = sum("so"), hbp = sum("hbp");
      const tb = h + doubles + 2 * triples + 3 * hr; // 1B+2·2B+3·3B+4·HR
      const obpDen = ab + bb + hbp; // sac flies not stored — negligible
      out.push({
        ...base,
        g: sum("g"), pa, ab, h, doubles, triples, hr,
        rbi: sum("rbi"), r: sum("r"), sb: sum("sb"), cs: sum("cs"), bb, so, hbp,
        avg: ab > 0 ? r3(h / ab) : null,
        obp: obpDen > 0 ? r3((h + bb + hbp) / obpDen) : null,
        slg: ab > 0 ? r3(tb / ab) : null,
        ops: ab > 0 && obpDen > 0 ? r3((h + bb + hbp) / obpDen + tb / ab) : null,
        iso: ab > 0 ? r3((tb - h) / ab) : null,
        kPct: pa > 0 ? r3(so / pa) : null,
        bbPct: pa > 0 ? r3(bb / pa) : null,
      });
    } else {
      const sum = (k: string) => group.reduce((t, g) => t + Number(g.statsJson?.[k] ?? 0), 0);
      const outs = group.reduce((t, g) => t + Math.round(Number(g.statsJson?.ip ?? 0) * 3), 0);
      const ip = outs / 3;
      const so = sum("so"), bb = sum("bb"), h = sum("h"), hr = sum("hr"), er = sum("er");
      const bf = outs + h + bb; // batters faced not stored — close approximation
      out.push({
        ...base,
        g: sum("g"), gs: sum("gs"), ip: ip > 0 ? r1(ip) : null,
        w: sum("w"), l: sum("l"), sv: sum("sv"), hld: sum("hld"), so, bb, h, hr, er,
        era: ip > 0 ? r2((er * 9) / ip) : null,
        whip: ip > 0 ? r2((bb + h) / ip) : null,
        k9: ip > 0 ? r2((so * 9) / ip) : null,
        bb9: ip > 0 ? r2((bb * 9) / ip) : null,
        kPct: bf > 0 ? r3(so / bf) : null,
        bbPct: bf > 0 ? r3(bb / bf) : null,
      });
    }
  }

  return out.sort((a, b) => a.season - b.season); // earliest → latest
}

// ─── Helper: overlay Statcast-specific hitter fields from a Savant row ──────
function overlayStatcastHitter(base: Record<string, any>, savant: Record<string, any>) {
  const statcastFields = [
    "exitVelocity", "exitVelocity90", "barrelPct", "hardHitPct",
    "launchAngle", "sweetSpotPct", "sprintSpeed", "batSpeed",
    "xba", "xslg", "xwoba",
    "chaseRate", "whiffPct", "zoneContactPct",
  ];
  for (const field of statcastFields) {
    if (savant[field] != null && (base[field] == null || base[field] === 0)) {
      base[field] = savant[field];
    }
  }
}

// ─── Helper: overlay Statcast-specific pitcher fields from a Savant row ─────
function overlayStatcastPitcher(base: Record<string, any>, savant: Record<string, any>) {
  const statcastFields = [
    "avgFastballVelocity", "maxFastballVelocity", "avgSpinRate",
    "stuffPlus", "locationPlus", "pitchingPlus",
    "xera", "xba", "xwoba",
    "chaseRate", "whiffPct", "cswPct",
  ];
  for (const field of statcastFields) {
    if (savant[field] != null && (base[field] == null || base[field] === 0)) {
      base[field] = savant[field];
    }
  }
}

// ─── Helper: overlay MLB counting stats onto a base row ─────────────────────
function overlayMLBHitter(base: Record<string, any>, mlb: Record<string, any>) {
  const countingFields = [
    "pa", "ab", "hits", "doubles", "triples", "hr", "rbi", "runs",
    "sb", "cs", "bb", "so", "hbp", "games",
  ];
  for (const field of countingFields) {
    if (mlb[field] != null && (base[field] == null || base[field] === 0)) {
      base[field] = mlb[field];
    }
  }
  // Rate stats — fill if missing
  const rateFields = ["avg", "obp", "slg", "ops"];
  for (const field of rateFields) {
    if (mlb[field] != null && (base[field] == null || base[field] === 0)) {
      base[field] = mlb[field];
    }
  }
  // Fill team if missing
  if (mlb.team && !base.team) base.team = mlb.team;
}

function overlayMLBPitcher(base: Record<string, any>, mlb: Record<string, any>) {
  const countingFields = [
    "games", "gamesStarted", "wins", "losses", "saves", "holds",
    "ip", "so", "bb", "hitsAllowed", "hrAllowed", "er",
  ];
  for (const field of countingFields) {
    if (mlb[field] != null && (base[field] == null || base[field] === 0)) {
      base[field] = mlb[field];
    }
  }
  const rateFields = ["era", "whip"];
  for (const field of rateFields) {
    if (mlb[field] != null && (base[field] == null || base[field] === 0)) {
      base[field] = mlb[field];
    }
  }
  if (mlb.team && !base.team) base.team = mlb.team;
}

// ─── Helper: strip internal metadata from a season row ──────────────────────
export function stripMetadata(row: Record<string, any>): Record<string, any> {
  const { id, playerId, source, createdAt, updatedAt, ...rest } = row;
  return rest;
}

// ─── Helper: sacrifice flies in one season row ──────────────────────────────
/**
 * Season rows store no SF column, but they store the season's official OBP,
 * (H + BB + HBP) / (AB + BB + HBP + SF), so SF is recovered from it and
 * clamped to the PA left after AB, BB and HBP. Without an OBP the leftover PA
 * is used (SF plus the rare sacrifice bunt and catcher's interference).
 */
export function seasonSacFlies(s: Record<string, any>): number {
  const ab = Number(s.ab ?? 0), h = Number(s.hits ?? 0), bb = Number(s.bb ?? 0), hbp = Number(s.hbp ?? 0), pa = Number(s.pa ?? 0);
  const leftover = Math.max(0, pa - ab - bb - hbp);
  const obp = Number(s.obp);
  if (!(obp > 0) || h + bb + hbp <= 0) return leftover;
  const sf = Math.round((h + bb + hbp) / obp - (ab + bb + hbp));
  return Math.min(leftover, Math.max(0, sf));
}

// ─── Helper: weighted career average of a per-season rate ───────────────────
// For rates the season rows carry without their counts (wOBA, wRC+, plate
// discipline, batted-ball mix, FIP family): each season weighs by its playing
// time (PA or IP). Seasons missing the stat are left out of both sums.
function weightedCareer(seasons: Record<string, any>[], key: string, weight: (s: Record<string, any>) => number): number | null {
  let num = 0;
  let den = 0;
  for (const s of seasons) {
    const v = s[key];
    const w = weight(s);
    if (v == null || !Number.isFinite(Number(v)) || !(w > 0)) continue;
    num += Number(v) * w;
    den += w;
  }
  return den > 0 ? num / den : null;
}

/** True innings (6.1 = 6 1/3) from the stored IP notation. */
function inningsOf(ip: unknown): number {
  const n = Number(ip ?? 0);
  if (!(n > 0)) return 0;
  const full = Math.floor(n);
  return full + Math.round((n - full) * 10) / 3;
}

// ─── Helper: compute career hitting totals ──────────────────────────────────
export function computeHittingCareer(seasons: Record<string, any>[]): Record<string, any> | null {
  if (seasons.length === 0) return null;

  const countingFields = ["pa", "ab", "hits", "doubles", "triples", "hr", "rbi", "runs", "sb", "cs", "bb", "so", "hbp"];
  const career: Record<string, any> = {};

  for (const field of countingFields) {
    career[field] = seasons.reduce((sum, s) => sum + (s[field] ?? 0), 0);
  }
  career.sf = seasons.reduce((sum, s) => sum + seasonSacFlies(s), 0);

  // Compute rate stats from career totals. OBP is the scoring owner's
  // (H + BB + HBP) / (AB + BB + HBP + SF); it left SF out before Oct 2026.
  career.avg = career.ab > 0 ? career.hits / career.ab : null;
  career.obp = derivedStat("OBP", { AB: career.ab, H: career.hits, BB: career.bb, HBP: career.hbp, SF: career.sf });

  const totalBases = (career.hits - career.doubles - career.triples - career.hr)
    + career.doubles * 2
    + career.triples * 3
    + career.hr * 4;
  career.slg = career.ab > 0 ? totalBases / career.ab : null;
  career.ops = (career.obp ?? 0) + (career.slg ?? 0);

  // Advanced: exact from the career counts where the counts exist.
  career.iso = career.slg != null && career.avg != null ? career.slg - career.avg : null;
  career.kPct = career.pa > 0 ? career.so / career.pa : null;
  career.bbPct = career.pa > 0 ? career.bb / career.pa : null;
  const bipDen = career.ab - career.so - career.hr + career.sf;
  career.babip = bipDen > 0 ? (career.hits - career.hr) / bipDen : null;
  // The rest are PA-weighted season rates.
  const pa = (s: Record<string, any>) => Number(s.pa ?? 0);
  for (const key of ["woba", "chaseRate", "whiffPct", "groundBallPct", "lineDrivePct", "flyBallPct", "hrFbRate"]) {
    career[key] = weightedCareer(seasons, key, pa);
  }
  const wrc = weightedCareer(seasons, "wrcPlus", pa);
  career.wrcPlus = wrc != null ? Math.round(wrc) : null;

  // Sum WAR across seasons
  career.warFangraphs = seasons.reduce((sum, s) => sum + (s.warFangraphs ?? 0), 0);
  career.warFangraphs = Math.round(career.warFangraphs * 10) / 10;

  career.seasons = seasons.length;

  return career;
}

// ─── Helper: compute career pitching totals ─────────────────────────────────
export function computePitchingCareer(seasons: Record<string, any>[]): Record<string, any> | null {
  if (seasons.length === 0) return null;

  const countingFields = ["games", "gamesStarted", "wins", "losses", "saves", "holds", "so", "bb", "hitsAllowed", "hrAllowed", "er"];
  const career: Record<string, any> = {};

  for (const field of countingFields) {
    career[field] = seasons.reduce((sum, s) => sum + (s[field] ?? 0), 0);
  }

  // Sum IP (stored as a real, e.g. 6.1 means 6 and 1/3 innings)
  // Convert each IP value to true thirds, sum, then convert back
  let totalThirds = 0;
  for (const s of seasons) {
    const ip = s.ip ?? 0;
    const fullInnings = Math.floor(ip);
    const partialInnings = Math.round((ip - fullInnings) * 10);
    totalThirds += fullInnings * 3 + partialInnings;
  }
  career.ip = Math.floor(totalThirds / 3) + (totalThirds % 3) / 10;

  // Compute rate stats from career totals
  const totalInningsPrecise = totalThirds / 3;
  career.era = totalInningsPrecise > 0 ? (career.er * 9) / totalInningsPrecise : null;
  career.whip = totalInningsPrecise > 0 ? (career.bb + career.hitsAllowed) / totalInningsPrecise : null;
  career.k9 = totalInningsPrecise > 0 ? (career.so * 9) / totalInningsPrecise : null;
  career.bb9 = totalInningsPrecise > 0 ? (career.bb * 9) / totalInningsPrecise : null;
  career.hr9 = totalInningsPrecise > 0 ? (career.hrAllowed * 9) / totalInningsPrecise : null;

  // Advanced: the season rows carry rates without batters faced, so each
  // season weighs by its innings.
  const inn = (s: Record<string, any>) => inningsOf(s.ip);
  for (const key of ["fip", "xfip", "siera", "kPct", "bbPct", "kBbPct", "cswPct", "whiffPct", "chaseRate", "babip", "lobPct", "groundBallPct", "flyBallPct", "hrFbRate"]) {
    career[key] = weightedCareer(seasons, key, inn);
  }

  // Sum WAR across seasons
  career.warFangraphs = seasons.reduce((sum: number, s: Record<string, any>) => sum + (s.warFangraphs ?? 0), 0);
  career.warFangraphs = Math.round(career.warFangraphs * 10) / 10;

  career.seasons = seasons.length;

  return career;
}
