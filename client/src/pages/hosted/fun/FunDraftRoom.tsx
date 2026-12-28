/**
 * Draft room in the fun-league shell (phone + desktop). Same engine, events
 * and endpoints as the dynasty DraftRoom; only the chrome changes: Bebas
 * titles, Inter data rows, section tabs, no pills, no horizontal scroll on
 * the phone (the board becomes a per-round list there).
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MsLeft } from "@/components/draft/clock";
import { CardIcon, DraftBoardIcon } from "./LeagueIcons";
import { startFailedLine } from "./draftTab";
import { errMsg } from "@/lib/errMsg";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, ApiError } from "@/lib/queryClient";
import { useIsMobile } from "@/hooks/use-mobile";
import { franchiseForDraftPick, orderKindOf, draftOptionsOf, openOwedPicks, orderDrawWaits, totalPicks, isOfflineDraft, inPersonAuctionNote, type OpenSeatsMode } from "@shared/hosted/draftMath";
import { Star } from "lucide-react";
import { posList, Shell, TitleBar, SectionTabs, BottomBar, RosterRow, ColHead, SmallButton, BigButton, Segmented, primaryPos, fmtMoney, SheetActions, HIT } from "./AppShell";
import { Sheet, Field, inputCls } from "./Sheet";
import { OrderPanel, PickTradeTable, canTradePick } from "./DraftRoomTools";
import { CommishMenu, DraftCsvButton, DraftGrades } from "./CommishDraftSheet";
import { useKeeperCutPost } from "./KeeperCutHold";
import { pickLabel } from "@shared/hosted/pickLabel";
import { fmtCountdown } from "@shared/hosted/draftTvBoard";
import { DeskPage, Container, FantasyNav, Card, DeskButton, DeskTable, PlayerCell, DeskControls, ViewTabs } from "./DesktopShell";
import { TeamBadge } from "@/components/ui/team-badge";
import { DraftStatusTags, passesStatusFilter } from "@/components/draft/DraftStatusTags";
import { Star as StarIcon, MessageSquare } from "lucide-react";
import { assignSlots, slotEligible, hasSlots, slotLabel, DRAFTABLE_SLOTS, type CustomSlot, type RosterSlots, type SlotKey } from "@shared/hosted/rosterSlots";
import { apiPath } from "@/lib/discordActivity";
import { linkDraftToLeague, getActingTeam, switchActingTeam } from "@/lib/actingTeam";
import type { DraftReactionKind, ReactionMap } from "@shared/hosted/draftReactions";
import { CHAT_HIDDEN_EVENT, CHAT_REMOVED_EVENT } from "@shared/hosted/chatSafety";
import { isPoolKey, useDraftCacheSync } from "./draftCacheSync";
import { addChatEvent, chatCutoff, clockSkewMs, mergeChatList, newSaveId, OWN_SAVES_KEPT, pickAskOf, pickRequestOf, queueSaveBody, queueSignalAction, streamIsSilent, streamReopensOnReturn, STREAM_WATCH_MS, type PickAsk, type QueueChange, type QueueSavedSignal } from "./draftRoomSync";
import { keeperOutlookKind } from "@shared/hosted/keeperOutlook";
import type { AuctionRoomKeepers } from "@shared/hosted/keeperBoards";
import { auctionBiddingRoom, auctionBiddingOf, cannotBidLine, lowestNextBid, type AuctionBidding } from "@shared/hosted/auction";
import { useDraftKeepers } from "./DraftKeepers";
import { AuctionBidCard, AuctionPhoneScreen, AuctionRoomPanel, auctionPhoneFor } from "./AuctionRoom";
import { DRAFT_POOL_POSITIONS, matchesPos } from "@shared/hosted/draftPoolFilter";
import { DraftPhoneScreen, PendingPhonePickCard } from "./DraftPhone";
import { canPassPick, passedOutLine, pickSkipped } from "@shared/hosted/draftRun";

interface Franchise { id: string; name: string; userId: string | null; draftPosition: number | null }
interface Selection { pickNo: number; round: number; slotInRound: number; franchiseId: string; playerId: string; madeBy: string }
export interface DraftDetail {
  /** The last event the server had when it read this detail: the room applies the events after it in place (draftCacheSync.ts). */
  eventSeq?: number;
  /** A demo league's draft only: the league clock minus the wall clock, so its deadlines count down on this device. */
  clockOffsetMs?: number;
  /** WP4 4.2: why a scheduled start did not go through, until the draft is moved. */
  startError?: { at: string; code: string; message: string; scheduledAt?: string | null } | null;
  draft: { id: string; leagueId: string; mode: "slow" | "live" | "offline"; type: string; status: string; rounds: number; thirdRoundReversal: boolean; pickClockSeconds: number; draftOrder: string[]; currentPickNo: number | null; currentPickDeadline: string | null; scheduledAt?: string | null; startedAt?: string | null; completedAt?: string | null; poolFilter?: any; pauseStartMinutes?: number | null; pauseEndMinutes?: number | null; timezone?: string };
  selections: Selection[]; franchises: Franchise[]; myFranchiseId: string | null; myFranchiseIds?: string[]; isCommissioner: boolean; onClockFranchiseId: string | null;
  /** Admin draft room: how the site admin is in the room, null for everyone else. */
  adminView?: "spectator" | "commissioner" | "manager" | null;
  /** Traded picks (hardening plan 3.2): overall pick number to its current owner and the slot's original team. */
  pickOwners?: Record<number, { franchiseId: string; originalFranchiseId: string }>;
  /** In-room pick trades: the pick row behind each overall pick. */
  pickRows?: Record<number, { pickId: string; franchiseId: string; originalFranchiseId: string; used: boolean }>;
  /** Pick value in the league's own pricing (hardening plan 5.3), by overall pick number. */
  pickValues?: Record<number, number>;
  /** Names for every selection (hardening plan 5.4), even players outside the loaded pool. */
  playersById?: Record<string, { name: string; team: string | null; positions: string[]; /** Where a player no MLB club holds plays; absent for everyone else. */ club?: string | null }>;
  myQueue: { queue: string[]; watchlist: string[]; autopickEnabled: boolean } | null;
  /** Keeper customization: kept players that fill their rounds when a scheduled startup draft starts. */
  keeperSlots?: number;
  /** Your keepers before the draft seats them, for the room's My Team. */
  myKeepers?: string[];
  /** Which of your players qualify for the league's Minors spots. */
  minorsEligible?: string[];
  /** DR10: the host this draft's order came over from ("Fantrax") while nothing has changed it; null otherwise. */
  hostOrder?: string | null;
  /** Dec 5 2026: the commissioner's order tools offer the order from the brackets (draftOrderBasis.ts bracketOrderOffered). */
  bracketOrderTool?: boolean;
  /** DR6: a keeper league's scheduled startup draft before its keeper cut: what the board is missing and until when; null otherwise. */
  boardNote?: string | null;
  league?: { id: string; name: string; kind: string | null; /** Which picks and pick conditions the room's trade table offers (X08). */ leagueType?: string | null; inviteCode: string | null; rosterSlots?: RosterSlots | null; seasonYear?: number; state?: string | null; settings?: any; /** Playoff Draft and Long Ball: the Open Seats setting (L-D5). */ openSeats?: OpenSeatsMode | null; /** Copies of each player (one unless the league allows more). */ copies?: number } | null;
  /** Present on auction drafts (plan 4.1). */
  auction?: AuctionView | null;
  /** How the order was set (plan 4.2). */
  orderLog?: OrderLog | null;
}
export interface OrderLog { method: "manual" | "random" | "standings" | "lottery" | "brackets"; order: string[]; by: string; at: string; source?: string; /** "brackets": asked for from the brackets, which had no final results. */ fallback?: string; lottery?: { config: { teams: number; style: string; drawn: number }; pool: string[]; odds: Record<string, number>; winners: string[]; draws: { pick: number; ticket: number; franchiseId: string }[]; landed: Record<string, number>; seed: number } }
export interface AuctionLot { state: "nominating" | "bidding"; turn: number; lotNo: number; nominator: string | null; playerId: string | null; nominatedBy: string | null; price: number; leader: string | null; bidders: number; deadline: string | null; myMax: number | null }
export interface AuctionView {
  format: "auction";
  settings: { budget: number; minBid: number; increment: number; nominationClockSeconds: number; bidClockSeconds: number; bidTopUpSeconds: number; bidding?: AuctionBidding };
  spots: number;
  lot: AuctionLot | null;
  books: Record<string, { spent: number; filled: number; left: number; maxBid: number }>;
  selections: { pickNo: number; round: number; franchiseId: string; playerId: string; bid: number; madeBy: string }[];
}
interface PoolPlayer { id: string; rank: number; name: string; team: string | null; positions: string[]; /** A commissioner set these positions for this league. */ posOverride?: boolean; age?: number | null; extra?: any; /** IL and Prospect tags. */ onIl?: boolean; prospect?: boolean; /** Where a player no MLB club holds plays, as the server sends it (pool rows and the detail's playersById); printed in place of his team. */ club?: string | null }
interface ChatMsg { id?: string; userId: string; displayName?: string | null; body: string; at?: string; createdAt?: string }
/** A pause or a resume from the draft stream, for Room Chat's dividers. */
export interface RoomLogEntry { seq: number; type: "paused" | "resumed"; at: string }

/** The position filter's chips and rule live in shared, where the app's draft pool reads them too. */
const POS = DRAFT_POOL_POSITIONS;
/** At 0:00 the clock says what happens next instead of sitting at zero until the autopick lands. */
const TIME_UP = "Time is up. Auto-picking...";

/** A Best Ball 40 room's cell (F4b): Frank's projected points under the room's scoring and the season-long consensus rank, as the server sends them. */
const isRoomCell = (x: any) => !!x && ("pts" in x || "consensus" in x);
const roomCell = (x: { pts?: number; consensus?: number }) => [x.pts != null ? `${x.pts} pts` : null, x.consensus != null ? `consensus #${x.consensus}` : null].filter(Boolean).join(" · ");
const extraLine = (p: PoolPlayer) => isRoomCell(p.extra) ? roomCell(p.extra) : p.extra?.avgFt ? `${p.extra.hr} HR · ${p.extra.avgFt} ft avg (${p.extra.season})` : p.extra && "opp" in p.extra ? (p.extra.bye ? "Bye" : p.extra.opp ? `vs ${p.extra.opp}` : "TBD") + (p.extra.round ? ` · ${p.extra.round}` : "") : "";

// Stable empties while the pool loads: a fresh [] or {} on every render made LiveMockDraft rebuild its
// board state each render, and usePacedReveal loads that state during render, so a finished draft's room looped
// until React gave up (error #301).
const NO_POOL: PoolPlayer[] = [];
const NO_TAGS: Record<string, { onIl?: boolean; prospect?: boolean }> = {};
const NO_RANKS: Record<string, number> = {};
const NO_AGES: Record<string, number> = {};

/** `mlbOnly` (the Playoff Draft Pro Table, Sep 27 2026) asks the server for the pool without minor leaguers. */
export function useDraftRoom(id: string, opts: { mlbOnly?: boolean } = {}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [chat, setChat] = useState<ChatMsg[]>([]);
  // Set with the first list, in the same commit: Room Chat counts unread from here, so the history has to be in `chat` first.
  const [chatLoaded, setChatLoaded] = useState(false);
  const lastSeq = useRef(0);
  const { data, isLoading } = useQuery<DraftDetail>({ queryKey: [`/api/hosted/drafts/${id}`] });
  const { data: poolData } = useQuery<{ players: PoolPlayer[]; pickedTags?: Record<string, { onIl?: boolean; prospect?: boolean }>; /** Drafted players' places on the whole board. */ pickedRanks?: Record<string, number>; /** Drafted players' ages (season leagues). */ pickedAges?: Record<string, number>; /** Drafted players' market ADP, where the pool sends ADP. */ pickedAdp?: Record<string, number>; minorsHidden?: number}>({ queryKey: [`/api/hosted/drafts/${id}/pool${opts.mlbOnly ? "?scope=mlb" : ""}`], staleTime: 30_000, placeholderData: (prev) => prev });
  const { data: chatData } = useQuery<{ messages: ChatMsg[]; reactions?: ReactionMap; reactionsReady?: boolean }>({ queryKey: [`/api/hosted/drafts/${id}/chat`] });
  // Room Chat: reactions on messages and picks (off until migration 0117), kept live from the stream,
  // and the pauses and resumes the stream replays, for the feed's dividers.
  const [reactions, setReactions] = useState<ReactionMap>({});
  const [roomLog, setRoomLog] = useState<RoomLogEntry[]>([]);
  // DC9: the list is the newest 500 lines, and the stream replays the whole log. The list merges with any
  // line the stream brought first, and a replayed line older than the first list stays out (useRoomChat counts the
  // history as read, so it must not come back as new).
  const chatFrom = useRef<number | null>(null);
  useEffect(() => {
    if (chatData?.messages) {
      const list = chatData.messages;
      if (!chatLoaded) chatFrom.current = chatCutoff(list);
      setChat((c) => mergeChatList(c, list));
    }
    if (chatData) setChatLoaded(true);
    if (chatData?.reactions) setReactions(chatData.reactions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatData]);
  // Multiple teams per manager: draft requests carry the league's acting team. Link the draft to its
  // league once the detail loads, and reload it when a team was already picked for that league.
  const leagueId = data?.draft?.leagueId ?? null;
  useEffect(() => {
    if (leagueId && linkDraftToLeague(id, leagueId) && getActingTeam(leagueId)) qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${id}`] });
  }, [id, leagueId, qc]);
  // Realtime: EventSource cannot send the bearer header, so take a two-minute draft ticket first and
  // open /stream?t=. A dropped stream reconnects with a fresh ticket and backoff (2 s doubling to 60 s). While the
  // stream is down, or when it cannot be opened at all, the room polls /events every 5 s with the same handler.
  // Event patching (draft room overhaul #8, Nov 2 2026): every event goes to the cache sync, which applies a pick, the
  // next clock and an undo to the cached detail and pool in place and reads them again only when it has to.
  const cacheSync = useDraftCacheSync(id);
  const [streamUp, setStreamUp] = useState(false);
  const onEvent = useRef<(e: any) => void>(() => {});
  const onQueueSaved = useRef<(signal: QueueSavedSignal) => void>(() => {});
  onEvent.current = (e: any) => {
    if (!e || typeof e.seq !== "number" || e.seq <= lastSeq.current) return;
    lastSeq.current = e.seq;
    cacheSync.receive(e);
    if (e.type === "chat") {
      // The event carries messageId; the /chat list carries id. Key on it so a replayed event never doubles a line.
      const msg: ChatMsg = { ...e.payload, id: e.payload?.messageId ?? e.payload?.id };
      setChat((c) => addChatEvent(c, msg, chatFrom.current));
      return;
    }
    if (e.type === CHAT_REMOVED_EVENT) { setChat((c) => c.filter((m) => m.id !== e.payload?.messageId)); return; }
    // The event carries the target's whole set, so the room needs no refetch.
    if (e.type === "reaction") {
      if (typeof e.payload?.key === "string") setReactions((m) => ({ ...m, [e.payload.key]: e.payload.reactions ?? {} }));
      return;
    }
    if ((e.type === "paused" || e.type === "resumed") && e.createdAt) setRoomLog((l) => [...l, { seq: e.seq, type: e.type, at: String(e.createdAt) }]);
    // Restart grace: the server gave the pick on the clock another minute after a restart.
    if (e.type === "clock_extended") toast({ title: e.payload?.message ?? "Clock extended after a server restart" });
  };
  useEffect(() => {
    if (!id) return;
    let es: EventSource | null = null; let closed = false; let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Each connect has a number: one that was waiting for its ticket when a newer one began gives way to it.
    let run = 0;
    const schedule = () => {
      if (closed || timer) return;
      const wait = Math.min(60_000, 2_000 * 2 ** attempt++) + Math.floor(Math.random() * 1_000);
      timer = setTimeout(() => { timer = null; void connect(); }, wait);
    };
    const connect = async () => {
      if (closed) return;
      const mine = ++run;
      let ticket: string;
      try {
        ticket = (await (await apiRequest("POST", `/api/hosted/drafts/${id}/stream/ticket`)).json()).ticket;
      } catch (err) {
        // A server hiccup or a dropped network retries; not signed in, not a member, a sample league or admin
        // view-as (apiRequest refuses the POST) will not change, so the /events poll carries the room instead.
        const status = err instanceof ApiError ? err.status : 0;
        if (mine === run && (status >= 500 || status === 429 || err instanceof TypeError)) schedule();
        return;
      }
      if (closed || mine !== run) return;
      const src = new EventSource(apiPath(`/api/hosted/drafts/${id}/stream?after=${lastSeq.current}&t=${encodeURIComponent(ticket)}`));
      es = src;
      lastFrame = Date.now();
      src.addEventListener("ready", () => { lastFrame = Date.now(); attempt = 0; setStreamUp(true); });
      // DC6: the server's named ping every 25 seconds, so a quiet room still shows its stream is alive.
      src.addEventListener("ping", () => { lastFrame = Date.now(); });
      // DC1: this team's queue was saved somewhere (the app, another tab or device): read it again now.
      src.addEventListener("queue_saved", (ev: MessageEvent) => { lastFrame = Date.now(); try { onQueueSaved.current(JSON.parse(ev.data)); } catch { /* a bad frame is skipped */ } });
      for (const type of ["chat", "pick_made", "clock_started", "clock_set", "draft_reset", "paused", "resumed", "undo", "seat_reassigned", "draft_completed", "draft_started", "nomination_open", "lot_opened", "bid", "keepers_loaded", "order_set", "pick_passed", "pick_skipped", "picks_skipped", "rounds_added", "team_back_in", "owed_picks", "pick_reassigned", "picks_traded", "auto_draft", "clock_extended", "settings_changed", "reaction", CHAT_HIDDEN_EVENT, CHAT_REMOVED_EVENT]) {
        src.addEventListener(type, (ev: MessageEvent) => { lastFrame = Date.now(); try { onEvent.current(JSON.parse(ev.data)); } catch { /* a bad frame is skipped */ } });
      }
      // The browser would retry with the same (soon expired) ticket; close it and reconnect with a fresh one.
      src.onerror = () => { if (es !== src) return; src.close(); es = null; setStreamUp(false); schedule(); };
    };
    // DC6: a stream can die with no error (a network switch, a proxy that drops quietly, a laptop waking).
    // After STREAM_SILENCE_MS with no frame the room drops it and reconnects; the /events poll covers the gap meanwhile.
    let lastFrame = Date.now();
    const reconnectIfSilent = () => {
      if (!es || !streamIsSilent(lastFrame, Date.now())) return;
      es.close(); es = null; setStreamUp(false); attempt = 0; schedule();
    };
    const watch = setInterval(reconnectIfSilent, STREAM_WATCH_MS);
    // A fresh stream now, whatever the one it has says (DRV3, Dec 4 2026): a socket that died while the phone slept or
    // changed networks reports nothing, and waiting out the silence check left the room behind for most of a pick
    // clock. The new stream asks for the events after the last one seen, so nothing shows twice.
    const reopen = () => {
      if (closed) return;
      if (timer) { clearTimeout(timer); timer = null; }
      if (es) { es.close(); es = null; setStreamUp(false); }
      attempt = 0;
      void connect();
    };
    // Back on the page: read the draft again (the clock, the pick and the picks made while away), and open a fresh
    // stream when the page was out of sight long enough for its socket to have died (a glance elsewhere only checks it).
    let hiddenAt: number | null = null;
    const onVisible = () => {
      if (document.visibilityState !== "visible") { hiddenAt = Date.now(); return; }
      qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${id}`] });
      const away = hiddenAt;
      hiddenAt = null;
      if (streamReopensOnReturn(away, Date.now())) reopen(); else reconnectIfSilent();
    };
    // The network came back (Wi-Fi to cell, a tunnel): the old socket is gone even when it never said so.
    const onOnline = () => { qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${id}`] }); reopen(); };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
    if (typeof window !== "undefined") window.addEventListener("online", onOnline);
    void connect();
    return () => {
      closed = true; if (timer) clearTimeout(timer); clearInterval(watch); es?.close(); es = null; setStreamUp(false);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
      if (typeof window !== "undefined") window.removeEventListener("online", onOnline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => {
    if (!id || streamUp) return;
    let stopped = false;
    const poll = async () => {
      try {
        const res = await apiRequest("GET", `/api/hosted/drafts/${id}/events?after=${lastSeq.current}`);
        const { events } = await res.json();
        if (!stopped) for (const e of events ?? []) onEvent.current(e);
      } catch { /* next tick tries again */ }
    };
    const t = setInterval(poll, 5_000);
    return () => { stopped = true; clearInterval(t); };
  }, [id, streamUp]);

  const d = data?.draft;
  const fname = useMemo(() => new Map((data?.franchises ?? []).map((f) => [f.id, f.name])), [data]);
  const fshort = useMemo(() => new Map((data?.franchises ?? []).map((f) => [f.id, (f as any).abbrev || f.name])), [data]);
  const byPick = useMemo(() => new Map((data?.selections ?? []).map((s) => [s.pickNo, s])), [data]);
  const poolById = useMemo(() => { const m = new Map<string, PoolPlayer>(); for (const [id, p] of Object.entries((data as any)?.playersById ?? {}) as [string, any][]) m.set(id, { id, rank: 0, name: p.name ?? id, team: p.team ?? null, positions: p.positions ?? [], age: poolData?.pickedAges?.[id] ?? null, onIl: !!poolData?.pickedTags?.[id]?.onIl, prospect: !!poolData?.pickedTags?.[id]?.prospect, ...(p.club ? { club: p.club } : {}) }); for (const p of poolData?.players ?? []) m.set(p.id, p); return m; }, [poolData, data]);
  // Playoff readiness B2: open spots for a team from the roster shape and what it has drafted so far.
  const slots: RosterSlots | null = (data as any)?.league?.rosterSlots ?? null;
  // Custom slots (X1-X9) count as open spots too.
  const custom: CustomSlot[] = (data as any)?.league?.customSlots ?? [];
  const needsFor = (fid: string | null | undefined): { open: { key: SlotKey; n: number; label: string }[]; fits: (positions: string[]) => boolean } | null => {
    if (!fid || !hasSlots(slots)) return null;
    const picked = (data?.selections ?? []).filter((s) => s.franchiseId === fid).map((s) => ({ id: s.playerId, positions: poolById.get(s.playerId)?.positions ?? [], onIl: false, prospect: false }));
    const a = assignSlots(picked, slots!, custom);
    const open = [...DRAFTABLE_SLOTS, ...custom.map((c) => c.key)].filter((k) => (a.open[k] ?? 0) > 0).map((k) => ({ key: k, n: a.open[k]!, label: custom.some((c) => c.key === k) ? slotLabel(k, custom) : k }));
    const fits = (positions: string[]) => open.some((o) => o.key !== "BN" && slotEligible({ positions, onIl: false, prospect: false }, o.key, custom));
    return { open, fits };
  };
  // Every team the caller runs here; a pick for any of them is theirs to make (the server routes it to that team).
  const myIds = data?.myFranchiseIds?.length ? data.myFranchiseIds : data?.myFranchiseId ? [data.myFranchiseId] : [];
  // Offline draft: held elsewhere. Nobody is on a clock; the commissioner enters every pick, in any slot.
  const offline = isOfflineDraft(d);
  const myTurn = !offline && d?.status === "active" && data?.onClockFranchiseId != null && myIds.includes(data.onClockFranchiseId);
  const owners = data?.pickOwners ?? {};
  const ownerOf = (pickNo: number) => owners[pickNo]?.franchiseId ?? (d ? franchiseForDraftPick(pickNo, d) : "");
  const viaOf = (pickNo: number) => (owners[pickNo] ? fname.get(owners[pickNo].originalFranchiseId) ?? null : null);
  // Skip the Pick When the Clock Expires: the picks still owed, and the ones my teams hold now. A pick made comes off
  // on the next read of the draft; the board is the word until then.
  const owed = openOwedPicks(d, (pn) => byPick.has(pn));
  const myOwed = owed.filter((pn) => myIds.includes(ownerOf(pn)));
  // The owed pick the commissioner chose to make for its team (the Owed Picks sheet); the room's Draft buttons fill it.
  const [owedTarget, setOwedTarget] = useState<number | null>(null);
  // The pick clock's deadline. The room never ticks: the countdowns are MsLeft components
  // (components/draft/clock.tsx) that re-render once a second on their own, so the board and the pool list do not.
  // A demo league's draft (server/hosted/demo) keeps its deadlines on the league's own clock: clockOffsetMs moves them onto
  // this device's clock. Every other draft sends none, so its deadline is the server's as it was.
  // DC8: a device clock that runs fast or slow would still count the server's deadline down wrong, in every
  // room (the classic room runs every auction) and in the tab title, so the room reads the server's Date header once and
  // counts against server time (clockSkewMs: under two seconds of drift is left alone).
  const [skewMs, setSkewMs] = useState(0);
  useEffect(() => {
    let off = false;
    const sent = Date.now();
    apiRequest("GET", `/api/hosted/drafts/${id}/events?after=2147483647`).then((res) => {
      if (!off) setSkewMs(clockSkewMs(res.headers.get("Date"), sent, Date.now()));
    }).catch(() => { /* the device clock stands */ });
    return () => { off = true; };
  }, [id]);
  const deadline = d?.currentPickDeadline ? new Date(d.currentPickDeadline).getTime() - (data?.clockOffsetMs ?? 0) - skewMs : null;
  // On the clock: the browser tab flashes "Your pick! 0:45" every other second, so a manager on another tab sees it.
  // The title is painted from a timer here, not from React state, so the flashing re-renders nothing.
  const baseTitle = useRef<string | null>(null);
  const titleClock = myTurn && !data?.auction && deadline != null;
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (baseTitle.current == null) baseTitle.current = document.title;
    const paint = () => {
      const now = Date.now();
      document.title = titleClock && Math.floor(now / 1000) % 2 === 0 ? `Your pick! ${fmtCountdown(Math.max(0, deadline! - now))}` : baseTitle.current!;
    };
    paint();
    if (!titleClock) return;
    const t = setInterval(paint, 1000);
    return () => clearInterval(t);
  }, [titleClock, deadline]);
  useEffect(() => () => { if (baseTitle.current != null && typeof document !== "undefined") document.title = baseTitle.current; }, []);
  const act = async (method: "POST" | "PUT", path: string, body?: unknown, ok?: string) => {
    try { const res = await apiRequest(method, path, body); const out = await res.json(); if (ok) toast({ title: ok }); return out; }
    catch (e: any) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); return null; }
  };
  const [queueIds, setQueueIds] = useState<string[]>([]);
  // DC1: the stream's queue_saved for the team this room shows, saved elsewhere, reads the queue again (with the draft
  // detail, the read that carries it); the echo of this room's own save (its saveId) is ignored.
  const ownSaves = useRef<string[]>([]);
  onQueueSaved.current = (signal: QueueSavedSignal) => {
    if (queueSignalAction(signal, { team: data?.myFranchiseId ?? null, ownSaves: ownSaves.current }) === "reread") qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${id}`] });
  };
  useEffect(() => { if (data?.myQueue) setQueueIds(data.myQueue.queue); }, [data?.myQueue]);
  // The pool rows ask "queued?" once each: a Set, not a scan of the queue per row.
  const queueSet = useMemo(() => new Set(queueIds), [queueIds]);
  // Pick from my queue as soon as I'm on the clock, kept in the draft's options.
  const instant = !!(data?.myFranchiseId && draftOptionsOf(d).instantPick?.[data.myFranchiseId]);
  // Auto-draft: "chosen" by the manager, "missed" after the clock ran out on their last pick.
  const autoDraft = data?.myFranchiseId ? draftOptionsOf(d).autoDraft?.[data.myFranchiseId] ?? null : null;
  // DC1, DC11: a save sends only what the manager changed, for the team whose queue the room shows, and no
  // watch list (the app keeps one), so it never writes this room's old copy over a change made on another screen.
  const saveQueue = (change: QueueChange) => {
    if (change.queue) setQueueIds(change.queue);
    // An admin watching has no team, so no queue to save.
    if (!myIds.length) return;
    const saveId = newSaveId();
    ownSaves.current = [...ownSaves.current, saveId].slice(-OWN_SAVES_KEPT);
    void act("PUT", `/api/hosted/drafts/${id}/queue`, queueSaveBody(change, { franchiseId: data?.myFranchiseId ?? null, auction: !!data?.auction, saveId })).then((out) => {
      if (out && ((change.instantPick != null && change.instantPick !== instant) || out.picked)) { qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${id}`] }); qc.invalidateQueries({ predicate: isPoolKey(id) }); }
    });
  };
  // The slot the commissioner chose on the board of an offline draft; null means the first open pick.
  const [target, setTarget] = useState<number | null>(null);
  const firstOpen = (() => {
    if (!d) return null;
    if (d.currentPickNo != null) return d.currentPickNo;
    const total = totalPicks(d.rounds, d.draftOrder.length);
    for (let pn = 1; pn <= total; pn++) if (!byPick.has(pn)) return pn;
    return null;
  })();
  // A start that cuts keepers (Start Now, Run Automated Draft, an offline draft's first result) is held by the server for
  // the commissioner's confirm; the Commissioner menu draws the dialog (KeeperCutHold.tsx).
  const keeperCut = useKeeperCutPost();
  const enterAt = async (pickNo: number, p: PoolPlayer) => {
    const reread = () => { qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${id}`] }); qc.invalidateQueries({ predicate: isPoolKey(id) }); };
    // The first result starts the draft: a confirmed entry lands later, from the dialog, and rereads the room then.
    const r = await keeperCut.post(`/api/hosted/drafts/${id}/offline/pick`, { pickNo, playerId: p.id, replace: byPick.has(pickNo) }, `Entered ${p.name}`, () => { reread(); setTarget(null); });
    if (!r) reread();
    return r;
  };
  const clearAt = async (pickNo: number) => {
    const r = await act("POST", `/api/hosted/drafts/${id}/offline/clear`, { pickNo }, "Pick cleared");
    qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${id}`] }); qc.invalidateQueries({ predicate: isPoolKey(id) });
    return r;
  };
  /** `ask`: the pick the confirm opened on (DC5), sent as it was even if the clock has moved since; the server then
   *  refuses a pick already made instead of the tap landing on the next one. */
  const draftPlayer = async (p: PoolPlayer, ask: PickAsk | null = null) => {
    if (offline && !isAuction) { const pn = target ?? firstOpen; return pn != null ? enterAt(pn, p) : null; }
    const at = ask ?? pickAskOf({ currentPickNo: d?.currentPickNo, myTurn, forTeam: null });
    if (!at) return null;
    const req = pickRequestOf(at, p.id);
    const r = await act("POST", `/api/hosted/drafts/${id}/${req.path}`, req.body, `Drafted ${p.name}`);
    // Refresh either way: a pick that lost the race to the clock (409 "That pick was just made. Refreshing.") shows the pick that was made.
    qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${id}`] }); qc.invalidateQueries({ predicate: isPoolKey(id) });
    return r;
  };
  const sendChat = async (body: string) => {
    if (data?.adminView === "spectator") { toast({ title: "You are watching as the admin. Chat is read-only." }); return null; }
    return act("POST", `/api/hosted/drafts/${id}/chat`, { body });
  };
  /** Toggle one of the five reactions on a pick (its selection id) or a message. */
  const react = async (kind: DraftReactionKind, targetId: string, emoji: string) => {
    if (data?.adminView === "spectator") { toast({ title: "You are watching as the admin. Chat is read-only." }); return; }
    const out = await act("POST", `/api/hosted/drafts/${id}/reactions`, { kind, targetId, emoji });
    if (out?.key) setReactions((m) => ({ ...m, [out.key]: out.reactions ?? {} }));
  };
  // Auction (plan 4.1): the lot, my books, nominate and bid.
  const auction = data?.auction ?? null;
  const isAuction = !!auction;
  const lot = auction?.lot ?? null;
  const iNominate = isAuction && d?.status === "active" && lot?.state === "nominating" && lot.nominator != null && myIds.includes(lot.nominator);
  const myBooks = auction && data?.myFranchiseId ? auction.books[data.myFranchiseId] ?? null : null;
  const refresh = () => { qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${id}`] }); qc.invalidateQueries({ predicate: isPoolKey(id) }); };
  const nominatePlayer = async (p: PoolPlayer, bid: number) => {
    // The lot on screen goes with it (AU2): if another lot is up by the time it lands, the server says the lot has closed.
    const r = await act("POST", `/api/hosted/drafts/${id}/nominate`, { playerId: p.id, bid, lotNo: lot?.lotNo }, `${p.name} is up at ${fmtMoney(bid)}`);
    refresh(); // either way: a refusal shows the lot that is up now
    return r;
  };
  const placeBid = async (max: number) => {
    // The lot and player on screen (AU2), so a bid never lands on the next player up.
    const r = await act("POST", `/api/hosted/drafts/${id}/bid`, { max, lotNo: lot?.lotNo, playerId: lot?.playerId ?? undefined });
    if (r) { toast(r.sealed ? { title: `Sealed bid in: ${fmtMoney(r.lot?.myMax)}`, description: "Bids open when the clock ends. The highest pays its own bid." } : { title: r.leading ? `You lead at ${fmtMoney(r.lot?.price)}` : `Outbid: the price is ${fmtMoney(r.lot?.price)}`, description: r.lot?.myMax === r.lot?.price ? undefined : r.leading ? `Your max is ${fmtMoney(r.lot?.myMax)}.` : "Raise your max to take the lead." }); refresh(); } else refresh();
    return r;
  };
  const passPick = async () => { if (!d?.currentPickNo) return null; const r = await act("POST", `/api/hosted/drafts/${id}/pass`, { pickNo: d.currentPickNo }, "Passed"); if (r) refresh(); return r; };
  // Draft Setup's run rules: picks into a named spot, a pass that ends a
  // team's draft and the commissioner putting it back in, and the picks the draft passed over.
  const runOpts = draftOptionsOf(d);
  const canPass = canPassPick({ type: d?.type, status: d?.status, passEnds: !!runOpts.passEnds, myTurn, commissioner: !!data?.isCommissioner, offline });
  const passedOut = (runOpts.passedOut ?? []).filter((fid) => d?.draftOrder.includes(fid));
  const putBackIn = async (franchiseId: string) => { const out = await act("POST", `/api/hosted/drafts/${id}/put-back-in`, { franchiseId }, `${fname.get(franchiseId) ?? "The team"} is back in`); refresh(); return out; };
  const skippedAt = (pickNo: number) => !offline && !isAuction && pickSkipped(runOpts, pickNo, { currentPickNo: d?.currentPickNo, status: d?.status }, byPick.has(pickNo));
  const switchTeam = (fid: string) => {
    if (!leagueId || !fid || fid === data?.myFranchiseId) return;
    linkDraftToLeague(id, leagueId);
    switchActingTeam(leagueId, fid, myIds);
    refresh();
    qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === "string" && (q.queryKey[0] as string).startsWith(`/api/hosted/leagues/${leagueId}`) });
  };
  const setAutoDraft = async (on: boolean) => {
    const out = await act("POST", `/api/hosted/drafts/${id}/auto-draft`, { on }, on ? "Auto-draft is on" : "Auto-draft is off");
    if (out) qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${id}`] });
  };
  // A star on a pool row: add or remove the player, read against the queue as it is at the tap. One stable function, so
  // the memoized pool rows keep their render when the room re-renders for something else.
  const latestQueue = useRef({ queueIds, saveQueue });
  latestQueue.current = { queueIds, saveQueue };
  const toggleQueued = useCallback((playerId: string) => {
    const { queueIds: q, saveQueue: save } = latestQueue.current;
    save({ queue: q.includes(playerId) ? q.filter((x) => x !== playerId) : [...q, playerId] });
  }, []);
  // Open spots for the team on the clock, rebuilt when the draft or the pool changes (the pool rows' "fits" line reads it).
  const onClockNeeds = useMemo(() => (d?.status === "active" && !offline ? needsFor(data?.onClockFranchiseId) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, poolById]);
  return { keeperCut, owed, myOwed, owedTarget, setOwedTarget, offline, target, setTarget, firstOpen, enterAt, clearAt, autoDraft, setAutoDraft, settlePick: cacheSync.settlePick, data, isLoading, d, myIds, switchTeam, pool: poolData?.players ?? NO_POOL, pickedTags: poolData?.pickedTags ?? NO_TAGS, pickedRanks: poolData?.pickedRanks ?? NO_RANKS, pickedAges: poolData?.pickedAges ?? NO_AGES, pickedAdp: poolData?.pickedAdp ?? NO_AGES, minorsHidden: poolData?.minorsHidden ?? 0, /** The pool as the server sent it, for a game with parts of its own (outsideRules.ts roomView). */ poolBody: poolData, poolById, needsFor, onClockNeeds, fname, fshort, byPick, myTurn, deadline, act, queueIds, queueSet, toggleQueued, instant, saveQueue, draftPlayer, chat, chatLoaded, sendChat, reactions, reactionsReady: !!chatData?.reactionsReady, react, roomLog, auction, isAuction, lot, iNominate, myBooks, nominatePlayer, placeBid, passPick, refresh, ownerOf, viaOf, canPass, passedOut, putBackIn, skippedAt };
}

/**
 * A draft held in a room: a manager (not the commissioner) gets the phone screen, which sends his own
 * pick (DraftPhone.tsx). The commissioner keeps this room, where he enters picks and OKs phone picks.
 */
const phoneScreenFor = (r: ReturnType<typeof useDraftRoom>) => r.offline && !r.isAuction && !!r.data?.myFranchiseId && !r.data?.isCommissioner;

export default function FunDraftRoom({ id }: { id: string }) {
  const isMobile = useIsMobile();
  return isMobile ? <PhoneRoom id={id} /> : <DesktopRoom id={id} />;
}

function usePoolFilter(pool: PoolPlayer[]) {
  const [q, setQ] = useState(""); const [pos, setPos] = useState("ALL");
  // Hide IL / Hide Prospects: off by default; the chips show only when the pool has such players.
  const [hideIl, setHideIl] = useState(false); const [hideProspects, setHideProspects] = useState(false);
  const hasIl = useMemo(() => pool.some((p) => p.onIl), [pool]);
  const hasProspects = useMemo(() => pool.some((p) => p.prospect), [pool]);
  const list = useMemo(() => pool.filter((p) => matchesPos(p.positions, pos)).filter((p) => passesStatusFilter(p, hideIl, hideProspects)).filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 200), [pool, q, pos, hideIl, hideProspects]);
  return { q, setQ, pos, setPos, list, hideIl, setHideIl, hideProspects, setHideProspects, hasIl, hasProspects };
}

/** The Hide IL / Hide Prospects chips beside the search. */
function StatusFilterChips({ f }: { f: ReturnType<typeof usePoolFilter> }) {
  if (!f.hasIl && !f.hasProspects) return null;
  const chip = (on: boolean) => `inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-[12px] font-semibold ${on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground"}`;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {f.hasIl && <button type="button" aria-pressed={f.hideIl} onClick={() => f.setHideIl(!f.hideIl)} className={chip(f.hideIl)}>Hide IL</button>}
      {f.hasProspects && <button type="button" aria-pressed={f.hideProspects} onClick={() => f.setHideProspects(!f.hideProspects)} className={chip(f.hideProspects)}>Hide Prospects</button>}
    </span>
  );
}

/** Multiple teams per manager: which of the caller's teams the queue, bids and board highlight follow. */
export function DraftTeamSwitcher({ r, compact }: { r: ReturnType<typeof useDraftRoom>; compact?: boolean }) {
  if (r.myIds.length < 2) return null;
  const current = r.data?.myFranchiseId ?? r.myIds[0];
  return (
    <label className={`flex min-w-0 flex-wrap items-center gap-1.5 text-[13px] ${compact ? "px-4 pb-1" : "mt-2"}`}>
      <span className="whitespace-nowrap text-muted-foreground">Managing</span>
      <select value={current} onChange={(e) => r.switchTeam(e.target.value)} className="h-8 max-w-full rounded-md border border-border bg-background px-2 text-[13px] font-semibold" aria-label="Team you are managing">
        {r.myIds.map((fid) => <option key={fid} value={fid}>{r.fname.get(fid) ?? "Team"}</option>)}
      </select>
      {!compact && <span className="text-muted-foreground">Queue and bids follow the team picked here. When any of your teams is on the clock, you make that team's pick.</span>}
    </label>
  );
}

function statusLine(r: ReturnType<typeof useDraftRoom>) {
  const d = r.d!; const total = totalPicks(d.rounds, d.draftOrder.length);
  if (r.isAuction) {
    const lot = r.lot;
    if (d.status === "complete") return `Auction complete · ${r.auction!.selections.length} players`;
    // Held in person: no lot and no clock, so the line counts the players entered so far.
    if (r.offline) return `In-person auction · ${r.auction!.selections.filter((x) => x.madeBy !== "keeper").length} players entered`;
    if (d.status === "scheduled") return d.scheduledAt ? `Starts ${new Date(d.scheduledAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "Not started";
    if (d.status === "paused") return `Paused at lot ${lot?.lotNo ?? ""}`;
    if (lot?.state === "nominating") return `Lot ${lot.lotNo} · ${r.iNominate ? "You nominate" : `${r.fname.get(lot.nominator ?? "") ?? "A team"} nominates`}`;
    if (lot?.state === "bidding") { const p = lot.playerId ? r.poolById.get(lot.playerId) : null; const mine = lot.leader === r.data?.myFranchiseId; return `${p?.name ?? "Player"} · ${fmtMoney(lot.price)} · ${mine ? "You lead" : `${r.fshort.get(lot.leader ?? "") ?? "A team"} leads`}`; }
    return "Auction";
  }
  if (d.status === "complete") return `Draft complete · ${total} picks`;
  if (r.offline) return `Offline draft · ${(r.data?.selections ?? []).length} of ${total} picks in`;
  if (d.status === "scheduled") return d.scheduledAt ? `Starts ${new Date(d.scheduledAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "Not started";
  if (d.status === "paused") return `Paused at pick ${d.currentPickNo ?? ""} of ${total}`;
  const who = r.data?.onClockFranchiseId ? r.fname.get(r.data.onClockFranchiseId) : "";
  const worth = d.currentPickNo != null ? r.data?.pickValues?.[d.currentPickNo] : null;
  return `Pick ${d.currentPickNo}/${total} · ${r.myTurn ? "You are up" : who}${worth ? ` · worth ${fmtMoney(worth)}` : ""}`;
}

/**
 * An auction held in person: what the room is for, in place of the block and the nomination queue.
 * The commissioner enters each player's team and winning bid from Enter Results (the bar's main button).
 */
export function InPersonNote({ r, compact }: { r: ReturnType<typeof useDraftRoom>; compact?: boolean }) {
  const note = inPersonAuctionNote({ auction: !!r.isAuction, offline: !!r.offline, status: r.d?.status, isCommissioner: !!r.data?.isCommissioner });
  if (!note) return null;
  return (
    <div className={`${compact ? "px-4" : "px-5"} py-3 text-[13px] text-muted-foreground`} data-testid="in-person-note">
      <b className="text-foreground">{note.title}</b> {note.lead} {note.body}
    </div>
  );
}

/** Offline draft: the commissioner's controls on one board slot. Open: enter a pick. Filled: change or clear it. */
function OfflineSlotActions({ r, pickNo, onChoose, desk = false }: { r: ReturnType<typeof useDraftRoom>; pickNo: number; onChoose?: () => void; desk?: boolean }) {
  if (!r.offline || r.isAuction || !r.data?.isCommissioner || r.d?.status === "complete") return null;
  const sel = r.byPick.get(pickNo);
  if (sel?.madeBy === "keeper") return null;
  const choose = () => { r.setTarget(pickNo); onChoose?.(); };
  if (desk) return (
    <span className="flex flex-wrap gap-x-2 text-[10px] font-bold text-primary">
      <button type="button" onClick={choose} className="hover:underline">{sel ? "Change" : "Enter Pick"}</button>
      {sel && <button type="button" onClick={() => r.clearAt(pickNo)} className="hover:underline">Clear</button>}
    </span>
  );
  return (
    <span className="flex shrink-0 gap-1">
      <SmallButton size="xs" variant={sel ? "outline" : "primary"} onClick={choose}>{sel ? "Change" : "Enter Pick"}</SmallButton>
      {sel && <SmallButton size="xs" variant="outline" onClick={() => r.clearAt(pickNo)}>Clear</SmallButton>}
    </span>
  );
}

/** The teams a pass took out of the draft; the commissioner can put each back in (Draft Setup's run rules). */
function PassedOutLine({ r, compact }: { r: ReturnType<typeof useDraftRoom>; compact?: boolean }) {
  const names = r.passedOut.map((fid) => r.fname.get(fid) ?? "A team");
  const line = passedOutLine(names);
  if (!line || r.d?.status === "complete") return null;
  return (
    <div className={`${compact ? "mx-4" : "mx-0"} mb-1 flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-[13px]`}>
      <span className="min-w-0 flex-1">{line}</span>
      {r.data?.isCommissioner && r.passedOut.map((fid) => <SmallButton key={fid} size="xs" variant="outline" onClick={() => r.putBackIn(fid)}>Put {r.fshort.get(fid) ?? "Team"} Back In</SmallButton>)}
    </div>
  );
}

/** Offline draft: which slot the commissioner is filling, above the player list. */
function OfflineTargetLine({ r, compact }: { r: ReturnType<typeof useDraftRoom>; compact?: boolean }) {
  if (!r.offline || r.isAuction || !r.data?.isCommissioner || r.d?.status === "complete") return null;
  const pn = r.target ?? r.firstOpen;
  if (pn == null) return null;
  const n = r.d!.draftOrder.length;
  const label = pickLabel(Math.ceil(pn / n), ((pn - 1) % n) + 1);
  const team = r.fname.get(r.ownerOf(pn)) ?? "a team";
  const via = r.viaOf(pn);
  const filled = r.byPick.get(pn);
  return (
    <div className={`${compact ? "mx-4" : "mx-0"} mb-1 flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-[13px]`}>
      <span className="min-w-0 flex-1"><b>{r.target != null ? `Entering pick ${label} (#${pn})` : `Next open pick: ${label} (#${pn})`}</b> for {team}{via ? ` (via ${via})` : ""}.{filled ? ` Replaces ${r.poolById.get(filled.playerId)?.name ?? "the player there"}.` : ""} Choose a player{r.target == null ? ", or pick a slot on the Board" : ""}.</span>
      {r.target != null && <SmallButton size="xs" variant="outline" onClick={() => r.setTarget(null)}>Cancel</SmallButton>}
    </div>
  );
}

/**
 * Keeper and Dynasty Values, Phase 3: a startup auction in a league that keeps players reads each team's
 * budget after keepers and every available player's inflated price (GET /drafts/:id/keepers); it reads again after each
 * lot, so the prices follow the value left on the board.
 */
function useAuctionKeepers(r: ReturnType<typeof useDraftRoom>, id: string): AuctionRoomKeepers | null {
  const on = r.isAuction && r.d?.type === "startup" && keeperOutlookKind(r.data?.league ?? {}) != null;
  const auction = useDraftKeepers(id, on, `${r.d?.status ?? ""}:${r.auction?.selections.length ?? 0}`).auction;
  // Nobody is priced on a site with no projected dollars: the board leaves its two price columns out.
  return auction && Object.keys(auction.prices).length > 0 ? auction : null;
}

/** Board as a per-round list: no horizontal scroll on the phone. */
function RoundList({ r, compact, onChoose }: { r: ReturnType<typeof useDraftRoom>; compact?: boolean; /** Offline draft: a slot was chosen; the room shows the players. */ onChoose?: () => void }) {
  const d = r.d!; const n = d.draftOrder.length;
  const [round, setRound] = useState(() => Math.max(1, Math.ceil((d.currentPickNo ?? 1) / n)));
  const [trade, setTrade] = useState<number | null>(null);
  const rows = Array.from({ length: n }, (_, i) => { const pickNo = (round - 1) * n + i + 1; const fid = r.ownerOf(pickNo); const via = r.viaOf(pickNo); const sel = r.byPick.get(pickNo); const p = sel ? r.poolById.get(sel.playerId) : null; return { pickNo, fid, via, sel, p }; });
  return (
    <>
      <div className={`${compact ? "px-4" : "px-6"} flex items-center gap-2 py-2`}>
        <SmallButton variant="outline" onClick={() => setRound(Math.max(1, round - 1))} disabled={round <= 1}>Prev</SmallButton>
        <span className="flex-1 text-center font-display text-[18px]">Round {round} of {d.rounds}</span>
        <SmallButton variant="outline" onClick={() => setRound(Math.min(d.rounds, round + 1))} disabled={round >= d.rounds}>Next</SmallButton>
      </div>
      {rows.map((x, i) => (
        <div key={x.pickNo} className={`flex items-center gap-2.5 border-b border-border/70 ${compact ? "px-4" : "px-6"} py-2 ${x.pickNo === d.currentPickNo && d.status === "active" ? "bg-primary/10" : i % 2 ? "bg-card" : ""}`}>
          <span className="w-10 text-[12px] tabular-nums text-muted-foreground">{pickLabel(round, i + 1)}</span>
          <span className={`w-[38%] min-w-0 text-[13px] ${x.fid === r.data?.myFranchiseId ? "font-bold text-primary" : "font-semibold"}`}><span className="block break-words">{r.fshort.get(x.fid)}</span>{x.via && <span className="block break-words text-[10px] font-normal text-muted-foreground">via {x.via}</span>}</span>
          {x.sel ? <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 text-[13px]"><span className="whitespace-nowrap">{x.p?.name ?? x.sel.playerId}</span><DraftStatusTags p={x.p} />{x.p?.team ? <span className="inline-block align-middle"><TeamBadge team={x.p.team} club={x.p.club} /></span> : null}{x.sel.madeBy === "autopick" ? <span className="text-[10px] text-muted-foreground">auto</span> : null}</span>
                 : <span className={`flex-1 text-[12px] text-muted-foreground ${r.skippedAt(x.pickNo) ? "line-through" : ""}`}>{x.pickNo === d.currentPickNo && d.status === "active" ? (r.offline ? "next open" : "on the clock") : r.skippedAt(x.pickNo) ? "skipped" : ""}</span>}
          {!x.sel && canTradePick(r, x.pickNo) && <SmallButton size="xs" variant="outline" onClick={() => setTrade(x.pickNo)}>Trade</SmallButton>}
          <OfflineSlotActions r={r} pickNo={x.pickNo} onChoose={onChoose} />
        </div>
      ))}
      {trade != null && <PickTradeTable r={r} pickNo={trade} onClose={() => setTrade(null)} />}
    </>
  );
}

/** A commissioner's pick during another team's turn goes to the team on the clock; the confirm names it. */
function forTeamName(r: ReturnType<typeof useDraftRoom>): string | null {
  // Offline draft: the pick goes to the team that owns the chosen slot (or the first open one).
  if (r.offline) { const pn = r.target ?? r.firstOpen; return pn != null ? r.fname.get(r.ownerOf(pn)) ?? "the team that owns the pick" : null; }
  // An auction: a commissioner who is not on the nominating turn puts the player up for the team that is (DC3).
  if (r.isAuction) return r.data?.isCommissioner && !r.iNominate && r.lot?.state === "nominating" ? r.fname.get(r.lot.nominator ?? "") ?? "the team on the turn" : null;
  if (r.myTurn || !r.data?.isCommissioner || r.d?.status !== "active") return null;
  const fid = r.data?.onClockFranchiseId;
  return fid ? r.fname.get(fid) ?? "the team on the clock" : null;
}

/**
 * The room's Draft confirm (DC5, Nov 22 2026): the pick on the clock, whether it is the caller's own or a commissioner's
 * pick for that team, and the team's name are read when the sheet opens, and the sheet closes when the pick moves on
 * (made, or the clock ran out), so its button never acts on the next team's pick. Auctions and offline drafts keep
 * their own rules (no ask).
 */
function usePickConfirm(r: ReturnType<typeof useDraftRoom>) {
  const [confirm, setConfirm] = useState<{ p: PoolPlayer; ask: PickAsk | null } | null>(null);
  const live = useRef(r);
  live.current = r;
  // Stable, so the memoized pool rows keep their render.
  const open = useCallback((p: PoolPlayer) => {
    const x = live.current;
    setConfirm({ p, ask: x.isAuction || x.offline ? null : pickAskOf({ currentPickNo: x.d?.currentPickNo, myTurn: x.myTurn, forTeam: forTeamName(x) }) });
  }, []);
  const pickNow = !r.isAuction && !r.offline ? r.d?.currentPickNo ?? null : null;
  useEffect(() => { setConfirm((c) => (c?.ask && c.ask.pickNo !== pickNow ? null : c)); }, [pickNow]);
  const close = useCallback(() => setConfirm(null), []);
  return { confirm, open, close };
}

function Confirm({ p, pickNo, onYes, onNo, auction, forTeam }: { p: PoolPlayer | null; pickNo: number | null; onYes: (bid?: number) => Promise<unknown> | void; onNo: () => void; compact?: boolean; auction?: { minBid: number; maxBid: number; lotNo: number } | null; /** The commissioner drafting (or nominating) during another team's turn: the team the pick or lot goes to. */ forTeam?: string | null }) {
  const [bid, setBid] = useState(String(auction?.minBid ?? 1));
  // One submit per sheet: a second tap while the pick is in flight does nothing, so one pick and one toast.
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { inFlight.current = false; setBusy(false); }, [p?.id]);
  useEffect(() => { setBid(String(auction?.minBid ?? 1)); }, [p?.id, auction?.minBid]);
  if (!p) return null;
  const title = auction ? (forTeam ? `Nominate ${p.name} for ${forTeam}?` : `Nominate ${p.name}?`) : forTeam ? `Draft ${p.name} for ${forTeam}?` : `Draft ${p.name}?`;
  const where = p.club || p.team; // his school or overseas club, as the server sends it, in place of "FA"
  const sub = auction ? `Lot ${auction.lotNo} · ${(p.positions ?? []).join("/")}${where ? ` · ${where}` : ""} · ${forTeam ? `${forTeam} can bid up to` : "you can bid up to"} ${fmtMoney(auction.maxBid)}` : `Pick #${pickNo} · ${(p.positions ?? []).join("/")}${where ? ` · ${where}` : ""}${extraLine(p) ? ` · ${extraLine(p)}` : ""}`;
  const yes = async () => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true);
    try { await onYes(auction ? Number(bid) : undefined); }
    finally { inFlight.current = false; setBusy(false); }
  };
  const ok = !auction || (Number(bid) >= auction.minBid && Number(bid) <= auction.maxBid);
  const label = busy ? (auction ? "Opening" : "Drafting") : auction ? `Open at ${fmtMoney(bid)}` : forTeam ? `Draft for ${forTeam}` : "Confirm pick";
  return (
    <Sheet title={title} onClose={() => { if (!inFlight.current) onNo(); }}>
        <div className="mt-1 text-[13px] text-muted-foreground">{sub}</div>
        {auction && (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Field label="Opening Bid"><input type="number" min={auction.minBid} max={auction.maxBid} value={bid} onChange={(e) => setBid(e.target.value)} className={inputCls} /></Field>
          </div>
        )}
        <SheetActions><BigButton variant="outline" onClick={onNo} disabled={busy}>Cancel</BigButton><BigButton onClick={yes} disabled={!ok || busy}>{label}</BigButton></SheetActions>
    </Sheet>
  );
}

/** The open lot: who is nominating, or the player on the block with the price, the leader, the clock and a max-bid box (plan 4.1). */
function LotPanel({ r, compact, keepers = null }: { r: ReturnType<typeof useDraftRoom>; compact?: boolean; keepers?: AuctionRoomKeepers | null }) {
  const [max, setMax] = useState("");
  const [busy, setBusy] = useState(false);
  const lot = r.lot; const a = r.auction; const d = r.d!;
  useEffect(() => { setMax(""); }, [lot?.lotNo, lot?.playerId]);
  if (!a) return null;
  const pad = compact ? "px-4" : "px-5";
  const books = r.myBooks;
  const budget = books || keepers ? (
    <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>
      {books && <div><b className="text-foreground">{fmtMoney(books.left)}</b> left · {books.filled} of {a.spots} spots · max bid <b className="text-foreground">{fmtMoney(books.maxBid)}</b></div>}
      {keepers && <div className="mt-0.5" data-testid="auction-inflation">{keepers.line}</div>}
    </div>
  ) : null;
  // An auction held in the room bids through its own panel and phone (AuctionRoom.tsx): here only the budget.
  if (r.offline || d.status !== "active" || !lot) return <div className="border-b border-border">{budget}</div>;
  if (lot.state === "nominating") {
    return (
      <div className="border-b border-border">
        <div className={`${pad} pt-2 text-[13px]`}><b>Lot {lot.lotNo}.</b> {r.iNominate ? "Pick a player on the Players tab and open the bidding." : `${r.fname.get(lot.nominator ?? "") ?? "A team"} is choosing a player to put up.`}</div>
        {budget}
      </div>
    );
  }
  const p = lot.playerId ? r.poolById.get(lot.playerId) : null;
  const bidding = auctionBiddingOf(a.settings.bidding);
  const sealed = bidding === "sealed";
  const words = auctionBiddingRoom(bidding, a.settings);
  const leading = !sealed && lot.leader === r.data?.myFranchiseId;
  // Open bidding: the high bid does not bid against itself, so its box is hidden while it leads.
  const canBid = !!r.data?.myFranchiseId && !!books && books.maxBid >= a.settings.minBid && !(bidding === "open" && leading);
  const minNext = lowestNextBid(bidding, a.settings.increment, lot, leading);
  const send = async () => { const m = Number(max); if (!Number.isFinite(m)) return; setBusy(true); try { await r.placeBid(m); setMax(""); } finally { setBusy(false); } };
  return (
    <div className={`border-b border-border ${leading ? "bg-primary/5" : ""}`}>
      <div className={`${pad} flex items-center justify-between gap-3 pt-2`}>
        <div>
          <div className="whitespace-nowrap font-display text-[22px] leading-none">{p?.name ?? "Player"}</div>
          <div className="text-[12px] text-muted-foreground">{posList(p?.positions).join(", ")}{p?.club || p?.team ? ` · ${p.club || p.team}` : ""} · put up by {r.fshort.get(lot.nominatedBy ?? "") ?? "a team"}</div>
          {keepers && lot.playerId && keepers.prices[lot.playerId] && <div className="text-[12px] text-muted-foreground">{keepers.heads.value} {keepers.prices[lot.playerId].value} · {keepers.heads.price} <b className="text-foreground">{keepers.prices[lot.playerId].price}</b></div>}
        </div>
        <div className="text-right">
          <div className="font-display text-[30px] leading-none tabular-nums">{fmtMoney(lot.price)}</div>
          <div className={`text-[12px] ${leading ? "font-bold text-primary" : "text-muted-foreground"}`}>{sealed ? `opening bid · ${lot.bidders} sealed bid${lot.bidders === 1 ? "" : "s"}` : leading ? "you lead" : `${r.fshort.get(lot.leader ?? "") ?? "a team"} leads`}{!sealed && lot.bidders > 1 ? ` · ${lot.bidders} bidders` : ""}</div>
        </div>
      </div>
      {canBid && (
        <div className={`${pad} flex items-end gap-2 pt-2`}>
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] font-bold text-muted-foreground">{words.box}{bidding !== "open" && lot.myMax != null ? ` (now ${fmtMoney(lot.myMax)})` : ""}<input type="number" min={minNext} max={books!.maxBid} step={a.settings.increment} value={max} onChange={(e) => setMax(e.target.value)} placeholder={`${minNext} to ${books!.maxBid}`} className={`${inputCls} font-normal text-foreground`} /></label>
          <SmallButton onClick={send} disabled={busy || max.trim() === "" || Number(max) < minNext || Number(max) > books!.maxBid}>Bid</SmallButton>
        </div>
      )}
      {!canBid && r.data?.myFranchiseId && books && !(bidding === "open" && leading) && <div className={`${pad} pt-1 text-[12px] text-muted-foreground`}>{cannotBidLine(books, a.spots)}</div>}
      <div className={`${pad} pt-1 text-[11px] text-muted-foreground`}>{words.note}</div>
      {budget}
    </div>
  );
}

/** Auction board: won lots newest first, then every team's books (plan 4.1). */
function AuctionBoard({ r, compact, keepers = null }: { r: ReturnType<typeof useDraftRoom>; compact?: boolean; keepers?: AuctionRoomKeepers | null }) {
  const a = r.auction!; const pad = compact ? "px-4" : "px-6";
  const lots = [...a.selections].sort((x, y) => y.pickNo - x.pickNo);
  const teams = [...r.d!.draftOrder].map((id) => ({ id, ...(a.books[id] ?? { spent: 0, filled: 0, left: a.settings.budget, maxBid: 0 }) }));
  return (
    <>
      <div className={`grid border-b border-border/70 bg-card ${pad} py-1.5 text-[11px] font-bold text-muted-foreground`} style={{ gridTemplateColumns: "44px minmax(0,1.6fr) minmax(0,1fr) 56px" }}>
        <span>Lot</span><span>Player</span><span>Team</span><span className="text-right">Bid</span>
      </div>
      {lots.map((s, i) => { const p = r.poolById.get(s.playerId); return (
        <div key={s.pickNo} className={`grid items-center border-b border-border/70 ${pad} py-2 text-[13px] ${i % 2 ? "bg-card" : ""}`} style={{ gridTemplateColumns: "44px minmax(0,1.6fr) minmax(0,1fr) 56px" }}>
          <span className="tabular-nums text-muted-foreground">{s.round === 0 ? "K" : s.pickNo}</span>
          <span className="truncate font-semibold">{p?.name ?? s.playerId}{p?.team ? <span className="ml-1.5 inline-block align-middle"><TeamBadge team={p.team} club={p.club} /></span> : null}{s.madeBy === "keeper" ? <span className="ml-1 text-[10px] text-muted-foreground">kept</span> : null}<span className="ml-1"><DraftStatusTags p={p} compact /></span></span>
          <span className={`truncate ${s.franchiseId === r.data?.myFranchiseId ? "font-bold text-primary" : ""}`}>{r.fshort.get(s.franchiseId)}</span>
          <span className="text-right tabular-nums">{fmtMoney(s.bid)}</span>
        </div>
      ); })}
      {lots.length === 0 && <div className={`${pad} py-4 text-center text-[13px] text-muted-foreground`}>No lots won yet.</div>}
      <div className={`${pad} pb-1 pt-4 font-display text-[18px]`}>Budgets</div>
      {/* Keeper and Dynasty Values, Phase 3: each team's budget after its keepers, and the room's inflation. */}
      {keepers && <div className={`${pad} pb-1.5 text-[12px] text-muted-foreground`} data-testid="auction-board-inflation">{keepers.line}</div>}
      <div className={`grid border-b border-border/70 bg-card ${pad} py-1.5 text-[11px] font-bold text-muted-foreground`} style={{ gridTemplateColumns: `minmax(0,1.6fr) repeat(${keepers ? 5 : 4},minmax(0,1fr))` }}>
        <span>Team</span>{keepers && <span className="text-right">After Keepers</span>}<span className="text-right">Spent</span><span className="text-right">Left</span><span className="text-right">Spots</span><span className="text-right">Max Bid</span>
      </div>
      {teams.map((t, i) => (
        <div key={t.id} className={`grid items-center border-b border-border/70 ${pad} py-2 text-[13px] ${i % 2 ? "bg-card" : ""}`} style={{ gridTemplateColumns: `minmax(0,1.6fr) repeat(${keepers ? 5 : 4},minmax(0,1fr))` }}>
          <span className={`truncate ${t.id === r.data?.myFranchiseId ? "font-bold text-primary" : "font-semibold"}`}>{r.fname.get(t.id)}</span>
          {keepers && <span className="text-right tabular-nums">{keepers.budgets.find((b) => b.franchiseId === t.id)?.afterKeepers ?? "-"}</span>}
          <span className="text-right tabular-nums">{fmtMoney(t.spent)}</span>
          <span className="text-right tabular-nums font-bold">{fmtMoney(t.left)}</span>
          <span className="text-right tabular-nums">{t.filled}/{a.spots}</span>
          <span className="text-right tabular-nums">{fmtMoney(t.maxBid)}</span>
        </div>
      ))}
    </>
  );
}

function ChatBox({ r, compact }: { r: ReturnType<typeof useDraftRoom>; compact?: boolean }) {
  const [txt, setTxt] = useState(""); const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [r.chat.length]);
  const send = async () => { const b = txt.trim(); if (!b) return; setTxt(""); await r.sendChat(b); };
  const pad = compact ? "px-4" : "px-6";
  return (
    <div className="flex flex-col">
      <div className={`${pad} max-h-[55dvh] min-h-[200px] overflow-y-auto py-2`}>
        {r.chat.map((m, i) => <div key={m.id ?? i} className="py-1 text-[14px]"><span className="font-bold">{m.displayName ?? "Manager"}</span> <span>{m.body}</span></div>)}
        {r.chat.length === 0 && <div className="py-6 text-center text-[13px] text-muted-foreground">No messages yet.</div>}
        <div ref={end} />
      </div>
      <div className={`${pad} flex gap-2 border-t border-border py-2.5`}><input value={txt} onChange={(e) => setTxt(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} placeholder="Say something" className="h-10 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-sm" /><SmallButton onClick={send} disabled={!txt.trim()}>Send</SmallButton></div>
    </div>
  );
}

/** The classic room's Queue tab. Exported for its test. */
export function QueueList({ r, compact }: { r: ReturnType<typeof useDraftRoom>; compact?: boolean }) {
  const pad = compact ? "px-4" : "px-6";
  // Skip the Pick When the Clock Expires: a missed clock moves on and the pick is owed, so nothing is taken from the queue.
  const skips = !!draftOptionsOf(r.d).skipOnExpiry;
  return (
    <>
      {/* One switch: a missed clock always takes the queue first, so the only choice left is whether
          the pick goes in at once. An auction has no instant pick; its nomination clock reads the queue the same way.
          */}
      <div className={`${pad} py-2`}>
        {r.offline && <div className="text-[12px] text-muted-foreground">Offline draft: the commissioner enters every pick, so nothing is picked from your queue. It stays your list.</div>}
        {r.isAuction && !r.offline && r.d?.status !== "complete" && <div className="text-[12px] text-muted-foreground" data-testid="queue-clock-rule">If your nomination clock runs out, your top available queued player goes up at the minimum bid.</div>}
        {!r.isAuction && !r.offline && r.d?.status !== "complete" && <label className="flex min-h-11 items-center justify-between gap-3 rounded-md border border-border px-3 py-1.5 text-[13px]"><span><b>Auto-Pick From My Queue</b><div className="text-[11px] text-muted-foreground">On: your top available queued player is drafted the moment your pick comes up. {skips ? "Off: you get your full clock, and if it runs out the draft moves on, and you can make that pick any time." : "Off: you get your full clock, and if it runs out your top available queued player is drafted. With an empty queue the clock runs as usual."}</div></span><input type="checkbox" checked={r.instant} onChange={(e) => r.saveQueue({ instantPick: e.target.checked })} className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" data-testid="queue-instant-pick" /></label>}</div>
      {r.queueIds.map((pid, i) => { const p = r.poolById.get(pid); return (
        <div key={pid} className={`flex flex-wrap items-center gap-3 border-b border-border/70 ${pad} py-2.5 text-[13px]`}>
          <span className="w-5 tabular-nums text-muted-foreground">{i + 1}</span>
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5"><span className="whitespace-nowrap font-semibold">{p?.name ?? pid}</span><DraftStatusTags p={p} /></span>
          <SmallButton variant="outline" disabled={i === 0} onClick={() => { const a = [...r.queueIds]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; r.saveQueue({ queue: a }); }}>Up</SmallButton>
          <SmallButton variant="outline" disabled={i === r.queueIds.length - 1} onClick={() => { const a = [...r.queueIds]; [a[i + 1], a[i]] = [a[i], a[i + 1]]; r.saveQueue({ queue: a }); }}>Down</SmallButton>
          <SmallButton variant="outline" onClick={() => r.saveQueue({ queue: r.queueIds.filter((x) => x !== pid) })}>Remove</SmallButton>
        </div>
      ); })}
      {r.queueIds.length === 0 && <div className={`${pad} py-6 text-center text-[13px] text-muted-foreground`}>{r.isAuction ? "Star players on the Players tab. If your nomination clock runs out, the top one goes up at the minimum bid." : skips ? "Star players on the Players tab. If your clock runs out, the draft moves on, and you can make that pick any time." : "Star players on the Players tab. If your clock runs out, the top one still on the board is drafted."}</div>}
    </>
  );
}

/** Admin draft room: the site admin is watching, or standing in through view-as. */
export function AdminViewPill({ view }: { view: "spectator" | "commissioner" | "manager" }) {
  const label = view === "commissioner" ? "Admin View: Commissioner" : view === "manager" ? "Admin View: Manager" : "Admin View";
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded-md border border-amber-500/50 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-400" data-testid="admin-view-pill" title={view === "spectator" ? "You are watching this draft as the site admin. Nothing here can be changed." : undefined}>
      {label}
    </span>
  );
}

function PhoneRoom({ id }: { id: string }) {
  const r = useDraftRoom(id);
  const [tab, setTab] = useState<"players" | "board" | "queue" | "chat">("players");
  const [fullRoom, setFullRoom] = useState(false);
  const { confirm: asked, open: setConfirm, close: closeConfirm } = usePickConfirm(r);
  const f = usePoolFilter(r.pool);
  const keepers = useAuctionKeepers(r, id);
  if (r.isLoading || !r.d) return <Shell><TitleBar title="Draft" /></Shell>;
  const d = r.d; const league = r.data?.league;
  if (phoneScreenFor(r) && !fullRoom) return <DraftPhoneScreen draftId={id} backHref={league ? `/leagues/fun/${league.id}` : undefined} onFullRoom={() => setFullRoom(true)} />;
  if (auctionPhoneFor(r) && !fullRoom) return <AuctionPhoneScreen r={r} backHref={league ? `/leagues/fun/${league.id}` : undefined} onFullRoom={() => setFullRoom(true)} />;
  const canPick = r.isAuction ? !r.offline && d.status === "active" && r.lot?.state === "nominating" && (r.iNominate || !!r.data?.isCommissioner) : r.offline ? !!r.data?.isCommissioner && d.status !== "complete" && r.firstOpen != null : r.myTurn || (r.data?.isCommissioner && d.status === "active");
  const confirmAuction = r.isAuction && r.lot ? { minBid: r.auction!.settings.minBid, maxBid: r.iNominate && r.myBooks ? r.myBooks.maxBid : (r.auction!.books[r.lot.nominator ?? ""]?.maxBid ?? r.auction!.settings.budget), lotNo: r.lot.lotNo } : null;
  const tabs = [{ key: "players", label: "Players" }, { key: "board", label: "Board" }, { key: "queue", label: "Queue" }, { key: "chat", label: "Chat" }] as const;
  const bottom = [{ key: "players", label: "Players", icon: CardIcon }, { key: "board", label: "Board", icon: DraftBoardIcon }, { key: "queue", label: "Queue", icon: StarIcon }, { key: "chat", label: "Chat", icon: MessageSquare }];
  return (
    <Shell>
      <TitleBar title={league?.name ?? "Draft"} backHref={league ? `/leagues/fun/${league.id}` : "/leagues"} right={d.status === "active" && r.deadline != null ? <MsLeft deadlineMs={r.deadline}>{(rem) => rem != null && <span className={`flex min-h-9 items-center rounded-md border px-2.5 tabular-nums ${rem <= 0 ? "text-[12px] font-bold" : "font-display text-[18px]"} ${rem < 60_000 ? "border-red-600 text-red-600" : "border-primary text-primary"}`}>{rem <= 0 && !r.isAuction ? TIME_UP : fmtCountdown(rem)}</span>}</MsLeft> : undefined} />
      <div className={`mx-4 mb-1 rounded-md px-3 py-2 text-[13px] ${r.myTurn || r.iNominate || (r.isAuction && r.lot?.state === "bidding" && r.lot.leader === r.data?.myFranchiseId) ? "bg-primary text-primary-foreground" : "bg-card"}`}><b>{statusLine(r)}</b><span className="ml-1.5 opacity-80">{r.isAuction ? `${d.mode === "slow" ? "slow" : "live"} auction · ${fmtMoney(r.auction!.settings.budget)}` : r.offline ? `${d.rounds} rounds · results entered by the commissioner` : `${d.mode === "slow" ? "slow draft" : "live"} · ${d.rounds} rounds`}</span></div>
      {r.myTurn && !r.isAuction && d.status === "active" && (
        <div className="sticky top-0 z-30 flex items-center justify-between gap-3 bg-primary px-4 py-2.5 text-primary-foreground shadow-md" role="status" aria-live="polite">
          <span className="font-display text-[20px] leading-none">You're Up</span>
          <span className="text-[15px] font-bold tabular-nums"><MsLeft deadlineMs={r.deadline}>{(rem) => (rem != null && rem <= 0 ? TIME_UP : rem != null ? fmtCountdown(rem) : "")}</MsLeft></span>
        </div>
      )}
      {r.data?.adminView && <div className="px-4 pb-1"><AdminViewPill view={r.data.adminView} /></div>}
      {phoneScreenFor(r) && <div className="px-4 pb-1"><button type="button" onClick={() => setFullRoom(false)} className="text-[13px] font-semibold text-primary underline">Back to My Pick Screen</button></div>}
      <DraftTeamSwitcher r={r} compact />
      <NeedsLine r={r} compact />
      {r.isAuction && <LotPanel r={r} compact keepers={keepers} />}
      {r.isAuction && r.offline && (r.data?.isCommissioner ? <div className="px-4 pb-2"><AuctionRoomPanel r={r} compact /></div> : <InPersonNote r={r} compact />)}
      {auctionPhoneFor(r) && <div className="px-4 pb-1"><button type="button" onClick={() => setFullRoom(false)} className="text-[13px] font-semibold text-primary underline">Back to My Bid Screen</button></div>}
      {/* The Commissioner menu: pick trades and the order tools are on this room's Board tab. */}
      {r.data?.isCommissioner && <div className="px-4 pb-1"><CommishMenu r={r} phoneTrigger="bar" onShowBoard={() => setTab("board")} onForcePick={() => setTab("players")} /></div>}
      {d.status === "complete" && !r.data?.isCommissioner && <div className="px-4 pb-1 text-[12px]"><DraftCsvButton draftId={id} className="font-semibold text-primary">Export Results (CSV)</DraftCsvButton></div>}
      <SectionTabs items={tabs as any} active={tab} onChange={setTab as any} />
      {tab === "players" && (
        <>
          {r.offline && !r.isAuction && r.data?.isCommissioner && <PendingPhonePickCard draftId={id} />}
          <div className="pt-2"><OfflineTargetLine r={r} compact /></div>
          <div className="flex flex-wrap items-center gap-2 px-4 pt-2"><input value={f.q} onChange={(e) => f.setQ(e.target.value)} placeholder="Search players" className="h-10 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-sm" /><StatusFilterChips f={f} />{r.canPass && <SmallButton variant="outline" onClick={() => r.passPick()}>Pass</SmallButton>}</div>
          <div className="pt-1"><PassedOutLine r={r} compact /></div>
          <div className="px-4 pt-2"><Segmented className="mx-4 mb-1 mt-2" items={POS.map((p) => ({ key: p, label: p }))} value={f.pos} onChange={f.setPos} /></div>
          <ColHead cols={["Rank"]} />
          <PhonePoolRows list={f.list} queued={r.queueSet} canPick={!!canPick} isAuction={r.isAuction} fits={r.onClockNeeds?.fits} onToggle={r.toggleQueued} onPick={setConfirm} keepers={keepers} />
          {f.list.length === 0 && <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">No players match.</div>}
        </>
      )}
      {tab === "board" && d.status === "scheduled" && <OrderPanel r={r} compact />}
      {tab === "board" && d.status === "complete" && !r.isAuction && <DraftGrades id={id} compact />}
      {/* While a random order waits for its draw the order panel above says so, and no board numbers picks by seat. */}
      {tab === "board" && (r.isAuction ? <AuctionBoard r={r} compact keepers={keepers} /> : orderDrawWaits(d) ? null : <RoundList r={r} compact onChoose={() => setTab("players")} />)}
      {tab === "queue" && <QueueList r={r} compact />}
      {tab === "chat" && <ChatBox r={r} compact />}
      <BottomBar items={bottom} active={tab} onChange={(k) => setTab(k as any)} />
      <Confirm p={asked?.p ?? null} pickNo={asked?.ask ? asked.ask.pickNo : r.offline ? r.target ?? r.firstOpen : d.currentPickNo} auction={confirmAuction} forTeam={asked?.ask ? asked.ask.forTeam : forTeamName(r)} onYes={async (bid) => { const confirm = asked?.p; if (confirm) { if (r.isAuction) await r.nominatePlayer(confirm, bid ?? r.auction!.settings.minBid); else await r.draftPlayer(confirm, asked?.ask ?? null); closeConfirm(); } }} onNo={closeConfirm} compact />
    </Shell>
  );
}

function DesktopRoom({ id }: { id: string }) {
  const r = useDraftRoom(id);
  const [, navigate] = useLocation();
  const [tab, setTab] = useState<"room" | "board" | "chat">("room");
  const [fullRoom, setFullRoom] = useState(false);
  const [tradePick, setTradePick] = useState<number | null>(null);
  const { confirm: asked, open: setConfirm, close: closeConfirm } = usePickConfirm(r);
  const f = usePoolFilter(r.pool);
  const poolHasExtra = useMemo(() => r.pool.some((p) => extraLine(p)), [r.pool]);
  const keepers = useAuctionKeepers(r, id);
  if (r.isLoading || !r.d) return <DeskPage><Container><div className="py-10 text-center text-sm text-muted-foreground">Loading the draft</div></Container></DeskPage>;
  const d = r.d; const league = r.data?.league; const n = d.draftOrder.length;
  if (phoneScreenFor(r) && !fullRoom) return <DraftPhoneScreen draftId={id} backHref={league ? `/leagues/fun/${league.id}` : undefined} onFullRoom={() => setFullRoom(true)} />;
  const canPick = r.isAuction ? !r.offline && d.status === "active" && r.lot?.state === "nominating" && (r.iNominate || !!r.data?.isCommissioner) : r.offline ? !!r.data?.isCommissioner && d.status !== "complete" && r.firstOpen != null : r.myTurn || (r.data?.isCommissioner && d.status === "active");
  const confirmAuction = r.isAuction && r.lot ? { minBid: r.auction!.settings.minBid, maxBid: r.iNominate && r.myBooks ? r.myBooks.maxBid : (r.auction!.books[r.lot.nominator ?? ""]?.maxBid ?? r.auction!.settings.budget), lotNo: r.lot.lotNo } : null;
  const tabs = [{ key: "room", label: "Draft Room" }, { key: "board", label: "Board" }, { key: "chat", label: "Chat" }] as const;
  const recent = [...(r.data?.selections ?? [])].sort((a, b) => b.pickNo - a.pickNo).slice(0, 12);
  return (
    <DeskPage>
      <FantasyNav leagueName={league?.name ?? "Draft"} code={league?.inviteCode ?? undefined} tabs={tabs as any} active={tab} onChange={setTab as any} />
      <Container>
        <Card>
          <div className="flex items-center justify-between gap-4 px-6 py-4">
            <div><div className="font-display text-[28px] leading-none">{statusLine(r)}{r.data?.adminView && <span className="ml-3 align-middle"><AdminViewPill view={r.data.adminView} /></span>}</div><DraftTeamSwitcher r={r} /><NeedsLine r={r} />{phoneScreenFor(r) && <button type="button" onClick={() => setFullRoom(false)} className="mt-1 text-[13px] font-semibold text-primary underline">Back to My Pick Screen</button>}<div className="mt-1 text-[13px] text-muted-foreground">{r.isAuction ? `${r.offline ? "Held in person, results entered by the commissioner" : d.mode === "slow" ? "Slow auction" : "Live auction"} · ${fmtMoney(r.auction!.settings.budget)} per team · ${d.rounds} roster spots · ${n} teams` : `${r.offline ? "Offline draft, results entered by the commissioner" : d.mode === "slow" ? "Slow draft" : "Live draft"} · ${d.rounds} rounds · ${n} teams · ${orderKindOf(d) === "linear" ? "linear" : "snake"}`}{r.data?.isCommissioner && d.status === "scheduled" ? (r.offline ? " · enter a pick to begin" : " · you can start it now") : ""}</div>
            {d.status === "scheduled" && r.data?.startError && <div className="mt-1 text-[13px] font-semibold text-destructive" data-testid="draft-start-failed">{startFailedLine(r.data.startError, r.data.startError.scheduledAt ? new Date(r.data.startError.scheduledAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null)}</div>}</div>
            <div className="flex items-center gap-3">
              {d.status === "active" && r.deadline != null && <MsLeft deadlineMs={r.deadline}>{(rem) => rem != null && (rem <= 0 && !r.isAuction
                ? <span className="text-[15px] font-bold text-red-600">{TIME_UP}</span>
                : <span className={`font-display text-[40px] leading-none tabular-nums ${rem < 60_000 ? "text-red-600" : "text-primary"}`}>{fmtCountdown(rem)}</span>)}</MsLeft>}
              <CommishMenu r={r} onShowBoard={() => setTab("board")} onForcePick={() => setTab("room")} />
              {d.status === "complete" && !r.data?.isCommissioner && <DraftCsvButton draftId={id} className="inline-flex h-9 items-center rounded-md border border-border bg-background px-3 text-[13px] font-bold">Export CSV</DraftCsvButton>}
              <DeskButton variant="ghost" onClick={() => navigate(league ? `/leagues/fun/${league.id}` : "/leagues")}>Back to League</DeskButton>
            </div>
          </div>
        </Card>
        {tab === "room" && (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <Card>
              {r.offline && !r.isAuction && r.data?.isCommissioner && d.status !== "complete" && <div className="px-5"><PendingPhonePickCard draftId={id} /></div>}
              {r.offline && r.data?.isCommissioner && d.status !== "complete" && <div className="px-5 pt-3"><OfflineTargetLine r={r} /></div>}
              {r.offline && r.isAuction && r.data?.isCommissioner && <div className="px-5 pt-3"><AuctionRoomPanel r={r} /></div>}
              <DeskControls>
                <input value={f.q} onChange={(e) => f.setQ(e.target.value)} placeholder="Search players" className="h-9 w-64 rounded-md border border-border bg-background px-3 text-sm" />
                <ViewTabs items={POS.map((p) => ({ key: p, label: p }))} active={f.pos} onChange={f.setPos} />
                <StatusFilterChips f={f} />
                {r.canPass && <DeskButton h={34} variant="ghost" onClick={() => r.passPick()}>Pass This Pick</DeskButton>}
              </DeskControls>
              {r.passedOut.length > 0 && <div className="px-5 pb-2"><PassedOutLine r={r} /></div>}
              <DeskPoolTable list={f.list} extraLabel={poolHasExtra ? (league?.kind === "long_ball" ? "Last season" : league?.kind === "playoff_draft" ? "Next series" : r.pool.some((p) => isRoomCell(p.extra)) ? "Projected" : "") : null} queued={r.queueSet} canPick={!!canPick} isAuction={r.isAuction} fits={r.onClockNeeds?.fits} onToggle={r.toggleQueued} onPick={setConfirm} keepers={keepers} />
            </Card>
            <div className="flex flex-col gap-4">
              {r.isAuction && <Card><div className="border-b border-border px-5 py-3 font-display text-[18px]">{r.offline ? "Your Budget" : "On the Block"}</div><LotPanel r={r} keepers={keepers} /></Card>}
              {r.isAuction && r.offline && <Card>{auctionPhoneFor(r) ? <><div className="border-b border-border px-5 py-3 font-display text-[18px]">Auction Room</div><AuctionBidCard r={r} /></> : <InPersonNote r={r} />}</Card>}
              {!(r.isAuction && r.offline) && <Card><div className="border-b border-border px-5 py-3 font-display text-[18px]">{r.isAuction ? "My nomination queue" : "My queue"}</div><QueueList r={r} /></Card>}
              {d.status === "complete" && !r.isAuction && <Card><div className="border-b border-border px-5 py-3 font-display text-[18px]">Draft Grades</div><DraftGrades id={id} /></Card>}
              <Card><div className="border-b border-border px-5 py-3 font-display text-[18px]">Recent Picks</div>
                {recent.map((s) => { const p = r.poolById.get(s.playerId); const won = r.isAuction ? r.auction!.selections.find((x) => x.pickNo === s.pickNo) : null; return <div key={s.pickNo} className="flex items-center gap-2 border-b border-border/70 px-5 py-1.5 text-[13px] last:border-0"><span className="w-10 tabular-nums text-muted-foreground">{r.isAuction ? (s.round === 0 ? "K" : `#${s.pickNo}`) : pickLabel(s.round, s.slotInRound)}</span><span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5"><span className="whitespace-nowrap font-semibold">{p?.name ?? s.playerId}</span><DraftStatusTags p={p} /></span><span className="min-w-0 break-words text-right text-muted-foreground">{r.fshort.get(s.franchiseId)}{won ? ` · ${fmtMoney(won.bid)}` : ""}</span></div>; })}
                {recent.length === 0 && <div className="px-5 py-4 text-[13px] text-muted-foreground">No picks yet.</div>}
              </Card>
            </div>
          </div>
        )}
        {tab === "board" && d.status === "scheduled" && <Card><OrderPanel r={r} /></Card>}
        {tab === "board" && r.isAuction && <Card><AuctionBoard r={r} keepers={keepers} /></Card>}
        {tab === "board" && !r.isAuction && !orderDrawWaits(d) && (
          <Card>
            <DeskTable cols={[{ key: "rd", label: "Rd", width: "44px" }, ...d.draftOrder.map((fid) => ({ key: fid, label: r.fshort.get(fid) ?? "" }))]}
              rows={Array.from({ length: d.rounds }, (_, i) => i + 1).map((round) => ({ key: String(round), cells: Object.fromEntries([["rd", <b key="rd">{round}</b>], ...d.draftOrder.map((fid) => {
                let pickNo: number | null = null;
                for (let slot = 1; slot <= n; slot++) { const pn = (round - 1) * n + slot; if (franchiseForDraftPick(pn, d) === fid) { pickNo = pn; break; } }
                const sel = pickNo != null ? r.byPick.get(pickNo) : undefined; const p = sel ? r.poolById.get(sel.playerId) : null;
                const owner = pickNo != null ? r.ownerOf(pickNo) : fid;
                const cur = pickNo === d.currentPickNo && d.status === "active";
                const chosen = r.offline && pickNo != null && pickNo === r.target;
                return [fid, <div key={fid} className={`${cur || chosen ? "rounded-md bg-primary/10 px-1.5 py-0.5" : ""}`}>{owner !== fid && <div className="break-words text-[10px] font-bold text-primary">{r.fshort.get(owner)}</div>}{sel ? <><div className="max-w-[120px] [overflow-wrap:anywhere] text-[13px] font-semibold">{p?.name ?? "Drafted"}</div><div className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">#{sel.pickNo}{sel.madeBy === "autopick" ? " · auto" : ""}<DraftStatusTags p={p} compact /></div></> : <span className={`text-[11px] text-muted-foreground ${pickNo != null && r.skippedAt(pickNo) ? "line-through" : ""}`}>{cur ? (r.offline ? "next open" : "on the clock") : pickNo != null && r.skippedAt(pickNo) ? `#${pickNo} skipped` : pickNo != null ? `#${pickNo}` : ""}</span>}{!sel && pickNo != null && canTradePick(r, pickNo) && <button type="button" onClick={() => setTradePick(pickNo)} className="block text-[10px] font-bold text-primary hover:underline">Trade This Pick</button>}{pickNo != null && <OfflineSlotActions r={r} pickNo={pickNo} desk onChoose={() => setTab("room")} />}</div>];
              })]) }))} />
          </Card>
        )}
        {tradePick != null && <PickTradeTable r={r} pickNo={tradePick} onClose={() => setTradePick(null)} />}
        {tab === "chat" && <Card><ChatBox r={r} /></Card>}
      </Container>
      <Confirm p={asked?.p ?? null} pickNo={asked?.ask ? asked.ask.pickNo : r.offline ? r.target ?? r.firstOpen : d.currentPickNo} auction={confirmAuction} forTeam={asked?.ask ? asked.ask.forTeam : forTeamName(r)} onYes={async (bid) => { const confirm = asked?.p; if (confirm) { if (r.isAuction) await r.nominatePlayer(confirm, bid ?? r.auction!.settings.minBid); else await r.draftPlayer(confirm, asked?.ask ?? null); closeConfirm(); } }} onNo={closeConfirm} />
    </DeskPage>
  );
}

interface PoolRowsProps {
  list: PoolPlayer[];
  queued: Set<string>;
  canPick: boolean;
  isAuction: boolean;
  /** Does a player fit an open spot of the team on the clock; absent when nobody is on the clock. */
  fits?: (positions: string[]) => boolean;
  onToggle: (playerId: string) => void;
  onPick: (p: PoolPlayer) => void;
  /** Keeper auctions: each available player's Proj $ and inflated price, from the server. */
  keepers?: AuctionRoomKeepers | null;
}

/** The phone pool (up to 200 rows), memoized: it renders when the list, the queue or the pick rights change, not on
 *  every room render. */
const PhonePoolRows = memo(function PhonePoolRows({ list, queued, canPick, isAuction, fits, onToggle, onPick, keepers }: PoolRowsProps) {
  return (
    <>
      {list.map((p, i) => { const isQueued = queued.has(p.id); const pr = keepers?.prices[p.id]; return (
        <RosterRow key={p.id} pos={primaryPos(p.positions)} name={p.name} team={p.team ?? undefined} game={p.onIl || p.prospect ? <DraftStatusTags p={p} /> : undefined} sub={`${posList(p.positions).join(", ")}${p.posOverride ? " · Override" : ""}${extraLine(p) ? ` · ${extraLine(p)}` : ""}${fits?.(p.positions ?? []) ? " · fits an open spot" : ""}${pr && keepers ? ` · ${keepers.heads.value} ${pr.value} · ${keepers.heads.price} ${pr.price}` : ""}`} vals={[String(p.rank)]} boldIdx={0} zebra={i % 2 === 1}
          right={<div className="flex items-center gap-3"><button type="button" onClick={() => onToggle(p.id)} className={`flex h-11 w-11 items-center justify-center rounded-md border border-border ${isQueued ? "text-amber-500" : "text-muted-foreground"}`} aria-label={isQueued ? "Remove from queue" : "Add to queue"}><Star className="h-4 w-4" fill={isQueued ? "currentColor" : "none"} /></button>{canPick && <SmallButton onClick={() => onPick(p)}>{isAuction ? "Nominate" : "Draft"}</SmallButton>}</div>} />
      ); })}
    </>
  );
});

/** The desktop pool table, memoized the same way. `extraLabel` null hides the extra column. */
const DeskPoolTable = memo(function DeskPoolTable({ list, extraLabel, queued, canPick, isAuction, fits, onToggle, onPick, keepers }: PoolRowsProps & { extraLabel: string | null }) {
  return (
    <DeskTable cols={[{ key: "rank", label: "Rank", align: "r", width: "56px" }, { key: "player", label: "Player" }, ...(extraLabel != null ? [{ key: "extra", label: extraLabel }] : []), ...(keepers ? [{ key: "nsv", label: keepers.heads.value, align: "r" as const }, { key: "infl", label: keepers.heads.price, align: "r" as const }] : []), { key: "q", label: "", align: "r" }, { key: "act", label: "", align: "r" }]}
      rows={list.map((p) => { const isQueued = queued.has(p.id); const pr = keepers?.prices[p.id]; return { key: p.id, cells: {
        nsv: <span className="whitespace-nowrap tabular-nums">{pr?.value ?? "-"}</span>,
        infl: <span className="whitespace-nowrap font-semibold tabular-nums">{pr?.price ?? "-"}</span>,
        rank: <span className="text-muted-foreground">{p.rank}</span>,
        player: <PlayerCell name={p.name} team={p.team ?? undefined} club={p.club} sub={`${posList(p.positions).join(", ")}${p.posOverride ? " · Override" : ""}${fits?.(p.positions ?? []) ? " · fits an open spot" : ""}`} line={p.onIl || p.prospect ? <DraftStatusTags p={p} /> : undefined} />,
        extra: <span className="text-[13px]">{extraLine(p)}</span>,
        q: <button type="button" onClick={() => onToggle(p.id)} className={`${HIT} inline-flex h-8 w-8 items-center justify-center rounded-md border border-border ${isQueued ? "text-amber-500" : "text-muted-foreground"}`} aria-label={isQueued ? "Remove from queue" : "Add to queue"}><Star className="h-4 w-4" fill={isQueued ? "currentColor" : "none"} /></button>,
        act: canPick ? <DeskButton h={30} onClick={() => onPick(p)}>{isAuction ? "Nominate" : "Draft"}</DeskButton> : null,
      } }; })}
      footer={list.length === 0 ? "No players match." : undefined} />
  );
});

/** Open spots for the team on the clock (playoff readiness B2), from the roster shape and its picks so far. */
function NeedsLine({ r, compact = false }: { r: ReturnType<typeof useDraftRoom>; compact?: boolean }) {
  const d = r.d;
  if (!d || d.status !== "active" || r.isAuction || r.offline) return null;
  const fid = r.data?.onClockFranchiseId ?? null;
  const n = r.needsFor(fid);
  if (!n) return null;
  const who = fid === r.data?.myFranchiseId ? "Your open spots" : `${r.fname.get(fid ?? "") ?? "This team"} still needs`;
  const list = n.open.length ? n.open.map((o) => `${o.label}${o.n > 1 ? ` x${o.n}` : ""}`).join(", ") : "nothing; every spot is filled";
  return <div className={`${compact ? "px-4 pb-1" : "mt-1"} text-[12px] text-muted-foreground`}>{who}: {list}.</div>;
}

