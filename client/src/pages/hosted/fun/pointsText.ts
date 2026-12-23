/**
 * Points-per-stat inputs: the box keeps what the commissioner
 * types as text and commits a number only when the text parses, so "-", "-0."
 * and "." survive on the way to a negative or fractional value.
 */

/** The number in a points box, or null while the text is not a whole number yet (blank, "-", "-.", "1."). */
export function parsePoints(text: string): number | null {
  const t = text.trim();
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Text that is still being typed toward a number: keep it on screen without committing. */
export const isPartialPoints = (text: string): boolean => /^-?\d*\.?\d*$/.test(text.trim());
