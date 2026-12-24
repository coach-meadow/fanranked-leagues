/** The viewer's place in every season on record, first at the top (League History's Your Finishes view). A top-three finish
 *  is green; a season with no finish keeps its year on the axis and the line runs past it. */
import { ordinal } from "@shared/hosted/ordinal";

export function FinishChart({ points, last, narrow = false }: { points: { season: number; finish: number | null }[]; /** The worst place the scale reaches. */ last: number; /** The side rail's width. */ narrow?: boolean }) {
  const W = narrow ? 380 : 700, H = 250, left = 40, right = 30, top = 24, bottom = 210;
  const step = points.length > 1 ? (W - left - right) / (points.length - 1) : 0;
  const x = (k: number) => (points.length > 1 ? left + k * step : W / 2);
  const y = (place: number) => top + ((place - 1) * (bottom - top)) / (last - 1);
  const played = points.map((p, k) => ({ ...p, x: x(k) })).filter((p): p is { season: number; finish: number; x: number } => p.finish != null);
  // A year takes about 34 units printed whole and 22 as '24; past that every other one prints, counted from the newest.
  const short = points.length > 1 && step < 38;
  const every = points.length > 1 ? Math.max(1, Math.ceil(26 / step)) : 1;
  const ticks = [1, ...Array.from({ length: Math.floor(last / 5) }, (_, i) => (i + 1) * 5)];
  const halo = { stroke: "hsl(var(--background))", strokeWidth: 4, paintOrder: "stroke" } as const;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Your finish each season: ${played.map((p) => `${p.season} ${ordinal(p.finish)}`).join(", ")}`} className="block h-auto w-full text-[12px]" data-testid="finish-chart">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={30} x2={W - 20} y1={y(t)} y2={y(t)} className="stroke-border" />
          <text x={22} y={y(t) + 4} textAnchor="end" className="fill-muted-foreground">{t}</text>
        </g>
      ))}
      <polyline fill="none" strokeWidth={2} strokeLinejoin="round" points={played.map((p) => `${p.x.toFixed(1)},${y(p.finish).toFixed(1)}`).join(" ")} className="stroke-[#A9B8D0] dark:stroke-[#5A6B87]" />
      {played.map((p) => (
        <g key={p.season}>
          <circle cx={p.x} cy={y(p.finish)} r={p.finish <= 3 ? 8 : 6} strokeWidth={2} className={`stroke-background ${p.finish <= 3 ? "fill-primary" : "fill-secondary dark:fill-[#8FA3C4]"}`} />
          <text x={p.x} y={y(p.finish) - 12} textAnchor="middle" className="fill-foreground font-bold" {...halo}>{ordinal(p.finish)}</text>
        </g>
      ))}
      {points.map((p, k) => ((points.length - 1 - k) % every === 0 ? <text key={p.season} x={x(k)} y={H - 6} textAnchor="middle" className="fill-muted-foreground">{short ? `'${String(p.season).slice(2)}` : p.season}</text> : null))}
    </svg>
  );
}
