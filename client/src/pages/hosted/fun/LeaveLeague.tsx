/**
 * Leave league (usability plan piece 6): a member gives up their seat and
 * the team becomes open for the invite link. The commissioner cannot leave;
 * they hand the league to a co-commissioner first.
 */
import { useState } from "react";

import { removeLeague } from "./leagueKeys";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { Section, SmallButton, BigButton, SheetActions } from "./AppShell";
import { Sheet, errMsg } from "./Sheet";
import { LEAVE_LEAGUE_COPY as COPY, leaveSheetBody, leftLeagueLine } from "@shared/hosted/leaveLeague";

export function LeaveLeague({ leagueId, leagueName, isCommissioner, coCommissioner = false, hasTeam, compact = false, look }: { leagueId: string; leagueName: string; /** The league's commissioner (the owner), who cannot leave. */ isCommissioner: boolean; /** A co-commissioner leaving their only team, who gives up the role too. */ coCommissioner?: boolean; hasTeam: boolean; compact?: boolean; /** "a": My Team A's strip at the foot of its card (myTeamA.css `.leave`). */ look?: "a" | /** The desktop My Team Settings rail. */ "desk" }) {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  if (!hasTeam) return null;
  const leave = async () => {
    setBusy(true);
    try {
      await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/leave`, {});
      removeLeague(qc, leagueId);
      qc.invalidateQueries({ queryKey: ["/api/hosted/leagues"] });
      toast({ title: leftLeagueLine(leagueName) });
      navigate("/leagues");
    } catch (e) { toast({ title: COPY.refusedTitle, description: errMsg(e), variant: "destructive" }); setBusy(false); }
  };
  return (
    <>
      {look === "a" ? (
        <div className="leave">
          <span><b className="font-semibold">{COPY.heading}</b>&nbsp; <span className="note">{isCommissioner ? COPY.commissionerNote : COPY.note}</span></span>
          {!isCommissioner && <button type="button" className="danger" onClick={() => setOpen(true)}>{COPY.heading}</button>}
        </div>
      ) : look === "desk" ? (
        <div className="flex items-center gap-3 py-2.5 text-[12px]">
          <span className="min-w-0 flex-1 leading-snug text-muted-foreground">{isCommissioner ? COPY.commissionerNote : COPY.note}</span>
          {!isCommissioner && <SmallButton variant="outline" className="text-destructive" onClick={() => setOpen(true)}>{COPY.button}</SmallButton>}
        </div>
      ) : (<>
      <Section label={COPY.heading} />
      <div className={`flex items-center justify-between gap-3 ${pad} py-3 text-[13px]`}>
        <span className="text-muted-foreground">{isCommissioner ? COPY.commissionerNote : COPY.note}</span>
        {!isCommissioner && <SmallButton variant="outline" onClick={() => setOpen(true)}>{COPY.button}</SmallButton>}
      </div>
      </>)}
      {open && (
        <Sheet title={COPY.title} onClose={() => setOpen(false)}>
          <div className="text-[13px]">{leaveSheetBody(coCommissioner)}</div>
          <SheetActions className="mt-4">
            <BigButton variant="outline" onClick={() => setOpen(false)}>{COPY.cancel}</BigButton>
            <BigButton onClick={leave} disabled={busy}>{COPY.confirm}</BigButton>
          </SheetActions>
        </Sheet>
      )}
    </>
  );
}
