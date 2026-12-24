/** What League History's Teams view shares between the phone (./TeamsHistory) and the desktop (./teamsDesk,
 *  ./franchiseDesk): the standings columns, how each count reads, the team names button and the card's own reads. */
import { useRef, useState, type PointerEvent } from "react";
import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { teamNameRuns, wltText, type FranchiseRow, type FranchiseSortKey } from "@shared/hosted/franchiseHistory";
import type { HistoryTradeRow } from "@shared/hosted/tradeHistoryWalk";
import { ordinal } from "./numbers";

export const COLUMNS: { key: FranchiseSortKey; label: string }[] = [
  { key: "seasons", label: "Seasons" }, { key: "record", label: "Record" }, { key: "pct", label: "Win Pct" }, { key: "titles", label: "Titles" },
  { key: "runnerUp", label: "Runner-Up" }, { key: "playoffs", label: "Playoffs" }, { key: "best", label: "Best Finish" }, { key: "avg", label: "Average Finish" },
];

/** The cell for one column of a row: counts as they are, "-" where nothing is known. */
export function cellText(r: FranchiseRow, key: FranchiseSortKey): string {
  switch (key) {
    case "record": return wltText(r.record);
    case "pct": return r.pct;
    case "playoffs": return r.playoffSeasons ? String(r.playoffs) : "-";
    case "best": return r.best != null ? ordinal(r.best) : "-";
    case "avg": return r.avg != null ? r.avg.toFixed(1) : "-";
    case "manager": return r.name;
    default: return String(r[key]);
  }
}

/** The Franchise Card's eight totals, in its order. */
export const TOTALS: FranchiseSortKey[] = ["seasons", "titles", "runnerUp", "playoffs", "record", "pct", "best", "avg"];

/** The trophy read's fields the card shows (GET /fun/trophies, server trophyCase): this season's awards and weekly
 *  high scores. */
export interface TrophyRead { season: number; current: { key: string; label: string }[]; weekly: { week: number; label: string; score: number | null }[] }
/** The trade history read's fields the card's Trade Balance reads (GET /trade-history). */
export interface TradeRead { building?: boolean; trades: HistoryTradeRow[] }

/** The manager has played under more than one team name, so the button beside it has something to say. */
export const changedNames = (row: Parameters<typeof teamNameRuns>[0]) => new Set(teamNameRuns(row).map((r) => r.name)).size > 1;

/**
 * The info button beside a manager's name: the team names they played under by year (teamNameRuns). A mouse opens it
 * on hover and a click keeps it open; a tap or a key press toggles it. Its own component at module level, so a refetch never remounts it.
 */
export function TeamNamesInfo({ row }: { row: Pick<FranchiseRow, "name" | "franchiseId" | "teamName" | "teamNames"> }) {
  const [open, setOpen] = useState(false);
  const leave = useRef<number | null>(null);
  const mouse = useRef(false);
  const runs = teamNameRuns(row);
  if (!runs.length) return null;
  const hold = () => { if (leave.current != null) { window.clearTimeout(leave.current); leave.current = null; } };
  const hover = (e: PointerEvent, on: boolean) => {
    if (e.pointerType !== "mouse") return;
    hold();
    if (on) setOpen(true);
    else leave.current = window.setTimeout(() => setOpen(false), 150);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Team names for ${row.name}`} onPointerEnter={(e) => hover(e, true)} onPointerLeave={(e) => hover(e, false)}
          onPointerDown={(e) => { mouse.current = e.pointerType === "mouse"; }}
          // Hovering already opened it: a mouse click keeps it open rather than toggling it shut.
          onClick={(e) => { if (mouse.current && open) e.preventDefault(); mouse.current = false; }}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
          <Info className="h-3.5 w-3.5" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto min-w-[200px] max-w-[min(320px,calc(100vw-32px))] p-3" onPointerEnter={(e) => hover(e, true)} onPointerLeave={(e) => hover(e, false)}
        onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="text-[13px] font-semibold">Team Names</div>
        <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
          {runs.map((r) => (
            <div key={`${r.seasons}:${r.name}`} className="contents">
              <dt className="whitespace-nowrap tabular-nums text-muted-foreground">{r.seasons}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere]">{r.name}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}
