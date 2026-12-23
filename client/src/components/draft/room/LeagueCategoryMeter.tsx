/**
 * The league room's Category Meter (draft room overhaul roadmap #10): the Mock Draft Machine Command Center's Category
 * Meter in the site's table style. Each of the league's categories, Hitting then Pitching: your drafted players' total and your rank in the room,
 * then your Roto Pts (Cat Wins in H2H Categories) and where they finish you. The desktop rail's Categories tab and the
 * phone's My Team tab. Plain values: no rank colors, pills or tracks. Display only: categoryMeter (impactView.ts) prints
 * the Pick Impact baseline's own numbers, so the meter's ranks are the ones every Pick Impact row starts from.
 */
import { kTh, Tr } from "@/components/leagues/look/kit";
import { cn } from "@/lib/utils";
import type { CategoryMeter } from "./impactView";

const TH = cn(kTh, "px-2");
const TD = "h-8 whitespace-nowrap px-2 text-right";

export function LeagueCategoryMeter({ meter }: { meter: CategoryMeter }) {
  return (
    <div data-testid="category-meter">
      <table className="w-full border-collapse text-[13px] tabular-nums" data-testid="category-meter-table">
        <thead>
          <tr>
            <th scope="col" className={cn(TH, "text-left")}>Category</th>
            <th scope="col" className={cn(TH, "text-right")}>Your Team</th>
            <th scope="col" className={cn(TH, "text-right")}>Rank</th>
          </tr>
        </thead>
        {meter.sides.map((s) => (
          <tbody key={s.side} data-testid={`meter-side-${s.side}`}>
            <tr>
              <th scope="rowgroup" colSpan={3} className="border-b border-border/70 px-2 pb-1 pt-2.5 text-left text-[11px] font-bold text-muted-foreground">{s.label}</th>
            </tr>
            {s.rows.map((r) => (
              <Tr key={r.key} data-testid={`meter-row-${r.key}`}>
                <th scope="row" className="h-8 whitespace-nowrap px-2 text-left font-semibold">{r.label}</th>
                <td className={TD} data-testid={`meter-total-${r.key}`}>{r.total}</td>
                <td className={TD} data-testid={`meter-rank-${r.key}`}>{r.rank}</td>
              </Tr>
            ))}
          </tbody>
        ))}
        {meter.standing && (
          <tbody data-testid="meter-standing">
            <tr className="border-t border-border">
              <th scope="row" className="h-9 whitespace-nowrap px-2 text-left font-semibold">{meter.standing.label}</th>
              <td className={cn(TD, "h-9 font-semibold")} data-testid="meter-total-standing">{meter.standing.total}</td>
              <td className={cn(TD, "h-9 font-semibold")} data-testid="meter-rank-standing">{meter.standing.rank}</td>
            </tr>
          </tbody>
        )}
      </table>
      <p className="mt-2 px-2 text-[11.5px] leading-snug text-muted-foreground" data-testid="category-meter-foot">{meter.foot}</p>
    </div>
  );
}
