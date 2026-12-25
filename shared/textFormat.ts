/**
 * Number and date text that reuses its formatter. `toLocaleString("en-US", { ...options })` builds a new Intl
 * formatter on every call (about 20 us for a number, 50 us for a date, under 1 us reused), so a table of 50 rows spent
 * longer building formatters than drawing. Make one of these per format, outside the function that prints rows. Each
 * returns exactly what the toLocale call it replaces returned, and builds its formatter the first time it is used.
 */

/** `v.toLocaleString(locale, options)` for a number. */
export function numberText(locale: string, options?: Intl.NumberFormatOptions): (v: number) => string {
  let format: Intl.NumberFormat | undefined;
  // A value that is not a number at run time (a string from an API) keeps its own toLocaleString.
  return (v) => (typeof v === "number" ? (format ??= new Intl.NumberFormat(locale, options)).format(v) : (v as any).toLocaleString(locale, options));
}

/** `d.toLocaleString(locale, options)` in a fixed zone. The options must name the fields to print. */
export function dateText(locale: string, options: Intl.DateTimeFormatOptions & { timeZone: string }): (d: Date) => string {
  let format: Intl.DateTimeFormat | undefined;
  // format() throws on an invalid date where toLocaleString prints these words.
  return (d) => (Number.isNaN(d.getTime()) ? "Invalid Date" : (format ??= new Intl.DateTimeFormat(locale, options)).format(d));
}

/**
 * The same in the device's own zone. A kept formatter would hold the zone it was built in after the device changes
 * zones, so this reads the clock on the device's wall from the date each time and prints that in UTC. For that reason
 * it can't print a zone's name.
 */
export function localDateText(locale: string, options: Omit<Intl.DateTimeFormatOptions, "timeZone" | "timeZoneName">): (d: Date) => string {
  const inUtc = dateText(locale, { ...options, timeZone: "UTC" });
  return (d) => {
    const wall = new Date(0);
    wall.setUTCFullYear(d.getFullYear(), d.getMonth(), d.getDate());
    wall.setUTCHours(d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
    return inUtc(wall);
  };
}
