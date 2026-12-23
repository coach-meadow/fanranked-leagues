/**
 * The TV's feed for an auction held in the room: the lot up
 * for bid with its player and his rank on the draft's board, every team's money (auctionView's books, Max Bid held to a
 * hard cap's room), and every sale with its price and time, as plain data. Only what the room already shows goes out:
 * no user ids, no hidden bids (a room's bidding is open, every bid is the price).
 */
import { asc, eq, inArray } from "drizzle-orm";
import { hostedDraftSelectionsV2 } from "../../shared/models/hostedDraftsV2";
import { players } from "../../shared/models/players";
import { draftOptionsOf } from "../../shared/hosted/draftMath";
import { roomSettingsOf } from "../../shared/hosted/draftRoomSettings";
import { tvClubOf, type DraftTvAuctionData, type TvAuctionPlayer, type TvTeam } from "../../shared/hosted/draftTvBoard";
import type { HostedDb } from "./core/db";
import { auctionView } from "./auctionEngine";
import { resolveDraftPool, type PoolFilter } from "./pool";
import { draftPoolBoard } from "./draftPoolBoard";

// The lot player's rank on the draft's board reads the whole pool. A TV polls every three seconds, so the rank is kept
// per draft and player for five minutes (a rank on the whole board holds still as players are sold).
const RANK_TTL_MS = 5 * 60_000;
const rankCache = new Map<string, { at: number; rank: number | null }>();

async function boardRank(db: HostedDb, league: any, draft: any, playerId: string, taken: string[], now: number): Promise<number | null> {
  const key = `${draft.id}:${playerId}`;
  const hit = rankCache.get(key);
  if (hit && now - hit.at < RANK_TTL_MS) return hit.rank;
  let rank: number | null = null;
  try {
    const pool = await resolveDraftPool(draft.poolFilter as PoolFilter, { leagueId: draft.leagueId });
    const board = await draftPoolBoard(db, { league, draft, mineId: null, pool, taken: taken.map((id) => ({ playerId: id, franchiseId: "" })) }, async () => new Map());
    const row = board.rows.find((r) => String(r.id) === playerId);
    rank = row && Number.isFinite(Number(row.rank)) ? Number(row.rank) : null;
  } catch (e) {
    console.warn("[draft-tv] auction rank skipped:", (e as any)?.message ?? e);
  }
  if (rankCache.size > 500) rankCache.clear();
  rankCache.set(key, { at: now, rank });
  return rank;
}

/** The auction's feed, or null when the auction columns are not there. `teams` are the TV's own (colors, managers). */
export async function loadDraftTvAuction(db: HostedDb, x: { draft: any; league: any; teams: TvTeam[] }, now: number): Promise<DraftTvAuctionData | null> {
  const { draft, league, teams } = x;
  const view = await auctionView(db, draft.id, null);
  if (!view) return null;
  const times: { pickNo: number; createdAt: Date | string | null }[] = await (db as any).select({ pickNo: hostedDraftSelectionsV2.pickNo, createdAt: hostedDraftSelectionsV2.createdAt })
    .from(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.draftId, draft.id)).orderBy(asc(hostedDraftSelectionsV2.pickNo));
  const atOf = new Map(times.map((t) => [Number(t.pickNo), t.createdAt ? new Date(t.createdAt).getTime() : 0]));
  const lot = view.lot;
  const ids = Array.from(new Set([...view.selections.map((s) => String(s.playerId)), ...(lot?.playerId ? [lot.playerId] : [])]));
  const facts: any[] = ids.length ? await (db as any).select({ id: players.id, name: players.name, team: players.team, org: players.org, positions: players.positions }).from(players).where(inArray(players.id, ids)) : [];
  const factOf = new Map(facts.map((p) => [String(p.id), p]));
  const playerOf = (id: string): TvAuctionPlayer => {
    const p = factOf.get(id);
    return { id, name: p?.name ?? "Unknown Player", positions: Array.isArray(p?.positions) ? p.positions.map(String) : [], mlb: tvClubOf(p) };
  };
  const up = lot?.state === "bidding" && lot.playerId ? lot.playerId : null;
  return {
    kind: "auction",
    league: { name: league.name, seasonYear: league.seasonYear ?? null, kind: league.kind ?? null },
    draft: {
      id: draft.id, type: String(draft.type ?? "startup"), mode: String(draft.mode ?? "offline"), status: String(draft.status ?? "scheduled"),
      scheduledAt: draft.scheduledAt ? new Date(draft.scheduledAt).toISOString() : null, timezone: String(draft.timezone ?? "America/New_York"),
      room: roomSettingsOf(draftOptionsOf(draft).room),
    },
    settings: { budget: view.settings.budget, minBid: view.settings.minBid, increment: view.settings.increment, spots: view.spots },
    teams,
    books: Object.fromEntries(Object.entries(view.books).map(([id, b]) => [id, { spent: b.spent, filled: b.filled, left: b.left, maxBid: b.maxBid }])),
    lot: lot ? { state: lot.state, lotNo: lot.lotNo, nominator: lot.nominator, playerId: lot.playerId, nominatedBy: lot.nominatedBy, price: lot.price, leader: lot.leader } : null,
    lotPlayer: up ? { ...playerOf(up), rank: await boardRank(db, league, draft, up, view.selections.map((s) => String(s.playerId)), now) } : null,
    sales: view.selections.map((s) => ({ lotNo: s.pickNo, franchiseId: s.franchiseId, player: playerOf(String(s.playerId)), price: s.bid, at: atOf.get(s.pickNo) ?? 0, keeper: s.madeBy === "keeper" })),
    serverNow: now,
  };
}
