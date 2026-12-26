/**
 * Baseball ADP for the mock draft simulator.
 *
 * There is no FFC-style JSON feed for baseball. What we DO have is our own
 * ranking pipeline: four ADP sources (NFBC, CBS, Fantrax, ESPN) scraped into
 * ranking_entries, with the raw ADP float in the notes text —
 *   NFBC:  "ADP: 1.32 (1-3) [2026-03-23 to 2026-03-29]"   (min-max window)
 *   CBS:   "ADP: 100.0"
 * NFBC/Fantrax/ESPN go dormant outside draft season (NFBC's window is the
 * previous Mon-Sun of real drafts); CBS updates year-round. The board blends
 * NFBC with the side feeds that hold the current draft season, prefers NFBC's
 * float when it exists, and reports each counted source's as-of date so the
 * client can say how fresh the market is. A two-way pitcher with no market
 * reading is priced off Frank (see boardFromFeeds).
 *
 * σ (the bots' noise model): NFBC's observed min-max spread, (max-min)/4 —
 * the same role FFC's per-player stdev plays in football. Null when only
 * spread-less sources are present; the engine's fallback handles it.
 */
import { db } from "../db";
import { sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { rankingSources } from "@shared/schema";
import { siteSourceOnly } from "../storage/siteSources";
import { parseAdpNotes } from "@shared/baseball/adpNotes";
import { adpCoversSeason, adpFeedIsCurrent, adpSeasonOpenedOn } from "@shared/mockDraft/frankBoard";
import { TWO_WAY_PLAYERS } from "@shared/baseball/twoWayPlayers";
import { appDateString } from "../lib/timezone";
import { getPreseasonBoard } from "../hosted/frankPreseason";
import { draftShowsMarketAdp } from "@shared/hosted/leagueType";

export interface BaseballAdpPlayer {
  playerId: string;
  name: string;
  team: string | null;
  positions: string[];
  adp: number;
  adpStdev: number | null;
  /** Which sources contributed ("NFBC", "CBS", ...), or "Frank" for a two-way pitcher priced off Frank's board. */
  sources: string[];
  /** Each counted feed's own ADP, by feed name (DraftMachine's ADP menu, shared/mockDraft/adpSite.ts). */
  bySite?: Record<string, number>;
}

export interface BaseballAdpBoard {
  players: BaseballAdpPlayer[];
  /** Newest entry per source, ISO — the client shows the market's age. */
  asOf: Record<string, string>;
  generatedAt: string;
}

export const ADP_SOURCES: Record<string, string> = {
  "NFBC ADP": "NFBC",
  "CBS ADP": "CBS",
  "Fantrax ADP": "Fantrax",
  "ESPN ADP": "ESPN",
};

/** ranking_sources as the feed queries name it. Only FanRanked's own feeds count (siteSourceOnly): a member's board
 *  named like a feed never joins the market. */
export const rs = alias(rankingSources, "rs");

const CACHE_TTL_MS = 60 * 60 * 1000;
let cache: { at: number; promise: Promise<BaseballAdpBoard> } | null = null;

export function getBaseballAdp(): Promise<BaseballAdpBoard> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.promise;
  const entry = { at: Date.now(), promise: build() };
  entry.promise.catch(() => { if (cache === entry) cache = null; });
  cache = entry;
  return entry.promise;
}

/**
 * The market's ADP for a hosted draft's pool (the room's ADP column, and Best Value where the room reads it), by player
 * id, or null. It is the solo redraft mock's board: this blend, sent only to a draft that shows the market
 * (draftShowsMarketAdp: a full-season league's main draft, a dynasty startup included since Nov 30 2026) and only while
 * the feed holds NFBC drafts for the season being drafted. Before that the solo mock prices off Frank (frankBoard.ts),
 * so there is no market to show. Whether the room acts on it is the room's rule (bestOptions.ts: redraft mode only).
 */
export async function marketAdpForDraft(league: { kind?: string | null; leagueType?: string | null; seasonYear?: number | null }, draft: { type?: string | null }): Promise<Map<string, number> | null> {
  if (!draftShowsMarketAdp(league, draft.type)) return null;
  return marketAdpFor(await getBaseballAdp(), Number(league.seasonYear));
}

/** The board's ADP by player id when it holds NFBC drafts for `season` (adpCoversSeason), else null. Pure. */
export function marketAdpFor(board: Pick<BaseballAdpBoard, "players" | "asOf">, season: number): Map<string, number> | null {
  if (!Number.isInteger(season) || !adpCoversSeason(board.asOf, season)) return null;
  const out = new Map<string, number>();
  for (const p of board.players) if (Number.isFinite(p.adp)) out.set(p.playerId, p.adp);
  return out.size ? out : null;
}

/** One player's board ADP from his feeds' readings (at least one): NFBC's, the sharpest market, when it has one,
 *  else the mean of the rest, to two decimals. The live board and its history (adpHistory) both blend here. */
export function blendAdp(adps: ReadonlyArray<{ source: string; adp: number }>): number {
  const nfbc = adps.find((a) => a.source === "NFBC");
  const adp = nfbc ? nfbc.adp : adps.reduce((s, a) => s + a.adp, 0) / adps.length;
  return Math.round(adp * 100) / 100;
}

/** One row of an ADP feed, with its source's last change. */
export interface AdpFeedRow {
  source: string;
  player_id: string;
  rank: number;
  notes: string | null;
  scraped_player_name: string | null;
  updated_at: Date | string | null;
  last_changed_at: Date | string | null;
  name: string;
  team: string | null;
  positions: string[] | null;
}

async function build(): Promise<BaseballAdpBoard> {
  const r = await db.execute<AdpFeedRow & Record<string, unknown>>(sql`
    select rs.name as source, re.player_id, re.rank, re.notes, re.scraped_player_name, re.updated_at, rs.last_changed_at,
           p.name, p.team, p.positions
    from ranking_entries re
    join ranking_sources rs on rs.id = re.source_id
    join players p on p.id = re.player_id
    where rs.name in (${sql.join(Object.keys(ADP_SOURCES).map((n) => sql`${n}`), sql`, `)})
      and ${siteSourceOnly(rs)}
      and re.mode = 'season_long'`);
  return boardFromFeeds(r.rows, new Date(), await loadTwoWayFrankPrices());
}

/** A two-way pitcher's price off Frank's board. `adp` is the overall dollar rank, as on the Frank board (frankBoard.ts). */
export interface TwoWayFrankPrice {
  name: string;
  team: string | null;
  positions: string[];
  adp: number;
}

/** The two-way pitchers' prices by player id, off Frank's standard board. Empty outside the preseason (null). Pure. */
export function twoWayFrankPrices(
  board: { players: ReadonlyArray<{ id: string; name: string; team: string | null; pos: string[]; rk: number }> } | null,
): Map<string, TwoWayFrankPrice> {
  const out = new Map<string, TwoWayFrankPrice>();
  for (const { pitcherId } of TWO_WAY_PLAYERS) {
    const row = board?.players.find((p) => p.id === pitcherId);
    if (row) out.set(pitcherId, { name: row.name, team: row.team, positions: row.pos, adp: row.rk });
  }
  return out;
}

/** A failed read leaves the record on its feed reading rather than failing the board the drafts read. */
async function loadTwoWayFrankPrices(): Promise<Map<string, TwoWayFrankPrice>> {
  try {
    return twoWayFrankPrices(await getPreseasonBoard());
  } catch (e) {
    console.warn("[baseball-adp] Projected board read failed:", e instanceof Error ? e.message : e);
    return new Map();
  }
}

/**
 * The board from the feeds' rows. Pure. NFBC always counts; a side feed counts only while it holds the draft season
 * under way (adpFeedIsCurrent, the /adp page's rule), so last season's leftovers never price a player. Even then an
 * "unranked" row stays out, as on the /adp page: it is the scraper's penalty for a player the feed dropped, not a
 * price, and each new list carries it over, so it would come back the day the feed does. One exception: the two-way
 * rule needs both of a two-way player's records on the board (shared/mockDraft/twoWay.ts) and NFBC lists Ohtani once,
 * so a pitcher record with no reading that counts takes `twoWayFrank`, Frank's rank. Any real market
 * reading beats it. With no Frank price the record keeps its feed reading, so it never leaves the board.
 */
export function boardFromFeeds(
  rows: readonly AdpFeedRow[],
  now: Date = new Date(),
  twoWayFrank: ReadonlyMap<string, TwoWayFrankPrice> = new Map(),
): BaseballAdpBoard {
  const opened = adpSeasonOpenedOn(appDateString(now));
  const twoWayPitchers = new Set(TWO_WAY_PLAYERS.map((t) => t.pitcherId));

  interface Acc {
    name: string; team: string | null; positions: string[];
    adps: Array<{ source: string; adp: number }>;
    stdev: number | null;
    bySite: Record<string, number>;
  }
  const byPlayer = new Map<string, Acc>();
  const asOf: Record<string, string> = {};

  for (const row of rows) {
    const source = ADP_SOURCES[String(row.source)];
    const counts = source === "NFBC"
      || (adpFeedIsCurrent(row.last_changed_at, opened, now) && row.scraped_player_name !== "unranked");
    if (!counts && (!twoWayPitchers.has(row.player_id) || twoWayFrank.has(row.player_id))) continue;
    const updated = row.updated_at ? new Date(row.updated_at).toISOString() : null;
    if (counts && updated && (!asOf[source] || updated > asOf[source])) asOf[source] = updated;

    const parsed = parseAdpNotes(row.notes);
    // The rank column is the source's ADP ORDER — an honest integer stand-in
    // when the float never made it into notes (ESPN).
    const adp = parsed?.adp ?? Number(row.rank);
    if (!Number.isFinite(adp)) continue;

    let acc = byPlayer.get(row.player_id);
    if (!acc) {
      acc = { name: row.name, team: row.team ?? null, positions: row.positions ?? [], adps: [], stdev: null, bySite: {} };
      byPlayer.set(row.player_id, acc);
    }
    acc.adps.push({ source, adp });
    // An "unranked" row is the scraper's penalty, not a price the site shows, even on NFBC.
    if (counts && row.scraped_player_name !== "unranked") acc.bySite[source] = adp;
    if (source === "NFBC" && parsed?.min != null && parsed?.max != null && parsed.max > parsed.min) {
      acc.stdev = Math.round(((parsed.max - parsed.min) / 4) * 100) / 100;
    }
  }

  for (const [playerId, price] of Array.from(twoWayFrank.entries())) {
    if (byPlayer.has(playerId)) continue;
    byPlayer.set(playerId, {
      name: price.name, team: price.team, positions: price.positions, adps: [{ source: "Projected", adp: price.adp }], stdev: null, bySite: {},
    });
  }

  const players: BaseballAdpPlayer[] = [];
  for (const [playerId, acc] of Array.from(byPlayer.entries())) {
    players.push({
      playerId,
      name: acc.name,
      team: acc.team,
      positions: acc.positions,
      adp: blendAdp(acc.adps),
      adpStdev: acc.stdev,
      sources: Array.from(new Set(acc.adps.map((a) => a.source))),
      bySite: acc.bySite,
    });
  }
  players.sort((a, b) => a.adp - b.adp || a.name.localeCompare(b.name));

  return { players, asOf, generatedAt: new Date().toISOString() };
}
