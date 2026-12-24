/**
 * Next Up as a timeline: the desktop Team tab's rail in the offseason and before the draft.
 * Today in green, then every date the league uses, spaced by the days between them. What a date means shows on hover, and
 * the dates behind the league open from one line under it.
 */
import { useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PHASE_LABELS, calendarOptsOf, daysLeftText, keyDates, phaseOn, resolveCalendar, type KeyDate } from "@shared/hosted/calendar";
import { keyDateUses } from "@shared/hosted/leagueType";
import { fmtIsoDay } from "@shared/hosted/etTime";
import { etToday, FOCUS } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";

/** The space under a date, in pixels: its share of 110 by the days to the next one, never under 8. */
export const timelineGap = (days: number, span: number): number => Math.max(8, Math.round((days / Math.max(1, span * 1.02)) * 110));

/** The rail is narrow, so the rollover reads as one word. */
const shortLabel = (k: KeyDate) => k.label.replace(" to Next Season", "");

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the league read is untyped
export function NextUpTimeline({ league, beforeDraft = false }: { league: any; /** The team waits on its draft: the head says so in place of the calendar's phase. */ beforeDraft?: boolean }) {
  const [showPast, setShowPast] = useState(false);
  const mode = league.mode === "postseason" ? "postseason" as const : "season" as const;
  const uses = keyDateUses(league);
  const today = etToday();
  const cal = resolveCalendar(league.calendar, Number(league.seasonYear), mode, calendarOptsOf(uses));
  const all = keyDates(cal, today, uses);
  const past = all.filter((k) => k.past), ahead = all.filter((k) => !k.past);
  if (!all.length) return null;
  const span = ahead[ahead.length - 1]?.daysAway ?? 1;
  type Stop = { key: string; date: string; days: number; k: KeyDate | null };
  const stops: Stop[] = [
    ...(showPast ? past.map((k) => ({ key: k.key, date: k.date, days: k.daysAway, k })) : []),
    { key: "today", date: today, days: 0, k: null },
    ...ahead.map((k) => ({ key: k.key, date: k.date, days: k.daysAway, k })),
  ];
  return (
    <Card>
      <CardHead title="Next Up" right={<span className="text-[12px] text-muted-foreground">{beforeDraft ? "Before the Draft" : PHASE_LABELS[phaseOn(cal, today)]}</span>} />
      <ol className="relative pb-1 pl-[26px] pt-3 text-[13px]">
        <span aria-hidden className="absolute bottom-[14px] left-[7px] top-5 w-0.5 bg-[#C3CBD6] dark:bg-border" />
        {stops.map((s, i) => {
          const next = stops[i + 1];
          const gap = !next ? 4 : s.k?.past ? 8 : timelineGap(next.days - s.days, span);
          return (
            <li key={s.key} className={`relative flex items-baseline justify-between gap-2.5 ${s.k?.past ? "opacity-60" : ""}`} style={{ paddingBottom: gap }}>
              <span aria-hidden className={`absolute -left-6 top-[4px] h-3 w-3 rounded-full ${s.k ? "bg-secondary dark:border dark:border-foreground/50" : "bg-primary"}`} />
              {s.k ? (
                <Tooltip delayDuration={150}>
                  <TooltipTrigger asChild><button type="button" data-no-touch-target="" className={`cursor-help whitespace-nowrap rounded-sm text-left font-semibold decoration-dotted underline-offset-2 hover:underline ${FOCUS}`}>{shortLabel(s.k)}</button></TooltipTrigger>
                  <TooltipContent side="left" align="start" className="max-w-[240px] text-[12px] leading-snug">{s.k.help}</TooltipContent>
                </Tooltip>
              ) : <span className="font-semibold">Today</span>}
              <span className="whitespace-nowrap text-right text-[12px] text-muted-foreground">{fmtIsoDay(s.date)}{s.k ? `, ${daysLeftText(s.days)}` : ""}</span>
            </li>
          );
        })}
      </ol>
      {past.length > 0 && <button type="button" onClick={() => setShowPast((v) => !v)} className={`pb-1 text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>{showPast ? "Hide Past Dates" : `Show ${past.length} Past Date${past.length === 1 ? "" : "s"}`}</button>}
    </Card>
  );
}
