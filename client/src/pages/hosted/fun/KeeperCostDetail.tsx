/**
 * How a keeper's salary is reached, on the Keepers desk: the short table when you hover the cost, or
 * tap it on a phone, and the full table under the Cost vs Value Map for the player you click. Every row and word comes
 * from shared/hosted/keeperCost.ts raiseSteps; this file only lays them out.
 */
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { RaiseStep } from "@shared/hosted/keeperCost";
import { noSalaryStepsLine } from "@shared/hosted/keeperOutlook";

const isEnd = (s: RaiseStep) => s.key === "start" || s.key === "end";

/** The short table: the last salary, each raise that added something, the new salary. */
function ShortSteps({ steps }: { steps: RaiseStep[] }) {
  return (
    <table className="w-full border-collapse text-[12.5px]">
      <tbody>
        {steps.filter((s) => !s.quiet).map((s) => (
          <tr key={s.key} className={s.key === "end" ? "border-t border-border font-bold" : ""}>
            <td className="whitespace-nowrap py-1 pl-3 pr-4 text-left">{s.label}</td>
            <td className="whitespace-nowrap py-1 pl-2 pr-3 text-right tabular-nums">{isEnd(s) ? s.salary : s.change}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The cost in the table: hover for the short version, click to open the full table. */
export function CostHover({ label, steps, onPick }: { label: string; steps: RaiseStep[]; onPick?: () => void }) {
  return (
    <HoverCard openDelay={80} closeDelay={60}>
      <HoverCardTrigger asChild>
        <button type="button" onClick={onPick} className="font-semibold underline decoration-muted-foreground/60 decoration-dotted underline-offset-[3px]">{label}</button>
      </HoverCardTrigger>
      <HoverCardContent side="left" align="center" className="w-auto min-w-[200px] p-0">
        <ShortSteps steps={steps} />
      </HoverCardContent>
    </HoverCard>
  );
}

/**
 * The cost on a phone, which has no hover: tap it for the same short table. The row under it keeps or drops the player,
 * so neither the tap nor the open pop-up reaches the row. The negative margins give the small text a full tap target.
 */
export function CostPop({ label, steps }: { label: string; steps: RaiseStep[] }) {
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" onClick={stop} onKeyDown={stop} aria-label={`How the ${label} salary is reached`} className="-mx-2 -my-3 inline-block px-2 py-3 underline decoration-dotted underline-offset-[3px]">{label}</button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" onClick={stop} onKeyDown={stop} className="w-auto min-w-[200px] p-0">
        <ShortSteps steps={steps} />
      </PopoverContent>
    </Popover>
  );
}

/** The full table under the map: each rule, how it works and the salary after it, then what he is worth at that salary. */
export function CostDetail({ name, season, steps, value, surplus, surplusCls }: {
  name: string; season: number; steps: RaiseStep[] | null;
  /** "2027 Proj $" and its value; the surplus at the salary. */
  value: { head: string; label: string }; surplus: string | null; surplusCls: string;
}) {
  return (
    <div className="px-4 py-3.5">
      <div className="font-display text-[22px] leading-none text-secondary">{name}: {season} Salary</div>
      {steps ? (
        <div className="mt-2.5 overflow-x-auto">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] font-semibold text-muted-foreground">
                <th scope="col" className="pb-1.5 pr-3">Step</th>
                <th scope="col" className="pb-1.5 pr-3">How It Works</th>
                <th scope="col" className="pb-1.5 pr-3 text-right">Change</th>
                <th scope="col" className="pb-1.5 text-right">Salary</th>
              </tr>
            </thead>
            <tbody>
              {steps.map((s) => (
                <tr key={s.key} className={`border-t border-border ${s.key === "end" ? "font-bold" : ""}`}>
                  <td className="whitespace-nowrap py-1.5 pr-3 font-semibold">{s.label}</td>
                  <td className={`py-1.5 pr-3 ${s.quiet ? "text-muted-foreground" : ""}`}>{s.how ?? ""}</td>
                  <td className={`whitespace-nowrap py-1.5 pr-3 text-right tabular-nums ${s.quiet ? "text-muted-foreground" : ""}`}>{s.change ?? ""}</td>
                  <td className={`whitespace-nowrap py-1.5 text-right tabular-nums ${s.quiet ? "text-muted-foreground" : ""}`}>{s.salary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <div className="mt-2 text-[12.5px] text-muted-foreground">{noSalaryStepsLine(season)}</div>}
      <div className="mt-2 flex flex-wrap justify-end gap-x-4 text-[12.5px] tabular-nums">
        <span><span className="text-muted-foreground">{value.head}</span> <b>{value.label}</b></span>
        {surplus && <span><span className="text-muted-foreground">Surplus</span> <b className={surplusCls}>{surplus}</b></span>}
      </div>
    </div>
  );
}
