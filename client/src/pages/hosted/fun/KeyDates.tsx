/**
 * League calendar (dynasty build plan 1.2): the managers' key-dates list
 * (the commissioner's editor is CalendarEditor.tsx). Same components for
 * every league kind, phone and desktop. Dates are ISO strings in settings.calendar; anything
 * blank shows its default for the season.
 */
import { useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FOCUS, etToday, fmtDayYear } from "./AppShell";
import { PHASE_LABELS, calendarOptsOf, daysAwayText, keyDates, phaseOn, resolveCalendar, type KeyDateUses, type LeagueCalendar } from "@shared/hosted/calendar";

const todayIso = () => etToday();

/** A key date's name, with what it means in a tooltip on hover or focus. */
export function KeyDateName({ k }: { k: { label: string; help: string } }) {
  return (
    <Tooltip delayDuration={150}>
      <TooltipTrigger asChild>
        <button type="button" data-no-touch-target="" className={`cursor-help rounded-sm text-left leading-tight [overflow-wrap:anywhere] text-[13px] font-semibold decoration-dotted underline-offset-2 hover:underline focus-visible:underline ${FOCUS}`}>{k.label}</button>
      </TooltipTrigger>
      <TooltipContent side="left" align="start" className="max-w-[240px] text-[12px] leading-snug">{k.help}</TooltipContent>
    </Tooltip>
  );
}

/** Managers' view: every key date the league uses (`uses`, from keyDateUses) with days away, the current phase on top. */
export function KeyDatesList({ calendar, seasonYear, mode, compact = false, uses, limit, head = true, helpOnHover = false }: { calendar: LeagueCalendar | null | undefined; seasonYear: number; mode: "season" | "postseason"; compact?: boolean; uses?: KeyDateUses; /** My Team rail: the next few dates, with a button for the rest. */ limit?: number; /** False when the card above carries the title and the phase. */ head?: boolean; /** The team page's Next Up: each date's title only, what it means in a tooltip on hover or focus. */ helpOnHover?: boolean }) {
  const [showPast, setShowPast] = useState(false);
  const [all, setAll] = useState(false);
  const cal = resolveCalendar(calendar, seasonYear, mode, calendarOptsOf(uses));
  const today = todayIso();
  const phase = phaseOn(cal, today);
  const upcoming = keyDates(cal, today, uses).filter((k) => showPast || !k.past);
  const list = limit && !all ? upcoming.slice(0, limit) : upcoming;
  const more = upcoming.length - list.length;
  const hidden = keyDates(cal, today, uses).filter((k) => k.past).length;
  return (
    <div className={compact ? "px-4" : ""}>
      {head && (
        <div className="flex items-baseline justify-between pb-1.5 pt-3">
          <span className="font-display text-[18px] leading-none">Key Dates</span>
          <span className="text-[11px] font-bold text-primary">{PHASE_LABELS[phase]}</span>
        </div>
      )}
      <div className={`divide-y divide-border/70 ${head ? "border-y" : "border-b"} border-border/70`}>
        {list.map((k) => (
          <div key={k.key} className={`grid items-center gap-3 py-2 ${k.past ? "opacity-50" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
            <div className="min-w-0">
              {helpOnHover ? (
                <KeyDateName k={k} />
              ) : (
                <>
                  <div className="leading-tight [overflow-wrap:anywhere] text-[13px] font-semibold">{k.label}</div>
                  <div className="leading-tight [overflow-wrap:anywhere] text-[11px] text-muted-foreground">{k.help}</div>
                </>
              )}
            </div>
            <div className="text-right">
              <div className="text-[13px] tabular-nums">{fmtDayYear(k.date)}</div>
              <div className={`text-[11px] ${k.daysAway === 0 ? "font-bold text-primary" : "text-muted-foreground"}`}>{daysAwayText(k.daysAway)}</div>
            </div>
          </div>
        ))}
      </div>
      {more > 0 && <button type="button" onClick={() => setAll(true)} className="pt-2 text-[12px] font-semibold text-primary">Show {more} More Date{more === 1 ? "" : "s"}</button>}
      {hidden > 0 && (!limit || all) && <button type="button" onClick={() => setShowPast((s) => !s)} className="pt-2 text-[11px] font-semibold text-muted-foreground">{showPast ? "Hide Past Dates" : `Show ${hidden} past date${hidden === 1 ? "" : "s"}`}</button>}
    </div>
  );
}
