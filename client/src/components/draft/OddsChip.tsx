import { oddsBand, oddsPct } from "@/lib/mockDraft/oddsView";

/** Survival odds chip (Mock Draft v2 item 2b): 70%+ green, 40 to 69 amber,
 *  under 40 red. Shared by the room's list, queue, sheet and Pick Impact. */
const ODDS_CHIP_CLASS: Record<ReturnType<typeof oddsBand>, string> = {
  high: "bg-success/15 text-success",
  mid: "bg-warning/15 text-warning",
  low: "bg-destructive/15 text-destructive",
};

export function OddsChip({ p, title, testId, size = "sm" }: { p: number; title?: string; testId: string; size?: "sm" | "md" }) {
  // The small chip keeps its exact pre-extraction class string (render fixtures).
  const cls = size === "md"
    ? "inline-flex min-w-[40px] justify-center rounded px-1.5 py-0.5 tabular-nums text-[12px] font-bold"
    : "rounded px-1 tabular-nums text-[10px] font-bold";
  return (
    <span className={`${cls} ${ODDS_CHIP_CLASS[oddsBand(p)]}`} title={title} data-band={oddsBand(p)} data-testid={testId}>
      {oddsPct(p)}%
    </span>
  );
}
