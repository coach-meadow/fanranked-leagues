/**
 * Waiver run-day presets (usability plan piece 6): one control instead of
 * seven buttons. A pattern the presets do not cover is "Custom days".
 */
export const RUN_DAY_PRESETS: { key: string; label: string; days: number[] | null }[] = [
  { key: "daily", label: "Every Day", days: [] },
  { key: "weekdays", label: "Weekdays", days: [1, 2, 3, 4, 5] },
  { key: "weekend", label: "Saturday and Sunday", days: [0, 6] },
  { key: "mwf", label: "Monday, Wednesday, Friday", days: [1, 3, 5] },
  { key: "tuth", label: "Tuesday and Thursday", days: [2, 4] },
  { key: "sun", label: "Sunday Only", days: [0] },
  { key: "wed", label: "Wednesday Only", days: [3] },
  { key: "custom", label: "Custom Days", days: null },
];

const sameDays = (a: number[], b: number[]) => { const x = [...a].sort(), y = [...b].sort(); return x.length === y.length && x.every((v, i) => v === y[i]); };

/** The preset that matches these run days, or "custom". */
export function presetFor(runDays: number[]): string {
  return RUN_DAY_PRESETS.find((p) => p.days && sameDays(p.days, runDays))?.key ?? "custom";
}

/** The run days a preset stands for; null means keep the custom days. */
export function daysFor(key: string): number[] | null {
  return RUN_DAY_PRESETS.find((p) => p.key === key)?.days ?? null;
}
