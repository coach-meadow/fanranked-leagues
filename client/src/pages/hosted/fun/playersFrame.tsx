/**
 * The Players tab's pieces in the league pages' navy frame: the count row, the pager, and a
 * game as one line. Only the framed desktop board draws them; a synced league's board, the Playoff
 * Draft page and the phone keep their own.
 */
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import { FOCUS } from "./AppShell";
import { pageLinks } from "./pager";
import type { Pill } from "./playersFilters";

/** The table head's tint, solid, so a pinned head cell hides what scrolls under it. */
export const FRAME_TABLE_HEAD = "bg-background bg-[linear-gradient(hsl(var(--muted)/0.6),hsl(var(--muted)/0.6))]";

/** How many, what is set (each with its own X), and at the right the team's adds, the next waiver run and the switches. */
export function FrameCountRow({ count, pills, onRemove, onClearAll, facts, controls }: { count: ReactNode; pills: Pill[]; onRemove: (p: Pill) => void; onClearAll: () => void; facts: ReactNode; controls: ReactNode }) {
  return (
    <div className="flex min-h-[50px] flex-wrap items-center gap-x-[18px] gap-y-2 border-b border-border px-5 py-2 text-[12.5px]">
      <b className="whitespace-nowrap font-semibold tabular-nums" aria-live="polite">{count}</b>
      {pills.map((p) => (
        <span key={p.id} className="inline-flex items-center gap-1 whitespace-nowrap">
          {p.label}
          <button type="button" data-no-touch-target="" onClick={() => onRemove(p)} aria-label={`Remove ${p.label}`} title="Remove" className={`flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:text-foreground ${FOCUS}`}><X className="h-3 w-3" /></button>
        </span>
      ))}
      {pills.length > 0 && <button type="button" onClick={onClearAll} className={`whitespace-nowrap text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>Clear All</button>}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-x-[18px] gap-y-2 text-muted-foreground">{facts}{controls}</div>
    </div>
  );
}

export function FramePager({ page, pages, start, end, total, onPage }: { page: number; pages: number; start: number; end: number; total: number; onPage: (n: number) => void }) {
  if (total === 0) return null;
  const btn = `inline-flex h-7 min-w-7 items-center justify-center rounded-[7px] px-1.5 text-[12.5px] font-semibold tabular-nums disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-[12.5px]">
      <span className="tabular-nums text-muted-foreground">{start + 1} to {end} of {total.toLocaleString()}</span>
      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center gap-1.5">
          <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Previous page" className={`${btn} hover:bg-muted`}><ChevronLeft className="h-4 w-4" /></button>
          {pageLinks(page, pages).map((n, i) => n == null
            ? <span key={`gap${i}`} className="px-0.5 text-muted-foreground">to</span>
            : <button key={n} type="button" onClick={() => onPage(n)} aria-current={n === page ? "page" : undefined} className={`${btn} ${n === page ? "bg-secondary text-secondary-foreground" : "hover:bg-muted"}`}>{n.toLocaleString()}</button>)}
          <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages} aria-label="Next page" className={`${btn} hover:bg-muted`}><ChevronRight className="h-4 w-4" /></button>
        </nav>
      )}
    </div>
  );
}

/** One game on one line: v or @, the opponent's team badge, and (2) for a doubleheader. */
export function GameLine({ home, opp, games = 1, day }: { home: boolean; opp: string | null; games?: number; day?: string }) {
  return (
    <span className="inline-flex items-center gap-[5px] whitespace-nowrap">
      {day && <span className="text-muted-foreground">{day}</span>}
      <span>{home ? "v" : "@"}</span>
      {opp ? <TeamBadge team={opp} /> : <span>TBD</span>}
      {games > 1 && <span>({games})</span>}
    </span>
  );
}
