/**
 * The desktop League tab's Key Dates card: the season's dates down one line, passed
 * ones filled, Today marked, the rest open. The dates, names and help text are shared/hosted/calendar.ts keyDates, which
 * KeyDatesList draws everywhere else; here the help and the days away sit behind the head's "i".
 */
import { useState } from "react";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { PHASE_LABELS, calendarOptsOf, daysAwayText, keyDates, phaseOn, resolveCalendar, type KeyDate, type KeyDateUses, type LeagueCalendar } from "@shared/hosted/calendar";
import { FOCUS, etToday, fmtDayYear } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { useFramePad, useLeagueFrame } from "./leagueFrame";

/** Dates ahead the line starts with. */
const AHEAD = 6;

/** What the line draws from the league's dates (soonest first): the last one passed and the next few, the rest behind a button each way. */
export function seasonLineCut(dates: readonly KeyDate[], open: { past?: boolean; ahead?: boolean } = {}): { past: KeyDate[]; ahead: KeyDate[]; morePast: number; moreAhead: number } {
  const past = dates.filter((k) => k.past), ahead = dates.filter((k) => !k.past);
  // One date over is drawn: a button for it would take the same room.
  const cut = ahead.length > AHEAD + 1;
  return {
    past: open.past ? past : past.slice(-1), ahead: open.ahead || !cut ? ahead : ahead.slice(0, AHEAD),
    morePast: Math.max(0, past.length - 1), moreAhead: cut && !open.ahead ? ahead.length - AHEAD : 0,
  };
}

type Stop = { key: string; label: string; date: string; state: "past" | "today" | "ahead"; title?: string };

const DOT = { past: "border-primary bg-primary", today: "border-primary bg-primary", ahead: "border-secondary bg-background dark:border-[#7F97BF]" };
const NAME = { past: "text-muted-foreground", today: "text-primary", ahead: "" };

export function SeasonLineCard({ calendar, seasonYear, mode, uses }: { calendar: LeagueCalendar | null | undefined; seasonYear: number; mode: "season" | "postseason"; uses?: KeyDateUses }) {
  const [open, setOpen] = useState({ past: false, ahead: false });
  const pad = useFramePad();
  const flush = useLeagueFrame() === "open";
  const today = etToday();
  const cal = resolveCalendar(calendar, seasonYear, mode, calendarOptsOf(uses));
  const { past, ahead, morePast, moreAhead } = seasonLineCut(keyDates(cal, today, uses), open);
  // The year prints only on a date outside this one.
  const day = (d: string) => `${fmtIsoMonthDay(d)}${d.slice(0, 4) === today.slice(0, 4) ? "" : `, ${d.slice(0, 4)}`}`;
  const stop = (k: KeyDate): Stop => ({ key: k.key, label: k.label, date: k.daysAway === 0 ? "Today" : day(k.date), state: k.past ? "past" : k.daysAway === 0 ? "today" : "ahead", title: `${fmtDayYear(k.date)}, ${daysAwayText(k.daysAway)}` });
  // A date that falls today carries the mark itself.
  const mark: Stop[] = ahead[0]?.daysAway === 0 ? [] : [{ key: "today", label: "Today", date: day(today), state: "today" }];
  const stops = [...past.map(stop), ...mark, ...ahead.map(stop)];
  const more = `text-[12px] font-semibold text-muted-foreground hover:text-foreground ${FOCUS}`;
  const info = (
    <div className="flex max-h-[60vh] flex-col gap-1.5 overflow-y-auto">
      {[...past, ...ahead].map((k) => <span key={k.key}><b>{k.label}</b>, {daysAwayText(k.daysAway)}. {k.help}</span>)}
    </div>
  );
  return (
    <Card>
      <CardHead title="Key Dates" info={info} right={<span className="text-[12px] font-semibold text-primary">{PHASE_LABELS[phaseOn(cal, today)]}</span>} />
      <div className={`${pad} py-2.5`}>
        <ol className={`m-0 list-none p-0 text-[13px] ${flush ? "pl-2" : ""}`}>
          {stops.map((s, i) => (
            <li key={s.key} title={s.title} aria-current={s.state === "today" ? "date" : undefined} className="relative grid grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-2 py-2">
              {i > 0 && <i aria-hidden className={`absolute left-1.5 top-0 h-1/2 w-0.5 ${stops[i - 1].state === "past" ? "bg-primary" : "bg-border"}`} />}
              {i < stops.length - 1 && <i aria-hidden className={`absolute bottom-0 left-1.5 h-1/2 w-0.5 ${s.state === "past" ? "bg-primary" : "bg-border"}`} />}
              <i aria-hidden className={`relative h-3.5 w-3.5 rounded-full border-2 ${DOT[s.state]}`} />
              <b className={`font-semibold leading-tight ${NAME[s.state]}`}>{s.label}</b>
              <span className={`whitespace-nowrap tabular-nums ${s.date === "Today" ? "font-semibold text-primary" : "text-muted-foreground"}`}>{s.date}</span>
            </li>
          ))}
        </ol>
        {(moreAhead > 0 || morePast > 0) && (
          <div className={`flex flex-wrap gap-x-4 gap-y-1 pt-1.5 ${flush ? "pl-2" : ""}`}>
            {moreAhead > 0 && <button type="button" className={more} onClick={() => setOpen((o) => ({ ...o, ahead: true }))}>Show {moreAhead} More Dates</button>}
            {morePast > 0 && <button type="button" className={more} onClick={() => setOpen((o) => ({ ...o, past: !o.past }))}>{open.past ? "Hide Past Dates" : `Show ${morePast} past date${morePast === 1 ? "" : "s"}`}</button>}
          </div>
        )}
      </div>
    </Card>
  );
}
