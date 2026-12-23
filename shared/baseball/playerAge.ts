/**
 * A player's age to the tenth: the one rule for an age on a page. `players.age` is a stored whole number that goes stale, so the
 * birth date decides and the column is only the fallback for a player without one. Pure; safe for client and server.
 */

const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

/** Years from `birthDate` to `nowMs` to the tenth, else the stored age, else null. */
export function decimalAge(
  birthDate: string | Date | null | undefined,
  storedAge: number | string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (birthDate) {
    const born = new Date(birthDate).getTime();
    if (Number.isFinite(born) && nowMs > born) return Math.round(((nowMs - born) / MS_PER_YEAR) * 10) / 10;
  }
  if (storedAge == null || storedAge === "") return null;
  const stored = Number(storedAge);
  return Number.isFinite(stored) ? stored : null;
}

/** An age as it prints, always one decimal ("28.7", "29.0"); "-" for none. */
export function fmtAge(age: number | string | null | undefined): string {
  if (age == null || age === "") return "-";
  const n = Number(age);
  return Number.isFinite(n) ? n.toFixed(1) : "-";
}
