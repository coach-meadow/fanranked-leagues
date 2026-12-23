/**
 * What the draft room lists: the player pool with its columns, values, rank boards and stats, and the draft's CSV
 * export (FR-DFT-11).
 */
import { valuePlaces } from "../hosted/valueOrder";
import { Router } from "express";
import { and, asc, eq } from "drizzle-orm";
import { isPublicRoom } from "@shared/hosted/publicRooms";
import { hostedDraftSelections, hostedDraftQueues, players } from "@shared/schema";
import { hostedDraftsV2, hostedDraftSelectionsV2 } from "../../shared/models/hostedDraftsV2";
import { isFootballKind } from "@shared/hosted/funRules";
import { outsideRules } from "@shared/hosted/outsideRules";
import { draftPoolTags } from "../hosted/draftPoolTags";
import { draftPoolBoard, heldOffBoard, rosteredBoardRows, mlbScopeRows } from "../hosted/draftPoolBoard";
import { roomPoolExtras } from "../hosted/roomBoard";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { isAuctionDraft } from "../hosted/draftLaunch";
import { countDraftRead } from "../hosted/draftReadMeter";
import { boardPlaces, placesBeside, resolveDraftPool, type PoolFilter } from "../hosted/pool";
import { roomLeagueDollars } from "../hosted/draftRoomStats";
import { getPlayersWithRankings } from "../storage/players.storage";
import { staffOrder } from "../storage/userBoards.storage";
import { auctionOn } from "../hosted/auctionEngine";
import { outsideGame } from "../hosted/outsideGame";
import { replyFailed } from "./hostedMember";
import { draftMemberOrReply, roomClosed, rankingsRead } from "./hostedRequest";
import { addOnGame } from "../hosted/addOnGames";

const router = Router();

router.get("/api/hosted/drafts/:id/export.csv", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    // WP4 4.4: an auction's board (hostedDraftSelectionsV2, migration 0067) carries each lot's price and years.
    const auction = (await auctionOn(db as any))
      && (await db.select({ format: hostedDraftsV2.format }).from(hostedDraftsV2).where(eq(hostedDraftsV2.id, dm.draft.id)))[0]?.format === "auction";
    const base = {
      playerName: players.name,
      team: players.team,
      positions: players.positions,
      mlbamId: players.mlbamId,
    };
    const selections: { pickNo: number; round: number; slotInRound: number; franchiseId: string; playerId: string; playerName: string | null; team: string | null; positions: unknown; mlbamId: number | string | null; bid?: string | number | null; years?: number | null }[] = auction
      ? await db
        .select({ pickNo: hostedDraftSelectionsV2.pickNo, round: hostedDraftSelectionsV2.round, slotInRound: hostedDraftSelectionsV2.slotInRound, franchiseId: hostedDraftSelectionsV2.franchiseId, playerId: hostedDraftSelectionsV2.playerId, bid: hostedDraftSelectionsV2.bid, years: hostedDraftSelectionsV2.years, ...base })
        .from(hostedDraftSelectionsV2)
        .leftJoin(players, eq(players.id, hostedDraftSelectionsV2.playerId))
        .where(eq(hostedDraftSelectionsV2.draftId, dm.draft.id))
        .orderBy(asc(hostedDraftSelectionsV2.pickNo))
      : await db
        .select({ pickNo: hostedDraftSelections.pickNo, round: hostedDraftSelections.round, slotInRound: hostedDraftSelections.slotInRound, franchiseId: hostedDraftSelections.franchiseId, playerId: hostedDraftSelections.playerId, ...base })
        .from(hostedDraftSelections)
        .leftJoin(players, eq(players.id, hostedDraftSelections.playerId))
        .where(eq(hostedDraftSelections.draftId, dm.draft.id))
        .orderBy(asc(hostedDraftSelections.pickNo));
    const fname = new Map(dm.franchises.map((f) => [f.id, f.name]));
    const esc = (v: unknown) => {
      const s = String(v ?? "");
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    // Football (playoff spec X9): one position (the primary one the pick rule counts) and the NFL team; no MLBAM id.
    const lines = isFootballKind(dm.league.kind) ? [
      "overall_pick,round,pick_in_round,team,player,position,nfl_team,player_id",
      ...selections.map((s) => [
        s.pickNo, s.round, s.slotInRound, fname.get(s.franchiseId) ?? s.franchiseId,
        s.playerName ?? s.playerId, outsideRules().primaryPosition(Array.isArray(s.positions) ? (s.positions as string[]) : []) ?? "",
        s.team ?? "", s.playerId,
      ].map(esc).join(",")),
    ] : [
      `overall_pick,round,pick_in_round,team,player,positions,mlb_team,${auction ? "price,years," : ""}player_id,mlbam_id`,
      ...selections.map((s) => [
        s.pickNo, s.round, s.slotInRound, fname.get(s.franchiseId) ?? s.franchiseId,
        s.playerName ?? s.playerId, Array.isArray(s.positions) ? (s.positions as string[]).join("/") : "",
        s.team ?? "", ...(auction ? [s.bid ?? "", s.years ?? ""] : []), s.playerId, s.mlbamId ?? "",
      ].map(esc).join(",")),
    ];
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="draft-${dm.draft.id.slice(0, 8)}.csv"`);
    res.send(lines.join("\n"));
  } catch (err) { replyFailed(res, err, "[hosted] export error:", "Failed to export"); }
});

// ── Draft pool for the room UI (ranked, with FanRanked context) ─────────────

/** Format-specific draft-room columns (spec §8 item 2): Long Ball distance, Playoff Draft opponent/bye, a room's Frank points and consensus rank (F4b). */
async function funPoolExtras(league: { kind?: string | null; seasonYear: number; settings: any }, ids: string[]): Promise<Map<string, any>> {
  try {
    if (isPublicRoom(league.settings)) return await roomPoolExtras(league, ids);
    return await addOnGame(league.kind)?.draftRoomColumns?.(db as any, league, ids) ?? new Map();
  } catch (e) { console.warn("[hosted] funPoolExtras:", e); return new Map(); }
}

router.get("/api/hosted/drafts/:id/pool", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    // Draft Rankings on My Team: a manager with a team reads the pool before the room opens.
    if (!rankingsRead(dm, req) && roomClosed(dm, req, res)) return;
    countDraftRead(dm.draft.id, "pool", req.user.id);
    const pool = await resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId });
    const taken = await db
      .select({ playerId: hostedDraftSelections.playerId, franchiseId: hostedDraftSelections.franchiseId })
      .from(hostedDraftSelections)
      .where(eq(hostedDraftSelections.draftId, dm.draft.id));
    // A Football Playoff Draft's pool is football players by players.id in its frozen Frank order (spec 10.5, D3b).
    if (isFootballKind(dm.league.kind)) {
      const takenIds = new Set(taken.map((t) => t.playerId));
      const room = await outsideGame().roomPool(db as any, dm.league, dm.draft, pool.rankedIds.filter((id) => !takenIds.has(id)), dm.mine?.id ?? null);
      return res.json({ ...room, poolSize: pool.size, takenCount: takenIds.size, pickedTags: {} });
    }
    // The rows on the draft's whole board (draftPoolBoard.ts): copies, a room's Frank order, tags, ADP, ages, overrides.
    const { rows: rowsAll, takenSet, tags, pickedRanks, pickedAges, pickedAdp } = await draftPoolBoard(db as any, { league: dm.league as any, draft: dm.draft, mineId: dm.mine?.id ?? null, pool, taken }, funPoolExtras);
    // ?scope=mlb (Draft Room Pro Table, Sep 27 2026): the Playoff Draft room opens with MLB Only on, so it takes
    // the minor leaguers (over 80% of the pool) only once a manager turns MLB Only off or searches. The caller's
    // queued players always come along so the queue keeps its names. Other kinds ignore the scope.
    let playersOut = rowsAll;
    let minorsHidden = 0;
    if (req.query.scope === "mlb" && addOnGame(dm.league.kind)?.hidesMinorsInDraft) {
      const queued = new Set<string>();
      if (dm.mine) {
        const [q] = await db.select({ queue: hostedDraftQueues.queue }).from(hostedDraftQueues)
          .where(and(eq(hostedDraftQueues.draftId, dm.draft.id), eq(hostedDraftQueues.franchiseId, dm.mine.id)));
        for (const id of ((q?.queue as string[] | null) ?? [])) queued.add(String(id));
      }
      ({ rows: playersOut, hidden: minorsHidden } = mlbScopeRows(rowsAll, queued));
    }
    // Drafted players' tags, for board cells and recent picks (only players with a tag are listed).
    const pickedTags: Record<string, { onIl: boolean; prospect: boolean }> = {};
    for (const t of taken) { const tag = tags.get(t.playerId); if (tag) pickedTags[t.playerId] = tag; }
    // Drafted players' ADP rides only where the draft shows ADP (draftPoolRows fills it from the same market read).
    res.json({ players: playersOut, poolSize: pool.size, takenCount: takenSet.size, pickedTags, pickedRanks, pickedAges, ...(Object.keys(pickedAdp).length ? { pickedAdp } : {}), ...(minorsHidden ? { minorsHidden } : {}) });
  } catch (err) { replyFailed(res, err, "[hosted] pool error:", "Failed to load pool"); }
});

// Show All Players: the players already on a team in a season league, which the draft's board leaves
// out, placed among it. Apart from /pool, which the room reads after every pick: the room asks once.
router.get("/api/hosted/drafts/:id/rostered", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    if (!rankingsRead(dm, req) && roomClosed(dm, req, res)) return;
    const [pool, taken] = await Promise.all([
      resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId }),
      db.select({ playerId: hostedDraftSelections.playerId }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, dm.draft.id)),
    ]);
    const players = await rosteredBoardRows(db as any, dm.league as any, pool, new Set(taken.map((t) => t.playerId)));
    res.setHeader("Cache-Control", "private, max-age=60");
    res.json({ players });
  } catch (err) { replyFailed(res, err, "[hosted] rostered players error:", "Failed to load rostered players"); }
});

// The season room's "2027 $" column in the league's own settings: the league card's next-season value
// (draftRoomStats.ts roomLeagueDollars, one read of the league's season pool), for the draft's pool and its picks. Apart
// from /pool, which the room reads after every pick: the room asks once. `season` null: the room keeps the values
// call's dollars and label (outside the season live room, in season, or where the league's pricing is unavailable).
router.get("/api/hosted/drafts/:id/league-dollars", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    if (!rankingsRead(dm, req) && roomClosed(dm, req, res)) return;
    const read = await roomLeagueDollars(db as any, dm.league as any, dm.draft as any, await isAuctionDraft(db as any, dm.draft.id));
    if (!read) return res.json({ season: null, dollars: {} });
    const [pool, taken] = await Promise.all([
      resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId }),
      db.select({ playerId: hostedDraftSelections.playerId }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, dm.draft.id)),
    ]);
    const dollars: Record<string, number> = {};
    for (const id of [...pool.rankedIds, ...taken.map((t) => t.playerId)]) { const d = read.byId.get(id); if (d != null) dollars[id] = d; }
    res.setHeader("Cache-Control", "private, max-age=300");
    res.json({ season: read.season, dollars });
  } catch (err) { replyFailed(res, err, "[hosted] league dollars error:", "Failed to load values"); }
});

// Rank By: each consensus board's order over this draft's pool, for a manager who picks one to read. Apart
// from /pool, which the room reads after every pick and which stays lean. Read-only: no pick or autopick reads it.
router.get("/api/hosted/drafts/:id/rank-boards", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    if (!rankingsRead(dm, req) && roomClosed(dm, req, res)) return;
    const [pool, taken] = await Promise.all([
      resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId }),
      db.select({ playerId: hostedDraftSelections.playerId }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, dm.draft.id)),
    ]);
    // Players already on a team get half places between the pool's, for All Players.
    const [rows, staff, holder] = await Promise.all([getPlayersWithRankings("dynasty"), staffOrder("dynasty").catch(() => []), heldOffBoard(db as any, dm.league as any, pool, new Set(taken.map((t) => t.playerId)))]);
    const held = new Set(holder.keys());
    // The FanRanked staff board's places over this draft's pool, numbered as the consensus boards are.
    const staffPlaces = placesBeside([...staff].sort((a, b) => a.rank - b.rank).map((r) => r.playerId), (id) => pool.has(id), held);
    res.setHeader("Cache-Control", "private, max-age=300");
    const values = await valuePlaces(dm.draft.leagueId, rows);
    res.json({ dynasty: boardPlaces(rows, pool, "dynasty", held, values), seasonLong: boardPlaces(rows, pool, "season_long", held, values), staff: staffPlaces });
  } catch (err) { replyFailed(res, err, "[hosted] rank boards error:", "Failed to load rankings"); }
});

// Draft Room Pro Table: per player season and last-14 lines, points per game and projected playoff
// points under the league's weights; per club expected games, next series and the other side's probable starters.
// Loaded after the pool so the room draws first. Only a side game that has one answers (Playoff Draft).
router.get("/api/hosted/drafts/:id/pool-stats", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    if (!rankingsRead(dm, req) && roomClosed(dm, req, res)) return;
    const statsFor = addOnGame(dm.league.kind)?.draftRoomStats;
    if (!statsFor) return res.json({ supported: false });
    const pool = await resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId });
    const taken = await db.select({ playerId: hostedDraftSelections.playerId }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, dm.draft.id));
    const ids = Array.from(new Set([...pool.rankedIds, ...taken.map((t) => t.playerId)]));
    const tags = await draftPoolTags(db as any, ids).catch(() => new Map());
    const stats = await statsFor(db as any, dm.league as any, ids, tags);
    res.setHeader("Cache-Control", "private, max-age=60");
    res.json({ supported: true, ...stats });
  } catch (err) { replyFailed(res, err, "[hosted] pool stats error:", "Failed to load player stats"); }
});

export default router;
