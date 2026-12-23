/**
 * Live hosted drafts inside the Mock Draft Machine room: the
 * big board/players/queue UI built for mock drafts, driven by the
 * server-authoritative hosted draft engine instead of bots. useDraftRoom
 * supplies the data plumbing (detail + pool + SSE + queue + chat); this
 * page reshapes it into a shared/mockDraft DraftState and renders DraftRoom
 * in `live` mode (server clock, no restart/timer/trades). Picks post to the
 * hosted engine; new picks stream back and reveal with the room's cadence.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { ArrowRight, ChevronDown, ChevronLeft, MessageSquare, Tv } from "lucide-react";
import { SmallButton } from "./AppShell";
import { DraftRoom, LIVE_TAP, type RoomViewHandle } from "@/components/draft/MockDraftRoom";
import { usePacedReveal } from "@/components/draft/usePacedReveal";
import { useDraftRoom, AdminViewPill, DraftTeamSwitcher, type OrderLog } from "./FunDraftRoom";
import { CommishMenu, DraftCsvButton, DraftGrades } from "./CommishDraftSheet";
import { PendingPhonePickCard } from "./DraftPhone";
import { useDraftTvLink } from "./DraftTvButton";
import { phonePickLanding } from "@shared/hosted/draftRoomSettings";
import { PickTradeTable, canTradePick } from "./DraftRoomTools";
import { lotteryNote, orderHowLine } from "@/components/draft/room/draftOrderView";
import { orderWaitingLine } from "@shared/hosted/draftOrderView";
import { keepersFillLastPicks, NO_COST_SNAKE_SENTENCE } from "@shared/hosted/keeperCost";
import type { BoardTrade } from "@/components/draft/room/LeagueDraftBoard";
import { InTheRoomButton } from "@/components/draft/InTheRoomCard";
import { RoomChat, RoomChatSheet, type RoomChatHandle } from "@/components/draft/room/RoomChat";
import { APP_BAR_BUTTON, RoomAppBar, type AppBarTone } from "@/components/draft/room/RoomAppBar";
import { TurnAlertsButton } from "@/components/draft/room/TurnAlertsMenu";
import { useRoomChat } from "@/components/draft/room/useRoomChat";
import { useRankBy } from "@/components/draft/room/useRankBy";
import { marketAdpBook } from "@shared/mockDraft/statsTable";
import { boardModeForDraft, poolBoardOf } from "@shared/hosted/preDraft";
import { isPublicRoom } from "@shared/hosted/publicRooms";
import { LEAGUE_BTN, LeagueRecap } from "@/components/draft/room/LeagueRecap";
import { apiRequest, ApiError } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";
import type { DraftPick, DraftState } from "@shared/mockDraft/types";
import { liveBoardState, liveRoomMode, liveRoomSlots, turnPicks } from "@/lib/mockDraft/liveDraftState";
import { hostedRoomConfig, sportOfLeague } from "@shared/mockDraft/liveBoardState";
import { leagueRoomHookup } from "@shared/mockDraft/leagueImpact";
import { hasSlots } from "@shared/hosted/rosterSlots";
import { outsideRules } from "@shared/hosted/outsideRules";
import { ABSENT_PICK_NOTE, draftOptionsOf, isClaimedOnlyKind, openSeatCounts, openSeatsClaimLine, openSeatsStartLine, orderLineOf, owedPickLine, type OpenSeatsMode, owedPicksElsewhere, pickSkipsOnExpiry, picksForAbsent, roomOrderOf } from "@shared/hosted/draftMath";
import { pickAllowedFor } from "@shared/hosted/draftLegality";
import { overallLabel } from "@shared/mockDraft/trades";
import { useProStatsState } from "@/components/draft/LiveProRoom";
import { useRoomPhone } from "@/components/draft/room/useRoomPhone";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMsLeft } from "@/components/draft/clock";
import { leaguePathFor } from "@shared/hosted/funRules";
import { keeperOutlookKind } from "@shared/hosted/keeperOutlook";
import { useDraftKeepers, DraftKeepersPanel } from "./DraftKeepers";
import { livePoolPlayer, type LivePoolRow } from "@shared/mockDraft/roomTiers";
import { useQuery } from "@tanstack/react-query";
import { franchiseColors } from "@shared/hosted/franchiseColors";
import { SPORTS } from "@shared/constants/sports";

const STATUS_LABEL: Record<string, string> = { scheduled: "Scheduled", active: "In Progress", paused: "Paused", complete: "Complete" };
const PAUSE_NOTE = "The commissioner paused the draft. Clocks are stopped.";

/** The room's draft config for a hosted draft lives with the board (shared/mockDraft/liveBoardState.ts hostedRoomConfig),
 *  where the app's draft help reads it too. Exported under its old name for the baseball snapshot test. */
export { hostedRoomConfig as liveDraftConfig };

/** A full-season league room shows its recap once the draft is complete (board "Desktop: Draft Complete + Recap",
 *  Nov 1 2026); the Playoff Draft, Long Ball and other games' rooms keep their banner. */
export const seasonRecapShown = (x: { season: boolean; outside: boolean; status?: string | null }): boolean => x.season && !x.outside && x.status === "complete";

/** "1d 2h 14m" to the start; minutes and seconds inside the last hour. */
function untilText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

/** "in 4:12" to the start, then "Starting now". Ticks on its own; the room around it does not re-render. */
function StartsIn({ atMs, byHand = false }: { atMs: number; /** An offline draft: its time passing starts nothing, the commissioner does. */ byHand?: boolean }) {
  const left = useMsLeft(atMs)!;
  return <>{left > 0 ? `in ${untilText(left)}` : byHand ? "When the commissioner starts it" : "Starting now"}</>;
}

/** Before the start: when it starts, the countdown, the draft order with open seats marked, and the
 *  note that open seats go when the draft starts. Managers only reach this card once the room is open (one hour
 *  before the draft, draftGate.ts), so the queue line promises nothing earlier: build the queue here, now.
 *  `orderLog` (full-season rooms, draft room overhaul #12): once the commissioner has set the order, how it was set, and
 *  each lottery team's odds and the pick it won, as the classic room's order list shows them.
 *  `strip` (a full-season room's three panels, Nov 30 2026): one line under the status band, the start, the countdown
 *  and the clock, with the order behind Draft Order as on a phone, so the room keeps the window.
 */
export function PreDraftCard({ d, franchises, myIds, league, orderLog = null, strip = false, boardNote = null, hostOrder = null }: { /** DR10: the host the order came over from (the draft detail's hostOrder). */ hostOrder?: string | null; d: any; franchises: any[]; myIds: string[]; league?: { kind?: string | null; openSeats?: OpenSeatsMode | null; settings?: unknown } | null; orderLog?: OrderLog | null; strip?: boolean; /** DR6: what a keeper league's board is missing until keepers lock (the draft detail's boardNote). */ boardNote?: string | null }) {
  const isMobile = useIsMobile();
  const [orderOpen, setOrderOpen] = useState(false);
  const at = d.scheduledAt ? new Date(d.scheduledAt) : null;
  const startText = at ? at.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : null;
  const byId = new Map(franchises.map((f) => [f.id, f]));
  const order: string[] = d.draftOrder ?? [];
  const open = order.filter((fid) => !byId.get(fid)?.userId).length;
  // The league's Open Seats setting decides the promise (L-D5); the open count only matters when seats go. A full-season
  // league keeps its open seats (DR8): how many are on Auto-Draft, how many the commissioner picks for, and when one can
  // still be taken (DSV4).
  const openSeats = openSeatCounts(d, franchises);
  const seatsLine = [openSeatsStartLine(league?.kind, league?.openSeats, openSeats.auto, openSeats.byHand), openSeatsClaimLine(league?.kind, openSeats.auto + openSeats.byHand)].filter(Boolean).join(" ");
  const seatsNote = seatsLine ? `${seatsLine}${isClaimedOnlyKind(league?.kind) && league?.openSeats !== "autodraft" && open > 0 ? ` ${open} open now.` : ""}` : "";
  // DR8: No Cost keepers take each team's last picks at the start, so a keeping team makes fewer picks than the rounds say.
  const keeperLine = d.type === "startup" && keepersFillLastPicks(league?.settings) ? NO_COST_SNAKE_SENTENCE : "";
  const boardLine = boardNote ? <p className="mt-1.5 text-[12.5px] font-semibold" data-testid="pre-draft-board-note">{boardNote}</p> : null;
  // While a random order waits for its draw the rows are seats, not picks, so they carry no numbers.
  const waiting = orderWaitingLine(d, order.length - open);
  // An offline draft: no clock, and the commissioner starts it whatever its time says.
  const offline = d.mode === "offline";
  const clockLine = offline ? `${orderLineOf(d)}, ${d.rounds} rounds, no pick clock` : `${orderLineOf(d)}, ${d.rounds} rounds, ${d.pickClockSeconds >= 60 && d.pickClockSeconds % 60 === 0 ? `${d.pickClockSeconds / 60} minute` : `${d.pickClockSeconds} second`} clock`;
  // Each layout's countdown and Draft Order button, in its own size and place.
  const countdown = (size: string) => at && <span className={`tabular-nums ${size} text-primary`} data-testid="pre-draft-countdown"><StartsIn atMs={at.getTime()} byHand={offline} /></span>;
  const orderToggle = (place: string) => (
    <button type="button" onClick={() => setOrderOpen((o) => !o)} aria-expanded={orderOpen} className={`${place} flex items-center gap-1 text-[13px] font-semibold text-primary`} data-testid="pre-draft-order-toggle">
      <span>Draft Order<span className="font-normal text-muted-foreground">{`, ${order.length} teams${open > 0 ? `, ${open} open` : ""}`}</span></span>
      <ChevronDown className={`h-4 w-4 transition-transform ${orderOpen ? "rotate-180" : ""}`} aria-hidden />
    </button>
  );
  const orderList = (
    <ol className={`mt-1 grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2 lg:grid-cols-3${strip ? " min-[1500px]:grid-cols-4" : ""}`}>
      {order.map((fid, i) => {
        const f = byId.get(fid);
        const mine = myIds.includes(fid);
        const odds = orderLog && !waiting ? lotteryNote(orderLog, fid) : null;
        return (
          <li key={fid} className="flex items-center gap-2">
            <span className="w-5 shrink-0 text-right tabular-nums text-muted-foreground">{waiting ? "-" : i + 1}</span>
            <span className={`whitespace-nowrap ${mine ? "font-bold text-primary" : f?.userId ? "font-medium" : "text-muted-foreground"}`}>{f?.name ?? "Team"}{mine ? " (you)" : ""}</span>
            {!f?.userId && <span className="whitespace-nowrap rounded bg-muted px-1.5 text-[11px] font-semibold text-muted-foreground">Open Seat</span>}
            {odds && <span className="whitespace-nowrap text-[11px] text-muted-foreground" data-testid={`pre-draft-odds-${i + 1}`}>{odds}</span>}
          </li>
        );
      })}
    </ol>
  );
  const howLine = waiting || orderLog || hostOrder ? <p className="mt-0.5 text-[12.5px] text-muted-foreground" data-testid="pre-draft-order-how">{waiting ?? orderHowLine(orderLog, hostOrder)}.</p> : null;
  // Phone: one line for the start, the order behind a tap, so the
  // players are on the first screen.
  if (isMobile) {
    return (
      <section className="mb-3 rounded-lg border border-border bg-card px-3 py-2.5" data-testid="pre-draft">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-display text-[19px] leading-none">Draft Starts</h2>
          {countdown("text-[16px] font-bold")}
        </div>
        <p className="mt-1 text-[12.5px] text-muted-foreground">
          {startText ? `${startText}. ` : "When the commissioner starts it. "}
          {clockLine}. Star players to build your queue.
        </p>
        {boardLine}
        {orderToggle("mt-1")}
        {orderOpen && (
          <>
            {howLine}
            {orderList}
            {keeperLine && <p className="mt-2 text-[12.5px] text-muted-foreground" data-testid="pre-draft-keepers">{keeperLine}</p>}
            {seatsNote && <p className="mt-2 text-[12.5px] font-semibold" data-testid="pre-draft-unclaimed">{seatsNote}</p>}
          </>
        )}
      </section>
    );
  }
  const expiryNote = offline ? "" : `${draftOptionsOf(d).skipOnExpiry ? "When your clock runs out the draft moves on, and you can make that pick any time." : "When your clock runs out, the room drafts from the top of your queue."}${picksForAbsent(d) ? ` ${ABSENT_PICK_NOTE}` : ""}`;
  if (strip) {
    return (
      <section className="flex-none border-b border-border bg-card px-4 py-2" data-testid="pre-draft">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h2 className="font-display text-[20px] leading-none">Draft Starts</h2>
          {startText && <span className="text-[13.5px] font-semibold">{startText}</span>}
          {countdown("text-[17px] font-bold leading-none")}
          {!at && <span className="text-[13.5px] text-muted-foreground">When the commissioner starts it.</span>}
          <span className="text-[13px] text-muted-foreground">{clockLine}</span>
          {orderToggle("ml-auto self-center")}
        </div>
        {orderOpen && (
          <div className="mt-2 border-t border-border/70 pb-1 pt-2">
            {howLine}
            {orderList}
            {(expiryNote || keeperLine) && <p className="mt-2 text-[12.5px] text-muted-foreground">{[expiryNote, keeperLine].filter(Boolean).join(" ")}</p>}
            {seatsNote && <p className="mt-1 text-[12.5px] font-semibold" data-testid="pre-draft-unclaimed">{seatsNote}</p>}
          </div>
        )}
        {boardLine}
      </section>
    );
  }
  return (
    <section className="mb-4 rounded-lg border border-border bg-card p-4" data-testid="pre-draft">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="font-display text-[22px] leading-none">Draft Starts</h2>
        {startText && <span className="text-[14px] font-semibold">{startText}</span>}
        {countdown("text-[20px] font-bold")}
        {!at && <span className="text-[14px] text-muted-foreground">When the commissioner starts it.</span>}
      </div>
      <p className="mt-2 text-[13px] text-muted-foreground">
        {`${clockLine}. `}
        Build your queue now: star players and drag to set the order. {expiryNote}{keeperLine ? ` ${keeperLine}` : ""}
      </p>
      {boardLine}
      <h3 className="mt-3 text-[13px] font-bold">Draft Order</h3>
      {howLine}
      {orderList}
      {seatsNote && <p className="mt-2 text-[13px] font-semibold" data-testid="pre-draft-unclaimed">{seatsNote}</p>}
    </section>
  );
}

/** The pool's per-kind extra as one short cell: the Playoff Draft's next series, Long Ball's home runs. */
function extraCell(x: any): string {
  if (!x) return "";
  if (x.avgFt) return `${x.hr} HR, ${x.avgFt} ft (${x.season})`;
  if ("opp" in x) return `${x.bye ? "Bye" : x.opp ? `vs ${x.opp}` : "TBD"}${x.round ? ` · ${x.round}` : ""}`;
  return "";
}

const PITCHER_ONLY = new Set(["P", "SP", "RP"]);

/**
 * `outside`: a league whose game is not baseball (outsideRules.ts). Its room never loads the baseball room stats, and its
 * columns come from the pool body.
 * `season`: a full-season league's startup or rookie draft: the league's own roster shape and draft mode, no
 * Playoff Draft stats (the room keeps its plain list), prospects shown. Pick trades (a tap on an open pick on the Draft
 * Board) and the order tools (the Commissioner menu's Draft Order) are in this room since the draft room overhaul's #12,
 * so the classic room's link is gone.
 */
export default function LiveMockDraft({ id, outside = false, season = false }: { id: string; outside?: boolean; season?: boolean }) {
  // Pro Table: the room opens with MLB Only on and loads the minor leaguers only when a manager
  // turns it off or searches. A draft with no room stats (another kind, or the stats failed) takes the whole pool.
  const stats = useProStatsState(outside || season ? null : id);
  const [wantMinors, setWantMinors] = useState(false);
  // Stable, so the memoized Pro Table skips the room's once-a-second clock render.
  const needMinors = useCallback(() => setWantMinors(true), []);
  const r = useDraftRoom(id, { mlbOnly: !outside && !season && !wantMinors && stats !== "none" });
  // Room Chat: the desktop rail panel, and the Chat button's sheet (phone) or drawer (desktop, rail not shown).
  const isMobile = useRoomPhone(season && !outside);
  const [chatOpen, setChatOpen] = useState(false);
  const closeChat = useCallback(() => setChatOpen(false), []);
  const railChat = useRef<RoomChatHandle | null>(null);
  // Commissioner confirms: Start and Undo ask in the page first, naming what they change.

  const d = r.d;
  const detail: any = r.data;
  const leagueName: string = detail?.league?.name ?? "League draft";
  const leagueId: string | null = d?.leagueId ?? null;

  // Hosted detail + pool -> shared/mockDraft DraftState, with the pacing
  // delta (`made`) computed in the same pass so new picks reveal smoothly.
  const prevPicksRef = useRef<DraftPick[]>([]);
  const primedRef = useRef(false);
  const built = useMemo(() => {
    // A finished draft can leave an empty pool; the board still builds from the picks.
    if (!d || !detail || (r.pool.length === 0 && d.status !== "complete")) return null;
    const order: string[] = d.draftOrder ?? [];
    const franchises: any[] = detail.franchises ?? [];
    const teamNames = order.map((fid) => franchises.find((f) => f.id === fid)?.name ?? "Team");
    const mySeat = detail.myFranchiseId ? order.indexOf(detail.myFranchiseId) : -1;
    const colors = franchiseColors(franchises);

    // Keepers wait in `keepers` until the draft reaches them, traded picks carry their owner, and ranks hold still
    // (liveBoardState). Drafted players the pool no longer lists come from the detail's playersById (via poolById),
    // with the pool's pickedTags, pickedRanks, pickedAges and pickedAdp (the market's ADP, for Show Drafted's ADP column).
    const state: DraftState = liveBoardState({
      config: {
        ...hostedRoomConfig(d, detail.league, teamNames, mySeat, leagueName, season
          ? { slots: liveRoomSlots(detail.league?.rosterSlots, detail.league?.customSlots, d.rounds), mode: liveRoomMode(d.type, detail.league?.leagueType) }
          : null),
        // The league's team colors and managers: open picks wash in their holder's color, as on Draft Picks.
        ...(season ? { teamColors: order.map((fid) => colors.get(fid) ?? null), teamManagers: order.map((fid) => franchises.find((f) => f.id === fid)?.manager ?? null) } : {}),
      },
      order,
      selections: detail.selections ?? [],
      currentPickNo: d.currentPickNo ?? null,
      complete: d.status === "complete",
      pickOwners: detail.pickOwners,
      owedPicks: r.owed,
      pool: r.pool,
      known: (pid) => r.poolById.get(pid),
      pickedTags: r.pickedTags,
      pickedRanks: r.pickedRanks,
      pickedAges: r.pickedAges,
      pickedAdp: r.pickedAdp,
      fallbackPosition: SPORTS[sportOfLeague(detail.league)].fallbackPosition,
    });
    const picks = state.picks;

    // Reveal delta: only when the new picks extend the previous list. The first build (opening or reloading the
    // room mid-draft) shows every pick at once: replaying them held the Draft buttons for the whole replay.
    const prev = prevPicksRef.current;
    const first = !primedRef.current;
    primedRef.current = true;
    const extendsPrev = !first && picks.length > prev.length && prev.every((p, i) => picks[i]?.playerId === p.playerId);
    const made = extendsPrev ? picks.slice(prev.length) : [];
    prevPicksRef.current = picks;
    return { state, made };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, r.pool, r.poolById, r.pickedTags, r.pickedRanks, r.pickedAges, r.pickedAdp, leagueName, season]);

  // Your keepers before the draft seats them: My Team lists them as Kept from the start.
  const myKept = useMemo(() => {
    const fallback = SPORTS[sportOfLeague(detail?.league)].fallbackPosition;
    return ((detail?.myKeepers ?? []) as string[]).flatMap((pid) => {
      const p = r.poolById.get(pid);
      return p ? [livePoolPlayer({ ...p, rank: null }, fallback)] : [];
    });
  }, [detail, r.poolById]);

  // The players already on a team, off the draft's board, for All Players. Read once, not per pick.
  const rosteredRead = useQuery<{ players: (LivePoolRow & { franchiseId: string })[] }>({ queryKey: [`/api/hosted/drafts/${id}/rostered`], enabled: !!season && !!id, staleTime: 5 * 60_000 });
  const rostered = useMemo(() => {
    const fallback = SPORTS[sportOfLeague(detail?.league)].fallbackPosition;
    return (rosteredRead.data?.players ?? []).map((row) => ({ player: { ...livePoolPlayer({ ...row, rank: null }, fallback), takenLabel: "Rostered" }, place: row.rank ?? null }));
  }, [rosteredRead.data, detail]);

  // The league's Minors spots and which of your players qualify for them.
  const minorsSeats = Number(detail?.league?.rosterSlots?.MiLB) || 0;
  const minorsList: string[] | undefined = detail?.minorsEligible;
  const myMinors = useMemo(() => (minorsSeats > 0 ? { seats: minorsSeats, eligible: new Set(minorsList ?? []) } : null), [minorsSeats, minorsList]);

  // Simple setup (no roster slots): every drafted player scores. The pool's extra becomes one column.
  const simple = !hasSlots(detail?.league?.rosterSlots ?? null);
  const extra = useMemo(() => {
    const byId: Record<string, string> = {};
    let label = "";
    for (const p of r.pool as any[]) {
      const t = extraCell(p.extra);
      if (!t) continue;
      byId[p.id] = t;
      if (!label) label = p.extra?.avgFt ? "Home Runs" : "Next Series";
    }
    return label ? { label, byId } : null;
  }, [r.pool]);

  const outsideRoom = useMemo(() => (outside ? outsideRules().roomView(r.poolBody) : null), [outside, r.poolBody]);

  const reveal = usePacedReveal(built?.state ?? null, built?.made ?? null, { live: true });
  // Picks in the chat read the server's board (not the paced reveal); a public room's Quick Chat rides in the detail.
  const roomChat = useRoomChat(r, { draftId: id, board: built?.state ?? null });
  // Rank By (room/rankBy.ts): this manager's own view of the ranks. Only season rooms have the stats table it reads.
  // ADP leads it, and is the default, where the pool carries the market's ADP: over the whole board,
  // drafted players included, so each player's ADP place holds still from pick to pick.
  const boardPool = built?.state.pool;
  const poolAdp = useMemo(() => (boardPool ? marketAdpBook(boardPool) : null), [boardPool]);
  const rankBy = useRankBy(season && !outside && d ? { draftId: id, board: poolBoardOf(d.poolFilter as { board?: unknown } | null), publicRoom: isPublicRoom(detail?.league?.settings), mode: boardModeForDraft(d.type, detail?.league?.leagueType, detail?.league?.settings), adp: poolAdp } : null);

  // "N picks until your turn": every overall my teams own now, traded picks by their current owner.
  // Rebuilt when the detail changes (a pick, a trade), never on the clock tick. A spectator gets none.
  const myIdsKey = r.myIds.join(",");
  const myPicks = useMemo(() => {
    if (!d || !myIdsKey) return undefined;
    const mine = new Set(myIdsKey.split(","));
    return turnPicks({ total: (d.draftOrder?.length ?? 0) * d.rounds, mine: (o) => mine.has(r.ownerOf(o)), made: (o) => r.byPick.has(o) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, myIdsKey]);
  // A random order still waiting for its draw: the room says so in place of who picks when.
  const orderWaiting = d ? orderWaitingLine(d, ((detail?.franchises ?? []) as { userId?: string | null }[]).filter((f) => !!f.userId).length) : null;

  // One request per pick: a second tap while the first is in flight does nothing. A pick that lost
  // the race to the clock or another tap comes back 409 "That pick was just made. Refreshing."; say so plainly and
  // reload. Any other refusal (a position cap, a player already gone) shows the server's sentence.
  const { toast } = useToast();
  const pickInFlight = useRef(false);
  const [pickBusy, setPickBusy] = useState(false);
  // Skip the Pick When the Clock Expires: off the clock, the room's Draft buttons fill a pick the manager owes, lowest
  // first, or the one the commissioner chose in the Owed Picks sheet.
  const teamCount = d?.draftOrder?.length ?? 0;
  const chosenOwed = r.owedTarget != null && r.owed.includes(r.owedTarget) ? r.owedTarget : null;
  // Offline draft: the same room, no clock. A manager whose team is up makes its pick here, from his
  // phone or anywhere (unless the commissioner takes every pick); the commissioner makes the pick for the team up, his
  // own team's too, so it never waits on his own OK.
  const offlineSnake = r.offline && !r.isAuction;
  const myTurn = offlineSnake
    ? !detail?.isCommissioner && d?.status === "active" && detail?.onClockFranchiseId != null && r.myIds.includes(detail.onClockFranchiseId) && phonePickLanding(draftOptionsOf(d).room) != null
    : r.myTurn;
  const owedPick = d?.status === "active" && !myTurn ? chosenOwed ?? r.myOwed[0] ?? null : null;
  const owedLabel = owedPick != null ? overallLabel(owedPick, teamCount) : "";
  const owedTeam = owedPick != null ? r.fname.get(r.ownerOf(owedPick)) ?? "the team" : null;
  const myOwedElsewhere = owedPicksElsewhere(r.myOwed, d);
  const onPick = async (playerId: string) => {
    const p = r.poolById.get(playerId);
    const pickNo = owedPick ?? d?.currentPickNo;
    if (!p || !pickNo || pickInFlight.current) return;
    pickInFlight.current = true; setPickBusy(true);
    const release = () => { pickInFlight.current = false; setPickBusy(false); };
    try {
      const res = await apiRequest("POST", `/api/hosted/drafts/${id}/${owedPick != null ? "owed" : myTurn ? "pick" : "force-pick"}`, { pickNo, playerId });
      // Commissioner OKs Each (an offline draft's Draft Room Settings): the pick waits for the commissioner, so no pick
      // comes back on the stream yet.
      const held = offlineSnake && myTurn ? ((await res.json().catch(() => null)) as { pending?: unknown } | null)?.pending : null;
      if (held) { toast({ title: `${p.name} sent to the commissioner` }); release(); return; }
      toast({ title: owedPick != null ? `Drafted ${p.name} at pick ${owedLabel}` : myTurn ? `Drafted ${p.name}` : `Drafted ${p.name} for ${forTeam ?? "the team on the clock"}` });
      r.setOwedTarget(null);
      // The pick comes back on the stream like anyone else's, so it costs no read of the draft or the 1 MB pool. The
      // Draft buttons hold until it does, so a second tap cannot land on the pick just made.
      r.settlePick(pickNo, release);
    } catch (e) {
      const raced = e instanceof ApiError && e.status === 409 && /just made/i.test(e.bodyText);
      if (raced) toast({ title: "That pick was just made. Refreshing." });
      else toast({ title: "Pick not made", description: errMsg(e), variant: "destructive" });
      r.refresh();
      release();
    }
  };
  // Commissioner: the team on the clock for a force pick. The rest of the tools (start, pause, resume, undo, finish,
  // seat swap, settings, automated draft, TV board, export) are the Commissioner menu, shared with the classic room.
  const onClockName = detail?.onClockFranchiseId ? r.fname.get(detail.onClockFranchiseId) ?? "the team on the clock" : null;
  const forTeam = owedTeam ?? (detail?.isCommissioner && d?.status === "active" && !myTurn ? onClockName : null);
  // The menu's Force Pick: bring up the room's search, whose Draft buttons pick for that team. After a moment, so the
  // phone sheet has closed and put the page's scroll back first.
  const focusRoomSearch = useCallback(() => {
    setTimeout(() => {
      const box = document.querySelector<HTMLInputElement>('[data-testid="input-draft-search"]');
      if (!box) return;
      box.scrollIntoView({ block: "center", behavior: "smooth" });
      box.focus({ preventScroll: true });
    }, 120);
  }, []);
  // Draft Party (D15): one device picks for every team in person, so the commissioner always sees whose pick it is.
  const party = !!detail?.league?.party;
  const partyLine = party && detail?.isCommissioner && d?.status === "active" && onClockName
    ? `Draft Party: you pick for each team in turn. Now picking for ${myTurn ? "your team" : onClockName}.` : null;
  // The pick deadline on this device's clock (useDraftRoom applies the server's clock skew, DC8); the room's clock
  // readouts count down to it on their own.
  const deadlineMs = d?.status === "active" && r.deadline != null ? r.deadline : null;
  // Skip the Pick When the Clock Expires (DC2, Nov 22 2026): the pick on the clock is skipped at 0:00, not autopicked,
  // so the clock and the band say so, for the viewer's team and for everyone else's.
  const onClockTeam = detail?.onClockFranchiseId ? (detail.franchises ?? []).find((f: { id: string }) => f.id === detail.onClockFranchiseId) ?? null : null;
  const skipsAtZero = d?.status === "active" && pickSkipsOnExpiry(d, onClockTeam);
  // The viewer's own picks: a missed clock moves on (unless auto-draft is on, which picks instead), so the queue's lines
  // say so rather than "he is the pick".
  const skipsOnExpiry = !!draftOptionsOf(d).skipOnExpiry && !r.autoDraft;
  // Auto-Pick From My Queue: the queue's one switch, in every room this page
  // draws (never an auction, draftRoomKind) for a manager with a team. The server saves it for any draft and makes the
  // pick at once except in an auction or an offline draft (draftEngine.ts setQueue), so an offline draft gets no switch.
  const instantRoom = r.myIds.length > 0 && !r.offline;
  // Pick for Me (DC10): a player the server takes for the team on the clock, by the league's own pick rule (the one the
  // pick route checks), from the positions of the players that team has drafted.
  const pickAllowed = useMemo(() => {
    const fid = detail?.onClockFranchiseId;
    if (!fid) return undefined;
    const factsOf = (pid: string) => { const p = r.poolById.get(pid); return { positions: p?.positions ?? [], team: p?.team ?? null }; };
    const roster = (detail?.selections ?? []).filter((s: { franchiseId: string }) => s.franchiseId === fid).map((s: { playerId: string }) => factsOf(s.playerId));
    return pickAllowedFor(detail?.league?.kind, detail?.league?.settings, roster, factsOf);
  }, [detail, r.poolById]);

  // In-room pick trades (draft room overhaul #12, Nov 2 2026): every open pick this manager can offer (canTradePick, from
  // the server's pick rows), the Draft Board's Trade action on them, and the trade table on the pick tapped. Whether the
  // offer may go out is the server's call when it is sent. A trade that goes through comes back on the stream
  // (picks_traded), so the board, the band and "your next pick" redraw from the detail like any other draft event.
  const [tradePick, setTradePick] = useState<number | null>(null);
  const pickTrade = useMemo<BoardTrade | null>(() => {
    if (!season || !d || !detail?.pickRows) return null;
    const picks = new Set<number>();
    const total = (d.draftOrder?.length ?? 0) * d.rounds;
    for (let o = 1; o <= total; o++) if (canTradePick(r, o)) picks.add(o);
    return picks.size ? { picks, onTrade: setTradePick } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, season]);
  const commish = !!detail?.isCommissioner;
  // An offline draft is often on a TV in the room, so the commissioner's bar carries the TV board.
  const tv = useDraftTvLink(id, commish && offlineSnake && d?.status !== "complete");
  // Keeper and Dynasty Values, Phase 3: a keeper league's startup snake draft reads its keeper panel and the
  // picks whose keeper moved; it reads again when the keepers are seated or a pick changes hands.
  const keeperRoom = season && !outside && d?.type === "startup" && keeperOutlookKind(detail?.league ?? {}) === "pick";
  const keeperVersion = `${d?.status ?? ""}:${(detail?.selections ?? []).filter((x: any) => x.madeBy === "keeper").length}:${JSON.stringify(detail?.pickOwners ?? {})}`;
  const draftKeepers = useDraftKeepers(id, !!keeperRoom, keeperVersion);
  const keeperPanel = useMemo(() => (draftKeepers.seats ? <DraftKeepersPanel seats={draftKeepers.seats} phone={isMobile} /> : null), [draftKeepers.seats, isMobile]);
  // Full-season rooms (draft room overhaul, Nov 1 2026): the app bar and the status band with its drain bar.
  // An offline draft runs no clock, so its band has no drain bar (the row keeps a clock value it never uses).
  const pickClock: number | null = r.offline ? null : d?.pickClockSeconds ?? null;
  const band = useMemo(() => (season && !outside ? { clockSeconds: pickClock } : null), [season, outside, pickClock]);
  // Pick Clock: once a full-season snake draft starts, Pick History and the phone's room menu read each
  // pick's time on the clock; the version moves whenever a turn ends (a pick, a skip) or the draft pauses or resumes.
  const timesVersion = `${d?.status ?? ""}:${(detail?.selections ?? []).length}:${d?.currentPickNo ?? ""}`;
  const pickTimes = useMemo(() => (season && d && d.status !== "scheduled" && d.mode !== "offline" ? { draftId: id, version: timesVersion } : null), [season, d, id, timesVersion]);
  // A desktop's running draft is the three panels: a fixed view while the clock runs, every panel scrolling inside itself.
  const threePanels = !!band && !isMobile && d?.status !== "complete";
  const fitted = threePanels;
  // The stats table's league scoring, and where the draft's Pick Impact and odds read true (wave 3, leagueRoomHookup:
  // the draft's type and its frozen pool filter, so a rookie or unrostered-pool draft shows no Pick Impact).
  const seasonStats = season ? { scoring: detail?.league?.settings?.scoring ?? null, impact: d ? leagueRoomHookup(d) : null } : null;
  // The Chat button: brings the desktop rail's Room Chat into view, or opens it as a drawer when the rail is not showing
  // (the Draft Board view); on a phone, the full-screen sheet. The badge counts unread messages.
  const openChat = () => { if (!isMobile && railChat.current) railChat.current.focus(); else setChatOpen((o) => !o); };
  const chatLabel = roomChat.unread ? `Chat, ${roomChat.unread} unread` : "Chat";
  const chatUnread = roomChat.unread > 0 && <span className="ml-1 rounded-full bg-[#2D7A22] px-[5px] text-[10px] font-bold leading-[16px] text-white dark:bg-primary" data-testid="chat-unread">{roomChat.unread}</span>;

  // Draft Complete in a full-season league room (board "Desktop: Draft Complete + Recap", Nov 1 2026): the recap in place
  // of the status band, with View Full Board and Go to the League in the app bar (on a phone, under the recap's hero).
  const recapOn = seasonRecapShown({ season, outside, status: d?.status });
  const roomView = useRef<RoomViewHandle | null>(null);
  const viewBoard = useCallback(() => roomView.current?.showBoard(), []);
  const commishOpen = useRef<(() => void) | null>(null);
  const leagueHref = leagueId ? leaguePathFor({ id: leagueId, kind: detail?.league?.kind }) : null;
  const recapDraft = useMemo(() => (recapOn && d ? { rounds: d.rounds, type: d.type, mode: d.mode, startedAt: d.startedAt ?? null, completedAt: d.completedAt ?? null, draftOrder: d.draftOrder ?? [] } : null), [recapOn, d]);
  const recapLeague = useMemo(() => ({ name: leagueName, kind: detail?.league?.kind ?? null, seasonYear: detail?.league?.seasonYear ?? null, scoring: detail?.league?.settings?.scoring }), [leagueName, detail?.league]);
  const recap = recapOn && recapDraft && built ? (
    <LeagueRecap draftId={id} state={built.state} draft={recapDraft} league={recapLeague} myFranchiseId={detail?.myFranchiseId ?? null}
      phone={isMobile} leagueHref={leagueHref} onViewBoard={viewBoard} />
  ) : null;

  // Done: the banner and the grades sit under the room's title line, which already says "Draft complete",
  // so the banner says what that means and links back to the league. A season room shows its recap instead.
  const completeBanner = d?.status === "complete" && !recapOn ? (
    <>
      <section className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-primary/40 bg-primary/10 px-4 py-3" role="status" data-testid="draft-complete">
        <span className="text-[16px] font-bold">{outside ? "Every pick is in." : "Rosters are set."}</span>
        {leagueId && (
          <Link href={leaguePathFor({ id: leagueId, kind: detail?.league?.kind })} className="inline-flex min-h-[44px] items-center rounded-md bg-primary px-4 text-[14px] font-semibold text-primary-foreground hover:bg-primary/90">
            Go to the League
          </Link>
        )}
      </section>
      {/* Draft Grades read the baseball board. */}
      {!outside && <section className="mb-4 rounded-lg border border-border bg-card"><div className="border-b border-border px-5 py-3 font-display text-[18px]">Draft Grades</div><DraftGrades id={id} /></section>}
    </>
  ) : null;

  if (!built || !reveal.displayState) {
    return (
      <div className="min-h-screen bg-background px-4 py-10 text-center text-sm text-muted-foreground">
        {d && d.status === "scheduled" ? topStrip() : "Loading the draft room"}
        {d && d.status === "scheduled" && (
          <p className="pt-6">The room opens with the full board once the draft has a pool. If this hangs, the pool is still building.</p>
        )}
        {chatSheet()}
      </div>
    );
  }

  // The room's chat: the bottom of the desktop rail; a season room docks it in its rail (desktop) or shows it as the
  // phone's Chat tab, with "N Here" opening who is in the room (the season rail has no In the Room card).
  const chatProps = season
    ? { chat: <RoomChat chat={roomChat} variant={isMobile ? "phone" : threePanels ? "panel" : "dock"} handleRef={isMobile ? undefined : railChat} herePopover safeBottom={false} />, chatUnread: roomChat.unread }
    : { chat: isMobile ? null : <RoomChat chat={roomChat} variant="rail" handleRef={railChat} /> };

  /** The Chat button's view: full screen on a phone, a right-edge drawer on a desktop. A render helper, not a component. */
  function chatSheet() {
    return chatOpen ? <RoomChatSheet chat={roomChat} phone={isMobile} onClose={closeChat} /> : null;
  }

  /** Full-season league rooms (boards Main, YourTurn and PhoneTurn): the app bar in place of the top strip. */
  function appBar() {
    // A phone's draft has no app bar: its status strip carries the ⋮ menu (room/RoomMenuSheet.tsx). The recap keeps the bar.
    if (!d || (isMobile && band && !recapOn)) return null;
    const live = d.status === "active";
    const pill: { label: string; tone: AppBarTone } = live
      ? { label: party ? "Draft Party" : d.mode === "offline" ? "Offline Draft" : d.mode === "live" ? "Live Draft" : "Slow Draft", tone: "live" }
      : { label: d.status === "complete" ? "Draft Complete" : STATUS_LABEL[d.status] ?? d.status, tone: d.status === "paused" ? "paused" : "muted" };
    // A phone has the Chat tab (with its unread badge) in the room's bottom bar, and a running desktop docks the feed, so
    // only a finished draft's desktop bar carries a Chat button.
    const chat = isMobile || threePanels ? null : (
      <button type="button" onClick={openChat} aria-label={chatLabel} className={`${APP_BAR_BUTTON} px-3.5`}>
        <MessageSquare className="h-4 w-4" />Chat{chatUnread}
      </button>
    );
    return (
      <RoomAppBar phone={isMobile} note={threePanels && d.currentPickNo != null ? `Round ${Math.ceil(d.currentPickNo / (d.draftOrder?.length || 1))} of ${d.rounds} · Pick #${d.currentPickNo} of ${(d.draftOrder?.length ?? 0) * d.rounds}` : null} backHref={leagueId ? leaguePathFor({ id: leagueId, kind: detail?.league?.kind }) : null} title={leagueName} pill={pill}
        badge={detail?.adminView ? <AdminViewPill view={detail.adminView} /> : null} draftId={id}
        actions={<>
          {d.status === "complete" && !commish && <DraftCsvButton draftId={id} className={`${APP_BAR_BUTTON} px-3.5`}>Export CSV</DraftCsvButton>}
          {/* Trade Picks shows the Draft Board, where a tap on an open pick starts one; Draft Order opens its sheet. */}
          {tv && <button type="button" onClick={tv.open} className={`${APP_BAR_BUTTON} px-3.5`} data-testid="app-bar-tv-board"><Tv className="h-4 w-4" aria-hidden />TV Board</button>}
          {commish && <CommishMenu r={r} onShowBoard={viewBoard} orderSheet onForcePick={focusRoomSearch} />}
          {recapOn && !isMobile && (
            <>
              <button type="button" onClick={viewBoard} className={`${APP_BAR_BUTTON} px-4`} data-testid="app-bar-view-board">View Full Board</button>
              {leagueHref && <Link href={leagueHref} className={LEAGUE_BTN} data-testid="app-bar-go-league">Go to the League<ArrowRight className="h-4 w-4" aria-hidden /></Link>}
            </>
          )}
        </>}
        sound={{ on: reveal.soundOn, onToggle: () => reveal.setSoundOn(!reveal.soundOn) }}
        alerts={r.myIds.length ? <TurnAlertsButton size={isMobile ? "phone" : "app"} phone={isMobile} /> : null}
        chat={chat} />
    );
  }

  function topStrip() {
    if (!d) return null;
    if (season && !outside) return appBar();
    return (
      <div className="border-b border-border bg-card/80">
      <div className="container mx-auto flex max-w-[1380px] flex-wrap items-center gap-2 px-4 xl:px-8 py-2">
        {leagueId && (
          <Link href={leaguePathFor({ id: leagueId, kind: detail?.league?.kind })} className="flex min-h-[44px] items-center gap-1 text-sm font-semibold text-muted-foreground hover:text-foreground">
            <ChevronLeft className="h-4 w-4" /> League
          </Link>
        )}
        <span className="rounded-md border border-border px-1.5 py-0.5 text-[11px] font-bold max-md:hidden">{party ? "Draft Party" : d.mode === "live" ? "Live Draft" : "Slow Draft"}</span>
        <span className={`rounded-md border px-1.5 py-0.5 text-[11px] font-bold ${d.status === "active" ? "border-primary/40 bg-primary/10 text-primary" : d.status === "paused" ? "border-amber-500/40 bg-amber-500/10 text-amber-600" : "border-border"}`}>{STATUS_LABEL[d.status] ?? d.status}</span>
        {detail?.adminView && <AdminViewPill view={detail.adminView} />}
        <span className="flex-1" />
        {/* The commissioner finds the export in the Commissioner menu; everyone else keeps the button. */}
        {d.status === "complete" && !commish && <DraftCsvButton draftId={id} className="inline-flex h-9 items-center rounded-md border border-border bg-background px-3 text-[13px] font-bold">Export CSV</DraftCsvButton>}
        {/* One visible Pause (or Resume, or Start Now) and the Commissioner menu (desktop); one icon and a sheet (phone). */}
        {commish && <CommishMenu r={r} onForcePick={focusRoomSearch} />}
        {/* Phone: who is in the room (the desktop rail has the In the Room card). */}
        <InTheRoomButton draftId={id} />
        {/* Phone: an icon button, so the strip stays one row. Desktop: brings the rail's Room Chat into view, or opens
            it as a drawer when the rail is not showing (the Draft Board view). The badge counts unread messages. */}
        <SmallButton variant="outline" onClick={openChat} aria-label={chatLabel}>
          <MessageSquare className="h-3.5 w-3.5 md:mr-1" /><span className="max-md:hidden"> Chat</span>
          {chatUnread}
        </SmallButton>
      </div>
      </div>
    );
  }

  return (
    <div className={fitted ? "relative flex h-[100dvh] flex-col overflow-hidden bg-background" : "min-h-screen bg-background"}>
      {topStrip()}
      {season && r.myIds.length > 1 && <div className="container mx-auto max-w-[1380px] pt-2"><DraftTeamSwitcher r={r} compact /></div>}
      {partyLine && (
        <div className="border-b border-primary/30 bg-primary/10 px-3 py-1.5 text-center text-xs font-semibold text-primary" data-testid="party-line">{partyLine}</div>
      )}
      {chosenOwed != null ? (
        <div className="border-b border-primary/30 bg-primary/10 px-3 py-1.5 text-center text-xs font-semibold text-primary" data-testid="owed-line">
          Your next Draft fills pick {overallLabel(chosenOwed, teamCount)} for {r.fname.get(r.ownerOf(chosenOwed)) ?? "the team"}. <button type="button" onClick={() => r.setOwedTarget(null)} className="underline">Cancel</button>
        </div>
      ) : myOwedElsewhere.length > 0 && (
        <div className="border-b border-primary/30 bg-primary/10 px-3 py-1.5 text-center text-xs font-semibold text-primary" data-testid="owed-line">{owedPickLine(myOwedElsewhere.map((pn) => overallLabel(pn, teamCount)))}</div>
      )}
      {/* Season rooms: the status band says it (amber, "Draft Paused"). */}
      {d?.status === "paused" && !band && (
        <div className="border-b border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-center text-xs font-semibold text-amber-700 dark:text-amber-400">
          {PAUSE_NOTE}
        </div>
      )}
      {/* Same page frame as the mock pages: without it the room sits
          edge-to-edge and the board reads crushed.
          */}
      {/* Season rooms: the status band sits right under the app bar, edge to edge. */}
      {/* A season room keeps its own bottom room (the rail runs to the viewport's edge, the phone tabs need theirs). */}
      <main className={threePanels ? (fitted ? "flex min-h-0 flex-1 flex-col" : undefined) : `container mx-auto max-w-[1380px] px-4 xl:px-8 ${season ? "pb-0" : "pb-9"} ${band ? "pt-0" : "pt-4"} ${LIVE_TAP}`}>
        {/* A season room shows the card under its status band (liveMode.preDraft); the other rooms lead with it. */}
        {/* Commissioner OKs Each (Draft Room Settings): the phone pick waiting for the commissioner's word. */}
        {commish && offlineSnake && d?.status === "active" && <div className={threePanels ? "flex-none px-4 pb-1" : undefined}><PendingPhonePickCard draftId={id} /></div>}
        {d?.status === "scheduled" && !band && <PreDraftCard d={d} franchises={detail?.franchises ?? []} myIds={r.myIds} league={detail?.league} orderLog={season ? detail?.orderLog ?? null : null} />}
        <DraftRoom
          state={reveal.displayState}
          reveal={reveal}
          onPick={(pid) => { void onPick(pid); }}
          onRestart={() => { /* live drafts have no restart */ }}
          liveMode={{ rankBy, deadlineMs, title: leagueName, banner: completeBanner, status: d?.status, myTurn, busy: pickBusy, noClock: offlineSnake, ...(myKept.length ? { kept: myKept } : {}), ...(rostered.length ? { rostered } : {}), ...(myMinors ? { minors: myMinors } : {}), simple, extra, outside: outsideRoom, forTeam, owedPick: owedPick != null ? { overall: owedPick, label: owedLabel } : null, skipsAtZero, skipsOnExpiry, pickAllowed, autoDraft: r.autoDraft, onAutoDraftChange: r.myIds.length && !r.offline ? (on) => { void r.setAutoDraft(on); } : undefined, ...(instantRoom ? { instantPick: r.instant, onInstantPickChange: (on: boolean) => r.saveQueue({ instantPick: on }) } : {}), showProspects: season, ...(seasonStats ? { statsTable: seasonStats } : {}), draftId: id, leagueId, myFranchiseId: detail?.myFranchiseId ?? null, minorsHidden: r.minorsHidden, onNeedMinors: needMinors, myPicks, orderWaiting, sleep: d ? { start: d.pauseStartMinutes ?? null, end: d.pauseEndMinutes ?? null, timezone: d.timezone ?? null } : null, statusBand: band, preDraft: band && d?.status === "scheduled" ? <PreDraftCard d={d} franchises={detail?.franchises ?? []} myIds={r.myIds} league={detail?.league} orderLog={detail?.orderLog ?? null} strip={threePanels} boardNote={detail?.boardNote ?? null} hostOrder={detail?.hostOrder ?? null} /> : null, ...(isMobile && band ? { roomMenu: { title: leagueName, backHref: leagueId ? leaguePathFor({ id: leagueId, kind: detail?.league?.kind }) : null, badge: detail?.adminView ? <AdminViewPill view={detail.adminView} /> : null, draftId: id, onCommish: commish ? () => commishOpen.current?.() : null, pickTimes } } : {}), ...(season ? { recap, viewRef: roomView, pickTrade, keepers: keeperPanel, keeperMoves: draftKeepers.moves, pickTimes } : {}), ...chatProps }}
          initialQueue={detail?.myQueue?.queue ?? []}
          initialView={d?.status === "complete" ? "board" : "players"}
          onQueueChange={r.myIds.length ? (ids) => r.saveQueue({ queue: ids }) : undefined}
        />
      </main>
      {chatSheet()}
      {/* The phone room's Commissioner sheet: no button of its own, the ⋮ menu opens it. */}
      {commish && isMobile && band && !recapOn && <CommishMenu r={r} onShowBoard={viewBoard} orderSheet onForcePick={focusRoomSearch} phoneTrigger="none" openRef={commishOpen} phone />}
      {/* Outside main, so the trade table keeps its own sizes (main's LIVE_TAP would stretch every control in it). */}
      {tradePick != null && <PickTradeTable r={r} pickNo={tradePick} onClose={() => setTradePick(null)} />}
    </div>
  );
}
