/**
 * The board strip under the room's status row.
 * Every team's name across the top, yours in green, and under each name that team's picks as the Draft Board's soft
 * chips (first name small over the last), three rounds showing with the round on the clock the bottom one. The strip
 * scrolls both ways, up through the earlier rounds and sideways through the teams that do not fit, and after every
 * pick it brings the pick on the clock back into view. A made pick opens the player's card.
 *
 * Phone: the
 * app's strip. Team names in plain type over narrower columns, yours "You" in green; each chip the pick, the player
 * as "G. Crochet", then his club and position; your column ringed green; three rounds showing, the round on the clock
 * the middle one with the round to come under it. No round column: every chip carries its pick.
 *
 * A pick sits in its slot's column, as on the Draft Board: one traded away says who holds it ("Traded to Big Sticks",
 * "Via Spin Rate" when it came to you), a keeper's pick line says Kept, and the head marked on the clock is the column
 * the chip on the clock sits in. An open pick the viewer can offer is a button that starts a trade (`pickTrade`).
 * Nothing is cut: a desktop column is as wide as the board's longest name (stripLeastColPx), a phone chip's name wraps,
 * team names wrap in the heads, and the strip's height is measured to hold its three rounds as they draw.
 *
 * Display only: the cells come worked out (leagueBoardView.ts), in the Draft Board's own looks (chipLookOf).
 */
import { AutoDraftMark } from "@/components/draft/InTheRoomCard";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeftRight } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import { textMeasurer } from "@/lib/textWidth";
import type { DraftState } from "@shared/mockDraft/types";
import { cellName, chipLookOf, holderLine } from "./LeagueDraftBoard";
import { leagueBoardView, pickLine, type BoardTargets, STRIP_PHONE_COL_PX, STRIP_RD_PX, stripColumnPx, stripLeastColPx, stripRounds, stripRoundsOf, type BoardCell, type StripRound } from "./leagueBoardView";
/**
 * The strip scrolls a whole round (and a whole team) at a time and shows no scroll bars. Every pick's cell is a
 * snap point; the padding keeps a snapped cell clear of the sticky heads (and the desktop's round column).
 */
const SNAP_BOX = "[scroll-snap-type:both_mandatory] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
/** Down: one round per scroll (each round's first pick stops every scroll). Sideways: rests on a team's edge, a flick may pass several. */
const snapCell = (i: number) => (i === 0 ? "[scroll-snap-align:start] [scroll-snap-stop:always]" : "[scroll-snap-align:none_start]");

const RD_PX = STRIP_RD_PX;
/** The head row, and one round's least height (a 48px chip and its 4px of space); a chip whose lines wrap grows it. */
const HEAD_PX = 28;
const ROW_PX = 52;
/** The strip's height before it is measured (a server render): the heads and three rounds. In a browser it is measured
 *  before paint to hold the heads and the three rounds as they draw, plus any classic scrollbar under them. */
export const STRIP_PX = HEAD_PX + 3 * ROW_PX;
/** The phone's strip before it is measured: a 24px line of names and three 54px rounds (a 50px chip and its space). */
const PHONE_HEAD_PX = 24;
const PHONE_ROW_PX = 54;
export const STRIP_PHONE_PX = PHONE_HEAD_PX + 3 * PHONE_ROW_PX;

/** The face the strip's widths are measured in (textMeasurer); the strip measures again once it has loaded. */
const STRIP_FONT = "700 12.5px Inter";
/** Measures before paint in a browser; a server render (the tests) has no layout to measure. */
const useFitEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** In-room pick trades on the strip (the Draft Board's Trade action): whether the viewer can offer an open pick, and what
 *  a tap on it does. Keep it stable between picks (the strip is memoized). */
export interface StripPickTrade {
  canTrade: (overall: number) => boolean;
  onTrade: (overall: number) => void;
}

/** A team name in the heads wraps (two lines, or more for a very long one); a single long word breaks as the last resort. */
const HEAD = "sticky top-0 z-[2] h-[28px] border-l border-white/60 px-2 text-left text-[12px] font-semibold leading-[1.15] [overflow-wrap:anywhere] dark:border-border";
/** The trade mark on a tradeable chip, as on the Draft Board. */
const TRADE_MARK = "h-3 w-3 shrink-0 opacity-70";

interface ChipProps {
  c: BoardCell;
  nowLabel: string;
  clockLeft?: ReactNode;
  sport: "baseball" | "football";
  flip: boolean;
  onOpen?: (playerId: string) => void;
  /** This open pick can be offered: the chip is a button that starts the trade. */
  onTrade?: (overall: number) => void;
}

/** A tradeable chip's button: the whole chip, as the Draft Board's cell, read out as "Trade pick 3.04". */
function tradeButton(c: BoardCell, onTrade: (overall: number) => void, cls: string, style: CSSProperties | undefined, body: ReactNode, phone: boolean) {
  return (
    <button type="button" onClick={() => onTrade(c.overall)} aria-label={`Trade pick ${c.pick}`} title={c.title ? `${c.title}. Trade this pick` : "Trade this pick"}
      data-no-touch-target={phone ? "" : undefined} style={style}
      className={`${cls} hover:brightness-[.97] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary`}
      data-testid={`strip-chip-${c.overall}`} data-trade="true">{body}</button>
  );
}

function Chip({ c, nowLabel, clockLeft, sport, flip, onOpen, onTrade }: ChipProps) {
  const look = chipLookOf(c, "position", sport);
  const p = c.player;
  const body = (
    // The small top line and the pick line keep their corners on every chip in a row, however many lines the name
    // between them wraps to; the name grows into the space.
    <span className="flex h-full min-h-[48px] flex-col gap-[2px] px-2 py-[5px] text-left">
      {/* The first name, small, over the last; on an open pick traded away the same small
          line says who holds it, wrapping when it is long. The line holds its height on an open pick.
          */}
      <span className={`block min-h-[10px] text-[10px] leading-[1.1] ${p ? "whitespace-nowrap" : "[overflow-wrap:anywhere]"} ${look.meta}`} data-testid={`strip-first-${c.overall}`}>{p ? p.first : c.holder ? holderLine(c) : c.note ?? ""}</span>
      {/* One line: the column is as wide as the board's longest last name (stripLeastColPx). */}
      <span className={`block min-h-[14px] flex-1 ${c.holder ? "[overflow-wrap:anywhere]" : "whitespace-nowrap"} text-[12.5px] font-bold leading-[1.1] ${look.name}`} data-testid={`strip-name-${c.overall}`}>{cellName(c, nowLabel)}</span>
      <span className={`flex flex-wrap items-center justify-between gap-x-1 text-[10.5px] leading-[1.2] ${look.meta}`}>
        <span className="flex min-w-0 items-center gap-1">
          {p ? <><span className="font-semibold">{p.pos}</span>{p.team && <TeamBadge team={p.team} sport={sport} />}</> : c.kind === "clock" && clockLeft ? clockLeft : null}
        </span>
        {/* A keeper's pick line says so: "3.04 · Kept"; with no room beside the position it drops under it, still right. */}
        <span className={`ml-auto flex flex-none items-center gap-1 whitespace-nowrap font-semibold tabular-nums ${look.pick}`} data-testid={`strip-pick-${c.overall}`}>
          {pickLine(c.pick, p, c.overall)}{onTrade && <ArrowLeftRight className={TRADE_MARK} aria-hidden data-testid={`strip-trade-mark-${c.overall}`} />}
        </span>
      </span>
    </span>
  );
  const cls = `block h-full w-full rounded-md ${look.cls}${flip ? " fr-pick-flip" : ""}`;
  if (p && onOpen) {
    return <button type="button" aria-haspopup="dialog" aria-label={`${[p.first, p.last].filter(Boolean).join(" ")}, ${c.pick}`} onClick={() => onOpen(p.id)} style={look.style} className={`${cls} hover:brightness-[.97] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary`} data-testid={`strip-chip-${c.overall}`}>{body}</button>;
  }
  if (onTrade) return tradeButton(c, onTrade, cls, look.style, body, false);
  return <span style={look.style} className={cls} data-testid={`strip-chip-${c.overall}`}>{body}</span>;
}

/** "G. Crochet": the app's short name on a phone chip. One word (or no first name) is all last name, and so is a name
 *  the initial would push past the chip ("Crow-Armstrong"): a name is never cut, and a last name too long for the chip
 *  wraps (at its hyphen first). */
const SHORT_NAME_CHARS = 13;
const shortBoardName = (first: string, last: string) => (first && first.length + last.length > 0 && `${first[0]}. ${last}`.length <= SHORT_NAME_CHARS ? `${first[0]}. ${last}` : last);
/** A phone chip's lines wrap rather than run into the next chip: at a space or hyphen, and inside a word as the last resort. */
const WRAP = "[overflow-wrap:anywhere]";

/** The phone's chip, as the app draws it: the pick, the player, then his club and position. */
function PhoneChip({ c, nowLabel, clockLeft, sport, flip, onOpen, onTrade }: ChipProps) {
  const look = chipLookOf(c, "position", sport);
  const p = c.player;
  const clock = c.kind === "clock";
  const name = p ? shortBoardName(p.first, p.last) : clock ? nowLabel : c.kind === "passed" ? "Passed" : c.holder ? c.holder.name : "";
  // An open pick traded away says who holds it where a player's club would be; one on the clock says it under its time.
  // A player's line is his position and his club's colored pill, as the desktop chip's.
  const under: ReactNode = p ? <span className="flex items-center gap-1"><span className="font-semibold">{p.pos}</span>{p.team && <TeamBadge team={p.team} sport={sport} />}</span> : clock ? (c.mine ? "Your Pick" : clockLeft ?? null) : c.holder ? holderLine(c) : c.note;
  const holder = clock && !p ? c.note : null;
  // Your column wears the green ring on every chip, made or open, as the app's does (an open one of yours without the
  // gray edge, which would cover it).
  const ring = c.mine ? " ring-2 ring-inset ring-[#2D7A22] dark:ring-primary" : "";
  const fill = p || c.tint ? look.cls : clock ? "bg-[#E3F0DD] dark:bg-primary/15" : c.mine ? "bg-white dark:bg-card" : "bg-white ring-1 ring-inset ring-[#E2E6EA] dark:bg-card dark:ring-border";
  const lineInk = clock ? "text-[#1F5C17] dark:text-primary" : look.meta || "opacity-80";
  const body = (
    <span className="flex h-full min-h-[50px] flex-col gap-px px-1.5 py-[5px] text-left">
      <span className={`flex items-center justify-between gap-1 text-[10.5px] leading-[1.15] tabular-nums ${p ? look.meta || "opacity-80" : "text-[#5B6475] dark:text-muted-foreground"}`} data-testid={`strip-pick-${c.overall}`}>
        <span>{pickLine(c.pick, p, c.overall)}</span>{onTrade && <ArrowLeftRight className={TRADE_MARK} aria-hidden data-testid={`strip-trade-mark-${c.overall}`} />}
      </span>
      <span className={`block min-h-[14px] flex-1 text-[12px] font-bold leading-[1.15] ${WRAP} ${clock ? "text-[#1F5C17] dark:text-primary" : look.name}`} data-testid={`strip-name-${c.overall}`}>{name}</span>
      <span className={`block min-h-[12px] text-[10.5px] leading-[1.15] ${WRAP} ${lineInk}`} data-testid={`strip-under-${c.overall}`}>{under}</span>
      {holder && <span className={`block text-[10.5px] leading-[1.15] ${WRAP} ${lineInk}`} data-testid={`strip-holder-${c.overall}`}>{holder}</span>}
    </span>
  );
  const cls = `block h-full w-full rounded-lg ${fill}${ring}${flip ? " fr-pick-flip" : ""}`;
  if (p && onOpen) {
    return <button type="button" data-no-touch-target="" aria-haspopup="dialog" aria-label={`${[p.first, p.last].filter(Boolean).join(" ")}, ${c.pick}`} onClick={() => onOpen(p.id)} style={look.style} className={cls} data-testid={`strip-chip-${c.overall}`}>{body}</button>;
  }
  // A tradeable chip is at least 50px tall, past the phone's 44px target.
  if (onTrade) return tradeButton(c, onTrade, cls, undefined, body, true);
  return <span style={p || c.tint ? look.style : undefined} className={cls} data-testid={`strip-chip-${c.overall}`}>{body}</span>;
}

/**
 * One round's row. Memoized: a pick or a room update draws again only the rounds it changed (30 teams by 50 rounds is
 * 1,500 chips), so every prop must hold still while the round does. `nowLabel` and `clockLeft` are read only by the chip
 * on the clock. `isolate` lets the browser keep each row's painting, so a clock tick paints one row and not all 50.
 */
const StripRow = memo(function StripRow({ r, phone, nowLabel, clockLeft, sport, flipOverall, onOpen, onTrade }: {
  r: StripRound;
  phone: boolean;
  nowLabel: string;
  clockLeft?: ReactNode;
  sport: ChipProps["sport"];
  flipOverall: number | null;
  onOpen?: (playerId: string) => void;
  onTrade: (overall: number) => void;
}) {
  const DrawnChip = phone ? PhoneChip : Chip;
  return (
    <tr className="isolate" style={{ height: phone ? PHONE_ROW_PX : ROW_PX }}>
      {/* The 2px of shadow above keeps this row's green ring from showing over the round above as it scrolls under. */}
      {!phone && <td className="sticky left-0 z-[1] bg-[#EEF1F5] text-center font-display text-[18px] leading-none text-[#16264A] shadow-[0_-2px_0_#EEF1F5] dark:bg-background dark:text-foreground dark:shadow-[0_-2px_0_hsl(var(--background))]">{r.round}</td>}
      {r.cells.map((c, i) => (
        <td key={c.overall} title={phone ? undefined : c.title ?? undefined} data-kind={c.kind} className={`h-px p-[2px] align-top ${snapCell(i)}`} data-testid={`strip-cell-${c.overall}`}>
          <DrawnChip c={c} nowLabel={nowLabel} clockLeft={clockLeft} sport={sport} flip={flipOverall === c.overall && !!c.player} onOpen={onOpen} onTrade={r.trades.includes(c.overall) ? onTrade : undefined} />
        </td>
      ))}
    </tr>
  );
});

export const BoardStrip = memo(function BoardStrip({ state, flipOverall, nowLabel, clockLeft, onOpenPlayer, pickTrade = null, phone = false, autoSeats, targets = null }: {
  state: DraftState;
  /** Seats on Auto-Draft: a green loop beside the head's name. */
  autoSeats?: ReadonlySet<number>;
  /** The pick that just landed (its chip flips in). */
  flipOverall: number | null;
  /** The on-the-clock chip's line: "On the Clock" ("Up First" before the start, "Paused" while paused). */
  nowLabel: string;
  /** The on-the-clock chip's time left, ticking; absent while no clock runs. */
  clockLeft?: ReactNode;
  /** A made pick opens that player's card; keep it stable (the strip is memoized). */
  onOpenPlayer?: (playerId: string) => void;
  /** An open pick the viewer can offer starts a trade; null for none. Keep it stable (the strip is memoized). */
  pickTrade?: StripPickTrade | null;
  /** The app's strip (see the file's note). */
  phone?: boolean;
  /** The Mock Draft Machine's plan at your picks (leagueBoardView). */
  targets?: BoardTargets | null;
}) {
  const view = useMemo(() => leagueBoardView(state, null, targets), [state, targets]);
  const sport = state.config.sport ?? "baseball";
  const box = useRef<HTMLDivElement | null>(null);
  const table = useRef<HTMLTableElement | null>(null);
  const [stripPx, setStripPx] = useState(0);
  useFitEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setStripPx(el.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The table's height: a chip or a head that wraps (or a font that arrives late) changes it, and the strip refits.
  const [tablePx, setTablePx] = useState(0);
  useFitEffect(() => {
    const t = table.current;
    if (!t || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setTablePx(t.offsetHeight));
    ro.observe(t);
    return () => ro.disconnect();
  }, []);
  const measure = useMemo(() => textMeasurer(), []);
  // The widths are measured in Inter; a strip drawn before the font arrives measured the fallback face (narrower) and
  // kept those widths until the next pick, so a long name or "9.04 (100)" dropped a line. Measure again once it is in.
  const [fontsIn, setFontsIn] = useState(() => typeof document === "undefined" || !document.fonts || document.fonts.check(STRIP_FONT));
  useEffect(() => {
    if (fontsIn) return;
    let live = true;
    void document.fonts.load(STRIP_FONT).then(() => { if (live) setFontsIn(true); }, () => {});
    return () => { live = false; };
  }, [fontsIn]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- fontsIn is the cue to measure again once Inter has loaded.
  const least = useMemo(() => (phone ? STRIP_PHONE_COL_PX : stripLeastColPx(view, measure, nowLabel)), [phone, view, measure, nowLabel, fontsIn]);
  // A phone shows a sliver of the next team on purpose (the app does), so its columns keep their one width.
  const colPx = phone ? STRIP_PHONE_COL_PX : stripColumnPx(stripPx, view.heads.length, least);
  const tableStyle: CSSProperties = phone ? { width: view.heads.length * colPx } : stripPx > 0 ? { width: RD_PX + view.heads.length * colPx } : { minWidth: RD_PX + view.heads.length * least };
  // The head marked on the clock is the column the chip on the clock sits in (a traded pick's slot, not its holder's).
  const onClockColumn = useMemo(() => {
    for (const r of view.rounds) {
      const i = r.cells.findIndex((c) => c.kind === "clock");
      if (i >= 0) return view.heads[i]?.team ?? null;
    }
    return null;
  }, [view]);
  // The strip's height, measured: the heads and the three rounds it shows as they draw (a wrapped name makes a round
  // taller), plus whatever the box spends under them (a classic horizontal scrollbar; an overlay one spends nothing).
  const [fitPx, setFitPx] = useState<number | null>(null);
  // Keep the pick on the clock in view. Desktop: its round the bottom row, its team's column in the middle. Phone: its
  // round the middle row, the round to come under it. A finished draft rests on its last round. Every offset is read
  // from the rows as drawn, so a taller round never throws the scroll off.
  useFitEffect(() => {
    const el = box.current;
    const t = table.current;
    if (!el || !t) return;
    const rows = Array.from(t.tBodies[0]?.rows ?? []);
    const head = t.tHead?.offsetHeight ?? 0;
    const clockRow = rows.findIndex((r) => r.querySelector('td[data-kind="clock"]'));
    const { first, count } = stripRounds(rows.length, clockRow, phone);
    const shown = rows.slice(first, first + count).reduce((sum, r) => sum + r.offsetHeight, 0);
    el.style.scrollPaddingTop = `${head}px`;
    el.style.scrollPaddingLeft = phone ? "0px" : `${RD_PX}px`;
    const height = head + shown + (el.offsetHeight - el.clientHeight);
    if (height !== fitPx) { setFitPx(height); return; }
    const top = rows[first] ? rows[first].offsetTop - head : 0;
    const now = clockRow >= 0 ? rows[clockRow].querySelector<HTMLElement>('td[data-kind="clock"]') : null;
    let left = el.scrollLeft;
    if (now) {
      // Sideways, the desktop strip rests on a column's edge (the columns tile it: stripColumnPx); the phone centers the pick.
      const mid = now.offsetLeft - (el.clientWidth - now.offsetWidth) / 2;
      left = phone ? mid : Math.round(mid / colPx) * colPx;
    }
    el.scrollTo({ top: Math.max(0, top), left: Math.max(0, left) });
  }, [state.picks.length, state.complete, colPx, phone, fitPx, tablePx]);
  // A wheel or trackpad scroll moves exactly one round. Chrome's snapping alone lets a wheel turn pass a round, so the strip takes the wheel itself: one round per
  // gesture (a run of wheel events with no 200ms gap is one gesture, so a trackpad's glide does not run on). At the
  // first or last round the wheel goes back to the page. Sideways stays native, on the cells' snap points.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let lastEvent = -Infinity;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const t = table.current;
      if (!t) return;
      const down = e.deltaY > 0;
      const max = el.scrollHeight - el.clientHeight;
      if (down ? el.scrollTop >= max - 1 : el.scrollTop <= 1) return;
      e.preventDefault();
      const now = performance.now();
      const sameGesture = now - lastEvent < 200;
      lastEvent = now;
      if (sameGesture) return;
      const head = t.tHead?.offsetHeight ?? 0;
      const tops = Array.from(t.tBodies[0]?.rows ?? []).map((r) => r.offsetTop - head);
      const at = el.scrollTop;
      const next = down ? tops.find((y) => y > at + 1) : [...tops].reverse().find((y) => y < at - 1);
      el.scrollTo({ top: Math.min(max, Math.max(0, next ?? (down ? max : 0))), behavior: "smooth" });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [phone]);

  const drawnRounds = useRef<StripRound[]>([]);
  const rounds = useMemo(() => stripRoundsOf(drawnRounds.current, view, pickTrade?.canTrade ?? null), [view, pickTrade]);
  // The room hands in new handlers with every pick; the rows keep these, which call the latest.
  const handlers = useRef({ onOpenPlayer, pickTrade });
  useFitEffect(() => {
    drawnRounds.current = rounds;
    handlers.current = { onOpenPlayer, pickTrade };
  });
  const openLatest = useCallback((playerId: string) => handlers.current.onOpenPlayer?.(playerId), []);
  const tradeLatest = useCallback((overall: number) => handlers.current.pickTrade?.onTrade(overall), []);
  const roundRows = rounds.map((r) => {
    const onClock = r.cells.some((c) => c.kind === "clock");
    return (
      <StripRow key={r.round} r={r} phone={phone} sport={sport} nowLabel={onClock ? nowLabel : ""} clockLeft={onClock ? clockLeft : undefined}
        flipOverall={r.cells.some((c) => c.overall === flipOverall) ? flipOverall : null} onOpen={onOpenPlayer ? openLatest : undefined} onTrade={tradeLatest} />
    );
  });

  if (phone) {
    return (
      <div className="-mx-4 bg-[#F1F4F8] pb-1 dark:bg-background">
        <div ref={box} role="region" aria-label="Draft board, the latest rounds" tabIndex={0} style={{ height: fitPx ?? STRIP_PHONE_PX }}
          className={`isolate overflow-auto ${SNAP_BOX}`} data-testid="board-strip">
          <table ref={table} className="table-fixed border-separate border-spacing-0" style={tableStyle}>
            <thead>
              <tr>
                {view.heads.map((h) => (
                  <th key={h.team} scope="col" data-testid={`strip-head-${h.team}`} data-on-clock={h.team === onClockColumn ? "true" : undefined}
                    className={`sticky top-0 z-[2] h-[24px] bg-[#F1F4F8] px-2 pb-1 pt-1 text-left align-bottom text-[11px] leading-[1.15] ${WRAP} dark:bg-background ${h.mine ? "font-bold text-[#1F5C17] dark:text-primary" : "font-semibold text-[#5B6475] dark:text-muted-foreground"}`}>
                    {autoSeats?.has(h.team) ? <span className="flex items-center gap-1"><span className="min-w-0">{h.mine ? "You" : h.name}</span><span className="flex flex-none" data-testid={`strip-auto-${h.team}`}><AutoDraftMark size={13} /></span></span> : h.mine ? "You" : h.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>{roundRows}</tbody>
          </table>
        </div>
      </div>
    );
  }

  // The 8px under the bottom row is the frame's,
  // outside the scroller, so it is always empty and never shows a sliver of the next round.
  return (
    <div className="flex-none border-b border-[#D5DBE5] bg-[#EEF1F5] pb-2 dark:border-border dark:bg-background">
      <div ref={box} role="region" aria-label="Draft board, the latest rounds" tabIndex={0} style={{ height: fitPx ?? STRIP_PX }}
        className={`isolate overflow-auto ${SNAP_BOX}`} data-testid="board-strip">
        <table ref={table} className={`${stripPx > 0 ? "" : "w-full "}table-fixed border-separate border-spacing-0`} style={tableStyle}>
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-[3] h-[28px] bg-[#DDE3EB] text-[11px] font-semibold text-[#5B6475] dark:bg-card dark:text-muted-foreground" style={{ width: RD_PX }}>Rd</th>
              {view.heads.map((h) => (
                <th key={h.team} scope="col" data-testid={`strip-head-${h.team}`} data-on-clock={h.team === onClockColumn ? "true" : undefined}
                  className={`${HEAD} ${h.mine ? "bg-primary text-primary-foreground" : "bg-[#DDE3EB] text-[#16264A] dark:bg-card dark:text-foreground"}${h.team === onClockColumn ? " shadow-[inset_0_-3px_0_#2D7A22] dark:shadow-[inset_0_-3px_0_hsl(var(--primary))]" : ""}`}>
                  {autoSeats?.has(h.team) ? <span className="flex items-center gap-1.5"><span className="min-w-0">{h.name}</span><span className="flex flex-none" data-testid={`strip-auto-${h.team}`}><AutoDraftMark size={15} onDark={h.mine} /></span></span> : h.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{roundRows}</tbody>
        </table>
      </div>
    </div>
  );
});
