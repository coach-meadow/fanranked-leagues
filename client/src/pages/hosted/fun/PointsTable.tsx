/**
 * Points per stat as read-only tables: the Rules tab, the join
 * page, and Simple setup on the create form and in settings, which read as a wall of text before.
 */
import { pointTableOf, type PointRow } from "@shared/hosted/funRules";

const pts = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(n)}`;

/** One side of the ball: label and points, biggest first; a value that costs you sits on a red tint. */
export function PointsTable({ title, rows }: { title: string; rows: PointRow[] }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="flex justify-between bg-card px-3 py-1.5 text-[11px] font-bold text-muted-foreground"><span>{title}</span><span>Points</span></div>
      {rows.map((r) => (
        <div key={r.label} className={`flex justify-between gap-3 border-t border-border px-3 py-1.5 ${r.points < 0 ? "bg-destructive/[0.06]" : ""}`}>
          <span>{r.label}</span>
          <span className={`font-extrabold tabular-nums ${r.points < 0 ? "text-destructive" : "text-success"}`}>{pts(r.points)}</span>
        </div>
      ))}
    </div>
  );
}

/** Hitting and Pitching side by side (stacked on a phone) from one weights map. */
export function PointsTables({ weights, compact = false }: { weights: Record<string, number>; compact?: boolean }) {
  const t = pointTableOf(weights);
  return (
    <div className={`grid gap-3 text-[13px] ${compact ? "" : "min-[520px]:grid-cols-2"}`} data-testid="points-tables">
      <PointsTable title="Hitting" rows={t.hitting} />
      <PointsTable title="Pitching" rows={t.pitching} />
    </div>
  );
}
