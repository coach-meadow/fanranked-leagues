/**
 * Previous-fire math for the job registry's cron expressions, and the next fire for a league site that
 * sleeps between them.
 * node-cron 4 only walks forward and does not export its parser, and the boot
 * catch-up and the daily job digest both need "when did this job last fire?".
 *
 * Scope: the 5-field (minute hour day month weekday) or 6-field (leading
 * seconds) expressions this app writes, always read in UTC (every job spreads
 * CRON_UTC). Fields take *, numbers, lists, ranges and steps; weekday 7 is
 * Sunday and three-letter month and weekday names work. Like node-cron, all
 * fields must match (day-of-month AND weekday, not the classic cron OR).
 * Anything else parses to null, and callers treat null as "skip this job".
 */

export interface CronFields {
  minutes: Set<number>;
  hours: Set<number>;
  days: Set<number>;
  months: Set<number>;
  weekdays: Set<number>;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function parseField(field: string, min: number, max: number, names: string[] | null, nameBase: number): Set<number> | null {
  const out = new Set<number>();
  const value = (s: string): number | null => {
    if (/^\d+$/.test(s)) return Number(s);
    const i = names ? names.indexOf(s.toLowerCase().slice(0, 3)) : -1;
    return names && i >= 0 && s.length >= 3 ? i + nameBase : null;
  };
  for (const part of field.split(",")) {
    const [range, stepText] = part.split("/");
    const step = stepText === undefined ? 1 : /^\d+$/.test(stepText) ? Number(stepText) : NaN;
    if (!(step >= 1)) return null;
    let lo: number | null;
    let hi: number | null;
    if (range === "*") { lo = min; hi = max; }
    else if (range.includes("-")) { const [a, b] = range.split("-"); lo = value(a); hi = value(b); }
    else { lo = value(range); hi = stepText === undefined ? lo : max; }
    if (lo === null || hi === null || lo < min || hi > max || lo > hi) return null;
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out.size ? out : null;
}

/** Parse a UTC cron expression; null when it uses anything outside the scope above. */
export function parseCron(expr: string): CronFields | null {
  const parts = expr.trim().split(/\s+/);
  if (parts.length === 6) {
    // Seconds field: the registry's minute-keyed ticks only care that it fires within the minute.
    if (parseField(parts[0], 0, 59, null, 0) === null) return null;
    parts.shift();
  }
  if (parts.length !== 5) return null;
  const minutes = parseField(parts[0], 0, 59, null, 0);
  const hours = parseField(parts[1], 0, 23, null, 0);
  const days = parseField(parts[2], 1, 31, null, 0);
  const months = parseField(parts[3], 1, 12, MONTHS, 1);
  const weekdaysRaw = parseField(parts[4], 0, 7, WEEKDAYS, 0);
  if (!minutes || !hours || !days || !months || !weekdaysRaw) return null;
  const weekdays = new Set(Array.from(weekdaysRaw, (d) => (d === 7 ? 0 : d)));
  return { minutes, hours, days, months, weekdays };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * The latest UTC minute at or before `nowMs` the expression fires on, looking
 * back at most `lookbackMs` (default 32 days, enough for monthly jobs). Null
 * when it does not parse or does not fire in that span.
 */
export function previousFire(expr: string | CronFields, nowMs: number, lookbackMs = 32 * DAY): number | null {
  const f = typeof expr === "string" ? parseCron(expr) : expr;
  if (!f) return null;
  const floor = nowMs - lookbackMs;
  let t = Math.floor(nowMs / MINUTE) * MINUTE;
  while (t >= floor) {
    const d = new Date(t);
    if (!f.months.has(d.getUTCMonth() + 1) || !f.days.has(d.getUTCDate()) || !f.weekdays.has(d.getUTCDay())) {
      // Jump to the last minute of the previous UTC day.
      t = Math.floor(t / DAY) * DAY - MINUTE;
      continue;
    }
    if (!f.hours.has(d.getUTCHours())) {
      t = Math.floor(t / HOUR) * HOUR - MINUTE;
      continue;
    }
    if (f.minutes.has(d.getUTCMinutes())) return t;
    t -= MINUTE;
  }
  return null;
}

/**
 * Gap between the fire at or before `nowMs` and the one before it: one day
 * for a daily job, a week for a weekly one, 20 minutes for "9,29,49 * ...".
 * Null when either fire is outside the lookback.
 */
export function cronPeriodMs(expr: string | CronFields, nowMs: number, lookbackMs = 32 * DAY): number | null {
  const f = typeof expr === "string" ? parseCron(expr) : expr;
  if (!f) return null;
  const last = previousFire(f, nowMs, lookbackMs);
  if (last === null) return null;
  const before = previousFire(f, last - MINUTE, lookbackMs);
  return before === null ? null : last - before;
}

/** The first UTC minute at or after `fromMs` the expression fires on, looking ahead 32 days. Null as in previousFire. */
export function nextFire(expr: string | CronFields, fromMs: number, lookaheadMs = 32 * DAY): number | null {
  const f = typeof expr === "string" ? parseCron(expr) : expr;
  if (!f) return null;
  const end = fromMs + lookaheadMs;
  let t = Math.ceil(fromMs / MINUTE) * MINUTE;
  while (t <= end) {
    const d = new Date(t);
    if (!f.months.has(d.getUTCMonth() + 1) || !f.days.has(d.getUTCDate()) || !f.weekdays.has(d.getUTCDay())) t = (Math.floor(t / DAY) + 1) * DAY;
    else if (!f.hours.has(d.getUTCHours())) t = (Math.floor(t / HOUR) + 1) * HOUR;
    else if (f.minutes.has(d.getUTCMinutes())) return t;
    else t += MINUTE;
  }
  return null;
}
