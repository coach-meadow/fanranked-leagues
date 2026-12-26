/**
 * The season league draft room's stat lines and tiers on the server, for the app's draft pool
 * (server/mobile/appDraft.ts). The website's room works the same numbers out in the browser: its useRoomStats hook
 * fetches Frank's player values for the room's shape (POST /api/projections/player-values, computePublicPlayerValues)
 * and lays them out with shared/mockDraft/statsTable.ts; its useRoomTiers hook tiers the room's pool with
 * shared/mockDraft/roomTiers.ts. Here the fetch runs on the server through the same call, kept per league shape, and
 * every number and tier comes from those same shared owners, so the phone prints what the website prints.
 *
 * Only a season league's startup or rookie snake draft in the live room has them (LiveMockDraft's `season` room); an
 * auction, a supplemental or reserve draft keeps the classic room, which shows neither.
 */
import { leagueRosterSlotsOf, normalizeCustomSlots } from "@shared/hosted/rosterSlots";
import { SPORTS } from "@shared/constants/sports";
import { ledgerBook } from "@shared/mockDraft/formatImpact";
import { liveRoomSlots } from "@shared/mockDraft/liveRoomSlots";
import { bookFromPlayerValues, projectionRequestFor, type PlayerValuesLike, type ProjectionBook } from "@shared/mockDraft/pickImpact";
import { BASEBALL_ROOM_CHIPS, livePoolPlayer, roomTierBook, type LivePoolRow, type RoomTierBook } from "@shared/mockDraft/roomTiers";
import {
  lastSeasonsLedgerBook, rowCells, rowSide, roomStatColumns, seasonLedgerBook, statSourceLabel, statSourceOptions,
  withPlayingTime, type LedgerBook, type RoomStatColumns, type SeasonValuesLike, type StatSide, type StatSource,
  type StatSourceOption,
} from "@shared/mockDraft/statsTable";
import { recentCompletedMlbSeasons } from "@shared/hosted/calendar";
import { etDate } from "@shared/hosted/etTime";
import { getLastSeasonsLedger, LAST_SEASONS_COUNT, computePublicPlayerValues } from "./frankValues";
import { createBoundedCache } from "../cache";
import { type RoomLeague, type RoomDraft, seasonLiveRoom } from "./draftRoomStats";

// ── Frank's projections for the room ─────────────────────────────────────────

/** Frank's projected lines (ledger keys) and dollars by player id for one league shape, and the season they are for. */
export interface RoomProjections {
  season: number;
  /** "preseason" (next season's full-season lines) or "ros" (rest of this season), as the values call answered. */
  basis: string | null;
  dollars: ReadonlyMap<string, number>;
  book: LedgerBook;
  /** Frank's lines as the values call answered them (bookFromPlayerValues), which Pick Impact reads (the app's draft help). */
  lines: ProjectionBook;
}

/**
 * The room's roster shape as its slot counts (the board's config and the values call read it): the league's starting
 * seats and bench as the detail route sends them (GET /api/hosted/drafts/:id league.rosterSlots, customSlots), else one
 * bench seat a round.
 */
export function roomSlots(league: RoomLeague, draft: Pick<RoomDraft, "rounds">): Record<string, number> {
  const s = league.settings ?? {};
  return liveRoomSlots(leagueRosterSlotsOf(s) as Record<string, number> | null, normalizeCustomSlots(s?.roster?.customSlots ?? s?.customSlots), draft.rounds) ?? { BN: draft.rounds };
}

/** The values call's request for the room's shape: its team count and starting seats (projectionRequestFor). */
function roomProjectionRequest(league: RoomLeague, draft: RoomDraft) {
  const order = Array.isArray(draft.draftOrder) ? draft.draftOrder : [];
  return projectionRequestFor({ teams: order.length, slots: roomSlots(league, draft) });
}

const PROJECTIONS_TTL_MS = 30 * 60_000;
const PROJECTIONS_MAX = 64;
const projectionsCache = new Map<string, { at: number; value: Promise<RoomProjections | null> }>();
export const resetRoomProjections = () => projectionsCache.clear();

/**
 * Frank's player values priced for the league's team count and starting seats (projectionRequestFor over liveRoomSlots,
 * the room's own shape), as the website's room asks for them. Null outside the season live room.
 */
export async function roomProjections(league: RoomLeague, draft: RoomDraft, auction: boolean): Promise<RoomProjections | null> {
  if (!seasonLiveRoom(league, draft, auction)) return null;
  return shapeProjections(roomProjectionRequest(league, draft));
}

/**
 * Frank's player values for one league shape (projectionRequestFor: a team count and its starting seats), through the
 * values call the website's rooms make (POST /api/projections/player-values, computePublicPlayerValues): a season league's room and the app's mock
 * drafts both read it. Kept half an hour per shape (the website's room keeps its answer an hour); a failed read is not
 * kept. Null when the call answers no season.
 */
export function shapeProjections(req: ReturnType<typeof projectionRequestFor>): Promise<RoomProjections | null> {
  const key = JSON.stringify(req);
  const hit = projectionsCache.get(key);
  if (hit && Date.now() - hit.at < PROJECTIONS_TTL_MS) return hit.value;
  const value = (async () => {
    const resp = (await computePublicPlayerValues(req)) as PlayerValuesLike & { season?: number; basis?: string };
    if (typeof resp?.season !== "number") return null;
    const { book, dollars } = bookFromPlayerValues(resp);
    // ledgerBook's lines are projectedLedgerLine's StatLines (its PlayerLines type is the looser projection shape), as the room reads them.
    return { season: resp.season, basis: resp.basis ?? null, dollars, book: ledgerBook(book) as LedgerBook, lines: book };
  })();
  if (projectionsCache.size >= PROJECTIONS_MAX) projectionsCache.clear();
  projectionsCache.set(key, { at: Date.now(), value });
  value.catch(() => { if (projectionsCache.get(key)?.value === value) projectionsCache.delete(key); });
  return value;
}

// ── Stat lines ───────────────────────────────────────────────────────────────

/** The stat columns a room's list shows and what its numbers are. */
export interface RoomStatLines {
  /** The phone list's columns (the website's room on a phone): the league's own categories, at bats and innings first. */
  columns: RoomStatColumns;
  /** What the numbers are: "2027 Projections", or "Rest of Season Projections" in season. */
  label: string;
  book: LedgerBook;
}

/** The room's stat columns for the league's scoring over Frank's lines, as the website's room lays them out on a phone. */
export function roomStatLines(scoring: unknown, proj: RoomProjections): RoomStatLines {
  const options = statSourceOptions({ projSeason: proj.season, projBasis: proj.basis });
  return { columns: withPlayingTime(roomStatColumns(scoring)), label: statSourceLabel(options, "projections"), book: proj.book };
}

// ── The Stats menu: 2027 Projections, 2026 Stats, Last 3 Years ───────────────

/**
 * The room's other two sources (useRoomStats in the website's room), each loaded only when a manager picks it and kept
 * on the server as the website keeps it in the browser, an hour: last season's real lines through the same values call
 * with basis "actuals" (kept per league shape), and the last three completed seasons combined (the same for every room,
 * kept per season set). A failed read is not kept.
 */
const SOURCE_TTL_MS = 60 * 60_000;
const sourceCache = createBoundedCache<{ book: LedgerBook; seasons: number[] }>({ name: "draft-room-stat-sources", maxEntries: 32 });

/**
 * The stat lines a room's table reads for one source of its Stats menu, with the menu and the chosen source's label
 * ("2026 Stats", "2024 to 2026 Stats"), as the website's room titles them. Null outside the season live room or when
 * Frank's projections (which name the menu's years) cannot be read.
 */
export async function roomSourceLines(league: RoomLeague, draft: RoomDraft, proj: RoomProjections | null, source: StatSource): Promise<RoomStatLines & { options: StatSourceOption[]; source: StatSource } | null> {
  if (!proj) return null;
  const columns = withPlayingTime(roomStatColumns(league.settings?.scoring));
  if (source === "projections") {
    const options = statSourceOptions({ projSeason: proj.season, projBasis: proj.basis });
    return { columns, label: statSourceLabel(options, "projections"), book: proj.book, options, source };
  }
  if (source === "season") {
    const req = roomProjectionRequest(league, draft);
    const read = await sourceCache.getOrCompute(`season:${JSON.stringify(req.config)}`, SOURCE_TTL_MS, async () => {
      const resp = (await computePublicPlayerValues({ basis: "actuals", config: req.config })) as SeasonValuesLike;
      return { book: seasonLedgerBook(resp), seasons: typeof resp?.season === "number" ? [resp.season] : [] };
    });
    const options = statSourceOptions({ projSeason: proj.season, projBasis: proj.basis, statsSeason: read.seasons[0] ?? null });
    return { columns, label: statSourceLabel(options, "season"), book: read.book, options, source };
  }
  const seasons = recentCompletedMlbSeasons(etDate(Date.now()), LAST_SEASONS_COUNT);
  const read = await sourceCache.getOrCompute(`last3:${seasons.join("-")}`, SOURCE_TTL_MS, async () => {
    const resp = await getLastSeasonsLedger(seasons);
    return { book: lastSeasonsLedgerBook(resp), seasons: resp.seasons };
  });
  const options = statSourceOptions({ projSeason: proj.season, projBasis: proj.basis });
  return { columns, label: statSourceLabel(options, "last3", read.seasons), book: read.book, options, source };
}

/**
 * One player's line under a position chip: the side it reads (a pitcher-only player pitches, everyone else hits; a
 * pitcher chip reads pitching) and its cells under that side's columns, printed as the room prints them ("-" for none).
 */
export function roomStatCells(lines: RoomStatLines, row: LivePoolRow, position: string): { side: StatSide; cells: string[] } {
  const p = livePoolPlayer(row, SPORTS.baseball.fallbackPosition);
  const side = rowSide(p, "all", position);
  const cells = rowCells(lines.columns, lines.book, p, side === "pitching" ? "pitchers" : "hitters", position).map((c) => c.text);
  return { side, cells };
}

// ── Tiers ────────────────────────────────────────────────────────────────────

/**
 * The board's tiers, as the website's room tiers its pool: the available rows and every drafted player (his place on the
 * board from the pool's pickedRanks; his positions from the players table, as the draft detail's playersById sends them).
 * A drafted player with no place on the board (a keeper off the board, a forfeit) has no tier and moves no one's.
 */
export function roomBoardTiers(rows: readonly LivePoolRow[], drafted: readonly { id: string; rank: number | null; positions: string[] | null }[]): RoomTierBook {
  const fallback = SPORTS.baseball.fallbackPosition;
  const pool = rows.map((r) => livePoolPlayer(r, fallback));
  const seen = new Set(pool.map((p) => p.id));
  for (const d of drafted) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    pool.push(livePoolPlayer({ id: d.id, name: d.id, positions: d.positions ?? [], rank: d.rank }, fallback));
  }
  return roomTierBook({ pool, available: rows.map((r) => r.id) }, "baseball");
}

/** The tier view a position filter reads: its own chip where the website's room has one, else the whole board's. */
export const roomTierChip = (position: string): string => (BASEBALL_ROOM_CHIPS.includes(position) ? position : "ALL");
