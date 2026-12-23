/**
 * Shrink to fit: a long league or team name steps its size down
 * until it fits on one line, with a floor; past the floor it truncates as
 * before. Pure so the phone shell's hook and its test share it.
 */
export function fitFontSize(width: number, measure: (px: number) => number, max: number, min: number): number {
  if (!(width > 0)) return max;
  for (let px = max; px > min; px -= 1) if (measure(px) <= width) return px;
  return min;
}
