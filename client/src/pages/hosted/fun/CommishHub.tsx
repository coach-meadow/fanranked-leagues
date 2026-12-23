/**
 * Commissioner Tools: League Settings' page above the steps. A card per
 * group, most used first, each row a tool's name, one short line and its action; one navy tag on the rows only some
 * leagues have; Danger last, in red. Which rows show, their words and where they go are shared/hosted/commishHub.ts;
 * this draws them.
 *
 * Round 2: an Inline row says Open in green with a down
 * arrow, and its tool opens right under the row, where Open turns to Close; one tool is open at a time, so opening
 * another closes this one. A Go To row says Go To in navy with an arrow and hands the row to the page (a section on its
 * step, or a League tab screen), as every row did before. Opening and closing adds no history entry, and the row pressed
 * stays where it was on screen when a tool above it closes.
 */
import { Fragment, useLayoutEffect, useRef, type ReactNode } from "react";
import type { HubPage, HubRow } from "@shared/hosted/commishHub";
import { hubHiddenLine } from "@shared/hosted/commishHub";
import { InlineTool } from "./ToolLine";
import { YOU_WERE_HERE } from "@shared/hosted/commishBar";
import { useYouWereHere } from "./commishReturn";

/** The rail's mark for the page: a wrench, where the steps carry their numbers. */
export const HubMark = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0 5 5L21 13l-8 8-3-3 6.3-6.3a4 4 0 0 0-5-5L13 5z" /><path d="M4 20l6-6" /></svg>
);

const arrow = (d: string) => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const DOWN = "M6 9l6 6 6-6";
const UP = "M6 15l6-6 6 6";
const GO = "M5 12h14M13 6l6 6-6 6";

/**
 * `open` is the Inline row whose tool is open (the page holds it, so it stays open while the commissioner is on a step
 * or a League tab screen and back); `onToggle` opens or closes one; `onGo` takes a Go To row to its tool; `tool` draws an
 * Inline row's tool, the same component its step or screen draws.
 */
export function CommishHub({ page, open = null, onToggle, onGo, tool }: { page: HubPage; open?: string | null; onToggle: (row: HubRow) => void; onGo: (row: HubRow) => void; tool: (row: HubRow) => ReactNode }) {
  const off = hubHiddenLine(page.hidden);
  // Back from a page a row opened: that row, marked for three seconds.
  const here = useYouWereHere();
  // The row pressed, and where it sat: once the list has redrawn, the window moves by what the row moved, so closing a
  // tool above it never slides the row out from under the pointer.
  const pressed = useRef<{ key: string; top: number } | null>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const rowEl = (key: string) => rowsRef.current?.querySelector<HTMLElement>(`[data-hub-row="${key}"]`) ?? null;
  useLayoutEffect(() => {
    const p = pressed.current;
    pressed.current = null;
    const el = p ? rowEl(p.key) : null;
    if (!p || !el) return;
    const moved = el.getBoundingClientRect().top - p.top;
    if (Math.abs(moved) > 1) window.scrollBy(0, moved);
  }, [open]);
  const toggle = (r: HubRow) => {
    const el = rowEl(r.key);
    pressed.current = el ? { key: r.key, top: el.getBoundingClientRect().top } : null;
    onToggle(r);
  };
  const action = (r: HubRow, isOpen: boolean) => r.inline
    ? <button type="button" className="act" aria-expanded={isOpen} aria-controls={`hub-tool-${r.key}`} aria-label={`${isOpen ? "Close" : "Open"} ${r.label}`} onClick={() => toggle(r)}>{isOpen ? "Close" : "Open"}{arrow(isOpen ? UP : DOWN)}</button>
    : <button type="button" className={r.danger ? "act go danger" : "act go"} aria-label={`Go To ${r.label}`} onClick={() => onGo(r)}>Go To{arrow(GO)}</button>;
  const rowHead = (r: HubRow, isOpen: boolean) => (
    <div className={here === r.key ? "row here" : "row"} data-hub-row={r.key}>
      <div className="min-w-0">
        <div className="n"><span className={r.danger ? "danger" : undefined}>{r.label}</span>{r.tag && <span className="shf-tag">{r.tag}</span>}{here === r.key && <span className="shf-here">{YOU_WERE_HERE}</span>}</div>
        <div className="w">{r.line}</div>
      </div>
      {action(r, isOpen)}
    </div>
  );
  return (
    <div ref={rowsRef} className="contents">
      {page.groups.map((g) => (
        <section key={g.label} className="shf-hcard" aria-label={g.label}>
          <div className="hd"><h3 className={g.label === "Danger" ? "shf-d danger" : "shf-d"}>{g.label}</h3><span>{g.rows.length}</span></div>
          {g.rows.map((r) => r.inline && open === r.key ? (
            <div key={r.key} className="openrow">
              {rowHead(r, true)}
              <div id={`hub-tool-${r.key}`} className="shf-itool" role="region" aria-label={r.label}><InlineTool>{tool(r)}</InlineTool></div>
            </div>
          ) : <Fragment key={r.key}>{rowHead(r, false)}</Fragment>)}
        </section>
      ))}
      {off && <p className="shf-hoff">{off}</p>}
    </div>
  );
}
