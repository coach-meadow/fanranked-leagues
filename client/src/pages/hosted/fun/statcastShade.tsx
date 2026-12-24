/**
 * Statcast's cell in the Players tab's navy frame: the number, his percentile under it, and the cell's color.
 */
import { percentileBand } from "@shared/playerStatsCard";
import { ordinal } from "@shared/hosted/ordinal";
import { statcastText } from "./TeamViewCell";

type StatcastValue = { v?: unknown; p?: unknown } | null | undefined;
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** Statcast's cell as My Team's table lays it out: the number, and with `pct` his percentile small under it. */
export function StatcastText({ cat, value, pct }: { cat: string; value: StatcastValue; pct: boolean }) {
  const v = num(value?.v), p = num(value?.p);
  const text = value && "v" in value ? (v == null ? null : statcastText(cat, v)) : p == null ? null : ordinal(p);
  if (text == null) return <span className="text-muted-foreground/60">-</span>;
  return <span className="flex flex-col items-end leading-4"><span>{text}</span>{pct && p != null && <span className="text-[11px] text-muted-foreground">{ordinal(p)}</span>}</span>;
}
/** The cell's light green or red, by percentile, in the player page's own bands. */
export function statcastShade(value: StatcastValue): string {
  const p = num(value?.p);
  const band = p == null ? null : percentileBand(p);
  return band ? `pct-band pct-${band}` : "";
}
