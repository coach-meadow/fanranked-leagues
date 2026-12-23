/**
 * Best Options: up to three compact cards (Best Pick, Best at a Need, Best Value), each the
 * player, why, and Draft through the room's own pick confirm. On a desktop they hold a strip above the table all draft,
 * gray while you wait, so nothing moves when you come up. A phone shows one thin row that starts closed and opens to
 * the same cards; the device remembers open or closed. Display only: the choice and the reasons come from
 * shared/mockDraft/bestOptions.ts.
 */
import { useState } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import { lastName } from "@/lib/mockDraft/oddsView";
import type { BestOption } from "@shared/mockDraft/bestOptions";
import type { PoolPlayer } from "@shared/mockDraft/types";
import { BEST_TAG, readBestOpen, saveBestOpen } from "./bestOptionsView";
import { DRAFT_GRAY_CLS } from "./draftButtonCls";
import { PlayerNameButton } from "./PlayerNameButton";

const MUTED = "text-[#5B6475] dark:text-muted-foreground";

export interface BestOptionsProps {
  options: readonly BestOption[];
  byId: ReadonlyMap<string, PoolPlayer>;
  phone: boolean;
  disabled: boolean;
  onDraft: (playerId: string) => void;
  /** A tap on the name opens his card (room/RoomPlayerCard.tsx); absent, the name is plain text. */
  onOpen?: ((p: PoolPlayer) => void) | null;
}

function OptionCard({ o, p, first, phone, disabled, onDraft, onOpen }: { o: BestOption; p: PoolPlayer; first: boolean; phone: boolean; disabled: boolean; onDraft: (id: string) => void; onOpen?: ((p: PoolPlayer) => void) | null }) {
  return (
    <article className={`flex min-w-0 items-center gap-2 rounded-[10px] border px-[9px] py-[7px] ${phone ? "min-h-[60px]" : "min-h-[66px]"} ${first ? "border-[#BFE0B3] bg-[#F2F8EF] dark:border-primary/40 dark:bg-primary/10" : "border-[#E2E6EA] bg-[#F7F9FB] dark:border-border dark:bg-card"}`} data-testid={`best-${o.kind}`} data-player={p.id}>
      <div className="min-w-0 flex-1">
        <div className={`text-[11px] font-bold ${MUTED}`}>{BEST_TAG[o.kind]}</div>
        <div className={`font-semibold leading-[1.2] text-primary ${phone ? "text-[14px]" : "text-[13.5px]"}`}>{onOpen ? <PlayerNameButton name={p.name} onOpen={() => onOpen(p)} testId={`best-name-${o.kind}`} wrap /> : p.name}</div>
        <div className={`mt-px flex flex-wrap items-center gap-x-1.5 text-[11px] leading-4 ${MUTED}`}>{p.team && <TeamBadge team={p.team} club={p.club} />}<span data-testid={`best-why-${o.kind}`}>{o.short}</span></div>
      </div>
      <button type="button" onClick={() => onDraft(p.id)} disabled={disabled} aria-label={`Draft ${lastName(p.name)}`}
        className={`w-[60px] flex-none rounded-lg border border-[#2D7A22] bg-[#2D7A22] text-[13px] font-bold text-white hover:bg-[#1F5C17] dark:border-primary dark:bg-primary dark:text-primary-foreground ${phone ? "h-11" : "h-8"} ${DRAFT_GRAY_CLS}`} data-testid={`best-draft-${o.kind}`}>Draft</button>
    </article>
  );
}

export function BestOptions({ options, byId, phone, disabled, onDraft, onOpen }: BestOptionsProps) {
  const [open, setOpen] = useState(readBestOpen);
  const shown = options.filter((o) => byId.has(o.playerId));
  if (shown.length === 0) return null;
  const cards = shown.map((o, i) => <OptionCard key={o.kind} o={o} p={byId.get(o.playerId)!} first={i === 0} phone={phone} disabled={disabled} onDraft={onDraft} onOpen={onOpen} />);
  if (!phone) {
    return (
      <section aria-label="Best Options" className="grid flex-none gap-2 px-3 pb-2 pt-0.5" style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }} data-testid="best-options">
        {cards}
      </section>
    );
  }
  const top = byId.get(shown[0].playerId)!;
  const toggle = () => { setOpen(!open); saveBestOpen(!open); };
  return (
    <section aria-label="Best Options" data-testid="best-options" data-open={open ? "true" : "false"}>
      <button type="button" onClick={toggle} aria-expanded={open} aria-controls="best-options-cards"
        className="flex min-h-10 w-full items-center gap-2 border-t border-[#E2E6EA] bg-[#F7F9FB] px-3 text-left text-[12.5px] font-semibold text-[#132640] dark:border-border dark:bg-card dark:text-foreground"
        data-testid="best-options-toggle">
        <span>Best Options</span>
        <span className={`ml-auto whitespace-nowrap font-medium ${MUTED}`}>{top.name}</span>
      </button>
      {open && <div id="best-options-cards" className="space-y-1.5 border-t border-[#E2E6EA] bg-[#F7F9FB] px-2.5 py-1.5 dark:border-border dark:bg-card" data-testid="best-options-cards">{cards}</div>}
    </section>
  );
}
