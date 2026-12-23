/**
 * Scoring period picker (custom periods, Sep 26 2026): weekly, daily, semi-weekly,
 * bi-weekly, monthly or custom date ranges. Used by the schedule builder, which
 * builds its windows from shared/hosted/setup.ts, and by the Season Calendar
 * (`planned`), where the plan builds them: no custom ranges there, and the
 * calendar beside it shows the periods, so the count line is left out.
 */
import { PERIOD_KINDS, periodWindows, validatePeriodRanges, withStartDay, type PeriodSettings, type PeriodKind, type DateRange } from "@shared/hosted/scoringPeriods";
import { PLAN_PERIOD_KINDS, weekBased } from "@shared/hosted/seasonPlan";
import { DAY_NAMES, fmtIsoDay, shiftIsoDay } from "@shared/hosted/etTime";
import { Field, inputCls } from "./Sheet";

export function PeriodPicker({ value, onChange, from, to, planned = false }: { value: PeriodSettings; onChange: (v: PeriodSettings) => void; /** Regular-season bounds, both inclusive. */ from: string; to: string; /** The Season Calendar's picker: the periods a plan can build. */ planned?: boolean }) {
  const set = (patch: Partial<PeriodSettings>) => onChange({ ...value, ...patch });
  const pickKind = (kind: PeriodKind) => {
    // Custom starts from the weekly cut so the commissioner edits rather than types every range.
    if (kind === "custom" && value.ranges.length === 0) {
      const seed = periodWindows({ ...value, kind: "weekly" }, from, to).map((w) => ({ startsOn: w.startsOn, endsOn: w.endsOn }));
      onChange({ ...value, kind, ranges: seed.length ? seed : [{ startsOn: from, endsOn: to }] });
      return;
    }
    set({ kind });
  };
  const windows = planned ? [] : periodWindows(value, from, to);
  const problem = value.kind === "custom" ? validatePeriodRanges(value.ranges, from, to) : windows.length === 0 ? "No full period fits inside the season dates." : null;
  const setRange = (i: number, patch: Partial<DateRange>) => set({ ranges: value.ranges.map((r, k) => (k === i ? { ...r, ...patch } : r)) });
  const addRange = () => {
    const last = value.ranges[value.ranges.length - 1];
    const start = last ? shiftIsoDay(last.endsOn, 1) : from;
    set({ ranges: [...value.ranges, { startsOn: start, endsOn: shiftIsoDay(start, 6) }] });
  };
  const showStart = weekBased(value);
  return (
    <div className="grid gap-3">
      <div className={planned ? "grid grid-cols-[repeat(auto-fill,minmax(145px,1fr))] gap-x-3 gap-y-2.5" : "grid gap-3 sm:grid-cols-3"}>
        <Field label="Scoring Period" help="scoringPeriod" hint={PERIOD_KINDS.find((k) => k.key === value.kind)?.desc}>
          <select value={value.kind} onChange={(e) => pickKind(e.target.value as PeriodKind)} className={inputCls}>
            {(planned ? PLAN_PERIOD_KINDS : PERIOD_KINDS).map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
        </Field>
        {showStart && (
          <Field label="Week Starts On" help="weekStartsOn">
            <select value={String(value.startDay)} onChange={(e) => onChange(withStartDay(value, Number(e.target.value)))} className={inputCls}>
              {DAY_NAMES.map((d, i) => <option key={d} value={String(i)}>{d}</option>)}
            </select>
          </Field>
        )}
        {value.kind === "semiweekly" && (
          <Field label="Second Period Starts On" help="secondPeriodStart" hint="Monday start and Friday split gives Mon-Thu and Fri-Sun.">
            <select value={String(value.splitDay)} onChange={(e) => set({ splitDay: Number(e.target.value) })} className={inputCls}>
              {DAY_NAMES.map((d, i) => (i === value.startDay ? null : <option key={d} value={String(i)}>{d}</option>))}
            </select>
          </Field>
        )}
      </div>
      {value.kind === "custom" && (
        <div className="grid gap-2">
          <div className="text-[11px] text-muted-foreground">Each period starts the day after the one before it ends, inside the season ({fmtIsoDay(from)} to {fmtIsoDay(to)}).</div>
          {value.ranges.map((r, i) => (
            <div key={i} className="grid grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-2 text-[13px]">
              <span className="w-8 text-muted-foreground">{i + 1}</span>
              <input type="date" aria-label={`Period ${i + 1} start`} value={r.startsOn} onChange={(e) => setRange(i, { startsOn: e.target.value })} className={inputCls} />
              <span className="text-[11px] text-muted-foreground">to</span>
              <input type="date" aria-label={`Period ${i + 1} end`} value={r.endsOn} onChange={(e) => setRange(i, { endsOn: e.target.value })} className={inputCls} />
              <button type="button" onClick={() => set({ ranges: value.ranges.filter((_, k) => k !== i) })} className="h-10 rounded-md border border-border px-2 text-[12px] text-muted-foreground hover:text-foreground">Remove</button>
            </div>
          ))}
          <div><button type="button" onClick={addRange} className="h-9 rounded-md border border-border px-3 text-[13px]">Add a Period</button></div>
        </div>
      )}
      {planned ? null : problem
        ? <div className="text-[12px] text-destructive">{problem}</div>
        : <div className="text-[12px] text-muted-foreground">{windows.length} period{windows.length === 1 ? "" : "s"}, {fmtIsoDay(windows[0].startsOn)} to {fmtIsoDay(windows[windows.length - 1].endsOn)}.</div>}
    </div>
  );
}

/** True when the picker's value can build a schedule. */
export function periodReady(value: PeriodSettings, from: string, to: string): boolean {
  if (value.kind === "custom") return validatePeriodRanges(value.ranges, from, to) == null;
  return periodWindows(value, from, to).length > 0;
}
