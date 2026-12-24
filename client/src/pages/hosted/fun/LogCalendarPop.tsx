/**
 * The Team Log's season calendar in the Navy Bar:
 * a player's days with the team by month, each month with its two numbers, and under them the game of the day the
 * pointer is on. It opens on hover, a press holds it open, and Escape, the close button, a press outside or a scroll
 * closes it. Its trigger is the caller's: a calendar icon or his strip of days. Always his whole season; the game lines
 * are his MLB game log (the player page's own read), and without one the calendar stands alone.
 */
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { TeamBadge } from "@/components/ui/team-badge";
import { usePlayerGameLog } from "@/hooks/queries/players";
import { gameWords, monthWords, type GameLogGroup } from "@shared/baseball/gameLog";
import { fmtIsoDay } from "@shared/hosted/etTime";
import { LOG_DAY, stayText, type LineupLog, type LineupLogRow, type LogDayMark } from "@shared/hosted/lineupLog";
import { LOG_DAY_LEGEND, LOG_DAY_TEXT, logCalendarMonths, logCalendarMultiYear, logMonthLabel } from "@shared/hosted/teamLogCalendar";
import { FOCUS, posList } from "./AppShell";
import { KeyMark } from "./leagueFrame";

/** A day by its mark: navy he played for you, gray he played from the bench, faint he did not play, outlined off the team. */
export const LOG_MARK: Record<LogDayMark, string> = {
  [LOG_DAY.lineup]: "bg-[#1C3155] text-white dark:bg-[#5E7FB8]",
  [LOG_DAY.bench]: "bg-[#B4BECB] text-[#1A2233] dark:bg-[#66758C] dark:text-white",
  [LOG_DAY.idle]: "bg-[#E9EDF2] text-[#5C6B85] dark:bg-muted dark:text-muted-foreground",
  [LOG_DAY.off]: "border border-border text-muted-foreground",
  [LOG_DAY.none]: "text-[#A3AEBE] dark:text-muted-foreground/50",
};

function Season({ row, from, onClose }: { row: LineupLogRow; from: string; onClose: () => void }) {
  const months = logCalendarMonths(from, row.cal);
  const multiYear = logCalendarMultiYear(months);
  const group: GameLogGroup = row.pitcher ? "pitching" : "hitting";
  const year = Number(from.slice(0, 4));
  const { data } = usePlayerGameLog(row.playerId, year, group, { enabled: row.linked, staleTime: 10 * 60_000, retry: false });
  const games = data?.rows ?? [];
  const marks = new Map(months.flatMap((m) => m.days.map((d) => [d.iso, d.mark] as const)));
  const playedDays = Array.from(marks).filter(([, m]) => m === LOG_DAY.lineup || m === LOG_DAY.bench).map(([iso]) => iso);
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked ?? playedDays[playedDays.length - 1] ?? null;
  const mark = day ? marks.get(day)! : null;
  const played = mark === LOG_DAY.lineup || mark === LOG_DAY.bench;
  const lines = day && played ? games.filter((g) => g.date === day) : [];
  return (
    <>
      <div className="flex items-center gap-2 bg-secondary px-3.5 py-[9px] text-white">
        <span className="font-display text-[23px] leading-none">{row.name}</span>{row.team && <TeamBadge team={row.team} />}<span className="text-[#D3DBE8]">{posList(row.positions).join(", ")}</span>
        <button type="button" onClick={onClose} aria-label="Close" className={`ml-auto rounded p-1 text-[#D3DBE8] hover:text-white ${FOCUS}`}><X aria-hidden className="h-4 w-4" /></button>
      </div>
      <div className="flex items-baseline gap-[7px] px-3.5 pb-0.5 pt-[11px] text-muted-foreground"><span className="font-display text-[25px] leading-none text-secondary dark:text-foreground">{row.inLineup}<small className="text-[17px] text-muted-foreground"> of {row.onTeam}</small></span><span>games in your lineup{row.pct != null ? `, ${row.pct}%` : ""}</span></div>
      <div className="grid grid-cols-3 gap-x-5 gap-y-[13px] px-3.5 pb-[13px] pt-2">
        {months.map((m) => (
          <div key={`${m.year}-${m.month}`}>
            <div className="mb-[5px] flex items-baseline justify-between gap-2"><b className="font-semibold text-secondary dark:text-foreground">{logMonthLabel(m, multiYear)}</b><span className="whitespace-nowrap text-[11.5px] tabular-nums text-muted-foreground">{monthWords(games.filter((g) => Number(g.date.slice(5, 7)) === m.month && Number(g.date.slice(0, 4)) === m.year && marks.get(g.date) !== LOG_DAY.off), group)}</span></div>
            <div className="grid grid-cols-7 gap-0.5 text-[11px] tabular-nums">
              {Array.from({ length: m.lead }, (_, i) => <i key={i} aria-hidden />)}
              {m.days.map((d) => (d.mark === LOG_DAY.none
                ? <span key={d.iso} className={`grid h-5 place-items-center ${LOG_MARK[d.mark]}`}>{d.day}</span>
                : <button key={d.iso} type="button" data-no-touch-target="" aria-label={`${fmtIsoDay(d.iso)}, ${LOG_DAY_TEXT[d.mark]}`} onMouseEnter={() => setPicked(d.iso)} onFocus={() => setPicked(d.iso)} onClick={() => setPicked(d.iso)}
                  className={`grid h-5 place-items-center rounded-[3px] outline-2 outline-offset-1 outline-[#5FB336] hover:outline focus-visible:outline ${d.iso === picked ? "outline" : ""} ${LOG_MARK[d.mark]}`}>{d.day}</button>))}
            </div>
          </div>
        ))}
        <div className="flex flex-col justify-center gap-[7px] text-[12px]">
          {LOG_DAY_LEGEND.filter((l) => row.cal.includes(l.mark)).map((l) => <KeyMark key={l.mark} className={`h-[11px] w-[11px] rounded-[2px] ${LOG_MARK[l.mark]}`}>{l.label}</KeyMark>)}
          {row.stays.map((s, i) => { const t = stayText(s, year); return <Fragment key={i}><span className="leading-snug text-muted-foreground"><b className="font-semibold text-foreground">Acquired</b> {t.came}</span>{t.left && <span className="leading-snug text-muted-foreground"><b className="font-semibold text-foreground">Let Go</b> {t.left}</span>}</Fragment>; })}
        </div>
      </div>
      {day && (
        <div aria-live="polite" className="flex min-h-[39px] flex-wrap items-baseline gap-x-2.5 border-t border-border bg-muted/50 px-3.5 py-2.5">
          <b className="font-semibold">{fmtIsoDay(day)}</b>
          {lines.length > 0 && <span>{lines[0].home ? "vs" : "@"} {lines[0].opp ?? "-"}</span>}
          {lines.length > 0 && <span className="font-semibold tabular-nums">{lines.map((g) => gameWords(g, group)).join("; ")}</span>}
          <span className="ml-auto text-muted-foreground">{LOG_DAY_TEXT[mark!].replace(/^./, (c) => c.toUpperCase())}</span>
        </div>
      )}
    </>
  );
}

export interface LogSeason { /** The season's team log read while the page shows a shorter period; null when the page's own rows are the season. */ url: string | null; from: string }

export function LogCalendarPop({ row, season, children, className }: { row: LineupLogRow; season: LogSeason; children: ReactNode; className: (open: boolean) => string }) {
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const btn = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const { data, isLoading } = useQuery<any>({ queryKey: [season.url], enabled: open && !!season.url, staleTime: 5 * 60_000 });
  const close = () => { clearTimeout(timer.current); pinned.current = false; setOpen(false); };
  const later = (fn: () => void, ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(fn, ms); };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const shut = () => { pinned.current = false; setOpen(false); };
    window.addEventListener("scroll", shut, { passive: true });
    return () => window.removeEventListener("scroll", shut);
  }, [open]);
  const log: LineupLog | null = data?.log ?? null;
  const mine = log ? [...log.hitters, ...log.pitchers, ...(log.bench?.hitters ?? []), ...(log.bench?.pitchers ?? [])].find((r) => r.playerId === row.playerId && r.pitcher === row.pitcher) : null;
  return (
    <Popover open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <PopoverPrimitive.Anchor asChild>
        <button ref={btn} type="button" data-no-touch-target="" aria-expanded={open} aria-label={`Show the days ${row.name} was in your lineup`} className={`${className(open)} ${FOCUS}`}
          onMouseEnter={() => later(() => setOpen(true), 120)} onMouseLeave={() => { if (pinned.current) return; later(() => setOpen(false), 220); }}
          onClick={() => { if (pinned.current) close(); else { clearTimeout(timer.current); pinned.current = true; setOpen(true); } }}>{children}</button>
      </PopoverPrimitive.Anchor>
      <PopoverContent align="start" sideOffset={6} collisionPadding={10} className="w-[580px] max-w-[calc(100vw-20px)] overflow-hidden rounded-[10px] p-0 text-[12.5px] shadow-[0_14px_36px_rgba(19,35,57,0.22)]"
        aria-label={`${row.name}, day by day`} onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()}
        onMouseEnter={() => clearTimeout(timer.current)} onMouseLeave={() => { if (!pinned.current) later(() => setOpen(false), 220); }}
        onPointerDown={() => { pinned.current = true; }} onInteractOutside={(e) => { if (btn.current?.contains(e.target as Node)) e.preventDefault(); }}>
        {season.url && !mine && isLoading ? <div className="px-4 py-3 text-muted-foreground">Loading his season.</div>
          : <Season row={mine ?? row} from={(mine && log?.from) || season.from} onClose={close} />}
      </PopoverContent>
    </Popover>
  );
}
