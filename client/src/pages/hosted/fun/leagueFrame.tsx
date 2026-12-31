/**
 * The League tab's two card frames. Navy Bar: a navy-edged card under a filled navy head. Open Sheet: no card, a navy rule over a
 * flush head. The tab sets one frame per column and the desktop shell's Card, CardHead, ViewTabs and DeskTable read it, so
 * every other page that uses them draws as before (no frame).
 */
import { createContext, useContext, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { LeaguePageZone } from "@shared/hosted/leaguePage";
import { FOCUS } from "@/lib/focusRing";

export type LeagueFrame = "navy" | "open";

const FrameContext = createContext<LeagueFrame | null>(null);
/** True inside a card's head, where a set of view tabs draws as a segmented control. */
const HeadContext = createContext(false);

export const LeagueFrameProvider = FrameContext.Provider;
export const FrameHeadProvider = HeadContext.Provider;
export const useLeagueFrame = () => useContext(FrameContext);
export const useInFrameHead = () => useContext(HeadContext);

/**The card gray with a light navy wash, 2% at the top to 5% at the bottom, fixed
 *  to the viewport.
 */
export const PAGE_WASH: CSSProperties = { backgroundImage: "linear-gradient(180deg, hsl(var(--secondary) / 0.02) 0%, hsl(var(--secondary) / 0.05) 100%)", backgroundAttachment: "fixed" };

/** Which frame a column of the League tab wears. */
export const ZONE_FRAME: Record<LeaguePageZone, LeagueFrame> = { main: "navy", wide: "navy", moreMain: "navy", rail: "open", moreRail: "open" };

export const FRAME_CARD: Record<LeagueFrame, string> = {
  navy: "mb-4 overflow-hidden rounded-[10px] border border-secondary bg-background",
  open: "mb-6 border-t-[3px] border-secondary",
};
/** The head's own padding and color. Links, muted text and buttons inside a navy head take light colors. */
export const FRAME_HEAD: Record<LeagueFrame, string> = {
  navy: "min-h-[50px] bg-secondary px-5 py-1.5 text-secondary-foreground [&_.text-primary]:text-[color:var(--brand-on-navy)] [&_.text-muted-foreground]:text-[#D3DBE8] [&_.bg-secondary]:border [&_.bg-secondary]:border-[#50648A]",
  open: "min-h-[46px] border-b border-secondary py-1.5",
};
/** Side padding for a module's rows, notes and body. */
export const FRAME_PAD: Record<LeagueFrame, string> = { navy: "px-5", open: "px-0" };
/** The same for the first and last cells of a table. */
export const FRAME_CELL: Record<LeagueFrame, { first: string; last: string }> = { navy: { first: "pl-5", last: "pr-5" }, open: { first: "pl-2", last: "pr-2" } };
/** A table's header cells. */
export const FRAME_TH: Record<LeagueFrame, string> = { navy: "bg-muted/60 text-muted-foreground border-border", open: "text-secondary dark:text-foreground border-[#C7CFDA] dark:border-border" };

export const useFramePad = (fallback = "px-6") => { const f = useLeagueFrame(); return f ? FRAME_PAD[f] : fallback; };

/** One layout inside the League tab's columns, another where the same module draws on a page of its own. */
export const ByFrame = ({ framed, plain }: { framed: ReactNode; plain: ReactNode }) => <>{useLeagueFrame() ? framed : plain}</>;

/** Side padding for rows and tables that draw their own cells: the Open Sheet keeps 8px, so a tinted row's text clears its edge. */
export const useFrameRowPad = (fallback = "px-6") => { const f = useLeagueFrame(); return f ? (f === "open" ? "px-2" : FRAME_PAD.navy) : fallback; };

/** The viewer's own row, and the last team in the playoffs, in every League tab table. */
export const MY_ROW = "bg-primary/10 font-semibold";
export const CUT_ROW = "[&>td]:border-b-2 [&>td]:border-b-primary";

/** The two-to-four way switch that sits in a card's head. */
export function Segmented<T extends string>({ items, active, onChange, label = "View" }: { items: { key: T; label: string }[]; active: T; onChange?: (k: T) => void; label?: string }) {
  const navy = useLeagueFrame() === "navy" && useInFrameHead();
  return (
    <span role="group" aria-label={label} className={`inline-flex shrink-0 overflow-hidden rounded-[7px] border ${navy ? "border-[#50648A]" : "border-border bg-background"}`}>
      {items.map((t, i) => {
        const on = t.key === active;
        const look = navy ? (on ? "bg-white text-[#1C3155]" : "text-[#D3DBE8] hover:text-white") : on ? "bg-secondary text-secondary-foreground" : "text-foreground/80 hover:bg-muted";
        return <button key={t.key} type="button" aria-pressed={on} data-no-touch-target onClick={() => onChange?.(t.key)} className={`whitespace-nowrap px-2.5 py-1.5 text-[12px] font-semibold ${FOCUS} ${i ? `border-l ${navy ? "border-[#50648A]" : "border-border"}` : ""} ${look}`}>{t.label}</button>;
      })}
    </span>
  );
}

/**
 * The "i" beside a title or label: what the marks mean, on hover, on keyboard focus and on a tap. It opens in a layer of
 * its own, so a card that clips its corners never cuts it. (InfoTip is the settings form's tap-only one.)
 */
export function InfoPop({ children, label = "What the marks mean" }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const show = () => { clearTimeout(timer.current); setOpen(true); };
  const hide = () => { clearTimeout(timer.current); timer.current = setTimeout(() => { if (!pinned.current) setOpen(false); }, 120); };
  const mouse = (fn: () => void) => (e: { pointerType: string }) => { if (e.pointerType === "mouse") fn(); };
  return (
    <Popover open={open} onOpenChange={(o) => { if (!o) { pinned.current = false; setOpen(false); } }}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={label} data-no-touch-target onPointerEnter={mouse(show)} onPointerLeave={mouse(hide)}
          onClick={(e) => { e.preventDefault(); pinned.current = !pinned.current; if (pinned.current) show(); else setOpen(false); }}
          className={`relative inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border border-current text-[11px] font-bold leading-none text-muted-foreground after:absolute after:-inset-2.5 after:content-[''] ${FOCUS}`}>i</button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={16} onOpenAutoFocus={(e) => e.preventDefault()} onPointerEnter={mouse(show)} onPointerLeave={mouse(hide)}
        className="flex w-max max-w-[340px] flex-col gap-1.5 px-3.5 py-2.5 text-[12px] leading-snug">{children}</PopoverContent>
    </Popover>
  );
}

/** One line of a color key: the mark, then what it stands for. */
export function KeyMark({ className = "h-[11px] w-[11px] rounded-[2px]", style, children }: { className?: string; style?: CSSProperties; children: ReactNode }) {
  return <span className="inline-flex items-center gap-1.5"><i aria-hidden className={`inline-block shrink-0 ${className}`} style={style} />{children}</span>;
}

/** The underlined tabs under a card's head (Recent Moves' kinds, Activity's views). `right` sits at the row's far end. */
export function FrameTabs<T extends string>({ items, active, onChange, label, right }: { items: { key: T; label: string }[]; active: T; onChange: (k: T) => void; label: string; right?: ReactNode }) {
  return (
    <div className={`flex items-center border-b border-border ${useFramePad()}`}>
      <div role="group" aria-label={label} className="flex min-w-0 flex-1 gap-[18px] overflow-x-auto">
        {items.map((t) => {
          const on = t.key === active;
          return <button key={t.key} type="button" aria-pressed={on} data-no-touch-target onClick={() => onChange(t.key)} className={`whitespace-nowrap border-b-2 pb-2 pt-2.5 text-[13px] font-semibold ${FOCUS} ${on ? "border-primary text-secondary dark:text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{t.label}</button>;
        })}
      </div>
      {right}
    </div>
  );
}

/** A tinted band that names the rows under it: a day, a draft, a group. */
export function FrameBand({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`flex items-center gap-2 border-b border-border bg-muted/60 py-[7px] text-[12px] font-semibold text-secondary dark:text-foreground ${useLeagueFrame() === "navy" ? "px-5" : "px-2"} ${className}`}>{children}</div>;
}

/**
 * A word in a row that opens its details: on hover, on keyboard focus, and on a tap, which also holds it open. The "i"
 * (InfoPop) explains a mark; this one shows more of the row's own data, so the word itself is the button.
 */
export function HoverPop({ trigger, label, children }: { trigger: ReactNode; /** The button's name for a screen reader. */ label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const show = () => { clearTimeout(timer.current); setOpen(true); };
  const hide = () => { clearTimeout(timer.current); timer.current = setTimeout(() => { if (!pinned.current) setOpen(false); }, 120); };
  const mouse = (fn: () => void) => (e: { pointerType: string }) => { if (e.pointerType === "mouse") fn(); };
  return (
    <Popover open={open} onOpenChange={(o) => { if (!o) { pinned.current = false; setOpen(false); } }}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={label} data-no-touch-target onPointerEnter={mouse(show)} onPointerLeave={mouse(hide)}
          onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) show(); }} onBlur={hide}
          onClick={(e) => { e.preventDefault(); pinned.current = !pinned.current; if (pinned.current) show(); else setOpen(false); }}
          className={`relative whitespace-nowrap underline decoration-dotted underline-offset-[3px] after:absolute after:-inset-2 after:content-[''] ${FOCUS}`}>{trigger}</button>
      </PopoverTrigger>
      {/* Closing never moves focus: back on the button it would open again. */}
      <PopoverContent align="end" collisionPadding={16} onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()} onPointerEnter={mouse(show)} onPointerLeave={mouse(hide)}
        className="w-max max-w-[320px] px-3.5 py-2.5 text-[13px]">{children}</PopoverContent>
    </Popover>
  );
}

/** A place in the display face: green, or muted for a team outside the field (division standings) and before a game counts. */
export const placeNumber = (n: ReactNode, lit = true) => <span className={`font-display text-[20px] leading-none ${lit ? "text-primary" : "text-muted-foreground"}`}>{n}</span>;
