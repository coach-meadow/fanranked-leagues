/**
 * The whole-number rule every setup count states: rounds, clocks, budgets, bids, limits, days and hours
 * are whole numbers inside a range, and a value outside it is refused in words the setup screens can show as they
 * are. A leaf with no imports, so every rule owner (transactions, waivers, auction, draft math, rules, settings
 * checks) can word its numbers with it without an import cycle.
 */

/** A count with separators, so a limit reads 10,000. */
const count = (n: number) => n.toLocaleString("en-US");

/**
 * "{Label} must be a whole number[ of {unit}] from {min} to {max}." for a value that is not a whole number inside
 * the range (a numeric string is not a number), or null when it is. A missing value (null or undefined) passes: the
 * caller decides whether the field is required.
 */
export function wholeNumberProblem(label: string, value: unknown, min: number, max: number, unit?: string): string | null {
  if (value == null) return null;
  if (typeof value === "number" && Number.isInteger(value) && value >= min && value <= max) return null;
  return `${label} must be a whole number${unit ? ` of ${unit}` : ""} from ${count(min)} to ${count(max)}.`;
}
