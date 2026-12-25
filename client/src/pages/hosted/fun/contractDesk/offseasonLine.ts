/**
 * Where each date of the contract offseason sits on a line drawn to the calendar: whole months across, a window as a bar,
 * a single day as a dot, each with its label after it (before it near the right edge), and rows chosen so that no label
 * runs into another. Offseason Trading, the long window under the others, takes the last row. Drawing sums only.
 */
import type { ContractPhase } from "@shared/hosted/contractOffseason";

export interface LineItem { phase: ContractPhase; x: number; /** Where a window ends; null for a single day. */ x2: number | null; row: number; labelX: number; /** The label ends at labelX. */ before: boolean; /** The label sits inside its bar. */ inside: boolean }
export interface OffseasonLine { months: { x: number; label: string }[]; items: LineItem[]; rows: number; /** Today's line, and the row its label has to itself; null outside the months drawn. */ today: { x: number; row: number } | null }

const day = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000;
const PAD = 16;

export function offseasonLine(phases: readonly ContractPhase[], today: string, width: number, measure: (text: string) => number): OffseasonLine {
  if (phases.length === 0) return { months: [], items: [], rows: 0, today: null };
  const days = phases.flatMap((p) => [p.from, p.to ?? p.from]).sort();
  const first = new Date(`${days[0].slice(0, 7)}-01T00:00:00Z`);
  const last = new Date(`${days[days.length - 1].slice(0, 7)}-01T00:00:00Z`);
  const months: Date[] = [];
  for (let m = first; ; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) { months.push(m); if (m > last) break; }
  const lo = first.getTime() / 86_400_000, hi = months[months.length - 1].getTime() / 86_400_000;
  const x = (d: number) => PAD + ((d - lo) / (hi - lo)) * (width - PAD * 2 - 34);
  const at = day(today);
  const tx = at >= lo && at <= hi ? x(at) : null;
  // A label the today line would run through starts just past the line, or ends just before it.
  const clear = (labelX: number, w: number, before: boolean) => {
    const left = before ? labelX - w : labelX;
    return tx == null || tx < left - 4 || tx > left + w + 4 ? labelX : before ? tx - 8 : tx + 8;
  };
  const drawn = phases.map((phase) => {
    const from = x(day(phase.from)), to = phase.to ? x(day(phase.to)) : null;
    const w = measure(`${phase.label}, ${phase.when}`);
    const inside = to != null && to - from > w + 24 && phase.key === "trading";
    const end = to ?? from + 8;
    const before = !inside && end + 12 + w > width - PAD;
    const labelX = clear(inside ? from + 10 : before ? from - (to == null ? 13 : 12) : end + (to == null ? 5 : 12), w, before);
    return { phase, x: from, x2: to, labelX, before, inside, left: before ? labelX - w : from - 8, right: before ? end + 8 : labelX + w };
  });
  // Rows from the top: each date takes the first row with room, Offseason Trading the last row of all.
  const taken: { left: number; right: number }[][] = [];
  const fit = (left: number, right: number) => {
    let row = taken.findIndex((r) => r.every((t) => right + 14 < t.left || left - 14 > t.right));
    if (row < 0) row = taken.push([]) - 1;
    taken[row].push({ left, right });
    return row;
  };
  const placed = drawn.filter((d) => !d.inside).map((d) => ({ ...d, row: fit(d.left, d.right) }));
  const now = tx == null ? null : { x: tx, row: fit(tx, tx + 6 + measure("Today, Nov 30")) };
  const base = taken.length;
  const under = drawn.filter((d) => d.inside).map((d, i) => ({ ...d, row: base + i }));
  return {
    months: months.map((m) => ({ x: x(m.getTime() / 86_400_000), label: m.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }) })),
    items: [...placed, ...under].map(({ left: _l, right: _r, ...d }) => d), rows: base + under.length, today: now,
  };
}
