/**
 * TV draft board: /draft-tv/:id?k=<key>, a read-only board for a TV at a draft,
 * offline or online. No login, no site header or footer, no ads or popups. A fixed 1600 x 900 stage scales to any
 * screen. It polls GET /api/draft-tv/:id every 3 seconds while the tab is visible and keeps the screen awake.
 *
 * Every value comes from shared/hosted/draftTvStage.ts (the board, the rail, the pinned views, The Pick Is In); The stage is always light.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useParams } from "wouter";
import { Helmet } from "react-helmet-async";
import { tvReveal, type DraftTvAuctionData, type DraftTvBoardData, type DraftTvResponse, type TvReveal } from "@shared/hosted/draftTvBoard";
import {
  auctionHeader, auctionSubtitle, auctionTeamCards, auctionTicker, howTheAuctionRuns, justSold, lotCard, newSoldAnnouncements, nominatesNext,
  soldEvents, soldView, teamCardColumns,
} from "@shared/hosted/draftTvAuction";
import {
  announcePhase, announceView, announceEvents, boardTicker, clockCard, headerStatus, justPicked, keepersTitle, needCards, newAnnouncements, railPanels,
  scheduleQueue, stageBoard, stageSubtitle, stageTeams, stageView, upNext,
  GREEN, MILB_ORANGE, NAVY, ORANGE, STAGE2_H, STAGE2_HEADER_H, STAGE2_RAIL_W, STAGE2_W, BOARD_ROW_H,
  type Announce, type AnnounceView, type StageBoard, type StageCell,
} from "@shared/hosted/draftTvStage";
import { clockOffset } from "./fun/draftTab";

const INK = "#132339";
const MUTED = "#5C6F8A";
const BODY = "#42546E";
const LINE = "#D5DBE2";
const GROUND = "#F3F5F7";
const RAIL = "#132339";
const HEAD = "#0F1F33";
const PALE = "#C9D3E0";
const DIM = "#9FB3CC";
const LEAF = "#8CCB6B";
const BEBAS = "'Bebas Neue', sans-serif";
const INTER = "Inter, sans-serif";
const POLL_MS = 3_000;
const PANEL_MS = 8_000;

const CSS = `@keyframes frfill{from{width:0}to{width:100%}}`;

// ── Hooks: feed, stage scale, wake lock ──────────────────────────────────────

interface Feed { data: DraftTvResponse | null; error: string | null; offset: number }

function useTvFeed(id: string, key: string): Feed {
  const [feed, setFeed] = useState<Feed>({ data: null, error: null, offset: 0 });
  useEffect(() => {
    let stopped = false;
    let fatal = false;
    let inFlight = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const url = `/api/draft-tv/${encodeURIComponent(id)}?k=${encodeURIComponent(key)}`;
    const load = async () => {
      if (inFlight || fatal || stopped) return;
      inFlight = true;
      try {
        const res = await fetch(url, { cache: "no-store", credentials: "omit" });
        const body = await res.json().catch(() => null);
        if (stopped) return;
        if (!res.ok) {
          // A bad key or a deleted draft will not fix itself; anything else (429, 5xx) keeps the last board and retries.
          if (res.status === 403 || res.status === 404) {
            fatal = true;
            setFeed((f) => ({ ...f, error: String(body?.error ?? "This board is not available.") }));
          }
          return;
        }
        setFeed({ data: body as DraftTvResponse, error: null, offset: clockOffset((body as { serverNow?: number } | null)?.serverNow, Date.now()) });
      } catch {
        /* offline for a moment: keep the last board, the next poll tries again */
      } finally {
        inFlight = false;
      }
    };
    const start = () => { if (timer == null) timer = setInterval(load, POLL_MS); };
    const stop = () => { if (timer != null) { clearInterval(timer); timer = null; } };
    const onVisibility = () => { if (document.hidden) stop(); else { void load(); start(); } };
    void load();
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => { stopped = true; stop(); document.removeEventListener("visibilitychange", onVisibility); };
  }, [id, key]);
  return feed;
}

function useStageScale(): number {
  const read = () => (typeof window === "undefined" ? 1 : Math.min(window.innerWidth / STAGE2_W, window.innerHeight / STAGE2_H));
  const [scale, setScale] = useState(read);
  useEffect(() => {
    const on = () => setScale(read());
    window.addEventListener("resize", on);
    on();
    return () => window.removeEventListener("resize", on);
  }, []);
  return scale;
}

/** Keep the TV from sleeping (Screen Wake Lock, best effort). The lock drops when the tab hides; take it again. */
function useWakeLock() {
  useEffect(() => {
    let lock: { release?: () => Promise<void> } | null = null;
    let done = false;
    const take = async () => {
      try {
        const wl = (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release?: () => Promise<void> }> } }).wakeLock;
        if (!wl || document.hidden || done) return;
        lock = await wl.request("screen");
      } catch { /* not allowed or not supported: the board still works */ }
    };
    const onVisibility = () => { if (!document.hidden) void take(); };
    void take();
    document.addEventListener("visibilitychange", onVisibility);
    return () => { done = true; document.removeEventListener("visibilitychange", onVisibility); lock?.release?.().catch(() => undefined); };
  }, []);
}

/** No page scrollbars behind the stage. */
function useNoScroll() {
  useEffect(() => {
    const html = document.documentElement, body = document.body;
    const prev = [html.style.overflow, body.style.overflow, body.style.margin];
    html.style.overflow = "hidden"; body.style.overflow = "hidden"; body.style.margin = "0";
    return () => { html.style.overflow = prev[0]; body.style.overflow = prev[1]; body.style.margin = prev[2]; };
  }, []);
}

function useTick(on: boolean, ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [on, ms]);
  return now;
}

/**
 * The Pick Is In: each pick or pass the feed brings that the TV has not seen goes full screen in turn (newAnnouncements,
 * scheduleQueue). What was on the board when the TV opened is never announced.
 */
interface AnnounceSource<T> {
  /** Every event on the feed (each key once). */
  keys: (data: T) => string[];
  /** The announcements a new feed brings (newAnnouncements, newSoldAnnouncements). */
  fresh: (data: T, seen: ReadonlySet<string>, localNow: number, lastReplayAt: number) => Announce[];
}
const BOARD_ANNOUNCE: AnnounceSource<DraftTvBoardData> = { keys: (d) => announceEvents(d).map((e) => e.key), fresh: newAnnouncements };
const AUCTION_ANNOUNCE: AnnounceSource<DraftTvAuctionData> = { keys: (d) => soldEvents(d).map((e) => e.key), fresh: newSoldAnnouncements };

function useAnnouncer<T extends { draft: { room?: { replay: { at: number } | null } } }>(data: T, source: AnnounceSource<T>): { current: Announce | null; phase: "wait" | "show" | null; now: number } {
  const seen = useRef<Set<string> | null>(null);
  const lastReplay = useRef<number>(Number.POSITIVE_INFINITY);
  const [queue, setQueue] = useState<Announce[]>([]);
  useEffect(() => {
    const keys = source.keys(data);
    if (seen.current == null) {
      seen.current = new Set(keys);
      lastReplay.current = data.draft.room?.replay?.at ?? 0;
      return;
    }
    const fresh = source.fresh(data, seen.current, Date.now(), lastReplay.current);
    for (const k of keys) seen.current.add(k);
    if (data.draft.room?.replay) lastReplay.current = Math.max(lastReplay.current, data.draft.room.replay.at);
    if (fresh.length) setQueue((q) => scheduleQueue([...q.filter((a) => announcePhase(a, Date.now()) != null || a.startedAt > Date.now()), ...fresh]));
  }, [data, source]);
  const now = useTick(queue.length > 0, 250);
  const current = queue.find((a) => announcePhase(a, now) != null) ?? null;
  useEffect(() => { if (queue.length && !current && queue.every((a) => a.startedAt <= now)) setQueue([]); }, [queue, current, now]);
  return { current, phase: announcePhase(current, now), now };
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function DraftTvBoardPage() {
  const { id = "" } = useParams<{ id: string }>();
  const key = useMemo(() => new URLSearchParams(window.location.search).get("k") ?? "", []);
  const feed = useTvFeed(id, key);
  const scale = useStageScale();
  useWakeLock();
  useNoScroll();
  const data = feed.data;
  const title = data?.kind === "board" ? `${data.league.name} Draft Board` : data?.kind === "auction" ? `${data.league.name} Auction` : "Draft Board";
  return (
    <div style={{ position: "fixed", inset: 0, background: "#0B1422", overflow: "hidden" }}>
      <Helmet>
        <title>{title}</title>
        <meta name="robots" content="noindex, nofollow" />
        <meta name="referrer" content="no-referrer" />
      </Helmet>
      <style>{CSS}</style>
      <div style={{ position: "absolute", left: "50%", top: "50%", width: STAGE2_W, height: STAGE2_H, transform: `translate(-50%, -50%) scale(${scale})`, transformOrigin: "center center" }}>
        {feed.error ? <Message head="Board Not Available" body={feed.error} />
          : !data ? <Message head="Loading the Board" body="One moment." />
          : data.kind === "unsupported" ? <Message head={data.league.name} body="The TV board shows snake drafts and auctions held in the room. This auction runs online; follow it in the draft room." />
          : data.kind === "auction" ? <AuctionStage data={data} />
          : <BoardStage data={data} offset={feed.offset} />}
      </div>
    </div>
  );
}

function Message({ head, body }: { head: string; body: string }) {
  return (
    <div style={{ width: STAGE2_W, height: STAGE2_H, background: HEAD, color: "#FFFFFF", fontFamily: INTER, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 18, textAlign: "center", padding: "0 140px", boxSizing: "border-box" }}>
      <div style={{ fontFamily: BEBAS, fontSize: 84, lineHeight: 1 }}>{head}</div>
      <div style={{ fontSize: 26, fontWeight: 600, color: PALE, lineHeight: 1.35 }}>{body}</div>
    </div>
  );
}

/** The whole stage for one feed: header, board (or a pinned view), rail, and the overlays. `nowOverride` pins the clock in tests. */
export function BoardStage({ data, offset, nowOverride }: { data: DraftTvBoardData; offset: number; nowOverride?: number }) {
  const ann = useAnnouncer(data, BOARD_ANNOUNCE);
  const ticking = data.draft.status === "active" || data.draft.status === "scheduled";
  const tick = useTick(ticking, 1_000);
  const now = nowOverride ?? Math.max(tick, ann.now) + offset;
  return <StageView data={data} now={now} announce={ann.current} phase={ann.phase} />;
}

/** The stage's own box, a draft's and an auction's alike. */
const STAGE_BOX: CSSProperties = { position: "relative", width: STAGE2_W, height: STAGE2_H, overflow: "hidden", background: GROUND, fontFamily: INTER, fontSize: 13, lineHeight: 1.35, color: INK, fontVariantNumeric: "tabular-nums" };

/** The stage drawn for one moment: pure from its props, so tests can show any state, the suspense included. */
export function StageView({ data, now, announce, phase }: { data: DraftTvBoardData; now: number; announce: Announce | null; phase: "wait" | "show" | null }) {
  const hidden = announce && phase === "wait" ? announce.pickNo : null;
  const board = useMemo(() => stageBoard(data, { hidden, announcing: phase === "show" ? announce?.pickNo ?? null : null }), [data, hidden, phase, announce?.pickNo]);
  const reveal = tvReveal(data, now);
  const view = stageView(data);
  const head = headerStatus(data, board);
  const annView = announce && phase ? announceView(data, board, announce) : null;
  const softs = useMemo(() => stageTeams(data.teams), [data.teams]);
  return (
    <div data-testid="tv-stage" style={STAGE_BOX}>
      <StageHeader league={data.league.name} sub={stageSubtitle(data)} head={head} />
      <div style={{ display: "flex", height: STAGE2_H - STAGE2_HEADER_H }}>
        <div style={{ width: STAGE2_W - STAGE2_RAIL_W, padding: "12px 14px 0", boxSizing: "border-box", display: "flex", flexDirection: "column" }}>
          {reveal ? <OrderReveal reveal={reveal} />
            : view === "needs" ? <NeedsView data={data} board={board} />
            : view === "keepers" ? <KeepersView data={data} />
            : view === "best" ? <BestView data={data} />
            : <BoardRows board={board} softs={softs} />}
          <div style={{ marginTop: "auto", height: 40, display: "flex", alignItems: "center", gap: 22, fontSize: 15, color: BODY, borderTop: `1px solid ${LINE}` }}>
            <span style={{ fontWeight: 700, whiteSpace: "nowrap" }}>Each pick is in the color of the team making it</span>
            <span style={{ display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}><span style={{ width: 14, height: 14, borderRadius: 3, background: MILB_ORANGE }} />Drafted to MiLB</span>
            <span data-testid="tv-ticker" style={{ flex: 1, textAlign: "right", fontSize: 13, lineHeight: 1.2 }}>{boardTicker(data, board)}</span>
          </div>
        </div>
        <Rail data={data} board={board} now={now} hidden={hidden} softTeams={softs} />
      </div>
      {head.paused && !annView && (
        <div data-testid="tv-paused" style={PAUSED_BANNER}>Draft Paused · Back Shortly</div>
      )}
      {annView && phase === "wait" && <Suspense view={annView} keyId={announce!.key} />}
      {annView && phase === "show" && <Announcement view={annView} />}
    </div>
  );
}

function StageHeader({ league, sub, head }: { league: string; sub: string; head: { status: string; line: string; paused: boolean } }) {
  return (
    <div style={{ height: STAGE2_HEADER_H, background: HEAD, color: "#FFFFFF", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 26px", boxSizing: "border-box", gap: 20 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 16, minWidth: 0 }}>
        <div style={{ fontFamily: BEBAS, fontSize: league.length > 34 ? 36 : 46, lineHeight: 1, whiteSpace: "nowrap" }}>{league}</div>
        <div style={{ fontSize: 20, color: PALE, whiteSpace: "nowrap" }}>{sub}</div>
      </div>
      <div style={{ textAlign: "right", flexShrink: 0 }}>
        <div data-testid="tv-status" style={{ fontFamily: BEBAS, fontSize: 30, lineHeight: 1, color: head.paused ? "#F5B041" : LEAF }}>{head.status}</div>
        <div style={{ fontSize: 16, color: PALE, marginTop: 2 }}>{head.line}</div>
      </div>
    </div>
  );
}

const PAUSED_BANNER: CSSProperties = { position: "absolute", left: 0, right: 0, top: STAGE2_HEADER_H, height: 70, background: ORANGE, color: "#FFFFFF", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: BEBAS, fontSize: 44, letterSpacing: ".02em" };

// ── The board ────────────────────────────────────────────────────────────────

type Softs = ReturnType<typeof stageTeams>;

function BoardRows({ board, softs }: { board: StageBoard; softs: Softs }) {
  const n = board.rows[0]?.cells.length ?? 0;
  return (
    <div data-testid="tv-board" style={{ display: "flex", flexDirection: "column", gap: 5 }}>
      {board.rows.map((row) => (
        <div key={row.round} style={{ display: "grid", gridTemplateColumns: `58px repeat(${Math.max(1, n)}, minmax(0, 1fr))`, gap: 5, height: BOARD_ROW_H }}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: NAVY, color: "#FFFFFF", borderRadius: 6 }}>
            <div style={{ fontFamily: BEBAS, fontSize: 30, lineHeight: 1 }}>R{row.round}</div>
            {row.ifNeeded && <div style={{ fontSize: 12, lineHeight: 1.2, color: DIM, marginTop: 2 }}>If needed</div>}
          </div>
          {row.cells.map((c) => <Cell key={`${c.pickNo}-${c.selection?.at ?? 0}-${c.kind}`} c={c} softs={softs} />)}
        </div>
      ))}
    </div>
  );
}

const CELL_BASE: CSSProperties = { borderRadius: 6, padding: "6px 8px 6px 9px", boxSizing: "border-box", display: "flex", flexDirection: "column", justifyContent: "space-between", minWidth: 0, overflow: "hidden" };

function cellLook(c: StageCell, softs: Softs) {
  const sc = softs.get(c.ownerId)?.soft ?? { bg: "#E7EBEF", fg: BODY, line: LINE };
  let style: CSSProperties = { ...CELL_BASE };
  let no: CSSProperties = { fontSize: 13, fontWeight: 700, color: MUTED };
  let name: CSSProperties = { fontFamily: BEBAS, fontSize: 22, lineHeight: 0.95, color: INK };
  const oneLine: CSSProperties = { fontSize: c.smallSize, lineHeight: 1.15, whiteSpace: c.smallFits ? "nowrap" : "normal" };
  let small: CSSProperties = { fontSize: 13, fontWeight: 600, color: BODY, ...oneLine };
  let chip: CSSProperties | null = null;
  switch (c.kind) {
    case "hidden":
      name = { fontFamily: BEBAS, fontSize: 22, lineHeight: 0.92, color: sc.fg };
      small = { fontWeight: 700, color: sc.fg, ...oneLine };
      no = { fontSize: 13, fontWeight: 700, color: sc.fg };
      style = { ...style, background: sc.bg, outline: `4px solid ${NAVY}`, outlineOffset: -2 };
      break;
    case "pick": case "keeper":
      small = { fontWeight: 700, color: sc.fg, ...oneLine };
      name = { fontFamily: BEBAS, fontSize: c.size, lineHeight: 0.95, color: INK, whiteSpace: "nowrap" };
      chip = { fontSize: 12, fontWeight: 800, padding: "1px 5px", borderRadius: 4, ...(c.chipKind === "milb" ? { background: MILB_ORANGE, color: "#FFFFFF" } : { background: "#E7EBEF", color: BODY }) };
      style = { ...style, background: "#FFFFFF", borderLeft: `8px solid ${sc.line}`, ...(c.announcing ? { outline: "3px solid #F5B700" } : {}) };
      break;
    case "pass":
      name = { fontFamily: BEBAS, fontSize: 26, color: MUTED };
      style = { ...style, background: "#E2E6E9", borderLeft: `8px solid ${sc.line}` };
      break;
    case "out":
      name = { fontFamily: BEBAS, fontSize: c.size, lineHeight: 0.95, color: "#8A99AD" };
      small = { fontSize: 12, color: "#8A99AD" };
      style = { ...style, background: "repeating-linear-gradient(135deg, #EEF1F4 0 8px, #E6EAEE 8px 16px)" };
      break;
    case "full":
      name = { fontFamily: BEBAS, fontSize: c.size, lineHeight: 0.95, color: "#8A99AD" };
      small = { fontSize: 12, color: "#8A99AD" };
      style = { ...style, background: GROUND, border: "2px dashed #C5CDD6" };
      break;
    default: {
      const cur = c.kind === "clock";
      no = { fontSize: 13, fontWeight: 700, color: sc.fg, opacity: 0.8 };
      name = { fontFamily: BEBAS, fontSize: c.size, lineHeight: 0.92, color: sc.fg };
      small = { fontWeight: 600, color: sc.fg, ...oneLine };
      if (c.chip) chip = { fontSize: 11, fontWeight: 800, padding: "1px 5px", borderRadius: 4, textTransform: "uppercase", ...(cur ? { background: NAVY, color: "#FFFFFF" } : { background: sc.fg, color: sc.bg }) };
      style = { ...style, background: sc.bg, boxShadow: `inset 0 0 0 1px ${sc.line}`, ...(cur ? { outline: `4px solid ${NAVY}`, outlineOffset: -2 } : {}) };
    }
  }
  return { style, no, name, small, chip };
}

function Cell({ c, softs }: { c: StageCell; softs: Softs }) {
  const look = cellLook(c, softs);
  return (
    <div data-testid={`tv-cell-${c.pickNo}`} data-kind={c.kind} style={look.style}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
        <span style={look.no}>{c.label}</span>
        {c.chip && look.chip && <span style={look.chip}>{c.chip}</span>}
      </div>
      <div style={look.name}>{c.big}</div>
      <div style={look.small}>{c.small}</div>
    </div>
  );
}

// ── The rail ─────────────────────────────────────────────────────────────────

function Rail({ data, board, now, hidden, softTeams }: { data: DraftTvBoardData; board: StageBoard; now: number; hidden: number | null; softTeams: Softs }) {
  const card = clockCard(data, board, now);
  const next = upNext(board, 4);
  const picked = justPicked(data, board, hidden, 2);
  const panels = railPanels(data, board);
  const [turn, setTurn] = useState(0);
  useEffect(() => { const t = setInterval(() => setTurn((i) => i + 1), PANEL_MS); return () => clearInterval(t); }, []);
  const panel = panels[turn % panels.length];
  const cardStyle: CSSProperties = card.soft
    ? { background: card.soft.bg, color: card.soft.fg, borderRadius: 8, padding: "10px 14px 12px", borderTop: `10px solid ${card.band}`, boxShadow: `inset 0 0 0 1px ${card.soft.line}` }
    : { background: GREEN, borderRadius: 8, padding: "12px 14px" };
  const row = (id: string, big: boolean): CSSProperties => {
    const w = softTeams.get(id)?.soft ?? { bg: "#E7EBEF", fg: INK, line: LINE };
    return { display: "flex", gap: 10, alignItems: "baseline", padding: big ? "7px 10px" : "6px 10px", marginTop: 5, borderRadius: 6, fontSize: 17, background: w.bg, color: w.fg, boxShadow: `inset 0 0 0 1px ${w.line}` };
  };
  return (
    <div data-testid="tv-rail" style={{ width: STAGE2_RAIL_W, background: RAIL, color: "#FFFFFF", padding: "14px 16px", boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 12 }}>
      <div data-testid="tv-clock" data-band={card.band} style={cardStyle}>
        <div style={{ fontSize: 16, fontWeight: 600, opacity: 0.92 }}>{card.label}</div>
        <div style={{ fontFamily: BEBAS, fontSize: card.team.length > 24 ? 36 : 44, lineHeight: 0.95, marginTop: 4 }}>{card.team}</div>
        {card.via && <div style={{ fontSize: 15, opacity: 0.9, marginTop: 2 }}>{card.via}</div>}
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginTop: 8, gap: 8 }}>
          <span style={{ fontFamily: BEBAS, fontSize: 58, lineHeight: 0.9 }}>{card.big}</span>
          <span style={{ fontSize: 14, opacity: 0.9, textAlign: "right" }}>{card.small}</span>
        </div>
      </div>
      {next.length > 0 && (
        <div>
          <div style={{ fontFamily: BEBAS, fontSize: 22, color: PALE }}>Up Next</div>
          {next.map(({ cell, note }) => {
            const t = softTeams.get(cell.ownerId);
            const via = cell.traded ? `via ${softTeams.get(cell.originalId)?.name ?? "a trade"}` : note;
            return (
              <div key={cell.pickNo} style={row(cell.ownerId, false)}>
                <span style={{ fontWeight: 700, width: 46, opacity: 0.8, flexShrink: 0 }}>{cell.label}</span>
                <span style={{ flex: 1, fontWeight: 700 }}>{[t?.name ?? "Open Team", t?.manager].filter(Boolean).join(" · ")}</span>
                <span style={{ fontSize: 13, opacity: 0.85 }}>{via}</span>
              </div>
            );
          })}
        </div>
      )}
      <div>
        <div style={{ fontFamily: BEBAS, fontSize: 22, color: PALE }}>Just Picked</div>
        {picked.map((p) => {
          const t = softTeams.get(p.cell.ownerId);
          const name = p.kind === "pick" ? p.sel.name : `${t?.name ?? "A team"} passed`;
          const meta = p.kind === "pick"
            ? [t?.name, [p.sel.positions[0], p.sel.mlb].filter(Boolean).join(" ")].filter(Boolean).join(" · ") + (p.sel.slot ? ` → ${/^(milb|minors?)$/i.test(p.sel.slot) ? "MiLB" : p.sel.slot}` : "")
            : "Out for the rest of the draft";
          return (
            <div key={`${p.kind}-${p.cell.pickNo}`} data-testid={`tv-just-${p.cell.pickNo}`} style={row(p.cell.ownerId, true)}>
              <span style={{ fontWeight: 700, width: 46, opacity: 0.8, fontSize: 15, flexShrink: 0 }}>{p.cell.label}</span>
              <span style={{ flex: 1, minWidth: 0 }}><span style={{ fontSize: 18, fontWeight: 700 }}>{name}</span><span style={{ display: "block", fontSize: 13, opacity: 0.85 }}>{meta}</span></span>
            </div>
          );
        })}
        {picked.length === 0 && <div style={{ color: DIM, fontSize: 15, padding: "6px 0" }}>No picks yet.</div>}
      </div>
      {panel && (
        <div data-testid="tv-panel" style={{ flex: 1, background: HEAD, borderRadius: 8, padding: "12px 14px", minHeight: 0, overflow: "hidden" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontFamily: BEBAS, fontSize: 22, color: LEAF }}>{panel.title}</span>
            <span style={{ fontSize: 12, color: DIM }}>{(turn % panels.length) + 1} of {panels.length}</span>
          </div>
          {panel.rows.map((r, i) => (
            <div key={`${panel.key}-${i}`} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "4px 0", fontSize: 16, borderBottom: "1px solid #22344F" }}>
              <span style={{ fontWeight: 600 }}>{r.a}</span><span style={{ color: PALE, textAlign: "right" }}>{r.b}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Pinned views ─────────────────────────────────────────────────────────────

const VIEW_TITLE: CSSProperties = { fontFamily: BEBAS, fontSize: 34, lineHeight: 1, color: NAVY };

function NeedsView({ data, board }: { data: DraftTvBoardData; board: StageBoard }) {
  return (
    <div data-testid="tv-view-needs" style={{ display: "flex", flexDirection: "column", gap: 10, height: "100%" }}>
      <div style={VIEW_TITLE}>Open Roster Spots</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 10 }}>
        {needCards(data, board).map((n) => (
          <div key={n.id} style={{ background: "#FFFFFF", borderRadius: 8, padding: "10px 12px", minHeight: 160, borderTop: `8px solid ${n.soft.line}`, ...(n.onClock ? { outline: `3px solid ${NAVY}` } : { boxShadow: `0 0 0 1px ${LINE}` }) }}>
            <div style={{ fontFamily: BEBAS, fontSize: 24, lineHeight: 1 }}>{n.name}</div>
            <div style={{ fontSize: 14, color: MUTED, margin: "2px 0 8px" }}>{n.line}</div>
            <div style={{ fontSize: 17, fontWeight: 700, lineHeight: 1.5 }}>{n.open}</div>
            <div style={{ fontSize: 14, color: BODY, marginTop: 6 }}>{n.drafted}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function KeepersView({ data }: { data: DraftTvBoardData }) {
  const teams = stageTeams(data.teams);
  return (
    <div data-testid="tv-view-keepers" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={VIEW_TITLE}>{keepersTitle(data)}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 10 }}>
        {data.teams.map((t) => {
          const names = data.keepers?.find((k) => k.franchiseId === t.id)?.names ?? [];
          return (
            <div key={t.id} style={{ background: "#FFFFFF", border: `1px solid ${LINE}`, borderRadius: 8, padding: "10px 12px", minHeight: 150 }}>
              <div style={{ fontFamily: BEBAS, fontSize: 24, lineHeight: 1 }}>{teams.get(t.id)?.name}</div>
              <div style={{ fontSize: 13, color: BODY, marginTop: 6, lineHeight: 1.45 }}>{names.length ? names.join(", ") : "No keepers."}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BestView({ data }: { data: DraftTvBoardData }) {
  return (
    <div data-testid="tv-view-best" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={VIEW_TITLE}>Best Available (Site Board)</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "8px 16px" }}>
        {(data.best ?? []).slice(0, 16).map((b, i) => (
          <div key={b.id} style={{ display: "flex", alignItems: "baseline", gap: 12, background: "#FFFFFF", borderRadius: 6, padding: "9px 14px", border: `1px solid ${LINE}` }}>
            <span style={{ fontFamily: BEBAS, fontSize: 26, width: 34, color: GREEN }}>{i + 1}</span>
            <span style={{ fontSize: 22, fontWeight: 700, flex: 1 }}>{b.name}</span>
            <span style={{ fontSize: 16, color: MUTED }}>{[b.positions.join("/"), b.mlb, b.prospect ? "Prospect" : null].filter(Boolean).join(" · ")}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Reveal Order (D15): the order drawn one team at a time, last pick first; before the draw, when it will be. */
function OrderReveal({ reveal }: { reveal: TvReveal }) {
  if (reveal.hidden) {
    return (
      <div style={{ flexGrow: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16, textAlign: "center", padding: "0 60px" }}>
        <div style={{ fontFamily: BEBAS, fontSize: 84, lineHeight: 1, color: NAVY }}>The Draft Order</div>
        <div style={{ fontSize: 26, fontWeight: 600, color: BODY, lineHeight: 1.35 }}>{reveal.note ?? "It is drawn and revealed here 10 minutes before the draft starts."}</div>
      </div>
    );
  }
  const cols = reveal.slots.length > 10 ? 2 : 1;
  return (
    <div style={{ flexGrow: 1, display: "flex", flexDirection: "column", gap: 10, minHeight: 0 }}>
      <div style={VIEW_TITLE}>{reveal.done ? "The Draft Order" : "Revealing the Draft Order"}</div>
      <div style={{ flexGrow: 1, display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoFlow: "column", gridTemplateRows: `repeat(${Math.ceil(reveal.slots.length / cols)}, minmax(0, 1fr))`, gap: "8px 20px", minHeight: 0, paddingBottom: 10 }}>
        {reveal.slots.map((s) => (
          <div key={s.slot} style={{ display: "grid", gridTemplateColumns: "60px minmax(0, 1fr)", alignItems: "center", gap: 12, borderRadius: 8, padding: "0 16px", background: s.shown ? "#FFFFFF" : "#E2E6E9", border: `1px solid ${s.shown ? NAVY : LINE}`, minHeight: 0 }}>
            <span style={{ fontFamily: BEBAS, fontSize: 34, color: s.shown ? GREEN : "#8A99AD" }}>{s.slot}</span>
            <span style={{ fontSize: 26, fontWeight: 800, lineHeight: 1.1, color: s.shown ? INK : "#8A99AD" }}>{s.shown ? s.team.name : "?"}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── An auction held in the room ──────────────────────────────────────────────

/** The auction's stage for one feed, with its Sold announcements (no clock: the room has none). */
export function AuctionStage({ data }: { data: DraftTvAuctionData }) {
  const ann = useAnnouncer(data, AUCTION_ANNOUNCE);
  return <AuctionStageView data={data} announce={ann.current} phase={ann.phase} />;
}

/** The auction's stage drawn for one moment: pure from its props. */
export function AuctionStageView({ data, announce, phase }: { data: DraftTvAuctionData; announce: Announce | null; phase: "wait" | "show" | null }) {
  const head = auctionHeader(data);
  const lot = lotCard(data);
  const cards = auctionTeamCards(data);
  const sold = justSold(data, 5);
  const annView = announce && phase ? soldView(data, announce) : null;
  return (
    <div data-testid="tv-stage" data-kind="auction" style={STAGE_BOX}>
      <StageHeader league={data.league.name} sub={auctionSubtitle(data)} head={head} />
      <div style={{ display: "flex", height: STAGE2_H - STAGE2_HEADER_H }}>
        <div style={{ width: STAGE2_W - STAGE2_RAIL_W, padding: 14, boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 12 }}>
          <div data-testid="tv-lot" style={{ background: "#FFFFFF", border: `1px solid ${LINE}`, borderRadius: 10, padding: "18px 22px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 20, height: 230, boxSizing: "border-box" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 18, fontWeight: 700, color: MUTED }}>{lot.label}</div>
              <div style={{ fontFamily: BEBAS, fontSize: lot.size, lineHeight: 0.9, color: INK, marginTop: 6 }}>{lot.player}</div>
              {lot.meta && <div style={{ fontSize: 22, color: BODY, marginTop: 6 }}>{lot.meta}</div>}
            </div>
            <div style={{ textAlign: "right", flex: "none" }}>
              <div style={{ fontSize: 18, fontWeight: 700, color: MUTED }}>Current Bid</div>
              <div data-testid="tv-bid" style={{ fontFamily: BEBAS, fontSize: 120, lineHeight: 0.85, color: GREEN }}>{lot.bid}</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{lot.bidder}</div>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${teamCardColumns(cards.length)}, minmax(0, 1fr))`, gap: 10 }}>
            {cards.map((t) => (
              <div key={t.id} data-testid={`tv-team-${t.id}`} data-lead={t.lead ? "1" : undefined} style={{ background: "#FFFFFF", borderRadius: 8, padding: "10px 12px", minHeight: 128, boxSizing: "border-box", border: t.lead ? `3px solid ${GREEN}` : `1px solid ${LINE}` }}>
                <div style={{ fontFamily: BEBAS, fontSize: 22, lineHeight: 1 }}>{t.name}</div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 6, gap: 6 }}>
                  <span style={{ fontFamily: BEBAS, fontSize: 40, lineHeight: 1 }}>{t.left}</span>
                  <span style={{ fontSize: 13, color: MUTED, textAlign: "right" }}>{t.max}</span>
                </div>
                <div style={{ fontSize: 13, color: BODY, marginTop: 4 }}>{t.spots}</div>
                <div style={{ fontSize: 13, color: BODY, marginTop: 6, lineHeight: 1.4 }}>{t.buys}</div>
              </div>
            ))}
          </div>
          <div data-testid="tv-ticker" style={{ marginTop: "auto", height: 34, display: "flex", alignItems: "center", fontSize: 15, color: BODY, borderTop: `1px solid ${LINE}` }}>{auctionTicker(data)}</div>
        </div>
        <div data-testid="tv-rail" style={{ width: STAGE2_RAIL_W, background: RAIL, color: "#FFFFFF", padding: "14px 16px", boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ background: NAVY, borderRadius: 8, padding: "12px 14px" }}>
            <div style={{ fontSize: 16, color: PALE }}>Nominates Next</div>
            <div data-testid="tv-next-nom" style={{ fontFamily: BEBAS, fontSize: 40, lineHeight: 1, marginTop: 4 }}>{nominatesNext(data)}</div>
          </div>
          <div>
            <div style={{ fontFamily: BEBAS, fontSize: 22, color: PALE }}>Just Sold</div>
            {sold.map((j) => (
              <div key={j.key} style={{ display: "flex", gap: 10, alignItems: "baseline", padding: "6px 0", borderBottom: "1px solid #2A3D5A" }}>
                <span style={{ fontFamily: BEBAS, fontSize: 26, width: 54, flexShrink: 0, color: LEAF }}>{j.price}</span>
                <span style={{ flex: 1 }}><span style={{ fontSize: 18, fontWeight: 700 }}>{j.name}</span><span style={{ display: "block", fontSize: 13, color: DIM }}>{j.meta}</span></span>
              </div>
            ))}
            {sold.length === 0 && <div style={{ color: DIM, fontSize: 15, padding: "6px 0" }}>Nothing sold yet.</div>}
          </div>
          <div style={{ flex: 1, background: HEAD, borderRadius: 8, padding: "12px 14px" }}>
            <div style={{ fontFamily: BEBAS, fontSize: 22, color: LEAF }}>How the Auction Runs</div>
            <div style={{ fontSize: 15, color: PALE, marginTop: 6, lineHeight: 1.5 }}>{howTheAuctionRuns(data)}</div>
          </div>
        </div>
      </div>
      {head.paused && !annView && <div data-testid="tv-paused" style={PAUSED_BANNER}>Draft Paused · Back Shortly</div>}
      {annView && <Announcement view={annView} />}
    </div>
  );
}

// ── The Pick Is In ───────────────────────────────────────────────────────────

function Suspense({ view, keyId }: { view: AnnounceView; keyId: string }) {
  return (
    <div data-testid="tv-suspense" style={{ position: "absolute", inset: 0, background: "rgba(11,20,34,.9)", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ width: 1100, background: "#FFFFFF", borderRadius: 16, overflow: "hidden", boxShadow: "0 30px 80px rgba(0,0,0,.5)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", padding: "16px 44px", background: NAVY, color: "#FFFFFF", fontFamily: BEBAS, fontSize: 48, lineHeight: 1 }}><span>The Pick Is In</span><span>{view.no}</span></div>
        <div style={{ padding: "34px 44px 40px", background: view.soft.bg, color: view.soft.fg }}>
          <div style={{ fontSize: 26, fontWeight: 700 }}>{view.source}</div>
          <div style={{ fontFamily: BEBAS, fontSize: 120, lineHeight: 0.9, marginTop: 10 }}>{view.team}</div>
          <div style={{ height: 14, background: "rgba(15,23,42,.12)", borderRadius: 7, marginTop: 28, overflow: "hidden" }}>
            <div key={keyId} style={{ height: "100%", width: 0, animation: "frfill 3s linear forwards", background: view.soft.fg }} />
          </div>
        </div>
      </div>
    </div>
  );
}

const TAG_TONES: Record<AnnounceView["tags"][number]["tone"], CSSProperties> = {
  navy: { background: NAVY, color: "#FFFFFF" },
  plain: { background: "#E7EBEF" },
  slot: { background: "#E3F1DA" },
  milb: { background: "#FBE9D6" },
};

function Announcement({ view }: { view: AnnounceView }) {
  const pass = view.kind === "pass";
  const kicker = pass ? "Pass" : view.kind === "sold" ? "Sold" : "The Pick Is In";
  return (
    <div data-testid="tv-announce" style={{ position: "absolute", inset: 0, background: "rgba(11,20,34,.88)", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ width: 1240, background: "#FFFFFF", borderRadius: 16, overflow: "hidden", boxShadow: "0 30px 80px rgba(0,0,0,.5)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", padding: "16px 44px", background: pass ? MUTED : GREEN, color: "#FFFFFF", fontFamily: BEBAS, fontSize: 44, lineHeight: 1 }}><span>{kicker}</span><span>{view.no}</span></div>
        <div style={{ padding: "30px 44px 36px" }}>
          <div style={{ fontSize: 28, fontWeight: 700, color: BODY }}>{view.team}</div>
          <div style={{ fontSize: 40, fontWeight: 600, color: INK, marginTop: 16 }}>{view.first}</div>
          <div style={{ fontFamily: BEBAS, fontSize: view.last.length > 14 ? 130 : 170, lineHeight: 0.85, color: INK }}>{view.last}</div>
          <div style={{ display: "flex", gap: 14, alignItems: "center", marginTop: 18, flexWrap: "wrap" }}>
            {view.tags.map((t) => <span key={t.text} style={{ fontSize: pass ? 24 : 26, fontWeight: pass ? 600 : 700, padding: "6px 14px", borderRadius: 8, ...TAG_TONES[t.tone] }}>{t.text}</span>)}
          </div>
        </div>
      </div>
    </div>
  );
}
