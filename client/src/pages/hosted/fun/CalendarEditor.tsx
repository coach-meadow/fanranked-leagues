import { SubHead } from "./SettingsGroups";
import { inputCls } from "./Sheet";
import { calendarAfterReset } from "@shared/hosted/seasonPlan";
import { PLANNED_DATE_NOTE, calendarOptsOf, calendarRulesLine, editorCalendarKeys, keyDateHelp, keyDateLabel, resolveCalendar, type KeyDateUses, type LeagueCalendar } from "@shared/hosted/calendar";

/** Commissioner editor: one date input per key date, defaults shown as placeholders. Apart from KeyDates.tsx, which every league page
 *  draws: this one brings the settings screens' parts with it. */
/** `planned`: the dates a season plan sets (Season Calendar, Oct 8 2026); they show here but change only there. */
/** `uses`: the parts of the season the league uses (keyDateUses); a date for a part it does not use is not listed (W018). */
export function CalendarEditor({ value, seasonYear, mode, onChange, header = true, planned, uses }: { value: LeagueCalendar | null | undefined; seasonYear: number; mode: "season" | "postseason"; onChange: (v: LeagueCalendar) => void; header?: boolean; planned?: LeagueCalendar; uses?: KeyDateUses }) {
  const defaults = resolveCalendar(null, seasonYear, mode, calendarOptsOf(uses));
  const v = { ...(value ?? {}), ...(planned ?? {}) };
  return (
    <div>
      {header && <SubHead right={<button type="button" onClick={() => onChange(calendarAfterReset(value, !!planned))} className="rounded-md border border-border px-2.5 py-1 text-[12px] font-semibold text-muted-foreground">Reset to Defaults</button>}>League Calendar</SubHead>}
      <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
        {editorCalendarKeys(uses).map((k) => (
          <label key={k} className="block">
            <div className="flex items-baseline justify-between"><span className="text-[13px] font-semibold">{keyDateLabel(k)}</span><span className="text-[11px] text-muted-foreground">default {defaults[k]}</span></div>
            <input type="date" value={v[k] ?? ""} placeholder={defaults[k]} disabled={!!planned?.[k]} onChange={(e) => { const next = { ...(value ?? {}) }; if (e.target.value) next[k] = e.target.value; else delete next[k]; onChange(next); }} className={`mt-1 ${inputCls} disabled:opacity-70`} />
            <div className="mt-0.5 text-[11px] text-muted-foreground">{planned?.[k] ? PLANNED_DATE_NOTE : keyDateHelp(k, uses)}</div>
          </label>
        ))}
      </div>
      <div className="mt-2 text-[11px] text-muted-foreground">{calendarRulesLine(uses ?? {}, seasonYear)}</div>
    </div>
  );
}
