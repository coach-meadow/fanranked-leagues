/**
 * The Pick Clock: how long each team takes on the clock, so a league can keep its draft moving. One
 * row per team, slowest average first, with its picks, average per pick and total. The server works out every time
 * (shared/hosted/draftPickTimes.ts, overnight pause and the commissioner's pauses left out); this only draws them.
 */
import { useQuery } from "@tanstack/react-query";
import type { PickClockView } from "@shared/hosted/draftPickTimes";

/** Which draft's pick times to read; `version` changes whenever a turn ends, so the times read again. */
export interface PickTimesSource {
  draftId: string;
  version: string;
}

/** The draft's pick times, or null before the first timed pick (and in a room without them). */
export function usePickTimes(source: PickTimesSource | null | undefined): PickClockView | null {
  const { data } = useQuery<{ pickClock: PickClockView | null }>({
    queryKey: [`/api/hosted/drafts/${source?.draftId ?? ""}/pick-clock`, source?.version ?? ""],
    enabled: !!source,
    placeholderData: (prev) => prev,
  });
  return source ? data?.pickClock ?? null : null;
}

const GRID = "grid grid-cols-[minmax(0,1fr)_44px_84px_68px] items-center gap-x-2";

/** `bare` (the phone's room menu): no title of its own and no side padding, under the menu's own section head. */
export function PickClockCard({ clock, className = "", bare = false }: { clock: PickClockView; className?: string; bare?: boolean }) {
  const cols = bare ? GRID : `${GRID} px-3`;
  return (
    <section className={`text-[13px] ${className}`} data-testid="pick-clock">
      {!bare && <h3 className="flex h-8 items-end px-3 pb-1 font-display text-[17px] font-normal leading-none text-primary">Pick Clock</h3>}
      <div className={`${cols} h-9 text-[12px] font-semibold text-foreground/75 shadow-[inset_0_-1px_0_hsl(var(--border))]`}>
        <span>Team</span><span className="text-right">Picks</span><span className="text-right">Avg per Pick</span><span className="text-right">Total</span>
      </div>
      {clock.teams.map((t) => (
        <div key={t.franchiseId} className={`${cols} min-h-[36px] border-b border-[#EDF0F3] py-1 tabular-nums dark:border-border ${t.mine ? "bg-[#F2F8EF] dark:bg-primary/5" : ""}`} data-testid={`pick-clock-${t.franchiseId}`}>
          <span className="min-w-0 font-semibold text-foreground">{t.name}</span>
          <span className="text-right text-muted-foreground">{t.picks}</span>
          <span className="text-right font-bold">{t.average}</span>
          <span className="text-right text-muted-foreground">{t.total}</span>
        </div>
      ))}
    </section>
  );
}
