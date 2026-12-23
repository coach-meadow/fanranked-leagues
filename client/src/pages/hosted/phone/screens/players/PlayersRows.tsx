/**
 * The Players tab's rows in the hosted phone look: B1b, "Two-Line Scroll". Line 1 is the
 * player, the whole width: the green name, under it the club, positions, the salary chip and the next game, with the
 * watch star and the + at the right end (the + over the $ column; offseason, no +, and the star takes its place). Line
 * 2 is the stat line, the whole width: the rank pinned on the left, the value pinned on the right (Pickup Surplus under
 * it), and between them the lead cell and every category the league scores, scrolling sideways. One head row at the top
 * scrolls with every row (one scroller for all of them) and every head sorts; a category the team needs has a green
 * head where it sits. Over the head, the category count with its (i), and Swipe Sideways or All in View.
 *
 * Display only: the screen hands over every word and number (the board's reads, the shared helpers).
 */
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useScrollEdges } from "@/hooks/use-scroll-edges";
import { InfoTap } from "../../primitives/InfoTap";
import { HostedIcon } from "../../icons";
import { playersGrid } from "./playersGrid";
import { clsx as cx } from "clsx";

export interface RowHead { key: string; label: string; need?: boolean; /** The head's least width in px, when its label is long. */ minW?: number }
export interface RowValue { rank: number | null; text: string; pickup?: { cell: string; tone: "pos" | "neg" | string } | null }

export interface PlayersRowsProps<P> {
  rows: P[];
  rowKey: (p: P) => string;
  /** "Hitting" or "Pitching": the hint line's count. */
  side: string;
  /** The heads in order: the lead cell (H/AB, IP or Lvl), then the categories. */
  lead: RowHead;
  cats: RowHead[];
  value: RowHead;
  rank: RowHead;
  /** The head the list is sorted on, and its direction; none while the board's own order holds. */
  sort: { key: string; dir: 1 | -1 } | null;
  onSort: (key: string) => void;
  headsInfo: { title: string; text: string };
  /** Whether line 1 holds the + (offseason and leagues with no adds: the star alone). */
  addCol: boolean;
  /** Line 1's name and meta, its star, its +; line 2's cells. */
  name: (p: P) => ReactNode;
  meta: (p: P) => ReactNode;
  star: (p: P) => ReactNode;
  add: (p: P) => ReactNode;
  /** No line 2 (a search hit from the other side). */
  noLine: (p: P) => boolean;
  dim?: (p: P) => boolean;
  leadCell: (p: P) => ReactNode;
  cell: (p: P, key: string) => string;
  valueOf: (p: P) => RowValue;
  /** Where the line sits sideways, kept by the screen so a new page or filter holds it. */
  scrollX: { current: number };
  busy?: boolean;
  listRef?: (el: HTMLDivElement | null) => void;
}

const blank = (v: unknown) => v === "-" || v === "-/-";

export function PlayersRows<P>(r: PlayersRowsProps<P>) {
  const [edgeRef, edges] = useScrollEdges<HTMLDivElement>();
  const box = useRef<HTMLDivElement | null>(null);
  const setBox = (el: HTMLDivElement | null) => { box.current = el; edgeRef(el); r.listRef?.(el); };
  // The sideways place holds across redraws and when the list comes back (a new tab, page or filter).
  useLayoutEffect(() => { if (box.current && box.current.scrollLeft !== r.scrollX.current) box.current.scrollLeft = r.scrollX.current; });
  const grid = playersGrid(r.cats.map((c) => c.key), Object.fromEntries(r.cats.filter((c) => c.minW != null).map((c) => [c.key, c.minW!])));
  const arrow = (key: string) => (r.sort?.key === key ? <i className="ar" aria-hidden>{r.sort.dir === 1 ? "▲" : "▼"}</i> : null);
  const head = (h: RowHead, cls?: string) => (
    <button key={h.key} type="button" className={cx(cls, h.need && "need")} onClick={() => r.onSort(h.key)} aria-label={`Sort by ${h.label}`}>{h.label}{arrow(h.key)}</button>
  );
  return (
    <>
      <div className={cx("b1hint", !edges.over && "fits")}>
        <span className="b2hn">{r.cats.length} {r.side} {r.cats.length === 1 ? "Category" : "Categories"}<InfoTap title={r.headsInfo.title} text={r.headsInfo.text} /></span>
        <span className="b1sw">Swipe Sideways<HostedIcon name="chev" size="xs" /></span>
        <span className="b1all">All in View</span>
      </div>
      <div ref={setBox} className={cx("b1t b2t", !edges.left && "s0", !edges.right && "s1")} onScroll={(e) => { r.scrollX.current = e.currentTarget.scrollLeft; }} aria-busy={r.busy || undefined}>
        <div className="dgh b1row b2hd" style={{ gridTemplateColumns: grid }}>
          <span className="b1L">{head(r.rank, "b1k")}</span>
          {head(r.lead)}
          {r.cats.map((c) => head(c))}
          <span className="b1R">{head(r.value, "b1v")}</span>
        </div>
        {r.rows.map((p) => {
          const v = r.valueOf(p);
          return (
            <div key={r.rowKey(p)} className={cx("b2r", r.dim?.(p) && "out")}>
              <div className={cx("b2l1", !r.addCol && "noadd")}>
                <span className="fmain"><span className="fn">{r.name(p)}</span><span className="fm">{r.meta(p)}</span></span>
                {r.star(p)}
                {r.addCol && r.add(p)}
              </div>
              {!r.noLine(p) && (
                <div className="b1row b2l2" style={{ gridTemplateColumns: grid }}>
                  <span className="b1L"><b className="b1k">{v.rank ?? "-"}</b></span>
                  {(() => { const l = r.leadCell(p); return <span className={cx("dcl", blank(l) && "z")}>{l}</span>; })()}
                  {r.cats.map((c) => { const x = r.cell(p, c.key); return <span key={c.key} className={cx("dcl", blank(x) && "z")}>{x}</span>; })}
                  <span className="b1R"><b className="b1v">{v.text}{v.pickup && <i className={cx("b1pk", v.pickup.tone === "neg" ? "dn" : "up")}>{v.pickup.cell}</i>}</b></span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
