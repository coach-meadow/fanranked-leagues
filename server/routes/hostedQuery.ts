/**
 * Query-string values the hosted-league routes read, checked at the edge: a bad or missing value falls back to the
 * route's default instead of reaching a query as NaN, a negative number or a string Postgres cannot read as a date.
 */

/** A whole number of rows from 1 to `max`; anything else (missing, not a number, 0 or less) is `fallback`. */
export function queryLimit(raw: unknown, fallback: number, max: number): number {
  const n = typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  return Number.isSafeInteger(n) && n >= 1 ? Math.min(max, n) : Math.min(max, fallback);
}

/** A real calendar day as YYYY-MM-DD, else `fallback`. */
export function queryDay(raw: unknown, fallback: string): string {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return fallback;
  const d = new Date(`${raw}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === raw ? raw : fallback;
}
