/**
 * The League Sheet: every answer so far, in one place that never
 * moves. Its header says the league's name, type, size and season; three views (Key, Everything, Changed) list one
 * section per step, each row a setting's name and the league's answer on one line. A row that differs from FanRanked
 * Standard carries the small green square and a bold answer, and its section head counts them; a section with a
 * problem says so with a Fix It link. Pinned at the bottom, Last Change says what the commissioner changed and every
 * other answer that moved with it, with one Undo. It holds settings only: the Season Calendar and the Keeper Preview
 * are in their steps. The rows are setupRows.ts's, the same ones the steps draw. Every answer reads in Title Case here
 *, by the project's one rule (titleCase); the steps keep their answers in sentence case.
 *
 * League Settings draws the same sheet for a league that exists, so the sheet takes plain values:
 * its title and header line, its sections (any step keys), which rows a view shows, and the few words that differ
 * there (SheetWords: the third view lists what is not saved yet, and the bottom box is Unsaved Changes).
 */
import { useEffect, useRef } from "react";
import type { SheetView } from "./setupRows";
import { titleCase } from "@shared/hosted/titleCase";

/** A row and a section as the sheet draws them; the wizard's and League Settings' own rows both fit. */
export interface SheetRowLike { key: string; label: string; value: string; changed: boolean }
export interface SheetSectionLike { step: string; label: string; rows: SheetRowLike[]; changed: number }
/** The bottom box: the lines in bold, then the lines that follow them. */
export interface SheetLast { you: string[]; also: { step: string; key: string; text: string }[] }

/** The words that depend on what "changed" means on the screen the sheet is on. */
export interface SheetWords {
  /** The third view's button. */
  changedView: (n: number) => string;
  /** The line under the views, beside the small green square. */
  legend: string;
  /** What a screen reader hears after a marked row's name. */
  changedSr: string;
  /** The third view with nothing in it. */
  nothingChanged: string;
  /** A section head's count, and the phone bar's. */
  countTag: (n: number) => string;
  /** The phone bar with nothing changed. */
  noneTag: string;
  /** The bottom box's title, its button, and the line over the rows that follow the bold ones (null for none). */
  lastTitle: string;
  undo: string;
  alsoLead: string | null;
}
/** The setup wizard's: changed means off FanRanked Standard, and the box is the last change with one Undo. */
export const SETUP_SHEET_WORDS: SheetWords = {
  changedView: (n) => `Changed (${n})`, legend: "Changed from Standard", changedSr: ", changed from Standard", nothingChanged: "Nothing is changed from Standard yet.",
  countTag: (n) => `${n} Changed`, noneTag: "All Standard", lastTitle: "Last Change", undo: "Undo", alsoLead: "Also changed with it:",
};

const VIEWS: { key: SheetView; label: (changed: number, words: SheetWords) => string }[] = [
  { key: "key", label: () => "Key" },
  { key: "all", label: () => "Everything" },
  { key: "changed", label: (n, w) => w.changedView(n) },
];
/** Last Change lists this many answers that moved with the change, then says how many more. */
const ALSO_MAX = 5;

export interface LeagueSheetProps<S extends SheetSectionLike = SheetSectionLike> {
  /** The league's name, and the line under it ("Dynasty · 12 Teams · 2027 Season"). */
  title: string;
  headLine: string;
  sections: S[];
  /** The rows of a section a view shows. */
  rowsFor: (section: S, view: SheetView) => SheetRowLike[];
  view: SheetView;
  onView: (v: SheetView) => void;
  /** The step on screen: its section is marked, and scrolled into the sheet's view. */
  step: string;
  /** The problems to show, by step (the Basics name problem waits as it does on the step). */
  problems: readonly { step: string; message: string }[];
  /** `${step}.${key}` of the rows that just changed. */
  flash: ReadonlySet<string>;
  last: SheetLast | null;
  onUndo: () => void;
  /** Go to a step, and open one of its rows. */
  go: (step: string, row?: string) => void;
  /** Docked beside the step (desktop): sticky, and never taller than the window under its own top edge. Full screen otherwise. */
  docked: boolean;
  /** The setup wizard's words unless the screen has its own. */
  words?: SheetWords;
  /** League Settings' shell: The setup wizard keeps its
   *  own look.
   */
  look?: "shell";
}

export function LeagueSheet<S extends SheetSectionLike = SheetSectionLike>({ title, headLine, sections, rowsFor, view, onView, step, problems, flash, last, onUndo, go, docked, words = SETUP_SHEET_WORDS, look }: LeagueSheetProps<S>) {
  const sh = look === "shell";
  const box = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // The sheet always ends inside the window: its height is the room left under its own top edge.
  useEffect(() => {
    if (!docked || sh) return;
    const fit = () => { const el = box.current; if (el) el.style.maxHeight = `${Math.max(320, window.innerHeight - Math.max(el.getBoundingClientRect().top, 0) - 12)}px`; };
    fit();
    window.addEventListener("scroll", fit, { passive: true });
    window.addEventListener("resize", fit);
    return () => { window.removeEventListener("scroll", fit); window.removeEventListener("resize", fit); };
  }, [docked, sh]);
  // The step on screen stays in the sheet's view.
  useEffect(() => {
    const list = scroller.current, sec = list?.querySelector<HTMLElement>(`[data-sheet-step="${step}"]`);
    if (!list || !sec) return;
    const a = sec.getBoundingClientRect(), b = list.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) list.scrollTop += a.top - b.top - 6;
  }, [step, view]);

  const changedTotal = sections.reduce((n, g) => n + g.changed, 0);
  const shown = sections.map((g) => ({ g, rows: rowsFor(g, view), problem: problems.find((p) => p.step === g.step) })).filter((x) => x.rows.length > 0 || x.problem);
  const also = last ? (last.also.length > ALSO_MAX ? last.also.slice(0, ALSO_MAX - 1) : last.also) : [];
  const more = last ? last.also.length - also.length : 0;
  return (
    <div ref={box} className={`flex min-w-0 flex-col bg-background ${sh ? "text-[12px]" : ""} ${docked ? `${sh ? "max-h-[calc(100dvh-156px)]" : "max-h-[calc(100dvh-96px)]"} rounded-[9px] border border-border` : "min-h-0 flex-1"}`}>
      <div className={`shrink-0 border-b border-border ${sh ? "px-3.5 py-3" : "px-3.5 pb-2.5 pt-3"}`}>
        <div className={`font-display leading-none [overflow-wrap:anywhere] ${sh ? "text-[20px]" : "text-[22px]"}`}>{title}</div>
        <div className={sh ? "mt-1 text-[11.5px] text-muted-foreground" : "mt-[3px] text-[12.5px] text-muted-foreground"}>{headLine}</div>
        <div role="group" aria-label="What the Sheet Shows" className={sh ? "mt-2.5 flex rounded-md border border-border p-[3px]" : "mt-[9px] flex overflow-hidden rounded-md border border-border"}>
          {VIEWS.map((v) => <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => onView(v.key)} className={sh
            ? `h-10 flex-1 whitespace-nowrap rounded-[4px] px-1 text-center text-[12px] font-semibold md:h-6 ${view === v.key ? "bg-[#1C3354] text-white dark:bg-secondary dark:text-secondary-foreground" : "text-muted-foreground"}`
            : `h-10 flex-1 whitespace-nowrap px-1.5 text-[12px] font-semibold md:h-[30px] ${view === v.key ? "bg-primary/10 text-primary" : "bg-background text-muted-foreground"}`}>{v.label(changedTotal, words)}</button>)}
        </div>
        {(!sh || changedTotal > 0) && <div className="mt-[7px] text-[11.5px] text-muted-foreground"><i className="mr-[5px] inline-block h-1.5 w-1.5 rounded-[1px] bg-primary align-[1px]" aria-hidden />{words.legend}</div>}
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        {shown.length === 0 && <div className="px-4 py-3 text-[12.5px] text-muted-foreground">{view === "changed" ? words.nothingChanged : "Nothing to show yet."}</div>}
        {shown.map(({ g, rows, problem }) => {
          const on = g.step === step;
          return (
            <div key={g.step} data-sheet-step={g.step} className={sh ? "border-b border-border/70 px-3.5 py-2.5 last:border-b-0" : "border-b border-border/60 px-1.5 pb-2 pt-[7px]"}>
              <button type="button" onClick={() => go(g.step)} className={sh ? "mb-1.5 flex min-h-11 w-full items-center gap-2 text-left md:min-h-0" : `mb-px flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-1 text-left md:min-h-7 ${on ? "bg-primary/10" : "hover:bg-card"}`}>
                <span className={`flex-1 pt-px font-display leading-none ${sh ? "text-[18px]" : "text-[17px]"} ${on && !sh ? "text-primary" : ""}`}>{g.label}</span>
                {problem ? <span className="shrink-0 text-[11.5px] font-bold text-destructive">Needs a Fix</span> : g.step !== "basics" && g.changed > 0 ? <span className="shrink-0 text-[11.5px] font-bold text-primary">{words.countTag(g.changed)}</span> : null}
              </button>
              {rows.map((r) => (
                <button key={r.key} type="button" onClick={() => go(g.step, r.key)} className={sh
                  ? `flex w-full items-baseline justify-between gap-x-3 rounded-[4px] py-0.5 text-left text-[12px] leading-[1.4] transition-colors duration-500 ${flash.has(`${g.step}.${r.key}`) ? "bg-[#FFF1B8] dark:bg-amber-300/25" : "hover:bg-card"}`
                  : `flex w-full flex-wrap items-baseline justify-between gap-x-3.5 rounded-[5px] py-[5px] pl-2.5 pr-2 text-left text-[13px] leading-[1.4] transition-colors duration-500 md:py-[3px] ${flash.has(`${g.step}.${r.key}`) ? "bg-[#FFF1B8] dark:bg-amber-300/25" : "hover:bg-card"}`}>
                  <span className={sh ? "min-w-0 text-muted-foreground" : "shrink-0 text-muted-foreground"}>{r.changed && <i className="mr-[5px] inline-block h-1.5 w-1.5 rounded-[1px] bg-primary align-[1px]" aria-hidden />}{r.label}{r.changed && <span className="sr-only">{words.changedSr}</span>}</span>
                  <span className={`ml-auto min-w-0 text-right [overflow-wrap:anywhere] ${sh ? "font-medium text-foreground" : "[text-wrap:balance]"} ${r.changed ? "font-bold" : ""}`}>{titleCase(r.value)}</span>
                </button>
              ))}
              {problem && <div className="mx-2 mb-1 ml-2.5 mt-[3px] text-[12px] text-destructive">{problem.message} <button type="button" onClick={() => go(g.step)} className="font-bold underline">Fix It</button></div>}
            </div>
          );
        })}
      </div>
      {last && (
        <div role="status" className={`shrink-0 border-t border-border bg-[#FFFBEA] px-3.5 pb-2.5 pt-[9px] text-[12.5px] dark:bg-amber-300/10 ${docked ? "rounded-b-[9px]" : ""}`}>
          <div className="flex items-center justify-between gap-2"><span className="font-display text-[16px] leading-none">{words.lastTitle}</span><button type="button" onClick={onUndo} className="min-h-11 text-[12.5px] font-bold text-primary md:min-h-0">{words.undo}</button></div>
          {last.you.map((t, i) => <div key={i} className="mt-[5px] font-bold">{titleCase(t)}</div>)}
          {also.length > 0 && words.alsoLead && <div className="mt-[5px] text-muted-foreground">{words.alsoLead}</div>}
          {also.map((x) => <div key={`${x.step}.${x.key}`} className="mt-px">{titleCase(x.text)}</div>)}
          {more > 0 && <div className="mt-px">And {more} more, marked above.</div>}
        </div>
      )}
    </div>
  );
}

/** What the phone's one-line sheet bar says: the last change, or the league in a line. */
export function sheetBarLine(headLine: string, sections: readonly { changed: number }[], last: SheetLast | null, words: SheetWords = SETUP_SHEET_WORDS, withHead = true): { text: string; fresh: boolean } {
  if (last && last.you.length) return { text: last.also.length ? `${titleCase(last.you[0])}. ${last.also.length} more changed with it.` : titleCase(last.you[0]), fresh: true };
  const changed = sections.reduce((n, g) => n + g.changed, 0);
  const count = changed ? words.countTag(changed) : words.noneTag;
  // The Settings shell's strip says the count alone, beside the league's name.
  return { text: withHead ? `${headLine} · ${count}` : count, fresh: false };
}
