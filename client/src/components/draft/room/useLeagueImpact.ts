import { useEffect, useMemo, useState } from "react";
import { roomImpactBaseline, roomImpactTable, type RoomImpactBaseline, type RoomImpactModel } from "@shared/mockDraft/formatImpact";
import { leagueImpactModel, leagueRoomAccess, type LeagueRoomAccess, type LeagueRoomHookup } from "@shared/mockDraft/leagueImpact";
import { survivalTable, withLeagueBoardSpread } from "@shared/mockDraft/odds";
import type { ImpactMetric, PickImpactRow } from "@shared/mockDraft/pickImpact";
import type { DraftState } from "@shared/mockDraft/types";
import { liveRoomScoring } from "@/lib/mockDraft/liveDraftState";
import { oddsTargets } from "@/lib/mockDraft/oddsView";
import type { MockProjections } from "@/lib/mockDraft/useMockProjections";

/**
 * The league room's Pick Impact and odds (draft room overhaul wave 3, Nov 1 2026), worked out once per pick and never
 * per render: a 12-team room refetches the draft on every event and rebuilds its board each time, while the numbers
 * only move with a pick (the board is held still on its picks, boardKey). Every number comes from the owners
 * (shared/mockDraft/leagueImpact.ts, formatImpact.ts, odds.ts); this hook only holds them and decides how much to work
 * out:
 *
 *  - The odds at your next pick: one board pass per pick, which scores every player on the board at once (about 20 ms
 *    on a 9,000-player board), so every player has his number.
 *  - Pick Impact for the players the room shows it for (the queue, the Best Options cards, the open player card):
 *    worked out as asked (useImpactRows), never for the whole board. The room has no Impact column or Pick Impact tab
 *    since Nov 30 2026.
 */

export interface LeagueImpactInput {
  /** The room's board (the reveal's display state). */
  state: DraftState;
  /** Frank's lines and dollars for the league's shape (useRoomStats, the stats table's own request). */
  projections: MockProjections | null | undefined;
  /** The league's settings.scoring. */
  scoring: unknown;
  hookup: LeagueRoomHookup;
  /** useProAccess. */
  isPro: boolean;
  /** The draft's random order still waits for its draw: your next pick is not known, so no odds at it. */
  orderWaiting?: boolean;
  /** The Mock Draft Machine's tools: the odds at your pick after next too, with Pro access. */
  withAfter?: boolean;
}

export interface LeagueImpact {
  /** The board the numbers read, held still between picks. */
  board: DraftState;
  access: LeagueRoomAccess;
  /** Null when Pick Impact does not apply to this draft, the league's scoring cannot be read the mock's way, or Frank's
   *  lines have not come in. */
  impact: {
    metric: ImpactMetric;
    model: RoomImpactModel;
    base: RoomImpactBaseline;
  } | null;
  /** Null when the odds do not apply (several copies of each player) or you have no pick left. */
  odds: {
    /** Your next pick (oddsTargets: the snake turn's back-to-back pick is skipped) and P(still there) for the board. */
    next: number;
    nextTable: ReadonlyMap<string, number> | null;
    /** The pick after that (withAfter only), and P(still there) for the board; the table is null without Pro access. */
    after?: number | null;
    afterTable?: ReadonlyMap<string, number> | null;
  } | null;
}

const EMPTY: ReadonlyMap<string, PickImpactRow> = new Map();
/** Players a wide slice works out before it yields to the page. */
const WIDE_SLICE = 60;

/** The board's ADP as one string: it moves when the room switches ADP sites (the odds and the plan read it). */
export function adpStamp(pool: DraftState["pool"]): string {
  let sum = 0;
  let listed = 0;
  for (const p of pool) if (p.adp != null) { sum += p.adp; listed++; }
  return `${listed}:${sum.toFixed(2)}`;
}

/** What the numbers read on the board: the picks (who took whom), the board's size, top and ADP, keepers and traded picks,
 *  and the league's shape. A refetch that changes none of these keeps the board, so nothing is worked out again. */
export function boardKey(s: DraftState): string {
  return [
    s.picks.map((p) => `${p.playerId}@${p.teamIndex}`).join(","),
    s.available.length, s.available[0] ?? "", s.pool.length, adpStamp(s.pool),
    JSON.stringify(s.pickOwners ?? null), JSON.stringify(s.keepers ?? null),
    s.config.userTeams.join(","), s.config.teams, s.config.rounds, JSON.stringify(s.config.slots ?? null),
  ].join("|");
}

/** Pick Impact for every projected player on the board, a slice at a time after paint. Null until it is done. The
 *  Live Draft room reads it too (draft/live/useLiveRoom.ts). */
export function useWideImpact(base: RoomImpactBaseline | null, model: RoomImpactModel | null, board: DraftState | null, want: boolean): ReadonlyMap<string, PickImpactRow> | null {
  const [done, setDone] = useState<{ base: RoomImpactBaseline; table: ReadonlyMap<string, PickImpactRow> } | null>(null);
  useEffect(() => {
    if (!want || !base || !model || !board) return;
    const ids = board.available.filter((id) => model.book.has(id));
    const out = new Map<string, PickImpactRow>();
    let at = 0;
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      const end = Math.min(ids.length, at + WIDE_SLICE);
      for (const [id, row] of roomImpactTable(base, model, ids.slice(at, end))) out.set(id, row);
      at = end;
      if (at < ids.length) timer = setTimeout(step, 0);
      else setDone({ base, table: out });
    };
    timer = setTimeout(step, 0);
    return () => clearTimeout(timer);
  }, [want, base, model, board]);
  return want && done && done.base === base ? done.table : null;
}

export function useLeagueImpact(x: LeagueImpactInput | null): LeagueImpact | null {
  const live = !!x && !x.state.complete && x.state.config.sport === "baseball" && x.state.config.userTeams.length > 0;
  const key = live ? boardKey(x!.state) : "";
  // The board as it stood when its key last changed: refetches between picks hand in a new object with the same picks.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const board = useMemo(() => (live ? x!.state : null), [key]);
  const isPro = !!x?.isPro;
  const access = useMemo(() => leagueRoomAccess(isPro), [isPro]);

  const proj = x?.projections ?? null;
  // The league's scoring the mock's way (null: the mock cannot score it its own way, so no Pick Impact).
  const scoringKey = JSON.stringify(x?.scoring ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fit = useMemo(() => liveRoomScoring(x?.scoring), [scoringKey]);
  const impactOn = live && !!x!.hookup.impact && access.impact && !!fit && !!proj && proj.book.size > 0;
  const slotsKey = JSON.stringify(board?.config.slots ?? null);
  const teams = board?.config.teams ?? 0;
  const twoWay = x?.hookup.twoWay ?? "one";
  const model = useMemo(
    () => (impactOn && board && fit ? leagueImpactModel(proj!, board.config, fit.scoring, twoWay) : null),
    // The model reads Frank's lines and the league's shape, scoring and two-way rule, never the picks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [impactOn, proj?.book, proj?.dollars, teams, slotsKey, fit, twoWay],
  );
  const base = useMemo(() => (model && board ? roomImpactBaseline(board, model.model) : null), [model, board]);
  const impact = useMemo(() => (model && base ? { metric: model.metric, model: model.model, base } : null), [model, base]);

  const oddsOn = live && !x!.orderWaiting && !!x!.hookup.odds && access.oddsNext;
  const spread = useMemo(() => (oddsOn && board ? withLeagueBoardSpread(board) : null), [oddsOn, board]);
  const targets = useMemo(() => (spread ? oddsTargets(spread) : []), [spread]);
  const next = targets[0] ?? null;
  const nextTable = useMemo(() => {
    if (!spread || next == null) return null;
    try { return survivalTable(spread, spread.available, next); } catch { return null; }
  }, [spread, next]);
  const after = x?.withAfter ? targets[1] ?? null : null;
  const afterOn = after != null && access.oddsAfter;
  const afterTable = useMemo(() => {
    if (!spread || !afterOn) return null;
    try { return survivalTable(spread, spread.available, after!); } catch { return null; }
  }, [spread, afterOn, after]);

  return useMemo(() => {
    if (!board) return null;
    return { board, access, impact, odds: oddsOn && next != null ? { next, nextTable, after, afterTable } : null };
  }, [board, access, impact, oddsOn, next, nextTable, after, afterTable]);
}

/**
 * Pick Impact for these players (the queue, the cards, the open player card). Players already drafted or without a
 * line are left out.
 */
export function useImpactRows(li: LeagueImpact | null, ids: readonly string[]): ReadonlyMap<string, PickImpactRow> {
  const imp = li?.impact ?? null;
  const board = li?.board ?? null;
  const key = ids.join(",");
  return useMemo(() => {
    if (!imp || !board) return EMPTY;
    const open = new Set(board.available);
    const out = new Map<string, PickImpactRow>();
    const need = Array.from(new Set(ids)).filter((id) => open.has(id));
    for (const [id, row] of roomImpactTable(imp.base, imp.model, need)) out.set(id, row);
    return out;
    // `key` stands in for `ids`, a new array each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imp, board, key]);
}
