/**
 * The info beside a Total row. Shown where team-day says the Total counts each day's starters from the
 * ledger (`countedTotals`); the link opens the Team Log, whose Total rows are this Total.
 */
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { FOCUS } from "./AppShell";
import { useHostedLook } from "../phone/hostedLookContext";

export const TOTAL_INFO_TEXT = "Each player's stats only from the days he was in your starting lineup, the way your matchups and the standings count them. That is why it can differ from the rows above: each row is the player's whole line, wherever he sat, and a player you traded or dropped still counts for the days he started for you.";

export function TotalInfo({ onTeamLog, compact = false }: { onTeamLog: () => void; compact?: boolean }) {
  // Inside the hosted phone shell the trigger sits in the kit's Total row, so it wears the kit's look (team.css hp-info).
  const hosted = !!useHostedLook();
  return (
    <Popover>
      <PopoverTrigger asChild>
        {hosted ? <button type="button" aria-label="What Total counts" title="What Total counts" className="hp-info"><Info aria-hidden width={10} height={10} strokeWidth={2.8} /></button> : <button type="button" aria-label="What Total counts" title="What Total counts" data-no-touch-target=""
          className={`relative inline-grid shrink-0 place-items-center rounded-full border border-secondary bg-secondary text-secondary-foreground before:absolute before:-inset-3 before:content-[''] ${FOCUS} ${compact ? "h-[18px] w-[18px]" : "h-5 w-5"}`}>
          <Info aria-hidden className={compact ? "h-3 w-3" : "h-3.5 w-3.5"} strokeWidth={2.6} />
        </button>}
      </PopoverTrigger>
      <PopoverContent align="start" side="top" sideOffset={8} className="w-[400px] max-w-[calc(100vw-32px)] rounded-[9px] px-4 pb-[15px] pt-3.5 font-normal shadow-[0_10px_28px_rgba(19,35,57,0.18)]">
        <div className="font-display text-[20px] leading-none">What Total Counts</div>
        <p className="mt-2 text-[12.5px] leading-normal text-foreground/80">{TOTAL_INFO_TEXT}</p>
        <PopoverPrimitive.Close asChild>
          <button type="button" onClick={onTeamLog} className={`mt-2.5 rounded-sm text-left text-[12.5px] font-semibold text-primary underline underline-offset-2 hover:opacity-80 ${FOCUS}`}>Go to Team Log to see.</button>
        </PopoverPrimitive.Close>
      </PopoverContent>
    </Popover>
  );
}
