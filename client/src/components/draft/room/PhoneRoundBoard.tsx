/**
 * The phone's Board tab during a draft: one round at a time, every pick on its own line with
 * the club's tag, stepped with Previous and Next, in place of a grid that only fits a few columns. It follows the pick
 * on the clock until the manager steps away from it. A made pick opens the player card, and an open pick the viewer can
 * offer starts a trade, as on the grid (LeagueDraftBoard.tsx); the grid comes back once the draft is done. Display only:
 * every line comes from the board's own view (leagueBoardView.ts). A keeper seated before the draft wears the Kept tag in
 * his round from the start.
 */
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import { FOCUS } from "@/pages/hosted/fun/AppShell";
import type { DraftState } from "@shared/mockDraft/types";
import { leagueBoardView, type BoardCell, type BoardTargets } from "./leagueBoardView";
import { KeptTag } from "./KeptTag";
import type { BoardTrade } from "./LeagueDraftBoard";

const STEP = `flex h-11 w-11 flex-none items-center justify-center rounded-lg border border-border bg-background text-foreground disabled:opacity-40 ${FOCUS}`;

export function PhoneRoundBoard({ state, nowLabel, trade, onOpenPlayer, targets = null }: {
  state: DraftState;
  nowLabel: string;
  trade: BoardTrade | null;
  onOpenPlayer?: (id: string) => void;
  /** The Mock Draft Machine's plan at your picks. */
  targets?: BoardTargets | null;
}) {
  const view = useMemo(() => leagueBoardView(state, null, targets), [state, targets]);
  const live = view.rounds.find((r) => r.cells.some((c) => c.kind === "clock"))?.round ?? view.rounds[view.rounds.length - 1]?.round ?? 1;
  const [stepped, setStepped] = useState<number | null>(null);
  const round = stepped ?? live;
  const first = view.rounds[0]?.round ?? 1;
  const last = view.rounds[view.rounds.length - 1]?.round ?? 1;
  const cells = [...(view.rounds.find((r) => r.round === round)?.cells ?? [])].sort((a, b) => a.overall - b.overall);
  const who = (c: BoardCell) => (c.mine ? "You" : view.heads.find((h) => h.team === c.owner)?.name ?? "");
  const go = (r: number) => setStepped(r === live ? null : r);
  return (
    <section aria-label="Draft Board" className="-mx-4 bg-background" data-testid="phone-round-board">
      <div className="flex min-h-[52px] items-center justify-between gap-2 border-b border-border px-2.5 py-1.5">
        <button type="button" aria-label="Previous round" disabled={round <= first} onClick={() => go(round - 1)} className={STEP} data-testid="round-prev"><ChevronLeft className="h-[18px] w-[18px]" aria-hidden /></button>
        <h2 className="m-0 font-display text-[22px] font-normal leading-none text-[#16264A] dark:text-foreground" data-testid="round-title">Round {round}</h2>
        <button type="button" aria-label="Next round" disabled={round >= last} onClick={() => go(round + 1)} className={STEP} data-testid="round-next"><ChevronRight className="h-[18px] w-[18px]" aria-hidden /></button>
      </div>
      {cells.map((c) => {
        const p = c.player;
        const clock = c.kind === "clock";
        const tradeable = !!trade && c.kind !== "made" && c.kind !== "passed" && trade.picks.has(c.overall);
        const open = onOpenPlayer && c.kind === "made" && p ? () => onOpenPlayer(p.id) : null;
        const press = tradeable ? () => trade!.onTrade(c.overall) : open;
        const body = (
          <>
            <span className="w-10 flex-none font-bold tabular-nums text-muted-foreground">{c.pick}</span>
            <span className="min-w-0 flex-1">
              {p ? (
                <>
                  <span className="block whitespace-nowrap font-semibold text-foreground">{p.first ? `${p.first} ${p.last}` : p.last}</span>
                  <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">{p.team && <TeamBadge team={p.team} />}{p.pos}{p.keeper && <KeptTag />}</span>
                </>
              ) : <span className="block font-semibold text-foreground">{clock ? nowLabel : c.kind === "passed" ? "Passed" : "Open"}</span>}
              {c.note && <span className="block text-[11.5px] text-muted-foreground">{c.note}</span>}
            </span>
            <span className="flex-none whitespace-nowrap text-right text-muted-foreground">{who(c)}</span>
          </>
        );
        const cls = `flex min-h-[52px] w-full items-center gap-2 border-b border-[#EDF0F3] px-2.5 py-1.5 text-left text-[13px] dark:border-border ${clock ? "bg-[#EEF6EA] dark:bg-primary/10" : c.mine ? "bg-[#F2F8EF] dark:bg-primary/5" : ""}`;
        return press
          ? <button key={c.overall} type="button" onClick={press} className={`${cls} ${FOCUS}`} data-testid={`round-pick-${c.overall}`} data-kind={c.kind}>{body}</button>
          : <div key={c.overall} className={cls} data-testid={`round-pick-${c.overall}`} data-kind={c.kind}>{body}</div>;
      })}
    </section>
  );
}
