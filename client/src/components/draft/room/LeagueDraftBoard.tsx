/**
 * The league draft room's Draft Board:
 * teams across under the navy band (yours in green), rounds down in Bebas, and each pick as its number, the first name
 * over the last in bold, and the position with the player's club as the site's team pill in that club's colors.
 *
 * The toolbar: Highlight (every team, yours or one team; the rest fade back), Cell Color (Plain, Position or Club
 * Colors; Position by default, remembered on the device) and Fit to Screen (desktop: every column inside the card
 * instead of a sideways scroll). Display only: every cell comes worked out (leagueBoardView.ts).
 *
 * In-room pick trades (draft room overhaul #12, Nov 2 2026): when the page hands in `trade`, each open pick the viewer
 * can offer is a button the size of its cell (a phone's tap target and then some), marked with the trade arrows by its
 * pick number, and a line under the toolbar says so. A tap opens the page's trade table on that pick.
 *
 * The player card (roadmap #13): when the page hands in `onOpenPlayer`, a made pick's cell opens that player's card
 * (room/RoomPlayerCard.tsx). Made picks are never tradeable, so the two never share a cell.
 *
 * The TV board (roadmap #7): a full-season league's TV board draws the earlier cells (lookOf, CellBody) at big-screen
 * size from the TV's own layout (leagueBoardView.ts tvBoardView), with none of the toolbar.
 *
 * Soft chips: the room's cells are chips with a little space
 * between them, every one the same size, in three lines: the last name, then the position and club, then the pick with
 * the overall pick in parentheses ("1.03 (3)"). The cell's color is a soft wash with a faint edge (chipLookOf); your
 * picks wear a green ring; open picks are a light gray. The TV board keeps its own cells.
 *
 * Fit to Screen never breaks a name in the middle of a word: the chips' type and padding shrink with the
 * columns (boardFitScale), down to a floor a name still reads at; a league with more teams than the card holds at that
 * floor scrolls sideways there.
 */
import { franchiseSoftColors } from "@shared/hosted/franchiseColors";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeftRight, Maximize } from "lucide-react";
import { Card } from "@/components/ui/card";
import { TeamBadge } from "@/components/ui/team-badge";
import { POS_TINT, PosTintChip, posTintClass } from "@/components/draft/PosChip";
import { ROW_HL_BAR } from "@/components/leagues/look/kit";
import { getTeamColors } from "@/lib/team-colors";
import { ButtonGroup, FilterMenu, SET_CLS, btnBase } from "@/pages/hosted/fun/PlayersToolbar";
import { textMeasurer } from "@/lib/textWidth";
import { THIN_SCROLL } from "./roomScroll";
import type { DraftState } from "@shared/mockDraft/types";
import {
  BOARD_COLORS, BOARD_FIT_FLOOR, BOARD_LAYOUTS, boardColumnPx, boardFitScale, highlightOptions, finishedBoardView, leagueBoardView, leagueRosterView, litUnder, pickLine, readBoardColor, readBoardFit, saveBoardColor, saveBoardFit,
  type BoardCell, type BoardColor, type BoardHighlight, type BoardLayout,
  type BoardTargets,
} from "./leagueBoardView";

export interface LeagueDraftBoardProps {
  state: DraftState;
  /** The pick that just landed (its cell flips in). */
  flipOverall: number | null;
  phone: boolean;
  /** The on-the-clock cell's line: "On the Clock" ("Up First" before the start, "Paused" while paused). */
  nowLabel?: string;
  /** The on-the-clock cell's time left ("1:01 left"), ticking; absent while no clock runs. */
  clockLeft?: ReactNode;
  /** In-room pick trades: the open picks the viewer can offer, and what a tap on one does. Absent: no cell is a button. */
  trade?: BoardTrade | null;
  /** A made pick's cell opens that player's card (room/RoomPlayerCard.tsx); absent, made cells are plain. Keep it stable
   *  (the board is memoized). */
  onOpenPlayer?: (playerId: string) => void;
  /** Keeper and Dynasty Values, Phase 3: the overall picks whose keeper moved past a traded or shared round
   *  and what their cells say ("Moved Up"), from GET /drafts/:id/keepers. Keep it stable (the board is memoized).
   */
  keeperMoves?: { picks: ReadonlySet<number>; label: string } | null;
  /** Fit to Screen for a device that has not chosen (the room's full-width board). */
  fitFirst?: boolean;
  /** The Mock Draft Machine's plan at your picks. Keep it stable (the board is memoized). */
  targets?: BoardTargets | null;
  /** A finished draft read back (League History): empty rounds left out, no open picks. */
  finished?: boolean;
}

/** The board's Trade action (draft room overhaul #12): the overall picks the server's pick rows let the viewer offer
 *  (canTradePick), and the page's handler, which opens the trade table on the pick. Keep both stable between picks. */
export interface BoardTrade {
  picks: ReadonlySet<number>;
  onTrade: (overall: number) => void;
}

const INK = "text-[#1A2233] dark:text-foreground";
const NAVY = "text-[#16264A] dark:text-foreground";
const SUB = "text-[#5B6475] dark:text-muted-foreground";
const FAINT = "text-[#8A93A3] dark:text-muted-foreground/80";
const GREEN = "text-[#1F5C17] dark:text-primary";
const CLOCK_RING = "shadow-[inset_0_0_0_2px_hsl(var(--primary))]";
/** An open pick of yours: a lighter green bar than a made one. */
const OPEN_MINE_BAR = "shadow-[inset_3px_0_0_#9BCB8A]";
const COLORS = [...BOARD_COLORS];
/** A keeper a traded pick moved: a 2px green ring inside his cell, over its tint. */
const MOVED_RING = "outline outline-2 -outline-offset-2 outline-[#498A28] dark:outline-primary";
/** Measures before paint in a browser; a server render (the tests) has no layout to measure. */
const useFitEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
/** The round column (w-10), and Roster View's seat column (w-14). */
const RD_COL_PX = 40;
const RD_COL_ROSTER_PX = 56;
/** The trade arrows: the board's faint ink, navy while the cell is hovered or focused. */
const TRADE_MARK = "text-[#8A93A3] group-hover:text-[#16264A] group-focus-visible:text-[#16264A] dark:text-muted-foreground dark:group-hover:text-foreground dark:group-focus-visible:text-foreground";
/** A tradeable cell's button: the whole cell, a light navy wash on hover, the site's focus ring inside the cell. */
const TRADE_BTN = "group block w-full text-left hover:bg-[#16264A]/[.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#16264A] dark:hover:bg-white/[.06] dark:focus-visible:ring-foreground";

/** How one cell looks: its fill and the colors of its lines. A made pick's lines take the cell's ink unless named.
 *  Shared with the TV board (pages/hosted/DraftTvBoard.tsx), which draws a full-season league's board in this look. */
export interface CellLook { cls: string; style?: CSSProperties; pick: string; name: string; meta: string }

/** An open pick in its holder's soft color, as the Draft Picks board draws it. */
function holderLook(c: BoardCell): CellLook | null {
  if (c.kind !== "open" || c.mine || !c.tint) return null;
  const sc = franchiseSoftColors(c.tint);
  return { cls: "", style: { backgroundColor: sc.bg, color: sc.fg, boxShadow: `inset 0 0 0 1px ${sc.line}` }, pick: "opacity-80", name: "", meta: "opacity-90" };
}

export function lookOf(c: BoardCell, color: BoardColor, sport: "baseball" | "football"): CellLook {
  const held = holderLook(c);
  if (held) return held;
  if (c.kind === "made" && c.player) {
    const bar = c.mine ? ` ${ROW_HL_BAR}` : "";
    if (color === "position") return { cls: `${posTintClass(c.player.pos)}${bar}`, pick: "", name: INK, meta: "" };
    if (color === "club" && c.player.team) {
      const club = getTeamColors(c.player.team, sport);
      return { cls: bar.trim(), style: { backgroundColor: club.bg, color: club.text }, pick: "opacity-80", name: "", meta: "opacity-90" };
    }
    return { cls: `${c.mine ? "bg-[#F3F9F0] dark:bg-primary/10" : "bg-background"}${bar}`, pick: SUB, name: INK, meta: SUB };
  }
  if (c.kind === "clock") return { cls: `bg-background ${CLOCK_RING}`, pick: "text-primary", name: NAVY, meta: SUB };
  if (c.kind === "next" && c.mine) return { cls: `bg-[#E8F3E3] dark:bg-primary/15 ${ROW_HL_BAR}`, pick: GREEN, name: GREEN, meta: GREEN };
  if (c.kind === "next") return { cls: "bg-background", pick: FAINT, name: NAVY, meta: SUB };
  if ((c.kind === "open" || c.kind === "seat") && c.mine) return { cls: `bg-[#F7FBF5] dark:bg-primary/5 ${OPEN_MINE_BAR}`, pick: FAINT, name: GREEN, meta: SUB };
  return { cls: "bg-background", pick: FAINT, name: FAINT, meta: SUB };
}

/**
 * A cell's type at big-screen size (the TV board, by its fit): each line's font size and the cell's padding in stage
 * px. `dense` puts the position and club on the pick line so a short row holds both name lines; `via` adds who made a
 * traded pick under it (the room has the cell's hover text for that, a TV has none). Absent: the room's own sizes.
 */
export interface BoardCellType { pad: number; pick: number; first: number; name: number; meta: number; dense: boolean; via: boolean }

const sized = (px: number | undefined): CSSProperties | undefined => (px == null ? undefined : { fontSize: px });

/** A chip's faint edge, and the green ring on your picks (outside the chip, inside the cell's 3px of space). */
const CHIP_EDGE = "ring-1 ring-inset ring-black/[.07] dark:ring-white/10";
const CHIP_PLAIN_EDGE = "ring-1 ring-inset ring-border";
const CHIP_MINE = "ring-2 ring-primary ring-offset-1 ring-offset-background";

/** How one of the room's chips looks (soft chips, Nov 29 2026): the same colors as lookOf, framed as a chip. */
export function chipLookOf(c: BoardCell, color: BoardColor, sport: "baseball" | "football"): CellLook {
  const held = holderLook(c);
  if (held) return held;
  if (c.kind === "made" && c.player) {
    const edge = c.mine ? CHIP_MINE : CHIP_EDGE;
    if (color === "position") return { cls: `${posTintClass(c.player.pos)} ${edge}`, pick: "", name: INK, meta: "" };
    if (color === "club" && c.player.team) {
      const club = getTeamColors(c.player.team, sport);
      return { cls: edge, style: { backgroundColor: club.bg, color: club.text }, pick: "opacity-80", name: "", meta: "opacity-90" };
    }
    return { cls: c.mine ? `bg-[#F3F9F0] dark:bg-primary/10 ${CHIP_MINE}` : `bg-background ${CHIP_PLAIN_EDGE}`, pick: SUB, name: INK, meta: SUB };
  }
  if (c.kind === "clock") return { cls: `bg-background ${CLOCK_RING}`, pick: "text-primary", name: NAVY, meta: SUB };
  if (c.kind === "next" && c.mine) return { cls: `bg-[#E8F3E3] dark:bg-primary/15 ${CHIP_MINE}`, pick: GREEN, name: GREEN, meta: GREEN };
  if (c.kind === "next") return { cls: `bg-background ${CHIP_PLAIN_EDGE}`, pick: FAINT, name: NAVY, meta: SUB };
  if ((c.kind === "open" || c.kind === "seat") && c.mine) return { cls: "bg-[#F7FBF5] dark:bg-primary/5 ring-1 ring-inset ring-[#9BCB8A]", pick: FAINT, name: GREEN, meta: SUB };
  return { cls: "bg-[#F4F6F9] dark:bg-muted/40", pick: FAINT, name: FAINT, meta: SUB };
}

/** The small line under or over a held pick's team name: its manager ("Via Spin Rate" on one traded to you, whose
 *  manager is you), with "Up Next" on the next pick. */
export function holderLine(c: BoardCell): string {
  if (!c.holder) return "";
  const who = c.mine && c.note ? c.note : c.holder.manager;
  return c.kind === "next" ? (who ? `Up Next · ${who}` : "Up Next") : who ?? "";
}

/** The word an empty cell's first line shows: the clock's label, Up Next, Your Pick, Passed; a player's last name. */
export function cellName(c: BoardCell, nowLabel: string): string {
  const p = c.player;
  return p ? p.last : c.holder ? c.holder.name : c.kind === "passed" ? "Passed" : c.kind === "clock" ? nowLabel : c.kind === "next" ? "Up Next" : c.kind === "open" && c.mine ? "Your Pick" : "";
}

/** One of the room's chips (soft chips, Nov 29 2026): three lines, each always there so every chip is the same height.
 *  The last name; the position and club (the clock's time left, or an open pick's trade line); then the pick and the
 *  overall pick, "1.03 (3)", with "Kept" for a keeper. */
function ChipBody({ c, look, color, sport, scale, nowLabel, clockLeft, trade }: { c: BoardCell; look: CellLook; color: BoardColor; sport: "baseball" | "football"; /** Fit to Screen's shrink (1: the chip's own sizes). */ scale: number; nowLabel: string; clockLeft?: ReactNode; trade: boolean }) {
  const p = c.player;
  // Every size in the chip follows the one scale, so a fitted chip is the same chip, smaller.
  const s = (px: number): CSSProperties | undefined => (scale === 1 ? undefined : { fontSize: Math.round(px * scale * 10) / 10 });
  const pill = scale === 1 ? undefined : { fontSize: Math.round(10 * scale * 10) / 10, padding: `1px ${Math.max(2, Math.round(4 * scale))}px` };
  const box: CSSProperties | undefined = scale === 1 ? undefined : { minHeight: Math.round(60 * scale), padding: `${Math.round(6 * scale)}px ${Math.round(8 * scale)}px` };
  const meta: ReactNode = p ? (
    <>
      <span className="font-semibold">{p.pos}</span>
      {p.team && (color === "club" ? <span>· {p.team}</span> : <TeamBadge team={p.team} sport={sport} size={pill} />)}
    </>
  ) : c.kind === "clock" && clockLeft ? clockLeft : c.holder ? holderLine(c) : c.note;
  const pickText = pickLine(c.pick, p, c.overall);
  const metaLine = <div className={`flex min-h-4 flex-wrap items-center gap-1 text-[11px] leading-[1.2] ${look.meta}`} style={s(11)} data-testid={`board-meta-${c.overall}`}>{meta}</div>;
  return (
    // A held pick's team name wraps inside the chip, never into the next one; its manager stays in the top corner and
    // the pick in the bottom one whatever the name's lines. A player's name stays on one line.
    <div className="flex h-full min-h-[60px] flex-col gap-[3px] px-2 py-1.5" style={box}>
      {c.holder && metaLine}
      <div className={`min-h-[15px] ${c.holder ? "flex-1 [overflow-wrap:anywhere]" : "whitespace-nowrap"} text-[13px] font-bold leading-[1.15] ${look.name}`} style={s(13)} data-testid={`board-name-${c.overall}`}>{cellName(c, nowLabel)}</div>
      {!c.holder && metaLine}
      {trade ? (
        <div className={`mt-auto flex items-center justify-between gap-1 text-[10.5px] font-semibold tabular-nums ${look.pick}`} style={s(10.5)} data-testid={`board-pick-${c.overall}`}>
          <span className="whitespace-nowrap"><span className="sr-only">Trade pick </span>{pickText}</span>
          <ArrowLeftRight className={`h-3 w-3 shrink-0 ${TRADE_MARK}`} aria-hidden data-testid={`board-trade-mark-${c.overall}`} />
        </div>
      ) : <div className={`mt-auto whitespace-nowrap text-[10.5px] font-semibold tabular-nums ${look.pick}`} style={s(10.5)} data-testid={`board-pick-${c.overall}`}>{pickText}</div>}
    </div>
  );
}

/** The TV board's cell: the pick number, the first name over the last, then the position and club (or the cell's note),
 *  at the sizes the TV hands in as `type`. The room draws ChipBody. */
export function CellBody({ c, look, color, sport, fit, nowLabel, clockLeft, trade = false, type }: { c: BoardCell; look: CellLook; color: BoardColor; sport: "baseball" | "football"; fit: boolean; nowLabel: string; clockLeft?: ReactNode; trade?: boolean; type?: BoardCellType }) {
  const wrap = fit ? "break-words" : "whitespace-nowrap";
  const p = c.player;
  const name = cellName(c, nowLabel);
  const badge = type ? { fontSize: type.meta, padding: `${Math.max(1, Math.round(type.meta / 8))}px ${Math.round(type.meta / 3)}px` } : undefined;
  const meta: ReactNode = p ? (
    <>
      <span className="font-semibold">{p.pos}</span>
      {p.team && (color === "club" ? <span>· {p.team}</span> : <TeamBadge team={p.team} sport={sport} size={badge} />)}
    </>
  ) : c.kind === "clock" && clockLeft ? clockLeft : c.note;
  const metaLine = meta ? <div className={`flex flex-wrap items-center gap-1 text-[11px] ${look.meta}`} style={sized(type?.meta)} data-testid={`board-meta-${c.overall}`}>{meta}</div> : null;
  // A keeper's pick line says so: "1.01 · Kept", or "3.01 · Kept · Moved Up" when a traded pick moved him.
  const pickText = pickLine(c.pick, p);
  const pickRow = trade ? (
    <div className={`flex items-center justify-between gap-1 text-[10.5px] font-semibold tabular-nums ${look.pick}`}>
      <span><span className="sr-only">Trade pick </span>{c.pick}</span>
      <ArrowLeftRight className={`h-3 w-3 shrink-0 ${TRADE_MARK}`} aria-hidden data-testid={`board-trade-mark-${c.overall}`} />
    </div>
  ) : <div className={`${wrap} text-[10.5px] font-semibold tabular-nums ${look.pick}`} style={sized(type?.pick)} data-testid={`board-pick-${c.overall}`}>{pickText}</div>;
  // Dense: a player's position and club ride on the pick line; a note (an open pick's trade line) keeps its own.
  const top = !!type?.dense && !!p;
  return (
    <div className="flex min-h-[64px] flex-col gap-0.5 px-[7px] pb-1.5 pt-[7px]" style={type ? { minHeight: 0, padding: type.pad } : undefined}>
      {top ? <div className="flex flex-wrap items-center justify-between gap-x-1">{pickRow}{metaLine}</div> : pickRow}
      {p?.first && <div className={`text-[11px] leading-[1.2] ${wrap}`} style={sized(type?.first)}>{p.first}</div>}
      {name && <div className={`text-[13px] font-bold leading-[1.15] ${wrap} ${look.name}`} style={sized(type?.name)} data-testid={`board-name-${c.overall}`}>{name}</div>}
      {!top && metaLine}
      {p && c.note && type?.via && <div className={`text-[11px] leading-[1.2] ${wrap} ${look.meta}`} style={sized(type.meta)} data-testid={`board-via-${c.overall}`}>{c.note}</div>}
    </div>
  );
}

/** A made pick's whole cell as one button over it (the cell draws as before under it): it opens the player's card. */
function CellOpen({ c, onOpen }: { c: BoardCell; onOpen: (playerId: string) => void }) {
  const p = c.player!;
  return (
    <button type="button" aria-haspopup="dialog" aria-label={`${[p.first, p.last].filter(Boolean).join(" ")}, ${c.pick}`} onClick={() => onOpen(p.id)}
      className="absolute inset-0 rounded-md hover:bg-secondary/5 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      data-testid={`board-open-${c.overall}`} />
  );
}

export const LeagueDraftBoard = memo(function LeagueDraftBoard({ state, flipOverall, phone, nowLabel = "On the Clock", clockLeft, trade = null, onOpenPlayer, keeperMoves = null, fitFirst = false, targets = null, finished = false }: LeagueDraftBoardProps) {
  const view = useMemo(() => {
    const v = leagueBoardView(state, keeperMoves, targets);
    return finished ? finishedBoardView(v) : v;
  }, [state, keeperMoves, targets, finished]);
  const options = useMemo(() => highlightOptions(state), [state]);
  const [highlight, setHighlight] = useState<BoardHighlight>("all");
  const [color, setColor] = useState<BoardColor>(readBoardColor);
  const [fitOn, setFit] = useState(() => readBoardFit(fitFirst));
  const [layout, setLayout] = useState<BoardLayout>("round");
  const hasRoster = (state.config.sport ?? "baseball") === "baseball" && Object.keys(state.config.slots).length > 0;
  const rosterRows = useMemo(() => (layout === "roster" && hasRoster ? leagueRosterView(state) : null), [layout, hasRoster, state]);
  const rows = rosterRows ? rosterRows.map((r) => ({ key: r.key, label: r.slot, cells: r.cells })) : view.rounds.map((r) => ({ key: String(r.round), label: String(r.round), cells: r.cells }));
  const fit = fitOn && !phone;
  const sport = state.config.sport ?? "baseball";
  const userTeams = state.config.userTeams;
  // Every team column the same width: Fit to Screen splits the card evenly; otherwise each column
  // is the board's one width (its longest line), the table at least that wide and filling a wider card evenly.
  const measure = useMemo(() => textMeasurer(), []);
  const colPx = useMemo(() => boardColumnPx(view, measure, { phone, color, nowLabel }), [view, measure, phone, color, nowLabel]);
  // Fit to Screen: the card's width decides how far the chips shrink (measured before paint, so no chip flashes full size).
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [cardPx, setCardPx] = useState(0);
  useFitEffect(() => {
    const el = scrollRef.current;
    if (!el || !fit) return;
    const read = () => setCardPx(Math.floor(el.clientWidth));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);
  const rdPx = rosterRows ? RD_COL_ROSTER_PX : RD_COL_PX;
  const scale = fit ? boardFitScale(cardPx, rdPx, view.heads.length, colPx) : 1;
  // A fitted board that fits takes the card's width as it is (a rounded-up minimum would overflow it by a few px);
  // only at the floor, where it cannot fit, does it hold its columns and scroll.
  const tableStyle: CSSProperties | undefined = !fit ? { minWidth: rdPx + view.heads.length * colPx }
    : scale > BOARD_FIT_FLOOR ? undefined : { minWidth: rdPx + view.heads.length * Math.floor(colPx * scale) };
  const pickColor = (c: BoardColor) => { setColor(c); saveBoardColor(c); };
  const toggleFit = () => setFit((on) => { saveBoardFit(!on); return !on; });

  return (
    <Card className="overflow-hidden border-secondary/80 bg-background p-0" data-testid="league-board">
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-3" data-testid="board-toolbar">
        {hasRoster && <ButtonGroup<BoardLayout> label="Board View" items={[...BOARD_LAYOUTS]} value={layout} onChange={setLayout} tall={phone} />}
        <FilterMenu<BoardHighlight> label="Highlight" value={highlight} options={options} onChange={setHighlight} isSet={highlight !== "all"} tall={phone} />
        <div className="flex-1" />
        <span className="text-[13px] text-muted-foreground">Cell Color</span>
        <ButtonGroup<BoardColor> label="Cell Color" items={COLORS} value={color} onChange={pickColor} tall={phone} />
        {!phone && (
          <button type="button" aria-pressed={fitOn} onClick={toggleFit} data-testid="board-fit"
            className={`${btnBase} font-semibold ${fitOn ? `${SET_CLS} text-foreground` : "border-border text-foreground"}`}>
            <Maximize className="h-[15px] w-[15px]" aria-hidden />Fit to Screen
          </button>
        )}
      </div>
      {color === "position" && (
        <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2.5 text-[12px] text-muted-foreground" data-testid="board-legend">
          <span className="mr-1">Positions</span>
          {Object.keys(POS_TINT).map((pos) => <PosTintChip key={pos} pos={pos} size="sm" />)}
        </div>
      )}
      {trade && trade.picks.size > 0 && (
        <div className="flex items-center gap-1.5 px-4 pb-2.5 text-[12px] text-muted-foreground" data-testid="board-trade-hint">
          <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{phone ? "Tap" : "Click"} an open pick with this mark to trade it away or trade for it.</span>
        </div>
      )}
      <div ref={scrollRef} className={`overflow-x-auto border-t border-border ${THIN_SCROLL}`}>
        <table className="w-full table-fixed border-collapse" style={tableStyle} data-col-px={fit ? undefined : colPx} data-fit-scale={fit ? scale : undefined}>
          <thead>
            <tr>
              <th className={`sticky left-0 z-[2] h-[46px] bg-secondary text-[12px] font-semibold text-secondary-foreground/75 ${rosterRows ? "w-14" : "w-10"}`}>{rosterRows ? "Seat" : "Rd"}</th>
              {view.heads.map((h) => (
                <th key={h.team} data-testid={`board-head-${h.team}`}
                  className={`h-[46px] border-l border-white/[0.12] px-1 text-center text-[12px] leading-[1.2] ${h.mine ? "bg-primary font-bold text-primary-foreground" : "bg-secondary font-semibold text-secondary-foreground"}`}>
                  {h.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className={`sticky left-0 z-[1] bg-background text-center font-display ${rosterRows ? "w-14 text-[17px]" : "w-10 text-[22px]"} ${NAVY}`}>{r.label}</td>
                {r.cells.map((c) => {
                  const look = chipLookOf(c, color, sport);
                  const lit = litUnder(highlight, userTeams, c.owner);
                  // A pick already made (or passed) is past trading, whatever the pick rows say.
                  const tradeable = !!trade && c.kind !== "made" && c.kind !== "passed" && trade.picks.has(c.overall);
                  const body = <ChipBody c={c} look={look} color={color} sport={sport} scale={scale} nowLabel={nowLabel} clockLeft={clockLeft} trade={tradeable} />;
                  // Only a made pick opens the player card, so it never shares a cell with a trade button.
                  const opens = !!onOpenPlayer && c.kind === "made" && !!c.player;
                  return (
                    <td key={c.overall} title={c.title ?? undefined} data-testid={`board-cell-${c.overall}`} data-kind={c.kind} data-lit={lit ? undefined : "false"}
                      className={`h-px p-[3px] align-top${opens ? " relative" : ""}`}>
                      <div style={look.style} data-testid={`board-chip-${c.overall}`}
                        className={`h-full rounded-md ${look.cls}${c.player?.moved ? ` ${MOVED_RING}` : ""}${flipOverall === c.overall && c.player ? " fr-pick-flip" : ""}${lit ? "" : " opacity-30"}`}>
                        {tradeable ? (
                          <button type="button" onClick={() => trade!.onTrade(c.overall)} title={c.title ? `${c.title}. Trade this pick` : "Trade this pick"}
                            className={`${TRADE_BTN} h-full rounded-md`} data-testid={`board-trade-${c.overall}`}>{body}</button>
                        ) : body}
                      </div>
                      {opens && <CellOpen c={c} onOpen={onOpenPlayer!} />}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
});
