/**
 * Eligible positions per player for a hosted league: the I/O wrapper over the
 * one position engine (shared/baseball/positionEligibility.ts). Used by the
 * day view, the slot-move route, the available board and lineups so every one
 * of them agrees on who may play where.
 *
 * A league on FanRanked Standard plays the sitewide positions (players.positions,
 * which the nightly engine writes), so it reads no games at all, unless it is
 * still playing a season older than the sitewide list. A league with
 * its own numbers runs the engine on player_position_games for seasons
 * seasonYear - 2 .. seasonYear (a 2027 league reads 2026 games as last season),
 * honouring position_overrides, with players.positions as the last resort.
 * Leagues with LF / CF / RF slots also earn those spots from games at each.
 */
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { players } from "../../shared/models/players";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { playerPositionEligibility, playerPositionGames, positionOverrides } from "../../shared/models/positionEligibility";
import { resolveRules, type EligibilityRules, type LeagueRules } from "@shared/hosted/rules";
import { hasSplitOutfieldSlots, normalizeCustomSlots } from "@shared/hosted/rosterSlots";
import { applyPositionOverrides } from "@shared/hosted/commishOverrides";
import {
  STANDARD_LEAGUE_ELIGIBILITY,
  diffLeaguePositions,
  isStandardLeagueEligibility,
  leaguePositions,
  mlbGamesIn,
  profileFromLeagueRules,
  splitOutfieldEarned,
  withSplitOutfield,
  type EligibilityInput,
  type EligibilityPreview,
  type GameLevel,
  type PositionGameRow,
  type RawPosition,
} from "@shared/baseball/positionEligibility";
import { twoWayFor } from "@shared/baseball/twoWayPlayers";
import type { HostedDb } from "./core/db";
import { twoWayRule, partnerOf, mergeTwoWayPositions } from "./twoWay";
import { tableExists } from "./schemaProbe";

export function leagueRules(league: { settings: any }): LeagueRules {
  return resolveRules(league?.settings?.rules);
}

/** True when the league's starting slots (or a custom slot) include LF, CF or RF. */
export function leagueSplitsOutfield(settings: any): boolean {
  const slots = { ...(settings?.game?.rosterSlots ?? {}), ...(settings?.roster?.slots ?? {}) };
  return hasSplitOutfieldSlots(slots, normalizeCustomSlots(settings?.roster?.customSlots ?? settings?.customSlots));
}

interface PlayerRow { id: string; name?: string | null; team?: string | null; positions: string[] | null; mlbamId: string | null }

const upper = (list: readonly string[] | null | undefined) => (list ?? []).map((p) => String(p).toUpperCase());

const GAMES_TTL_MS = 10 * 60 * 1000;
/** Stored games change once a night, so reads are cached per season window for ten minutes, by player. */
const gamesCache = new Map<string, { at: number; byPlayer: Map<string, PositionGameRow[]>; asked: Set<string>; queue: Promise<void> }>();

/** player_position_games for seasons from..to, by player. Empty when 0106 is not applied (every player then keeps his sitewide list). */
export async function gamesFor(db: HostedDb, ids: string[], from: number, to: number): Promise<Map<string, PositionGameRow[]>> {
  if (ids.length === 0 || !(await tableExists(db, "player_position_games"))) return new Map();
  const key = `${from}-${to}`;
  let c = gamesCache.get(key);
  if (!c || Date.now() - c.at > GAMES_TTL_MS) { c = { at: Date.now(), byPlayer: new Map(), asked: new Set(), queue: Promise.resolve() }; gamesCache.set(key, c); }
  const cache = c;
  // One read at a time per window, so two callers never load (and append) the same player twice.
  const read = cache.queue.then(async () => {
    const missing = ids.filter((id) => !cache.asked.has(id));
    for (let i = 0; i < missing.length; i += 2000) {
      const slice = missing.slice(i, i + 2000);
      const rows = await (db as any).select().from(playerPositionGames)
        .where(and(inArray(playerPositionGames.playerId, slice), gte(playerPositionGames.season, from), lte(playerPositionGames.season, to)));
      for (const g of rows) {
        const list = cache.byPlayer.get(g.playerId) ?? [];
        list.push({ season: g.season, level: g.level as GameLevel, position: g.position as RawPosition, games: g.games, gamesStarted: g.gamesStarted, reliefAppearances: g.reliefAppearances });
        cache.byPlayer.set(g.playerId, list);
      }
      for (const id of slice) cache.asked.add(id);
    }
  });
  cache.queue = read.catch(() => {});
  await read;
  const out = new Map<string, PositionGameRow[]>();
  for (const id of ids) { const g = cache.byPlayer.get(id); if (g) out.set(id, g); }
  return out;
}

let sitewide: { at: number; season: number | null } | null = null;

/**
 * The eligibility season players.positions holds (the newest standard rows the
 * nightly engine wrote; 2027 once the 2026 regular season ended). Null before
 * 0106 or the first run. Cached ten minutes.
 */
async function sitewideSeason(db: HostedDb): Promise<number | null> {
  if (sitewide && Date.now() - sitewide.at < GAMES_TTL_MS) return sitewide.season;
  let season: number | null = null;
  if (await tableExists(db, "player_position_eligibility")) {
    const [r] = await (db as any).select({ s: sql<number | null>`max(${playerPositionEligibility.season})` }).from(playerPositionEligibility).where(eq(playerPositionEligibility.profile, "standard"));
    season = r?.s != null ? Number(r.s) : null;
  }
  sitewide = { at: Date.now(), season };
  return season;
}

/** Tests: forget the cached games and sitewide season. */
export function resetEligibilityCaches(): void { gamesCache.clear(); sitewide = null; previewCache.clear(); }

/** True when a season's FanRanked Standard positions are the sitewide list (players.positions), not an older season's. */
async function sitewideFor(db: HostedDb, season: number): Promise<boolean> {
  const s = await sitewideSeason(db);
  return s == null || season >= s;
}

async function overridesFor(db: HostedDb, ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (ids.length === 0 || !(await tableExists(db, "position_overrides"))) return out;
  for (let i = 0; i < ids.length; i += 2000) {
    const rows = await (db as any).select().from(positionOverrides).where(inArray(positionOverrides.playerId, ids.slice(i, i + 2000)));
    for (const o of rows) out.set(o.playerId, o.positions);
  }
  return out;
}

function engineInput(p: PlayerRow, season: number, games: Map<string, PositionGameRow[]>, overrides: Map<string, string[]>): EligibilityInput {
  const tw = twoWayFor(p.id);
  return {
    season,
    games: games.get(p.id) ?? [],
    side: tw ? (p.id === tw.pitcherId ? "pitcher" : "hitter") : null,
    override: overrides.get(p.id) ?? null,
    manual: p.positions ?? [],
  };
}

/**
 * playerId -> positions under the league's rules for these players. A
 * Standard league in the sitewide season plays players.positions as they stand
 * (plus LF / CF / RF from games when the league has those slots). A custom
 * league, or a Standard league still playing an older season (a 2026 league
 * finishing its playoffs after the site moved to 2027), runs the engine.
 */
async function positionsUnder(db: HostedDb, rows: PlayerRow[], e: EligibilityRules, season: number, splitOutfield: boolean): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const sitewideList = isStandardLeagueEligibility(e) && (await sitewideFor(db, season));
  if (sitewideList && !splitOutfield) { for (const r of rows) out.set(r.id, upper(r.positions)); return out; }
  // The sitewide list reads games only for the outfielders whose spot the league splits.
  const need = sitewideList ? rows.filter((r) => upper(r.positions).includes("OF")) : rows;
  const ids = need.map((r) => r.id);
  const [games, overrides] = await Promise.all([gamesFor(db, ids, season - 2, season), sitewideList ? Promise.resolve(new Map<string, string[]>()) : overridesFor(db, ids)]);
  const profile = profileFromLeagueRules(e);
  for (const r of rows) {
    if (sitewideList) {
      const base = upper(r.positions);
      out.set(r.id, base.includes("OF") ? withSplitOutfield(base, splitOutfieldEarned(engineInput(r, season, games, overrides), profile)) : base);
    } else {
      out.set(r.id, leaguePositions(engineInput(r, season, games, overrides), e, { splitOutfield }));
    }
  }
  return out;
}

/** playerId -> eligible positions in this league: what he earned, with any commissioner override on top. Lineups, the board and the draft read this. */
export async function eligiblePositionsFor(db: HostedDb, league: { settings: any; seasonYear: number }, playerIds: string[]): Promise<Map<string, string[]>> {
  return applyPositionOverrides(await earnedPositionsFor(db, league, playerIds), league.settings);
}

/** playerId -> the positions he earned under the league's rules, with no commissioner override. */
export async function earnedPositionsFor(db: HostedDb, league: { settings: any; seasonYear: number }, playerIds: string[]): Promise<Map<string, string[]>> {
  if (playerIds.length === 0) return new Map();
  // Two-way rule (plan 7.9): fetch the partner record so its positions fold into the one roster record.
  const twoWay = twoWayRule(league.settings);
  const partners = playerIds.map((id) => partnerOf(id, twoWay)).filter((x): x is string => !!x && !playerIds.includes(x));
  const wanted = [...playerIds, ...partners];
  const rows: PlayerRow[] = await (db as any).select({ id: players.id, positions: players.positions, mlbamId: players.mlbamId }).from(players).where(inArray(players.id, wanted));
  const out = await positionsUnder(db, rows, leagueRules(league).eligibility, league.seasonYear, leagueSplitsOutfield(league.settings));
  return mergeTwoWayPositions(out, playerIds, twoWay);
}

/**
 * Rows' positions as this league plays them, where the league has LF / CF / RF spots: the draft room's pool, its
 * rostered rows and its drafted players. The league's own earned positions, before any commissioner override, which the
 * room lays on itself (withOverridePositions). Every other league's rows come back as they are, and a player the read
 * has no row for keeps his.
 */
export async function withLeagueOutfield<T extends { positions?: string[] | null }>(db: HostedDb, league: { settings: any; seasonYear: number }, rows: T[], idOf: (r: T) => string): Promise<T[]> {
  if (!rows.length || !leagueSplitsOutfield(league.settings)) return rows;
  const earned = await earnedPositionsFor(db, league, rows.map(idOf));
  return rows.map((r) => { const pos = earned.get(idOf(r)); return pos?.length ? { ...r, positions: pos } : r; });
}

// ── Who Changes (the commissioner's preview) ────────────────────────────────

const PREVIEW_TTL_MS = 2 * 60 * 1000;
const previewCache = new Map<string, { at: number; value: EligibilityPreview }>();

/**
 * The players a preview compares: the league's rostered players when it has
 * any, else everyone with MLB games last season (the draft pool).
 */
async function previewUniverse(db: HostedDb, leagueId: string | null, season: number): Promise<{ rows: PlayerRow[]; universe: EligibilityPreview["universe"] }> {
  const cols = { id: players.id, name: players.name, team: players.team, positions: players.positions, mlbamId: players.mlbamId };
  if (leagueId) {
    const rostered = await (db as any).selectDistinct({ playerId: hostedRosters.playerId }).from(hostedRosters).where(inArray(hostedRosters.leagueId, [leagueId]));
    const ids = rostered.map((r: any) => String(r.playerId));
    if (ids.length) return { rows: await (db as any).select(cols).from(players).where(inArray(players.id, ids)), universe: "rostered" };
  }
  if (!(await tableExists(db, "player_position_games"))) return { rows: [], universe: "pool" };
  const pool = await (db as any).selectDistinct({ playerId: playerPositionGames.playerId }).from(playerPositionGames)
    .where(and(eq(playerPositionGames.season, season - 1), eq(playerPositionGames.level, "MLB")));
  const ids = pool.map((r: any) => String(r.playerId));
  const out: PlayerRow[] = [];
  for (let i = 0; i < ids.length; i += 2000) out.push(...await (db as any).select(cols).from(players).where(inArray(players.id, ids.slice(i, i + 2000))));
  return { rows: out, universe: "pool" };
}

/**
 * Who Changes: proposed eligibility rules against the sitewide positions for
 * the league's players (or the draft pool). Outfield spots stay combined so
 * both sides read alike. Cached two minutes per league and rules.
 */
export async function previewEligibility(db: HostedDb, opts: { leagueId: string | null; seasonYear: number; eligibility: unknown }): Promise<EligibilityPreview> {
  const e = resolveRules({ eligibility: opts.eligibility as any }).eligibility;
  const key = `${opts.leagueId ?? "pool"}:${opts.seasonYear}:${JSON.stringify(e)}`;
  const hit = previewCache.get(key);
  if (hit && Date.now() - hit.at < PREVIEW_TTL_MS) return hit.value;
  const season = opts.seasonYear;
  const { rows, universe } = await previewUniverse(db, opts.leagueId, season);
  // Everywhere Else = FanRanked Standard for the league's season: players.positions, or the engine for an older season.
  const [inLeague, standard, games] = await Promise.all([
    positionsUnder(db, rows, e, season, false),
    positionsUnder(db, rows, STANDARD_LEAGUE_ELIGIBILITY, season, false),
    gamesFor(db, rows.map((r) => r.id), season - 2, season),
  ]);
  const diff = diffLeaguePositions(rows.map((r) => ({
    name: r.name ?? r.id,
    team: r.team ?? null,
    everywhere: standard.get(r.id) ?? upper(r.positions),
    inLeague: inLeague.get(r.id) ?? [],
    mlbGames: mlbGamesIn(games.get(r.id) ?? [], season - 1),
  })));
  const value: EligibilityPreview = { ...diff, season, universe };
  if (previewCache.size > 200) previewCache.clear();
  previewCache.set(key, { at: Date.now(), value });
  return value;
}
