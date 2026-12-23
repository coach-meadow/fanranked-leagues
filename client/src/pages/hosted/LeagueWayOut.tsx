/**
 * The way out of a league or draft page that cannot open (ACQ-6, DRAFT-14, TEAM-8): a 403, a 404 or a format this
 * build does not know used to show one sentence and no control. These buttons go to My Leagues or take an invite
 * code, the same code box the leagues page offers; `children` adds a way back the caller knows (the draft's league).
 */
import type { ReactNode } from "react";
import { Link } from "wouter";
import { KeyRound } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { JoinCodeForm } from "./JoinCodeForm";

const BTN = "inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-background px-3.5 text-[13.5px] font-semibold text-foreground hover:bg-card";

export function LeagueWayOut({ children }: { children?: ReactNode }) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-center gap-2" data-testid="league-way-out">
      {children}
      <Link href="/leagues" className={BTN}>Go to My Leagues</Link>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className={BTN}><KeyRound className="h-4 w-4 shrink-0" aria-hidden />Join With Code</button>
        </PopoverTrigger>
        <PopoverContent align="center" className="w-[min(92vw,360px)] p-3">
          <div className="mb-2 text-[13px] text-muted-foreground">Paste the code or invite link a commissioner sent you.</div>
          <JoinCodeForm testId="way-out-join" />
        </PopoverContent>
      </Popover>
    </div>
  );
}
