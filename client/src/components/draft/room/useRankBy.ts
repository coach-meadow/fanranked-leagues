import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useMyBoardDetail, useMyBoards } from "@/hooks/use-my-board";
import { useMyBoardRanks } from "@/hooks/use-my-board-ranks";
import type { PoolBoard } from "@shared/hosted/preDraft";
import type { DynastyBoard } from "@shared/mockDraft/boards";
import type { PoolPlayer } from "@shared/mockDraft/types";
import type { RankingMode } from "@shared/schema";
import { boardIdOf, boardRankBy, FANRANKED_ADP, practiceRankByOptions, practiceRanksFor, siteOf } from "@shared/hosted/draftRankBy";
import { adpSiteOptions, siteAdpBook, type AdpSite } from "@shared/mockDraft/adpSite";
import type { FanrankedAdpBoard } from "@shared/mockDraft/adpSource";
import type { BaseballAdpApiBoard } from "@shared/mockDraft/baseballPool";
import { usePlayers } from "@/hooks/queries/playerSiteQueries";
import { chosenRankBy, followRankByOptions, followRanksFor, LEAGUE_DYNASTY_RANK_BY, rankByOptions, ranksFor, ROOM_DEFAULT_RANK_BY, type RankBoards, type RankBy, type RoomRankBy } from "./rankBy";

const HOUR = 60 * 60 * 1000;
const storageKey = (draftId: string) => `fr-room-rank-by:${draftId}`;
// One key per league, shared by its Live Draft room and its mocks; a custom dynasty mock has its own.
const followStorageKey = (leagueId: string | null) => (leagueId ? `fr-live-rank-by:${leagueId}` : "fr-mock-rank-by:dynasty");

/** A choice kept on this device under `key` (null: nothing to keep), and its setter. A blocked read is no choice; a
 *  blocked write holds the choice for this visit. */
function useStoredChoice(key: string | null): [string | null, (value: string) => void] {
  const [picked, setPicked] = useState<{ key: string; value: string | null } | null>(null);
  const stored = useMemo(() => {
    if (!key) return null;
    if (picked?.key === key) return picked.value;
    try { return localStorage.getItem(key); } catch { return null; }
  }, [key, picked]);
  const store = useCallback((value: string) => {
    if (!key) return;
    setPicked({ key, value });
    try { localStorage.setItem(key, value); } catch { /* storage blocked: the choice holds for this visit */ }
  }, [key]);
  return [stored, store];
}

/**
 * A manager's Rank By in a season league's room (room/rankBy.ts). The menu loads with the room; the ranks load only once
 * something other than the league's board is picked, once per room, never per pick. Null input (another room) asks for nothing.
 * `adp` is the market's ADP over the draft's whole pool (statsTable.ts marketAdpBook; null: none): where it has any, the
 * menu leads with ADP and a manager who has not picked a ranking reads it (ROOM_DEFAULT_RANK_BY).
 */
export function useRankBy(input: { draftId: string; board: PoolBoard; publicRoom: boolean; mode: RankingMode; adp?: ReadonlyMap<string, number> | null } | null): RoomRankBy | null {
  const draftId = input?.draftId ?? null;
  // A draft's first render reads the device; a blocked read is the league's board.
  const [stored, store] = useStoredChoice(draftId ? storageKey(draftId) : null);

  // Each of the manager's boards for this kind of draft, by name.
  const mode = input?.mode ?? "dynasty";
  const { boards: allBoards } = useMyBoards({ enabled: !!input });
  const myBoards = useMemo(() => allBoards.filter((b) => b.mode === mode).map((b) => ({ id: b.id, name: b.name, isDefault: b.isDefault })), [allBoards, mode]);
  // A choice kept from before the boards were listed by name ("My Rankings") reads the default board.
  const legacyMine = stored === "mine" ? myBoards.find((b) => b.isDefault)?.id ?? null : null;
  const storedNow = legacyMine ? boardRankBy(legacyMine) : stored;
  const board = input?.board ?? null;
  const publicRoom = input?.publicRoom ?? false;
  const adp = input?.adp ?? null;
  const hasAdp = !!adp?.size;
  const options = useMemo(() => (board ? rankByOptions(board, { publicRoom, myBoard: false, adp: hasAdp, staff: board === "dynasty", boards: myBoards }) : []), [board, publicRoom, hasAdp, myBoards]);
  const chosen = chosenRankBy(storedNow, options, ROOM_DEFAULT_RANK_BY);
  const chosenBoard = boardIdOf(chosen);
  const mineDetail = useMyBoardDetail(chosenBoard);
  const myRanks = useMemo(() => new Map((mineDetail.data?.entries ?? []).map((e) => [e.playerId, e.rank])), [mineDetail.data]);
  const wantsBoards = chosen === "season_long" || chosen === "dynasty" || chosen === "staff";
  const boards = useQuery<RankBoards>({ queryKey: [`/api/hosted/drafts/${draftId}/rank-boards`], enabled: !!draftId && wantsBoards, staleTime: HOUR });
  // A board that will not load reads as the league's, so the menu never names a ranking the list is not showing.
  const value: RankBy = wantsBoards && boards.isError ? "league" : chosen;

  const ranks = useMemo(() => ranksFor(value, boards.data, chosenBoard ? myRanks : null, value === "adp" ? adp : null), [value, boards.data, chosenBoard, myRanks, adp]);
  if (!input) return null;
  return { options, value, onChange: store, ranks, loading: (wantsBoards && boards.isLoading) || (!!chosenBoard && mineDetail.isLoading) };
}

/**
 * A member's Rank By over a dynasty board (room/rankBy.ts followRankByOptions): in Live Draft over a synced dynasty
 * league's board, and in a dynasty mock (a league's, `leagueId` set, or a custom one, null). Kept per league on this
 * device; a league's list reads FR Rank until the member picks another (LEAGUE_DYNASTY_RANK_BY), a custom mock's reads
 * its board. `board` names the room's board in the menu (null: not known, a resumed mock). FR Rank and Expert Consensus
 * read the pool's own columns, so nothing loads for them; My Rankings loads the member's dynasty board once picked. Null
 * input (a redraft board, or no pool yet) asks for nothing.
 */
export function useFollowRankBy(input: { leagueId: string | null; board: DynastyBoard | null; pool: readonly PoolPlayer[] } | null): RoomRankBy | null {
  const [stored, store] = useStoredChoice(input ? followStorageKey(input.leagueId) : null);
  const wantsMine = stored === "mine";
  const { board: myBoard, ranks: myRanks, isLoading: mineLoading } = useMyBoardRanks("dynasty", { enabled: !!input, withRanks: wantsMine });
  const board = input?.board ?? null;
  const hasMyBoard = !!myBoard;
  const pool = input?.pool ?? null;
  const hasStaff = useMemo(() => !!pool?.some((p) => p.frRank != null), [pool]);
  const on = !!input;
  const options = useMemo(() => (on ? followRankByOptions(board, { myBoard: hasMyBoard, staff: hasStaff }) : []), [on, board, hasMyBoard, hasStaff]);
  const value: RankBy = chosenRankBy(stored, options, input?.leagueId ? LEAGUE_DYNASTY_RANK_BY : "league");
  const ranks = useMemo(() => (pool ? followRanksFor(value, pool, wantsMine ? myRanks : null) : null), [value, pool, wantsMine, myRanks]);
  if (!input) return null;
  return { options, value, onChange: store, ranks, loading: value === "mine" && mineLoading };
}

/** Rows a ranking feed answers with: a player and his place (or ADP). */
type RankRow = { playerId: string; rank?: number; adp?: number };
const bookOf = (rows: readonly RankRow[] | undefined, key: "rank" | "adp"): Map<string, number> | null =>
  rows ? new Map(rows.flatMap((r) => (r[key] == null ? [] : [[r.playerId, r[key]!] as [string, number]]))) : null;

/**
 * The Mock Draft Machine's Rank By in the league room (draftRankBy.ts practiceRankByOptions): the league room's menu plus
 * each ADP site, FanRanked ADP and Frank's value. ADP until the member picks another, kept on this device. Each ranking
 * loads only once it is picked; the ADP board and Frank's dollars are the room's own. Null pool (no draft yet) asks for
 * nothing.
 */
export function usePracticeRankBy(pool: readonly PoolPlayer[] | null, frank: ReadonlyMap<string, number> | null = null): RoomRankBy | null {
  const on = !!pool;
  const [stored, store] = useStoredChoice(on ? "fr-mock-rank-by:redraft" : null);
  const { boards: allBoards } = useMyBoards({ enabled: on });
  const myBoards = useMemo(() => allBoards.map((b) => ({ id: b.id, name: b.name })), [allBoards]);
  // The ADP board the pool is built from (useBaseballMockDraftPool): already in the cache.
  const { data: adpBoard } = useQuery<BaseballAdpApiBoard>({ queryKey: ["/api/baseball/adp"], enabled: on, staleTime: HOUR });
  const sites = useMemo(() => adpSiteOptions(adpBoard), [adpBoard]);
  const options = useMemo(
    () => (on ? practiceRankByOptions({ sites, dynasty: true, staff: true, frank: !!frank?.size, boards: myBoards }) : []),
    [on, sites, frank, myBoards],
  );
  const value = chosenRankBy(stored, options, "adp");
  // chosenRankBy answers "league" for a choice the menu no longer offers; the mock has no league board, so that is ADP.
  const shown: RankBy = value === "league" ? "adp" : value;
  const site = siteOf(shown);
  const fanranked = useQuery<FanrankedAdpBoard>({ queryKey: ["/api/baseball/fanranked-adp?mode=redraft"], enabled: site === FANRANKED_ADP, staleTime: HOUR });
  const dynasty = usePlayers<{ id: string; dynastyRank?: number; consensusRank?: number }[]>("dynasty", { enabled: shown === "dynasty", staleTime: HOUR });
  const staff = useQuery<{ entries: RankRow[] }>({ queryKey: ["/api/rankings/source/staff-rankings"], enabled: shown === "staff", staleTime: HOUR });
  const chosenBoard = boardIdOf(shown);
  const mineDetail = useMyBoardDetail(chosenBoard);
  const data = useMemo(() => {
    const siteAdp = new Map<string, ReadonlyMap<string, number>>();
    if (site === FANRANKED_ADP) { const b = bookOf(fanranked.data?.values, "adp"); if (b) siteAdp.set(site, b); }
    else if (site && adpBoard) siteAdp.set(site, siteAdpBook(adpBoard, site as AdpSite));
    return {
      siteAdp,
      dynasty: dynasty.data ? new Map(dynasty.data.flatMap((p) => { const r = p.dynastyRank ?? p.consensusRank; return r == null ? [] : [[p.id, r] as [string, number]]; })) : null,
      staff: bookOf(staff.data?.entries, "rank"),
      frank,
      mine: chosenBoard ? new Map((mineDetail.data?.entries ?? []).map((e) => [e.playerId, e.rank])) : null,
    };
  }, [site, fanranked.data, adpBoard, dynasty.data, staff.data, frank, chosenBoard, mineDetail.data]);
  const ranks = useMemo(() => (pool ? practiceRanksFor(shown, pool, data) : null), [shown, pool, data]);
  if (!on) return null;
  const loading = (site === FANRANKED_ADP && fanranked.isLoading) || (shown === "dynasty" && dynasty.isLoading)
    || (shown === "staff" && staff.isLoading) || (!!chosenBoard && mineDetail.isLoading);
  return { options, value: shown, onChange: store, ranks, loading };
}
